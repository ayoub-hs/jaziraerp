import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { getDb } from '../db/index.js';
import { round3 } from '../utils/money.js';
import { allocateCustomerPayment, isTicketOverdue } from '../services/debtService.js';
import { beginIdempotentRequest } from '../utils/idempotency.js';
import { completeRequest } from '../services/idempotencyService.js';
import { requireFinitePositive, requirePastTimestamp, sanitizeErrorMessage } from '../utils/validation.js';
import { ensurePeriodOpen, FiscalPeriodError } from '../services/fiscalPeriodService.js';
import { actorFromContext, writeAudit } from '../services/auditLog.js';
import { requireAdmin, requireSession } from '../middleware/adminGuard.js';
import { isModuleEnabledInDb } from '../middleware/moduleGuard.js';
import { validateMfForWrite } from '../../shared/tunisianMf.js';
import { consumeApprovalGrant, ApprovalError } from '../services/approvalService.js';
import { walletTopupEntityHash } from '../../shared/walletTopupApproval.js';

export const customersRouter = Router();

customersRouter.use(requireSession);

// GET /api/customers - list all customers with debt, wallet balance, and overdue indicators
customersRouter.get('/', (req: Request, res: Response) => {
  const db = getDb();
  const { search, type, active = '1' } = req.query;

  let query = `SELECT * FROM customers WHERE 1=1`;
  const params: any[] = [];

  if (active === '1') {
    query += ` AND (active = 1 OR active IS NULL)`;
  }

  if (type) {
    query += ` AND type = ?`;
    params.push(String(type));
  }

  if (search) {
    query += ` AND (LOWER(name) LIKE LOWER(?) OR LOWER(phone) LIKE LOWER(?))`;
    params.push(`%${search}%`, `%${search}%`);
  }

  query += ` ORDER BY name ASC`;

  const customers: any[] = db.prepare(query).all(...params);

  const enriched = customers.map((c) => {
    const debtSummary: any = db.prepare(`
      SELECT
        COALESCE(SUM(remaining_amount), 0) as total_debt,
        COUNT(*) as open_ticket_count
      FROM customer_debt_tickets
      WHERE customer_id = ? AND status IN ('UNPAID', 'PARTIALLY_PAID')
    `).get(c.id);

    const oldestTicket: any = db.prepare(`
      SELECT date FROM customer_debt_tickets
      WHERE customer_id = ? AND status IN ('UNPAID', 'PARTIALLY_PAID')
      ORDER BY date ASC LIMIT 1
    `).get(c.id);

    const hasOverdue = oldestTicket ? isTicketOverdue(oldestTicket.date, 30) : false;

    return {
      ...c,
      total_debt: round3(debtSummary?.total_debt || 0),
      open_ticket_count: debtSummary?.open_ticket_count || 0,
      has_overdue_tickets: hasOverdue
    };
  });

  res.json(enriched);
});

// GET /api/customers/:id - customer details
customersRouter.get('/:id', (req: Request, res: Response) => {
  const db = getDb();
  const customer: any = db.prepare('SELECT * FROM customers WHERE id = ?').get(req.params.id);

  if (!customer) {
    res.status(404).json({ error: 'Client introuvable' });
    return;
  }

  const debtSummary: any = db.prepare(`
    SELECT
      COALESCE(SUM(remaining_amount), 0) as total_debt,
      COUNT(*) as open_ticket_count
    FROM customer_debt_tickets
    WHERE customer_id = ? AND status IN ('UNPAID', 'PARTIALLY_PAID')
  `).get(customer.id);

  const debtTickets = db.prepare(`
    SELECT * FROM customer_debt_tickets
    WHERE customer_id = ?
    ORDER BY date ASC, created_at ASC
  `).all(customer.id);

  // A cashier only needs the open balance at the counter, not the full ledger.
  const visibleTickets = req.auth?.role === 'ADMIN'
    ? debtTickets
    : debtTickets.filter((ticket: any) => ticket.status === 'UNPAID' || ticket.status === 'PARTIALLY_PAID');

  res.json({
    ...customer,
    total_debt: round3(debtSummary?.total_debt || 0),
    open_ticket_count: debtSummary?.open_ticket_count || 0,
    debt_tickets: visibleTickets
  });
});

// POST /api/customers - create customer
customersRouter.post('/', requireAdmin, (req: Request, res: Response) => {
  const {
    name,
    phone = null,
    address = null,
    city = null,
    postal_code = null,
    country = 'TN',
    public_entity = 0,
    matricule_fiscal = null,
    email = null,
    type = 'RETAIL',
    reseller_discount_percent = 0,
    wallet_balance = 0,
    credit_limit = null
  } = req.body;

  if (!name || !type) {
    res.status(400).json({ error: 'Le nom et le type (RETAIL, WHOLESALE, RESELLER) sont requis.' });
    return;
  }

  const mfCheck = validateMfForWrite(matricule_fiscal);
  if (!mfCheck.ok) {
    res.status(400).json({ error: `Matricule fiscal invalide : ${mfCheck.error}` });
    return;
  }

  const postal = postal_code === null || postal_code === undefined ? '' : String(postal_code).trim();
  if (postal !== '' && !/^\d{4}$/.test(postal)) {
    res.status(400).json({ error: 'Le code postal doit comporter 4 chiffres.' });
    return;
  }
  const countryCode = String(country || 'TN').trim().toUpperCase();
  if (countryCode !== '' && !/^[A-Z]{2,3}$/.test(countryCode)) {
    res.status(400).json({ error: 'Le pays doit être un code ISO (ex: TN).' });
    return;
  }
  const isPublicEntity = public_entity === 1 || public_entity === '1' || public_entity === true ? 1 : 0;

  const validTypes = ['RETAIL', 'WHOLESALE', 'RESELLER'];
  if (!validTypes.includes(type)) {
    res.status(400).json({ error: 'Type de client invalide' });
    return;
  }
  if (type === 'RESELLER' && !isModuleEnabledInDb('reseller')) {
    res.status(422).json({
      error: 'Le profil revendeur est désactivé. Activez « Revendeur » dans Activité & fonctionnalités.',
      code: 'RESELLER_DISABLED'
    });
    return;
  }

  let creditLimitVal: number | null = null;
  if (credit_limit !== undefined && credit_limit !== null && credit_limit !== '') {
    const parsed = Number(credit_limit);
    if (!Number.isFinite(parsed) || parsed < 0) {
      res.status(400).json({ error: 'La limite de crédit doit être un nombre positif ou nul.' });
      return;
    }
    creditLimitVal = round3(parsed);
  }

  const db = getDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const discount = type === 'RESELLER'
    ? Math.max(0, Math.min(100, Number(reseller_discount_percent) || 0))
    : 0;
  const wallet = round3(Number(wallet_balance) || 0);

  const createTx = db.transaction(() => {
    db.prepare(`
      INSERT INTO customers (id, name, phone, address, city, postal_code, country, public_entity, matricule_fiscal, email, type, reseller_discount_percent, wallet_balance, credit_limit, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      name.trim(),
      phone ? String(phone).trim() : null,
      address ? String(address).trim() : null,
      city ? String(city).trim() : null,
      postal || null,
      countryCode || 'TN',
      isPublicEntity,
      matricule_fiscal ? String(matricule_fiscal).trim() : null,
      email ? String(email).trim() : null,
      type,
      discount,
      wallet,
      creditLimitVal,
      now,
      now
    );

    // Opening wallet balance is store credit, not register cash: log it as
    // TOP_UP "Solde initial" so the statement ledger reconciles. No cash movement.
    if (wallet > 0) {
      db.prepare(`
        INSERT INTO customer_wallet_transactions (id, customer_id, date, type, amount, reference_id, notes, created_at)
        VALUES (?, ?, ?, 'TOP_UP', ?, NULL, 'Solde initial', ?)
      `).run(crypto.randomUUID(), id, now, wallet, now);
    }
  });
  createTx();

  const created = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
  res.status(201).json(created);
});

// PUT /api/customers/:id - update customer info
customersRouter.put('/:id', requireAdmin, (req: Request, res: Response) => {
  const { name, phone, address, city, postal_code, country, public_entity, matricule_fiscal, email, type, reseller_discount_percent, credit_limit } = req.body;
  const db = getDb();

  const existing: any = db.prepare('SELECT * FROM customers WHERE id = ?').get(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'Client introuvable' });
    return;
  }

  const validTypes = ['RETAIL', 'WHOLESALE', 'RESELLER'];
  if (type !== undefined && !validTypes.includes(type)) {
    res.status(400).json({ error: 'Type de client invalide' });
    return;
  }

  const resellerEnabled = isModuleEnabledInDb('reseller');
  const nextType = type !== undefined ? type : existing.type;
  if (nextType === 'RESELLER' && existing.type !== 'RESELLER' && !resellerEnabled) {
    res.status(422).json({
      error: 'Le profil revendeur est désactivé. Activez « Revendeur » dans Activité & fonctionnalités.',
      code: 'RESELLER_DISABLED'
    });
    return;
  }
  if (existing.type === 'RESELLER' && reseller_discount_percent !== undefined && !resellerEnabled) {
    const nextDiscount = Number(reseller_discount_percent);
    if (!Number.isFinite(nextDiscount) || nextDiscount < 0 || nextDiscount > 100) {
      res.status(400).json({ error: 'La remise revendeur doit être comprise entre 0 et 100.' });
      return;
    }
    if (Math.abs(nextDiscount - Number(existing.reseller_discount_percent || 0)) > 0.0005) {
      res.status(422).json({
        error: 'La remise revendeur est désactivée. Réactivez « Revendeur » pour la modifier.',
        code: 'RESELLER_DISABLED'
      });
      return;
    }
  }
  const discountForUpdate = nextType === 'RESELLER'
    ? (reseller_discount_percent !== undefined
        ? Math.max(0, Math.min(100, Number(reseller_discount_percent) || 0))
        : null)
    : 0;

  if (matricule_fiscal !== undefined) {
    const mfCheck = validateMfForWrite(matricule_fiscal);
    if (!mfCheck.ok) {
      res.status(400).json({ error: `Matricule fiscal invalide : ${mfCheck.error}` });
      return;
    }
  }

  const postal = postal_code === undefined ? undefined : String(postal_code ?? '').trim();
  if (postal !== undefined && postal !== '' && !/^\d{4}$/.test(postal)) {
    res.status(400).json({ error: 'Le code postal doit comporter 4 chiffres.' });
    return;
  }
  const countryCode = country === undefined ? undefined : String(country || 'TN').trim().toUpperCase();
  if (countryCode !== undefined && countryCode !== '' && !/^[A-Z]{2,3}$/.test(countryCode)) {
    res.status(400).json({ error: 'Le pays doit être un code ISO (ex: TN).' });
    return;
  }
  const isPublicEntity = public_entity === undefined
    ? undefined
    : (public_entity === 1 || public_entity === '1' || public_entity === true ? 1 : 0);

  let creditLimitVal = existing.credit_limit;
  if (credit_limit !== undefined) {
    if (credit_limit === null || credit_limit === '') {
      creditLimitVal = null;
    } else {
      const parsed = Number(credit_limit);
      if (!Number.isFinite(parsed) || parsed < 0) {
        res.status(400).json({ error: 'La limite de crédit doit être un nombre positif ou nul.' });
        return;
      }
      creditLimitVal = round3(parsed);
    }
  }

  const now = new Date().toISOString();
  db.prepare(`
    UPDATE customers
    SET name = COALESCE(?, name),
        phone = ?,
        address = ?,
        city = ?,
        postal_code = ?,
        country = COALESCE(?, country),
        public_entity = COALESCE(?, public_entity),
        matricule_fiscal = ?,
        email = ?,
        type = COALESCE(?, type),
        reseller_discount_percent = COALESCE(?, reseller_discount_percent),
        credit_limit = ?,
        updated_at = ?
    WHERE id = ?
  `).run(
    name !== undefined ? name.trim() : null,
    phone !== undefined ? (phone ? String(phone).trim() : null) : existing.phone,
    address !== undefined ? (address ? String(address).trim() : null) : existing.address,
    city !== undefined ? (city ? String(city).trim() : null) : existing.city,
    postal !== undefined ? (postal || null) : existing.postal_code,
    countryCode,
    isPublicEntity,
    matricule_fiscal !== undefined ? (matricule_fiscal ? String(matricule_fiscal).trim() : null) : existing.matricule_fiscal,
    email !== undefined ? (email ? String(email).trim() : null) : existing.email,
    type !== undefined ? type : null,
    discountForUpdate,
    creditLimitVal,
    now,
    req.params.id
  );

  const updated = db.prepare('SELECT * FROM customers WHERE id = ?').get(req.params.id);
  res.json(updated);
});

// GET /api/customers/:id/tickets - list customer debt tickets
customersRouter.get('/:id/tickets', (req: Request, res: Response) => {
  const db = getDb();
  const { status = 'OPEN' } = req.query;

  let query = `SELECT * FROM customer_debt_tickets WHERE customer_id = ?`;
  const params: any[] = [req.params.id];

  if (status === 'OPEN') {
    query += ` AND status IN ('UNPAID', 'PARTIALLY_PAID')`;
  } else if (status === 'PAID') {
    query += ` AND status = 'PAID'`;
  }

  query += ` ORDER BY date ASC, created_at ASC`;

  const tickets: any[] = db.prepare(query).all(...params);

  const enriched = tickets.map((t) => {
    const diffMs = Date.now() - new Date(t.date).getTime();
    const ageDays = Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));
    const isOverdue = t.status !== 'PAID' && ageDays >= 30;

    return {
      ...t,
      age_days: ageDays,
      is_overdue: isOverdue
    };
  });

  res.json(enriched);
});

// Handler for customer debt payments
const handleCustomerPayment = (req: Request, res: Response) => {
  const {
    amount,
    payment_method = 'Cash',
    channel = 'BACKOFFICE',
    session_id = null,
    notes = '',
    reference = null,
    verification_reference = null,
    date
  } = req.body;

  if (channel !== 'POS' && channel !== 'BACKOFFICE') {
    res.status(400).json({ error: 'channel doit être POS ou BACKOFFICE.' });
    return;
  }
  const normalizedPaymentMethod = String(payment_method || 'Cash')
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (normalizedPaymentMethod === 'CHEQUE' || normalizedPaymentMethod === 'TRAITE') {
    res.status(400).json({
      error: 'Un règlement par chèque ou traite doit passer par un effet de commerce, puis être marqué ENCAISSÉ. Il reste une créance client jusqu’à l’encaissement.',
      code: 'INSTRUMENT_REQUIRES_PAPER'
    });
    return;
  }
  if (
    channel === 'BACKOFFICE' &&
    normalizedPaymentMethod === 'CASH' &&
    req.auth?.role !== 'ADMIN'
  ) {
    res.status(403).json({
      error: 'Seul un administrateur peut enregistrer un encaissement espèces en back-office.',
      code: 'ADMIN_REQUIRED'
    });
    return;
  }

  let validAmount: number;
  let validDate: string | null;
  try {
    validAmount = requireFinitePositive(amount, 'montant du paiement');
    validDate = requirePastTimestamp(date, 'date du paiement');
  } catch (err: any) {
    res.status(400).json({ error: err.message });
    return;
  }

  const db = getDb();
  try {
    ensurePeriodOpen(db, validDate ?? new Date().toISOString());
  } catch (err) {
    if (err instanceof FiscalPeriodError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    throw err;
  }

  const idem = beginIdempotentRequest(db, req, res, 'CUSTOMER_PAYMENT', req.params.id);
  if (idem.kind === 'REPLAYED') return;
  const requestId = idem.kind === 'CLAIMED' ? idem.requestId : null;

  try {
    const result = allocateCustomerPayment(db, {
      customerId: req.params.id,
      amount: validAmount,
      paymentMethod: payment_method,
      channel,
      registerSessionId: session_id || null,
      verificationReference: verification_reference || reference || null,
      notes,
      date: validDate ?? undefined,
      requestId
    });
    writeAudit(db, actorFromContext(req.auth), {
      action: 'CUSTOMER_PAYMENT_RECORDED',
      entity_type: 'CUSTOMER_PAYMENT',
      entity_id: result.payment_id,
      after: result
    });
    res.status(200).json(result);
  } catch (err: any) {
    res.status(400).json({ error: sanitizeErrorMessage(err, 'Échec du paiement client') });
  }
};

// POST /api/customers/:id/payments & /debt/repay & /pay-debt - record debt payment (FIFO allocation)
customersRouter.post('/:id/payments', handleCustomerPayment);
customersRouter.post('/:id/debt/repay', handleCustomerPayment);
customersRouter.post('/:id/pay-debt', handleCustomerPayment);

// Handler for wallet top up
const handleWalletTopUp = (req: Request, res: Response) => {
  const {
    amount,
    payment_method = 'CASH',
    channel = 'BACKOFFICE',
    session_id = null,
    notes = '',
    reference: rawReference = '',
    approval_token = null,
    date
  } = req.body;

  if (channel !== 'POS' && channel !== 'BACKOFFICE') {
    res.status(400).json({ error: 'channel doit être POS ou BACKOFFICE.' });
    return;
  }
  const topUpMethod = String(payment_method || 'CASH').trim().toUpperCase() || 'CASH';
  if (channel === 'BACKOFFICE' && topUpMethod === 'CASH' && req.auth?.role !== 'ADMIN') {
    res.status(403).json({
      error: 'Seul un administrateur peut enregistrer une recharge espèces en back-office.',
      code: 'ADMIN_REQUIRED'
    });
    return;
  }

  let topUpAmount: number;
  let validDate: string;
  try {
    topUpAmount = round3(requireFinitePositive(amount, 'montant de recharge'));
    validDate = requirePastTimestamp(date, 'date de la recharge') ?? new Date().toISOString();
  } catch (err: any) {
    res.status(400).json({ error: err.message });
    return;
  }

  const db = getDb();
  try {
    ensurePeriodOpen(db, validDate);
  } catch (err) {
    if (err instanceof FiscalPeriodError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    throw err;
  }
  // A top-up creates store credit; retries and double clicks must not credit twice.
  const idem = beginIdempotentRequest(db, req, res, 'WALLET_TOP_UP', req.params.id);
  if (idem.kind === 'REPLAYED') return;
  const requestId = idem.kind === 'CLAIMED' ? idem.requestId : null;

  const customer: any = db.prepare('SELECT * FROM customers WHERE id = ?').get(req.params.id);
  if (!customer) {
    res.status(404).json({ error: 'Client introuvable' });
    return;
  }

  // T6/D4: non-cash credit is proof-less money creation. It needs a
  // reference for every caller; at the till it also needs the
  // wallet_topup_card_enabled setting, and a cashier additionally needs a
  // single-use manager grant bound to this exact top-up. Back-office
  // recordings by ADMIN/MANAGER keep working with a reference alone.
  const isNonCashTopUp = topUpMethod !== 'CASH';
  const topUpReference = String(rawReference || '').trim();
  if (isNonCashTopUp) {
    if (!topUpReference) {
      res.status(400).json({
        error: 'Une référence (carte, virement…) est requise pour une recharge sans espèces.',
        code: 'REFERENCE_REQUIRED'
      });
      return;
    }
    if (topUpReference.length > 100) {
      res.status(400).json({ error: 'La référence dépasse 100 caractères.', code: 'REFERENCE_TOO_LONG' });
      return;
    }
  }
  const nonCashEnabled = (() => {
    const row: any = db.prepare("SELECT value FROM settings WHERE key = 'wallet_topup_card_enabled'").get();
    return row?.value === '1';
  })();
  const cashierMustApproveTopUp = isNonCashTopUp && req.auth?.role === 'CASHIER';
  if (isNonCashTopUp && (channel === 'POS' || cashierMustApproveTopUp) && !nonCashEnabled) {
    res.status(403).json({
      error: 'Les recharges portefeuille par carte ou virement sont désactivées à la caisse.',
      code: 'WALLET_TOPUP_NONCASH_DISABLED'
    });
    return;
  }

  const isPosCash = channel === 'POS' && topUpMethod === 'CASH';
  let registerSessionId: string | null = null;
  if (isPosCash) {
    if (!session_id) {
      res.status(400).json({ error: 'Une session de caisse ouverte est requise pour une recharge en espèces au POS.' });
      return;
    }
    const session: any = db.prepare('SELECT id, status FROM register_sessions WHERE id = ?').get(session_id);
    if (!session) {
      res.status(400).json({ error: `Session de caisse introuvable: ${session_id}` });
      return;
    }
    if (session.status !== 'OPEN') {
      res.status(400).json({ error: 'La session de caisse est fermée : la recharge en espèces ne peut pas être ajoutée au tiroir.' });
      return;
    }
    registerSessionId = session.id;
  }

  const now = new Date().toISOString();
  const txId = crypto.randomUUID();
  let cashMovementId: string | null = null;

  const topUpTx = db.transaction(() => {
    if (cashierMustApproveTopUp) {
      const entityHash = walletTopupEntityHash({
        customerId: req.params.id,
        amount: topUpAmount,
        method: topUpMethod,
        reference: topUpReference,
        requestId
      });
      if (!approval_token) {
        const denied: any = new ApprovalError(
          403,
          'Cette recharge sans espèces requiert l’approbation d’un responsable ou d’un administrateur.',
          'APPROVAL_REQUIRED'
        );
        denied.entity_hash = entityHash;
        throw denied;
      }
      consumeApprovalGrant(db, {
        token: String(approval_token),
        scopes: ['WALLET_TOPUP'],
        entityHash,
        cashierId: req.auth?.cashier_id ?? null
      });
    }

    db.prepare(`
      INSERT INTO customer_wallet_transactions (
        id, customer_id, date, type, amount, payment_method, channel,
        register_session_id, cash_movement_id, reference, notes, created_at
      )
      VALUES (?, ?, ?, 'TOP_UP', ?, ?, ?, ?, NULL, ?, ?, ?)
    `).run(
      txId,
      req.params.id,
      validDate,
      topUpAmount,
      topUpMethod,
      channel,
      registerSessionId,
      topUpReference || null,
      notes,
      now
    );

    db.prepare(`
      UPDATE customers
      SET wallet_balance = wallet_balance + ?,
          updated_at = ?
      WHERE id = ?
    `).run(topUpAmount, now, req.params.id);

    if (isPosCash && registerSessionId) {
      cashMovementId = crypto.randomUUID();
      db.prepare(`
        INSERT INTO register_cash_movements (
          id, session_id, date, type, amount, reason,
          source_type, source_id, created_at
        ) VALUES (?, ?, ?, 'CASH_IN', ?, ?, 'WALLET_TOP_UP', ?, ?)
      `).run(
        cashMovementId,
        registerSessionId,
        validDate,
        topUpAmount,
        `Recharge portefeuille client ${customer.name}`,
        txId,
        now
      );
      db.prepare('UPDATE customer_wallet_transactions SET cash_movement_id = ? WHERE id = ?')
        .run(cashMovementId, txId);
    }

    if (requestId) {
      const updated: any = db.prepare('SELECT wallet_balance FROM customers WHERE id = ?').get(req.params.id);
      completeRequest(db, requestId, {
        statusCode: 201,
        resourceId: txId,
        body: {
          transaction_id: txId,
          customer_id: req.params.id,
          top_up_amount: topUpAmount,
          new_wallet_balance: updated?.wallet_balance ?? null,
          channel,
          payment_method: topUpMethod,
          reference: topUpReference || null,
          register_session_id: registerSessionId,
          cash_movement_id: cashMovementId
        }
      });
    }
  });

  try {
    topUpTx();
  } catch (err: any) {
    if (err instanceof ApprovalError) {
      const denied: any = err;
      res.status(err.status).json({
        error: err.message,
        code: err.code,
        ...(denied.entity_hash !== undefined ? { entity_hash: denied.entity_hash } : {})
      });
      return;
    }
    throw err;
  }

  const updated: any = db.prepare('SELECT wallet_balance FROM customers WHERE id = ?').get(req.params.id);
  writeAudit(db, actorFromContext(req.auth), {
    action: 'CUSTOMER_WALLET_TOP_UP',
    entity_type: 'CUSTOMER_WALLET_TRANSACTION',
    entity_id: txId,
    after: {
      transaction_id: txId,
      customer_id: req.params.id,
      top_up_amount: topUpAmount,
      new_wallet_balance: updated?.wallet_balance ?? null,
      channel,
      payment_method: topUpMethod,
      reference: topUpReference || null,
      register_session_id: registerSessionId,
      cash_movement_id: cashMovementId
    }
  });
  res.status(201).json({
    transaction_id: txId,
    customer_id: req.params.id,
    top_up_amount: topUpAmount,
    new_wallet_balance: updated.wallet_balance,
    channel,
    payment_method: topUpMethod,
    reference: topUpReference || null,
    register_session_id: registerSessionId,
    cash_movement_id: cashMovementId
  });
};

// POST /api/customers/:id/wallet/top-up & /wallet-topup - add store credit to wallet
customersRouter.post('/:id/wallet/top-up', handleWalletTopUp);
customersRouter.post('/:id/wallet-topup', handleWalletTopUp);

// GET /api/customers/:id/statement - two ledgers with running balances:
// debt (tickets in, payment allocations applied to tickets out; final = total_debt)
// wallet (top-ups/overpayments/refund credits in, wallet sales out; final = wallet_balance)
customersRouter.get('/:id/statement', requireAdmin, (req: Request, res: Response) => {
  const db = getDb();
  const customer: any = db.prepare('SELECT id, wallet_balance FROM customers WHERE id = ?').get(req.params.id);
  if (!customer) {
    res.status(404).json({ error: 'Client introuvable' });
    return;
  }

  const byDateAsc = (a: any, b: any) => {
    const timeA = new Date(a.date || a.created_at).getTime();
    const timeB = new Date(b.date || b.created_at).getTime();
    if (timeA !== timeB) return timeA - timeB;
    return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
  };
  const withRunning = (entries: any[]) => {
    let balance = 0;
    return entries.sort(byDateAsc).map(e => {
      balance = round3(balance + (e.debit || 0) - (e.credit || 0));
      return { ...e, running_balance: balance };
    });
  };

  // --- Debt ledger: tickets debit, only the allocated part of payments credits ---
  const tickets: any[] = db.prepare(`
    SELECT id, 'TICKET' as entry_type, ticket_number as reference, date,
      total_amount as debit, 0 as credit, status, created_at
    FROM customer_debt_tickets
    WHERE customer_id = ?
  `).all(req.params.id);

  const allocations: any[] = db.prepare(`
    SELECT cpa.id, 'PAYMENT' as entry_type,
      cp.payment_method || ' → ' || cdt.ticket_number as reference,
      cp.date, 0 as debit, cpa.amount_allocated as credit,
      'Applied to ' || cdt.ticket_number as status, cp.created_at
    FROM customer_payment_allocations cpa
    JOIN customer_payments cp ON cp.id = cpa.payment_id
    JOIN customer_debt_tickets cdt ON cdt.id = cpa.ticket_id
    WHERE cp.customer_id = ?
  `).all(req.params.id);

  const creditRefunds: any[] = db.prepare(`
    SELECT r.id, 'REFUND_CREDIT' as entry_type,
      'Remboursement ' || r.refund_number || ' → ' || cdt.ticket_number as reference,
      r.date, 0 as debit, r.credit_reduced as credit,
      'Réduction dette' as status, r.created_at
    FROM refunds r
    JOIN customer_debt_tickets cdt ON cdt.sale_id = r.sale_id
    WHERE cdt.customer_id = ? AND r.credit_reduced > 0
  `).all(req.params.id);

  const debtEntries = withRunning([...tickets, ...allocations, ...creditRefunds]);
  const debtTotal: any = db.prepare(`
    SELECT COALESCE(SUM(remaining_amount), 0) as total_debt
    FROM customer_debt_tickets
    WHERE customer_id = ? AND status IN ('UNPAID', 'PARTIALLY_PAID')
  `).get(req.params.id);

  // --- Wallet ledger: top-ups/overpayments/refund credits in, wallet sales out ---
  const walletTxs: any[] = db.prepare(`
    SELECT id, 'WALLET' as entry_type, type as reference, date,
      CASE WHEN type IN ('TOP_UP', 'OVERPAYMENT_DEPOSIT', 'REFUND_CREDIT') THEN amount ELSE 0 END as credit,
      CASE WHEN type = 'SALE_PAYMENT' THEN amount ELSE 0 END as debit,
      notes as status, created_at
    FROM customer_wallet_transactions
    WHERE customer_id = ?
  `).all(req.params.id);

  // Wallet display convention is balance = in - out; reuse debit/credit columns
  // with running computed as credit - debit.
  let walletBalance = 0;
  const walletEntries = walletTxs.sort(byDateAsc).map(e => {
    walletBalance = round3(walletBalance + (e.credit || 0) - (e.debit || 0));
    return { ...e, running_balance: walletBalance };
  });

  res.json({
    customer_id: req.params.id,
    debt: {
      entries: debtEntries,
      final_balance: round3(debtTotal?.total_debt || 0)
    },
    wallet: {
      entries: walletEntries,
      final_balance: round3(customer.wallet_balance || 0)
    }
  });
});

// DELETE /api/customers/:id - delete or soft-delete customer
customersRouter.delete('/:id', requireAdmin, (req: Request, res: Response) => {
  const db = getDb();
  const customer: any = db.prepare('SELECT * FROM customers WHERE id = ?').get(req.params.id);
  if (!customer) {
    res.status(404).json({ error: 'Client introuvable' });
    return;
  }

  // Check references: sales, debt tickets, container loans, payments, wallet ledger
  const hasSales: any = db.prepare('SELECT COUNT(*) as count FROM sales WHERE customer_id = ?').get(req.params.id);
  const hasTickets: any = db.prepare('SELECT COUNT(*) as count FROM customer_debt_tickets WHERE customer_id = ?').get(req.params.id);
  const hasLoans: any = db.prepare('SELECT COUNT(*) as count FROM customer_container_loans WHERE customer_id = ?').get(req.params.id);
  const hasPayments: any = db.prepare('SELECT COUNT(*) as count FROM customer_payments WHERE customer_id = ?').get(req.params.id);
  const hasWalletTx: any = db.prepare('SELECT COUNT(*) as count FROM customer_wallet_transactions WHERE customer_id = ?').get(req.params.id);

  const isReferenced = (hasSales?.count > 0) || (hasTickets?.count > 0) || (hasLoans?.count > 0) || (hasPayments?.count > 0) || (hasWalletTx?.count > 0);

  if (isReferenced) {
    db.prepare('UPDATE customers SET active = 0, updated_at = ? WHERE id = ?').run(new Date().toISOString(), req.params.id);
    res.json({ success: true, soft_deleted: true, id: req.params.id, message: 'Client désactivé (conservé dans l’historique des ventes et des créances)' });
  } else {
    db.prepare('DELETE FROM customers WHERE id = ?').run(req.params.id);
    res.json({ success: true, soft_deleted: false, id: req.params.id, message: 'Client supprimé définitivement' });
  }
});

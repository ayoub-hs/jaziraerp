import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { getDb, isUniqueViolation } from '../db/index.js';
import { round3, addMoney, multiplyMoney } from '../utils/money.js';
import { allocateSupplierPayment } from '../services/debtService.js';
import { businessDateKey } from '../utils/businessDate.js';
import { beginIdempotentRequest } from '../utils/idempotency.js';
import { requireFinitePositive, requireFiniteNonNegative, requirePastTimestamp, sanitizeErrorMessage } from '../utils/validation.js';
import { validateMfForWrite } from '../../shared/tunisianMf.js';
import { amountToFrenchWordsTND } from '../utils/numberToWordsFrench.js';
import { computePurchaseTax, normalizePurchaseTaxProfileId, TaxCalculationError } from '../services/taxService.js';
import { isTejOperationCode } from '../../shared/tejOperations.js';
import { ensurePeriodOpen, FiscalPeriodError } from '../services/fiscalPeriodService.js';
import { createPurchaseReturn, PurchaseReturnError } from '../services/purchaseReturnService.js';
import { applySupplierCredit, SupplierCreditError } from '../services/supplierCreditService.js';
import { actorFromContext, writeAudit } from '../services/auditLog.js';
import { isModuleEnabledInDb } from '../middleware/moduleGuard.js';
import { getShopSettingsFromDb } from './settings.js';
import { DEFAULT_SHOP_NAME } from '../../shared/branding.js';
import { recordStockMove, resolvePurchaseLot } from '../services/stockLedgerService.js';

export const suppliersRouter = Router();
export const purchasesRouter = Router();
suppliersRouter.use('/purchases', purchasesRouter);

const TEJ_BENEFICIARY_ID_TYPES = ['MF', 'CIN', 'PASSPORT', 'RESIDENCE', 'OTHER'];
const TEJ_BENEFICIARY_CATEGORIES = ['PP', 'PM'];

/**
 * Validates the supplier-level TEJ defaults. Returns only the fields present in
 * the request so PUT can leave unspecified columns untouched.
 */
function normalizeSupplierTejInput(body: any): Record<string, any> {
  const result: Record<string, any> = {};
  const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);

  if (has('beneficiary_category')) {
    const raw = body.beneficiary_category;
    const value = raw === null || raw === '' ? null : String(raw).trim().toUpperCase();
    if (value !== null && !TEJ_BENEFICIARY_CATEGORIES.includes(value)) {
      throw new Error('La catégorie TEJ doit être PP ou PM.');
    }
    result.beneficiary_category = value;
  }
  if (has('beneficiary_id_type')) {
    const raw = body.beneficiary_id_type;
    const value = raw === null || raw === '' ? 'MF' : String(raw).trim().toUpperCase();
    if (!TEJ_BENEFICIARY_ID_TYPES.includes(value)) {
      throw new Error('Type d’identifiant TEJ invalide.');
    }
    result.beneficiary_id_type = value;
  }
  if (has('beneficiary_resident')) {
    const value = Number(body.beneficiary_resident);
    if (value !== 0 && value !== 1) {
      throw new Error('L’indicateur de résidence TEJ doit être 0 ou 1.');
    }
    result.beneficiary_resident = value;
  }
  if (has('beneficiary_country')) {
    const raw = body.beneficiary_country;
    const value = raw === null || raw === '' ? null : String(raw).trim().toUpperCase();
    if (value !== null && !/^[A-Z]{2,3}$/.test(value)) {
      throw new Error('Le pays TEJ doit être un code ISO (ex: TN).');
    }
    result.beneficiary_country = value;
  }
  if (has('beneficiary_activity')) {
    const raw = body.beneficiary_activity;
    result.beneficiary_activity = raw === null || raw === '' ? null : String(raw).trim();
  }
  if (has('beneficiary_phone')) {
    const raw = body.beneficiary_phone;
    result.beneficiary_phone = raw === null || raw === '' ? null : String(raw).trim();
  }
  if (has('beneficiary_birth_date')) {
    const raw = body.beneficiary_birth_date;
    const value = raw === null || raw === '' ? null : String(raw).trim();
    if (value !== null && !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw new Error('Date de naissance TEJ invalide (AAAA-MM-JJ).');
    }
    result.beneficiary_birth_date = value;
  }
  if (has('default_tej_operation_code')) {
    const raw = body.default_tej_operation_code;
    const value = raw === null || raw === '' ? null : String(raw).trim().toUpperCase();
    if (value !== null && !isTejOperationCode(value)) {
      throw new Error('Code d’opération TEJ inconnu.');
    }
    result.default_tej_operation_code = value;
  }
  return result;
}

function generatePurchaseNumber(db: any): string {
  const dateStr = businessDateKey();
  const prefix = `PO-${dateStr}-`;
  const countRow: any = db.prepare(`
    SELECT COUNT(*) as cnt FROM purchases WHERE purchase_number LIKE ?
  `).get(`${prefix}%`);
  const seq = ((countRow?.cnt || 0) + 1).toString().padStart(4, '0');
  return `${prefix}${seq}`;
}

function generateSupplierTicketNumber(db: any): string {
  const dateStr = businessDateKey();
  const prefix = `STKT-${dateStr}-`;
  const countRow: any = db.prepare(`
    SELECT COUNT(*) as cnt FROM supplier_debt_tickets WHERE ticket_number LIKE ?
  `).get(`${prefix}%`);
  const seq = ((countRow?.cnt || 0) + 1).toString().padStart(4, '0');
  return `${prefix}${seq}`;
}

// ==========================================
// Suppliers
// ==========================================

// GET /api/suppliers - list all suppliers with outstanding debt
suppliersRouter.get('/', (req: Request, res: Response) => {
  const db = getDb();
  const { active = '1' } = req.query;
  let query = 'SELECT * FROM suppliers WHERE 1=1';
  if (active === '1') {
    query += ' AND (active = 1 OR active IS NULL)';
  }
  query += ' ORDER BY name ASC';
  const suppliers: any[] = db.prepare(query).all();

  const enriched = suppliers.map((s) => {
    const debtSummary: any = db.prepare(`
      SELECT
        COALESCE(SUM(remaining_amount), 0) as total_debt,
        COUNT(*) as open_ticket_count
      FROM supplier_debt_tickets
      WHERE supplier_id = ? AND status IN ('UNPAID', 'PARTIALLY_PAID')
    `).get(s.id);

    return {
      ...s,
      total_debt: round3(debtSummary?.total_debt || 0),
      open_ticket_count: debtSummary?.open_ticket_count || 0
    };
  });

  res.json(enriched);
});

// GET /api/suppliers/:id - single supplier
suppliersRouter.get('/:id', (req: Request, res: Response) => {
  const db = getDb();
  const supplier: any = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(req.params.id);

  if (!supplier) {
    res.status(404).json({ error: 'Fournisseur introuvable' });
    return;
  }

  const debtSummary: any = db.prepare(`
    SELECT
      COALESCE(SUM(remaining_amount), 0) as total_debt,
      COUNT(*) as open_ticket_count
    FROM supplier_debt_tickets
    WHERE supplier_id = ? AND status IN ('UNPAID', 'PARTIALLY_PAID')
  `).get(supplier.id);

  const debtTickets = db.prepare(`
    SELECT * FROM supplier_debt_tickets
    WHERE supplier_id = ?
    ORDER BY date ASC, created_at ASC
  `).all(supplier.id);

  res.json({
    ...supplier,
    total_debt: round3(debtSummary?.total_debt || 0),
    open_ticket_count: debtSummary?.open_ticket_count || 0,
    debt_tickets: debtTickets
  });
});

// POST /api/suppliers - create supplier
suppliersRouter.post('/', (req: Request, res: Response) => {
  const {
    name,
    phone = null,
    address = null,
    matricule_fiscal = null,
    email = null,
    default_purchase_tax_profile_id = null
  } = req.body;

  let tejFields: Record<string, any>;
  try {
    tejFields = normalizeSupplierTejInput(req.body);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
    return;
  }

  if (!name) {
    res.status(400).json({ error: 'Le nom du fournisseur est requis.' });
    return;
  }

  const mfCheck = validateMfForWrite(matricule_fiscal);
  if (!mfCheck.ok) {
    res.status(400).json({ error: `Matricule fiscal invalide : ${mfCheck.error}` });
    return;
  }

  const db = getDb();
  let purchaseProfileId: string | null;
  try {
    purchaseProfileId = normalizePurchaseTaxProfileId(
      db,
      default_purchase_tax_profile_id,
      'profil fiscal d’achat du fournisseur'
    );
  } catch (err: any) {
    res.status(err.status || 400).json({ error: err.message });
    return;
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO suppliers (
      id, name, phone, address, matricule_fiscal, email,
      default_purchase_tax_profile_id,
      beneficiary_category, beneficiary_id_type, beneficiary_resident,
      beneficiary_country, beneficiary_activity, beneficiary_phone,
      beneficiary_birth_date, default_tej_operation_code,
      created_at, updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    name.trim(),
    phone ? String(phone).trim() : null,
    address ? String(address).trim() : null,
    matricule_fiscal ? String(matricule_fiscal).trim() : null,
    email ? String(email).trim() : null,
    purchaseProfileId,
    tejFields.beneficiary_category ?? null,
    tejFields.beneficiary_id_type ?? 'MF',
    tejFields.beneficiary_resident ?? 1,
    tejFields.beneficiary_country ?? null,
    tejFields.beneficiary_activity ?? null,
    tejFields.beneficiary_phone ?? null,
    tejFields.beneficiary_birth_date ?? null,
    tejFields.default_tej_operation_code ?? null,
    now,
    now
  );

  const created = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);
  res.status(201).json(created);
});

// PUT /api/suppliers/:id - update supplier
suppliersRouter.put('/:id', (req: Request, res: Response) => {
  const { name, phone, address, matricule_fiscal, email, default_purchase_tax_profile_id } = req.body;
  const db = getDb();

  const existing: any = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'Fournisseur introuvable' });
    return;
  }

  if (matricule_fiscal !== undefined) {
    const mfCheck = validateMfForWrite(matricule_fiscal);
    if (!mfCheck.ok) {
      res.status(400).json({ error: `Matricule fiscal invalide : ${mfCheck.error}` });
      return;
    }
  }

  let tejFields: Record<string, any>;
  try {
    tejFields = normalizeSupplierTejInput(req.body);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
    return;
  }

  let purchaseProfileId: string | null | undefined;
  if (default_purchase_tax_profile_id !== undefined) {
    try {
      purchaseProfileId = normalizePurchaseTaxProfileId(
        db,
        default_purchase_tax_profile_id,
        'profil fiscal d’achat du fournisseur'
      );
    } catch (err: any) {
      res.status(err.status || 400).json({ error: err.message });
      return;
    }
  }

  const now = new Date().toISOString();
  db.prepare(`
    UPDATE suppliers
    SET name = COALESCE(?, name),
        phone = ?,
        address = ?,
        matricule_fiscal = ?,
        email = ?,
        default_purchase_tax_profile_id = CASE WHEN ? = 1 THEN ? ELSE default_purchase_tax_profile_id END,
        updated_at = ?
    WHERE id = ?
  `).run(
    name !== undefined ? name.trim() : null,
    phone !== undefined ? (phone ? String(phone).trim() : null) : existing.phone,
    address !== undefined ? (address ? String(address).trim() : null) : existing.address,
    matricule_fiscal !== undefined ? (matricule_fiscal ? String(matricule_fiscal).trim() : null) : existing.matricule_fiscal,
    email !== undefined ? (email ? String(email).trim() : null) : existing.email,
    purchaseProfileId !== undefined ? 1 : 0,
    purchaseProfileId ?? null,
    now,
    req.params.id
  );

  const tejKeys = Object.keys(tejFields);
  if (tejKeys.length > 0) {
    const sets = tejKeys.map(key => `${key} = ?`).join(', ');
    db.prepare(`UPDATE suppliers SET ${sets}, updated_at = ? WHERE id = ?`).run(
      ...tejKeys.map(key => tejFields[key]),
      now,
      req.params.id
    );
  }

  const updated = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(req.params.id);
  res.json(updated);
});

// DELETE /api/suppliers/:id - delete or soft-delete supplier
suppliersRouter.delete('/:id', (req: Request, res: Response) => {
  const db = getDb();
  const supplier: any = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(req.params.id);
  if (!supplier) {
    res.status(404).json({ error: 'Fournisseur introuvable' });
    return;
  }

  // Check references: purchases, debt tickets and supplier payments
  const hasPurchases: any = db.prepare('SELECT COUNT(*) as count FROM purchases WHERE supplier_id = ?').get(req.params.id);
  const hasTickets: any = db.prepare('SELECT COUNT(*) as count FROM supplier_debt_tickets WHERE supplier_id = ?').get(req.params.id);
  const hasPayments: any = db.prepare('SELECT COUNT(*) as count FROM supplier_payments WHERE supplier_id = ?').get(req.params.id);

  const isReferenced = (hasPurchases?.count > 0) || (hasTickets?.count > 0) || (hasPayments?.count > 0);

  if (isReferenced) {
    db.prepare('UPDATE suppliers SET active = 0, updated_at = ? WHERE id = ?').run(new Date().toISOString(), req.params.id);
    res.json({ success: true, soft_deleted: true, id: req.params.id, message: 'Fournisseur désactivé (conservé dans l’historique des achats et des dettes)' });
  } else {
    db.prepare('DELETE FROM suppliers WHERE id = ?').run(req.params.id);
    res.json({ success: true, soft_deleted: false, id: req.params.id, message: 'Fournisseur supprimé définitivement' });
  }
});

// GET /api/suppliers/:id/tickets - list supplier debt tickets
suppliersRouter.get('/:id/tickets', (req: Request, res: Response) => {
  const db = getDb();
  const { status = 'OPEN' } = req.query;

  let query = `
    SELECT sdt.*, p.purchase_number
    FROM supplier_debt_tickets sdt
    LEFT JOIN purchases p ON sdt.purchase_id = p.id
    WHERE sdt.supplier_id = ?
  `;
  const params: any[] = [req.params.id];

  if (status === 'OPEN') {
    query += ` AND sdt.status IN ('UNPAID', 'PARTIALLY_PAID')`;
  } else if (status === 'PAID') {
    query += ` AND sdt.status = 'PAID'`;
  }

  query += ` ORDER BY sdt.date ASC, sdt.created_at ASC`;

  const tickets = db.prepare(query).all(...params);
  res.json(tickets);
});

// Handler for supplier debt payments
const handleSupplierPayment = (req: Request, res: Response) => {
  const { amount, payment_method = 'Cash', notes = '', date } = req.body;

  let validAmount: number;
  let validDate: string | null;
  try {
    validAmount = requireFinitePositive(amount, 'montant du règlement');
    validDate = requirePastTimestamp(date, 'date du règlement');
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

  const idem = beginIdempotentRequest(db, req, res, 'SUPPLIER_PAYMENT', req.params.id);
  if (idem.kind === 'REPLAYED') return;
  const requestId = idem.kind === 'CLAIMED' ? idem.requestId : null;

  try {
    // If payment method is CHEQUE or TRAITE, the issued instrument is written
    // by allocateSupplierPayment inside the same transaction (direction ISSUED).
    const methodUpper = String(payment_method || '').toUpperCase();
    if ((methodUpper.includes('CHEQUE') || methodUpper.includes('TRAITE') || methodUpper.includes('VIREMENT'))
      && !isModuleEnabledInDb('commercial_paper')) {
      res.status(422).json({
        error: 'Les chèques, traites et virements sont désactivés.',
        code: 'INSTRUMENTS_DISABLED'
      });
      return;
    }
    const paper = (methodUpper.includes('CHEQUE') || methodUpper.includes('TRAITE'))
      ? {
          type: (methodUpper.includes('TRAITE') ? 'TRAITE' : 'CHEQUE') as 'CHEQUE' | 'TRAITE',
          paperNumber: req.body.paper_number
            || `${methodUpper.includes('TRAITE') ? 'TR' : 'CHQ'}-SUP-${Date.now().toString().slice(-6)}`,
          bankName: req.body.bank_name || 'BIAT',
          agency: req.body.agency || null,
          dueDate: req.body.due_date || validDate || undefined,
          notes: notes || undefined
        }
      : null;

    const result = allocateSupplierPayment(db, {
      supplierId: req.params.id,
      amount: validAmount,
      paymentMethod: payment_method,
      notes,
      date: validDate ?? undefined,
      requestId,
      paper
    });

    const debtSummary: any = db.prepare(`
      SELECT COALESCE(SUM(remaining_amount), 0) as total_debt
      FROM supplier_debt_tickets
      WHERE supplier_id = ? AND status IN ('UNPAID', 'PARTIALLY_PAID')
    `).get(req.params.id);

    writeAudit(db, actorFromContext(req.auth), {
      action: 'SUPPLIER_PAYMENT_RECORDED',
      entity_type: 'SUPPLIER_PAYMENT',
      entity_id: result.payment_id,
      after: {
        ...result,
        remaining_balance: round3(debtSummary?.total_debt || 0)
      }
    });

    res.status(200).json({
      success: true,
      allocated: result.amount_allocated,
      remaining_balance: round3(debtSummary?.total_debt || 0),
      ...result
    });
  } catch (err: any) {
    res.status(400).json({ error: sanitizeErrorMessage(err, 'Échec du paiement fournisseur') });
  }
};

// POST /api/suppliers/:id/payments & /debt/repay & /pay-debt - record payment to supplier (FIFO oldest first)
suppliersRouter.post('/:id/payments', handleSupplierPayment);
suppliersRouter.post('/:id/debt/repay', handleSupplierPayment);
suppliersRouter.post('/:id/pay-debt', handleSupplierPayment);

// GET /api/suppliers/:id/statement - document ledger (purchases, payments, returns)
suppliersRouter.get('/:id/statement', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const supplier: any = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(req.params.id);
    if (!supplier) {
      res.status(404).json({ error: 'Fournisseur introuvable' });
      return;
    }

    const purchases = db.prepare(`
      SELECT id, purchase_number as reference, date, total_amount, has_invoice, payment_status, payment_method, created_at
      FROM purchases WHERE supplier_id = ?
    `).all(req.params.id) as any[];
    const payments = db.prepare(`
      SELECT id, date, amount, payment_method, notes, created_at
      FROM supplier_payments WHERE supplier_id = ?
    `).all(req.params.id) as any[];
    const returns = db.prepare(`
      SELECT id, return_number as reference, date, total_ttc, is_fiscal, reason, created_at
      FROM purchase_returns WHERE supplier_id = ?
    `).all(req.params.id) as any[];
    const withholdings = db.prepare(`
      SELECT a.id, a.date, a.amount, a.created_at,
        c.certificate_number as reference, c.party_name
      FROM supplier_withholding_allocations a
      JOIN withholding_certificates c ON c.id = a.certificate_id
      WHERE a.supplier_id = ? AND a.reversed_at IS NULL
    `).all(req.params.id) as any[];

    const paidAtPurchase = purchases.filter(row => row.payment_status === 'PAID');
    const entries: any[] = [
      ...purchases.map(row => ({
        id: row.id,
        entry_type: 'PURCHASE',
        reference: row.reference,
        date: row.date,
        description: `${Number(row.has_invoice) === 0 ? 'Achat sans facture' : 'Achat avec facture'} — ${row.payment_status === 'PAID' ? 'payé' : 'à crédit'}`,
        debit: round3(Number(row.total_amount) || 0),
        credit: 0,
        created_at: row.created_at
      })),
      ...payments.map(row => ({
        id: row.id,
        entry_type: 'PAYMENT',
        reference: row.payment_method || 'Règlement',
        date: row.date,
        description: row.notes || 'Règlement fournisseur',
        debit: 0,
        credit: round3(Number(row.amount) || 0),
        created_at: row.created_at
      })),
      ...paidAtPurchase.map(row => ({
        id: `${row.id}-paid`,
        entry_type: 'PAYMENT',
        reference: row.payment_method || 'Comptant',
        date: row.date,
        description: 'Règlement comptant à l’achat',
        debit: 0,
        credit: round3(Number(row.total_amount) || 0),
        created_at: row.created_at
      })),
      ...returns.map(row => ({
        id: row.id,
        entry_type: 'PURCHASE_RETURN',
        reference: row.reference,
        date: row.date,
        description: `${Number(row.is_fiscal) === 0 ? 'Retour interne' : 'Avoir fournisseur'} — ${row.reason || 'Retour fournisseur'}`,
        debit: 0,
        credit: round3(Number(row.total_ttc) || 0),
        created_at: row.created_at
      })),
      ...withholdings.map(row => ({
        id: row.id,
        entry_type: 'WITHHOLDING',
        reference: row.reference,
        date: row.date,
        description: `Retenue à la source — ${row.party_name}`,
        debit: 0,
        credit: round3(Number(row.amount) || 0),
        created_at: row.created_at
      }))
    ].sort((a, b) => {
      const dateCompare = String(a.date).slice(0, 10).localeCompare(String(b.date).slice(0, 10));
      return dateCompare !== 0 ? dateCompare : String(a.created_at).localeCompare(String(b.created_at));
    });

    let running = 0;
    const withRunning = entries.map(entry => {
      running = round3(running + entry.debit - entry.credit);
      return { ...entry, running_balance: running };
    });

    const totalDebit = round3(withRunning.reduce((sum, entry) => sum + entry.debit, 0));
    const totalCredit = round3(withRunning.reduce((sum, entry) => sum + entry.credit, 0));
    const debtSummary: any = db.prepare(`
      SELECT COALESCE(SUM(remaining_amount), 0) as total_debt
      FROM supplier_debt_tickets
      WHERE supplier_id = ? AND status IN ('UNPAID', 'PARTIALLY_PAID')
    `).get(req.params.id);
    const openDebt = round3(Number(debtSummary?.total_debt) || 0);
    const creditBalance = round3(Number(supplier.credit_balance) || 0);
    const documentNet = round3(totalDebit - totalCredit);
    const netPosition = round3(openDebt - creditBalance);

    res.json({
      supplier: {
        id: supplier.id,
        name: supplier.name,
        phone: supplier.phone,
        address: supplier.address,
        matricule_fiscal: supplier.matricule_fiscal
      },
      entries: withRunning,
      summary: {
        purchase_total: round3(purchases.reduce((sum, row) => sum + (Number(row.total_amount) || 0), 0)),
        purchase_with_invoice_total: round3(purchases
          .filter(row => Number(row.has_invoice) !== 0)
          .reduce((sum, row) => sum + (Number(row.total_amount) || 0), 0)),
        purchase_without_invoice_total: round3(purchases
          .filter(row => Number(row.has_invoice) === 0)
          .reduce((sum, row) => sum + (Number(row.total_amount) || 0), 0)),
        payment_total: round3(
          payments.reduce((sum, row) => sum + (Number(row.amount) || 0), 0) +
          paidAtPurchase.reduce((sum, row) => sum + (Number(row.total_amount) || 0), 0)
        ),
        return_total: round3(returns.reduce((sum, row) => sum + (Number(row.total_ttc) || 0), 0)),
        return_fiscal_total: round3(returns
          .filter(row => Number(row.is_fiscal) !== 0)
          .reduce((sum, row) => sum + (Number(row.total_ttc) || 0), 0)),
        return_internal_total: round3(returns
          .filter(row => Number(row.is_fiscal) === 0)
          .reduce((sum, row) => sum + (Number(row.total_ttc) || 0), 0)),
        withholding_total: round3(
          withholdings.reduce((sum, row) => sum + (Number(row.amount) || 0), 0)
        ),
        total_debit: totalDebit,
        total_credit: totalCredit,
        document_net: documentNet,
        open_debt: openDebt,
        credit_balance: creditBalance,
        net_position: netPosition,
        reconciled: Math.abs(documentNet - netPosition) < 0.002
      }
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur lors du relevé fournisseur.' });
  }
});

// POST /api/suppliers/:id/credit/apply - settle open debt from supplier credit
suppliersRouter.post('/:id/credit/apply', (req: Request, res: Response) => {
  let date: string;
  try {
    date = requirePastTimestamp(req.body?.date, 'date d’application du crédit') ?? new Date().toISOString();
  } catch (err: any) {
    res.status(400).json({ error: err.message });
    return;
  }

  const db = getDb();
  try {
    ensurePeriodOpen(db, date);
  } catch (err) {
    if (err instanceof FiscalPeriodError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    throw err;
  }

  const idem = beginIdempotentRequest(db, req, res, 'SUPPLIER_CREDIT_APPLY', req.params.id);
  if (idem.kind === 'REPLAYED') return;
  const requestId = idem.kind === 'CLAIMED' ? idem.requestId : null;

  try {
    const result = applySupplierCredit(db, {
      supplierId: req.params.id,
      amount: req.body?.amount,
      date,
      notes: req.body?.notes,
      requestId
    });
    if (result.application) {
      writeAudit(db, actorFromContext(req.auth), {
        action: 'SUPPLIER_CREDIT_APPLIED',
        entity_type: 'SUPPLIER_CREDIT_APPLICATION',
        entity_id: result.application.id,
        after: result
      });
    }
    res.json(result);
  } catch (err) {
    if (err instanceof SupplierCreditError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    res.status(400).json({ error: sanitizeErrorMessage(err, 'Échec de l’application du crédit fournisseur') });
  }
});

// ==========================================
// Purchases (Raw Materials & Resale Goods)
// ==========================================

// GET /api/purchases - list purchases
purchasesRouter.get('/', (req: Request, res: Response) => {
  const db = getDb();
  const purchases = db.prepare(`
    SELECT p.*, s.name as supplier_name,
      (SELECT COUNT(*) FROM purchase_items pi WHERE pi.purchase_id = p.id) as item_count,
      sdt.remaining_amount as debt_remaining,
      sdt.total_amount as debt_ticket_total,
      CASE
        WHEN p.payment_status = 'PAID' THEN p.total_amount
        WHEN sdt.id IS NOT NULL THEN COALESCE((
          SELECT SUM(spa.amount_allocated)
          FROM supplier_payment_allocations spa
          WHERE spa.ticket_id = sdt.id
        ), 0)
        ELSE 0
      END as cash_paid,
      CASE
        WHEN p.payment_status = 'PAID' THEN 0
        WHEN sdt.id IS NOT NULL THEN sdt.remaining_amount
        ELSE p.total_amount
      END as debt_amount,
      COALESCE((SELECT SUM(pr.total_ttc) FROM purchase_returns pr WHERE pr.purchase_id = p.id), 0) as returned_total,
      COALESCE((
        SELECT SUM(swa.amount)
        FROM supplier_withholding_allocations swa
        WHERE swa.purchase_id = p.id AND swa.reversed_at IS NULL
      ), 0) as withholding_amount
    FROM purchases p
    JOIN suppliers s ON p.supplier_id = s.id
    LEFT JOIN supplier_debt_tickets sdt ON sdt.purchase_id = p.id
    ORDER BY p.date DESC, p.created_at DESC
  `).all();

  res.json(purchases);
});

// GET /api/purchases/:id - single purchase details with items
purchasesRouter.get('/:id', (req: Request, res: Response) => {
  const db = getDb();
  const purchase: any = db.prepare(`
    SELECT p.*, s.name as supplier_name,
      sdt.remaining_amount as debt_remaining,
      sdt.total_amount as debt_ticket_total,
      CASE
        WHEN p.payment_status = 'PAID' THEN p.total_amount
        WHEN sdt.id IS NOT NULL THEN COALESCE((
          SELECT SUM(spa.amount_allocated)
          FROM supplier_payment_allocations spa
          WHERE spa.ticket_id = sdt.id
        ), 0)
        ELSE 0
      END as cash_paid,
      CASE
        WHEN p.payment_status = 'PAID' THEN 0
        WHEN sdt.id IS NOT NULL THEN sdt.remaining_amount
        ELSE p.total_amount
      END as debt_amount,
      COALESCE((SELECT SUM(pr.total_ttc) FROM purchase_returns pr WHERE pr.purchase_id = p.id), 0) as returned_total,
      COALESCE((
        SELECT SUM(swa.amount)
        FROM supplier_withholding_allocations swa
        WHERE swa.purchase_id = p.id AND swa.reversed_at IS NULL
      ), 0) as withholding_amount
    FROM purchases p
    JOIN suppliers s ON p.supplier_id = s.id
    LEFT JOIN supplier_debt_tickets sdt ON sdt.purchase_id = p.id
    WHERE p.id = ?
  `).get(req.params.id);

  if (!purchase) {
    res.status(404).json({ error: 'Achat introuvable' });
    return;
  }

  const items = db.prepare(`
    SELECT pi.*,
      COALESCE(pr.name, sk.name) as item_name,
      sk.base_uom as item_category_or_size,
      sk.base_uom as material_unit,
      l.lot_code as lot_code,
      l.expiry_date as expiry_date,
      (SELECT GROUP_CONCAT(se.serial_number, ', ')
         FROM serials se WHERE se.purchase_item_id = pi.id) as serial_numbers,
      COALESCE((
        SELECT SUM(pri.quantity_returned)
        FROM purchase_return_items pri
        WHERE pri.purchase_item_id = pi.id
      ), 0) as returned_quantity,
      ROUND(pi.quantity - COALESCE((
        SELECT SUM(pri.quantity_returned)
        FROM purchase_return_items pri
        WHERE pri.purchase_item_id = pi.id
      ), 0), 3) as returnable_quantity
    FROM purchase_items pi
    JOIN skus sk ON pi.sku_id = sk.id
    LEFT JOIN products pr ON pr.id = sk.product_id
    LEFT JOIN lots l ON l.id = pi.lot_id
    WHERE pi.purchase_id = ?
  `).all(req.params.id);

  const returns = db.prepare(`
    SELECT * FROM purchase_returns
    WHERE purchase_id = ?
    ORDER BY date DESC, created_at DESC
  `).all(req.params.id);

  const serials = db.prepare(`
    SELECT se.id, se.purchase_item_id, se.serial_number, se.status, se.warranty_until
    FROM serials se
    JOIN purchase_items pi ON pi.id = se.purchase_item_id
    WHERE pi.purchase_id = ?
    ORDER BY se.serial_number ASC
  `).all(req.params.id);

  res.json({ ...purchase, items, returns, serials });
});

// GET /api/purchases/:id/returns - supplier credit notes for this purchase
purchasesRouter.get('/:id/returns', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const purchase = db.prepare('SELECT id FROM purchases WHERE id = ?').get(req.params.id);
    if (!purchase) {
      res.status(404).json({ error: 'Achat introuvable.' });
      return;
    }
    const rows = db.prepare(`
      SELECT * FROM purchase_returns
      WHERE purchase_id = ?
      ORDER BY date DESC, created_at DESC
    `).all(req.params.id);
    res.json(rows);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur lors de la récupération des retours fournisseur.' });
  }
});

// POST /api/purchases/:id/void - cancel a purchase by issuing a full supplier
// return, then mark the purchase void. Never deletes the original row.
purchasesRouter.post('/:id/void', (req: Request, res: Response) => {
  const db = getDb();
  const reason = String(req.body?.reason || '').trim();
  if (reason.length < 3) {
    res.status(400).json({ error: 'Le motif d’annulation est obligatoire (3 caractères minimum).' });
    return;
  }

  const purchase: any = db.prepare('SELECT * FROM purchases WHERE id = ?').get(req.params.id);
  if (!purchase) {
    res.status(404).json({ error: 'Achat introuvable.' });
    return;
  }
  if (purchase.voided_at) {
    res.status(409).json({ error: 'Cet achat est déjà annulé.', code: 'ALREADY_VOIDED' });
    return;
  }
  const priorReturns: any = db.prepare('SELECT COUNT(*) AS count FROM purchase_returns WHERE purchase_id = ?').get(purchase.id);
  if (Number(priorReturns?.count || 0) > 0) {
    res.status(409).json({
      error: 'Cet achat a déjà des retours ; utilisez le retour fournisseur pour le solde restant.',
      code: 'PURCHASE_HAS_RETURNS'
    });
    return;
  }

  // An issued cheque/traite is a live bank instrument. A void cannot cancel it
  // safely, so require the operator to settle/cancel the paper first.
  const openPaper: any = db.prepare(`
    SELECT COUNT(*) AS count FROM commercial_paper
    WHERE purchase_id = ? AND status != 'ANNULE'
  `).get(purchase.id);
  if (Number(openPaper?.count || 0) > 0) {
    res.status(409).json({
      error: 'Un effet émis (chèque/traite) est encore ouvert : annulez-le ou attendez son encaissement avant d’annuler l’achat.',
      code: 'ISSUED_PAPER_OPEN'
    });
    return;
  }

  const items = db.prepare(`
    SELECT pi.id, pi.quantity,
      (SELECT GROUP_CONCAT(se.id)
         FROM serials se
         WHERE se.purchase_item_id = pi.id AND se.status = 'IN_STOCK') AS serial_ids
    FROM purchase_items pi
    WHERE pi.purchase_id = ?
  `).all(purchase.id) as Array<{ id: string; quantity: number; serial_ids: string | null }>;
  if (items.length === 0) {
    res.status(409).json({ error: 'Aucune ligne d’achat à annuler.' });
    return;
  }

  const now = new Date().toISOString();
  try {
    ensurePeriodOpen(db, now);
  } catch (err) {
    if (err instanceof FiscalPeriodError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    throw err;
  }

  const idem = beginIdempotentRequest(db, req, res, 'PURCHASE_VOID', req.params.id);
  if (idem.kind === 'REPLAYED') return;
  const requestId = idem.kind === 'CLAIMED' ? idem.requestId : null;

  try {
    const result = createPurchaseReturn(db, {
      purchaseId: purchase.id,
      date: now,
      reason: `[ANNULATION] ${reason}`,
      notes: req.body?.notes ?? null,
      items: items.map((item) => ({
        purchase_item_id: item.id,
        quantity: Number(item.quantity),
        serial_ids: item.serial_ids ? String(item.serial_ids).split(',') : undefined
      })),
      requestId,
      actor: req.auth?.cashier_name || null,
      shop: getShopSettingsFromDb(db)
    });

    db.prepare(`
      UPDATE purchases
      SET voided_at = ?, voided_by = ?, void_reason = ?
      WHERE id = ? AND voided_at IS NULL
    `).run(now, req.auth?.cashier_name || 'Administrateur', reason, purchase.id);

    writeAudit(db, actorFromContext(req.auth), {
      action: 'PURCHASE_VOIDED',
      entity_type: 'PURCHASE',
      entity_id: purchase.id,
      before: purchase,
      after: { voided_at: now, void_reason: reason },
      metadata: { return_id: result.return.id, return_number: result.return.return_number }
    });

    res.status(201).json({
      ...result,
      purchase: db.prepare('SELECT * FROM purchases WHERE id = ?').get(purchase.id)
    });
  } catch (err) {
    if (err instanceof PurchaseReturnError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    res.status(400).json({ error: sanitizeErrorMessage(err, 'Échec de l’annulation de l’achat') });
  }
});

// POST /api/purchases/:id/returns - return goods and issue AVF credit note
purchasesRouter.post('/:id/returns', (req: Request, res: Response) => {
  let date: string;
  try {
    date = requirePastTimestamp(req.body?.date, 'date du retour') ?? new Date().toISOString();
  } catch (err: any) {
    res.status(400).json({ error: err.message });
    return;
  }

  const db = getDb();
  try {
    ensurePeriodOpen(db, date);
  } catch (err) {
    if (err instanceof FiscalPeriodError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    throw err;
  }

  const idem = beginIdempotentRequest(db, req, res, 'PURCHASE_RETURN', req.params.id);
  if (idem.kind === 'REPLAYED') return;
  const requestId = idem.kind === 'CLAIMED' ? idem.requestId : null;

  try {
    const result = createPurchaseReturn(db, {
      purchaseId: req.params.id,
      date,
      reason: req.body?.reason,
      notes: req.body?.notes,
      items: req.body?.items,
      requestId,
      actor: req.auth?.cashier_name || null,
      shop: getShopSettingsFromDb(db)
    });
    writeAudit(db, actorFromContext(req.auth), {
      action: result.return.is_fiscal === 0 ? 'PURCHASE_RETURN_INTERNAL' : 'PURCHASE_RETURN_CREATED',
      entity_type: 'PURCHASE_RETURN',
      entity_id: result.return.id,
      after: result.return
    });
    res.status(201).json(result);
  } catch (err) {
    if (err instanceof PurchaseReturnError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    res.status(400).json({ error: sanitizeErrorMessage(err, 'Échec du retour fournisseur') });
  }
});

// POST /api/purchases - record purchase (immediate stock increase, cash vs credit debt ticket)
purchasesRouter.post('/', (req: Request, res: Response) => {
  const {
    supplier_id,
    supplier_invoice_number = null,
    has_invoice = 1,
    date: rawDate = new Date().toISOString(),
    payment_date = null,
    notes = '',
    items = [],
    payment_method = 'CASH',
    check_number = null,
    check_bank = null,
    traite_number = null,
    traite_bank = null,
    traite_due_date = null,
    transfer_reference = null,
    transfer_bank = null
  } = req.body;

  const hasInvoice = has_invoice === false || has_invoice === 0 || has_invoice === '0' ? 0 : 1;
  const stockOrigin = hasInvoice === 1 ? 'INVOICE' : 'NO_INVOICE';
  const effectiveSupplierInvoiceNumber = hasInvoice === 1 ? supplier_invoice_number : null;

  let date: string;
  try {
    date = requirePastTimestamp(rawDate, "date de l'achat") ?? new Date().toISOString();
  } catch (err: any) {
    res.status(400).json({ error: err.message });
    return;
  }

  let paymentDate: string;
  try {
    paymentDate = requirePastTimestamp(payment_date ?? date, 'date de paiement') ?? date;
    if (paymentDate.slice(0, 10) < date.slice(0, 10)) {
      res.status(400).json({ error: 'La date de paiement ne peut pas précéder la date d’achat.' });
      return;
    }
  } catch (err: any) {
    res.status(400).json({ error: err.message });
    return;
  }

  try {
    ensurePeriodOpen(getDb(), date);
  } catch (err) {
    if (err instanceof FiscalPeriodError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    throw err;
  }

  let rawItems = Array.isArray(items) ? [...items] : [];
  if (rawItems.length === 0 && req.body.item_id) {
    rawItems.push({
      sku_id: req.body.item_id,
      quantity: req.body.quantity,
      unit_cost: req.body.unit_cost
    });
  }

  if (!supplier_id || rawItems.length === 0) {
    res.status(400).json({ error: 'supplier_id et au moins un article sont requis.' });
    return;
  }

  const db = getDb();
  const supplier: any = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(supplier_id);
  if (!supplier) {
    res.status(404).json({ error: 'Fournisseur introuvable' });
    return;
  }

  const purchaseId = crypto.randomUUID();
  let purchaseNumber = generatePurchaseNumber(db);
  const now = new Date().toISOString();

  let totalAmount = 0;
  const processedItems: any[] = [];

  for (const item of rawItems) {
    let qty: number;
    let unitCost: number;
    try {
      qty = requireFinitePositive(item.quantity, "quantité de l'article");
      unitCost = round3(requireFiniteNonNegative(item.unit_cost, 'coût unitaire', 0));
    } catch (err: any) {
      res.status(400).json({ error: err.message });
      return;
    }
    const lineTotal = multiplyMoney(unitCost, qty);

    if (!item.sku_id) {
      res.status(400).json({ error: 'sku_id est requis pour chaque ligne d’achat' });
      return;
    }

    // Line override > item default > purchase header > supplier default > shop default.
    // The header profile is applied by computePurchaseTax when a line has no profile.
    // An achat sans facture carries no tax profile at all: the full price is the cost.
    let itemProfileId = hasInvoice === 0
      ? null
      : (item.tax_profile_id !== undefined && item.tax_profile_id !== null
        ? String(item.tax_profile_id).trim() || null
        : null);
    if (hasInvoice === 1 && !itemProfileId) {
      const defaultRow: any = item.sku_id
        ? db.prepare('SELECT purchase_tax_profile_id FROM skus WHERE id = ?').get(item.sku_id)
        : null;
      itemProfileId = defaultRow?.purchase_tax_profile_id || null;
    }
    if (hasInvoice === 1 && !itemProfileId && req.body.tax_profile_id === undefined) {
      itemProfileId = supplier.default_purchase_tax_profile_id || null;
    }

    let uomId: string | null = null;
    let qtyBase = qty;
    const sku: any = db.prepare('SELECT * FROM skus WHERE id = ?').get(item.sku_id);
    if (!sku) {
      res.status(404).json({ error: `SKU introuvable : ${item.sku_id}` });
      return;
    }
    if (item.uom_id) {
      const uom: any = db.prepare('SELECT * FROM sku_uoms WHERE id = ? AND sku_id = ?').get(item.uom_id, item.sku_id);
      if (!uom) {
        res.status(400).json({ error: `UoM introuvable pour ce SKU: ${item.uom_id}` });
        return;
      }
      uomId = uom.id;
      qtyBase = round3(qty * Number(uom.factor_to_base || 1));
    }

    // A lot-tracked SKU must name the real lot received. The lot is created (or
    // reused) inside the purchase transaction so stock never lands untraced.
    const rawLotCode = item.lot_code ?? item.lot ?? null;
    const lotCode = rawLotCode === null || rawLotCode === undefined ? '' : String(rawLotCode).trim();
    const rawExpiry = item.expiry_date ?? null;
    const expiryDate = rawExpiry === null || rawExpiry === undefined || String(rawExpiry).trim() === ''
      ? null
      : String(rawExpiry).trim();
    if (Number(sku.track_lots) === 1) {
      if (!lotCode) {
        res.status(400).json({
          error: `Un numéro de lot est obligatoire pour ${sku.name}.`,
          code: 'LOT_REQUIRED'
        });
        return;
      }
      if (expiryDate && !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) {
        res.status(400).json({ error: 'expiry_date doit être YYYY-MM-DD.', code: 'INVALID_LOT_EXPIRY' });
        return;
      }
    } else if (lotCode || expiryDate) {
      res.status(400).json({
        error: `Ce SKU ne suit pas les lots: ${sku.name}.`,
        code: 'LOTS_NOT_TRACKED'
      });
      return;
    }

    // Serialized units are identified per base unit at receipt. The serial
    // count must match the quantity exactly; the purchase is atomic.
    const rawSerials = item.serial_numbers ?? item.serials ?? null;
    let serialNumbers: string[] = [];
    if (Array.isArray(rawSerials)) {
      serialNumbers = rawSerials.map((value: any) => String(value ?? '').trim()).filter(Boolean);
    } else if (typeof rawSerials === 'string' && rawSerials.trim()) {
      serialNumbers = rawSerials.split(/[\n,;]+/).map(value => value.trim()).filter(Boolean);
    }
    if (Number(sku.track_serials) === 1) {
      const expectedSerials = Math.round(qtyBase);
      if (Math.abs(qtyBase - expectedSerials) > 0.0005) {
        res.status(400).json({
          error: `Un article sérialisé s’achète en unités entières: ${sku.name}.`,
          code: 'SERIAL_QUANTITY_NOT_INTEGER'
        });
        return;
      }
      if (serialNumbers.length !== expectedSerials) {
        res.status(400).json({
          error: `Séries / IMEI de ${sku.name}: ${serialNumbers.length} fourni(s) pour ${expectedSerials} unité(s).`,
          code: 'SERIAL_COUNT_MISMATCH'
        });
        return;
      }
      if (new Set(serialNumbers).size !== serialNumbers.length) {
        res.status(400).json({
          error: `Un numéro de série est répété sur la ligne ${sku.name}.`,
          code: 'SERIAL_DUPLICATE_IN_LINE'
        });
        return;
      }
      const placeholders = serialNumbers.map(() => '?').join(',');
      const existingSerial: any = db.prepare(`
        SELECT serial_number FROM serials
        WHERE sku_id = ? AND serial_number IN (${placeholders})
        LIMIT 1
      `).get(sku.id, ...serialNumbers);
      if (existingSerial) {
        res.status(409).json({
          error: `La série ${existingSerial.serial_number} est déjà enregistrée pour ${sku.name}.`,
          code: 'SERIAL_EXISTS'
        });
        return;
      }
    } else if (serialNumbers.length > 0) {
      res.status(400).json({
        error: `Ce SKU ne suit pas les numéros de série: ${sku.name}.`,
        code: 'SERIALS_NOT_TRACKED'
      });
      return;
    }

    totalAmount = addMoney(totalAmount, lineTotal);
    processedItems.push({
      ...item,
      sku_id: item.sku_id || null,
      uom_id: uomId,
      lot_code: lotCode || null,
      expiry_date: expiryDate,
      serial_numbers: serialNumbers.length > 0 ? serialNumbers : null,

      quantity: qty,
      qty_base: qtyBase,
      unit_cost: unitCost,
      total_cost: lineTotal,
      line_total: lineTotal,
      tax_profile_id: itemProfileId
    });
  }

  let purchaseTax;
  try {
    const requestedProfileId = req.body.tax_profile_id;
    const taxProfileOverride = hasInvoice === 0
      ? null
      : (requestedProfileId === undefined
        ? (supplier.default_purchase_tax_profile_id || undefined)
        : String(requestedProfileId).trim() || null);
    purchaseTax = computePurchaseTax(
      db,
      processedItems,
      date.slice(0, 10),
      taxProfileOverride
    );
  } catch (err) {
    if (err instanceof TaxCalculationError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    throw err;
  }
  totalAmount = purchaseTax.total_ttc;
  for (let index = 0; index < processedItems.length; index++) {
    const line = purchaseTax.lines[index];
    processedItems[index] = {
      ...processedItems[index],
      subtotal_ht: line.subtotal_ht,
      tva_amount: line.tva_amount,
      other_tax_amount: line.other_tax_amount,
      tax_total: line.tax_total,
      non_recoverable_tax_total: line.non_recoverable_tax_total,
      line_total_ttc: line.line_total_ttc,
      tax_breakdown_json: line.tax_breakdown_json
    };
  }

  // Multi-tender calculation & validation
  const method = String(payment_method || 'CASH').toUpperCase();
  let cashPaid = req.body.cash_paid !== undefined && req.body.cash_paid !== null ? Number(req.body.cash_paid) : null;
  let checkPaid = req.body.check_paid !== undefined && req.body.check_paid !== null ? Number(req.body.check_paid) : 0;
  let traitePaid = req.body.traite_paid !== undefined && req.body.traite_paid !== null ? Number(req.body.traite_paid) : 0;
  let transferPaid = req.body.transfer_paid !== undefined && req.body.transfer_paid !== null ? Number(req.body.transfer_paid) : 0;

  if (cashPaid === null) {
    if (method === 'CASH' && checkPaid === 0 && traitePaid === 0 && transferPaid === 0) {
      cashPaid = req.body.payment_status === 'CREDIT' ? 0 : totalAmount;
    } else if (method === 'CHEQUE' && checkPaid === 0) {
      checkPaid = totalAmount;
      cashPaid = 0;
    } else if (method === 'TRAITE' && traitePaid === 0) {
      traitePaid = totalAmount;
      cashPaid = 0;
    } else if (method === 'VIREMENT' && transferPaid === 0) {
      transferPaid = totalAmount;
      cashPaid = 0;
    } else if (method === 'CREDIT') {
      cashPaid = 0;
    } else {
      cashPaid = 0;
    }
  }

  cashPaid = round3(cashPaid || 0);
  checkPaid = round3(checkPaid || 0);
  traitePaid = round3(traitePaid || 0);
  transferPaid = round3(transferPaid || 0);

  if (!Number.isFinite(cashPaid) || cashPaid < 0 ||
      !Number.isFinite(checkPaid) || checkPaid < 0 ||
      !Number.isFinite(traitePaid) || traitePaid < 0 ||
      !Number.isFinite(transferPaid) || transferPaid < 0) {
    res.status(400).json({ error: 'Les montants de paiement doivent être des nombres finis et positifs ou nuls' });
    return;
  }

  const totalPaid = round3(cashPaid + checkPaid + traitePaid + transferPaid);
  if ((checkPaid + traitePaid + transferPaid) > 0 && !isModuleEnabledInDb('commercial_paper')) {
    res.status(422).json({
      error: 'Les chèques, traites et virements sont désactivés.',
      code: 'INSTRUMENTS_DISABLED'
    });
    return;
  }
  if (totalPaid > round3(totalAmount)) {
    res.status(400).json({
      error: `Montant total payé (${totalPaid.toFixed(3)} DT) dépasse le total de l'achat (${round3(totalAmount).toFixed(3)} DT).`
    });
    return;
  }

  let payment_status = req.body.payment_status;
  if (!payment_status) {
    payment_status = totalPaid >= round3(totalAmount) ? 'PAID' : 'CREDIT';
  }

  if (payment_status !== 'PAID' && payment_status !== 'CREDIT') {
    res.status(400).json({ error: 'payment_status doit être PAID ou CREDIT' });
    return;
  }

  if (effectiveSupplierInvoiceNumber && String(effectiveSupplierInvoiceNumber).trim()) {
    const duplicate = db.prepare(`
      SELECT purchase_number FROM purchases
      WHERE supplier_id = ? AND supplier_invoice_number = ?
      LIMIT 1
    `).get(supplier_id, String(effectiveSupplierInvoiceNumber).trim()) as { purchase_number?: string } | undefined;
    if (duplicate) {
      res.status(409).json({
        error: `Facture fournisseur déjà enregistrée pour cet achat (${duplicate.purchase_number}).`,
        code: 'SUPPLIER_INVOICE_DUPLICATE'
      });
      return;
    }
  }

  let createdTicket: any = null;

  const purchaseTx = db.transaction(() => {
    // 1. Insert purchase record with multi-tender support
    db.prepare(`
      INSERT INTO purchases (
        id, purchase_number, supplier_id, supplier_invoice_number, has_invoice, date, payment_date, total_amount,
        subtotal_ht, tva_amount, other_tax_amount, tax_amount,
        recoverable_tax_amount, non_recoverable_tax_amount,
        tax_profile_id, tax_breakdown_json,
        payment_status, notes, created_at,
        payment_method, check_paid, traite_paid, transfer_paid,
        check_number, check_bank, traite_number, traite_bank, traite_due_date,
        transfer_reference, transfer_bank
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      purchaseId,
      purchaseNumber,
      supplier_id,
      effectiveSupplierInvoiceNumber ? String(effectiveSupplierInvoiceNumber).trim() : null,
      hasInvoice,
      date,
      paymentDate,
      totalAmount,
      purchaseTax.subtotal_ht,
      purchaseTax.tva_amount,
      purchaseTax.other_tax_amount,
      purchaseTax.tax_amount,
      purchaseTax.recoverable_tax_amount,
      purchaseTax.non_recoverable_tax_amount,
      purchaseTax.tax_profile_id,
      purchaseTax.tax_breakdown_json,
      payment_status,
      notes,
      now,
      method,
      checkPaid,
      traitePaid,
      transferPaid,
      check_number ? String(check_number).trim() : null,
      check_bank ? String(check_bank).trim() : null,
      traite_number ? String(traite_number).trim() : null,
      traite_bank ? String(traite_bank).trim() : null,
      traite_due_date || null,
      transfer_reference ? String(transfer_reference).trim() : null,
      transfer_bank ? String(transfer_bank).trim() : null
    );

    // 2. Insert items and update inventory immediately (single-step stock intake)
    const insertItem = db.prepare(`
      INSERT INTO purchase_items (
        id, purchase_id, sku_id, uom_id, lot_id,
        quantity, qty_entered, qty_base,
        unit_cost, total_cost, subtotal_ht, tva_amount, other_tax_amount,
        tax_total, non_recoverable_tax_total, line_total_ttc, tax_breakdown_json,
        tax_profile_id
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const item of processedItems) {
      const itemId = crypto.randomUUID();
      const lotId = resolvePurchaseLot(db, item.sku_id, item.lot_code, item.expiry_date);
      item.lot_id = lotId;
      insertItem.run(
        itemId,
        purchaseId,
        item.sku_id,
        item.uom_id || null,
        lotId,
        item.quantity,
        item.quantity,
        item.qty_base,
        item.unit_cost,
        item.total_cost,
        item.subtotal_ht,
        item.tva_amount,
        item.other_tax_amount,
        item.tax_total,
        item.non_recoverable_tax_total,
        item.line_total_ttc,
        item.tax_breakdown_json,
        item.tax_profile_id || null
      );

      // Append the receipt to the SKU stock ledger and refresh the reference cost.
      {
        if (Array.isArray(item.serial_numbers) && item.serial_numbers.length > 0) {
          const insertSerial = db.prepare(`
            INSERT INTO serials (
              id, sku_id, purchase_item_id, serial_number, status, created_at, updated_at
            ) VALUES (?, ?, ?, ?, 'IN_STOCK', ?, ?)
          `);
          const insertSerialMovement = db.prepare(`
            INSERT INTO serial_movements (id, serial_id, at, action, actor_id, metadata_json)
            VALUES (?, ?, ?, 'RECEIVED', ?, ?)
          `);
          for (const serialNumber of item.serial_numbers) {
            const serialId = crypto.randomUUID();
            insertSerial.run(serialId, item.sku_id, itemId, String(serialNumber), now, now);
            insertSerialMovement.run(
              crypto.randomUUID(),
              serialId,
              now,
              req.auth?.cashier_id || null,
              JSON.stringify({ purchase_id: purchaseId, purchase_number: purchaseNumber })
            );
          }
        }

        const landedUnitCost = round3(
          (item.unit_cost * item.quantity + item.non_recoverable_tax_total) / item.qty_base
        );
        recordStockMove(db, {
          skuId: item.sku_id,
          qtyBase: item.qty_base,
          unitCost: landedUnitCost,
          moveType: 'PURCHASE',
          sourceType: 'PURCHASE',
          sourceId: purchaseId,
          sourceLineId: itemId,
          lotId: item.lot_id || null,
          skuUomId: item.uom_id,
          qtyEntered: item.uom_id ? item.quantity : null,
          stockOrigin,
          idempotencyKey: `${purchaseId}:${itemId}`
        });
        db.prepare('UPDATE skus SET cost_reference = ?, updated_at = ? WHERE id = ?')
          .run(landedUnitCost, now, item.sku_id);
      }
    }

    // Retrieve shop name for commercial paper
    let shopName = DEFAULT_SHOP_NAME;
    try {
      const shopRow: any = db.prepare("SELECT value FROM settings WHERE key = 'shop_name'").get();
      if (shopRow?.value) {
        try {
          shopName = JSON.parse(shopRow.value);
        } catch {
          shopName = String(shopRow.value);
        }
      }
    } catch {
      // fallback
    }

    // 3. Record Commercial Paper for check payments (direction = ISSUED)
    if (checkPaid > 0) {
      const checkPaperNum = check_number ? String(check_number).trim() : `CHQ-${purchaseNumber}`;
      const checkBankName = check_bank ? String(check_bank).trim() : 'BIAT';
      db.prepare(`
        INSERT INTO commercial_paper (
          id, paper_number, type, direction, bank_name, agency,
          amount, amount_words, drawer_name, payee_name, issue_date, due_date,
          status, purchase_id, supplier_id, notes, created_at, updated_at
        ) VALUES (?, ?, 'CHEQUE', 'ISSUED', ?, ?, ?, ?, ?, ?, ?, ?, 'EN_PORTEFEUILLE', ?, ?, ?, ?, ?)
      `).run(
        crypto.randomUUID(),
        checkPaperNum,
        checkBankName,
        null,
        checkPaid,
        amountToFrenchWordsTND(checkPaid),
        shopName,
        supplier.name,
        date,
        date,
        purchaseId,
        supplier_id,
        `Chèque émis pour achat ${purchaseNumber}`,
        now,
        now
      );
    }

    // 4. Record Commercial Paper for traite payments (direction = ISSUED)
    if (traitePaid > 0) {
      const trPaperNum = traite_number ? String(traite_number).trim() : `TR-${purchaseNumber}`;
      const trBankName = traite_bank ? String(traite_bank).trim() : 'BIAT';
      const trDueDate = traite_due_date || date;
      db.prepare(`
        INSERT INTO commercial_paper (
          id, paper_number, type, direction, bank_name, agency,
          amount, amount_words, drawer_name, payee_name, issue_date, due_date,
          status, purchase_id, supplier_id, notes, created_at, updated_at
        ) VALUES (?, ?, 'TRAITE', 'ISSUED', ?, ?, ?, ?, ?, ?, ?, ?, 'EN_PORTEFEUILLE', ?, ?, ?, ?, ?)
      `).run(
        crypto.randomUUID(),
        trPaperNum,
        trBankName,
        null,
        traitePaid,
        amountToFrenchWordsTND(traitePaid),
        shopName,
        supplier.name,
        date,
        trDueDate,
        purchaseId,
        supplier_id,
        `Traite émise pour achat ${purchaseNumber}`,
        now,
        now
      );
    }

    // 5. If CREDIT purchase -> create open supplier debt ticket
    if (payment_status === 'CREDIT') {
      const ticketId = crypto.randomUUID();
      const ticketNumber = generateSupplierTicketNumber(db);
      const remainingAmount = round3(Math.max(0, totalAmount - totalPaid));
      const initialStatus = remainingAmount === 0 ? 'PAID' : (totalPaid > 0 ? 'PARTIALLY_PAID' : 'UNPAID');

      db.prepare(`
        INSERT INTO supplier_debt_tickets (
          id, ticket_number, supplier_id, purchase_id, date,
          total_amount, remaining_amount, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        ticketId,
        ticketNumber,
        supplier_id,
        purchaseId,
        date,
        totalAmount,
        remainingAmount,
        initialStatus,
        now,
        now
      );

      if (totalPaid > 0) {
        const paymentId = crypto.randomUUID();
        db.prepare(`
          INSERT INTO supplier_payments (id, supplier_id, date, amount, payment_method, notes, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(
          paymentId,
          supplier_id,
          date,
          totalPaid,
          method,
          `Paiement initial pour achat ${purchaseNumber}`,
          now
        );

        db.prepare(`
          INSERT INTO supplier_payment_allocations (id, payment_id, ticket_id, amount_allocated)
          VALUES (?, ?, ?, ?)
        `).run(
          crypto.randomUUID(),
          paymentId,
          ticketId,
          totalPaid
        );
      }

      createdTicket = {
        id: ticketId,
        ticket_number: ticketNumber,
        total_amount: totalAmount,
        remaining_amount: remainingAmount,
        status: initialStatus
      };
    }
  });

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      purchaseTx();
      break;
    } catch (err: any) {
      if (isUniqueViolation(err) && attempt < 2) {
        purchaseNumber = generatePurchaseNumber(db);
        createdTicket = null;
        continue;
      }
      throw err;
    }
  }

  const responsePayload = {
    id: purchaseId,
    purchase_number: purchaseNumber,
    supplier_id,
    supplier_invoice_number: effectiveSupplierInvoiceNumber ? String(effectiveSupplierInvoiceNumber).trim() : null,
    has_invoice: hasInvoice,
    date,
    payment_date: paymentDate,
    total_amount: totalAmount,
    subtotal_ht: purchaseTax.subtotal_ht,
    tva_amount: purchaseTax.tva_amount,
    other_tax_amount: purchaseTax.other_tax_amount,
    tax_amount: purchaseTax.tax_amount,
    recoverable_tax_amount: purchaseTax.recoverable_tax_amount,
    non_recoverable_tax_amount: purchaseTax.non_recoverable_tax_amount,
    tax_breakdown: purchaseTax.tax_breakdown,
    payment_status,
    cash_paid: cashPaid,
    check_paid: checkPaid,
    traite_paid: traitePaid,
    transfer_paid: transferPaid,
    items: processedItems,
    debt_ticket: createdTicket,
    purchase: {
      id: purchaseId,
      purchase_number: purchaseNumber,
      supplier_id,
      supplier_invoice_number: effectiveSupplierInvoiceNumber ? String(effectiveSupplierInvoiceNumber).trim() : null,
      has_invoice: hasInvoice,
      date,
      payment_date: paymentDate,
      total_amount: totalAmount,
      subtotal_ht: purchaseTax.subtotal_ht,
      tva_amount: purchaseTax.tva_amount,
      tax_amount: purchaseTax.tax_amount,
      tax_breakdown: purchaseTax.tax_breakdown,
      payment_status,
      cash_paid: cashPaid,
      check_paid: checkPaid,
      traite_paid: traitePaid,
      transfer_paid: transferPaid
    }
  };

  writeAudit(db, actorFromContext(req.auth), {
    action: 'PURCHASE_CREATED',
    entity_type: 'PURCHASE',
    entity_id: purchaseId,
    after: {
      purchase_number: purchaseNumber,
      supplier_id,
      supplier_invoice_number: supplier_invoice_number ? String(supplier_invoice_number).trim() : null,
      date,
      total_amount: totalAmount,
      subtotal_ht: purchaseTax.subtotal_ht,
      tva_amount: purchaseTax.tva_amount,
      tax_amount: purchaseTax.tax_amount,
      payment_status,
      cash_paid: cashPaid,
      check_paid: checkPaid,
      traite_paid: traitePaid,
      transfer_paid: transferPaid,
      debt_ticket_id: createdTicket?.id ?? null
    }
  });
  writeAudit(db, actorFromContext(req.auth), {
    action: hasInvoice === 1 ? 'PURCHASE_WITH_INVOICE' : 'PURCHASE_WITHOUT_INVOICE',
    entity_type: 'PURCHASE',
    entity_id: purchaseId,
    metadata: {
      purchase_number: purchaseNumber,
      has_invoice: hasInvoice,
      total_amount: totalAmount
    }
  });

  res.status(201).json(responsePayload);
});

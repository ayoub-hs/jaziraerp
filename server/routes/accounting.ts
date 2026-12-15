import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { getDb } from '../db/index.js';
import { round3, addMoney, subtractMoney, multiplyMoney } from '../utils/money.js';
import { tunisDayRangeUTC, isFilterDay, isOnOrAfterBusinessDay } from '../utils/businessDate.js';
import { ensurePeriodOpen, FiscalPeriodError } from '../services/fiscalPeriodService.js';
import { actorFromContext, writeAudit } from '../services/auditLog.js';

export const accountingRouter = Router();

// POST /api/accounting/expenses - record general expense (rent, utilities, fuel, etc.)
accountingRouter.post('/expenses', (req: Request, res: Response) => {
  const {
    category,
    amount,
    payment_source = 'REGISTER_CASH', // 'REGISTER_CASH' or 'BANK_OTHER'
    session_id = null,
    description = '',
    date = new Date().toISOString()
  } = req.body;

  if (!category || !amount || Number(amount) <= 0) {
    res.status(400).json({ error: 'category et amount (> 0) sont requis' });
    return;
  }

  const validSources = ['REGISTER_CASH', 'BANK_OTHER'];
  if (!validSources.includes(payment_source)) {
    res.status(400).json({ error: 'payment_source doit être REGISTER_CASH ou BANK_OTHER' });
    return;
  }

  const db = getDb();
  const expenseId = crypto.randomUUID();
  const expenseAmount = round3(Number(amount));
  const now = new Date().toISOString();

  // Expense dates feed the cash-flow period report; keep them real and inside
  // the session when the money leaves the drawer.
  const CLOCK_SKEW_MS = 60 * 60 * 1000;
  const expenseDateMs = new Date(date).getTime();
  if (Number.isNaN(expenseDateMs)) {
    res.status(400).json({ error: `Date de dépense invalide: ${date}` });
    return;
  }
  if (expenseDateMs > Date.now() + CLOCK_SKEW_MS) {
    res.status(400).json({ error: `La date de dépense (${date}) est dans le futur.` });
    return;
  }

  try {
    ensurePeriodOpen(db, date);
  } catch (err) {
    if (err instanceof FiscalPeriodError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    throw err;
  }

  // REGISTER_CASH expenses move real drawer cash: require an OPEN session.
  // No session (or a closed one) => reject without recording anything.
  let openSession: any = null;
  if (payment_source === 'REGISTER_CASH') {
    openSession = session_id
      ? db.prepare('SELECT * FROM register_sessions WHERE id = ?').get(session_id)
      : null;
    if (!openSession || openSession.status !== 'OPEN') {
      res.status(400).json({
        error: 'Les dépenses REGISTER_CASH requièrent une session de caisse ouverte (session_id d’une session au statut OPEN).'
      });
      return;
    }
    if (!isOnOrAfterBusinessDay(date, openSession.opened_at)) {
      res.status(400).json({
        error: `La date de dépense (${date}) précède le jour d'ouverture de la session de caisse.`
      });
      return;
    }
  }

  const expenseTx = db.transaction(() => {
    // 1. Insert expense record
    db.prepare(`
      INSERT INTO general_expenses (id, date, category, amount, payment_source, session_id, description, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      expenseId,
      date,
      category.trim(),
      expenseAmount,
      payment_source,
      session_id || null,
      description ? description.trim() : null,
      now
    );

    // 2. Paid from register cash: auto-record CASH_OUT movement (session is OPEN, checked above)
    if (payment_source === 'REGISTER_CASH' && openSession) {
      db.prepare(`
        INSERT INTO register_cash_movements (id, session_id, date, type, amount, reason, created_at, expense_id)
        VALUES (?, ?, ?, 'CASH_OUT', ?, ?, ?, ?)
      `).run(
        crypto.randomUUID(),
        openSession.id,
        date,
        expenseAmount,
        `Expense: ${category.trim()}${description ? ' - ' + description.trim() : ''}`,
        now,
        expenseId
      );
    }
  });

  expenseTx();

  const created = db.prepare('SELECT * FROM general_expenses WHERE id = ?').get(expenseId);
  writeAudit(db, actorFromContext(req.auth), {
    action: 'EXPENSE_CREATED',
    entity_type: 'GENERAL_EXPENSE',
    entity_id: expenseId,
    after: created
  });
  res.status(201).json(created);
});

// GET /api/accounting/expenses - list expenses
accountingRouter.get('/expenses', (req: Request, res: Response) => {
  const db = getDb();
  const { category, start_date, end_date } = req.query;

  let query = `SELECT * FROM general_expenses WHERE 1=1`;
  const params: any[] = [];

  if (category) {
    query += ` AND LOWER(category) = LOWER(?)`;
    params.push(String(category));
  }

  if (start_date) {
    query += ` AND date(date) >= date(?)`;
    params.push(String(start_date));
  }

  if (end_date) {
    query += ` AND date(date) <= date(?)`;
    params.push(String(end_date));
  }

  query += ` ORDER BY date DESC, created_at DESC`;

  const rows = db.prepare(query).all(...params);
  res.json(rows);
});

// DELETE /api/accounting/expenses/:id - delete general expense
accountingRouter.delete('/expenses/:id', (req: Request, res: Response) => {
  const db = getDb();
  const exp: any = db.prepare('SELECT * FROM general_expenses WHERE id = ?').get(req.params.id);
  if (!exp) {
    res.status(404).json({ error: 'Dépense introuvable' });
    return;
  }

  try {
    ensurePeriodOpen(db, exp.date);
  } catch (err) {
    if (err instanceof FiscalPeriodError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    throw err;
  }

  // A drawer expense on a closed session is part of that session's Z-report.
  // Deleting it would make the live breakdown disagree with the stored record.
  const closedLinks: any[] = db.prepare(`
    SELECT rs.session_number
    FROM register_cash_movements rcm
    JOIN register_sessions rs ON rs.id = rcm.session_id
    WHERE rcm.expense_id = ? AND rs.status != 'OPEN'
  `).all(req.params.id);
  if (closedLinks.length > 0) {
    res.status(400).json({
      error: `Impossible de supprimer une dépense rattachée à la session clôturée ${closedLinks[0].session_number}.`
    });
    return;
  }

  const deleteTx = db.transaction(() => {
    db.prepare('DELETE FROM register_cash_movements WHERE expense_id = ?').run(req.params.id);
    db.prepare('DELETE FROM general_expenses WHERE id = ?').run(req.params.id);
  });
  deleteTx();

  writeAudit(db, actorFromContext(req.auth), {
    action: 'EXPENSE_DELETED',
    entity_type: 'GENERAL_EXPENSE',
    entity_id: exp.id,
    before: exp
  });

  res.json({ success: true, id: req.params.id, message: 'Dépense supprimée' });
});

// GET /api/accounting/cash-flow - simple cash-flow ledger: Money In vs Money Out
accountingRouter.get('/cash-flow', (req: Request, res: Response) => {
  const db = getDb();
  const { start_date, end_date } = req.query;

  // Business-day filters: compare against the Tunis local date via UTC range.
  // Stored timestamps are full ISO instants and sort lexicographically.
  let dateFilter = '';
  const params: any[] = [];

  if (start_date && end_date) {
    const s = String(start_date);
    const e = String(end_date);
    if (isFilterDay(s) && isFilterDay(e)) {
      dateFilter = ` AND date >= ? AND date < ?`;
      params.push(tunisDayRangeUTC(s).start, tunisDayRangeUTC(e).end);
    } else {
      dateFilter = ` AND date(date) BETWEEN date(?) AND date(?)`;
      params.push(s, e);
    }
  } else if (start_date) {
    const s = String(start_date);
    if (isFilterDay(s)) {
      dateFilter = ` AND date >= ?`;
      params.push(tunisDayRangeUTC(s).start);
    } else {
      dateFilter = ` AND date(date) >= date(?)`;
      params.push(s);
    }
  } else if (end_date) {
    const e = String(end_date);
    if (isFilterDay(e)) {
      dateFilter = ` AND date < ?`;
      params.push(tunisDayRangeUTC(e).end);
    } else {
      dateFilter = ` AND date(date) <= date(?)`;
      params.push(e);
    }
  }

  // Instruments are money only when the bank clears them, so their date is
  // the clearance date, not the sale date.
  let paperDateFilter = '';
  const paperParams: any[] = [];
  if (start_date && end_date) {
    const s = String(start_date);
    const e = String(end_date);
    if (isFilterDay(s) && isFilterDay(e)) {
      paperDateFilter = ` AND clearance_date >= ? AND clearance_date <= ?`;
      paperParams.push(s, e);
    } else {
      paperDateFilter = ` AND date(clearance_date) BETWEEN date(?) AND date(?)`;
      paperParams.push(s, e);
    }
  } else if (start_date) {
    const s = String(start_date);
    if (isFilterDay(s)) {
      paperDateFilter = ` AND clearance_date >= ?`;
      paperParams.push(s);
    } else {
      paperDateFilter = ` AND date(clearance_date) >= date(?)`;
      paperParams.push(s);
    }
  } else if (end_date) {
    const e = String(end_date);
    if (isFilterDay(e)) {
      paperDateFilter = ` AND clearance_date <= ?`;
      paperParams.push(e);
    } else {
      paperDateFilter = ` AND date(clearance_date) <= date(?)`;
      paperParams.push(e);
    }
  }

  // --- MONEY IN (cash/card/transfer at sale, instruments at clearance) ---
  // 1. Sales by tender. Cheque/traite are excluded here and counted when the
  // bank clears the paper. Wallet and credit were never received at checkout.
  const salesRow: any = db.prepare(`
    SELECT
      COALESCE(SUM(cash_paid), 0) as cash,
      COALESCE(SUM(card_paid), 0) as card,
      COALESCE(SUM(transfer_paid), 0) as transfer
    FROM sales
    WHERE 1=1 ${dateFilter}
  `).get(...params);
  const salesCashIn = round3(salesRow?.cash || 0);
  const salesCardIn = round3(salesRow?.card || 0);
  const salesTransferIn = round3(salesRow?.transfer || 0);

  // 1b. Customer instruments are money in only at ENCAISSE.
  const clearedPapersRow: any = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN type = 'CHEQUE' THEN amount ELSE 0 END), 0) as cheque,
      COALESCE(SUM(CASE WHEN type = 'TRAITE' THEN amount ELSE 0 END), 0) as traite
    FROM commercial_paper
    WHERE direction = 'RECEIVED' AND status = 'ENCAISSE'
      AND clearance_date IS NOT NULL ${paperDateFilter}
  `).get(...paperParams);
  const salesCheckIn = round3(clearedPapersRow?.cheque || 0);
  const salesTraiteIn = round3(clearedPapersRow?.traite || 0);
  const salesTotalIn = round3(
    salesCashIn + salesCheckIn + salesCardIn + salesTraiteIn + salesTransferIn
  );

  // 2. Customer debt repayments, with a method breakdown. Instrument
  // settlements are excluded here because they are counted above at clearance.
  const custPaymentsRow: any = db.prepare(`
    SELECT COALESCE(SUM(amount), 0) as total
    FROM customer_payments
    WHERE COALESCE(channel, 'BACKOFFICE') != 'INSTRUMENT' ${dateFilter}
  `).get(...params);
  const debtPaymentsIn = round3(custPaymentsRow?.total || 0);
  const debtPaymentsByMethod: any[] = db.prepare(`
    SELECT COALESCE(payment_method, 'Cash') as method, ROUND(SUM(amount), 3) as total
    FROM customer_payments
    WHERE COALESCE(channel, 'BACKOFFICE') != 'INSTRUMENT' ${dateFilter}
    GROUP BY COALESCE(payment_method, 'Cash')
    ORDER BY total DESC
  `).all(...params);

  // 3. Customer wallet top-ups
  const walletTopUpsRow: any = db.prepare(`
    SELECT COALESCE(SUM(amount), 0) as total
    FROM customer_wallet_transactions
    WHERE type = 'TOP_UP' ${dateFilter}
  `).get(...params);
  const walletTopUpsIn = round3(walletTopUpsRow?.total || 0);

  const totalMoneyIn = round3(salesTotalIn + debtPaymentsIn + walletTopUpsIn);

  // --- MONEY OUT ---
  // 1. Paid purchases, with a method breakdown
  const cashPurchasesRow: any = db.prepare(`
    SELECT COALESCE(SUM(total_amount), 0) as total
    FROM purchases
    WHERE payment_status = 'PAID' ${dateFilter}
  `).get(...params);
  const purchasesOut = round3(cashPurchasesRow?.total || 0);
  const purchasesByMethod: any[] = db.prepare(`
    SELECT COALESCE(payment_method, 'CASH') as method, ROUND(SUM(total_amount), 3) as total
    FROM purchases
    WHERE payment_status = 'PAID' ${dateFilter}
    GROUP BY COALESCE(payment_method, 'CASH')
    ORDER BY total DESC
  `).all(...params);

  // 2. Supplier debt repayments
  const supplierPaymentsRow: any = db.prepare(`
    SELECT COALESCE(SUM(amount), 0) as total
    FROM supplier_payments
    WHERE 1=1 ${dateFilter}
  `).get(...params);
  const supplierDebtPaidOut = round3(supplierPaymentsRow?.total || 0);

  // 3. General expenses (rent, utilities, etc.)
  const generalExpensesRow: any = db.prepare(`
    SELECT COALESCE(SUM(amount), 0) as total
    FROM general_expenses
    WHERE 1=1 ${dateFilter}
  `).get(...params);
  const expensesOut = round3(generalExpensesRow?.total || 0);
  const expensesBySource: any[] = db.prepare(`
    SELECT COALESCE(payment_source, 'REGISTER_CASH') as source, ROUND(SUM(amount), 3) as total
    FROM general_expenses
    WHERE 1=1 ${dateFilter}
    GROUP BY COALESCE(payment_source, 'REGISTER_CASH')
    ORDER BY total DESC
  `).all(...params);

  // 4. Cash refunds
  const refundsRow: any = db.prepare(`
    SELECT COALESCE(SUM(cash_refunded), 0) as total
    FROM refunds
    WHERE 1=1 ${dateFilter}
  `).get(...params);
  const cashRefundsOut = round3(refundsRow?.total || 0);

  const totalMoneyOut = round3(purchasesOut + supplierDebtPaidOut + expensesOut + cashRefundsOut);
  const netCashFlow = round3(totalMoneyIn - totalMoneyOut);

  res.json({
    basis: 'CASH_AND_CLEARED_INSTRUMENTS',
    total_inflow: totalMoneyIn,
    total_outflow: totalMoneyOut,
    money_in: {
      sales_total: salesTotalIn,
      sales_cash: salesCashIn,
      sales_check: salesCheckIn,
      sales_card: salesCardIn,
      sales_traite: salesTraiteIn,
      sales_transfer: salesTransferIn,
      customer_debt_repayments: debtPaymentsIn,
      customer_debt_by_method: debtPaymentsByMethod,
      wallet_top_ups: walletTopUpsIn,
      total_in: totalMoneyIn
    },
    money_out: {
      paid_purchases: purchasesOut,
      purchases_by_method: purchasesByMethod,
      supplier_debt_repayments: supplierDebtPaidOut,
      general_expenses: expensesOut,
      expenses_by_source: expensesBySource,
      cash_refunds: cashRefundsOut,
      total_out: totalMoneyOut
    },
    net_cash_flow: netCashFlow
  });
});

// GET /api/accounting/stock-valuation - stock valuation at cost
accountingRouter.get('/stock-valuation', (req: Request, res: Response) => {
  const db = getDb();

  // 1. Raw Materials & Packaging valuation
  const materials: any[] = db.prepare(`
    SELECT
      sk.id,
      p.name as name,
      COALESCE(c.name, 'General') as category,
      sk.base_uom as unit,
      ROUND(COALESCE(SUM(sl.qty), 0), 3) as stock_quantity,
      ROUND(CASE WHEN COALESCE(SUM(sl.qty), 0) > 0 THEN SUM(sl.value) / SUM(sl.qty) ELSE sk.cost_reference END, 3) as latest_purchase_cost,
      ROUND(CASE WHEN COALESCE(SUM(sl.qty), 0) > 0 THEN SUM(sl.value) / SUM(sl.qty) ELSE sk.cost_reference END, 3) as current_cost_per_unit,
      ROUND(CASE WHEN COALESCE(SUM(sl.qty), 0) > 0 THEN SUM(sl.value) / SUM(sl.qty) ELSE sk.cost_reference END, 3) as unit_cost,
      ROUND(COALESCE(SUM(sl.value), 0), 3) as line_valuation
    FROM skus sk
    JOIN products p ON p.id = sk.product_id
    LEFT JOIN categories c ON c.id = p.category_id
    LEFT JOIN stock_levels sl ON sl.sku_id = sk.id
    WHERE sk.active = 1 AND p.active = 1 AND sk.track_stock = 1 AND p.stock_role = 'RAW_MATERIAL'
    GROUP BY sk.id
    HAVING COALESCE(SUM(sl.qty), 0) > 0
    ORDER BY category ASC, p.name ASC
  `).all();

  let rawMaterialsTotal = 0;
  for (const m of materials) {
    rawMaterialsTotal = addMoney(rawMaterialsTotal, m.line_valuation || 0);
  }

  // 2. Finished Goods (Products) valuation
  const products: any[] = db.prepare(`
    SELECT sk.id, sk.name, sk.variant_label as size_label,
      COALESCE(c.name, 'General') as category,
      ROUND(COALESCE(SUM(sl.qty), 0), 3) as stock_quantity,
      ROUND(CASE WHEN COALESCE(SUM(sl.qty), 0) > 0 THEN SUM(sl.value) / SUM(sl.qty) ELSE sk.cost_reference END, 3) as cost_reference,
      ROUND(COALESCE(SUM(sl.value), 0), 3) as line_valuation
    FROM skus sk
    JOIN products p ON p.id = sk.product_id
    LEFT JOIN categories c ON c.id = p.category_id
    LEFT JOIN stock_levels sl ON sl.sku_id = sk.id
    WHERE sk.active = 1 AND p.active = 1 AND sk.track_stock = 1
      AND (p.stock_role IS NULL OR p.stock_role <> 'RAW_MATERIAL')
    GROUP BY sk.id
    HAVING COALESCE(SUM(sl.qty), 0) > 0
    ORDER BY category ASC, sk.name ASC
  `).all();

  let finishedGoodsTotal = 0;
  for (const p of products) {
    finishedGoodsTotal = addMoney(finishedGoodsTotal, p.line_valuation || 0);
  }

  const totalValuation = round3(rawMaterialsTotal + finishedGoodsTotal);

  res.json({
    materials_valuation: rawMaterialsTotal,
    finished_goods_valuation: finishedGoodsTotal,
    total_stock_valuation: totalValuation,
    total_inventory_valuation: totalValuation,
    materials_count: materials.length,
    products_count: products.length,
    materials,
    products
  });
});

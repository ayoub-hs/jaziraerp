import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { getDb, isUniqueViolation } from '../db/index.js';
import { round3, addMoney, subtractMoney, toMillimes } from '../utils/money.js';
import { businessDateKey, businessDateISO, tunisDayRangeUTC, isFilterDay } from '../utils/businessDate.js';
import { beginIdempotentRequest } from '../utils/idempotency.js';
import { completeRequest } from '../services/idempotencyService.js';
import { DELIVERY_FEE_LINE_NAME } from '../constants.js';
import { actorFromContext, writeAudit } from '../services/auditLog.js';
import { allocateDiscount } from '../../shared/tax.js';
import { getShopSettingsFromDb } from './settings.js';
import { DEFAULT_SHOP_NAME } from '../../shared/branding.js';
import { nextDocumentNumber, nextInvoiceNumber } from '../services/documentNumbering.js';
import { assertDocumentNumber } from '../../shared/documentNumber.js';
import { ensurePeriodOpen, FiscalPeriodError } from '../services/fiscalPeriodService.js';
import { fiscalIdentityErrorMessage, getFiscalIdentity } from '../services/fiscalIdentity.js';
import { recordStockMove } from '../services/stockLedgerService.js';
import { requireAdmin, requireSession } from '../middleware/adminGuard.js';
import { GiftReceiptError, issueGiftReceipt, normalizeGiftCode, verifyGiftReceipt } from '../services/giftReceiptService.js';
import {
  SaleError,
  createSale,
  generateReceiptNumber,
  generateTicketNumber
} from '../services/saleService.js';
import {
  ApprovalError,
  consumeApprovalGrant,
  type ApprovalGrant,
  type ApprovalScope
} from '../services/approvalService.js';
import { previewSale } from '../services/salePreviewService.js';
import { roleHasCapability } from '../../shared/roles.js';
import { reverseLoyaltyOnRefund } from '../services/loyaltyService.js';

export {
  SaleError,
  createSale,
  generateReceiptNumber,
  generateTicketNumber
} from '../services/saleService.js';
export type { CreateSaleInput, CreateSaleItemInput, CreateSaleResult } from '../services/saleService.js';

const RESTOCK_REASONS = new Set(['DAMAGED', 'EXPIRED', 'WRONG_ITEM', 'OTHER']);

export const salesRouter = Router();

salesRouter.use(requireSession);

// T5 (blind-count cashier scope): a CASHIER may only ever see their own sales,
// and only through an exact receipt-number or customer search — never by
// browsing a session or a date range, which would sum to the expected cash.
// Inaccessible sales answer 404 so sequential receipt probing learns nothing.
// ADMIN/MANAGER keep the unrestricted operational views.
const SALE_TENDER_FIELDS = [
  'cash_paid', 'card_paid', 'wallet_paid', 'check_paid', 'traite_paid',
  'transfer_paid', 'credit_amount', 'change_given', 'vat_retention_paid',
  'amount_paid', 'amount_credited', 'amount_receivable',
  'cheque_cleared_amount', 'cheque_pending_amount',
  'traite_cleared_amount', 'traite_pending_amount'
] as const;

function isCashierRequest(req: Request): boolean {
  return req.auth?.role === 'CASHIER';
}

function cashierOwnsSale(req: Request, sale: any): boolean {
  return Boolean(
    req.auth?.cashier_id
    && sale?.cashier_id
    && String(sale.cashier_id) === String(req.auth.cashier_id)
  );
}

/** Returns true when the request may proceed; otherwise responds 404. */
function requireCashierSaleAccess(req: Request, res: Response, sale: any): boolean {
  if (!isCashierRequest(req) || cashierOwnsSale(req, sale)) return true;
  res.status(404).json({ error: 'Vente introuvable.', code: 'SALE_NOT_FOUND' });
  return false;
}

/** Deletes tender amounts from rows whose register session is still open. */
function omitOpenSessionTenders(db: any, rows: any[]): void {
  if (rows.length === 0) return;
  const sessionIds = [...new Set(rows.map(row => row.session_id).filter(Boolean).map(String))];
  if (sessionIds.length === 0) return;
  const placeholders = sessionIds.map(() => '?').join(', ');
  const openRows: any[] = db.prepare(`
    SELECT id FROM register_sessions WHERE status = 'OPEN' AND id IN (${placeholders})
  `).all(...sessionIds);
  const openIds = new Set(openRows.map(row => String(row.id)));
  for (const row of rows) {
    if (!row.session_id || !openIds.has(String(row.session_id))) continue;
    for (const field of SALE_TENDER_FIELDS) delete row[field];
  }
}

// Receipt numbers are sequential, so exact-match lookups are rate-limited per
// cashier identity; repeated abuse is audited once per window.
const receiptLookupWindows = new Map<string, { times: number[]; lastAuditMs: number }>();
const RECEIPT_LOOKUP_WINDOW_MS = 60_000;
const RECEIPT_LOOKUP_MAX = 30;

function receiptLookupRateLimited(req: Request, res: Response): boolean {
  const key = String(req.auth?.cashier_id || req.auth?.session_id || 'cashier');
  const nowMs = Date.now();
  const entry = receiptLookupWindows.get(key) || { times: [], lastAuditMs: 0 };
  entry.times = entry.times.filter(time => nowMs - time < RECEIPT_LOOKUP_WINDOW_MS);
  entry.times.push(nowMs);
  receiptLookupWindows.set(key, entry);
  if (entry.times.length <= RECEIPT_LOOKUP_MAX) return false;
  if (nowMs - entry.lastAuditMs >= RECEIPT_LOOKUP_WINDOW_MS) {
    entry.lastAuditMs = nowMs;
    try {
      writeAudit(getDb(), actorFromContext(req.auth), {
        action: 'SALE_RECEIPT_SEARCH_RATE_LIMITED',
        entity_type: 'CASHIER',
        entity_id: key,
        severity: 'WARNING',
        exception_type: 'SALE_RECEIPT_ENUMERATION',
        metadata: { attempts_in_window: entry.times.length, window_seconds: 60 }
      });
    } catch {
      // The 429 below is the enforcement; auditing must not mask it.
    }
  }
  res.status(429).json({
    error: 'Trop de recherches par numéro de ticket. Réessayez dans une minute.',
    code: 'SALE_RECEIPT_RATE_LIMITED'
  });
  return true;
}

export function generateDeliveryNoteNumber(db: any): string {
  const dateStr = businessDateKey();
  const prefix = `BL-${dateStr}-`;
  const now = new Date().toISOString();

  // Seed the atomic sequence from existing daily BLs the first time this
  // period is used, so migrating an install cannot repeat an existing number.
  const sequence = db.prepare(`
    SELECT last_number FROM document_sequences
    WHERE document_type = 'DELIVERY_NOTE' AND period_key = ?
  `).get(dateStr) as { last_number?: number } | undefined;

  if (!sequence) {
    const maxRow: any = db.prepare(`
      SELECT MAX(CAST(SUBSTR(number, ?) AS INTEGER)) as max_seq
      FROM delivery_notes
      WHERE number LIKE ?
    `).get(prefix.length + 1, `${prefix}%`);
    db.prepare(`
      INSERT OR IGNORE INTO document_sequences (document_type, period_key, last_number, updated_at)
      VALUES ('DELIVERY_NOTE', ?, ?, ?)
    `).run(dateStr, Number(maxRow?.max_seq) || 0, now);
  }

  return nextDocumentNumber(db, {
    documentType: 'DELIVERY_NOTE',
    prefix: 'BL',
    periodKey: dateStr,
    padding: 4
  });
}

// GET /api/sales - list sales
salesRouter.get('/', (req: Request, res: Response) => {
  const db = getDb();
  const { session_id, customer_id, date, status, search, from, to, from_date, to_date, start_date, end_date } = req.query;

  const cashierScoped = isCashierRequest(req);
  const receiptNumber = typeof req.query.receipt_number === 'string' ? req.query.receipt_number.trim() : '';
  if (cashierScoped) {
    const hasCustomerSearch = Boolean(customer_id) || Boolean(search && String(search).trim());
    if (!receiptNumber && !hasCustomerSearch) {
      res.status(403).json({
        error: 'Recherche requise : numéro de ticket exact ou client.',
        code: 'SALE_SEARCH_REQUIRED'
      });
      return;
    }
    if (receiptNumber && receiptLookupRateLimited(req, res)) return;
  }

  let query = `
    SELECT s.*, c.name as customer_name, c.type as customer_type,
      rs.session_number, rs.counter_name,
      (SELECT COUNT(*) FROM sale_items si WHERE si.sale_id = s.id) as item_count,
      (SELECT dn.number FROM delivery_notes dn WHERE dn.sale_id = s.id ORDER BY dn.created_at DESC LIMIT 1) as delivery_note_number,
      (SELECT dn.status FROM delivery_notes dn WHERE dn.sale_id = s.id ORDER BY dn.created_at DESC LIMIT 1) as delivery_note_status
    FROM sales s
    LEFT JOIN customers c ON s.customer_id = c.id
    LEFT JOIN register_sessions rs ON s.session_id = rs.id
    WHERE 1=1
  `;
  const params: any[] = [];

  if (session_id) {
    query += ` AND s.session_id = ?`;
    params.push(String(session_id));
  }

  if (cashierScoped) {
    query += ` AND s.cashier_id = ?`;
    params.push(String(req.auth?.cashier_id || ''));
  }

  if (receiptNumber) {
    // Exact match only: a prefix is an enumeration oracle over sequential numbers.
    query += ` AND s.receipt_number = ?`;
    params.push(receiptNumber);
  }

  if (customer_id) {
    query += ` AND s.customer_id = ?`;
    params.push(String(customer_id));
  }

  if (date) {
    // Business-day filter: compare against the Tunis local date via UTC range.
    const day = String(date);
    if (isFilterDay(day)) {
      const range = tunisDayRangeUTC(day);
      query += ` AND s.date >= ? AND s.date < ?`;
      params.push(range.start, range.end);
    } else {
      query += ` AND date(s.date) = date(?)`;
      params.push(day);
    }
  }

  const startDate = from_date || start_date || from;
  if (startDate) {
    const day = String(startDate);
    if (isFilterDay(day)) {
      query += ` AND s.date >= ?`;
      params.push(tunisDayRangeUTC(day).start);
    } else {
      query += ` AND date(s.date) >= date(?)`;
      params.push(day);
    }
  }

  const endDate = to_date || end_date || to;
  if (endDate) {
    const day = String(endDate);
    if (isFilterDay(day)) {
      query += ` AND s.date < ?`;
      params.push(tunisDayRangeUTC(day).end);
    } else {
      query += ` AND date(s.date) <= date(?)`;
      params.push(day);
    }
  }

  if (status) {
    query += ` AND s.status = ?`;
    params.push(String(status));
  }

  if (search) {
    if (cashierScoped) {
      // Customer-name search only; receipt numbers match exactly above.
      query += ` AND c.name LIKE ?`;
      params.push(`%${search}%`);
    } else {
      query += ` AND (s.receipt_number LIKE ? OR c.name LIKE ?)`;
      params.push(`%${search}%`, `%${search}%`);
    }
  }

  query += ` ORDER BY s.date DESC, s.created_at DESC`;

  const rawLimit = req.query.limit !== undefined ? parseInt(String(req.query.limit), 10) : 25;
  const parsedLimit = (!isNaN(rawLimit) && rawLimit > 0) ? Math.min(rawLimit, 500) : 25;
  const limit = cashierScoped ? Math.min(parsedLimit, 10) : parsedLimit;
  query += ` LIMIT ${limit}`;

  if (req.query.offset !== undefined) {
    const rawOffset = parseInt(String(req.query.offset), 10);
    const offset = (!isNaN(rawOffset) && rawOffset >= 0) ? rawOffset : 0;
    query += ` OFFSET ${offset}`;
  }

  const sales = db.prepare(query).all(...params) as any[];
  attachSettlement(db, sales);
  if (cashierScoped) omitOpenSessionTenders(db, sales);
  res.json(sales);
});

function parseTaxBreakdown(raw: unknown): any[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== 'string' || raw.trim() === '') return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

type SettlementStatus =
  | 'PAID'
  | 'PARTIALLY_PAID'
  | 'CREDIT'
  | 'RECEIVABLE'
  | 'REFUNDED'
  | 'PARTIALLY_REFUNDED';

interface SettlementPaperTotal {
  chequeCleared: number;
  traiteCleared: number;
}

/**
 * Attaches the canonical settlement view to one sale page. Cheque/traite are
 * receivables until ENCAISSE; credit is a customer debt. Cash, card, transfer,
 * wallet and VAT retention are collected immediately. The status is derived
 * from those facts, never from the mere existence of a sale row.
 */
function attachSettlement(db: any, sales: any[]): void {
  if (sales.length === 0) return;
  const ids = sales.map(sale => String(sale.id));
  const placeholders = ids.map(() => '?').join(', ');
  const paperRows = db.prepare(`
    SELECT sale_id, type, status, COALESCE(SUM(amount), 0) AS amount
    FROM commercial_paper
    WHERE direction = 'RECEIVED' AND sale_id IN (${placeholders})
    GROUP BY sale_id, type, status
  `).all(...ids) as any[];

  const cleared = new Map<string, SettlementPaperTotal>();
  for (const row of paperRows) {
    if (row.status !== 'ENCAISSE') continue;
    const current = cleared.get(row.sale_id) || { chequeCleared: 0, traiteCleared: 0 };
    if (row.type === 'CHEQUE') current.chequeCleared = round3(current.chequeCleared + Number(row.amount));
    if (row.type === 'TRAITE') current.traiteCleared = round3(current.traiteCleared + Number(row.amount));
    cleared.set(row.sale_id, current);
  }

  for (const sale of sales) {
    const paper = cleared.get(String(sale.id)) || { chequeCleared: 0, traiteCleared: 0 };
    const cash = round3(Number(sale.cash_paid) || 0);
    const card = round3(Number(sale.card_paid) || 0);
    const transfer = round3(Number(sale.transfer_paid) || 0);
    const wallet = round3(Number(sale.wallet_paid) || 0);
    const retention = round3(Number(sale.vat_retention_paid) || 0);
    const check = round3(Number(sale.check_paid) || 0);
    const traite = round3(Number(sale.traite_paid) || 0);
    const credit = round3(Number(sale.credit_amount) || 0);
    const immediate = round3(cash + card + transfer + wallet + retention);
    const amountPaid = round3(immediate + paper.chequeCleared + paper.traiteCleared);
    const pendingCheque = Math.max(0, round3(check - paper.chequeCleared));
    const pendingTraite = Math.max(0, round3(traite - paper.traiteCleared));
    const amountReceivable = round3(pendingCheque + pendingTraite + credit);
    const totalDue = round3(Number(sale.total_ttc) + Number(sale.timbre_amount || 0));

    let settlementStatus: SettlementStatus;
    if (sale.status === 'FULLY_REFUNDED') {
      settlementStatus = 'REFUNDED';
    } else if (sale.status === 'PARTIALLY_REFUNDED') {
      settlementStatus = 'PARTIALLY_REFUNDED';
    } else if (pendingCheque + pendingTraite > 0.0005) {
      settlementStatus = 'RECEIVABLE';
    } else if (credit > 0.0005 && amountPaid <= 0.0005) {
      settlementStatus = 'CREDIT';
    } else if (credit > 0.0005) {
      settlementStatus = 'PARTIALLY_PAID';
    } else if (amountPaid + 0.0005 < totalDue) {
      settlementStatus = 'PARTIALLY_PAID';
    } else {
      settlementStatus = 'PAID';
    }

    sale.settlement_status = settlementStatus;
    sale.amount_paid = amountPaid;
    sale.amount_credited = credit;
    sale.amount_receivable = settlementStatus === 'REFUNDED' ? 0 : amountReceivable;
    sale.cheque_cleared_amount = paper.chequeCleared;
    sale.traite_cleared_amount = paper.traiteCleared;
    sale.cheque_pending_amount = pendingCheque;
    sale.traite_pending_amount = pendingTraite;
  }
}

function formatTaxRateLabel(rate: unknown): string {
  const value = Number(rate);
  if (!Number.isFinite(value)) return '0%';
  const percent = value * 100;
  return `${Number.isInteger(percent) ? percent : percent.toFixed(2)}%`;
}

// POST /api/sales/:id/invoice - issue (or return) the legal invoice number
salesRouter.post('/:id/invoice', (req: Request, res: Response) => {
  const db = getDb();
  const findSale = () => db.prepare(`
    SELECT id, receipt_number, date, document_type, invoice_number, invoice_issued_at
    FROM sales WHERE id = ? OR receipt_number = ?
  `).get(req.params.id, req.params.id) as any;

  try {
    let sale = findSale();
    if (!sale) {
      res.status(404).json({ error: 'Vente introuvable.' });
      return;
    }
    // findSale only selects fiscal columns; load ownership for the T5 scope check.
    const ownedSale: any = db.prepare('SELECT cashier_id FROM sales WHERE id = ?').get(sale.id);
    if (!requireCashierSaleAccess(req, res, ownedSale)) return;

    // The 1.000 DT timbre is a facture duty (Code timbre art. 117-I-6°). A
    // ticket sale has not applied it; issuing an A4 facture later would need a
    // retroactive receivable. Fail closed instead of printing a facture whose
    // timbre was never collected.
    // A ticket is outside the VAT return until a deferred invoice. The old
    // "issue an A4 invoice on the ticket" path would create a fiscal number
    // with no fiscal_invoices row, so it is refused explicitly.
    if (sale.document_type !== 'FACTURE') {
      res.status(409).json({
        error: 'Cette vente a été encaissée en mode ticket : utilisez la facture différée (Facturer le ticket) pour émettre une facture légale.',
        code: 'INVOICE_REQUIRES_FACTURE_SALE'
      });
      return;
    }

    if (!sale.invoice_number) {
      const identity = getFiscalIdentity(db);
      if (!identity.isValid) {
        res.status(409).json({
          error: fiscalIdentityErrorMessage(identity),
          code: 'FISCAL_IDENTITY_INVALID',
          status: identity.status,
          issues: identity.issues
        });
        return;
      }
      const year = Number(businessDateISO().slice(0, 4)) || new Date().getFullYear();
      try {
        const issueTx = db.transaction(() => {
          const current = findSale();
          if (!current || current.invoice_number) return current;
          const invoiceNumber = nextInvoiceNumber(db, year);
          db.prepare(`
            UPDATE sales
            SET invoice_number = ?, invoice_issued_at = ?, invoice_status = 'ISSUED'
            WHERE id = ? AND invoice_number IS NULL
          `).run(invoiceNumber, new Date().toISOString(), current.id);
          return findSale();
        });
        sale = issueTx();
        if (!sale) {
          res.status(500).json({ error: 'Vente introuvable après émission de la facture.' });
          return;
        }
        writeAudit(db, actorFromContext(req.auth), {
          action: 'INVOICE_ISSUED',
          entity_type: 'SALE',
          entity_id: sale.id,
          metadata: {
            invoice_number: sale.invoice_number,
            receipt_number: sale.receipt_number
          }
        });
      } catch (err: any) {
        // A concurrent request may have issued it first; return that number.
        if (!isUniqueViolation(err)) throw err;
        sale = findSale();
      }
    }

    res.json(sale);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur lors de l’émission de la facture.' });
  }
});

// POST /api/sales/:id/invoice/cancel - cancel an issued invoice without reusing its number
salesRouter.post('/:id/invoice/cancel', requireAdmin, (req: Request, res: Response) => {
  const db = getDb();
  const reason = String(req.body?.reason || '').trim();
  if (reason.length < 3) {
    res.status(400).json({ error: 'Le motif d’annulation est obligatoire (3 caractères minimum).' });
    return;
  }

  const sale: any = db.prepare(`
    SELECT id, receipt_number, date, invoice_number, invoice_issued_at, invoice_status
    FROM sales WHERE id = ? OR receipt_number = ?
  `).get(req.params.id, req.params.id);
  if (!sale) {
    res.status(404).json({ error: 'Vente introuvable.' });
    return;
  }
  if (!sale.invoice_number) {
    res.status(400).json({ error: 'Aucune facture n’a été émise pour cette vente.' });
    return;
  }
  if (sale.invoice_status === 'CANCELLED') {
    res.status(409).json({ error: 'Cette facture est déjà annulée.' });
    return;
  }

  try {
    ensurePeriodOpen(db, sale.invoice_issued_at || sale.date);
  } catch (err) {
    if (err instanceof FiscalPeriodError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    throw err;
  }

  const now = new Date().toISOString();
  db.prepare(`
    UPDATE sales
    SET invoice_status = 'CANCELLED',
        invoice_cancelled_at = ?,
        invoice_cancelled_by = ?,
        invoice_cancellation_reason = ?
    WHERE id = ?
  `).run(now, req.auth?.cashier_name || 'Administrateur', reason, sale.id);

  const updated: any = db.prepare(`
    SELECT id, receipt_number, invoice_number, invoice_issued_at, invoice_status,
      invoice_cancelled_at, invoice_cancelled_by, invoice_cancellation_reason
    FROM sales WHERE id = ?
  `).get(sale.id);

  writeAudit(db, actorFromContext(req.auth), {
    action: 'INVOICE_CANCELLED',
    entity_type: 'SALE',
    entity_id: sale.id,
    before: sale,
    after: updated,
    metadata: { reason }
  });

  res.json(updated);
});

// GET /api/sales/:id - get single sale with full receipt & A4 invoice breakdown
// GET /api/sales/resolve?client_request_id=&device_id= - reconcile a checkout
// intent whose HTTP response was lost. Must stay above `/:id`.
salesRouter.get('/resolve', (req: Request, res: Response) => {
  const db = getDb();
  const clientRequestId = String(req.query.client_request_id || '').trim();
  const deviceId = String(req.query.device_id || '').trim();
  if (!clientRequestId) {
    res.status(400).json({ error: 'client_request_id requis.', code: 'CLIENT_REQUEST_ID_REQUIRED' });
    return;
  }
  const sale: any = db.prepare('SELECT * FROM sales WHERE client_request_id = ?').get(clientRequestId);
  if (sale && isCashierRequest(req) && !cashierOwnsSale(req, sale)) {
    res.status(404).json({ error: 'Aucune vente pour cette intention.', code: 'SALE_NOT_FOUND' });
    return;
  }
  if (!sale || (deviceId && sale.device_id && String(sale.device_id) !== deviceId)) {
    res.status(404).json({ error: 'Aucune vente pour cette intention.', code: 'SALE_NOT_FOUND' });
    return;
  }
  const totalDue = round3(Number(sale.total_ttc) + Number(sale.timbre_amount || 0));
  res.json({
    found: true,
    sale: {
      ...sale,
      id: sale.id,
      sale_id: sale.id,
      total_due: totalDue,
      amount_to_collect: round3(totalDue - Number(sale.vat_retention_paid || 0)),
      replayed: true
    }
  });
});

// GET /api/sales/refundable?search=&limit=20&offset=0 - server-side refund
// search. Fully refunded sales are excluded; rows are keyboard targets.
salesRouter.get('/refundable', (req: Request, res: Response) => {
  const db = getDb();
  const search = String(req.query.search || '').trim();
  const cashierScoped = isCashierRequest(req);
  if (cashierScoped && !search) {
    res.status(403).json({
      error: 'Recherche requise : numéro de ticket exact ou client.',
      code: 'SALE_SEARCH_REQUIRED'
    });
    return;
  }
  const rawLimit = Number(req.query.limit);
  const parsedLimit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 50) : 20;
  const limit = cashierScoped ? Math.min(parsedLimit, 10) : parsedLimit;
  const rawOffset = Number(req.query.offset);
  const offset = Number.isInteger(rawOffset) && rawOffset >= 0 ? rawOffset : 0;
  const params: any[] = [];
  let where = "s.status != 'FULLY_REFUNDED'";
  if (cashierScoped) {
    where += ' AND s.cashier_id = ?';
    params.push(String(req.auth?.cashier_id || ''));
  }
  if (search) {
    if (cashierScoped) {
      // Exact receipt number or customer-name substring — never a receipt prefix.
      where += ' AND (s.receipt_number = ? OR c.name LIKE ?)';
      params.push(search, `%${search}%`);
    } else {
      where += ' AND (s.receipt_number LIKE ? OR c.name LIKE ?)';
      const term = `%${search}%`;
      params.push(term, term);
    }
  }
  const rows = db.prepare(`
    SELECT s.id, s.receipt_number, s.date, s.session_id, s.customer_id, s.customer_name_snapshot AS customer_snapshot_name,
      COALESCE(c.name, s.customer_name_snapshot) AS customer_name,
      s.total_ttc, s.cash_paid, s.card_paid, s.check_paid, s.traite_paid,
      s.transfer_paid, s.wallet_paid, s.credit_amount, s.change_given,
      s.vat_retention_paid, s.timbre_amount, s.document_type, s.status,
      c.type AS customer_type
    FROM sales s
    LEFT JOIN customers c ON c.id = s.customer_id
    WHERE ${where}
    ORDER BY s.date DESC, s.created_at DESC
    LIMIT ? OFFSET ?
  `).all(...params, limit + 1, offset) as any[];
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  if (cashierScoped) omitOpenSessionTenders(db, page);
  res.json({
    rows: page,
    has_more: hasMore,
    limit,
    offset
  });
});

/**
 * Issues (or reuses) the non-fiscal gift receipt record for a sale. The
 * response is price-free and carries a stable verification code plus the
 * validity window anchored to the sale date.
 */
salesRouter.post('/:id/gift-receipt', (req: Request, res: Response) => {
  try {
    const giftSale: any = getDb().prepare(
      'SELECT cashier_id FROM sales WHERE id = ? OR receipt_number = ?'
    ).get(req.params.id, req.params.id);
    if (giftSale && !requireCashierSaleAccess(req, res, giftSale)) return;
    const result = issueGiftReceipt(
      getDb(),
      req.params.id,
      req.auth?.cashier_name || req.auth?.role || null
    );
    if (result.created) {
      writeAudit(getDb(), actorFromContext(req.auth), {
        action: 'GIFT_RECEIPT_ISSUED',
        entity_type: 'GIFT_RECEIPT',
        entity_id: result.record.id,
        after: {
          code: result.record.code,
          sale_id: result.record.sale_id,
          valid_until: result.record.valid_until
        }
      });
    }
    res.status(result.created ? 201 : 200).json(result.payload);
  } catch (err) {
    if (err instanceof GiftReceiptError) {
      writeAudit(getDb(), actorFromContext(req.auth), {
        action: 'GIFT_RECEIPT_ISSUE_REFUSED',
        entity_type: 'SALE',
        entity_id: req.params.id,
        metadata: { code: err.code || 'GIFT_RECEIPT_REFUSED', status: err.status }
      });
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    throw err;
  }
});

/**
 * Counter verification of a presented gift receipt: valid only while ISSUED,
 * before valid_until, and while the sale is not fully refunded.
 */
salesRouter.get('/gift-receipts/:code', (req: Request, res: Response) => {
  try {
    const result = verifyGiftReceipt(getDb(), req.params.code);
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'GIFT_RECEIPT_VERIFIED',
      entity_type: 'GIFT_RECEIPT',
      entity_id: result.gift.gift_code,
      metadata: {
        code: result.gift.gift_code,
        sale_id: result.gift.sale_id,
        valid: result.valid,
        status: result.status
      }
    });
    res.json(result);
  } catch (err) {
    if (err instanceof GiftReceiptError) {
      writeAudit(getDb(), actorFromContext(req.auth), {
        action: 'GIFT_RECEIPT_VERIFY_FAILED',
        entity_type: 'GIFT_RECEIPT',
        entity_id: normalizeGiftCode(req.params.code),
        metadata: {
          code: normalizeGiftCode(req.params.code),
          error: err.code || 'GIFT_RECEIPT_INVALID',
          status: err.status
        }
      });
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    throw err;
  }
});

salesRouter.get('/:id', (req: Request, res: Response) => {
  const db = getDb();
  const sale: any = db.prepare(`
    SELECT s.*, c.name as customer_name, c.phone as customer_phone, c.address as customer_address,
      c.matricule_fiscal as customer_tax_id, c.type as customer_type,
      rs.session_number
    FROM sales s
    LEFT JOIN customers c ON s.customer_id = c.id
    LEFT JOIN register_sessions rs ON s.session_id = rs.id
    WHERE s.id = ? OR s.receipt_number = ?
  `).get(req.params.id, req.params.id);

  if (!sale) {
    res.status(404).json({ error: 'Sale not found' });
    return;
  }
  if (!requireCashierSaleAccess(req, res, sale)) return;

  // Prefer the frozen identity; legacy sales fall back to the current customer.
  sale.customer_name = sale.customer_name_snapshot || sale.customer_name || null;
  sale.customer_phone = sale.customer_phone_snapshot || sale.customer_phone || null;
  sale.customer_address = sale.customer_address_snapshot || sale.customer_address || null;
  sale.customer_tax_id = sale.customer_tax_id_snapshot || sale.customer_tax_id || null;
  sale.customer_city = sale.customer_city_snapshot || null;
  sale.customer_postal_code = sale.customer_postal_code_snapshot || null;
  sale.customer_country = sale.customer_country_snapshot || 'TN';
  sale.customer_public_entity = Number(sale.customer_public_entity_snapshot) || 0;
  sale.total_due = round3(Number(sale.total_ttc) + Number(sale.timbre_amount || 0));
  sale.amount_to_collect = round3(sale.total_due - (Number(sale.vat_retention_paid) || 0));

  const items = db.prepare(`
    SELECT si.*, p.name as catalog_product_name,
      COALESCE(si.variant_label_snapshot, si.size_label_snapshot, sk.variant_label) as size_label,
      COALESCE(si.barcode_snapshot, NULL) as product_barcode,
      si.pack_label_snapshot as pack_label,
      NULL as pack_barcode
    FROM sale_items si
    LEFT JOIN skus sk ON si.sku_id = sk.id
    LEFT JOIN products p ON p.id = sk.product_id
    WHERE si.sale_id = ?
  `).all(sale.id);

  const taxBreakdown = parseTaxBreakdown(sale.tax_breakdown_json);
  const vatRateCount = new Set(
    taxBreakdown
      .filter((component: any) => component.kind === 'VAT')
      .map((component: any) => component.rate)
  ).size;
  const taxRateLabel =
    vatRateCount > 1 ? 'MULTI' : formatTaxRateLabel(sale.tva_rate);

  const mappedItems = items.map((si: any) => {
    const priceDiffers = (si.catalog_unit_price !== null && si.catalog_unit_price !== undefined)
      ? round3(Number(si.unit_price)) !== round3(Number(si.catalog_unit_price))
      : false;
    // Persisted flag (sale-time truth) or, for legacy rows predating the
    // column, the catalog comparison.
    const isOverridden = si.overridden === 1 || priceDiffers;
    // Snapshot fields are the sale-time truth; legacy rows fall back to the
    // current catalogue.
    const productLabel = si.product_name_snapshot || si.catalog_product_name || 'Article';
    return {
      ...si,
      catalog_unit_price: si.catalog_unit_price ?? null,
      overridden: isOverridden,
      name: si.is_quick_add ? si.quick_add_name : productLabel,
      description: si.is_quick_add ? si.quick_add_name : productLabel,
      size_label: si.size_label_snapshot ?? si.size_label,
      pack_label: si.pack_label_snapshot ?? si.pack_label,
      product_barcode: si.barcode_snapshot ?? si.product_barcode,
      total_line: si.line_total,
      tax_breakdown: parseTaxBreakdown(si.tax_breakdown_json)
    };
  });

  // Shop header details
  const shopNameRow: any = db.prepare("SELECT value FROM settings WHERE key = 'shop_name'").get();
  const shopSubtitleRow: any = db.prepare("SELECT value FROM settings WHERE key = 'shop_subtitle'").get();
  const shopAddressRow: any = db.prepare("SELECT value FROM settings WHERE key = 'shop_address'").get();
  const shopPhoneRow: any = db.prepare("SELECT value FROM settings WHERE key = 'shop_phone'").get();
  const shopTaxRow: any = db.prepare("SELECT value FROM settings WHERE key = 'tax_id'").get();

  const receiptFormat = {
    shop_name: sale.shop_name_snapshot || shopNameRow?.value || DEFAULT_SHOP_NAME,
    shop_subtitle: sale.shop_subtitle_snapshot || shopSubtitleRow?.value || '',
    shop_address: sale.shop_address_snapshot || shopAddressRow?.value || '',
    shop_phone: sale.shop_phone_snapshot || shopPhoneRow?.value || '',
    shop_tax_id: sale.shop_tax_id_snapshot || shopTaxRow?.value || '',
    receipt_number: sale.receipt_number,
    date: sale.date,
    customer_name: sale.customer_name || 'Walk-in Retail Customer',
    items: mappedItems.map((i: any) => ({
      name: i.name,
      description: i.description,
      size_label: i.size_label,
      pack_label: i.pack_label,
      quantity: i.quantity,
      unit_price: i.unit_price,
      catalog_unit_price: i.catalog_unit_price ?? null,
      overridden: i.overridden,
      discount_amount: i.discount_amount || 0,
      line_total: i.line_total,
      total_line: i.line_total
    })),
    subtotal_ht: sale.subtotal_ht,
    tva_rate: taxRateLabel,
    tva_amount: sale.tva_amount,
    tax_breakdown: taxBreakdown,
    total_discount: sale.total_discount || 0,
    total_ttc: sale.total_ttc,
    cash_paid: sale.cash_paid,
    check_paid: sale.check_paid,
    card_paid: sale.card_paid,
    traite_paid: sale.traite_paid,
    transfer_paid: sale.transfer_paid,
    change_given: sale.change_given,
    wallet_paid: sale.wallet_paid,
    credit_amount: sale.credit_amount,
    settlement_status: sale.settlement_status,
    amount_paid: sale.amount_paid,
    amount_receivable: sale.amount_receivable
  };

  const debtTicket = db.prepare(`
    SELECT * FROM customer_debt_tickets WHERE sale_id = ? ORDER BY date DESC LIMIT 1
  `).get(sale.id);

  const deliveryNote = db.prepare(`
    SELECT * FROM delivery_notes WHERE sale_id = ?
  `).get(sale.id);

  const fiscalInvoices = db.prepare(`
    SELECT id, invoice_number, date, status, subtotal_ht, fodec_amount, tva_amount,
      timbre_amount, vat_retention_paid, total_ttc, net_to_collect, cancellation_reason
    FROM fiscal_invoices WHERE source_sale_id = ? ORDER BY date ASC, created_at ASC
  `).all(sale.id);

  attachSettlement(db, [sale]);

  res.json({
    ...sale,
    tax_breakdown: taxBreakdown,
    debt_ticket: debtTicket ?? null,
    delivery_note: deliveryNote ?? null,
    fiscal_invoices: fiscalInvoices,
    items: mappedItems,
    receipt: receiptFormat
  });
});

// POST /api/sales/:id/delivery-note - generate or retrieve persistent delivery note
salesRouter.post('/:id/delivery-note', (req: Request, res: Response) => {
  const db = getDb();
  const sale: any = db.prepare('SELECT * FROM sales WHERE id = ?').get(req.params.id);
  if (!sale) {
    res.status(404).json({ error: 'Sale not found' });
    return;
  }
  if (!requireCashierSaleAccess(req, res, sale)) return;

  const existing = db.prepare('SELECT * FROM delivery_notes WHERE sale_id = ?').get(sale.id);
  if (existing) {
    res.status(200).json(existing);
    return;
  }

  const now = new Date().toISOString();
  const noteId = `bl-${crypto.randomUUID()}`;
  let noteNumber = generateDeliveryNoteNumber(db);
  let noteCommitted = false;
  let noteRow: any = null;

  for (let attempt = 0; attempt < 3 && !noteCommitted; attempt++) {
    try {
      db.prepare(`
        INSERT INTO delivery_notes (id, sale_id, number, created_at)
        VALUES (?, ?, ?, ?)
      `).run(noteId, sale.id, noteNumber, now);
      noteRow = {
        id: noteId,
        sale_id: sale.id,
        number: noteNumber,
        created_at: now
      };
      noteCommitted = true;
    } catch (err: any) {
      const checkAgain = db.prepare('SELECT * FROM delivery_notes WHERE sale_id = ?').get(sale.id);
      if (checkAgain) {
        res.status(200).json(checkAgain);
        return;
      }
      if (isUniqueViolation(err) && attempt < 2) {
        noteNumber = generateDeliveryNoteNumber(db);
        continue;
      }
      throw err;
    }
  }

  res.status(201).json(noteRow);
});

// GET /api/sales/:id/delivery-note - fetch delivery note for a sale
salesRouter.get('/:id/delivery-note', (req: Request, res: Response) => {
  const db = getDb();
  const sale: any = db.prepare('SELECT * FROM sales WHERE id = ?').get(req.params.id);
  if (!sale) {
    res.status(404).json({ error: 'Sale not found' });
    return;
  }
  if (!requireCashierSaleAccess(req, res, sale)) return;

  const note = db.prepare('SELECT * FROM delivery_notes WHERE sale_id = ?').get(sale.id);
  if (!note) {
    res.status(404).json({ error: 'Delivery note not found' });
    return;
  }

  res.json(note);
});

// POST /api/sales/:id/delivery-note/cancel - void a delivery note, keeping its number
salesRouter.post('/:id/delivery-note/cancel', requireAdmin, (req: Request, res: Response) => {
  const db = getDb();
  const reason = String(req.body?.reason || '').trim();
  if (reason.length < 3) {
    res.status(400).json({ error: 'Le motif d’annulation est obligatoire (3 caractères minimum).' });
    return;
  }

  const sale: any = db.prepare('SELECT id, receipt_number FROM sales WHERE id = ?').get(req.params.id);
  if (!sale) {
    res.status(404).json({ error: 'Vente introuvable.' });
    return;
  }
  const note: any = db.prepare('SELECT * FROM delivery_notes WHERE sale_id = ?').get(sale.id);
  if (!note) {
    res.status(404).json({ error: 'Bon de livraison introuvable.' });
    return;
  }
  if (note.status === 'CANCELLED') {
    res.status(409).json({ error: 'Ce bon de livraison est déjà annulé.' });
    return;
  }

  try {
    ensurePeriodOpen(db, note.date || note.created_at);
  } catch (err) {
    if (err instanceof FiscalPeriodError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    throw err;
  }

  const now = new Date().toISOString();
  db.prepare(`
    UPDATE delivery_notes
    SET status = 'CANCELLED',
        cancelled_at = ?,
        cancelled_by = ?,
        cancellation_reason = ?
    WHERE id = ?
  `).run(now, req.auth?.cashier_name || 'Administrateur', reason, note.id);

  const updated: any = db.prepare('SELECT * FROM delivery_notes WHERE id = ?').get(note.id);
  writeAudit(db, actorFromContext(req.auth), {
    action: 'DELIVERY_NOTE_CANCELLED',
    entity_type: 'DELIVERY_NOTE',
    entity_id: note.id,
    before: note,
    after: updated,
    metadata: { reason }
  });
  res.json(updated);
});

// POST /api/sales - process POS checkout with split tender, wallet validation, and drawer kick
// POST /api/sales/preview - read-only line split, totals, tax, timbre and
// retention preflight. It never writes a sale, stock move or document number.
salesRouter.post('/preview', (req: Request, res: Response) => {
  try {
    const preview = previewSale(getDb(), req.body || {});
    res.json(preview);
  } catch (err: any) {
    if (err instanceof SaleError) {
      res.status(err.status).json(err.body);
      return;
    }
    throw err;
  }
});

salesRouter.post('/', (req: Request, res: Response) => {
  const {
    session_id: directSessionId = null,
    register_session_id = null,
    customer_id = null,
    date = new Date().toISOString(),
    items = [],
    total_discount = 0,
    promotion_code = null,
    exchange_refund_id = null,
    location_id = null,
    loyalty_points_redeemed = 0,
    cash_tendered = undefined,
    cash_paid = 0,
    check_paid = 0,
    card_paid = 0,
    wallet_paid = 0,
    credit_amount = 0,
    traite_paid = 0,
    transfer_paid = 0,
    check_number = null,
    check_bank = null,
    cheque_reference = null,
    card_reference = null,
    traite_number = null,
    traite_bank = null,
    traite_due_date = null,
    transfer_reference = null,
    transfer_bank = null,
    cashier_id = null,
    cashier_name = null,
    device_id = null,
    receipt_number = null,
    document_type = null,
    is_export = 0,
    export_reference = null,
    vat_retention_override = null,
    approval_token = null,
    client_request_id = null
  } = req.body;

  const rawSessionId = directSessionId || register_session_id || null;

  // The bearer session is authoritative. A CASHIER can only sell as the
  // authenticated cashier; an ADMIN may attribute a sale to a selected cashier
  // (for example, an owner correcting a shift), but the client display name is
  // never trusted. The service resolves the real name from the cashiers table.
  const auth = req.auth;
  const effectiveCashierId = auth?.cashier_id
    ?? (auth?.role === 'ADMIN' ? cashier_id : null);
  const effectiveCashierName = auth?.cashier_name ?? null;

  const db = getDb();
  const idem = beginIdempotentRequest(db, req, res, 'SALE');
  if (idem.kind === 'REPLAYED') return;
  const requestId = idem.kind === 'CLAIMED' ? idem.requestId : null;

  // A committed sale is the durable record of its checkout intent. If the
  // idempotency row is missing (restore/cleanup) or the client only kept the
  // intent, return the existing sale instead of inserting a second one.
  const requestedClientRequestId = String(client_request_id || '').trim();
  if (requestedClientRequestId) {
    const existingSale: any = db.prepare(
      'SELECT * FROM sales WHERE client_request_id = ?'
    ).get(requestedClientRequestId);
    if (existingSale) {
      if (device_id && existingSale.device_id && String(existingSale.device_id) !== String(device_id)) {
        res.status(409).json({
          error: 'Ce checkout appartient à un autre appareil.',
          code: 'CHECKOUT_DEVICE_MISMATCH'
        });
        return;
      }
      const totalDue = round3(Number(existingSale.total_ttc) + Number(existingSale.timbre_amount || 0));
      res.status(201).json({
        ...existingSale,
        id: existingSale.id,
        sale_id: existingSale.id,
        total_due: totalDue,
        amount_to_collect: round3(totalDue - Number(existingSale.vat_retention_paid || 0)),
        replayed: true
      });
      return;
    }
  }

  if (!Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'At least one line item is required' });
    return;
  }

  // Validate Register Session: Register must be open to process a sale
  let session: any = null;
  if (rawSessionId) {
    session = db.prepare('SELECT * FROM register_sessions WHERE id = ?').get(rawSessionId);
    if (!session) {
      res.status(400).json({ error: `Session de caisse introuvable: ${rawSessionId}` });
      return;
    }
  } else {
    // If session_id not explicitly sent, check for an active open session
    session = db.prepare("SELECT * FROM register_sessions WHERE status = 'OPEN' ORDER BY opened_at DESC LIMIT 1").get();
  }

  if (!session || session.status !== 'OPEN') {
    res.status(400).json({
      error: 'La caisse est fermée. Une session de caisse ouverte est obligatoire pour finaliser une vente. (Register is closed. An active open register session is required).'
    });
    return;
  }

  try {
    const result = createSale(db, {
      session_id: session.id,
      customer_id,
      date,
      items,
      total_discount,
      promotion_code,
      exchange_refund_id,
      location_id,
      loyalty_points_redeemed,
      cash_paid,
      cash_tendered,
      check_paid,
      card_paid,
      wallet_paid,
      credit_amount,
      traite_paid,
      transfer_paid,
      check_number,
      check_bank,
      cheque_reference,
      card_reference,
      traite_number,
      traite_bank,
      traite_due_date,
      transfer_reference,
      transfer_bank,
      cashier_id: effectiveCashierId,
      cashier_name: effectiveCashierName,
      device_id,
      client_request_id,
      receipt_number,
      document_type,
      is_export,
      export_reference,
      vat_retention_override,
      request_id: requestId
    }, {
      actorRole: auth?.role ?? 'CASHIER',
      actorName: auth?.cashier_name,
      actorSessionId: auth?.session_id,
      actorCashierId: auth?.cashier_id,
      approval: approval_token
        ? {
            token: String(approval_token),
            entityHash: String(client_request_id || '').trim(),
            scopes: ['PRICE_OVERRIDE', 'DISCOUNT'] as const satisfies readonly ApprovalScope[]
          }
        : undefined
    });
    res.status(201).json(result);
  } catch (err: any) {
    if (err instanceof ApprovalError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    if (err instanceof SaleError) {
      res.status(err.status).json(err.body);
      return;
    }
    throw err;
  }
});

function generateRefundNumber(db: any): string {
  const dateStr = businessDateKey();
  const prefix = `REF-${dateStr}-`;
  const countRow: any = db.prepare(`
    SELECT COUNT(*) as cnt FROM refunds WHERE refund_number LIKE ?
  `).get(`${prefix}%`);
  const seq = ((countRow?.cnt || 0) + 1).toString().padStart(4, '0');
  return assertDocumentNumber(`${prefix}${seq}`, 'numéro de remboursement');
}

/**
 * Legal credit-note sequence. Daily per install, provisional until the
 * accountant/lawyer signs the numbering rule in the legal register (E3).
 */
function generateCreditNoteNumber(db: any): string {
  const dateStr = businessDateKey();
  const prefix = `AV-${dateStr}-`;
  const maxRow: any = db.prepare(`
    SELECT MAX(CAST(SUBSTR(credit_note_number, ?) AS INTEGER)) as max_seq
    FROM credit_notes
    WHERE credit_note_number LIKE ?
  `).get(prefix.length + 1, `${prefix}%`);
  const seq = ((Number(maxRow?.max_seq) || 0) + 1).toString().padStart(4, '0');
  return assertDocumentNumber(`${prefix}${seq}`, 'numéro d’avoir');
}

// Derive a human-readable payout method from the stored split. Kept in one
// place so the refund list and the POST response never disagree.
export function deriveRefundMethod(cash: number, wallet: number, credit: number): string {
  const hasCash = Number(cash) > 0;
  const hasWallet = Number(wallet) > 0;
  const hasCredit = Number(credit) > 0;
  const count = (hasCash ? 1 : 0) + (hasWallet ? 1 : 0) + (hasCredit ? 1 : 0);
  if (count > 1) return 'MIXED';
  if (hasCredit) return 'CREDIT_REDUCTION';
  if (hasWallet) return 'WALLET';
  return 'CASH';
}

// GET /api/sales/:id/refunds - list all refunds for a sale
salesRouter.get('/:id/refunds', (req: Request, res: Response) => {
  const db = getDb();
  const sale: any = db.prepare('SELECT id, cashier_id FROM sales WHERE id = ? OR receipt_number = ?').get(req.params.id, req.params.id);
  if (isCashierRequest(req) && (!sale || !cashierOwnsSale(req, sale))) {
    res.status(404).json({ error: 'Vente introuvable.', code: 'SALE_NOT_FOUND' });
    return;
  }
  const targetSaleId = sale ? sale.id : req.params.id;

  const refunds: any[] = db.prepare(`
    SELECT r.*, rs.session_number,
      cn.id as credit_note_id,
      cn.credit_note_number as credit_note_number
    FROM refunds r
    LEFT JOIN register_sessions rs ON r.session_id = rs.id
    LEFT JOIN credit_notes cn ON cn.refund_id = r.id
    WHERE r.sale_id = ?
    ORDER BY r.date DESC, r.created_at DESC
  `).all(targetSaleId);

  const enriched = refunds.map((r) => {
    const items = db.prepare(`
      SELECT ri.*, si.sku_id, si.quick_add_name, COALESCE(p.name, sk.name) as product_name
      FROM refund_items ri
      JOIN sale_items si ON ri.sale_item_id = si.id
      LEFT JOIN skus sk ON sk.id = si.sku_id
      LEFT JOIN products p ON p.id = sk.product_id
      WHERE ri.refund_id = ?
    `).all(r.id);

    // Derive refund_method for backwards compatibility
    const derivedMethod = deriveRefundMethod(
      Number(r.cash_refunded) || 0,
      Number(r.wallet_refunded) || 0,
      Number(r.credit_reduced) || 0
    );

    return {
      ...r,
      refund_amount: r.total_refunded,
      refund_method: r.refund_method || derivedMethod,
      items
    };
  });

  res.json(enriched);
});

export interface RefundCapacities {
  open_debt: number;
  max_cash: number;
  max_wallet: number;
  prior_refunded: number;
  prior_cash: number;
  prior_wallet: number;
  prior_credit: number;
  prior_retention: number;
  prior_rounding: number;
  debt_paid_on_ticket: number;
  actual_paid: number;
  wallet_paid_remaining: number;
}

export interface RefundAllocation {
  credit_reduced: number;
  cash_refunded: number;
  wallet_refunded: number;
}

export function computeRefundCapacities(db: any, sale: any): RefundCapacities {
  const priorRefundsRow: any = db.prepare(`
    SELECT
      COALESCE(SUM(total_refunded), 0) as prior_refunded,
      COALESCE(SUM(cash_refunded), 0) as prior_cash,
      COALESCE(SUM(wallet_refunded), 0) as prior_wallet,
      COALESCE(SUM(credit_reduced), 0) as prior_credit,
      COALESCE(SUM(vat_retention_reversed), 0) as prior_retention,
      COALESCE(SUM(cash_rounding_amount), 0) as prior_rounding
    FROM refunds
    WHERE sale_id = ?
  `).get(sale.id);

  const priorTotal = round3(Number(priorRefundsRow?.prior_refunded) || 0);
  const priorCash = round3(Number(priorRefundsRow?.prior_cash) || 0);
  const priorWallet = round3(Number(priorRefundsRow?.prior_wallet) || 0);
  const priorCredit = round3(Number(priorRefundsRow?.prior_credit) || 0);
  const priorRetention = round3(Number(priorRefundsRow?.prior_retention) || 0);
  const priorRounding = round3(Number(priorRefundsRow?.prior_rounding) || 0);

  const targetTicket: any = db.prepare(`
    SELECT * FROM customer_debt_tickets
    WHERE sale_id = ?
  `).get(sale.id);

  let openDebt = 0;
  let debtPaidOnTicket = 0;

  if (targetTicket) {
    if (['UNPAID', 'PARTIALLY_PAID'].includes(targetTicket.status)) {
      openDebt = round3(Number(targetTicket.remaining_amount) || 0);
    }
    const allocRow: any = db.prepare(`
      SELECT COALESCE(SUM(amount_allocated), 0) as debt_paid
      FROM customer_payment_allocations
      WHERE ticket_id = ?
    `).get(targetTicket.id);
    debtPaidOnTicket = round3(Number(allocRow?.debt_paid) || 0);
  }

  // Value actually received for this sale across every tender, plus debt paid
  // against its ticket after the sale. Cheque/traite count only once the bank
  // clears them: until then the amount is still a customer receivable.
  const clearedPaperRow: any = db.prepare(`
    SELECT COALESCE(SUM(amount), 0) as cleared
    FROM commercial_paper
    WHERE sale_id = ? AND direction = 'RECEIVED' AND status = 'ENCAISSE'
  `).get(sale.id);
  const actualPaid = round3(
    (Number(sale.cash_paid) || 0) +
    (Number(sale.wallet_paid) || 0) +
    (Number(clearedPaperRow?.cleared) || 0) +
    (Number(sale.card_paid) || 0) +
    (Number(sale.transfer_paid) || 0) +
    debtPaidOnTicket -
    (Number(sale.cash_rounding_amount) || 0)
  );
  const priorCashAndWallet = round3(priorCash + priorWallet);
  const maxRefundableMoney = Math.max(0, round3(actualPaid - priorCashAndWallet));
  const walletPaidRemaining = Math.max(
    0,
    round3((Number(sale.wallet_paid) || 0) - priorWallet)
  );

  // Cash can pay back any tender. The combined cash+wallet check in
  // processRefund still prevents paying the same money twice.
  const maxCash = maxRefundableMoney;
  const maxWallet = sale.customer_id ? maxRefundableMoney : 0;

  return {
    open_debt: openDebt,
    max_cash: maxCash,
    max_wallet: maxWallet,
    prior_refunded: priorTotal,
    prior_cash: priorCash,
    prior_wallet: priorWallet,
    prior_credit: priorCredit,
    prior_retention: priorRetention,
    prior_rounding: priorRounding,
    debt_paid_on_ticket: debtPaidOnTicket,
    actual_paid: actualPaid,
    wallet_paid_remaining: walletPaidRemaining
  };
}

/**
 * Debt first, then the wallet portion the customer actually spent, then cash
 * for everything else. Any leftover falls back to wallet when the customer has
 * an account.
 */
export function suggestRefundAllocation(
  totalRefunded: number,
  capacities: RefundCapacities
): RefundAllocation {
  const creditReduced = Math.min(totalRefunded, capacities.open_debt);
  const afterCredit = round3(totalRefunded - creditReduced);

  const walletRefunded = Math.min(
    afterCredit,
    capacities.wallet_paid_remaining,
    capacities.max_wallet
  );
  const afterWallet = round3(afterCredit - walletRefunded);

  const cashRefunded = Math.min(afterWallet, capacities.max_cash);
  const afterCash = round3(afterWallet - cashRefunded);

  const walletExtra = Math.min(afterCash, Math.max(0, round3(capacities.max_wallet - walletRefunded)));

  return {
    credit_reduced: round3(creditReduced),
    cash_refunded: round3(cashRefunded),
    wallet_refunded: round3(walletRefunded + walletExtra)
  };
}

export function computeRefundRoundingReversal(
  sale: any,
  totalRefunded: number,
  capacities: RefundCapacities
): number {
  const saleRounding = round3(Number(sale.cash_rounding_amount) || 0);
  if (saleRounding === 0 || !(Number(sale.total_ttc) > 0)) return 0;
  const proportional = round3(saleRounding * totalRefunded / Number(sale.total_ttc));
  const remaining = round3(saleRounding - capacities.prior_rounding);
  if (Math.abs(remaining) < Math.abs(proportional)) return remaining;
  return proportional;
}

export function computeNetLineTotals(allSaleItems: any[], globalDiscount: number): Map<string, number> {
  const lineTotals = allSaleItems.map(item => round3(Number(item.line_total) || 0));
  const discounts = allocateDiscount(lineTotals, globalDiscount);
  const netLineTotals = new Map<string, number>();

  allSaleItems.forEach((item, index) => {
    netLineTotals.set(item.id, round3(lineTotals[index] - discounts[index]));
  });

  return netLineTotals;
}

export function calculateRefundItems(
  db: any,
  allSaleItems: any[],
  netLineTotals: Map<string, number>,
  requestedItems: Array<{
    sale_item_id: string;
    quantity: number | string;
    restock?: boolean | number | string;
    restock_reason?: string | null;
  }>
): { totalRefunded: number; processedItems: any[]; error?: string; code?: string } {
  let totalRefunded = 0;
  const processedItems: any[] = [];
  const seenSaleItemIds = new Set<string>();

  for (const item of requestedItems) {
    if (!item || typeof item !== 'object' || !item.sale_item_id) {
      return { totalRefunded: 0, processedItems: [], error: 'Valid sale_item_id is required for every refund item' };
    }
    if (seenSaleItemIds.has(item.sale_item_id)) {
      return { totalRefunded: 0, processedItems: [], error: `Duplicate sale_item_id in refund request: ${item.sale_item_id}` };
    }
    seenSaleItemIds.add(item.sale_item_id);

    const saleItem = allSaleItems.find(si => si.id === item.sale_item_id);
    if (!saleItem) {
      return { totalRefunded: 0, processedItems: [], error: `Sale line item not found: ${item.sale_item_id}` };
    }

    if (saleItem.quick_add_name === DELIVERY_FEE_LINE_NAME) {
      return { totalRefunded: 0, processedItems: [], error: 'Les frais de livraison ne sont pas remboursables.' };
    }

    const qtyToRefund = Number(item.quantity);
    if (!Number.isFinite(qtyToRefund) || qtyToRefund <= 0) {
      return { totalRefunded: 0, processedItems: [], error: `Invalid refund quantity for item ${saleItem.id}: ${item.quantity}` };
    }

    const availableToRefund = saleItem.quantity - (saleItem.quantity_refunded || 0);
    if (qtyToRefund > availableToRefund) {
      return { totalRefunded: 0, processedItems: [], error: `Invalid refund quantity for item ${saleItem.id}. Requested: ${qtyToRefund}, Max available: ${availableToRefund}` };
    }

    if (Number.isInteger(saleItem.quantity) && !Number.isInteger(qtyToRefund)) {
      return { totalRefunded: 0, processedItems: [], error: `Fractional refund quantity (${qtyToRefund}) is not allowed for integer-quantity item ${saleItem.id}` };
    }

    // A damaged/expired return keeps the avoir and the fiscal reversal but is
    // not put back on the shelf. A serialized unit needs the serial registry
    // to be scrapped explicitly, which this flow does not do yet.
    const restock = !(item.restock === false || item.restock === 0 || item.restock === '0' || item.restock === 'false');
    let restockReason: string | null = null;
    if (!restock) {
      if (saleItem.serial_id) {
        return {
          totalRefunded: 0,
          processedItems: [],
          code: 'SERIAL_RESTOCK_REQUIRED',
          error: 'Un article sérialisé doit être remis en stock : la mise au rebut d’un numéro de série n’est pas prise en charge ici.'
        };
      }
      const reasonCode = String(item.restock_reason || '').trim().toUpperCase();
      if (!RESTOCK_REASONS.has(reasonCode)) {
        return {
          totalRefunded: 0,
          processedItems: [],
          code: 'RESTOCK_REASON_REQUIRED',
          error: 'Un motif est obligatoire quand l’article n’est pas remis en stock (DAMAGED, EXPIRED, WRONG_ITEM, OTHER).'
        };
      }
      restockReason = reasonCode;
    }

    const netLineTotal = netLineTotals.get(saleItem.id) ?? round3(Number(saleItem.line_total) || 0);

    const alreadyRefundedRow: any = db.prepare(`
      SELECT COALESCE(SUM(amount_refunded), 0) as already_refunded
      FROM refund_items
      WHERE sale_item_id = ?
    `).get(saleItem.id);
    const alreadyRefunded = round3(alreadyRefundedRow?.already_refunded || 0);

    let amountRefunded: number;
    if (qtyToRefund === availableToRefund) {
      amountRefunded = Math.max(0, round3(netLineTotal - alreadyRefunded));
    } else {
      const effectiveUnitPrice = netLineTotal / saleItem.quantity;
      amountRefunded = round3(effectiveUnitPrice * qtyToRefund);
      const maxPossibleForLine = Math.max(0, round3(netLineTotal - alreadyRefunded));
      if (amountRefunded > maxPossibleForLine) {
        amountRefunded = maxPossibleForLine;
      }
    }

    if (addMoney(alreadyRefunded, amountRefunded) > netLineTotal) {
      amountRefunded = Math.max(0, round3(netLineTotal - alreadyRefunded));
    }

    totalRefunded = addMoney(totalRefunded, amountRefunded);
    processedItems.push({
      sale_item: saleItem,
      sale_item_id: saleItem.id,
      quantity_refunded: qtyToRefund,
      amount_refunded: amountRefunded,
      restock: restock ? 1 : 0,
      restock_reason: restockReason,
      stock_to_restore: (saleItem.sku_id && Number(saleItem.base_stock_deducted) > 0) ? qtyToRefund * (saleItem.pack_multiplier || 1) : 0
    });
  }

  return { totalRefunded, processedItems };
}

export function previewRefund(saleId: string, req: Request, res: Response) {
  const db = getDb();
  const sale: any = db.prepare('SELECT * FROM sales WHERE id = ? OR receipt_number = ?').get(saleId, saleId);
  if (!sale) {
    res.status(404).json({ error: 'Sale not found' });
    return;
  }
  if (!requireCashierSaleAccess(req, res, sale)) return;

  const allSaleItems: any[] = db.prepare(`
    SELECT * FROM sale_items WHERE sale_id = ? ORDER BY id ASC
  `).all(sale.id);

  const capacities = computeRefundCapacities(db, sale);

  let requestedItems = req.body?.items;
  if (!Array.isArray(requestedItems) || requestedItems.length === 0) {
    requestedItems = allSaleItems
      .filter(si => si.quick_add_name !== DELIVERY_FEE_LINE_NAME && (si.quantity - (si.quantity_refunded || 0)) > 0)
      .map(si => ({
        sale_item_id: si.id,
        quantity: round3(si.quantity - (si.quantity_refunded || 0))
      }));
  }

  const globalDiscount = round3(Number(sale.total_discount) || 0);
  const netLineTotals = computeNetLineTotals(allSaleItems, globalDiscount);

  const calc = calculateRefundItems(db, allSaleItems, netLineTotals, requestedItems);
  if (calc.error) {
    res.status(400).json({ error: calc.error, ...(calc.code ? { code: calc.code } : {}) });
    return;
  }

  const roundingReversal = computeRefundRoundingReversal(sale, calc.totalRefunded, capacities);
  const suggestedAllocation = {
    ...suggestRefundAllocation(round3(calc.totalRefunded - roundingReversal), capacities),
    cash_rounding_amount: roundingReversal
  };

  res.json({
    sale_id: sale.id,
    total_refunded: calc.totalRefunded,
    cash_rounding_amount: roundingReversal,
    items: calc.processedItems.map(i => ({
      sale_item_id: i.sale_item_id,
      quantity_refunded: i.quantity_refunded,
      amount_refunded: i.amount_refunded,
      stock_restored: i.restock === 0 ? 0 : i.stock_to_restore,
      restock: i.restock !== 0
    })),
    capacities,
    suggested_allocation: suggestedAllocation
  });
}

function computeRefundTax(
  processedItems: Array<{ sale_item: any; amount_refunded: number }>
): {
  refunded_ht: number;
  refunded_fodec: number;
  refunded_tva: number;
  tax_breakdown: any[];
  tax_breakdown_json: string;
  error?: string;
} {
  let refundedHt = 0;
  let refundedFodec = 0;
  let refundedTva = 0;
  const aggregate = new Map<string, any>();

  for (const entry of processedItems) {
    const amount = round3(entry.amount_refunded);
    const saleItem = entry.sale_item || {};
    const netTotal = Number(saleItem.net_total);
    const taxTotal = Number(saleItem.tax_total);
    const storedBreakdown = parseTaxBreakdown(saleItem.tax_breakdown_json);

    if (
      !Number.isFinite(netTotal) ||
      netTotal < 0 ||
      !Number.isFinite(taxTotal) ||
      taxTotal < 0 ||
      (taxTotal > 0 && storedBreakdown.length === 0)
    ) {
      return {
        refunded_ht: 0,
        refunded_fodec: 0,
        refunded_tva: 0,
        tax_breakdown: [],
        tax_breakdown_json: '[]',
        error:
          'Cette vente ne contient pas de ventilation TVA/FODEC et ne peut pas être remboursée. Les ventes créées avant la Phase B doivent être recréées.'
      };
    }

    const ratio = netTotal > 0 ? Math.min(1, amount / netTotal) : 0;
    const components = storedBreakdown.map((component: any) => ({
      ...component,
      amount: round3((Number(component.amount) || 0) * ratio)
    }));

    const fodecForLine = round3(
      components
        .filter((component: any) => component.kind === 'FODEC')
        .reduce((sum: number, component: any) => sum + (Number(component.amount) || 0), 0)
    );
    const tvaForLine = round3(
      components
        .filter((component: any) => component.kind === 'VAT')
        .reduce((sum: number, component: any) => sum + (Number(component.amount) || 0), 0)
    );
    const taxForLine = round3(fodecForLine + tvaForLine);
    const lineHt = round3(amount - taxForLine);
    refundedHt = round3(refundedHt + lineHt);
    refundedFodec = round3(refundedFodec + fodecForLine);
    refundedTva = round3(refundedTva + tvaForLine);

    for (const component of components) {
      const key = `${component.kind}|${component.rate ?? 'fixed'}`;
      // The VAT base of the refunded line includes its FODEC share (Code TVA
      // art. 6-I); the FODEC component keeps the HT base.
      const componentBase = component.kind === 'VAT'
        ? round3(lineHt + fodecForLine)
        : lineHt;
      const existing = aggregate.get(key);
      if (existing) {
        existing.amount = round3(existing.amount + (Number(component.amount) || 0));
        existing.base = round3(existing.base + componentBase);
      } else {
        aggregate.set(key, {
          component_id: component.component_id || component.code,
          code: component.code,
          label: component.label,
          kind: component.kind,
          rate: component.rate ?? null,
          amount: round3(Number(component.amount) || 0),
          base: componentBase
        });
      }
    }
  }

  const taxBreakdown = [...aggregate.values()];
  return {
    refunded_ht: refundedHt,
    refunded_fodec: refundedFodec,
    refunded_tva: refundedTva,
    tax_breakdown: taxBreakdown,
    tax_breakdown_json: JSON.stringify(taxBreakdown)
  };
}

// Process line-item partial or full refund
export function processRefund(saleId: string, req: Request, res: Response) {
  const {
    session_id: directSessionId = null,
    register_session_id = null,
    items = [],
    cash_refunded,
    wallet_refunded,
    credit_reduced,
    vat_retention_reversed,
    reason = '',
    date = new Date().toISOString(),
    approval_token = null,
    client_request_id = null
  } = req.body;

  const db = getDb();

  const idem = beginIdempotentRequest(db, req, res, 'REFUND', saleId);
  if (idem.kind === 'REPLAYED') return;
  const requestId = idem.kind === 'CLAIMED' ? idem.requestId : null;

  const sale: any = db.prepare('SELECT * FROM sales WHERE id = ? OR receipt_number = ?').get(saleId, saleId);
  if (!sale) {
    res.status(404).json({ error: 'Sale not found' });
    return;
  }
  if (!requireCashierSaleAccess(req, res, sale)) return;

  if (sale.status === 'FULLY_REFUNDED') {
    res.status(400).json({ error: 'Sale is already fully refunded' });
    return;
  }

  if (!Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'At least one line item must be refunded' });
    return;
  }

  // Register session resolution
  const openSessions: any[] = db.prepare("SELECT * FROM register_sessions WHERE status = 'OPEN' ORDER BY opened_at DESC").all();
  let session: any = null;
  const rawSessionId = directSessionId || register_session_id || null;

  if (rawSessionId) {
    session = db.prepare('SELECT * FROM register_sessions WHERE id = ?').get(rawSessionId);
    if (!session) {
      res.status(400).json({ error: `Session de caisse introuvable: ${rawSessionId}` });
      return;
    }
  } else if (openSessions.length === 1) {
    session = openSessions[0];
  } else if (openSessions.length > 1) {
    // If original sale session is currently open, default to it
    const saleSession = openSessions.find(s => s.id === sale.session_id);
    if (saleSession) {
      session = saleSession;
    }
  }

  const now = new Date().toISOString();

  // A refund cannot be dated before the sale it reverses, nor in the future,
  // and a cash refund belongs to the session that opened before it. Same
  // reasoning as the sale-date check (S-02): these dates feed period reports.
  const CLOCK_SKEW_MS = 60 * 60 * 1000;
  const refundDateMs = new Date(date).getTime();
  if (Number.isNaN(refundDateMs)) {
    res.status(400).json({ error: `Date de remboursement invalide: ${date}` });
    return;
  }
  const saleDateMs = new Date(sale.date).getTime();
  if (!Number.isNaN(saleDateMs) && refundDateMs < saleDateMs - CLOCK_SKEW_MS) {
    res.status(400).json({ error: `La date de remboursement (${date}) précède la date de la vente.` });
    return;
  }
  if (refundDateMs > Date.now() + CLOCK_SKEW_MS) {
    res.status(400).json({ error: `La date de remboursement (${date}) est dans le futur.` });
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
  if (session) {
    const sessionOpenedMs = new Date(session.opened_at).getTime();
    if (!Number.isNaN(sessionOpenedMs) && refundDateMs < sessionOpenedMs - CLOCK_SKEW_MS) {
      res.status(400).json({
        error: `La date de remboursement (${date}) précède l'ouverture de la session de caisse.`
      });
      return;
    }
  }

  // 1. Calculate and validate item refunds with pro-rata discount allocation
  const allSaleItems: any[] = db.prepare(`
    SELECT * FROM sale_items WHERE sale_id = ? ORDER BY id ASC
  `).all(sale.id);

  for (const item of items) {
    const saleItem = allSaleItems.find(si => si.id === item?.sale_item_id);
    if (saleItem && saleItem.quick_add_name === DELIVERY_FEE_LINE_NAME) {
      res.status(400).json({ error: 'Les frais de livraison ne sont pas remboursables.' });
      return;
    }
  }

  const globalDiscount = round3(Number(sale.total_discount) || 0);
  const netLineTotals = computeNetLineTotals(allSaleItems, globalDiscount);

  const calc = calculateRefundItems(db, allSaleItems, netLineTotals, items);
  if (calc.error) {
    res.status(400).json({ error: calc.error, ...(calc.code ? { code: calc.code } : {}) });
    return;
  }

  const totalRefunded = calc.totalRefunded;
  const processedRefundItems = calc.processedItems;
  const refundTax = computeRefundTax(processedRefundItems);
  if (refundTax.error) {
    res.status(409).json({ error: refundTax.error });
    return;
  }

  const capacities = computeRefundCapacities(db, sale);

  if (addMoney(capacities.prior_refunded, totalRefunded) > sale.total_ttc) {
    res.status(400).json({
      error: `Le montant total remboursé (${round3(capacities.prior_refunded + totalRefunded).toFixed(3)} DT) dépasserait le total payé de la vente (${sale.total_ttc.toFixed(3)} DT).`
    });
    return;
  }

  const roundingReversal = computeRefundRoundingReversal(sale, totalRefunded, capacities);
  const refundableWithoutRounding = round3(totalRefunded - roundingReversal);

  // 2. Validate or auto-calculate payout methods equal total refunded
  const hasExplicitPayout = (
    cash_refunded !== undefined ||
    wallet_refunded !== undefined ||
    credit_reduced !== undefined ||
    vat_retention_reversed !== undefined
  );

  // A public-entity sale was collected net of the 25 % VAT retention. The
  // refund reverses that retention (a tax receivable) instead of paying it in
  // cash; the customer receives the net amount they actually paid.
  const saleRetention = round3(Number(sale.vat_retention_paid) || 0);
  const retentionRemaining = Math.max(0, round3(saleRetention - capacities.prior_retention));
  const autoRetention = saleRetention > 0 && Number(sale.total_ttc) > 0
    ? round3(Math.min(
        retentionRemaining,
        saleRetention * (totalRefunded / Number(sale.total_ttc))
      ))
    : 0;

  let cashPayout: number;
  let walletPayout: number;
  let creditReduction: number;
  let retentionReversal: number;

  if (!hasExplicitPayout) {
    retentionReversal = autoRetention;
    const suggested = suggestRefundAllocation(
      round3(refundableWithoutRounding - retentionReversal),
      capacities
    );
    creditReduction = suggested.credit_reduced;
    cashPayout = suggested.cash_refunded;
    walletPayout = suggested.wallet_refunded;
  } else {
    cashPayout = round3(Number(cash_refunded) || 0);
    walletPayout = round3(Number(wallet_refunded) || 0);
    creditReduction = round3(Number(credit_reduced) || 0);
    retentionReversal = vat_retention_reversed === undefined
      ? autoRetention
      : round3(Number(vat_retention_reversed) || 0);
  }

  if (cashPayout < 0 || walletPayout < 0 || creditReduction < 0 || retentionReversal < 0) {
    res.status(400).json({ error: 'Les montants de remboursement ne peuvent pas être négatifs. (Payout amounts cannot be negative)' });
    return;
  }
  if (retentionReversal > retentionRemaining + 0.0005) {
    res.status(400).json({
      error: `La TVA retenue annulée (${retentionReversal.toFixed(3)} DT) dépasse la retenue encore ouverte (${retentionRemaining.toFixed(3)} DT).`
    });
    return;
  }

  const totalPayout = round3(cashPayout + walletPayout + creditReduction + retentionReversal + roundingReversal);

  if (toMillimes(totalPayout) !== toMillimes(totalRefunded)) {
    res.status(400).json({
      error: `Le total ventilé (${totalPayout.toFixed(3)} DT) ne correspond pas au total des articles remboursés (${totalRefunded.toFixed(3)} DT). (Payout total does not equal refunded item total. Cash: ${cashPayout}, Wallet: ${walletPayout}, Credit: ${creditReduction}, TVA retenue annulée: ${retentionReversal}, Arrondi: ${roundingReversal})`
    });
    return;
  }

  // Wallet refunds need a customer ledger: never silently drop the payout on
  // walk-in sales (total_refunded would still be recorded).
  if (walletPayout > 0 && !sale.customer_id) {
    res.status(400).json({ error: "Impossible de rembourser sur le portefeuille : la vente n'a pas de compte client associé. Remboursez en espèces. (Cannot refund to wallet: sale has no customer. Refund to cash instead.)" });
    return;
  }

  // Refunding more cash than the customer tendered in cash is effectively a
  // cash payout of a card/cheque/transfer/wallet sale. A cashier must not be
  // able to convert a non-cash tender into drawer cash without approval.
  const cashTenderedRemaining = Math.max(
    0,
    round3(
      (Number(sale.cash_paid) || 0) -
      (Number(sale.cash_rounding_amount) || 0) -
      capacities.prior_cash
    )
  );
  const needsRefundApproval = cashPayout > cashTenderedRemaining
    && !roleHasCapability(req.auth?.role, 'refund_over_cash');
  const refundApprovalEntityHash = String(client_request_id || sale.id).trim();
  if (needsRefundApproval && !approval_token) {
    res.status(403).json({
      error: `Un remboursement en espèces supérieur aux espèces encaissées (${cashTenderedRemaining.toFixed(3)} DT) requiert l'approbation d'un responsable ou d'un administrateur.`,
      code: 'ADMIN_REQUIRED'
    });
    return;
  }

  // 3. TARGETED CREDIT REDUCTION: Must reduce the specific ticket tied to THIS sale_id
  let targetTicket: any = null;
  if (creditReduction > 0) {
    targetTicket = db.prepare(`
      SELECT * FROM customer_debt_tickets
      WHERE sale_id = ? AND status IN ('UNPAID', 'PARTIALLY_PAID')
    `).get(sale.id);

    if (!targetTicket) {
      res.status(400).json({
        error: `Cannot reduce credit: no open debt ticket found tied to this sale (Sale ID: ${sale.id}).`
      });
      return;
    }

    if (creditReduction > targetTicket.remaining_amount) {
      res.status(400).json({
        error: `Credit reduction (${creditReduction.toFixed(3)} DT) exceeds remaining ticket balance (${targetTicket.remaining_amount.toFixed(3)} DT).`
      });
      return;
    }
  }

  // Check remaining goods value vs remaining debt
  const willAllItemsBeRefunded = allSaleItems.every(si => {
    const itemInThisRefund = processedRefundItems.find(p => p.sale_item.id === si.id);
    const additionalQty = itemInThisRefund ? itemInThisRefund.quantity_refunded : 0;
    return round3((si.quantity_refunded || 0) + additionalQty) >= si.quantity;
  });
  const isFullRefund = willAllItemsBeRefunded || addMoney(capacities.prior_refunded, totalRefunded) >= sale.total_ttc;
  const remainingDebt = round3(capacities.open_debt - creditReduction);
  const remainingGoodsValue = Math.max(0, round3(sale.total_ttc - capacities.prior_refunded - totalRefunded));

  // FULLY_REFUNDED invariant: A fully refunded sale must never leave an open debt ticket
  if (isFullRefund && remainingDebt > 0) {
    res.status(400).json({
      error: `Une vente intégralement remboursée (FULLY_REFUNDED) ne peut pas conserver un ticket de dette ouvert. La dette restante (${remainingDebt.toFixed(3)} DT) doit être réduite en priorité.`
    });
    return;
  }

  // Open debt on this sale cannot exceed the value of retained goods
  if (remainingDebt > remainingGoodsValue) {
    const minRequiredCreditReduction = round3(capacities.open_debt - remainingGoodsValue);
    res.status(400).json({
      error: `La dette restante (${remainingDebt.toFixed(3)} DT) ne peut pas dépasser la valeur des articles conservés (${remainingGoodsValue.toFixed(3)} DT). Le ticket de dette doit être réduit d'au moins ${minRequiredCreditReduction.toFixed(3)} DT en priorité.`
    });
    return;
  }

  // Cap cash refund by cash actually tendered at checkout minus prior cash refunds
  if (cashPayout > capacities.max_cash) {
    res.status(400).json({
      error: `Le montant remboursé en espèces (${cashPayout.toFixed(3)} DT) dépasse la valeur encore remboursable de la vente (${capacities.max_cash.toFixed(3)} DT).`
    });
    return;
  }

  // Total cash + wallet cannot exceed what was actually paid into the store
  const maxPaidRefundable = Math.max(0, round3(capacities.actual_paid - (capacities.prior_cash + capacities.prior_wallet)));
  if (round3(cashPayout + walletPayout) > maxPaidRefundable) {
    res.status(400).json({
      error: `Le montant total remboursé en espèces et portefeuille (${round3(cashPayout + walletPayout).toFixed(3)} DT) dépasse la capacité payée pour cette vente (${maxPaidRefundable.toFixed(3)} DT).`
    });
    return;
  }

  // Cash refunds require an active open register session
  if (cashPayout > 0) {
    if (openSessions.length === 0) {
      res.status(400).json({
        error: 'La caisse est fermée. Une session de caisse ouverte est obligatoire pour effectuer un remboursement en espèces. (An active open register session is required for cash refunds).'
      });
      return;
    }
    if (!session) {
      res.status(400).json({
        error: 'Plusieurs sessions de caisse sont ouvertes. Veuillez sélectionner la caisse effectuant le remboursement en espèces. (Multiple sessions are open; please specify session_id).'
      });
      return;
    }
    if (session.status !== 'OPEN') {
      res.status(400).json({
        error: `La session de caisse sélectionnée (${session.session_number}) est fermée.`
      });
      return;
    }
  }

  const refundId = crypto.randomUUID();
  let refundNumber = generateRefundNumber(db);
  let updatedTicketStatus: any = null;
  let newSaleStatus = 'PARTIALLY_REFUNDED';

  const creditNoteId = crypto.randomUUID();
  let creditNoteNumber = generateCreditNoteNumber(db);
  const creditCustomer: any = sale.customer_id
    ? db.prepare('SELECT name, matricule_fiscal, address, city, postal_code, country, public_entity FROM customers WHERE id = ?').get(sale.customer_id)
    : null;
  const creditShop = getShopSettingsFromDb(db);
  const originalDocumentRef = sale.invoice_number || sale.receipt_number;

  // A refund reverses VAT only for the part that was actually invoiced. A
  // ticket without a deferred invoice is outside the VAT return, so its refund
  // must not create a fiscal reversal. When the ticket has a deferred invoice,
  // the refunded quantity is allocated to stock facturé first and the fiscal
  // share is prorated to the invoiced quantity.
  const immediateFiscal = sale.document_type === 'FACTURE';
  const fiscalInvoiceRow: any = immediateFiscal
    ? null
    : db.prepare(`
        SELECT id, invoice_number FROM fiscal_invoices
        WHERE source_sale_id = ? AND status = 'ISSUED'
        ORDER BY date DESC, created_at DESC LIMIT 1
      `).get(sale.id);
  const fiscalInvoiceId = fiscalInvoiceRow?.id || null;
  const refundFiscalAllocations = new Map<string, {
    invoiceOriginQty: number;
    invoicedQty: number;
    invoiceRestoreBase: number;
    libreRestoreBase: number;
  }>();
  let fiscalRefundedHt = 0;
  let fiscalRefundedFodec = 0;
  let fiscalRefundedTva = 0;
  let invoiceOriginQtyTotal = 0;
  let invoicedQtyTotal = 0;

  if (immediateFiscal) {
    fiscalRefundedHt = refundTax.refunded_ht;
    fiscalRefundedFodec = refundTax.refunded_fodec;
    fiscalRefundedTva = refundTax.refunded_tva;
  }
  for (const item of processedRefundItems) {
    const si: any = item.sale_item;
    const qtyRefunded = Number(item.quantity_refunded) || 0;
    const priorOrigin: any = db.prepare(`
      SELECT COALESCE(SUM(invoice_origin_qty), 0) AS qty FROM refund_items WHERE sale_item_id = ?
    `).get(si.id);
    const priorInvoiced: any = db.prepare(`
      SELECT COALESCE(SUM(invoiced_qty), 0) AS qty FROM refund_items WHERE sale_item_id = ?
    `).get(si.id);
    const remainingOrigin = Math.max(
      0,
      round3((Number(si.invoice_qty) || 0) - (Number(priorOrigin?.qty) || 0))
    );
    const invoiceOriginQty = immediateFiscal
      ? qtyRefunded
      : Math.min(qtyRefunded, remainingOrigin);
    const availableInvoiced = Math.max(
      0,
      round3((Number(si.invoiced_qty) || 0) - (Number(priorInvoiced?.qty) || 0))
    );
    const invoicedQty = immediateFiscal
      ? qtyRefunded
      : Math.min(invoiceOriginQty, availableInvoiced);
    const perUnitBase = Number(si.invoice_qty) > 0
      ? (Number(si.invoice_qty_base) || 0) / (Number(si.invoice_qty) || 1)
      : 0;
    const invoiceRestoreBase = round3(Math.min(
      Number(item.stock_to_restore) || 0,
      invoiceOriginQty * perUnitBase
    ));
    const libreRestoreBase = round3((Number(item.stock_to_restore) || 0) - invoiceRestoreBase);
    refundFiscalAllocations.set(si.id, {
      invoiceOriginQty,
      invoicedQty,
      invoiceRestoreBase,
      libreRestoreBase
    });
    invoiceOriginQtyTotal = round3(invoiceOriginQtyTotal + invoiceOriginQty);
    invoicedQtyTotal = round3(invoicedQtyTotal + invoicedQty);

    if (!immediateFiscal && invoicedQty > 0 && Number(si.quantity) > 0) {
      const ratio = invoicedQty / Number(si.quantity);
      const fiscalTtc = round3((Number(si.net_total) || 0) * ratio);
      const fiscalFodec = round3((Number(si.fodec_amount) || 0) * ratio);
      const fiscalTva = round3((Number(si.tva_amount) || 0) * ratio);
      fiscalRefundedHt = round3(fiscalRefundedHt + Math.max(0, round3(fiscalTtc - fiscalFodec - fiscalTva)));
      fiscalRefundedFodec = round3(fiscalRefundedFodec + fiscalFodec);
      fiscalRefundedTva = round3(fiscalRefundedTva + fiscalTva);
    }
  }
  const fiscalRetentionReversed = refundTax.refunded_tva > 0
    ? round3(retentionReversal * (fiscalRefundedTva / refundTax.refunded_tva))
    : 0;
  const linkedFiscalInvoiceId = immediateFiscal
    ? null
    : (invoicedQtyTotal > 0 ? fiscalInvoiceId : null);
  const creditNoteHt = !immediateFiscal && linkedFiscalInvoiceId ? fiscalRefundedHt : refundTax.refunded_ht;
  const creditNoteFodec = !immediateFiscal && linkedFiscalInvoiceId ? fiscalRefundedFodec : refundTax.refunded_fodec;
  const creditNoteTva = !immediateFiscal && linkedFiscalInvoiceId ? fiscalRefundedTva : refundTax.refunded_tva;
  const creditNoteRetention = !immediateFiscal && linkedFiscalInvoiceId
    ? fiscalRetentionReversed
    : retentionReversal;
  const creditNoteTotal = round3(creditNoteHt + creditNoteFodec + creditNoteTva);

  const buildRefundResult = () => ({
    id: refundId,
    refund_number: refundNumber,
    sale_id: sale.id,
    date,
    total_refunded: totalRefunded,
    refunded_ht: refundTax.refunded_ht,
    refunded_fodec: refundTax.refunded_fodec,
    refunded_tva: refundTax.refunded_tva,
    fiscal_refunded_ht: fiscalRefundedHt,
    fiscal_refunded_fodec: fiscalRefundedFodec,
    fiscal_refunded_tva: fiscalRefundedTva,
    fiscal_invoice_id: linkedFiscalInvoiceId,
    tax_breakdown: refundTax.tax_breakdown,
    cash_refunded: cashPayout,
    cash_rounding_amount: roundingReversal,
    wallet_refunded: walletPayout,
    credit_reduced: creditReduction,
    vat_retention_reversed: retentionReversal,
    refund_method: deriveRefundMethod(cashPayout, walletPayout, creditReduction),
    sale_status: newSaleStatus,
    target_ticket_updated: updatedTicketStatus,
    credit_note: {
      id: creditNoteId,
      credit_note_number: creditNoteNumber,
      date,
      original_document_ref: originalDocumentRef,
      fiscal_invoice_id: linkedFiscalInvoiceId,
      subtotal_ht: creditNoteHt,
      fodec_amount: creditNoteFodec,
      tva_amount: creditNoteTva,
      vat_retention_reversed: creditNoteRetention,
      total_ttc: creditNoteTotal,
      tax_breakdown: refundTax.tax_breakdown
    },
    items: processedRefundItems.map(i => ({
      sale_item_id: i.sale_item.id,
      quantity_refunded: i.quantity_refunded,
      amount_refunded: i.amount_refunded,
      stock_restored: i.stock_to_restore
    }))
  });

  const refundApprovalRef: { value: ApprovalGrant | null } = { value: null };
  const refundTx = db.transaction(() => {
    refundApprovalRef.value = null;
    if (needsRefundApproval) {
      if (!approval_token) {
        throw new ApprovalError(
          403,
          'Approbation d’un responsable ou d’un administrateur requise pour ce remboursement.',
          'APPROVAL_REQUIRED'
        );
      }
      refundApprovalRef.value = consumeApprovalGrant(db, {
        token: String(approval_token),
        scopes: ['REFUND_OVER_CASH'],
        entityHash: refundApprovalEntityHash,
        cashierId: req.auth?.cashier_id ?? null
      });
    }

    // A. Insert refund record
    db.prepare(`
      INSERT INTO refunds (
        id, refund_number, sale_id, date, total_refunded,
        cash_refunded, cash_rounding_amount, wallet_refunded, credit_reduced, vat_retention_reversed,
        refunded_ht, refunded_fodec, refunded_tva, tax_breakdown_json,
        fiscal_refunded_ht, fiscal_refunded_fodec, fiscal_refunded_tva,
        fiscal_vat_retention_reversed, fiscal_invoice_id,
        reason, session_id, created_by_cashier_id, created_by_name, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      refundId,
      refundNumber,
      sale.id,
      date,
      totalRefunded,
      cashPayout,
      roundingReversal,
      walletPayout,
      creditReduction,
      retentionReversal,
      refundTax.refunded_ht,
      refundTax.refunded_fodec,
      refundTax.refunded_tva,
      refundTax.tax_breakdown_json,
      fiscalRefundedHt,
      fiscalRefundedFodec,
      fiscalRefundedTva,
      fiscalRetentionReversed,
      linkedFiscalInvoiceId,
      reason,
      session ? session.id : null,
      req.auth?.cashier_id ?? null,
      req.auth?.cashier_name ?? null,
      now
    );

    // A2. Legal credit note (avoir), frozen at issuance. It references the
    // original receipt/invoice and reverses the refund's frozen tax breakdown.
    db.prepare(`
      INSERT INTO credit_notes (
        id, credit_note_number, refund_id, sale_id, date,
        customer_id, customer_name, customer_tax_id, customer_address,
        customer_city, customer_postal_code, customer_country, customer_public_entity,
        original_document_ref, fiscal_invoice_id, subtotal_ht, fodec_amount, tva_amount, vat_retention_reversed, total_ttc,
        tax_breakdown_json, reason,
        shop_name, shop_address, shop_city, shop_postal_code, shop_country, shop_rib, shop_phone, shop_tax_id,
        status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ISSUED', ?)
    `).run(
      creditNoteId,
      creditNoteNumber,
      refundId,
      sale.id,
      date,
      sale.customer_id || null,
      creditCustomer?.name || 'Client passager',
      creditCustomer?.matricule_fiscal || null,
      creditCustomer?.address || null,
      creditCustomer?.city || sale.customer_city_snapshot || null,
      creditCustomer?.postal_code || sale.customer_postal_code_snapshot || null,
      creditCustomer?.country || sale.customer_country_snapshot || 'TN',
      Number(creditCustomer?.public_entity ?? sale.customer_public_entity_snapshot ?? 0) ? 1 : 0,
      originalDocumentRef,
      linkedFiscalInvoiceId,
      creditNoteHt,
      creditNoteFodec,
      creditNoteTva,
      creditNoteRetention,
      creditNoteTotal,
      refundTax.tax_breakdown_json,
      reason || null,
      creditShop.shop_name || DEFAULT_SHOP_NAME,
      creditShop.shop_address || null,
      creditShop.shop_city || null,
      creditShop.shop_postal_code || null,
      creditShop.shop_country || 'TN',
      creditShop.shop_rib || null,
      creditShop.shop_phone || null,
      creditShop.tax_id || null,
      now
    );

    // B. Insert refund items, update sale_items, restore product stock
    const refundLocationId = String(sale.location_id || 'loc-main');
    const insertRefundItem = db.prepare(`
      INSERT INTO refund_items (id, refund_id, sale_item_id, quantity_refunded, amount_refunded, invoiced_qty, invoice_origin_qty, restock, restock_reason)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const updateSaleItem = db.prepare(`
      UPDATE sale_items
      SET quantity_refunded = quantity_refunded + ?,
          invoice_qty_returned = invoice_qty_returned + ?,
          invoiced_qty_returned = invoiced_qty_returned + ?
      WHERE id = ?
    `);

    for (const item of processedRefundItems) {
      const allocation = refundFiscalAllocations.get(item.sale_item.id) || {
        invoiceOriginQty: Number(item.quantity_refunded) || 0,
        invoicedQty: 0,
        invoiceRestoreBase: Number(item.stock_to_restore) || 0,
        libreRestoreBase: 0
      };
      insertRefundItem.run(
        crypto.randomUUID(),
        refundId,
        item.sale_item.id,
        item.quantity_refunded,
        item.amount_refunded,
        allocation.invoicedQty,
        allocation.invoiceOriginQty,
        item.restock ? 1 : 0,
        item.restock_reason || null
      );

      updateSaleItem.run(
        item.quantity_refunded,
        allocation.invoiceOriginQty,
        allocation.invoicedQty,
        item.sale_item.id
      );

      if (item.restock !== 0 && item.stock_to_restore > 0 && item.sale_item.sku_id) {
        const skuInfo: any = db.prepare(`
          SELECT s.track_stock, p.item_type, p.bundle_mode
          FROM skus s JOIN products p ON p.id = s.product_id WHERE s.id = ?
        `).get(item.sale_item.sku_id);
        const qtyToRestore = round3(Number(item.stock_to_restore));
        const originalMoveCost = (skuId: string, moveType: string, origin: 'INVOICE' | 'NO_INVOICE' = 'INVOICE') => {
          const move: any = db.prepare(`
            SELECT unit_cost FROM stock_moves
            WHERE source_type = 'SALE' AND source_id = ? AND source_line_id = ?
              AND sku_id = ? AND move_type = ? AND stock_origin = ?
            ORDER BY rowid ASC LIMIT 1
          `).get(sale.id, item.sale_item.id, skuId, moveType, origin)
            || db.prepare(`
              SELECT unit_cost FROM stock_moves
              WHERE source_type = 'SALE' AND source_id = ? AND source_line_id = ?
                AND sku_id = ? AND move_type = ?
              ORDER BY rowid ASC LIMIT 1
            `).get(sale.id, item.sale_item.id, skuId, moveType);
          return round3(Number(move?.unit_cost) || 0);
        };

        if (skuInfo?.item_type === 'BUNDLE' && skuInfo?.bundle_mode === 'VIRTUAL') {
          const components: any[] = db.prepare(`
            SELECT bi.component_sku_id, bi.qty_base, s.track_stock
            FROM bundle_items bi JOIN skus s ON s.id = bi.component_sku_id
            WHERE bi.bundle_sku_id = ?
          `).all(item.sale_item.sku_id);
          for (const component of components) {
            if (Number(component.track_stock) !== 1) continue;
            const componentQty = round3(qtyToRestore * Number(component.qty_base));
            if (!(componentQty > 0)) continue;
            recordStockMove(db, {
              skuId: component.component_sku_id,
              qtyBase: componentQty,
              unitCost: originalMoveCost(component.component_sku_id, 'SALE_BUNDLE_COMPONENT', 'INVOICE'),
              moveType: 'REFUND',
              sourceType: 'REFUND',
              sourceId: refundId,
              sourceLineId: item.sale_item.id,
              locationId: refundLocationId,
              stockOrigin: 'INVOICE',
              idempotencyKey: `refund:${refundId}:${item.sale_item.id}:${component.component_sku_id}`
            });
          }
        } else if (Number(skuInfo?.track_stock) === 1) {
          const restoreInvoice = round3(Number(allocation.invoiceRestoreBase) || 0);
          const restoreLibre = round3(Number(allocation.libreRestoreBase) || 0);
          if (restoreInvoice > 0) {
            recordStockMove(db, {
              skuId: item.sale_item.sku_id,
              qtyBase: restoreInvoice,
              // Goods come back at the cost they left at; a zero-cost restock
              // would understate inventory value and drag the weighted average.
              unitCost: originalMoveCost(item.sale_item.sku_id, 'SALE', 'INVOICE'),
              moveType: 'REFUND',
              sourceType: 'REFUND',
              sourceId: refundId,
              sourceLineId: item.sale_item.id,
              locationId: refundLocationId,
              lotId: item.sale_item.lot_id || null,
              stockOrigin: 'INVOICE',
              idempotencyKey: `refund:${refundId}:${item.sale_item.id}:INVOICE`
            });
          }
          if (restoreLibre > 0) {
            recordStockMove(db, {
              skuId: item.sale_item.sku_id,
              qtyBase: restoreLibre,
              unitCost: originalMoveCost(item.sale_item.sku_id, 'SALE', 'NO_INVOICE'),
              moveType: 'REFUND',
              sourceType: 'REFUND',
              sourceId: refundId,
              sourceLineId: item.sale_item.id,
              locationId: refundLocationId,
              lotId: item.sale_item.lot_id || null,
              stockOrigin: 'NO_INVOICE',
              idempotencyKey: `refund:${refundId}:${item.sale_item.id}:NO_INVOICE`
            });
          }
        }
      }
      if (item.sale_item.serial_id && Number(item.quantity_refunded) >= 1) {
        const serial: any = db.prepare('SELECT * FROM serials WHERE id = ?').get(item.sale_item.serial_id);
        if (serial && serial.status === 'SOLD') {
          db.prepare(`
            UPDATE serials SET status = 'RETURNED', updated_at = ? WHERE id = ?
          `).run(now, serial.id);
          db.prepare(`
            INSERT INTO serial_movements (id, serial_id, at, action, sale_id, refund_id, actor_id, metadata_json)
            VALUES (?, ?, ?, 'RETURNED', ?, ?, ?, ?)
          `).run(
            crypto.randomUUID(),
            serial.id,
            now,
            sale.id,
            refundId,
            req.auth?.cashier_id ?? null,
            JSON.stringify({ refund_number: refundNumber })
          );
        }
      }
    }

    const loyaltyReversed = reverseLoyaltyOnRefund(db, {
      customerId: sale.customer_id || null,
      saleId: sale.id,
      saleTotal: Number(sale.total_ttc) || 0,
      refundAmount: totalRefunded,
      earnedOnSale: Number(sale.loyalty_points_earned) || 0,
      refundId,
      actor: req.auth?.cashier_name || req.auth?.cashier_id || null
    });
    if (loyaltyReversed > 0) {
      db.prepare('UPDATE refunds SET loyalty_points_reversed = ? WHERE id = ?')
        .run(loyaltyReversed, refundId);
    }

    // C. Payout handling: Wallet credit
    if (walletPayout > 0 && sale.customer_id) {
      db.prepare(`
        UPDATE customers
        SET wallet_balance = wallet_balance + ?,
            updated_at = ?
        WHERE id = ?
      `).run(walletPayout, now, sale.customer_id);

      db.prepare(`
        INSERT INTO customer_wallet_transactions (id, customer_id, date, type, amount, reference_id, notes, created_at)
        VALUES (?, ?, ?, 'REFUND_CREDIT', ?, ?, 'Refund store credit deposit', ?)
      `).run(
        crypto.randomUUID(),
        sale.customer_id,
        date,
        walletPayout,
        refundId,
        now
      );
    }

    // D. Payout handling: Credit reduction on the sale-specific ticket
    if (creditReduction > 0 && targetTicket) {
      const newRemaining = round3(targetTicket.remaining_amount - creditReduction);
      const newStatus = newRemaining === 0 ? 'PAID' : 'PARTIALLY_PAID';

      db.prepare(`
        UPDATE customer_debt_tickets
        SET remaining_amount = ?,
            status = ?,
            updated_at = ?
        WHERE id = ?
      `).run(newRemaining, newStatus, now, targetTicket.id);

      updatedTicketStatus = {
        ticket_id: targetTicket.id,
        ticket_number: targetTicket.ticket_number,
        previous_remaining: targetTicket.remaining_amount,
        new_remaining: newRemaining,
        status: newStatus
      };
    }

    // E. Determine if sale is FULLY_REFUNDED or PARTIALLY_REFUNDED
    const allItems: any[] = db.prepare(`
      SELECT quantity, quantity_refunded FROM sale_items WHERE sale_id = ?
    `).all(sale.id);

    const isFullRefund = allItems.every(i => i.quantity_refunded >= i.quantity);
    newSaleStatus = isFullRefund ? 'FULLY_REFUNDED' : 'PARTIALLY_REFUNDED';

    db.prepare(`
      UPDATE sales SET status = ? WHERE id = ?
    `).run(newSaleStatus, sale.id);

    // F. Commercial paper lifecycle. A fully refunded paper-backed sale means
    // the cheque/traite is handed back: cancel it — but only while it is still
    // in the drawer. A paper already deposited or cleared stays in that state
    // (the bank history is real); the refund is recorded on it instead.
    const papers: any[] = db.prepare(`
      SELECT id, status FROM commercial_paper
      WHERE sale_id = ? AND status != 'ANNULE'
    `).all(sale.id);
    for (const paper of papers) {
      if (newSaleStatus === 'FULLY_REFUNDED' && paper.status === 'EN_PORTEFEUILLE') {
        db.prepare(`
          UPDATE commercial_paper
          SET status = 'ANNULE',
              notes = COALESCE(notes, '') || ?,
              updated_at = ?
          WHERE id = ?
        `).run(` | Annulé par remboursement ${refundNumber}`, now, paper.id);
      } else if (newSaleStatus === 'FULLY_REFUNDED') {
        db.prepare(`
          UPDATE commercial_paper
          SET notes = COALESCE(notes, '') || ?,
              updated_at = ?
          WHERE id = ?
        `).run(` | Remboursement total ${refundNumber}: ${totalRefunded.toFixed(3)} DT (instrument ${paper.status})`, now, paper.id);
      } else {
        db.prepare(`
          UPDATE commercial_paper
          SET notes = COALESCE(notes, '') || ?,
              updated_at = ?
          WHERE id = ?
        `).run(` | Remboursement partiel ${refundNumber}: ${totalRefunded.toFixed(3)} DT`, now, paper.id);
      }
    }

    if (requestId) {
      completeRequest(db, requestId, {
        statusCode: 201,
        resourceId: refundId,
        body: buildRefundResult()
      });
    }
  });

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      refundTx();
      break;
    } catch (err: any) {
      if (err instanceof ApprovalError) {
        res.status(err.status).json({ error: err.message, code: err.code });
        return;
      }
      if (isUniqueViolation(err) && attempt < 2) {
        // Tx aborted: reset tx-assigned outputs (processedRefundItems is only
        // read inside the tx, so it stays intact for the retry).
        refundNumber = generateRefundNumber(db);
        creditNoteNumber = generateCreditNoteNumber(db);
        updatedTicketStatus = null;
        newSaleStatus = 'PARTIALLY_REFUNDED';
        continue;
      }
      throw err;
    }
  }

  try {
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'REFUND_CREATED',
      entity_type: 'REFUND',
      entity_id: refundId,
      metadata: {
        sale_id: sale.id,
        refund_number: refundNumber,
        credit_note_number: creditNoteNumber,
        total_refunded: totalRefunded,
        not_restocked: processedRefundItems.filter((row: any) => row.restock === 0).length
      }
    });
  } catch (auditErr) {
    console.error('[refunds:audit]', auditErr);
  }

  if (refundApprovalRef.value) {
    try {
      writeAudit(getDb(), {
        session_id: req.auth?.session_id ?? null,
        cashier_id: refundApprovalRef.value.approver_id,
        cashier_name: refundApprovalRef.value.approver_name,
        role: refundApprovalRef.value.approver_role
      }, {
        action: 'REFUND_APPROVED',
        entity_type: 'REFUND',
        entity_id: refundId,
        metadata: {
          sale_id: sale.id,
          approval_id: refundApprovalRef.value.id,
          scope: refundApprovalRef.value.scope,
          cashier_id: req.auth?.cashier_id ?? null,
          cashier_name: req.auth?.cashier_name ?? null
        }
      });
    } catch (auditErr) {
      console.error('[refunds:approval-audit]', auditErr);
    }
  }

  res.status(201).json(buildRefundResult());
}

// POST /api/sales/:id/refund - process line-item partial or full refund
salesRouter.post('/:id/refund', (req: Request, res: Response) => {
  processRefund(req.params.id, req, res);
});

// GET and POST /api/sales/:id/refund/preview - read-only refund calculation
salesRouter.get('/:id/refund/preview', (req: Request, res: Response) => {
  previewRefund(req.params.id, req, res);
});

salesRouter.post('/:id/refund/preview', (req: Request, res: Response) => {
  previewRefund(req.params.id, req, res);
});

// Refunds router mounted at /api/refunds
export const refundsRouter = Router();

refundsRouter.use(requireSession);

refundsRouter.post('/', (req: Request, res: Response) => {
  const saleId = req.body.sale_id;
  if (!saleId) {
    res.status(400).json({ error: 'sale_id is required' });
    return;
  }
  processRefund(saleId, req, res);
});

refundsRouter.post('/preview', (req: Request, res: Response) => {
  const saleId = req.body.sale_id;
  if (!saleId) {
    res.status(400).json({ error: 'sale_id is required' });
    return;
  }
  previewRefund(saleId, req, res);
});

refundsRouter.get('/:id', (req: Request, res: Response) => {
  const db = getDb();
  const refund = db.prepare('SELECT * FROM refunds WHERE id = ?').get(req.params.id);
  if (!refund) {
    res.status(404).json({ error: 'Refund not found' });
    return;
  }
  res.json(refund);
});


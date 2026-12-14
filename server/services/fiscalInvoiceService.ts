import crypto from 'crypto';
import type { Database as DatabaseType } from 'better-sqlite3';
import { round3 } from '../utils/money.js';
import { businessDateKey } from '../utils/businessDate.js';
import { computeSaleTimbre, type SaleTimbreMode } from '../../shared/tax.js';
import { nextInvoiceNumber } from './documentNumbering.js';
import { ensurePeriodOpen } from './fiscalPeriodService.js';
import { FiscalPeriodError } from './fiscalPeriodService.js';
import { fiscalIdentityErrorMessage, getFiscalIdentity } from './fiscalIdentity.js';
import { getShopDocumentSnapshot } from './saleService.js';
import { writeAudit } from './auditLog.js';
import { completeRequest } from './idempotencyService.js';
import {
  FiscalInvoiceMathError,
  remainingInvoiceableQty,
  splitLineForInvoice,
  type FrozenFiscalSaleLine,
  type PriorInvoiceSlice
} from './fiscalInvoiceMath.js';

export class FiscalInvoiceError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'FiscalInvoiceError';
    this.status = status;
    this.code = code;
  }
}

export interface CreateFiscalInvoiceItemInput {
  sale_item_id: string;
  quantity: number;
}

export interface CreateFiscalInvoiceInput {
  sale_id: string;
  date?: string | null;
  customer_id?: string | null;
  items: CreateFiscalInvoiceItemInput[];
  timbre?: boolean | number | null;
  requestId?: string | null;
  actor?: { cashier_name?: string | null; cashier_id?: string | null; role?: string | null } | null;
}

export interface FiscalInvoiceFilters {
  from?: string | null;
  to?: string | null;
  customer_id?: string | null;
  status?: string | null;
  sale_id?: string | null;
}

function parseJson(raw: unknown): unknown {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function priorSlice(db: DatabaseType, saleItemId: string): PriorInvoiceSlice | null {
  const row: any = db.prepare(`
    SELECT
      COALESCE(SUM(fii.quantity), 0) AS quantity,
      COALESCE(SUM(fii.qty_base), 0) AS qty_base,
      COALESCE(SUM(fii.discount_allocated), 0) AS discount_allocated,
      COALESCE(SUM(fii.line_ttc), 0) AS line_ttc,
      COALESCE(SUM(fii.line_ht), 0) AS line_ht,
      COALESCE(SUM(fii.fodec_amount), 0) AS fodec_amount,
      COALESCE(SUM(fii.tva_amount), 0) AS tva_amount
    FROM fiscal_invoice_items fii
    JOIN fiscal_invoices fi ON fi.id = fii.invoice_id
    WHERE fii.sale_item_id = ? AND fi.status = 'ISSUED'
  `).get(saleItemId);
  const quantity = Number(row?.quantity) || 0;
  if (quantity <= 0) return null;
  return {
    quantity: round3(quantity),
    qty_base: round3(Number(row?.qty_base) || 0),
    discount_allocated: round3(Number(row?.discount_allocated) || 0),
    line_ttc: round3(Number(row?.line_ttc) || 0),
    line_ht: round3(Number(row?.line_ht) || 0),
    fodec_amount: round3(Number(row?.fodec_amount) || 0),
    tva_amount: round3(Number(row?.tva_amount) || 0)
  };
}

function setting(db: DatabaseType, key: string): string {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value?: string } | undefined;
  return row?.value === undefined || row?.value === null ? '' : String(row.value);
}

export function createFiscalInvoice(
  db: DatabaseType,
  input: CreateFiscalInvoiceInput
): any {
  const saleId = String(input.sale_id || '').trim();
  if (!saleId) throw new FiscalInvoiceError(400, 'sale_id est requis.', 'SALE_REQUIRED');
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new FiscalInvoiceError(400, 'Au moins une ligne à facturer est requise.', 'ITEMS_REQUIRED');
  }

  const sale: any = db.prepare('SELECT * FROM sales WHERE id = ? OR receipt_number = ?').get(saleId, saleId);
  if (!sale) throw new FiscalInvoiceError(404, 'Vente introuvable.', 'SALE_NOT_FOUND');
  if (sale.document_type !== 'TICKET') {
    throw new FiscalInvoiceError(
      409,
      'Cette vente est déjà une vente facturée : la facture immédiate ne passe pas par la facture différée.',
      'SALE_ALREADY_INVOICED'
    );
  }
  if (sale.status === 'FULLY_REFUNDED') {
    throw new FiscalInvoiceError(409, 'Cette vente est entièrement remboursée.', 'SALE_REFUNDED');
  }
  const identity = getFiscalIdentity(db);
  if (!identity.isValid) {
    throw new FiscalInvoiceError(409, fiscalIdentityErrorMessage(identity), 'FISCAL_IDENTITY_INVALID');
  }

  const date = input.date ? String(input.date) : new Date().toISOString();
  if (Number.isNaN(new Date(date).getTime())) {
    throw new FiscalInvoiceError(400, 'Date de facture invalide.', 'INVALID_DATE');
  }
  try {
    ensurePeriodOpen(db, date);
  } catch (err) {
    if (err instanceof FiscalPeriodError) {
      throw new FiscalInvoiceError(err.status, err.message, err.code);
    }
    throw err;
  }

  const requireCustomer = setting(db, 'deferred_invoice_require_customer') === '1';
  const customerId = input.customer_id !== undefined && input.customer_id !== null
    ? (String(input.customer_id).trim() || null)
    : (sale.customer_id || null);
  let customer: any = null;
  if (customerId) {
    customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(customerId);
    if (!customer) throw new FiscalInvoiceError(404, 'Client introuvable.', 'CUSTOMER_NOT_FOUND');
  } else if (requireCustomer) {
    throw new FiscalInvoiceError(400, 'Un client est requis pour cette facture.', 'CUSTOMER_REQUIRED');
  }

  const seen = new Set<string>();
  const prepared: Array<{ line: any; slice: any }> = [];
  for (const requested of input.items) {
    const saleItemId = String(requested.sale_item_id || '').trim();
    if (!saleItemId) throw new FiscalInvoiceError(400, 'sale_item_id est requis.', 'SALE_ITEM_REQUIRED');
    if (seen.has(saleItemId)) {
      throw new FiscalInvoiceError(400, 'Une ligne ne peut apparaître qu’une fois dans la facture.', 'DUPLICATE_SALE_ITEM');
    }
    seen.add(saleItemId);
    const line: any = db.prepare('SELECT * FROM sale_items WHERE id = ? AND sale_id = ?').get(saleItemId, sale.id);
    if (!line) throw new FiscalInvoiceError(404, 'Ligne de vente introuvable pour cette facture.', 'SALE_ITEM_NOT_FOUND');
    const frozen: FrozenFiscalSaleLine = {
      quantity: Number(line.quantity) || 0,
      invoice_qty: Number(line.invoice_qty) || 0,
      invoiced_qty: Number(line.invoiced_qty) || 0,
      invoice_qty_returned: Number(line.invoice_qty_returned) || 0,
      invoiced_qty_returned: Number(line.invoiced_qty_returned) || 0,
      invoice_qty_base: Number(line.invoice_qty_base) || 0,
      unit_price: Number(line.unit_price) || 0,
      discount_allocated: Number(line.discount_allocated) || 0,
      net_total: Number(line.net_total) || 0,
      fodec_amount: Number(line.fodec_amount) || 0,
      tva_amount: Number(line.tva_amount) || 0,
      tax_breakdown_json: line.tax_breakdown_json || null
    };
    if (remainingInvoiceableQty(frozen) <= 0) {
      throw new FiscalInvoiceError(409, 'Cette ligne est déjà entièrement facturée.', 'SALE_ITEM_FULLY_INVOICED');
    }
    let slice;
    try {
      slice = splitLineForInvoice(frozen, Number(requested.quantity), priorSlice(db, saleItemId));
    } catch (err) {
      if (err instanceof FiscalInvoiceMathError) {
        throw new FiscalInvoiceError(409, err.message, err.code);
      }
      throw err;
    }
    prepared.push({ line, slice });
  }

  if (prepared.length === 0) throw new FiscalInvoiceError(400, 'Aucune ligne facturable.', 'NO_INVOICE_LINES');

  const shop = getShopDocumentSnapshot(db);
  const subtotalHt = round3(prepared.reduce((sum, row) => sum + row.slice.line_ht, 0));
  const fodecAmount = round3(prepared.reduce((sum, row) => sum + row.slice.fodec_amount, 0));
  const tvaAmount = round3(prepared.reduce((sum, row) => sum + row.slice.tva_amount, 0));
  const goodsTtc = round3(prepared.reduce((sum, row) => sum + row.slice.line_ttc, 0));
  if (goodsTtc <= 0) throw new FiscalInvoiceError(409, 'Le montant facturable est nul.', 'ZERO_INVOICE');

  const timbreSetting = setting(db, 'deferred_invoice_timbre');
  const timbreEnabled = input.timbre === false
    ? false
    : input.timbre === true
      ? true
      : timbreSetting !== '0';
  const configuredMode = String(setting(db, 'sale_timbre_mode') || 'STANDARD').toUpperCase() as SaleTimbreMode;
  const timbreMode: SaleTimbreMode = configuredMode === 'NONE' ? 'STANDARD' : configuredMode;
  const timbreAmount = timbreEnabled
    ? computeSaleTimbre(goodsTtc, timbreMode, {
        documentType: 'FACTURE',
        largeSurfaceTicket: false,
        isExport: Number(sale.is_export) === 1
      })
    : 0;

  const retentionRaw = setting(db, 'vat_retention_rate');
  const retentionRate = Math.max(0, Math.min(100, Number(retentionRaw === '' ? 25 : retentionRaw) || 0));
  const publicEntity = customer ? Number(customer.public_entity) === 1 : false;
  const retentionAllowed = String(sale.vat_retention_override || 'AUTO').toUpperCase() !== 'NONE';
  const vatRetention = retentionAllowed && publicEntity && retentionRate > 0 && goodsTtc >= 1000 && tvaAmount > 0.0005
    ? round3(tvaAmount * retentionRate / 100)
    : 0;
  const netToCollect = round3(goodsTtc + timbreAmount - vatRetention);

  const now = new Date().toISOString();
  const invoiceId = crypto.randomUUID();
  const year = Number(businessDateKey(new Date(date)).slice(0, 4)) || new Date().getFullYear();
  const invoiceNumber = nextInvoiceNumber(db, year);
  const customerSnapshot = customer
    ? {
        id: customer.id,
        name: customer.name || 'Client',
        tax_id: customer.matricule_fiscal || null,
        address: customer.address || null,
        city: customer.city || null,
        postal_code: customer.postal_code || null,
        country: customer.country || 'TN',
        public_entity: Number(customer.public_entity) === 1 ? 1 : 0
      }
    : {
        id: null,
        name: 'Client Passager',
        tax_id: null,
        address: null,
        city: null,
        postal_code: null,
        country: 'TN',
        public_entity: 0
      };

  let result: any = null;
  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO fiscal_invoices (
        id, invoice_number, date, customer_id, customer_name, customer_tax_id,
        customer_address, customer_city, customer_postal_code, customer_country,
        customer_public_entity, source_sale_id, is_global, period_from, period_to,
        subtotal_ht, fodec_amount, tva_amount, timbre_amount, vat_retention_paid,
        total_ttc, net_to_collect, status, shop_name, shop_address, shop_city,
        shop_postal_code, shop_country, shop_rib, shop_phone, shop_tax_id,
        invoice_legal_mentions, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, 'ISSUED',
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      invoiceId,
      invoiceNumber,
      date,
      customerSnapshot.id,
      customerSnapshot.name,
      customerSnapshot.tax_id,
      customerSnapshot.address,
      customerSnapshot.city,
      customerSnapshot.postal_code,
      customerSnapshot.country,
      customerSnapshot.public_entity,
      sale.id,
      subtotalHt,
      fodecAmount,
      tvaAmount,
      timbreAmount,
      vatRetention,
      goodsTtc,
      netToCollect,
      shop.shop_name,
      shop.shop_address,
      shop.shop_city,
      shop.shop_postal_code,
      shop.shop_country,
      shop.shop_rib,
      shop.shop_phone,
      shop.shop_tax_id,
      shop.invoice_legal_mentions,
      input.actor?.cashier_name || null,
      now
    );

    const insertItem = db.prepare(`
      INSERT INTO fiscal_invoice_items (
        id, invoice_id, sale_id, sale_item_id, sku_id, description,
        quantity, qty_base, unit_price, discount_allocated, line_ht,
        fodec_amount, tva_amount, line_ttc, tax_rate, tax_breakdown_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertSource = db.prepare(`
      INSERT INTO fiscal_invoice_sources (invoice_id, sale_id, sale_item_id, quantity, qty_base)
      VALUES (?, ?, ?, ?, ?)
    `);
    const updateInvoiced = db.prepare(`
      UPDATE sale_items SET invoiced_qty = ROUND(invoiced_qty + ?, 3) WHERE id = ?
    `);

    for (const { line, slice } of prepared) {
      const description = line.product_name_snapshot
        ? `${line.product_name_snapshot}${line.size_label_snapshot ? ` (${line.size_label_snapshot})` : ''}`
        : (line.quick_add_name || 'Article');
      insertItem.run(
        crypto.randomUUID(),
        invoiceId,
        sale.id,
        line.id,
        line.sku_id || null,
        description,
        slice.quantity,
        slice.qty_base,
        slice.unit_price,
        slice.discount_allocated,
        slice.line_ht,
        slice.fodec_amount,
        slice.tva_amount,
        slice.line_ttc,
        slice.tax_rate,
        slice.tax_breakdown_json
      );
      insertSource.run(invoiceId, sale.id, line.id, slice.quantity, slice.qty_base);
      updateInvoiced.run(slice.quantity, line.id);
    }

    const full = prepared.every(({ line, slice }) =>
      Number(line.invoiced_qty) + slice.quantity >= Number(line.invoice_qty) - 0.0005
    );
    writeAudit(
      db,
      {
        cashier_id: input.actor?.cashier_id ?? null,
        cashier_name: input.actor?.cashier_name || 'Administrateur',
        role: input.actor?.role || 'ADMIN'
      } as any,
      {
        action: full ? 'FISCAL_INVOICE_ISSUED' : 'FISCAL_INVOICE_PARTIAL',
        entity_type: 'FISCAL_INVOICE',
        entity_id: invoiceId,
        metadata: {
          invoice_number: invoiceNumber,
          sale_id: sale.id,
          receipt_number: sale.receipt_number,
          subtotal_ht: subtotalHt,
          tva_amount: tvaAmount,
          timbre_amount: timbreAmount,
          vat_retention_paid: vatRetention,
          total_ttc: goodsTtc,
          net_to_collect: netToCollect,
          partial: !full
        }
      }
    );

    result = getFiscalInvoice(db, invoiceId);
    if (input.requestId) {
      completeRequest(db, input.requestId, {
        statusCode: 201,
        resourceId: invoiceId,
        body: result
      });
    }
  });
  tx();
  return result;
}

export function listFiscalInvoices(db: DatabaseType, filters: FiscalInvoiceFilters = {}): any[] {
  const where: string[] = [];
  const params: any[] = [];
  if (filters.from) {
    where.push('fi.date >= ?');
    params.push(String(filters.from));
  }
  if (filters.to) {
    where.push('fi.date < ?');
    params.push(String(filters.to));
  }
  if (filters.customer_id) {
    where.push('fi.customer_id = ?');
    params.push(String(filters.customer_id));
  }
  if (filters.status) {
    where.push('fi.status = ?');
    params.push(String(filters.status).toUpperCase());
  }
  if (filters.sale_id) {
    where.push('fi.source_sale_id = ?');
    params.push(String(filters.sale_id));
  }
  const rows = db.prepare(`
    SELECT fi.*,
      s.receipt_number AS source_receipt_number,
      s.document_type AS source_document_type
    FROM fiscal_invoices fi
    LEFT JOIN sales s ON s.id = fi.source_sale_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY fi.date DESC, fi.created_at DESC
  `).all(...params) as any[];
  return rows.map(row => ({ ...row, items: undefined, tax_breakdown: parseJson((row as any).tax_breakdown_json) }));
}

export function getFiscalInvoice(db: DatabaseType, id: string): any {
  const invoice: any = db.prepare(`
    SELECT fi.*, s.receipt_number AS source_receipt_number,
      s.document_type AS source_document_type, s.date AS source_sale_date,
      s.status AS source_sale_status,
      s.credit_amount AS source_credit_amount,
      s.cash_paid AS source_cash_paid, s.card_paid AS source_card_paid,
      s.check_paid AS source_check_paid, s.traite_paid AS source_traite_paid,
      s.transfer_paid AS source_transfer_paid, s.wallet_paid AS source_wallet_paid
    FROM fiscal_invoices fi
    LEFT JOIN sales s ON s.id = fi.source_sale_id
    WHERE fi.id = ? OR fi.invoice_number = ?
  `).get(id, id);
  if (!invoice) throw new FiscalInvoiceError(404, 'Facture différée introuvable.', 'FISCAL_INVOICE_NOT_FOUND');
  const items = db.prepare(`
    SELECT * FROM fiscal_invoice_items WHERE invoice_id = ? ORDER BY rowid ASC
  `).all(invoice.id) as any[];
  const sources = db.prepare(`
    SELECT * FROM fiscal_invoice_sources WHERE invoice_id = ? ORDER BY rowid ASC
  `).all(invoice.id);
  const creditNotes = db.prepare(`
    SELECT * FROM credit_notes WHERE fiscal_invoice_id = ? ORDER BY date ASC
  `).all(invoice.id) as any[];
  return {
    ...invoice,
    items: items.map(item => ({ ...item, tax_breakdown: parseJson(item.tax_breakdown_json) })),
    sources,
    credit_notes: creditNotes.map(note => ({ ...note, tax_breakdown: parseJson(note.tax_breakdown_json) }))
  };
}

export function cancelFiscalInvoice(
  db: DatabaseType,
  id: string,
  reason: string,
  actor?: { cashier_name?: string | null; cashier_id?: string | null } | null
): any {
  const invoice: any = db.prepare('SELECT * FROM fiscal_invoices WHERE id = ? OR invoice_number = ?').get(id, id);
  if (!invoice) throw new FiscalInvoiceError(404, 'Facture différée introuvable.', 'FISCAL_INVOICE_NOT_FOUND');
  if (invoice.status === 'CANCELLED') {
    throw new FiscalInvoiceError(409, 'Cette facture est déjà annulée.', 'FISCAL_INVOICE_CANCELLED');
  }
  const linkedRefunds: any = db.prepare(`
    SELECT COUNT(*) AS count FROM refunds WHERE fiscal_invoice_id = ?
  `).get(invoice.id);
  if (Number(linkedRefunds?.count || 0) > 0) {
    throw new FiscalInvoiceError(
      409,
      'Cette facture porte un avoir/remboursement : annulez d’abord l’avoir selon la procédure comptable.',
      'FISCAL_INVOICE_HAS_REFUNDS'
    );
  }
  const cleanReason = String(reason || '').trim();
  if (cleanReason.length < 3) {
    throw new FiscalInvoiceError(400, 'Le motif d’annulation est obligatoire (3 caractères minimum).', 'REASON_REQUIRED');
  }
  try {
    ensurePeriodOpen(db, invoice.date);
  } catch (err) {
    if (err instanceof FiscalPeriodError) {
      throw new FiscalInvoiceError(err.status, err.message, err.code);
    }
    throw err;
  }
  const now = new Date().toISOString();
  const tx = db.transaction(() => {
    db.prepare(`
      UPDATE fiscal_invoices
      SET status = 'CANCELLED', cancelled_at = ?, cancelled_by = ?, cancellation_reason = ?
      WHERE id = ? AND status = 'ISSUED'
    `).run(now, actor?.cashier_name || 'Administrateur', cleanReason, invoice.id);

    const sources = db.prepare('SELECT * FROM fiscal_invoice_sources WHERE invoice_id = ?')
      .all(invoice.id) as any[];
    for (const source of sources) {
      db.prepare(`
        UPDATE sale_items
        SET invoiced_qty = MAX(0, ROUND(invoiced_qty - ?, 3))
        WHERE id = ?
      `).run(Number(source.quantity) || 0, source.sale_item_id);
    }

    writeAudit(
      db,
      {
        cashier_id: actor?.cashier_id ?? null,
        cashier_name: actor?.cashier_name || 'Administrateur',
        role: 'ADMIN'
      } as any,
      {
        action: 'FISCAL_INVOICE_CANCELLED',
        entity_type: 'FISCAL_INVOICE',
        entity_id: invoice.id,
        before: { status: invoice.status, invoice_number: invoice.invoice_number },
        after: { status: 'CANCELLED', reason: cleanReason },
        metadata: {
          invoice_number: invoice.invoice_number,
          source_sale_id: invoice.source_sale_id,
          timbre_amount: invoice.timbre_amount,
          note: 'Le timbre d’une facture annulée n’est pas remboursé.'
        }
      }
    );
  });
  tx();
  return getFiscalInvoice(db, invoice.id);
}

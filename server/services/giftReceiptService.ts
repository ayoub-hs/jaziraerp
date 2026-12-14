import crypto from 'crypto';
import { DEFAULT_SHOP_NAME } from '../../shared/branding.js';
import { businessDateISO } from '../utils/businessDate.js';
import { getShopSettingsFromDb } from '../routes/settings.js';

export class GiftReceiptError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'GiftReceiptError';
    this.status = status;
    this.code = code;
  }
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_PATTERN = /^BC-[A-Z0-9]{8}$/;
const DEFAULT_VALIDITY_DAYS = 30;
const MAX_VALIDITY_DAYS = 365;

function addDaysISO(iso: string, days: number): string {
  const date = new Date(`${String(iso).slice(0, 10)}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function validityDays(db: any): number {
  const raw = Number(getShopSettingsFromDb(db).gift_receipt_validity_days);
  if (!Number.isFinite(raw) || raw < 1) return DEFAULT_VALIDITY_DAYS;
  return Math.min(MAX_VALIDITY_DAYS, Math.round(raw));
}

export function normalizeGiftCode(raw: unknown): string {
  return String(raw ?? '').trim().toUpperCase();
}

function generateGiftCode(db: any): string {
  for (let attempt = 0; attempt < 25; attempt += 1) {
    let body = '';
    for (let index = 0; index < 8; index += 1) {
      body += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
    }
    const code = `BC-${body}`;
    if (!db.prepare('SELECT 1 FROM gift_receipts WHERE code = ?').get(code)) return code;
  }
  throw new GiftReceiptError(500, 'Impossible de générer un code de bon cadeau.');
}

function loadSale(db: any, saleId: string) {
  const sale: any = db.prepare(`
    SELECT s.id, s.receipt_number, s.date, s.status, s.document_type,
           s.customer_name_snapshot,
           s.shop_name_snapshot, s.shop_address_snapshot, s.shop_city_snapshot,
           s.shop_postal_code_snapshot, s.shop_phone_snapshot, s.shop_tax_id_snapshot
    FROM sales s
    WHERE s.id = ? OR s.receipt_number = ?
  `).get(saleId, saleId);
  if (!sale) throw new GiftReceiptError(404, 'Vente introuvable.', 'SALE_NOT_FOUND');
  return sale;
}

function loadItems(db: any, saleId: string) {
  const rows = db.prepare(`
    SELECT
      COALESCE(si.product_name_snapshot, sk.name, si.quick_add_name, 'Article') AS name,
      COALESCE(si.variant_label_snapshot, sk.variant_label) AS variant_label,
      si.pack_label_snapshot,
      si.quantity,
      COALESCE(si.quantity_refunded, 0) AS quantity_refunded,
      COALESCE(sk.base_uom, 'u') AS base_uom
    FROM sale_items si
    LEFT JOIN skus sk ON sk.id = si.sku_id
    WHERE si.sale_id = ?
    ORDER BY si.rowid ASC
  `).all(saleId) as any[];
  return rows.map(row => {
    const quantity = Number(row.quantity) || 0;
    const refunded = Number(row.quantity_refunded) || 0;
    return {
      name: row.name,
      variant_label: row.variant_label ?? null,
      pack_label: row.pack_label_snapshot ?? null,
      quantity,
      quantity_refunded: refunded,
      remaining_quantity: Math.max(0, Math.round((quantity - refunded) * 1000) / 1000),
      base_uom: row.base_uom
    };
  });
}

export function buildGiftReceiptPayload(db: any, saleId: string, record: any) {
  const sale = loadSale(db, saleId);
  const items = loadItems(db, sale.id).filter(item => item.remaining_quantity > 0);
  const shop = getShopSettingsFromDb(db);
  const today = businessDateISO();
  const expired = today > String(record.valid_until).slice(0, 10);
  const status = record.status === 'USED'
    ? 'USED'
    : record.status === 'VOID'
      ? 'VOID'
      : expired
        ? 'EXPIRED'
        : sale.status === 'FULLY_REFUNDED'
          ? 'REFUNDED'
          : 'ISSUED';
  // T12: the default terms are built from the same validity setting that
  // anchors valid_until, so the printed promise always matches the window.
  const validity = validityDays(db);
  const terms = String(shop.gift_receipt_terms || '').trim()
    || `Échange possible sous ${validity} jour${validity > 1 ? 's' : ''} sur présentation de ce bon, hors articles soldés ou périssables.`;
  return {
    gift_code: record.code,
    issued_at: record.issued_at,
    valid_until: record.valid_until,
    status,
    sale_status: sale.status,
    sale_id: sale.id,
    receipt_number: sale.receipt_number,
    date: sale.date,
    customer_name: sale.customer_name_snapshot || null,
    shop: {
      name: sale.shop_name_snapshot || shop.shop_name || DEFAULT_SHOP_NAME,
      address: sale.shop_address_snapshot || shop.shop_address || '',
      city: sale.shop_city_snapshot || shop.shop_city || '',
      postal_code: sale.shop_postal_code_snapshot || shop.shop_postal_code || '',
      phone: sale.shop_phone_snapshot || shop.shop_phone || ''
    },
    printer_width: shop.printer_width === '80' ? 80 : 58,
    terms,
    not_invoice_note: 'Bon cadeau — ce document n’est pas une facture.',
    items
  };
}

/**
 * Issues (or reuses) the gift receipt for a sale. The validity window is
 * anchored to the sale date, a fully refunded sale is refused, and a used
 * receipt is never reissued.
 */
export function issueGiftReceipt(db: any, saleId: string, actor: string | null) {
  const sale = loadSale(db, saleId);
  if (sale.status === 'FULLY_REFUNDED') {
    throw new GiftReceiptError(409, 'Cette vente est entièrement remboursée : aucun bon cadeau.', 'GIFT_RECEIPT_REFUNDED');
  }
  const remaining = loadItems(db, sale.id).filter(item => item.remaining_quantity > 0);
  if (remaining.length === 0) {
    throw new GiftReceiptError(409, 'Tous les articles de cette vente ont été retournés.', 'GIFT_RECEIPT_REFUNDED');
  }

  const today = businessDateISO();
  const validUntil = addDaysISO(sale.date, validityDays(db));
  if (today > validUntil) {
    throw new GiftReceiptError(
      409,
      `La fenêtre d’échange est close (valable jusqu’au ${validUntil}).`,
      'GIFT_RECEIPT_WINDOW_CLOSED'
    );
  }

  const used: any = db.prepare(
    "SELECT code FROM gift_receipts WHERE sale_id = ? AND status = 'USED' LIMIT 1"
  ).get(sale.id);
  if (used) {
    throw new GiftReceiptError(
      409,
      `Un bon cadeau de cette vente a déjà été utilisé (${used.code}).`,
      'GIFT_RECEIPT_ALREADY_USED'
    );
  }

  const existing: any = db.prepare(`
    SELECT * FROM gift_receipts
    WHERE sale_id = ? AND status = 'ISSUED' AND valid_until >= ?
    ORDER BY issued_at DESC LIMIT 1
  `).get(sale.id, today);
  if (existing) {
    return { created: false, record: existing, payload: buildGiftReceiptPayload(db, sale.id, existing) };
  }

  const now = new Date().toISOString();
  const record = {
    id: crypto.randomUUID(),
    sale_id: sale.id,
    code: generateGiftCode(db),
    issued_at: now,
    issued_by: actor,
    valid_until: validUntil,
    status: 'ISSUED',
    used_sale_id: null,
    used_at: null,
    created_at: now
  };
  db.prepare(`
    INSERT INTO gift_receipts (id, sale_id, code, issued_at, issued_by, valid_until, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 'ISSUED', ?)
  `).run(record.id, record.sale_id, record.code, record.issued_at, record.issued_by, record.valid_until, record.created_at);
  return { created: true, record, payload: buildGiftReceiptPayload(db, sale.id, record) };
}

/**
 * Counter verification: a gift receipt is only usable while ISSUED, before
 * its valid_until, and while the sale is not fully refunded.
 */
export function verifyGiftReceipt(db: any, rawCode: string) {
  const code = normalizeGiftCode(rawCode);
  if (!CODE_PATTERN.test(code)) {
    throw new GiftReceiptError(400, 'Code de bon cadeau invalide (format BC-XXXXXXXX).', 'INVALID_GIFT_CODE');
  }
  const record: any = db.prepare('SELECT * FROM gift_receipts WHERE code = ?').get(code);
  if (!record) {
    throw new GiftReceiptError(404, 'Bon cadeau inconnu.', 'GIFT_RECEIPT_NOT_FOUND');
  }
  const payload = buildGiftReceiptPayload(db, record.sale_id, record);
  const valid = payload.status === 'ISSUED' && payload.sale_status !== 'FULLY_REFUNDED';
  return {
    valid,
    status: payload.status,
    reason: payload.status === 'ISSUED'
      ? null
      : payload.status === 'EXPIRED'
        ? 'La fenêtre d’échange est dépassée.'
        : payload.status === 'USED'
          ? 'Ce bon a déjà été utilisé.'
          : payload.status === 'REFUNDED' || payload.sale_status === 'FULLY_REFUNDED'
            ? 'La vente a été remboursée.'
            : 'Ce bon a été annulé.',
    gift: payload
  };
}

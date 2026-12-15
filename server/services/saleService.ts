import crypto from 'crypto';
import { DEFAULT_SHOP_NAME } from '../../shared/branding.js';
import { isUniqueViolation } from '../db/index.js';
import { round3, addMoney, multiplyMoney } from '../utils/money.js';
import { computeSaleTimbre, type SaleDocumentType, type SaleTimbreMode } from '../../shared/tax.js';
import { assertDocumentNumber } from '../../shared/documentNumber.js';
import { computeSaleTax, TaxCalculationError, type SaleTaxSummary } from './taxService.js';
import { allocateDiscount } from '../../shared/tax.js';
import { ensurePeriodOpen, FiscalPeriodError } from './fiscalPeriodService.js';
import { calculateContainersNeeded } from '../utils/container.js';
import { businessDateKey } from '../utils/businessDate.js';
import { validateSalePayment } from '../utils/payments.js';
import { disabledPaymentMethodError } from './paymentSettingsService.js';
import { amountToFrenchWordsTND } from '../utils/numberToWordsFrench.js';
import { completeRequest } from './idempotencyService.js';
import { getSkuStock, getSkuOriginStock, recordStockMove } from './stockLedgerService.js';
import { getReservedQty } from './reservationService.js';
import { PromotionError, normalizePromotionCode, redeemPromotion, resolvePromotion } from './promotionService.js';
import {
  LoyaltyError,
  earnLoyaltyPoints,
  getLoyaltyBalance,
  quoteLoyaltyRedemption,
  redeemLoyaltyPoints
} from './loyaltyService.js';
import { resolvePrice } from '../../shared/pricing.js';
import { isModuleEnabledInDb } from '../middleware/moduleGuard.js';
import { writeAudit } from './auditLog.js';
import { consumeApprovalGrant, type ApprovalGrant, type ApprovalScope } from './approvalService.js';
import { roleHasCapability, type SessionRole } from '../../shared/roles.js';
import { normalizeCashRoundingMode } from '../../shared/cashRounding.js';
import { allocateStockOrigin, TICKET_STOCK_PRIORITY } from '../../shared/stockOrigin.js';
import type { NegativeStockItem, StockPolicy } from '../../shared/stock.js';
import { resolveAllowDecimalQty, isIntegerQuantity } from '../../shared/decimalQty.js';
import { DELIVERY_FEE_LINE_NAME } from '../constants.js';

/**
 * Sanity ceilings. These are not stock rules (negative stock is intentional for
 * bulk liquids) but typo/abuse guards: a quantity or line total above these is
 * almost always a keying error.
 */
const MAX_LINE_QUANTITY = 1_000_000;
const MAX_LINE_TOTAL = 1_000_000; // DT

export class SaleError extends Error {
  public status: number;
  public body: any;

  constructor(status: number, body: any) {
    const message = typeof body === 'string' ? body : (body?.error || 'Sale Error');
    super(message);
    this.name = 'SaleError';
    this.status = status;
    this.body = typeof body === 'string' ? { error: body } : body;
  }
}

interface ShopDocumentSnapshot {
  shop_name: string;
  shop_subtitle: string;
  shop_address: string;
  shop_city: string;
  shop_postal_code: string;
  shop_country: string;
  shop_rib: string;
  shop_phone: string;
  shop_tax_id: string;
  receipt_legal_mentions: string;
  invoice_legal_mentions: string;
  delivery_note_legal_mentions: string;
}

/**
 * Copies the shop identity and legal mentions onto the sale at issuance so a
 * later settings change cannot rewrite a reprinted ticket, invoice or BL.
 */
export function getShopDocumentSnapshot(db: any, nameOverride?: string | null): ShopDocumentSnapshot {
  const keys = [
    'shop_name',
    'shop_subtitle',
    'shop_address',
    'shop_city',
    'shop_postal_code',
    'shop_country',
    'shop_rib',
    'shop_phone',
    'tax_id',
    'receipt_legal_mentions',
    'invoice_legal_mentions',
    'delivery_note_legal_mentions'
  ];
  const values = new Map<string, string>();
  for (const key of keys) {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
      | { value?: string }
      | undefined;
    values.set(key, row?.value ? String(row.value) : '');
  }
  return {
    shop_name: String(nameOverride || values.get('shop_name') || DEFAULT_SHOP_NAME),
    shop_subtitle: values.get('shop_subtitle') || '',
    shop_address: values.get('shop_address') || '',
    shop_city: values.get('shop_city') || '',
    shop_postal_code: values.get('shop_postal_code') || '',
    shop_country: values.get('shop_country') || 'TN',
    shop_rib: values.get('shop_rib') || '',
    shop_phone: values.get('shop_phone') || '',
    shop_tax_id: values.get('tax_id') || '',
    receipt_legal_mentions: values.get('receipt_legal_mentions') || '',
    invoice_legal_mentions: values.get('invoice_legal_mentions') || '',
    delivery_note_legal_mentions: values.get('delivery_note_legal_mentions') || ''
  };
}

export function normalizeDeviceId(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  const normalized = String(value).trim().toUpperCase();
  return /^[A-Z0-9]{4,10}$/.test(normalized) ? normalized : null;
}

/**
 * Receipt numbers are scoped per device so an offline device can keep issuing
 * the same sequence and the server can accept it on sync without collisions.
 */
export function generateReceiptNumber(db: any, deviceId?: string | null): string {
  const dateStr = businessDateKey();
  const device = normalizeDeviceId(deviceId);
  const prefix = device ? `REC-${device}-${dateStr}-` : `REC-${dateStr}-`;
  const maxRow: any = db.prepare(`
    SELECT MAX(CAST(SUBSTR(receipt_number, ?) AS INTEGER)) as max_seq
    FROM sales
    WHERE receipt_number LIKE ?
  `).get(prefix.length + 1, `${prefix}%`);
  const seq = ((Number(maxRow?.max_seq) || 0) + 1).toString().padStart(4, '0');
  return assertDocumentNumber(`${prefix}${seq}`, 'numéro de ticket');
}

export function generateTicketNumber(db: any): string {
  const dateStr = businessDateKey();
  const prefix = `TKT-${dateStr}-`;
  const maxRow: any = db.prepare(`
    SELECT MAX(CAST(SUBSTR(ticket_number, ?) AS INTEGER)) as max_seq
    FROM customer_debt_tickets
    WHERE ticket_number LIKE ?
  `).get(prefix.length + 1, `${prefix}%`);
  const seq = ((Number(maxRow?.max_seq) || 0) + 1).toString().padStart(4, '0');
  return assertDocumentNumber(`${prefix}${seq}`, 'numéro de ticket de dette');
}

export interface CreateSaleItemInput {
  sku_id?: string | null;
  uom_id?: string | null;
  lot_id?: string | null;
  serial_id?: string | null;
  is_quick_add?: boolean;
  quick_add_name?: string | null;
  name?: string;
  description?: string;
  pack_multiplier?: number | string | null;
  quantity: number | string;
  unit_price: number | string;
  discount_amount?: number | string;
  loan_container?: boolean;
  container_type_id?: string | null;
  /** Documents snapshot fields ... */
  product_name_snapshot?: string | null;
  size_label_snapshot?: string | null;
  pack_label_snapshot?: string | null;
  barcode_snapshot?: string | null;
  /** Legacy per-line preference; ignored: tickets always consume stock libre first. */
  stock_origin?: 'INVOICE' | 'NO_INVOICE' | 'AUTO' | string | null;
  /**
   * SYNC only: the split the device committed offline, in base units. The
   * server freezes it instead of recomputing against pools another device may
   * have changed in the meantime.
   */
  stock_invoice_qty_base?: number | string | null;
  stock_libre_qty_base?: number | string | null;
}

export interface SaleTaxSnapshotLine {
  net_total: number;
  tax_total: number;
  fodec_amount?: number;
  tva_amount?: number;
  tax_profile_id?: string | null;
  tax_profile_code?: string | null;
  tax_breakdown?: Array<{
    component_id: string;
    code: string;
    label: string;
    kind: string;
    rate: number | null;
    amount: number;
  }>;
}

export interface SaleTaxSnapshot {
  subtotal_ht: number;
  fodec_amount?: number;
  tva_amount: number;
  total_ttc: number;
  tax_breakdown?: unknown[];
  lines: SaleTaxSnapshotLine[];
}

/**
 * A completed offline ticket carries the split the device committed. Accept it
 * only when it is coherent with the line quantity; otherwise fall back to the
 * server allocation rather than rejecting a sale that already happened.
 */
function readFrozenTicketSplit(
  item: CreateSaleItemInput,
  qty: number,
  baseQty: number
): { invoiceQty: number; libreQty: number; invoiceQtyBase: number; libreQtyBase: number } | null {
  if (item.stock_invoice_qty_base === undefined || item.stock_invoice_qty_base === null) return null;
  if (item.stock_libre_qty_base === undefined || item.stock_libre_qty_base === null) return null;
  if (!(baseQty > 0)) return null;
  const invoiceBase = round3(Number(item.stock_invoice_qty_base));
  const libreBase = round3(Number(item.stock_libre_qty_base));
  if (!Number.isFinite(invoiceBase) || !Number.isFinite(libreBase)) return null;
  if (invoiceBase < 0 || libreBase < 0) return null;
  if (Math.abs(invoiceBase + libreBase - baseQty) > 0.001) return null;
  const ratio = invoiceBase / baseQty;
  const invoiceQty = round3(qty * ratio);
  return {
    invoiceQty,
    libreQty: round3(qty - invoiceQty),
    invoiceQtyBase: invoiceBase,
    libreQtyBase: libreBase
  };
}

export interface CreateSaleInput {
  session_id?: string | null;
  customer_id?: string | null;
  date?: string;
  items: CreateSaleItemInput[];
  total_discount?: number | string;
  /** Online-only coupon code; the server prices and redeems it. */
  promotion_code?: string | null;
  /** Refund this replacement sale is linked to (exchange wizard). */
  exchange_refund_id?: string | null;
  /** Stock location the sale consumes and records (default loc-main). */
  location_id?: string | null;
  /** Points redeemed as a commercial discount (online only). */
  loyalty_points_redeemed?: number | string;
  cash_paid?: number | string;
  cash_tendered?: number | string;
  /** Cash-change rounding mode captured by an offline device; SYNC freezes it. */
  cash_rounding_mode?: string | null;
  check_paid?: number | string;
  card_paid?: number | string;
  wallet_paid?: number | string;
  credit_amount?: number | string;
  traite_paid?: number | string;
  transfer_paid?: number | string;
  check_number?: string | null;
  check_bank?: string | null;
  /** Bank-platform cheque verification reference (T16, optional, never blocking). */
  cheque_reference?: string | null;
  card_reference?: string | null;
  traite_number?: string | null;
  traite_bank?: string | null;
  traite_due_date?: string | null;
  transfer_reference?: string | null;
  transfer_bank?: string | null;
  cashier_id?: string | null;
  cashier_name?: string | null;
  /** Document actually issued: a facture carries the 1.000 DT timbre, a ticket does not. */
  document_type?: SaleDocumentType | string | null;
  /** Export sale: timbre exempt (Code timbre art. 118-29). */
  is_export?: number | boolean | string | null;
  export_reference?: string | null;
  /** 25 % VAT retention for public entities: AUTO, FORCE or NONE. */
  vat_retention_override?: 'AUTO' | 'FORCE' | 'NONE' | string | null;
  /** Optional online idempotency claim, already inserted by the HTTP route. */
  request_id?: string | null;
  /** Offline queue identity, persisted on the sale for replay detection. */
  synced_from_client_id?: string | null;
  /** Online checkout intent; the unique key that makes a retry idempotent. */
  client_request_id?: string | null;
  /** Frozen per-line tax data captured by the POS before going offline. */
  tax_snapshot?: SaleTaxSnapshot | null;
  /** Stable browser/device id used for a receipt sequence. */
  device_id?: string | null;
  /** Client-reserved receipt number (offline or online per-device sequence). */
  receipt_number?: string | null;
  /** Document identities frozen at offline checkout. */
  customer_snapshot?: {
    name?: string | null;
    tax_id?: string | null;
    address?: string | null;
    city?: string | null;
    postal_code?: string | null;
    country?: string | null;
    public_entity?: number | null;
    phone?: string | null;
  } | null;
  shop_snapshot?: {
    shop_name?: string | null;
    shop_subtitle?: string | null;
    shop_address?: string | null;
    shop_city?: string | null;
    shop_postal_code?: string | null;
    shop_country?: string | null;
    shop_rib?: string | null;
    shop_phone?: string | null;
    shop_tax_id?: string | null;
    receipt_legal_mentions?: string | null;
    invoice_legal_mentions?: string | null;
    delivery_note_legal_mentions?: string | null;
  } | null;
}

export interface CreateSaleOptions {
  /**
   * SYNC keeps the cashier-charged price and permits stale/missing sessions;
   * ONLINE requires an OPEN session and strict catalog pricing.
   */
  mode?: 'ONLINE' | 'SYNC';
  allowMissingSession?: boolean;
  allowClosedSession?: boolean;
  /** SYNC only: a completed offline sale may post into a locked month. */
  allowLateOffline?: boolean;
  /** SYNC only: accept the tender/credit policy the device enforced offline. */
  allowOfflinePolicy?: boolean;
  /**
   * Order conversion carries a delivery fee from the online order; that fee is
   * not the counter-delivery toggle. Normal POS sales leave this false.
   */
  allowDeliveryFee?: boolean;
  shopName?: string;
  paperNoteSuffix?: string;
  /** Role of the authenticated actor, for approval rules and audit. */
  actorRole?: SessionRole;
  actorName?: string | null;
  actorSessionId?: string | null;
  actorCashierId?: string | null;
  /**
   * Scoped supervisor grant. When the price/discount approval policy applies,
   * the grant is consumed in the same transaction as the sale.
   */
  approval?: {
    token: string;
    entityHash: string;
    scopes: readonly ApprovalScope[];
  };
}

export interface CreateSaleResult {
  id: string;
  sale_id: string;
  receipt_number: string;
  session_id: string | null;
  date: string;
  customer_id: string | null;
  subtotal_ht: number;
  fodec_amount: number;
  tva_rate: number;
  tva_amount: number;
  timbre_amount: number;
  document_type: SaleDocumentType;
  is_export: number;
  export_reference: string | null;
  vat_retention_paid: number;
  vat_retention_base: number;
  vat_retention_rate: number;
  amount_to_collect: number;
  total_ttc: number;
  total_due: number;
  total_discount: number;
  promotion_code?: string | null;
  promotion_discount?: number;
  promotion_snapshot?: Record<string, unknown> | null;
  exchange_refund_id?: string | null;
  location_id: string;
  loyalty_points_redeemed: number;
  loyalty_discount: number;
  loyalty_points_earned: number;
  loyalty_balance: number | null;
  tax_breakdown: Array<{
    component_id: string;
    code: string;
    label: string;
    kind: string;
    rate: number | null;
    amount: number;
    base: number;
  }>;
  cash_paid: number;
  check_paid: number;
  card_paid: number;
  wallet_paid: number;
  credit_amount: number;
  traite_paid: number;
  transfer_paid: number;
  change_given: number;
  cash_rounding_amount: number;
  cash_rounding_mode: string;
  check_number: string | null;
  cheque_reference?: string | null;
  check_bank: string | null;
  card_reference: string | null;
  traite_number: string | null;
  traite_bank: string | null;
  traite_due_date: string | null;
  transfer_reference: string | null;
  transfer_bank: string | null;
  transfer_status: string;
  cashier_id: string | null;
  cashier_name: string | null;
  approved_by: string | null;
  approval_id: string | null;
  open_cash_drawer: boolean;
  should_kick_drawer: boolean;
  debt_ticket: any;
  container_loans: any[];
  /** Catalog lines whose stock went below zero because of this sale. */
  negative_stock_items: NegativeStockItem[];
  items: any[];
  sale: any;
}

/**
 * Builds the authoritative tax summary from the snapshot a POS device captured
 * before going offline. The snapshot is accepted only when every line is
 * internally consistent and matches the line totals/global discount the server
 * is about to persist. This is what prevents a completed sale from being
 * rejected after a tax-rate or tax-profile change.
 */
function buildTaxSummaryFromSnapshot(
  db: any,
  snapshot: SaleTaxSnapshot,
  processedItems: any[],
  globalDiscount: number
): SaleTaxSummary {
  const invalid = (detail: string): never => {
    throw new SaleError(400, {
      error: `Instantané fiscal hors-ligne invalide : ${detail}`,
      code: 'TAX_SNAPSHOT_INVALID'
    });
  };

  if (!snapshot || !Array.isArray(snapshot.lines) || snapshot.lines.length !== processedItems.length) {
    invalid('le nombre de lignes ne correspond pas à la vente.');
  }

  const lineTotals = processedItems.map(item => round3(Number(item.line_total) || 0));
  const discounts = allocateDiscount(lineTotals, globalDiscount);
  const aggregate = new Map<string, any>();
  let subtotalHt = 0;
  let fodecAmount = 0;
  let tvaAmount = 0;
  let totalTtc = 0;

  const lines = processedItems.map((item, index) => {
    const source = snapshot.lines[index] || ({} as SaleTaxSnapshotLine);
    const expectedNet = round3(lineTotals[index] - discounts[index]);
    const net = round3(Number(source.net_total));
    if (!Number.isFinite(net) || Math.abs(net - expectedNet) > 0.001) {
      invalid(`ligne ${index + 1}: total TTC incohérent.`);
    }

    const taxTotal = round3(Number(source.tax_total));
    if (!Number.isFinite(taxTotal) || taxTotal < 0 || taxTotal > net + 0.001) {
      invalid(`ligne ${index + 1}: taxe invalide.`);
    }
    if (!source.tax_profile_id && !source.tax_profile_code) {
      invalid(`ligne ${index + 1}: profil fiscal absent.`);
    }

    const components = Array.isArray(source.tax_breakdown)
      ? source.tax_breakdown.map(component => ({
          ...component,
          amount: round3(Number(component.amount) || 0)
        }))
      : [];
    if (components.length === 0 && taxTotal > 0.0001) {
      invalid(`ligne ${index + 1}: ventilation TVA/FODEC absente.`);
    }
    if (components.some(component => component.kind !== 'VAT' && component.kind !== 'FODEC')) {
      invalid(`ligne ${index + 1}: seules les composantes TVA et FODEC sont autorisées à la caisse.`);
    }
    const componentTotal = round3(components.reduce((sum, component) => sum + component.amount, 0));
    if (Math.abs(componentTotal - taxTotal) > 0.001) {
      invalid(`ligne ${index + 1}: la somme des composantes TVA/FODEC ne correspond pas à la taxe.`);
    }

    const lineFodec = round3(
      components
        .filter(component => component.kind === 'FODEC')
        .reduce((sum, component) => sum + component.amount, 0)
    );
    const lineTva = round3(
      components
        .filter(component => component.kind === 'VAT')
        .reduce((sum, component) => sum + component.amount, 0)
    );
    if (Math.abs(round3(lineFodec + lineTva) - taxTotal) > 0.001) {
      invalid(`ligne ${index + 1}: la TVA et le FODEC ne totalisent pas la taxe.`);
    }

    const profileId = source.tax_profile_id
      ? (db.prepare('SELECT id FROM tax_profiles WHERE id = ?').get(String(source.tax_profile_id)) ? String(source.tax_profile_id) : null)
      : null;
    const lineNet = round3(net - lineFodec - lineTva);
    subtotalHt = round3(subtotalHt + lineNet);
    fodecAmount = round3(fodecAmount + lineFodec);
    tvaAmount = round3(tvaAmount + lineTva);
    totalTtc = round3(totalTtc + net);

    for (const component of components) {
      const key = `${component.kind}|${component.rate ?? 'fixed'}`;
      // Code TVA art. 6-I: FODEC belongs to the VAT base, not to its own base.
      const componentBase = component.kind === 'VAT'
        ? round3(lineNet + lineFodec)
        : round3(lineNet);
      const existing = aggregate.get(key);
      if (existing) {
        existing.amount = round3(existing.amount + component.amount);
        existing.base = round3(existing.base + componentBase);
      } else {
        aggregate.set(key, {
          ...component,
          base: componentBase
        });
      }
    }

    return {
      ...item,
      tax_profile_id: profileId,
      tax_profile_code: source.tax_profile_code ?? null,
      discount_allocated: discounts[index],
      net_total: net,
      tax_total: taxTotal,
      fodec_amount: lineFodec,
      tva_amount: lineTva,
      tax_breakdown_json: JSON.stringify(components)
    };
  });

  if (
    Math.abs(round3(Number(snapshot.subtotal_ht)) - subtotalHt) > 0.001 ||
    (snapshot.fodec_amount !== undefined &&
      Math.abs(round3(Number(snapshot.fodec_amount)) - fodecAmount) > 0.001) ||
    Math.abs(round3(Number(snapshot.tva_amount)) - tvaAmount) > 0.001 ||
    Math.abs(round3(Number(snapshot.total_ttc)) - totalTtc) > 0.001
  ) {
    invalid('les totaux de l’instantané ne correspondent pas aux lignes.');
  }

  const taxBreakdown = [...aggregate.values()];
  const rates = [...new Set(
    taxBreakdown.filter(component => component.kind === 'VAT').map(component => component.rate)
  )];
  const tvaRate =
    rates.length === 1 && rates[0] !== null ? Number(rates[0]) / 100 : 0;
  const taxBreakdownJson = JSON.stringify(taxBreakdown);

  return {
    lines,
    subtotal_ht: subtotalHt,
    fodec_amount: fodecAmount,
    tva_amount: tvaAmount,
    total_ttc: totalTtc,
    tva_rate: tvaRate,
    tax_breakdown: taxBreakdown,
    tax_breakdown_json: taxBreakdownJson
  };
}

/** Adds calendar months to a YYYY-MM-DD date, clamping to the target month end. */
export function addWarrantyMonths(isoDate: string, months: number): string {
  const [year, month, day] = String(isoDate).slice(0, 10).split('-').map(Number);
  if (!year || !month || !day || !Number.isFinite(months) || months <= 0) {
    return String(isoDate).slice(0, 10);
  }
  const targetMonthIndex = month - 1 + Math.round(months);
  const lastDay = new Date(Date.UTC(year, targetMonthIndex + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, lastDay);
  return new Date(Date.UTC(year, targetMonthIndex, clampedDay)).toISOString().slice(0, 10);
}

export function createSale(
  db: any,
  input: CreateSaleInput,
  options: CreateSaleOptions = {}
): CreateSaleResult {
  const syncMode = options.mode === 'SYNC';
  const {
    session_id = null,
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
    cheque_reference = null,
    check_bank = null,
    card_reference = null,
    traite_number = null,
    traite_bank = null,
    traite_due_date = null,
    transfer_reference = null,
    transfer_bank = null,
    cashier_id = null,
    cashier_name = null,
    request_id = null,
    synced_from_client_id = null,
    client_request_id = null,
    device_id = null
  } = input;

  if (!Array.isArray(items) || items.length === 0) {
    throw new SaleError(400, { error: 'Au moins une ligne est requise' });
  }

  const hasDeliveryFeeLine = items.some(item =>
    item.is_quick_add
    && String(item.quick_add_name || item.name || item.description || '').trim() === DELIVERY_FEE_LINE_NAME
  );
  if (hasDeliveryFeeLine && !options.allowDeliveryFee) {
    const deliveryRow: any = db
      .prepare("SELECT value FROM settings WHERE key = 'pos_delivery_enabled'")
      .get();
    if (String(deliveryRow?.value || '0') !== '1') {
      throw new SaleError(422, {
        error: 'La livraison au comptoir est désactivée. Activez-la dans Ventes & tarifs.',
        code: 'DELIVERY_DISABLED'
      });
    }
  }

  const now = new Date().toISOString();
  const shopSnapshot = getShopDocumentSnapshot(db, options.shopName);

  // Register policy differs between the online and offline adapters.
  let session: any = null;
  if (session_id) {
    session = db.prepare('SELECT * FROM register_sessions WHERE id = ?').get(session_id) || null;
    if (!session && !(syncMode && options.allowMissingSession)) {
      throw new SaleError(400, { error: `Session de caisse introuvable: ${session_id}` });
    }
  } else if (!(syncMode && options.allowMissingSession)) {
    throw new SaleError(400, {
      error: 'La caisse est fermée. Une session de caisse ouverte est obligatoire pour finaliser une vente.'
    });
  }

  if (session && session.status !== 'OPEN' && !(syncMode && options.allowClosedSession)) {
    throw new SaleError(400, {
      error: 'La caisse est fermée. Une session de caisse ouverte est obligatoire pour finaliser une vente.'
    });
  }

  // The sale date drives period reports, so it must be a real timestamp inside
  // the current session window. The POS sends "now"; this only rejects forged
  // or corrupt values (backdating to another month, "not-a-date", year 2099).
  const parsedDate = new Date(date);
  if (Number.isNaN(parsedDate.getTime())) {
    throw new SaleError(400, { error: `Date de vente invalide: ${date}` });
  }
  const CLOCK_SKEW_MS = 60 * 60 * 1000;
  const openedAtMs = session ? new Date(session.opened_at).getTime() : NaN;
  if (!syncMode && session && !Number.isNaN(openedAtMs) && parsedDate.getTime() < openedAtMs - CLOCK_SKEW_MS) {
    throw new SaleError(400, {
      error: `La date de vente (${date}) précède l'ouverture de la session de caisse.`
    });
  }
  if (!syncMode && parsedDate.getTime() > Date.now() + CLOCK_SKEW_MS) {
    throw new SaleError(400, { error: `La date de vente (${date}) est dans le futur.` });
  }

  let lateOfflinePeriod: string | null = null;
  try {
    ensurePeriodOpen(db, date);
  } catch (err) {
    if (err instanceof FiscalPeriodError) {
      // A sale that was already completed offline is a fact. If the month was
      // closed while the device was offline, accept it as a marked late replay
      // with an audit entry instead of leaving it in retry limbo forever.
      if (syncMode && options.allowLateOffline) {
        lateOfflinePeriod = err.periodKey;
      } else {
        throw new SaleError(err.status, { error: err.message, code: err.code });
      }
    } else {
      throw err;
    }
  }

  // T2: offline policy anomalies are collected here and written as WARNING
  // exceptions inside the sale transaction (section J). The completed sale is
  // always preserved; only malformed money/tax/wallet failures reject it.
  const syncFlags: Array<{ exception_type: string; severity?: 'WARNING' | 'CRITICAL'; metadata: Record<string, unknown> }> = [];
  if (syncMode) {
    if (!session) {
      syncFlags.push({
        exception_type: 'SYNC_SESSION_MISSING',
        metadata: { reason: session_id ? 'SESSION_UNKNOWN' : 'SESSION_MISSING', session_id: session_id || null }
      });
    } else if (!Number.isNaN(openedAtMs) && parsedDate.getTime() < openedAtMs) {
      syncFlags.push({
        exception_type: 'SYNC_DATE_BEFORE_SESSION',
        metadata: { sale_date: parsedDate.toISOString(), session_opened_at: session.opened_at }
      });
    }
    const lateRow: any = db.prepare("SELECT value FROM settings WHERE key = 'offline_late_flag_hours'").get();
    const lateParsed = Number(lateRow?.value);
    const lateThresholdHours = Number.isInteger(lateParsed) && lateParsed >= 1 && lateParsed <= 8760 ? lateParsed : 48;
    const ageMs = Date.now() - parsedDate.getTime();
    if (ageMs > lateThresholdHours * 3600_000) {
      syncFlags.push({
        exception_type: 'SYNC_LATE_SALE',
        metadata: {
          sale_date: parsedDate.toISOString(),
          synced_at: new Date().toISOString(),
          age_hours: round3(ageMs / 3600_000),
          threshold_hours: lateThresholdHours
        }
      });
    }
    // Five minutes of clock skew is tolerated silently; beyond it the sale is
    // kept and flagged (the date on the customer's ticket is a fact).
    if (parsedDate.getTime() > Date.now() + 5 * 60_000) {
      syncFlags.push({
        exception_type: 'SYNC_FUTURE_DATED',
        metadata: { sale_date: parsedDate.toISOString(), allowed_skew_minutes: 5 }
      });
    }
  }

  // Validate Customer if provided
  let customer: any = null;
  if (customer_id) {
    customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(customer_id);
    if (!customer) {
      throw new SaleError(404, { error: 'Client sélectionné introuvable' });
    }
  }

  // An exchange is two legal documents: the avoir/refund already issued and
  // this replacement sale. The link is validated here and written inside the
  // sale transaction so the pair cannot diverge.
  let exchangeRefund: any = null;
  if (exchange_refund_id) {
    if (syncMode) {
      throw new SaleError(400, {
        error: 'Une vente de remplacement d’échange doit être enregistrée en ligne.',
        code: 'EXCHANGE_ONLINE_ONLY'
      });
    }
    exchangeRefund = db.prepare(
      'SELECT id, sale_id, date, exchange_sale_id FROM refunds WHERE id = ?'
    ).get(String(exchange_refund_id));
    if (!exchangeRefund) {
      throw new SaleError(404, {
        error: 'Remboursement d’échange introuvable.',
        code: 'EXCHANGE_REFUND_NOT_FOUND'
      });
    }
    if (exchangeRefund.exchange_sale_id) {
      throw new SaleError(409, {
        error: 'Ce remboursement est déjà lié à une vente de remplacement.',
        code: 'EXCHANGE_ALREADY_LINKED'
      });
    }
    const refundSale: any = db.prepare('SELECT customer_id FROM sales WHERE id = ?')
      .get(exchangeRefund.sale_id);
    if (String(refundSale?.customer_id || '') !== String(customer_id || '')) {
      throw new SaleError(409, {
        error: 'La vente de remplacement doit être rattachée au même client que le remboursement.',
        code: 'EXCHANGE_CUSTOMER_MISMATCH'
      });
    }
    if (String(date).slice(0, 10) < String(exchangeRefund.date || '').slice(0, 10)) {
      throw new SaleError(409, {
        error: 'La vente de remplacement ne peut pas précéder le remboursement.',
        code: 'EXCHANGE_DATE_BEFORE_REFUND'
      });
    }
  }

  const saleLocationId = String(location_id || 'loc-main');
  const saleLocation: any = db.prepare(
    'SELECT id FROM stock_locations WHERE id = ? AND active = 1'
  ).get(saleLocationId);
  if (!saleLocation) {
    throw new SaleError(400, {
      error: `Emplacement de vente introuvable ou inactif : ${saleLocationId}`,
      code: 'SALE_LOCATION_NOT_FOUND'
    });
  }

  // Cashier attribution must point at a real, active profile; the display name
  // always comes from the database, never from the request.
  let resolvedCashierId: string | null = null;
  let resolvedCashierName: string | null = null;
  const claimedCashierId = cashier_id ? String(cashier_id).trim() : null;
  if (cashier_id) {
    const cashier: any = db
      .prepare('SELECT id, name, active FROM cashiers WHERE id = ?')
      .get(String(cashier_id).trim());
    if (!cashier) {
      if (!syncMode) {
        throw new SaleError(400, { error: `Caissier introuvable: ${cashier_id}` });
      }
      // The claimed identity is a claim, not proof: attribute the sale to the
      // authenticated syncing cashier and flag the unknown claim (T2).
      syncFlags.push({
        exception_type: 'SYNC_CASHIER_CLAIM_INVALID',
        metadata: {
          claimed_cashier_id: claimedCashierId,
          claimed_status: 'UNKNOWN',
          authenticated_cashier_id: options.actorCashierId ?? null
        }
      });
    } else {
      if (cashier.active !== 1) {
        if (!syncMode) {
          throw new SaleError(400, { error: `Caissier désactivé: ${cashier.name}` });
        }
        // Deactivated after the sale was made: keep the historical attribution
        // and flag the claim for review instead of rewriting who sold.
        syncFlags.push({
          exception_type: 'SYNC_CASHIER_CLAIM_INVALID',
          metadata: {
            claimed_cashier_id: claimedCashierId,
            claimed_name: cashier.name,
            claimed_status: 'INACTIVE',
            authenticated_cashier_id: options.actorCashierId ?? null
          }
        });
      }
      resolvedCashierId = cashier.id;
      resolvedCashierName = cashier.name;
    }
  }
  if (!resolvedCashierId && syncMode && options.actorCashierId) {
    const authCashier: any = db
      .prepare('SELECT id, name FROM cashiers WHERE id = ?')
      .get(String(options.actorCashierId).trim());
    if (authCashier) {
      resolvedCashierId = authCashier.id;
      resolvedCashierName = authCashier.name;
    }
  }
  if (syncMode && !resolvedCashierName) {
    resolvedCashierName = options.actorName || 'Système';
  }

  // Document type and fiscal-origin policy are needed before the line loop:
  // a vente facturée can only consume stock facturé, and a vente comptoir may
  // split each line between the stock libre and stock facturé pools.
  const documentType: SaleDocumentType = String(input.document_type || 'TICKET').toUpperCase() === 'FACTURE'
    ? 'FACTURE'
    : 'TICKET';
  const originModeRow: any = db
    .prepare("SELECT value FROM settings WHERE key = 'fiscal_origin_mode'")
    .get();
  const splitEnabled = String(originModeRow?.value || 'LEGACY').toUpperCase() === 'ENABLED';
  const resellerEnabled = isModuleEnabledInDb('reseller', db);
  const containersEnabled = isModuleEnabledInDb('containers', db);
  const instrumentsEnabled = isModuleEnabledInDb('commercial_paper', db);
  if (documentType === 'FACTURE' && syncMode) {
    throw new SaleError(409, {
      error: 'Une vente facturée ne peut pas être rejouée depuis la file hors-ligne : elle doit être encaissée en ligne.',
      code: 'FACTURE_ONLINE_ONLY'
    });
  }

  // 1. Validate and calculate line items
  let computedSubtotal = 0;
  const processedItems: any[] = [];

  for (const item of items) {
    const qty = Number(item.quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new SaleError(400, { error: 'La quantité doit être supérieure à 0' });
    }
    if (qty > MAX_LINE_QUANTITY) {
      throw new SaleError(400, { error: `Quantité trop élevée (${qty}) : maximum ${MAX_LINE_QUANTITY} par ligne.` });
    }

    const unitPriceRaw = Number(item.unit_price);
    if (!Number.isFinite(unitPriceRaw) || unitPriceRaw < 0) {
      throw new SaleError(400, { error: 'unit_price doit être un nombre fini positif ou nul' });
    }
    let unitPrice = round3(unitPriceRaw);

    const discountRaw = Number(item.discount_amount) || 0;
    if (!Number.isFinite(discountRaw) || discountRaw < 0) {
      throw new SaleError(400, { error: 'discount_amount doit être un nombre fini positif ou nul' });
    }
    const discountAmount = round3(discountRaw);
    const lineTotal = round3(multiplyMoney(unitPrice, qty) - discountAmount);

    if (lineTotal < 0) {
      throw new SaleError(400, { error: 'Le total de la ligne ne peut pas être négatif' });
    }
    if (lineTotal > MAX_LINE_TOTAL) {
      throw new SaleError(400, {
        error: `Montant de ligne trop élevé (${lineTotal.toFixed(3)} DT) : maximum ${MAX_LINE_TOTAL.toFixed(3)} DT.`
      });
    }

    let baseStockDeducted = qty;
    let packMultiplier = 1;
    let catalogUnitPrice: number | null = null;
    let stockPolicy: StockPolicy = 'ALLOW_NEGATIVE';
    let productName: string | null = null;
    let productBaseName: string | null = null;
    let productSizeLabel: string | null = null;
    let packLabel: string | null = null;
    let barcodeSnapshot: string | null = null;
    let sku: any = null;
    let uom: any = null;

    const resolvedQuickAddName = item.quick_add_name || item.description || item.name;
    if (item.is_quick_add) {
      if (!resolvedQuickAddName || String(resolvedQuickAddName).trim().length === 0) {
        throw new SaleError(400, { error: 'Les articles ajoutés rapidement doivent avoir un nom' });
      }
      baseStockDeducted = 0; // Quick add does not deduct inventory
    } else {
      if (!item.sku_id) {
        throw new SaleError(400, { error: 'sku_id est requis pour les articles du catalogue' });
      }
      sku = db.prepare(`
        SELECT s.*, pm.name as product_name, pm.item_type, pm.stock_role, pm.bundle_mode
        FROM skus s JOIN products pm ON pm.id = s.product_id
        WHERE s.id = ?
      `).get(item.sku_id);
      if (!sku) {
        throw new SaleError(404, { error: `SKU introuvable : ${item.sku_id}` });
      }
      if (sku.is_sellable !== 1) {
        throw new SaleError(400, { error: `Article non vendable: ${sku.code}`, code: 'SKU_NOT_SELLABLE' });
      }

      // An expired lot must never leave the shelf through a sale. Refunds and
      // stocktake reversals still restore to the original lot.
      if (sku.track_lots === 1 && item.lot_id) {
        const lot: any = db.prepare(
          'SELECT lot_code, expiry_date FROM lots WHERE id = ? AND sku_id = ?'
        ).get(item.lot_id, sku.id);
        const saleDay = String(date).slice(0, 10);
        const expiryDay = lot?.expiry_date ? String(lot.expiry_date).slice(0, 10) : null;
        if (expiryDay && expiryDay < saleDay) {
          throw new SaleError(409, {
            error: `Le lot ${lot.lot_code} est périmé depuis le ${expiryDay} : vente refusée.`,
            code: 'LOT_EXPIRED',
            lot_id: item.lot_id,
            expiry_date: expiryDay
          });
        }
      }

      const baseUomRow: any = db.prepare(`
        SELECT * FROM sku_uoms WHERE sku_id = ? ORDER BY factor_to_base ASC LIMIT 1
      `).get(sku.id);
      uom = baseUomRow || null;
      if (item.uom_id) {
        uom = db.prepare('SELECT * FROM sku_uoms WHERE id = ? AND sku_id = ?').get(item.uom_id, sku.id);
        if (!uom) {
          throw new SaleError(400, { error: `UoM introuvable pour ce SKU: ${item.uom_id}` });
        }
      }
      if (uom && uom.use_for_sale !== 1) {
        throw new SaleError(400, { error: `UoM non vendable: ${uom.uom}` });
      }

      packMultiplier = uom ? Number(uom.factor_to_base) || 1 : 1;
      packLabel = packMultiplier !== 1 ? String(uom.uom) : null;
      if (item.pack_multiplier !== undefined && item.pack_multiplier !== null && item.pack_multiplier !== '') {
        const pm = Number(item.pack_multiplier);
        if (!Number.isFinite(pm) || pm < 1) {
          throw new SaleError(400, { error: 'pack_multiplier doit être un nombre fini supérieur ou égal à 1' });
        }
        packMultiplier = pm;
        packLabel = pm !== 1 ? String(pm) : null;
      }
      productBaseName = String(sku.product_name);
      productSizeLabel = sku.variant_label ? String(sku.variant_label) : null;
      productName = productSizeLabel ? `${productBaseName} (${productSizeLabel})` : productBaseName;
      const barcodeRow: any = db.prepare(`
        SELECT barcode FROM barcodes WHERE sku_id = ?
        ORDER BY is_primary DESC, created_at ASC LIMIT 1
      `).get(sku.id);
      barcodeSnapshot = barcodeRow?.barcode ? String(barcodeRow.barcode) : null;
      stockPolicy = sku.stock_policy === 'BLOCK' ? 'BLOCK' : 'ALLOW_NEGATIVE';

      if (sku.item_type === 'SERVICE') {
        baseStockDeducted = 0;
      } else if (sku.item_type === 'BUNDLE' && sku.bundle_mode === 'VIRTUAL') {
        // A virtual bundle has no stock of its own but the sale deducts its
        // components. Keep the kit quantity on the line; the stock loop below
        // turns it into one component move per component.
        baseStockDeducted = round3(qty * packMultiplier);
      } else if (sku.track_stock !== 1) {
        baseStockDeducted = 0;
      } else {
        baseStockDeducted = round3(qty * packMultiplier);
      }

      const resolvedPrice = resolvePrice({
        sku,
        uom: uom || null,
        customerType: customer?.type || 'RETAIL',
        resellerDiscountPercent: customer?.reseller_discount_percent,
        resellerEnabled
      });
      catalogUnitPrice = resolvedPrice.unitPrice;

      // T7: fractional ENTERED quantities only where the unit/SKU/UoM policy
      // allows them (a pack multiplier may still yield a fractional base
      // quantity from an integer entered quantity). Online sales reject;
      // completed offline sales are preserved and flagged.
      const allowDecimalQty = resolveAllowDecimalQty({
        skuAllowDecimalQty: sku.allow_decimal_qty,
        uomAllowDecimalQty: uom?.allow_decimal_qty,
        uomName: uom?.uom,
        baseUom: sku.base_uom
      });
      if (!allowDecimalQty && !isIntegerQuantity(qty)) {
        if (syncMode) {
          syncFlags.push({
            exception_type: 'SYNC_DECIMAL_QTY',
            metadata: {
              sku_id: sku.id,
              sku_code: sku.code,
              quantity: qty,
              uom_id: uom?.id || null,
              unit: uom?.uom || sku.base_uom
            }
          });
        } else {
          throw new SaleError(400, {
            error: `Quantité fractionnaire non autorisée pour ${sku.code} (${uom?.uom || sku.base_uom}).`,
            code: 'DECIMAL_QTY_NOT_ALLOWED'
          });
        }
      }
    }

    const loanContainer = Boolean(item.loan_container);
    if (loanContainer && !customer_id) {
      throw new SaleError(400, { error: 'Le prêt d’un contenant requiert la sélection d’un client.' });
    }
    if (loanContainer && !containersEnabled) {
      throw new SaleError(422, {
        error: 'Les consignes sont désactivées. Activez « Consignes & Emballages » dans Activité & fonctionnalités.',
        code: 'CONTAINERS_DISABLED'
      });
    }

    // Fiscal stock split for this line. The sale line always stores both pools
    // and the quantity already invoiced, so a later deferred invoice can only
    // consume the stock-facturé part and never deduct stock a second time.
    let invoiceQty = 0;
    let libreQty = 0;
    let invoicedQty = 0;
    let invoiceQtyBase = 0;
    let libreQtyBase = 0;
    if (item.is_quick_add) {
      invoiceQty = qty;
      invoicedQty = documentType === 'FACTURE' ? qty : 0;
    } else if (documentType === 'FACTURE') {
      const hasBom = db.prepare('SELECT 1 FROM boms WHERE output_sku_id = ? AND active = 1 LIMIT 1').get(sku.id);
      if (sku.item_type === 'BUNDLE' || hasBom) {
        throw new SaleError(409, {
          error: 'Une vente facturée de pack/production n’est pas prise en charge : le stock facturé et le stock libre ne peuvent pas être mélangés silencieusement.',
          code: 'BUNDLE_ORIGIN_UNSUPPORTED'
        });
      }
      if (sku.track_stock === 1) {
        const availableInvoice = getSkuOriginStock(db, sku.id, 'INVOICE', saleLocationId);
        if (availableInvoice + 0.0005 < baseStockDeducted) {
          throw new SaleError(409, {
            error: `Stock facturé insuffisant pour ${productName || sku.code} : ${availableInvoice.toFixed(3)} disponible(s), ${baseStockDeducted.toFixed(3)} demandé(s). Une vente facturée ne peut pas utiliser le stock libre.`,
            code: 'STOCK_FACTURE_INSUFFICIENT',
            sku_id: sku.id,
            available: availableInvoice,
            requested: baseStockDeducted
          });
        }
      }
      invoiceQty = qty;
      invoiceQtyBase = baseStockDeducted;
      invoicedQty = qty;
    } else if (!splitEnabled || !sku || sku.track_stock !== 1 || sku.item_type === 'SERVICE') {
      // Legacy rollout mode keeps the historical behaviour: the ticket consumes
      // the document-backed pool. A service/quick-add line has no stock pool.
      invoiceQty = qty;
      invoiceQtyBase = baseStockDeducted;
    } else if (sku.item_type === 'BUNDLE') {
      throw new SaleError(409, {
        error: 'Une vente comptoir de pack/production en mode stock facturé/libre n’est pas prise en charge : le pack doit être vendu sans mélange d’origines.',
        code: 'BUNDLE_ORIGIN_UNSUPPORTED'
      });
    } else if (db.prepare('SELECT 1 FROM boms WHERE output_sku_id = ? AND active = 1 LIMIT 1').get(sku.id)) {
      throw new SaleError(409, {
        error: 'Une vente comptoir de production en mode stock facturé/libre n’est pas prise en charge : l’origine de la production doit être définie avant activation.',
        code: 'BUNDLE_ORIGIN_UNSUPPORTED'
      });
    } else {
      const frozen = syncMode ? readFrozenTicketSplit(item, qty, baseStockDeducted) : null;
      if (frozen) {
        invoiceQty = frozen.invoiceQty;
        libreQty = frozen.libreQty;
        invoiceQtyBase = frozen.invoiceQtyBase;
        libreQtyBase = frozen.libreQtyBase;
      } else {
        const availablePreferred = Math.max(0, getSkuOriginStock(db, sku.id, TICKET_STOCK_PRIORITY, saleLocationId));
        const allocation = allocateStockOrigin({
          qty,
          qtyBase: baseStockDeducted,
          packMultiplier,
          preferred: TICKET_STOCK_PRIORITY,
          availablePreferred,
          mode: 'ENABLED'
        });
        invoiceQty = allocation.invoice_qty;
        libreQty = allocation.libre_qty;
        invoiceQtyBase = allocation.invoice_qty_base;
        libreQtyBase = allocation.libre_qty_base;
      }
    }

    const isOverridden = (catalogUnitPrice !== null && catalogUnitPrice !== undefined)
      ? round3(unitPrice) !== round3(catalogUnitPrice)
      : false;

    computedSubtotal = addMoney(computedSubtotal, lineTotal);
    processedItems.push({
      id: crypto.randomUUID(),
      sku_id: item.sku_id || null,
      lot_id: item.lot_id || null,
      serial_id: item.serial_id || null,
      uom_id: uom?.id || null,
      sku_code_snapshot: sku?.code || null,
      variant_label_snapshot: sku?.variant_label || null,
      tax_profile_id: sku?.tax_profile_id || null,
      container_type_id: sku?.container_type_id || item.container_type_id || null,
      is_quick_add: item.is_quick_add ? 1 : 0,
      quick_add_name: item.is_quick_add ? String(resolvedQuickAddName).trim() : null,
      product_name_snapshot: syncMode && item.product_name_snapshot
        ? String(item.product_name_snapshot)
        : (item.is_quick_add ? String(resolvedQuickAddName).trim() : productBaseName),
      size_label_snapshot: syncMode && item.size_label_snapshot !== undefined
        ? item.size_label_snapshot
        : productSizeLabel,
      pack_label_snapshot: syncMode && item.pack_label_snapshot !== undefined
        ? item.pack_label_snapshot
        : packLabel,
      barcode_snapshot: syncMode && item.barcode_snapshot !== undefined
        ? item.barcode_snapshot
        : barcodeSnapshot,
      pack_multiplier: packMultiplier,
      quantity: qty,
      quantity_refunded: 0,
      invoice_qty: invoiceQty,
      libre_qty: libreQty,
      invoiced_qty: invoicedQty,
      invoice_qty_base: invoiceQtyBase,
      libre_qty_base: libreQtyBase,
      base_stock_deducted: baseStockDeducted,
      unit_price: unitPrice,
      catalog_unit_price: catalogUnitPrice,
      overridden: isOverridden,
      discount_amount: discountAmount,
      line_total: lineTotal,
      loan_container: loanContainer,
      // Transient fields used by the stock guard/report; not inserted into sale_items.
      product_name: productName,
      item_type: sku?.item_type || null,
      bundle_mode: sku?.bundle_mode || null,
      stock_policy: stockPolicy
    });
  }

  const manualGlobalDiscount = round3(Number(total_discount) || 0);
  const promotionCode = promotion_code ? normalizePromotionCode(promotion_code) : '';
  if (syncMode && promotionCode) {
    throw new SaleError(400, {
      error: 'Les codes promotionnels sont utilisables uniquement en ligne.',
      code: 'PROMOTION_ONLINE_ONLY'
    });
  }
  const goodsTotal = round3(processedItems.reduce(
    (sum, item) => sum + (Number(item.line_total) || 0),
    0
  ));
  let promotion: ReturnType<typeof resolvePromotion> | null = null;
  if (promotionCode) {
    try {
      promotion = resolvePromotion(db, promotionCode, goodsTotal, date.slice(0, 10));
    } catch (err) {
      if (err instanceof PromotionError) {
        throw new SaleError(err.status, { error: err.message, code: err.code });
      }
      throw err;
    }
  }
  const loyaltyPoints = Math.trunc(Number(loyalty_points_redeemed) || 0);
  let loyaltyQuote: ReturnType<typeof quoteLoyaltyRedemption> | null = null;
  if (loyaltyPoints > 0) {
    if (syncMode) {
      throw new SaleError(400, {
        error: 'Les points de fidélité s’utilisent uniquement en ligne.',
        code: 'LOYALTY_ONLINE_ONLY'
      });
    }
    try {
      loyaltyQuote = quoteLoyaltyRedemption(db, {
        customerId: String(customer_id || ''),
        subtotal: goodsTotal,
        points: loyaltyPoints
      });
    } catch (err) {
      if (err instanceof LoyaltyError) {
        throw new SaleError(err.status, { error: err.message, code: err.code });
      }
      throw err;
    }
  }
  const globalDiscount = round3(
    manualGlobalDiscount + (promotion?.discount || 0) + (loyaltyQuote?.value || 0)
  );
  const priceApprovalRow: any = db
    .prepare("SELECT value FROM settings WHERE key = 'pos_price_approval_enabled'")
    .get();
  const priceApprovalEnabled = priceApprovalRow?.value === '1';
  const reservationPolicyRow: any = db
    .prepare("SELECT value FROM settings WHERE key = 'stock_reservation_policy'")
    .get();
  const reservationPolicy = reservationPolicyRow?.value === 'ALL' ? 'ALL' : 'BLOCK_ONLY';
  const overrideItems = processedItems.filter(item =>
    Boolean(item.overridden) || round3(Number(item.discount_amount) || 0) > 0
  );
  const hasPriceOverride = overrideItems.length > 0 || manualGlobalDiscount > 0;
  let priceApproved = roleHasCapability(options.actorRole, 'price_override');
  let approvalGrant: ApprovalGrant | null = null;
  if (syncMode && priceApprovalEnabled && hasPriceOverride && !priceApproved) {
    syncFlags.push({
      exception_type: 'SYNC_PRICE_OVERRIDE',
      metadata: {
        global_discount: manualGlobalDiscount,
        items: overrideItems.map(item => ({
          sku_id: item.sku_id,
          unit_price: item.unit_price,
          catalog_unit_price: item.catalog_unit_price,
          discount_amount: item.discount_amount
        }))
      }
    });
  }
  if (
    priceApprovalEnabled
    && hasPriceOverride
    && !priceApproved
    && options.mode !== 'SYNC'
    && !options.approval
  ) {
    throw new SaleError(403, {
      error: 'Un remise ou une modification de prix requiert l’approbation d’un responsable ou d’un administrateur.',
      code: 'APPROVAL_REQUIRED'
    });
  }
  let taxSummary: SaleTaxSummary;
  if (syncMode && input.tax_snapshot) {
    taxSummary = buildTaxSummaryFromSnapshot(db, input.tax_snapshot, processedItems, globalDiscount);
    // T3: recompute with the server profile valid on the sale date. The
    // device snapshot stays frozen on the sale either way (the customer's
    // ticket was already issued); a mismatch is a CRITICAL exception with
    // both computations, never a rejection. A snapshot that is not even
    // internally consistent still fails above as TAX_SNAPSHOT_INVALID.
    let serverSummary: SaleTaxSummary | null = null;
    let serverRecomputeError: string | null = null;
    try {
      serverSummary = computeSaleTax(db, processedItems, globalDiscount, date.slice(0, 10));
    } catch (err: any) {
      serverRecomputeError = err?.message || String(err);
    }
    const totalsDiffer = !serverSummary
      || Math.abs(round3(serverSummary.subtotal_ht) - round3(taxSummary.subtotal_ht)) > 0.001
      || Math.abs(round3(serverSummary.fodec_amount) - round3(taxSummary.fodec_amount)) > 0.001
      || Math.abs(round3(serverSummary.tva_amount) - round3(taxSummary.tva_amount)) > 0.001
      || Math.abs(round3(serverSummary.total_ttc) - round3(taxSummary.total_ttc)) > 0.001;
    const linesDiffer = serverSummary && taxSummary.lines.some((line, index) => {
      const serverLine = serverSummary!.lines[index];
      return !serverLine
        || Math.abs(round3(Number(serverLine.net_total)) - round3(line.net_total)) > 0.001
        || Math.abs(round3(Number(serverLine.tax_total)) - round3(line.tax_total)) > 0.001;
    });
    if (totalsDiffer || linesDiffer) {
      syncFlags.push({
        exception_type: 'SYNC_TAX_MISMATCH',
        severity: 'CRITICAL',
        metadata: {
          sale_date: date,
          snapshot: {
            subtotal_ht: taxSummary.subtotal_ht,
            fodec_amount: taxSummary.fodec_amount,
            tva_amount: taxSummary.tva_amount,
            total_ttc: taxSummary.total_ttc
          },
          server: serverSummary ? {
            subtotal_ht: serverSummary.subtotal_ht,
            fodec_amount: serverSummary.fodec_amount,
            tva_amount: serverSummary.tva_amount,
            total_ttc: serverSummary.total_ttc
          } : null,
          ...(serverRecomputeError ? { server_recompute_error: serverRecomputeError } : {})
        }
      });
    }
  } else {
    try {
      taxSummary = computeSaleTax(db, processedItems, globalDiscount, date.slice(0, 10));
    } catch (err) {
      if (err instanceof TaxCalculationError) {
        throw new SaleError(err.status, { error: err.message });
      }
      throw err;
    }
  }
  const totalTTC = taxSummary.total_ttc;
  const timbreRow: any = db
    .prepare("SELECT value FROM settings WHERE key = 'sale_timbre_mode'")
    .get();
  const ticketTimbreRow: any = db
    .prepare("SELECT value FROM settings WHERE key = 'large_surface_ticket_timbre'")
    .get();
  const timbreMode = String(timbreRow?.value || 'STANDARD').toUpperCase() as SaleTimbreMode;
  const isExport = input.is_export === true || input.is_export === 1 || input.is_export === '1';
  const exportReference = isExport ? (String(input.export_reference || '').trim() || null) : null;
  if (isExport && taxSummary.tax_breakdown.some(component => component.kind === 'VAT' && Number(component.rate) > 0)) {
    throw new SaleError(422, {
      error: 'Une vente à l’exportation doit utiliser un profil TVA à 0 %.',
      code: 'EXPORT_REQUIRES_ZERO_VAT'
    });
  }
  const timbreAmount = computeSaleTimbre(totalTTC, timbreMode, {
    documentType,
    largeSurfaceTicket: String(ticketTimbreRow?.value || '0') === '1',
    isExport
  });
  const totalDue = round3(totalTTC + timbreAmount);
  // Code TVA art. 19 bis: public entities withhold 25 % of the VAT on amounts
  // of 1.000 DT or more (including VAT). The retention is a non-cash tender,
  // not a discount: the invoice still carries the full VAT and the customer
  // pays the rest; the withheld part is a receivable from the administration.
  const retentionRateRow: any = db
    .prepare("SELECT value FROM settings WHERE key = 'vat_retention_rate'")
    .get();
  const retentionRate = Math.max(0, Math.min(100, Number(retentionRateRow?.value ?? 25) || 0));
  const retentionOverrideRaw = String(input.vat_retention_override || 'AUTO').toUpperCase();
  const retentionOverride = retentionOverrideRaw === 'FORCE' || retentionOverrideRaw === 'NONE'
    ? retentionOverrideRaw
    : 'AUTO';
  const publicEntity = syncMode && input.customer_snapshot?.public_entity !== undefined
    ? Number(input.customer_snapshot.public_entity) === 1
    : customer
      ? Number(customer.public_entity) === 1
      : Number(input.customer_snapshot?.public_entity) === 1;
  const vatRetention = (
    retentionRate > 0 &&
    retentionOverride !== 'NONE' &&
    (publicEntity || retentionOverride === 'FORCE') &&
    totalTTC >= 1000 &&
    taxSummary.tva_amount > 0.0005
  )
    ? round3(taxSummary.tva_amount * retentionRate / 100)
    : 0;
  const amountToCollect = round3(totalDue - vatRetention);
  for (let index = 0; index < processedItems.length; index++) {
    const line = taxSummary.lines[index];
    processedItems[index] = {
      ...processedItems[index],
      tax_profile_id: line.tax_profile_id,
      tax_profile_code: line.tax_profile_code,
      discount_allocated: line.discount_allocated,
      net_total: line.net_total,
      tax_total: line.tax_total,
      fodec_amount: line.fodec_amount,
      tva_amount: line.tva_amount,
      tax_breakdown_json: line.tax_breakdown_json
    };
  }

  // 2. Validate Payment Breakdown (shared with offline sync flush)
  const roundingSetting: any = db
    .prepare("SELECT value FROM settings WHERE key = 'cash_rounding_mode'")
    .get();
  const configuredRoundingMode = normalizeCashRoundingMode(roundingSetting?.value);
  const frozenRoundingMode = input.cash_rounding_mode
    ? normalizeCashRoundingMode(input.cash_rounding_mode)
    : null;
  const cashRoundingMode = syncMode && frozenRoundingMode ? frozenRoundingMode : configuredRoundingMode;
  const cashRoundingMismatch = Boolean(
    syncMode && frozenRoundingMode && frozenRoundingMode !== configuredRoundingMode
  );
  const payment = validateSalePayment({
    total_ttc: totalDue,
    subtotal: computedSubtotal,
    total_discount: globalDiscount,
    cash_paid: cash_paid as any,
    cash_tendered: cash_tendered as any,
    cash_rounding_mode: cashRoundingMode,
    check_paid: check_paid as any,
    card_paid: card_paid as any,
    wallet_paid: wallet_paid as any,
    credit_amount: credit_amount as any,
    traite_paid: traite_paid as any,
    transfer_paid: transfer_paid as any,
    vat_retention_paid: vatRetention
  });

  if (!payment.ok) {
    throw new SaleError(400, { error: payment.error });
  }

  const cashAmount = payment.cash_paid;
  const cashRoundingAmount = payment.cash_rounding_amount;
  const checkAmount = payment.check_paid;
  const cardAmount = payment.card_paid;
  const walletAmount = payment.wallet_paid;
  const creditAmount = payment.credit_amount;
  const traiteAmount = payment.traite_paid;
  const transferAmount = payment.transfer_paid;

  const disabledTender = disabledPaymentMethodError(db, {
    CASH: cashAmount,
    CARD: cardAmount,
    CHECK: checkAmount,
    TRAITE: traiteAmount,
    TRANSFER: transferAmount,
    WALLET: walletAmount,
    CREDIT: creditAmount
  });
  if (!instrumentsEnabled && (checkAmount + traiteAmount + transferAmount) > 0) {
    throw new SaleError(422, {
      error: 'Les chèques, traites et virements sont désactivés. Activez « Chèques, traites et virements » dans Activité & fonctionnalités.',
      code: 'INSTRUMENTS_DISABLED'
    });
  }

  if (disabledTender) {
    if (syncMode && options.allowOfflinePolicy) {
      writeAudit(
        db,
        {
          session_id: options.actorSessionId ?? session?.id ?? null,
          cashier_id: options.actorCashierId ?? null,
          cashier_name: options.actorName || 'SYNC',
          role: options.actorRole || 'CASHIER'
        },
        {
          action: 'SYNC_DISABLED_TENDER_ACCEPTED',
          entity_type: 'SALE',
          entity_id: input.synced_from_client_id || null,
          metadata: {
            reason: disabledTender,
            cash: cashAmount,
            card: cardAmount,
            cheque: checkAmount,
            traite: traiteAmount,
            transfer: transferAmount,
            wallet: walletAmount,
            credit: creditAmount
          }
        }
      );
    } else {
      throw new SaleError(400, { error: disabledTender, code: 'PAYMENT_METHOD_DISABLED' });
    }
  }

  // 3. STRICT WALLET VALIDATION (Per User Instruction)
  if (walletAmount > 0) {
    if (!customer) {
      throw new SaleError(400, { error: 'Impossible de payer avec le portefeuille sans sélectionner un client' });
    }

    const availableWallet = round3(customer.wallet_balance || 0);
    if (walletAmount > availableWallet) {
      throw new SaleError(400, {
        error: `Solde du portefeuille client insuffisant. Demandé : ${walletAmount.toFixed(3)} DT, disponible : ${availableWallet.toFixed(3)} DT. Ajustez le montant du portefeuille ou payez la différence en espèces/crédit.`
      });
    }
  }

  // 4. Validate Credit portion
  if (creditAmount > 0 && !customer) {
    throw new SaleError(400, { error: 'La vente à crédit (solde impayé) nécessite la sélection d’un client' });
  }

  // 4b. Cheque/traite are customer receivables until the paper is cleared.
  if ((traiteAmount > 0 || checkAmount > 0) && !customer) {
    throw new SaleError(400, {
      error: "Un chèque ou une traite nécessite obligatoirement la sélection d'un compte client."
    });
  }

  // 4c. Credit ceiling: open tickets + this sale must stay within the limit.
  if (creditAmount > 0 && customer && customer.credit_limit !== null && customer.credit_limit !== undefined) {
    const openDebt: any = db.prepare(`
      SELECT COALESCE(SUM(remaining_amount), 0) as debt
      FROM customer_debt_tickets
      WHERE customer_id = ? AND status IN ('UNPAID', 'PARTIALLY_PAID')
    `).get(customer_id);
    const exposure = round3((Number(openDebt?.debt) || 0) + creditAmount);
    const limit = Number(customer.credit_limit);
    if (Number.isFinite(limit) && exposure > limit) {
      if (syncMode && options.allowOfflinePolicy) {
        writeAudit(
          db,
          {
            session_id: options.actorSessionId ?? session?.id ?? null,
            cashier_id: options.actorCashierId ?? null,
            cashier_name: options.actorName || 'SYNC',
            role: options.actorRole || 'CASHIER'
          },
          {
            action: 'SYNC_CREDIT_LIMIT_ACCEPTED',
            entity_type: 'SALE',
            entity_id: input.synced_from_client_id || null,
            metadata: {
              customer_id,
              customer_name: customer.name,
              exposure,
              limit,
              credit_amount: creditAmount
            }
          }
        );
      } else {
        throw new SaleError(400, {
          error: `Plafond de crédit dépassé pour ${customer.name}: encours ${exposure.toFixed(3)} DT, plafond ${limit.toFixed(3)} DT.`
        });
      }
    }
  }

  // 5. Change Due and Cash Drawer Kick (change computed server-side, never trusted)
  const changeGiven = payment.change_given;
  const openCashDrawer = cashAmount > 0; // Drawer kicks ONLY if sale includes cash

  const saleId = crypto.randomUUID();
  const deviceId = normalizeDeviceId(input.device_id);
  const requestedReceipt = input.receipt_number ? String(input.receipt_number).trim().toUpperCase() : '';
  const receiptPattern = new RegExp(`^REC-${deviceId ? `${deviceId}-` : ''}(\\d{8})-(\\d{4,6})$`);
  const receiptMatch = receiptPattern.exec(requestedReceipt);
  const receiptDay = businessDateKey(new Date(date));
  const requestedReceiptValid = Boolean(receiptMatch)
    && receiptMatch![1] === receiptDay
    && !db.prepare('SELECT 1 FROM sales WHERE receipt_number = ?').get(requestedReceipt);
  let receiptNumber = requestedReceiptValid
    ? requestedReceipt
    : generateReceiptNumber(db, deviceId);
  if (syncMode && requestedReceipt) {
    const receiptPrefixMatch = /^REC-([A-Z0-9]{4,10})-\d{8}-\d{4,6}$/.exec(requestedReceipt);
    if (receiptPrefixMatch && receiptPrefixMatch[1] !== deviceId) {
      syncFlags.push({
        exception_type: 'SYNC_RECEIPT_DEVICE_MISMATCH',
        metadata: {
          claimed_receipt_number: requestedReceipt,
          receipt_prefix: receiptPrefixMatch[1],
          device_id: deviceId
        }
      });
    }
  }
  let createdTicket: any = null;
  let loyaltyEarned = 0;
  let loyaltyBalance: number | null = null;
  const createdPaperIds: string[] = [];
  const containerLoansCreated: any[] = [];
  const negativeStockItems: NegativeStockItem[] = [];

  const buildResult = (): CreateSaleResult => ({
    id: saleId,
    sale_id: saleId,
    receipt_number: receiptNumber,
    session_id: session?.id ?? null,
    date,
    customer_id,
    subtotal_ht: taxSummary.subtotal_ht,
    fodec_amount: taxSummary.fodec_amount,
    tva_rate: taxSummary.tva_rate,
    tva_amount: taxSummary.tva_amount,
    timbre_amount: timbreAmount,
    document_type: documentType,
    is_export: isExport ? 1 : 0,
    export_reference: exportReference,
    vat_retention_paid: vatRetention,
    vat_retention_base: taxSummary.tva_amount,
    vat_retention_rate: vatRetention > 0 ? retentionRate : 0,
    amount_to_collect: amountToCollect,
    total_ttc: taxSummary.total_ttc,
    total_due: totalDue,
    total_discount: globalDiscount,
    promotion_code: promotion?.promotion.code ?? null,
    promotion_discount: promotion?.discount ?? 0,
    promotion_snapshot: promotion?.snapshot ?? null,
    exchange_refund_id: exchangeRefund?.id ?? null,
    location_id: saleLocationId,
    loyalty_points_redeemed: loyaltyQuote?.points ?? 0,
    loyalty_discount: loyaltyQuote?.value ?? 0,
    loyalty_points_earned: loyaltyEarned,
    loyalty_balance: loyaltyBalance,
    tax_breakdown: taxSummary.tax_breakdown,
    cash_paid: cashAmount,
    check_paid: checkAmount,
    card_paid: cardAmount,
    wallet_paid: walletAmount,
    credit_amount: creditAmount,
    traite_paid: traiteAmount,
    transfer_paid: transferAmount,
    change_given: changeGiven,
    cash_rounding_amount: cashRoundingAmount,
    cash_rounding_mode: cashRoundingMode,
    check_number: check_number ? String(check_number).trim() : null,
    cheque_reference: cheque_reference ? String(cheque_reference).trim() || null : null,
    check_bank: check_bank ? String(check_bank).trim() : null,
    card_reference: card_reference ? String(card_reference).trim() : null,
    traite_number: traite_number ? String(traite_number).trim() : null,
    traite_bank: traite_bank ? String(traite_bank).trim() : null,
    traite_due_date: traite_due_date ? String(traite_due_date).trim() : null,
    transfer_reference: transfer_reference ? String(transfer_reference).trim() : null,
    transfer_bank: transfer_bank ? String(transfer_bank).trim() : null,
    transfer_status: 'EN_ATTENTE',
    cashier_id: resolvedCashierId,
    cashier_name: resolvedCashierName,
    approved_by: approvalGrant?.approver_name ?? null,
    approval_id: approvalGrant?.id ?? null,
    open_cash_drawer: openCashDrawer,
    should_kick_drawer: openCashDrawer,
    debt_ticket: createdTicket,
    container_loans: containerLoansCreated,
    negative_stock_items: negativeStockItems,
    items: processedItems,
    sale: {
      id: saleId,
      sale_id: saleId,
      receipt_number: receiptNumber,
      session_id: session?.id ?? null,
      date,
      customer_id,
      subtotal_ht: taxSummary.subtotal_ht,
      fodec_amount: taxSummary.fodec_amount,
      tva_rate: taxSummary.tva_rate,
      tva_amount: taxSummary.tva_amount,
      timbre_amount: timbreAmount,
      document_type: documentType,
      is_export: isExport ? 1 : 0,
      export_reference: exportReference,
      vat_retention_paid: vatRetention,
      vat_retention_base: taxSummary.tva_amount,
      vat_retention_rate: vatRetention > 0 ? retentionRate : 0,
      amount_to_collect: amountToCollect,
      total_ttc: taxSummary.total_ttc,
      total_due: totalDue,
      total_discount: globalDiscount,
      promotion_code: promotion?.promotion.code ?? null,
      promotion_discount: promotion?.discount ?? 0,
      promotion_snapshot: promotion?.snapshot ?? null,
      exchange_refund_id: exchangeRefund?.id ?? null,
      location_id: saleLocationId,
      loyalty_points_redeemed: loyaltyQuote?.points ?? 0,
      loyalty_discount: loyaltyQuote?.value ?? 0,
      loyalty_points_earned: loyaltyEarned,
      loyalty_balance: loyaltyBalance,
      tax_breakdown: taxSummary.tax_breakdown,
      cash_paid: cashAmount,
      check_paid: checkAmount,
      card_paid: cardAmount,
      wallet_paid: walletAmount,
      credit_amount: creditAmount,
      traite_paid: traiteAmount,
      transfer_paid: transferAmount,
      change_given: changeGiven,
      cash_rounding_amount: cashRoundingAmount,
      cash_rounding_mode: cashRoundingMode,
      check_number: check_number ? String(check_number).trim() : null,
    cheque_reference: cheque_reference ? String(cheque_reference).trim() || null : null,
      check_bank: check_bank ? String(check_bank).trim() : null,
      card_reference: card_reference ? String(card_reference).trim() : null,
      traite_number: traite_number ? String(traite_number).trim() : null,
      traite_bank: traite_bank ? String(traite_bank).trim() : null,
      traite_due_date: traite_due_date ? String(traite_due_date).trim() : null,
      transfer_reference: transfer_reference ? String(transfer_reference).trim() : null,
      transfer_bank: transfer_bank ? String(transfer_bank).trim() : null,
      transfer_status: 'EN_ATTENTE',
      cashier_id: resolvedCashierId,
      cashier_name: resolvedCashierName,
      open_cash_drawer: openCashDrawer,
      should_kick_drawer: openCashDrawer,
      debt_ticket: createdTicket,
      container_loans: containerLoansCreated,
      items: processedItems
    }
  });

  const saleTx = db.transaction(() => {
    // A retried transaction (receipt-number clash) must not duplicate flags
    // from the rolled-back attempt.
    negativeStockItems.length = 0;
    containerLoansCreated.length = 0;
    approvalGrant = null;

    // The supervisor grant is burned by the same transaction that writes the
    // sale: an aborted sale/insert leaves it unused, and one token can never
    // back two sales.
    if (priceApprovalEnabled && hasPriceOverride && !priceApproved && !syncMode) {
      if (!options.approval) {
        throw new SaleError(403, {
          error: 'Un remise ou une modification de prix requiert l’approbation d’un responsable ou d’un administrateur.',
          code: 'APPROVAL_REQUIRED'
        });
      }
      approvalGrant = consumeApprovalGrant(db, {
        token: options.approval.token,
        scopes: options.approval.scopes,
        entityHash: options.approval.entityHash,
        cashierId: options.actorCashierId ?? resolvedCashierId
      });
      priceApproved = true;
    }

    // A. Deduct stock through the append-only SKU ledger. The policy gate is
    // checked before the move: a BLOCK SKU can never be taken negative by an
    // online sale.
    const serialsToSell: Array<{ id: string; serial_number: string; warrantyUntil: string | null }> = [];
    for (const item of processedItems) {
      if (!(item.base_stock_deducted > 0) || !item.sku_id) continue;

      const skuRow: any = db.prepare('SELECT * FROM skus WHERE id = ?').get(item.sku_id);
      if (!skuRow) continue;

      if (Number(skuRow.track_serials) === 1) {
        if (!item.serial_id) {
          throw new SaleError(400, {
            error: `Un numéro de série est obligatoire pour ${skuRow.name}.`,
            code: 'SERIAL_REQUIRED',
            sku_id: item.sku_id
          });
        }
        if (Number(item.quantity) !== 1) {
          throw new SaleError(400, {
            error: 'Un article sérialisé se vend à l’unité : une ligne = un numéro de série.',
            code: 'SERIAL_QUANTITY_ONE',
            sku_id: item.sku_id
          });
        }
        const serial: any = db.prepare('SELECT * FROM serials WHERE id = ? AND sku_id = ?')
          .get(item.serial_id, item.sku_id);
        if (!serial) {
          throw new SaleError(400, {
            error: 'Numéro de série introuvable pour ce SKU.',
            code: 'SERIAL_NOT_FOUND',
            sku_id: item.sku_id
          });
        }
        if (serial.status !== 'IN_STOCK') {
          throw new SaleError(409, {
            error: `La série ${serial.serial_number} n’est pas disponible (${serial.status}).`,
            code: 'SERIAL_NOT_AVAILABLE',
            sku_id: item.sku_id
          });
        }
        const warrantyMonths = Number(skuRow.warranty_months) || 0;
        serialsToSell.push({
          id: serial.id,
          serial_number: serial.serial_number,
          warrantyUntil: warrantyMonths > 0
            ? addWarrantyMonths(String(date).slice(0, 10), warrantyMonths)
            : null
        });
      } else if (item.serial_id) {
        throw new SaleError(400, {
          error: 'Ce SKU ne suit pas les numéros de série.',
          code: 'SERIALS_NOT_TRACKED',
          sku_id: item.sku_id
        });
      }

      if (item.item_type === 'BUNDLE' && item.bundle_mode === 'VIRTUAL') {
        const components: any[] = db.prepare(`
          SELECT bi.component_sku_id, bi.qty_base,
                 s.track_stock, s.stock_policy,
                 p.name AS product_name, s.variant_label
          FROM bundle_items bi
          JOIN skus s ON s.id = bi.component_sku_id
          JOIN products p ON p.id = s.product_id
          WHERE bi.bundle_sku_id = ?
        `).all(item.sku_id);
        if (components.length === 0) {
          throw new SaleError(400, {
            error: `Ce pack virtuel n’a aucun composant: ${item.product_name || item.sku_id}`,
            code: 'BUNDLE_EMPTY'
          });
        }
        for (const component of components) {
          if (Number(component.track_stock) !== 1) continue;
          const componentQty = round3(Number(item.base_stock_deducted) * Number(component.qty_base));
          if (!(componentQty > 0)) continue;

          // Online sales may swap a short component for its first in-stock
          // substitute. SYNC replays keep the device's original component so
          // the server never contradicts the offline deduction.
          let targetSkuId = component.component_sku_id;
          let targetName = component.product_name || String(component.component_sku_id);
          let targetVariant = component.variant_label;
          let targetPolicy = component.stock_policy;
          if (!syncMode) {
            const originalAvailable = round3(
              getSkuStock(db, component.component_sku_id, saleLocationId)
              - getReservedQty(db, component.component_sku_id, saleLocationId)
            );
            if (originalAvailable + 0.0005 < componentQty) {
              const substitutes: any[] = db.prepare(`
                SELECT s.id, s.name, s.variant_label, s.stock_policy,
                       COALESCE((SELECT SUM(qty) FROM stock_levels WHERE sku_id = s.id AND location_id = ?), 0) AS stock
                FROM bundle_item_substitutes bis
                JOIN skus s ON s.id = bis.substitute_sku_id
                WHERE bis.bundle_sku_id = ? AND bis.component_sku_id = ?
                ORDER BY bis.priority ASC, bis.created_at ASC
              `).all(saleLocationId, item.sku_id, component.component_sku_id);
              const chosen = substitutes.find(sub =>
                (Number(sub.stock) - getReservedQty(db, sub.id, saleLocationId)) + 0.0005 >= componentQty
              );
              if (chosen) {
                targetSkuId = chosen.id;
                targetName = chosen.name;
                targetVariant = chosen.variant_label ?? null;
                targetPolicy = chosen.stock_policy;
              }
            }
          }

          const componentReserved = getReservedQty(db, targetSkuId, saleLocationId);
          const available = round3(getSkuStock(db, targetSkuId, saleLocationId) - componentReserved);
          if (!syncMode && targetPolicy === 'BLOCK' && available < componentQty) {
            const label = targetVariant ? `${targetName} (${targetVariant})` : targetName;
            throw new SaleError(409, {
              error: `Stock insuffisant pour ${label} : ${available.toFixed(3)} disponible(s)` +
                (componentReserved > 0 ? ` (${componentReserved.toFixed(3)} réservé(s))` : '') +
                `, ${componentQty.toFixed(3)} demandé(s). Cet article est configuré en « bloquer si stock insuffisant ».`,
              code: 'STOCK_BLOCKED',
              sku_id: targetSkuId,
              available,
              reserved: componentReserved,
              requested: componentQty
            });
          }
          if (
            !syncMode &&
            targetPolicy !== 'BLOCK' &&
            reservationPolicy === 'ALL' &&
            componentReserved > 0.0005 &&
            available + 0.0005 < componentQty
          ) {
            const label = targetVariant ? `${targetName} (${targetVariant})` : targetName;
            throw new SaleError(409, {
              error: `Stock réservé pour ${label} : ${available.toFixed(3)} disponible(s)` +
                ` (${componentReserved.toFixed(3)} réservé(s)), ${componentQty.toFixed(3)} demandé(s).`,
              code: 'STOCK_RESERVED',
              sku_id: targetSkuId,
              available,
              reserved: componentReserved,
              requested: componentQty
            });
          }
          recordStockMove(db, {
            skuId: targetSkuId,
            qtyBase: -componentQty,
            moveType: 'SALE_BUNDLE_COMPONENT',
            sourceType: 'SALE',
            sourceId: saleId,
            sourceLineId: item.id,
            locationId: saleLocationId,
            stockOrigin: 'INVOICE',
            idempotencyKey: `${saleId}:${item.id}:${targetSkuId}`
          });
          const componentStockAfter = getSkuStock(db, targetSkuId, saleLocationId);
          if (componentStockAfter < 0) {
            negativeStockItems.push({
              product_id: null,
              sku_id: targetSkuId,
              name: targetName,
              quantity: componentQty,
              stock_before: round3(componentStockAfter + componentQty),
              stock_after: componentStockAfter
            });
          }
        }
        continue;
      }

      if (skuRow.track_stock !== 1) continue;
      const reserved = getReservedQty(db, item.sku_id, saleLocationId, item.lot_id || null);
      const available = round3(getSkuStock(db, item.sku_id, saleLocationId) - reserved);
      if (!syncMode && item.stock_policy === 'BLOCK' && available < item.base_stock_deducted) {
        const current: any = db.prepare(`
          SELECT s.code, s.variant_label, p.name
          FROM skus s JOIN products p ON p.id = s.product_id WHERE s.id = ?
        `).get(item.sku_id);
        const label = current?.variant_label ? `${current.name} (${current.variant_label})` : (current?.name || item.sku_id);
        throw new SaleError(409, {
          error: `Stock insuffisant pour ${label} : ${available.toFixed(3)} disponible(s)` +
            (reserved > 0 ? ` (${reserved.toFixed(3)} réservé(s))` : '') +
            `, ${Number(item.base_stock_deducted).toFixed(3)} demandé(s). Cet article est configuré en « bloquer si stock insuffisant ».`,
          code: 'STOCK_BLOCKED',
          sku_id: item.sku_id,
          available,
          reserved,
          requested: round3(Number(item.base_stock_deducted))
        });
      }

      if (
        !syncMode &&
        item.stock_policy !== 'BLOCK' &&
        reservationPolicy === 'ALL' &&
        reserved > 0.0005 &&
        available + 0.0005 < Number(item.base_stock_deducted)
      ) {
        throw new SaleError(409, {
          error: `Stock réservé pour ${item.product_name || item.sku_id} : ${available.toFixed(3)} disponible(s)` +
            ` (${reserved.toFixed(3)} réservé(s)), ${Number(item.base_stock_deducted).toFixed(3)} demandé(s).`,
          code: 'STOCK_RESERVED',
          sku_id: item.sku_id,
          available,
          reserved,
          requested: round3(Number(item.base_stock_deducted))
        });
      }

      const lineMoves: Array<{ origin: 'INVOICE' | 'NO_INVOICE'; qtyBase: number }> = [];
      if (documentType === 'FACTURE' || !splitEnabled) {
        if (item.base_stock_deducted > 0) lineMoves.push({ origin: 'INVOICE', qtyBase: item.base_stock_deducted });
      } else {
        if (Number(item.invoice_qty_base) > 0) {
          lineMoves.push({ origin: 'INVOICE', qtyBase: Number(item.invoice_qty_base) });
        }
        if (Number(item.libre_qty_base) > 0) {
          lineMoves.push({ origin: 'NO_INVOICE', qtyBase: Number(item.libre_qty_base) });
        }
      }
      for (const move of lineMoves) {
        recordStockMove(db, {
          skuId: item.sku_id,
          qtyBase: -move.qtyBase,
          moveType: 'SALE',
          sourceType: 'SALE',
          sourceId: saleId,
          sourceLineId: item.id,
          locationId: saleLocationId,
          lotId: item.lot_id || null,
          skuUomId: item.uom_id,
          qtyEntered: move.origin === 'INVOICE' && Number(item.invoice_qty) > 0
            ? -Number(item.invoice_qty)
            : (Number(item.libre_qty) > 0 ? -Number(item.libre_qty) : null),
          stockOrigin: move.origin,
          idempotencyKey: `${saleId}:${item.id}:${move.origin}`
        });
      }

      const stockAfter = getSkuStock(db, item.sku_id, saleLocationId);
      if (stockAfter < 0) {
        negativeStockItems.push({
          product_id: null,
          sku_id: item.sku_id,
          name: item.product_name || String(item.sku_id),
          quantity: round3(Number(item.base_stock_deducted)),
          stock_before: round3(stockAfter + Number(item.base_stock_deducted)),
          stock_after: stockAfter
        });
      }
    }

    // B. Insert sale record
    const effectiveShopSnapshot = syncMode && input.shop_snapshot
      ? {
          shop_name: input.shop_snapshot.shop_name ?? shopSnapshot.shop_name,
          shop_subtitle: input.shop_snapshot.shop_subtitle ?? shopSnapshot.shop_subtitle,
          shop_address: input.shop_snapshot.shop_address ?? shopSnapshot.shop_address,
          shop_city: input.shop_snapshot.shop_city ?? shopSnapshot.shop_city,
          shop_postal_code: input.shop_snapshot.shop_postal_code ?? shopSnapshot.shop_postal_code,
          shop_country: input.shop_snapshot.shop_country ?? shopSnapshot.shop_country,
          shop_rib: input.shop_snapshot.shop_rib ?? shopSnapshot.shop_rib,
          shop_phone: input.shop_snapshot.shop_phone ?? shopSnapshot.shop_phone,
          shop_tax_id: input.shop_snapshot.shop_tax_id ?? shopSnapshot.shop_tax_id,
          receipt_legal_mentions: input.shop_snapshot.receipt_legal_mentions ?? shopSnapshot.receipt_legal_mentions,
          invoice_legal_mentions: input.shop_snapshot.invoice_legal_mentions ?? shopSnapshot.invoice_legal_mentions,
          delivery_note_legal_mentions: input.shop_snapshot.delivery_note_legal_mentions ?? shopSnapshot.delivery_note_legal_mentions
        }
      : shopSnapshot;
    const effectiveCustomerSnapshot = syncMode && input.customer_snapshot
      ? input.customer_snapshot
      : {
          name: customer?.name ?? null,
          tax_id: customer?.matricule_fiscal ?? null,
          address: customer?.address ?? null,
          city: customer?.city ?? null,
          postal_code: customer?.postal_code ?? null,
          country: customer?.country ?? 'TN',
          public_entity: customer?.public_entity ?? 0,
          phone: customer?.phone ?? null
        };
    const snapshotSource = syncMode
      ? (input.shop_snapshot || input.customer_snapshot ? 'SYNC_SNAPSHOT' : 'SYNC')
      : 'SALE';

    db.prepare(`
      INSERT INTO sales (
        id, receipt_number, session_id, date, customer_id,
        subtotal_ht, tva_rate, tva_amount, fodec_amount, timbre_amount, total_ttc, total_discount,
        cash_paid, check_paid, card_paid, wallet_paid, credit_amount,
        traite_paid, transfer_paid, change_given,
        check_number, check_bank, card_reference,
        traite_number, traite_bank, traite_due_date,
        transfer_reference, transfer_bank, transfer_status,
        cashier_id, cashier_name,
        status, synced_from_client_id, client_request_id, device_id, tax_breakdown_json, late_offline,
        customer_name_snapshot, customer_tax_id_snapshot, customer_address_snapshot,
        customer_city_snapshot, customer_postal_code_snapshot, customer_country_snapshot,
        customer_public_entity_snapshot, customer_phone_snapshot,
        shop_name_snapshot, shop_subtitle_snapshot, shop_address_snapshot,
        shop_city_snapshot, shop_postal_code_snapshot, shop_country_snapshot, shop_rib_snapshot,
        shop_phone_snapshot, shop_tax_id_snapshot,
        receipt_legal_mentions_snapshot, invoice_legal_mentions_snapshot, delivery_note_legal_mentions_snapshot,
        snapshot_source, document_type, is_export, export_reference,
        vat_retention_paid, vat_retention_base, vat_retention_rate, vat_retention_override,
        approved_by, approval_id,
        cash_rounding_amount, cash_rounding_mode,
        promotion_code, promotion_discount, promotion_snapshot_json,
        created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'COMPLETED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) `).run(
      saleId,
      receiptNumber,
      session?.id ?? null,
      date,
      customer_id || null,
      taxSummary.subtotal_ht,
      taxSummary.tva_rate,
      taxSummary.tva_amount,
      taxSummary.fodec_amount,
      timbreAmount,
      taxSummary.total_ttc,
      globalDiscount,
      cashAmount,
      checkAmount,
      cardAmount,
      walletAmount,
      creditAmount,
      traiteAmount,
      transferAmount,
      changeGiven,
      check_number ? String(check_number).trim() : null,
      check_bank ? String(check_bank).trim() : null,
      card_reference ? String(card_reference).trim() : null,
      traite_number ? String(traite_number).trim() : null,
      traite_bank ? String(traite_bank).trim() : null,
      traite_due_date ? String(traite_due_date).trim() : null,
      transfer_reference ? String(transfer_reference).trim() : null,
      transfer_bank ? String(transfer_bank).trim() : null,
      'EN_ATTENTE',
      resolvedCashierId,
      resolvedCashierName,
      synced_from_client_id,
      client_request_id ? String(client_request_id).trim() : null,
      device_id ? String(device_id).trim() : null,
      taxSummary.tax_breakdown_json,
      lateOfflinePeriod ? 1 : 0,
      effectiveCustomerSnapshot.name ?? null,
      effectiveCustomerSnapshot.tax_id ?? null,
      effectiveCustomerSnapshot.address ?? null,
      effectiveCustomerSnapshot.city ?? null,
      effectiveCustomerSnapshot.postal_code ?? null,
      effectiveCustomerSnapshot.country ?? 'TN',
      effectiveCustomerSnapshot.public_entity ? 1 : 0,
      effectiveCustomerSnapshot.phone ?? null,
      effectiveShopSnapshot.shop_name,
      effectiveShopSnapshot.shop_subtitle,
      effectiveShopSnapshot.shop_address,
      effectiveShopSnapshot.shop_city,
      effectiveShopSnapshot.shop_postal_code,
      effectiveShopSnapshot.shop_country,
      effectiveShopSnapshot.shop_rib,
      effectiveShopSnapshot.shop_phone,
      effectiveShopSnapshot.shop_tax_id,
      effectiveShopSnapshot.receipt_legal_mentions,
      effectiveShopSnapshot.invoice_legal_mentions,
      effectiveShopSnapshot.delivery_note_legal_mentions,
      snapshotSource,
      documentType,
      isExport ? 1 : 0,
      exportReference,
      vatRetention,
      taxSummary.tva_amount,
      vatRetention > 0 ? retentionRate : 0,
      retentionOverride,
      approvalGrant?.approver_name ?? null,
      approvalGrant?.id ?? null,
      cashRoundingAmount,
      cashRoundingMode,
      promotion?.promotion.code ?? null,
      promotion?.discount ?? 0,
      promotion ? JSON.stringify(promotion.snapshot) : null,
      now
    );

    db.prepare('UPDATE sales SET location_id = ? WHERE id = ?')
      .run(saleLocationId, saleId);

    if (exchangeRefund) {
      db.prepare('UPDATE sales SET exchange_refund_id = ? WHERE id = ?')
        .run(exchangeRefund.id, saleId);
      db.prepare('UPDATE refunds SET exchange_sale_id = ? WHERE id = ?')
        .run(saleId, exchangeRefund.id);
    }

    if (loyaltyQuote) {
      try {
        redeemLoyaltyPoints(db, {
          customerId: String(customer_id),
          points: loyaltyQuote.points,
          value: loyaltyQuote.value,
          saleId,
          actor: options.actorName || resolvedCashierName || null
        });
      } catch (err) {
        if (err instanceof LoyaltyError) {
          throw new SaleError(err.status, { error: err.message, code: err.code });
        }
        throw err;
      }
      db.prepare(`
        UPDATE sales SET loyalty_points_redeemed = ?, loyalty_discount = ? WHERE id = ?
      `).run(loyaltyQuote.points, loyaltyQuote.value, saleId);
    }
    loyaltyEarned = earnLoyaltyPoints(db, {
      customerId: customer_id || null,
      saleId,
      netGoodsTotal: taxSummary.total_ttc,
      actor: options.actorName || resolvedCashierName || null
    });
    if (loyaltyEarned > 0) {
      db.prepare('UPDATE sales SET loyalty_points_earned = ? WHERE id = ?')
        .run(loyaltyEarned, saleId);
    }
    loyaltyBalance = customer_id ? getLoyaltyBalance(db, String(customer_id)) : null;

    if (promotion) {
      try {
        redeemPromotion(db, promotion, saleId);
      } catch (err) {
        if (err instanceof PromotionError) {
          throw new SaleError(err.status, { error: err.message, code: err.code });
        }
        throw err;
      }
    }

    const serialAt = new Date().toISOString();
    for (const serial of serialsToSell) {
      db.prepare(`
        UPDATE serials SET status = 'SOLD', sold_sale_id = ?, sold_at = ?,
          warranty_until = COALESCE(?, warranty_until), updated_at = ?
        WHERE id = ? AND status = 'IN_STOCK'
      `).run(saleId, serialAt, serial.warrantyUntil, serialAt, serial.id);
      db.prepare(`
        INSERT INTO serial_movements (id, serial_id, at, action, sale_id, actor_id, metadata_json)
        VALUES (?, ?, ?, 'SOLD', ?, ?, ?)
      `).run(
        crypto.randomUUID(),
        serial.id,
        serialAt,
        saleId,
        options.actorCashierId ?? resolvedCashierId ?? null,
        JSON.stringify({
          receipt_number: receiptNumber,
          serial_number: serial.serial_number,
          warranty_until: serial.warrantyUntil
        })
      );
    }

    // Every sale is a money/stock write: keep the hash-chained audit trail
    // even when no price override or negative stock applies. The catalog-v2
    // sale path already did this; the POS path must not be the exception.
    writeAudit(
      db,
      {
        session_id: options.actorSessionId ?? session?.id ?? null,
        cashier_id: options.actorCashierId ?? resolvedCashierId,
        cashier_name: options.actorName || resolvedCashierName || 'Système',
        role: options.actorRole || (resolvedCashierId ? 'CASHIER' : 'SYSTEM'),
        device_id: input.device_id ?? null,
        counter_name: session?.counter_name ?? null,
        register_session_id: session?.id ?? null
      },
      {
        action: 'SALE_CREATED',
        entity_type: 'SALE',
        entity_id: saleId,
        metadata: {
          receipt_number: receiptNumber,
          total_ttc: taxSummary.total_ttc,
          item_count: processedItems.length,
          customer_id: customer_id || null,
          late_offline: Boolean(lateOfflinePeriod),
          cash_rounding_amount: cashRoundingAmount,
          cash_rounding_mode: cashRoundingMode,
          promotion_code: promotion?.promotion.code ?? null,
          promotion_discount: promotion?.discount ?? 0,
          tenders: {
            cash: cashAmount,
            cheque: checkAmount,
            card: cardAmount,
            wallet: walletAmount,
            credit: creditAmount,
            traite: traiteAmount,
            transfer: transferAmount
          }
        }
      }
    );

    if (cashRoundingMismatch) {
      writeAudit(
        db,
        {
          session_id: options.actorSessionId ?? session?.id ?? null,
          cashier_id: options.actorCashierId ?? resolvedCashierId,
          cashier_name: options.actorName || resolvedCashierName || 'SYNC',
          role: options.actorRole || 'CASHIER',
          device_id: input.device_id ?? null,
          counter_name: session?.counter_name ?? null,
          register_session_id: session?.id ?? null
        },
        {
          action: 'SYNC_CASH_ROUNDING_MODE_MISMATCH',
          entity_type: 'SALE',
          entity_id: saleId,
          severity: 'WARNING',
          exception_type: 'CASH_ROUNDING_MODE_MISMATCH',
          metadata: {
            configured_mode: configuredRoundingMode,
            frozen_mode: cashRoundingMode,
            cash_rounding_amount: cashRoundingAmount
          }
        }
      );
    }

    writeAudit(
      db,
      {
        session_id: options.actorSessionId ?? session?.id ?? null,
        cashier_id: options.actorCashierId ?? resolvedCashierId,
        cashier_name: options.actorName || resolvedCashierName || 'Système',
        role: options.actorRole || (resolvedCashierId ? 'CASHIER' : 'SYSTEM')
      },
      {
        action: documentType === 'FACTURE' ? 'SALE_FACTURE' : 'SALE_COMPTOIR',
        entity_type: 'SALE',
        entity_id: saleId,
        metadata: {
          receipt_number: receiptNumber,
          document_type: documentType,
          lines: processedItems.map(item => ({
            sku_id: item.sku_id,
            quantity: item.quantity,
            invoice_qty: item.invoice_qty,
            libre_qty: item.libre_qty,
            invoiced_qty: item.invoiced_qty
          }))
        }
      }
    );
    // B2. If check was used, record into commercial_paper
    if (checkAmount > 0) {
      const paperNum = check_number ? String(check_number).trim() : `CHQ-${receiptNumber}`;
      const existingPaper: any = db
        .prepare("SELECT id FROM commercial_paper WHERE paper_number = ? AND type = 'CHEQUE'")
        .get(paperNum);
      if (existingPaper) {
        throw new SaleError(400, { error: `Numéro de chèque déjà enregistré: ${paperNum}` });
      }
      const bankName = check_bank ? String(check_bank).trim() : 'Banque';
      const drawerName = customer?.name || 'Client';
      const words = amountToFrenchWordsTND(checkAmount, { checkFormatting: true });
      const paperId = crypto.randomUUID();
      createdPaperIds.push(paperId);
      db.prepare(`
        INSERT INTO commercial_paper (
          id, paper_number, type, direction, bank_name, agency,
          amount, amount_words, drawer_name, payee_name, issue_date,
          due_date, status, deposit_date, deposit_bank, clearance_date,
          sale_id, purchase_id, customer_id, supplier_id, verification_reference, notes,
          created_at, updated_at
        ) VALUES (?, ?, 'CHEQUE', 'RECEIVED', ?, NULL, ?, ?, ?, ?, ?, NULL, 'EN_PORTEFEUILLE', NULL, NULL, NULL, ?, NULL, ?, NULL, ?, 'Paiement vente comptoir — créance jusqu''à encaissement', ?, ?)
      `).run(
        paperId,
        paperNum,
        bankName,
        checkAmount,
        words,
        drawerName,
        shopSnapshot.shop_name,
        date.split('T')[0],
        saleId,
        customer_id || null,
        cheque_reference ? String(cheque_reference).trim() || null : null,
        now,
        now
      );
    }

    // B3. If traite was used, record into commercial_paper
    if (traiteAmount > 0) {
      const paperNum = traite_number ? String(traite_number).trim() : `TRT-${receiptNumber}`;
      const existingPaper: any = db
        .prepare("SELECT id FROM commercial_paper WHERE paper_number = ? AND type = 'TRAITE'")
        .get(paperNum);
      if (existingPaper) {
        throw new SaleError(400, { error: `Numéro de traite déjà enregistré: ${paperNum}` });
      }
      const bankName = traite_bank ? String(traite_bank).trim() : 'Banque';
      const drawerName = customer?.name || 'Client';
      const words = amountToFrenchWordsTND(traiteAmount, { checkFormatting: true });
      const paperId = crypto.randomUUID();
      createdPaperIds.push(paperId);
      db.prepare(`
        INSERT INTO commercial_paper (
          id, paper_number, type, direction, bank_name, agency,
          amount, amount_words, drawer_name, payee_name, issue_date,
          due_date, status, deposit_date, deposit_bank, clearance_date,
          sale_id, purchase_id, customer_id, supplier_id, notes,
          created_at, updated_at
        ) VALUES (?, ?, 'TRAITE', 'RECEIVED', ?, NULL, ?, ?, ?, ?, ?, ?, 'EN_PORTEFEUILLE', NULL, NULL, NULL, ?, NULL, ?, NULL, 'Paiement traite vente comptoir — créance jusqu''à encaissement', ?, ?)
      `).run(
        paperId,
        paperNum,
        bankName,
        traiteAmount,
        words,
        drawerName,
        shopSnapshot.shop_name,
        date.split('T')[0],
        traite_due_date ? String(traite_due_date).trim() : null,
        saleId,
        customer_id || null,
        now,
        now
      );
    }

    // C. Insert sale items
    const insertSaleItem = db.prepare(`
      INSERT INTO sale_items (
        id, sale_id, sku_id, lot_id, serial_id, uom_id, is_quick_add, quick_add_name,
        product_name_snapshot, size_label_snapshot, pack_label_snapshot, barcode_snapshot,
        sku_code_snapshot, variant_label_snapshot,
        pack_multiplier, quantity, qty_entered, qty_base, quantity_refunded,
        invoice_qty, libre_qty, invoiced_qty, invoice_qty_base, libre_qty_base,
        base_stock_deducted, unit_price, catalog_unit_price, overridden,
        discount_amount, line_total,
        tax_profile_id, discount_allocated, net_total, tax_total, fodec_amount, tva_amount, tax_breakdown_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const item of processedItems) {
      insertSaleItem.run(
        item.id,
        saleId,
        item.sku_id,
        item.lot_id || null,
        item.serial_id || null,
        item.uom_id,
        item.is_quick_add,
        item.quick_add_name,
        item.product_name_snapshot,
        item.size_label_snapshot,
        item.pack_label_snapshot,
        item.barcode_snapshot,
        item.sku_code_snapshot,
        item.variant_label_snapshot,
        item.pack_multiplier,
        item.quantity,
        item.quantity,
        item.base_stock_deducted,
        0,
        item.invoice_qty,
        item.libre_qty,
        item.invoiced_qty,
        item.invoice_qty_base,
        item.libre_qty_base,
        item.base_stock_deducted,
        item.unit_price,
        item.catalog_unit_price,
        item.overridden ? 1 : 0,
        item.discount_amount,
        item.line_total,
        item.tax_profile_id,
        item.discount_allocated,
        item.net_total,
        item.tax_total,
        item.fodec_amount,
        item.tva_amount,
        item.tax_breakdown_json
      );
    }

    // D. Deduct Wallet Balance if used (atomic: re-checked INSIDE the tx so
    // concurrent sales cannot both pass the pre-check and overdraw).
    if (walletAmount > 0 && customer_id) {
      const deduct = db.prepare(`
        UPDATE customers
        SET wallet_balance = wallet_balance - ?,
            updated_at = ?
        WHERE id = ? AND wallet_balance >= ?
      `).run(walletAmount, now, customer_id, walletAmount);

      if (deduct.changes === 0) {
        throw new Error(
          `INSUFFICIENT_WALLET: Solde du portefeuille client insuffisant. Demandé : ${walletAmount.toFixed(3)} DT. Ajustez le montant du portefeuille ou payez la différence en espèces/crédit.`
        );
      }

      db.prepare(`
        INSERT INTO customer_wallet_transactions (id, customer_id, date, type, amount, reference_id, notes, created_at)
        VALUES (?, ?, ?, 'SALE_PAYMENT', ?, ?, 'POS Checkout wallet payment', ?)
      `).run(
        crypto.randomUUID(),
        customer_id,
        date,
        walletAmount,
        saleId,
        now
      );
    }

    // E. Credit, cheque and traite are a customer receivable until paid or
    // cleared. One ticket per sale keeps refunds and statements coherent.
    const unpaidAmount = round3(creditAmount + checkAmount + traiteAmount);
    if (unpaidAmount > 0 && customer_id) {
      const ticketId = crypto.randomUUID();
      const ticketNumber = generateTicketNumber(db);

      db.prepare(`
        INSERT INTO customer_debt_tickets (
          id, ticket_number, customer_id, sale_id, date,
          total_amount, remaining_amount, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'UNPAID', ?, ?)
      `).run(
        ticketId,
        ticketNumber,
        customer_id,
        saleId,
        date,
        unpaidAmount,
        unpaidAmount,
        now,
        now
      );

      if (createdPaperIds.length > 0) {
        const linkPaper = db.prepare('UPDATE commercial_paper SET debt_ticket_id = ? WHERE id = ?');
        for (const paperId of createdPaperIds) linkPaper.run(ticketId, paperId);
      }

      createdTicket = {
        id: ticketId,
        ticket_number: ticketNumber,
        customer_id,
        sale_id: saleId,
        total_amount: unpaidAmount,
        remaining_amount: unpaidAmount,
        status: 'UNPAID'
      };
    }

    // F. Container loans for items with loan_container = true
    for (const item of processedItems) {
      if (item.loan_container && item.sku_id && customer_id) {
        const containerTypeId = item.container_type_id;
        if (containerTypeId) {
          const ct: any = db.prepare('SELECT capacity_liters FROM container_types WHERE id = ?').get(containerTypeId);
          const capacityLiters = ct?.capacity_liters ?? null;
          const cQty = calculateContainersNeeded(
            item.quantity,
            item.pack_multiplier,
            item.size_label_snapshot,
            capacityLiters,
            item.product_name_snapshot || item.quick_add_name
          );
          if (cQty > 0) {
            const txId = crypto.randomUUID();
            const loanId = crypto.randomUUID();

            // Log container transaction
            db.prepare(`
              INSERT INTO container_transactions (id, date, customer_id, container_type_id, action, quantity, notes, created_at)
              VALUES (?, ?, ?, ?, 'GIVE', ?, ?, ?)
            `).run(txId, date, customer_id, containerTypeId, cQty, `Prêt consigne vente ${receiptNumber}`, now);

            // Decrement shop container stock
            db.prepare(`
              UPDATE container_types
              SET stock_quantity = stock_quantity - ?
              WHERE id = ?
            `).run(cQty, containerTypeId);

            // Upsert customer container loan
            db.prepare(`
              INSERT INTO customer_container_loans (id, customer_id, container_type_id, quantity_owed)
              VALUES (?, ?, ?, ?)
              ON CONFLICT(customer_id, container_type_id)
              DO UPDATE SET quantity_owed = quantity_owed + excluded.quantity_owed
            `).run(loanId, customer_id, containerTypeId, cQty);

            containerLoansCreated.push({
              transaction_id: txId,
              container_type_id: containerTypeId,
              quantity: cQty
            });
          }
        }
      }
    }

    // F2. Price overrides and discounts keep an explicit actor trail even
    // when the shop has not enabled approval.
    if (hasPriceOverride) {
      writeAudit(
        db,
        {
          session_id: options.actorSessionId ?? session?.id ?? null,
          cashier_id: options.actorCashierId ?? resolvedCashierId,
          cashier_name: options.actorName || resolvedCashierName || 'Système',
          role: priceApproved
            ? (approvalGrant?.approver_role ?? options.actorRole ?? 'ADMIN')
            : 'CASHIER'
        },
        {
          action: 'SALE_PRICE_OVERRIDE',
          entity_type: 'SALE',
          entity_id: saleId,
          severity: 'INFO',
          exception_type: 'PRICE_OVERRIDE',
          metadata: {
            receipt_number: receiptNumber,
            approval_enabled: priceApprovalEnabled,
            approved: priceApproved,
            approved_by: approvalGrant?.approver_name ?? null,
            approval_id: approvalGrant?.id ?? null,
            global_discount: globalDiscount,
            items: overrideItems.map(item => ({
              sku_id: item.sku_id,
              unit_price: item.unit_price,
              catalog_unit_price: item.catalog_unit_price,
              discount_amount: item.discount_amount
            }))
          }
        }
      );
    }

    // F3. A scoped supervisor grant approved this sale. Record the approver
    // separately from the cashier who owns the sale.
    if (approvalGrant) {
      writeAudit(
        db,
        {
          session_id: options.actorSessionId ?? session?.id ?? null,
          cashier_id: approvalGrant.approver_id,
          cashier_name: approvalGrant.approver_name,
          role: approvalGrant.approver_role,
          device_id: input.device_id ?? null,
          counter_name: session?.counter_name ?? null,
          register_session_id: session?.id ?? null
        },
        {
          action: 'SALE_APPROVED',
          entity_type: 'SALE',
          entity_id: saleId,
          severity: 'INFO',
          exception_type: 'MANUAL_APPROVAL',
          metadata: {
            receipt_number: receiptNumber,
            approval_id: approvalGrant.id,
            scope: approvalGrant.scope,
            cashier_id: resolvedCashierId,
            cashier_name: resolvedCashierName
          }
        }
      );
    }

    // G. A sale that takes a SKU negative is recorded in the hash-chained
    // audit log; the current negative quantities are also exposed by the
    // admin stock-discrepancy report.
    if (negativeStockItems.length > 0) {
      writeAudit(
        db,
        {
          session_id: session?.id ?? null,
          cashier_id: resolvedCashierId,
          cashier_name: resolvedCashierName || 'Système',
          role: resolvedCashierId ? 'CASHIER' : 'SYSTEM',
          device_id: input.device_id ?? null,
          counter_name: session?.counter_name ?? null,
          register_session_id: session?.id ?? null
        },
        {
          action: 'STOCK_WENT_NEGATIVE',
          entity_type: 'SALE',
          entity_id: saleId,
          severity: 'WARNING',
          exception_type: 'NEGATIVE_STOCK',
          metadata: {
            receipt_number: receiptNumber,
            items: negativeStockItems
          }
        }
      );
    }

    // H. A completed offline sale that lands in a month closed in the
    // meantime is accepted once, marked on the row and audited. Online sales
    // and manual backdating still fail the period guard above.
    if (lateOfflinePeriod) {
      writeAudit(
        db,
        {
          session_id: options.actorSessionId ?? session?.id ?? null,
          cashier_id: options.actorCashierId ?? resolvedCashierId,
          cashier_name: options.actorName || resolvedCashierName || 'SYNC',
          role: options.actorRole || 'CASHIER',
          device_id: input.device_id ?? null,
          counter_name: session?.counter_name ?? null,
          register_session_id: session?.id ?? null
        },
        {
          action: 'SALE_SYNCED_LATE',
          entity_type: 'SALE',
          entity_id: saleId,
          severity: 'WARNING',
          exception_type: 'LATE_OFFLINE_SALE',
          metadata: {
            receipt_number: receiptNumber,
            period: lateOfflinePeriod,
            sale_date: date
          }
        }
      );
    }

    // I. Late offline sale into a session that is already closed: keep the
    // audit trail explicit and reconcile the closed session without losing the
    // adjustment.
    if (session && session.status === 'CLOSED') {
      const cashDrawerAmount = round3(cashAmount - cashRoundingAmount);
      db.prepare(`
        INSERT INTO register_session_adjustments
          (id, session_id, sale_id, amount, reason, actor, created_at)
        VALUES (?, ?, ?, ?, 'LATE_SYNC_SALE', ?, ?)
      `).run(
        crypto.randomUUID(),
        session.id,
        saleId,
        cashDrawerAmount,
        resolvedCashierName || 'SYNC',
        now
      );

      const newExpected = round3((Number(session.expected_cash) || 0) + cashDrawerAmount);
      const counted = session.counted_cash;
      const newDifference = counted !== null && counted !== undefined
        ? round3(Number(counted) - newExpected)
        : session.difference;
      const syncNote = `[Sync ${now}] Vente ${receiptNumber}${cashDrawerAmount > 0 ? ` +${cashDrawerAmount.toFixed(3)} DT` : ''}`;
      const mergedNotes = session.notes ? `${session.notes}\n${syncNote}` : syncNote;
      db.prepare('UPDATE register_sessions SET expected_cash = ?, difference = ?, notes = ? WHERE id = ?')
        .run(newExpected, newDifference, mergedNotes, session.id);
    }

    // J. Offline sync anomalies (T2): one WARNING exception per (sale,
    // condition), written by the authenticated syncing identity. The claimed
    // cashier/receipt/device stay in metadata as claims, not as the actor.
    if (syncMode) {
      for (const flag of syncFlags) {
        const existingFlag: any = db.prepare(`
          SELECT id FROM audit_log
          WHERE entity_type = 'SALE' AND entity_id = ? AND exception_type = ?
          LIMIT 1
        `).get(saleId, flag.exception_type);
        if (existingFlag) continue;
        writeAudit(db, {
          session_id: options.actorSessionId ?? null,
          cashier_id: options.actorCashierId ?? null,
          cashier_name: options.actorName || 'Système',
          role: options.actorRole || 'CASHIER',
          device_id: deviceId,
          counter_name: session?.counter_name ?? null,
          register_session_id: session?.id ?? null
        }, {
          action: flag.exception_type,
          entity_type: 'SALE',
          entity_id: saleId,
          severity: flag.severity ?? 'WARNING',
          exception_type: flag.exception_type,
          metadata: {
            authenticated_cashier_id: options.actorCashierId ?? null,
            authenticated_cashier_name: options.actorName ?? null,
            authenticated_role: options.actorRole ?? null,
            claimed_cashier_id: claimedCashierId,
            receipt_number: receiptNumber,
            session_id: session?.id ?? null,
            synced_from_client_id,
            // Flag-specific claims last so e.g. an unknown claimed session id
            // is preserved instead of the resolved (null) session.
            ...flag.metadata
          }
        });
      }
    }

    if (request_id) {
      completeRequest(db, request_id, {
        statusCode: 201,
        resourceId: saleId,
        body: buildResult()
      });
    }
  });

  // Receipt numbers are COUNT(*)+1: on a concurrent duplicate-submit clash,
  // regenerate and retry instead of surfacing a 500.
  let saleCommitted = false;
  for (let attempt = 0; attempt < 3 && !saleCommitted; attempt++) {
    try {
      saleTx();
      saleCommitted = true;
    } catch (err: any) {
      if (err?.message?.startsWith('INSUFFICIENT_WALLET:')) {
        throw new SaleError(400, { error: err.message.replace('INSUFFICIENT_WALLET: ', '') });
      }
      if (isUniqueViolation(err) && attempt < 2) {
        receiptNumber = generateReceiptNumber(db, deviceId);
        // Tx aborted, but JS-side collectors may hold partial entries: reset.
        createdTicket = null;
        containerLoansCreated.length = 0;
        continue;
      }
      throw err;
    }
  }

  return buildResult();
}

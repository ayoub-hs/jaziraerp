import { buildOfflineTaxSnapshot } from '../../services/offlineTax.js';
import { rememberReceiptNumber } from '../../services/deviceIdentity.js';
import { syncManager, type OfflineSaleInput, type OfflineSaleItemInput } from '../../services/syncManager.js';
import {
  CHECKOUT_INTENT_UNKNOWN_MESSAGE,
  clearCheckoutIntent,
  completeResolvedCheckoutIntent,
  markCheckoutIntent,
  resolveCheckoutSale,
  saveCheckoutIntent
} from '../../services/checkoutIntent.js';
import { roundMoney } from '../../utils/formatters.js';
import {
  normalizeCashRoundingMode,
  roundCashChange
} from '../../../shared/cashRounding.js';
import { buildTenderPayload, calculateCartTotals } from './posCart.js';
import type {
  PosCompletedSale,
  PosCustomer,
  PosTaxCatalog,
  PosTenderInput,
  SkuCartLine
} from './posTypes.js';

export interface PosSaleRequest {
  session_id: string | null;
  customer: PosCustomer | null;
  cart: SkuCartLine[];
  saleDiscount: number;
  /** Coupon code validated online; its discount must be included in promotionDiscount. */
  promotionCode?: string | null;
  promotionDiscount?: number;
  /** Refund this replacement sale is linked to (exchange wizard). */
  exchangeRefundId?: string | null;
  /** Stock location the device sells from. */
  locationId?: string | null;
  /** Loyalty points redeemed as a commercial discount (online only). */
  loyaltyPointsRedeemed?: number;
  tender: Partial<PosTenderInput>;
  taxCatalog: PosTaxCatalog | null;
  date: string;
  device_id: string;
  receipt_number: string;
  client_request_id: string;
  cashier_id?: string | null;
  timbre_amount?: number;
  total_due?: number;
  document_type?: 'TICKET' | 'FACTURE';
  is_export?: boolean;
  export_reference?: string | null;
  vat_retention_paid?: number;
  vat_retention_override?: 'AUTO' | 'FORCE' | 'NONE';
  fiscal_origin_mode?: 'LEGACY' | 'ENABLED';
  cash_rounding_mode?: string;
  approval_token?: string;
}

export interface PosSaleErrorShape {
  message: string;
  code?: string;
  status?: number;
  retryable?: boolean;
}

export class PosSaleError extends Error {
  code?: string;
  status?: number;
  retryable?: boolean;
  constructor(shape: PosSaleErrorShape) {
    super(shape.message);
    this.name = 'PosSaleError';
    this.code = shape.code;
    this.status = shape.status;
    this.retryable = shape.retryable;
  }
}

export function buildSaleItems(cart: SkuCartLine[]): OfflineSaleItemInput[] {
  return cart.map(line => {
    if (line.is_quick_add) {
      return {
        sku_id: '',
        uom_id: null,
        is_quick_add: true,
        quick_add_name: line.quick_add_name || line.sku.name,
        name: line.quick_add_name || line.sku.name,
        description: line.quick_add_name || line.sku.name,
        quantity: line.quantity,
        unit_price: line.unit_price,
        discount_amount: line.discount_amount,
        tax_profile_id: null,
        qty_base: 0,
        pack_multiplier: 1,
        loan_container: false,
        container_type_id: null,
        product_name_snapshot: line.quick_add_name || line.sku.name,
        size_label_snapshot: null,
        pack_label_snapshot: null,
        barcode_snapshot: null
      };
    }
    return {
      sku_id: line.sku.id,
      uom_id: line.uom.id,
      lot_id: line.lot_id || null,
      serial_id: line.serial_id || null,
      quantity: line.quantity,
      unit_price: line.unit_price,
      discount_amount: line.discount_amount,
      tax_profile_id: line.sku.tax_profile_id || null,
      qty_base: line.qty_base,
      pack_multiplier: line.uom.factor_to_base,
      loan_container: line.loan_container,
      container_type_id: line.container_type_id || null,
      description: line.sku.variant_label ? `${line.sku.product_name} (${line.sku.variant_label})` : line.sku.product_name,
      product_name_snapshot: line.sku.product_name,
      size_label_snapshot: line.sku.variant_label || null,
      pack_label_snapshot: line.uom.factor_to_base !== 1 ? line.uom.uom : null,
      barcode_snapshot: line.uom.barcodes[0] || line.sku.barcodes[0]?.barcode || null
    };
  });
}

/**
 * Builds a `/api/sales` / `/api/sync/flush` payload. Prices are TTC; the server
 * recomputes VAT, totals, change, receipts, stock and debt. The tax snapshot is
 * included only for the offline path.
 */
export function buildSaleRequest(request: PosSaleRequest): OfflineSaleInput {
  const cartTotals = calculateCartTotals(
    request.cart,
    request.saleDiscount + (request.promotionDiscount || 0),
    request.taxCatalog,
    request.date.slice(0, 10)
  );
  const amountDue = request.total_due ?? cartTotals.totalTTC;
  const tender = buildTenderPayload(amountDue, request.tender);
  return {
    session_id: request.session_id,
    customer_id: request.customer?.id || null,
    date: request.date,
    device_id: request.device_id,
    receipt_number: request.receipt_number,
    client_request_id: request.client_request_id,
    items: buildSaleItems(request.cart),
    total_discount: roundMoney(request.saleDiscount || 0),
    promotion_code: request.promotionCode || null,
    exchange_refund_id: request.exchangeRefundId || null,
    location_id: request.locationId || null,
    loyalty_points_redeemed: Math.max(0, Math.trunc(Number(request.loyaltyPointsRedeemed) || 0)),
    timbre_amount: roundMoney(request.timbre_amount || 0),
    document_type: request.document_type || 'TICKET',
    is_export: request.is_export ? 1 : 0,
    export_reference: request.export_reference || null,
    vat_retention_paid: roundMoney(request.vat_retention_paid || 0),
    vat_retention_override: request.vat_retention_override || 'AUTO',
    fiscal_origin_mode: request.fiscal_origin_mode || 'LEGACY',
    cash_rounding_mode: request.cash_rounding_mode || 'NONE',
    total_due: roundMoney(amountDue),
    cash_paid: tender.cashPaid,
    cash_tendered: tender.cashTendered,
    card_paid: tender.card,
    wallet_paid: tender.wallet,
    credit_amount: tender.credit,
    check_paid: tender.check,
    traite_paid: tender.traite,
    transfer_paid: tender.transfer,
    check_number: request.tender.checkNumber?.trim() || null,
    cheque_reference: request.tender.chequeReference?.trim() || null,
    check_bank: request.tender.checkBank?.trim() || null,
    traite_number: request.tender.traiteNumber?.trim() || null,
    traite_bank: request.tender.traiteBank?.trim() || null,
    traite_due_date: request.tender.traiteDueDate?.trim() || null,
    transfer_reference: request.tender.transferReference?.trim() || null,
    transfer_bank: request.tender.transferBank?.trim() || null,
    card_reference: request.tender.cardReference?.trim() || null,
    cashier_id: request.cashier_id || null,
    approval_token: request.approval_token
  };
}

export function attachOfflineTaxSnapshot(
  payload: OfflineSaleInput,
  taxCatalog: PosTaxCatalog | null
): OfflineSaleInput {
  if (!taxCatalog) {
    throw new PosSaleError({
      message: 'Catalogue fiscal indisponible hors-ligne. Synchronisez avant d’encaisser.',
      code: 'TAX_CATALOG_MISSING'
    });
  }
  const tax = buildOfflineTaxSnapshot({
    items: (payload.items || []).map(item => ({
      tax_profile_id: item.tax_profile_id || null,
      line_total: roundMoney((Number(item.unit_price) || 0) * (Number(item.quantity) || 0) - (Number(item.discount_amount) || 0))
    })),
    profiles: taxCatalog.profiles,
    defaultSaleTaxProfileId: taxCatalog.default_sale_tax_profile_id,
    globalDiscount: payload.total_discount || 0,
    date: payload.date
  });
  const invoiceTotal = roundMoney(tax.total_ttc + (Number(payload.timbre_amount) || 0));
  return {
    ...payload,
    subtotal_ht: tax.subtotal_ht,
    fodec_amount: tax.fodec_amount,
    tva_amount: tax.tva_amount,
    tva_rate: tax.tva_rate,
    total_ttc: tax.total_ttc,
    total_due: invoiceTotal,
    amount_to_collect: roundMoney(invoiceTotal - (Number(payload.vat_retention_paid) || 0)),
    tax_breakdown: tax.tax_breakdown,
    tax_snapshot: tax.snapshot
  };
}

export function mapCompletedSale(data: any, payload: Partial<OfflineSaleInput> = {}): PosCompletedSale {
  const id = String(data.sale_id || data.id || '');
  return {
    ...data,
    id,
    sale_id: id,
    receipt_number: String(data.receipt_number || payload.receipt_number || ''),
    client_request_id: String(data.client_request_id || payload.client_request_id || ''),
    total_ttc: Number(data.total_ttc) || 0,
    fodec_amount: Number(data.fodec_amount) || 0,
    timbre_amount: Number(data.timbre_amount) || 0,
    total_due: Number(data.total_due) || Number(data.total_ttc) || 0,
    change_given: Number(data.change_given) || 0
  };
}

/**
 * A stalled LAN/mobile request must not block the receipt for minutes. A ticket
 * falls back to the local outbox after 4 s (the sync flush reconciles a sale
 * the server may still commit by client_request_id); a facture keeps the
 * longer window because its unknown outcome is resolved by intent instead.
 */
const SALE_POST_TIMEOUT_MS = 8000;
const TICKET_POST_TIMEOUT_MS = 4000;

async function postOnline(payload: OfflineSaleInput): Promise<PosCompletedSale> {
  let res: Response;
  const controller = new AbortController();
  const timeout = String(payload.document_type || 'TICKET').toUpperCase() === 'FACTURE'
    ? SALE_POST_TIMEOUT_MS
    : TICKET_POST_TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    res = await fetch('/api/sales', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
  } catch {
    throw new PosSaleError({
      message: 'Réseau indisponible.',
      code: 'NETWORK',
      retryable: true
    });
  } finally {
    clearTimeout(timer);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new PosSaleError({
      message: data.error || 'Échec de l’encaissement.',
      code: data.code,
      status: res.status,
      retryable: res.status >= 500 || res.status === 429
    });
  }
  return mapCompletedSale(data, payload);
}

async function queueOffline(payload: OfflineSaleInput, clientRequestId: string, taxCatalog?: PosTaxCatalog | null): Promise<PosCompletedSale> {
  if (String(payload.document_type || 'TICKET').toUpperCase() === 'FACTURE') {
    throw new PosSaleError({
      message: 'Une vente facturée doit être encaissée en ligne. Le mode hors-ligne ne prend en charge que la vente comptoir.',
      code: 'FACTURE_ONLINE_ONLY',
      status: 409
    });
  }
  const effectiveTax = taxCatalog ?? await syncManager.getCachedTaxCatalog();
  // A grant is short-lived and single-use; an offline replay carries the
  // completed sale, never a stale approval token.
  const { approval_token: _approvalToken, ...offlinePayload } = payload;
  const withTax = attachOfflineTaxSnapshot(offlinePayload, effectiveTax);
  const offlineChange = roundCashChange(
    roundMoney(Math.max(0, Number(withTax.cash_tendered || 0) - Number(withTax.cash_paid || 0))),
    normalizeCashRoundingMode(withTax.cash_rounding_mode)
  );
  const tempId = await syncManager.queueOfflineSale(withTax, clientRequestId);
  return {
    id: tempId,
    sale_id: tempId,
    receipt_number: withTax.receipt_number || '',
    total_ttc: Number(withTax.total_ttc) || 0,
    fodec_amount: Number(withTax.fodec_amount) || 0,
    timbre_amount: Number(withTax.timbre_amount) || 0,
    total_due: Number(withTax.total_due) || Number(withTax.total_ttc) || 0,
    vat_retention_paid: Number(withTax.vat_retention_paid) || 0,
    amount_to_collect: Number(withTax.amount_to_collect) || Number(withTax.total_due) || 0,
    subtotal_ht: Number(withTax.subtotal_ht) || 0,
    tva_amount: Number(withTax.tva_amount) || 0,
    tva_rate: Number(withTax.tva_rate) || 0,
    tax_breakdown: withTax.tax_breakdown,
    change_given: offlineChange.rounded,
    cash_rounding_amount: offlineChange.amount,
    cash_rounding_mode: normalizeCashRoundingMode(withTax.cash_rounding_mode),
    customer_id: withTax.customer_id || null,
    offline: true,
    temp_client_id: tempId
  };
}

async function queueTracked(
  payload: OfflineSaleInput,
  clientRequestId: string,
  taxCatalog?: PosTaxCatalog | null
): Promise<PosCompletedSale> {
  try {
    const result = await queueOffline(payload, clientRequestId, taxCatalog);
    await markCheckoutIntent(clientRequestId, 'QUEUED', result.id);
    await clearCheckoutIntent(clientRequestId);
    return result;
  } catch (err) {
    await markCheckoutIntent(clientRequestId, 'UNKNOWN');
    throw err;
  }
}

/**
 * A FACTURE cannot be queued offline. When the POST outcome is unknown, ask
 * the server whether the intent committed before allowing a retry.
 */
async function resolveFactureIntent(payload: OfflineSaleInput): Promise<PosCompletedSale> {
  const clientRequestId = String(payload.client_request_id || '');
  let sale: any | null = null;
  try {
    sale = await resolveCheckoutSale(clientRequestId, String(payload.device_id || ''));
  } catch {
    sale = null;
  }
  if (!sale) {
    await markCheckoutIntent(clientRequestId, 'UNKNOWN');
    throw new PosSaleError({
      message: CHECKOUT_INTENT_UNKNOWN_MESSAGE,
      code: 'CHECKOUT_UNKNOWN',
      status: 409
    });
  }
  // The server has the sale but the local response is lost: there is no local
  // patch to run, so bump the sequence before closing the intent. The next
  // catalogue snapshot carries the committed stock.
  await completeResolvedCheckoutIntent(clientRequestId, sale.id || sale.sale_id || null);
  return mapCompletedSale(sale, payload);
}

/**
 * Online-first sale submission with the v2 offline fallback. A 4xx business
 * rejection is shown to the cashier; a transport/5xx failure falls back to the
 * atomic IndexedDB outbox so a completed cash sale is never lost. A facture is
 * never queued: its unknown outcome is resolved by client_request_id.
 */
export async function submitPosSale(
  request: PosSaleRequest,
  options: { forceOffline?: boolean } = {}
): Promise<PosCompletedSale> {
  const payload = buildSaleRequest(request);
  const isFacture = String(payload.document_type || 'TICKET').toUpperCase() === 'FACTURE';
  const offline = options.forceOffline
    || (typeof navigator !== 'undefined' && navigator.onLine === false);

  if (offline && isFacture) {
    throw new PosSaleError({
      message: 'Une vente facturée doit être encaissée en ligne : elle ne peut pas être mise en file hors-ligne.',
      code: 'FACTURE_ONLINE_ONLY',
      status: 409
    });
  }
  if (offline && payload.promotion_code) {
    throw new PosSaleError({
      message: 'Un code promotionnel doit être validé en ligne : retirez-le ou reconnectez-vous.',
      code: 'PROMOTION_ONLINE_ONLY',
      status: 409
    });
  }
  if (offline && payload.exchange_refund_id) {
    throw new PosSaleError({
      message: 'Une vente de remplacement d’échange doit être enregistrée en ligne : reconnectez-vous.',
      code: 'EXCHANGE_ONLINE_ONLY',
      status: 409
    });
  }
  if (offline && Number(payload.loyalty_points_redeemed) > 0) {
    throw new PosSaleError({
      message: 'Les points de fidélité s’utilisent en ligne : retirez-les ou reconnectez-vous.',
      code: 'LOYALTY_ONLINE_ONLY',
      status: 409
    });
  }

  // Persist the intent (request id + reserved receipt) before any network call.
  try {
    await saveCheckoutIntent({
      clientRequestId: request.client_request_id,
      deviceId: request.device_id,
      receiptNumber: request.receipt_number,
      documentType: isFacture ? 'FACTURE' : 'TICKET',
      cart: request.cart,
      saleDiscount: request.saleDiscount,
      totalDue: Number(payload.total_due || payload.total_ttc || 0)
    });
  } catch {
    // IndexedDB may be unavailable (private mode); the server idempotency key
    // still protects the retry.
  }

  if (offline) {
    return queueTracked(payload, request.client_request_id, request.taxCatalog);
  }

  try {
    const result = await postOnline(payload);
    rememberReceiptNumber(result.receipt_number);
    // Intentionally leave the intent IN_FLIGHT. PosApp applies the local
    // stock/customer patch through applyCompletedSale(), which records
    // applied_sales, bumps local_sale_seq and only then clears the intent.
    return result;
  } catch (err) {
    if (err instanceof PosSaleError && err.retryable) {
      if (payload.promotion_code || payload.exchange_refund_id || Number(payload.loyalty_points_redeemed) > 0) {
        // A coupon is priced by the server; queueing it would replay a sale
        // whose frozen discount does not match its tenders. The request id
        // still makes a retry idempotent if the first POST committed.
        throw err;
      }
      if (isFacture) return resolveFactureIntent(payload);
      return queueTracked(payload, request.client_request_id, request.taxCatalog);
    }
    await clearCheckoutIntent(request.client_request_id);
    throw err;
  }
}

export function saleTotalsForRequest(request: PosSaleRequest): ReturnType<typeof calculateCartTotals> {
  return calculateCartTotals(
    request.cart,
    request.saleDiscount + (request.promotionDiscount || 0),
    request.taxCatalog,
    request.date.slice(0, 10)
  );
}

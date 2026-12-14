// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createCartLine } from './posCart.js';
import { buildSaleRequest, submitPosSale } from './posSale.js';
import type { PosSaleRequest } from './posSale.js';
import type { PosSku, PosTaxCatalog } from './posTypes.js';

const queueOfflineSale = vi.fn();
const recordCompletedSale = vi.fn();
const saveCheckoutIntent = vi.fn();
const markCheckoutIntent = vi.fn();
const clearCheckoutIntent = vi.fn();
const resolveCheckoutSale = vi.fn();
const isCheckoutIntentQueued = vi.fn();
const completeResolvedCheckoutIntent = vi.fn();

vi.mock('../../services/syncManager.js', () => ({
  syncManager: {
    queueOfflineSale: (...args: any[]) => queueOfflineSale(...args),
    recordCompletedSale: (...args: any[]) => recordCompletedSale(...args)
  }
}));

vi.mock('../../services/deviceIdentity.js', () => ({
  rememberReceiptNumber: vi.fn()
}));

vi.mock('../../services/checkoutIntent.js', () => ({
  CHECKOUT_INTENT_UNKNOWN_MESSAGE: 'Statut inconnu — vérifier avant de recommencer.',
  saveCheckoutIntent: (...args: any[]) => saveCheckoutIntent(...args),
  markCheckoutIntent: (...args: any[]) => markCheckoutIntent(...args),
  clearCheckoutIntent: (...args: any[]) => clearCheckoutIntent(...args),
  resolveCheckoutSale: (...args: any[]) => resolveCheckoutSale(...args),
  isCheckoutIntentQueued: (...args: any[]) => isCheckoutIntentQueued(...args),
  completeResolvedCheckoutIntent: (...args: any[]) => completeResolvedCheckoutIntent(...args)
}));

const taxCatalog: PosTaxCatalog = {
  default_sale_tax_profile_id: 'tp-19',
  profiles: [{
    id: 'tp-19',
    code: 'SALE_19',
    label: 'TVA 19%',
    applies_to: 'SALE',
    active: 1,
    components: [{
      id: 'vat-19',
      code: 'TVA_19',
      label: 'TVA 19%',
      kind: 'VAT',
      calc_type: 'PERCENT',
      rate: 19,
      fixed_amount: null,
      base: 'LINE_GROSS',
      price_includes: 1,
      in_vat_base: 0,
      active: 1
    }]
  }]
};

const sku: PosSku = {
  id: 'sku-1',
  product_model_id: 'model-1',
  product_name: 'Javel',
  category_name: 'Détergents',
  code: 'SKU-1',
  name: 'Javel 1L',
  variant_label: '1L',
  base_uom: 'pc',
  retail_price: 10,
  wholesale_price: 10,
  stock_quantity: 20,
  min_stock: 0,
  stock_policy: 'ALLOW_NEGATIVE',
  is_sellable: 1,
  track_stock: 1,
  tax_profile_id: 'tp-19',
  container_type_id: null,
  item_type: 'SIMPLE',
  active: 1,
  uoms: [{
    id: 'uom-1',
    uom: 'pc',
    factor_to_base: 1,
    use_for_sale: 1,
    retail_price_override: null,
    wholesale_price_override: null,
    barcodes: ['619000000001']
  }],
  barcodes: [{ barcode: '619000000001', sku_uom_id: 'uom-1', is_primary: 1 }]
};

function request(overrides: Partial<PosSaleRequest> = {}): PosSaleRequest {
  const line = createCartLine(sku, sku.uoms[0], null);
  return {
    session_id: 'ses-1',
    customer: null,
    cart: [line],
    saleDiscount: 0,
    tender: { cash: 10, cashTendered: 10 },
    taxCatalog,
    date: '2026-11-27T10:00:00.000Z',
    device_id: 'DEV-1',
    receipt_number: 'REC-DEV-1',
    client_request_id: 'req-intent-1',
    document_type: 'TICKET',
    ...overrides
  };
}

function response(body: any, ok = true, status = ok ? 201 : 500): Response {
  return { ok, status, json: async () => body } as Response;
}

describe('posSale checkout intent', () => {
  beforeEach(() => {
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    queueOfflineSale.mockReset().mockResolvedValue('temp-1');
    recordCompletedSale.mockReset().mockResolvedValue(undefined);
    saveCheckoutIntent.mockReset().mockResolvedValue(undefined);
    markCheckoutIntent.mockReset().mockResolvedValue(undefined);
    clearCheckoutIntent.mockReset().mockResolvedValue(undefined);
    resolveCheckoutSale.mockReset();
    completeResolvedCheckoutIntent.mockReset().mockResolvedValue(1);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps the coupon code separate from the manual discount', () => {
    const line = createCartLine(sku, sku.uoms[0], null);
    const payload = buildSaleRequest(request({
      cart: [line],
      saleDiscount: 1,
      promotionCode: 'SAVE10',
      promotionDiscount: 1,
      tender: { cash: 10, cashTendered: 10 }
    }));
    expect(payload.promotion_code).toBe('SAVE10');
    expect(payload.total_discount).toBe(1);
    expect(payload.total_due).toBe(8);
    expect(payload.cash_paid).toBe(8);
    expect(payload.cash_tendered).toBe(10);
  });

  it('T16: carries the cheque verification reference into the sale payload', () => {
    const payload = buildSaleRequest(request({
      tender: { cash: 0, check: 31000, checkNumber: 'CHQ-POS-1', chequeReference: 'VERIF-POS-1' }
    }));
    expect(payload.check_paid).toBe(31000);
    expect(payload.cheque_reference).toBe('VERIF-POS-1');
  });

  it('sends redeemed loyalty points and never queues them offline', async () => {
    const line = createCartLine(sku, sku.uoms[0], null);
    const payload = buildSaleRequest(request({
      cart: [line],
      loyaltyPointsRedeemed: 500
    }));
    expect(payload.loyalty_points_redeemed).toBe(500);

    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    await expect(submitPosSale(request({ loyaltyPointsRedeemed: 500 })))
      .rejects.toMatchObject({ code: 'LOYALTY_ONLINE_ONLY' });
    expect(queueOfflineSale).not.toHaveBeenCalled();

    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await expect(submitPosSale(request({ loyaltyPointsRedeemed: 500 })))
      .rejects.toMatchObject({ code: 'NETWORK' });
    expect(queueOfflineSale).not.toHaveBeenCalled();
  });

  it('sends the exchange refund link and never queues it offline', async () => {
    const line = createCartLine(sku, sku.uoms[0], null);
    const payload = buildSaleRequest(request({
      cart: [line],
      exchangeRefundId: 'refund-1',
      locationId: 'loc-van'
    }));
    expect(payload.exchange_refund_id).toBe('refund-1');
    expect(payload.location_id).toBe('loc-van');

    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    await expect(submitPosSale(request({ exchangeRefundId: 'refund-1' })))
      .rejects.toMatchObject({ code: 'EXCHANGE_ONLINE_ONLY' });
    expect(queueOfflineSale).not.toHaveBeenCalled();

    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await expect(submitPosSale(request({ exchangeRefundId: 'refund-1' })))
      .rejects.toMatchObject({ code: 'NETWORK' });
    expect(queueOfflineSale).not.toHaveBeenCalled();
  });

  it('never queues a coupon offline or after a transport failure', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    await expect(submitPosSale(request({ promotionCode: 'SAVE10' })))
      .rejects.toMatchObject({ code: 'PROMOTION_ONLINE_ONLY' });
    expect(queueOfflineSale).not.toHaveBeenCalled();

    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await expect(submitPosSale(request({ promotionCode: 'SAVE10' })))
      .rejects.toMatchObject({ code: 'NETWORK' });
    expect(queueOfflineSale).not.toHaveBeenCalled();
  });

  it('persists the intent before a successful online sale and leaves it IN_FLIGHT for the local patch', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response({
      id: 'sale-1',
      sale_id: 'sale-1',
      receipt_number: 'REC-DEV-1',
      total_ttc: 10,
      change_given: 0
    })));

    const result = await submitPosSale(request());
    expect(result.sale_id).toBe('sale-1');
    expect(result.client_request_id).toBe('req-intent-1');
    expect(saveCheckoutIntent).toHaveBeenCalledWith(expect.objectContaining({
      clientRequestId: 'req-intent-1',
      deviceId: 'DEV-1',
      receiptNumber: 'REC-DEV-1',
      documentType: 'TICKET'
    }));
    // applyCompletedSale() patches stock, records applied_sales and bumps the
    // sequence before it marks COMPLETED and clears the intent.
    expect(recordCompletedSale).not.toHaveBeenCalled();
    expect(markCheckoutIntent).not.toHaveBeenCalled();
    expect(clearCheckoutIntent).not.toHaveBeenCalled();
    expect(queueOfflineSale).not.toHaveBeenCalled();
  });

  it('queues a TICKET with the same intent after a transport failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));

    const result = await submitPosSale(request());
    expect(result.offline).toBe(true);
    expect(queueOfflineSale).toHaveBeenCalledTimes(1);
    expect(queueOfflineSale.mock.calls[0][1]).toBe('req-intent-1');
    const queuedPayload = queueOfflineSale.mock.calls[0][0];
    expect(queuedPayload.client_request_id).toBe('req-intent-1');
    expect(queuedPayload.receipt_number).toBe('REC-DEV-1');
    expect(markCheckoutIntent).toHaveBeenCalledWith('req-intent-1', 'QUEUED', 'temp-1');
    expect(clearCheckoutIntent).toHaveBeenCalledWith('req-intent-1');
  });

  it('resolves a FACTURE after a lost response instead of queuing a second sale', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    resolveCheckoutSale.mockResolvedValue({
      id: 'sale-fac-1',
      sale_id: 'sale-fac-1',
      receipt_number: 'FAC-1',
      total_ttc: 10,
      change_given: 0
    });

    const result = await submitPosSale(request({ document_type: 'FACTURE' }));
    expect(result.sale_id).toBe('sale-fac-1');
    expect(queueOfflineSale).not.toHaveBeenCalled();
    expect(resolveCheckoutSale).toHaveBeenCalledWith('req-intent-1', 'DEV-1');
    expect(completeResolvedCheckoutIntent).toHaveBeenCalledWith('req-intent-1', 'sale-fac-1');
    expect(markCheckoutIntent).not.toHaveBeenCalledWith('req-intent-1', 'COMPLETED', expect.anything());
  });

  it('locks a FACTURE with no committed sale as UNKNOWN and keeps the intent', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    resolveCheckoutSale.mockResolvedValue(null);

    await expect(submitPosSale(request({ document_type: 'FACTURE' })))
      .rejects.toMatchObject({ code: 'CHECKOUT_UNKNOWN' });

    expect(queueOfflineSale).not.toHaveBeenCalled();
    expect(markCheckoutIntent).toHaveBeenCalledWith('req-intent-1', 'UNKNOWN');
    expect(clearCheckoutIntent).not.toHaveBeenCalled();
  });
});

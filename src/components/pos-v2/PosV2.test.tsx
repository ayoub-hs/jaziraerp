// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { PosV2 } from './PosV2';

const queueOfflineSale = vi.fn();
const cacheCatalog = vi.fn();
const getCachedCatalog = vi.fn();
const getCachedCustomers = vi.fn();
const getCachedTaxCatalog = vi.fn();
const cacheTaxCatalog = vi.fn();
const recordCompletedSale = vi.fn();
const flushSyncQueue = vi.fn();

vi.mock('../../services/syncManager.js', () => ({
  syncManager: {
    subscribe: () => () => {},
    cacheCatalog: (...args: any[]) => cacheCatalog(...args),
    applyCatalogueOnly: vi.fn(async () => {}),
    applyCompletedSale: vi.fn(async () => ({ applied: true, seq: 1 })),
    getCachedCatalog: () => getCachedCatalog(),
    getCachedCustomers: () => getCachedCustomers(),
    getCachedTaxCatalog: () => getCachedTaxCatalog(),
    cacheTaxCatalog: (...args: any[]) => cacheTaxCatalog(...args),
    queueOfflineSale: (...args: any[]) => queueOfflineSale(...args),
    recordCompletedSale: (...args: any[]) => recordCompletedSale(...args),
    getReviewItems: async () => [],
    retryReviewItems: async () => {},
    voidReviewItem: async () => {},
    flushSyncQueue: (...args: any[]) => flushSyncQueue(...args)
  },
  withSyncFlushLock: async (fn: () => Promise<unknown>) => fn()
}));

vi.mock('../../services/deviceIdentity.js', () => ({
  getDeviceId: () => 'DEV42',
  reserveReceiptNumber: async () => 'REC-DEV42-20260101-0001',
  rememberReceiptNumber: vi.fn()
}));

const taxCatalog = {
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

const catalog = {
  products: [{
    id: 'model-1',
    name: 'Savon Test',
    item_type: 'SIMPLE',
    active: 1,
    category_name: 'Hygiène',
    skus: [{
      id: 'sku-1',
      code: 'SKU-SAVON',
      name: 'Savon Test',
      variant_label: null,
      base_uom: 'pc',
      track_stock: 1,
      stock_quantity: 10,
      stock_policy: 'ALLOW_NEGATIVE',
      retail_price: 10,
      wholesale_price: 8,
      is_sellable: 1,
      active: 1,
      tax_profile_id: 'tp-19',
      uoms: [{ id: 'uom-1', uom: 'pc', factor_to_base: 1, use_for_sale: 1, retail_price_override: null }],
      barcodes: [{ barcode: '619000000001', sku_uom_id: 'uom-1', is_primary: 1 }]
    }]
  }]
};

const session = { id: 'sess-1', session_number: 'SES-1', counter_name: 'Comptoir', status: 'OPEN', opened_at: '2026-01-01T00:00:00.000Z', opening_cash: 0 };

function response(body: any, ok = true): Response {
  return { ok, status: ok ? 200 : 400, json: async () => body } as Response;
}

function installFetch(options: { saleFails?: boolean } = {}) {
  const spy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/api/catalog-v2/bootstrap')) return response(catalog);
    if (url.includes('/api/register/active')) return response({ active_session: session });
    if (url.includes('/api/sync/pull')) return response({ products: catalog.products, customers: [], open_sessions: [session], container_types: [] });
    if (url.includes('/api/tax/catalog')) return response(taxCatalog);
    if (url.includes('/api/containers')) return response([]);
    if (url.includes('/api/settings')) return response({ enabled_payment_methods: JSON.stringify(['CASH', 'CARD', 'WALLET', 'CREDIT', 'CHECK', 'TRAITE', 'TRANSFER']), default_delivery_fee: '5.000' });
    if (url.includes('/api/register/counters')) return response([]);
    if (url.includes('/api/hardware/')) return response({ connected: false, detected: false });
    if (url.includes('/api/pos/catalogue')) return response({ version: 1, products: catalog.products, next_cursor: null, limit: 100 });
    if (url.includes('/api/sales')) {
      if (options.saleFails) throw new TypeError('Failed to fetch');
      return response({
        id: 'sale-1',
        sale_id: 'sale-1',
        receipt_number: 'REC-DEV42-20260101-0001',
        subtotal_ht: 8.403,
        tva_amount: 1.597,
        tva_rate: 0.19,
        total_ttc: 10,
        change_given: 0,
        should_kick_drawer: true
      }, true);
    }
    throw new Error(`Unexpected fetch: ${url}`);
  });
  vi.stubGlobal('fetch', spy);
  return spy;
}

describe('PosV2 SKU/UoM shell', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('aljazira_admin_token', 'test-token');
    localStorage.setItem('aljazira_admin_session', JSON.stringify({
      role: 'ADMIN',
      cashier_id: 'cashier-admin',
      name: 'Administrateur Test',
      expires_at: new Date(Date.now() + 60 * 60_000).toISOString()
    }));
    queueOfflineSale.mockReset().mockResolvedValue('temp_offline_1');
    cacheCatalog.mockReset().mockResolvedValue(undefined);
    recordCompletedSale.mockReset().mockResolvedValue(undefined);
    getCachedCatalog.mockReset().mockResolvedValue([]);
    getCachedCustomers.mockReset().mockResolvedValue([]);
    getCachedTaxCatalog.mockReset().mockResolvedValue(null);
    cacheTaxCatalog.mockReset().mockResolvedValue(undefined);
    flushSyncQueue.mockReset().mockResolvedValue({ processed: 1 });
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('loads the SKU catalogue and adds a scanned barcode to the cart', async () => {
    installFetch();
    render(<PosV2 />);
    expect(await screen.findByText('Savon Test')).toBeTruthy();
    const search = screen.getByLabelText('Rechercher un produit ou scanner un code-barres');
    fireEvent.change(search, { target: { value: '619000000001' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(await screen.findByTestId('pos-cart-line')).toBeTruthy();
    expect(screen.getByLabelText('Quantité Savon Test')).toBeTruthy();
  });

  it('uses the keypad quantity for the next scan and clears it', async () => {
    installFetch();
    render(<PosV2 />);
    expect(await screen.findByText('Savon Test')).toBeTruthy();
    const search = screen.getByLabelText('Rechercher un produit ou scanner un code-barres');

    fireEvent.click(screen.getByRole('button', { name: /^3$/ }));
    fireEvent.change(search, { target: { value: '619000000001' } });
    fireEvent.keyDown(search, { key: 'Enter' });

    const quantity = await screen.findByLabelText('Quantité Savon Test') as HTMLInputElement;
    // Generous waits: under full-suite parallel load the scan/debounce path
    // can exceed the default 1s waitFor window (intermittent 1-vs-3 failures).
    await waitFor(() => expect(quantity.value).toBe('3'), { timeout: 5000 });
    expect(screen.getByText(/3 × Savon Test/)).toBeTruthy();

    // The buffer is consumed by the scan: a second scan adds one unit.
    fireEvent.change(search, { target: { value: '619000000001' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    await waitFor(() => expect(quantity.value).toBe('4'), { timeout: 5000 });
  });

  it('queries the server for a typed catalogue search', async () => {
    const spy = installFetch();
    render(<PosV2 />);
    expect(await screen.findByText('Savon Test')).toBeTruthy();
    const search = screen.getByLabelText('Rechercher un produit ou scanner un code-barres');
    fireEvent.change(search, { target: { value: 'Savon' } });
    await waitFor(() => {
      expect(spy.mock.calls.some(([input]) => String(input).includes('/api/pos/catalogue?search=Savon'))).toBe(true);
    });
  });

  it('completes a cash sale through the checkout modal and shows the receipt', async () => {
    installFetch();
    render(<PosV2 />);
    fireEvent.click(await screen.findByTestId('pos-product-card'));
    expect(await screen.findByTestId('pos-cart-line')).toBeTruthy();
    fireEvent.click(screen.getByTestId('pos-cart-checkout'));
    const cash = await screen.findByLabelText('Montant espèces');
    fireEvent.change(cash, { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Valider et ouvrir le tiroir' }));
    expect(await screen.findByText('Vente enregistrée')).toBeTruthy();
    expect(screen.getByText('REC-DEV42-20260101-0001')).toBeTruthy();
  });

  it('queues the SKU/UoM sale offline with a frozen tax snapshot', async () => {
    installFetch({ saleFails: true });
    render(<PosV2 />);
    fireEvent.click(await screen.findByTestId('pos-product-card'));
    fireEvent.click(screen.getByTestId('pos-cart-checkout'));
    const cash = await screen.findByLabelText('Montant espèces');
    fireEvent.change(cash, { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Valider et ouvrir le tiroir' }));
    await waitFor(() => expect(queueOfflineSale).toHaveBeenCalledTimes(1));
    const payload = queueOfflineSale.mock.calls[0][0];
    expect(payload.items[0]).toMatchObject({
      sku_id: 'sku-1',
      uom_id: 'uom-1',
      quantity: 1,
      unit_price: 10,
      qty_base: 1
    });
    expect(payload.tax_snapshot.total_ttc).toBe(10);
    expect(payload.tax_snapshot.lines[0].tax_breakdown[0].rate).toBe(19);
    expect(await screen.findByText('Vente enregistrée hors-ligne')).toBeTruthy();
  });

  it('paints the IndexedDB cache before the network and before the bulk cache write', async () => {
    getCachedCatalog.mockResolvedValue([{
      id: 'cached-sku',
      model_id: 'cached-model',
      product_name: 'Savon Cache',
      category_name: 'Hygiène',
      item_type: 'SIMPLE',
      code: 'CACHED-1',
      name: 'Savon Cache',
      variant_label: null,
      base_uom: 'pc',
      retail_price: 10,
      wholesale_price: 8,
      stock_quantity: 3,
      min_stock: 0,
      stock_policy: 'ALLOW_NEGATIVE',
      track_stock: 1,
      is_sellable: 1,
      active: 1
    }]);

    let releaseBootstrap: (value: any) => void = () => {};
    const bootstrapPending = new Promise(resolve => { releaseBootstrap = resolve; });
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/pos/bootstrap')) return bootstrapPending;
      if (url.includes('/api/register/active')) return Promise.resolve(response({ active_session: session }));
      if (url.includes('/api/tax/catalog')) return Promise.resolve(response(taxCatalog));
      if (url.includes('/api/settings')) return Promise.resolve(response({}));
      if (url.includes('/api/register/counters')) return Promise.resolve(response([]));
      if (url.includes('/api/hardware/')) return Promise.resolve(response({ connected: false, detected: false }));
      return Promise.resolve(response({}));
    }));

    render(<PosV2 />);
    expect(await screen.findByText('Savon Cache')).toBeTruthy();
    // The cached catalogue is interactive while the snapshot is still in flight.
    expect(cacheCatalog).not.toHaveBeenCalled();

    releaseBootstrap(response({
      products: catalog.products,
      customers: [],
      open_sessions: [session],
      container_types: []
    }));
    await waitFor(() => expect(cacheCatalog).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Savon Test')).toBeTruthy();
  });

  it('shows a server-update error instead of crashing on the pre-v2 flat product payload', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/catalog-v2/bootstrap')) return response({ products: [{ id: 'legacy', name: 'Legacy flat' }] });
      if (url.includes('/api/register/active')) return response({}, false);
      if (url.includes('/api/sync/pull')) return response({ products: [{ id: 'legacy', name: 'Legacy flat' }], customers: [], open_sessions: [] });
      if (url.includes('/api/tax/catalog')) return response(taxCatalog);
      if (url.includes('/api/containers')) return response([]);
      if (url.includes('/api/settings')) return response({});
      if (url.includes('/api/register/counters')) return response([]);
      if (url.includes('/api/hardware/')) return response({ connected: false, detected: false });
      throw new Error(`Unexpected fetch: ${url}`);
    }));
    render(<PosV2 />);
    expect(await screen.findByText(/serveur ERP n’est pas à jour/)).toBeTruthy();
    expect(screen.queryByTestId('pos-product-card')).toBeNull();
  });
});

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

vi.mock('../../services/syncManager.js', () => ({
  syncManager: {
    subscribe: () => () => {},
    cacheCatalog: (...args: any[]) => cacheCatalog(...args),
    getCachedCatalog: () => getCachedCatalog(),
    getCachedCustomers: () => getCachedCustomers(),
    getCachedTaxCatalog: () => getCachedTaxCatalog(),
    cacheTaxCatalog: (...args: any[]) => cacheTaxCatalog(...args),
    queueOfflineSale: (...args: any[]) => queueOfflineSale(...args)
  }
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
    skus: [{
      id: 'sku-1',
      code: 'SKU-SAVON',
      name: 'Savon Test',
      variant_label: null,
      base_uom: 'pc',
      track_stock: 1,
      stock_quantity: 10,
      retail_price: 10,
      wholesale_price: 8,
      active: 1,
      barcodes: [{ barcode: '619000000001', is_primary: 1 }]
    }]
  }]
};

describe('PosV2 offline sale', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    queueOfflineSale.mockReset().mockResolvedValue('temp_offline_1');
    cacheCatalog.mockReset().mockResolvedValue(undefined);
    getCachedCatalog.mockReset().mockResolvedValue([]);
    getCachedCustomers.mockReset().mockResolvedValue([]);
    getCachedTaxCatalog.mockReset().mockResolvedValue(null);
    cacheTaxCatalog.mockReset().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('ignores malformed product models without a skus array', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/catalog-v2/bootstrap')) {
        return { ok: true, json: async () => ({ products: [{ id: 'broken', name: 'Broken model' }, ...catalog.products] }) } as Response;
      }
      if (url.includes('/api/register/active')) {
        return { ok: true, json: async () => ({ id: 'sess-1', session_number: 'S1' }) } as Response;
      }
      if (url.includes('/api/sync/pull')) {
        return { ok: true, json: async () => ({ products: [{ id: 'broken', name: 'Broken model' }, ...catalog.products], customers: [], open_sessions: [] }) } as Response;
      }
      if (url.includes('/api/tax/catalog')) {
        return { ok: true, json: async () => taxCatalog } as Response;
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }));

    render(<PosV2 />);
    expect(await screen.findByText('Savon Test')).toBeTruthy();
    expect(screen.queryByText('Broken model')).toBeNull();
  });

  it('shows a server-update error instead of crashing on the pre-v2 flat product payload', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/catalog-v2/bootstrap')) {
        return { ok: false, status: 404, json: async () => ({}) } as Response;
      }
      if (url.includes('/api/register/active')) {
        return { ok: false, status: 404, json: async () => ({}) } as Response;
      }
      if (url.includes('/api/sync/pull')) {
        return { ok: true, json: async () => ({ products: [{ id: 'prod-01', name: 'Legacy flat product', family_id: 'fam-1' }], customers: [] }) } as Response;
      }
      if (url.includes('/api/tax/catalog')) {
        return { ok: true, json: async () => taxCatalog } as Response;
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }));

    render(<PosV2 />);
    expect(await screen.findByText(/serveur ERP n’est pas à jour/)).toBeTruthy();
    expect(screen.queryByTestId('pos-product-card')).toBeNull();
  });

  it('queues the SKU sale when the online request loses the network', async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/catalog-v2/bootstrap')) {
        return { ok: true, json: async () => catalog } as Response;
      }
      if (url.includes('/api/register/active')) {
        return { ok: true, json: async () => ({ id: 'sess-1', session_number: 'S1' }) } as Response;
      }
      if (url.includes('/api/sync/pull')) {
        return { ok: true, json: async () => ({ ...catalog, customers: [], open_sessions: [] }) } as Response;
      }
      if (url.includes('/api/tax/catalog')) {
        return { ok: true, json: async () => taxCatalog } as Response;
      }
      if (url.includes('/api/catalog-v2/sales')) {
        throw new TypeError('Failed to fetch');
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchSpy);

    render(<PosV2 />);
    fireEvent.click(await screen.findByText('Savon Test'));
    fireEvent.change(screen.getByLabelText('Espèces'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: /Encaisser/ }));

    await waitFor(() => expect(queueOfflineSale).toHaveBeenCalledTimes(1));
    const payload = queueOfflineSale.mock.calls[0][0];
    const saleCall = fetchSpy.mock.calls.find(([input]) => String(input).includes('/api/catalog-v2/sales'));
    const onlineBody = JSON.parse((saleCall?.[1] as RequestInit).body as string);
    expect(onlineBody.client_request_id).toBeTruthy();
    expect(queueOfflineSale.mock.calls[0][1]).toBe(onlineBody.client_request_id);
    expect(payload.receipt_number).toBe('REC-DEV42-20260101-0001');
    expect(payload.items).toEqual([expect.objectContaining({ sku_id: 'sku-1', quantity: 1, unit_price: 10 })]);
    expect(payload.cash_paid).toBe(10);
    expect(payload.total_ttc).toBe(10);
    expect(payload.subtotal_ht).toBe(8.403);
    expect(payload.tva_amount).toBe(1.597);
    expect(payload.tax_snapshot.lines[0]).toMatchObject({
      net_total: 10,
      tax_total: 1.597,
      tax_profile_id: 'tp-19',
      tax_profile_code: 'SALE_19'
    });
    expect(payload.tax_snapshot.lines[0].tax_breakdown[0].rate).toBe(19);
    expect(await screen.findByText('Vente enregistrée hors-ligne')).toBeTruthy();
    expect(screen.getByText('REC-DEV42-20260101-0001')).toBeTruthy();
    expect(screen.getByText('Total HT')).toBeTruthy();
    expect(screen.getByText('8.403 DT')).toBeTruthy();
    expect(screen.getByText('1.597 DT')).toBeTruthy();
  });
});

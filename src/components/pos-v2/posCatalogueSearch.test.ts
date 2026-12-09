import { afterEach, describe, expect, it, vi } from 'vitest';
import { searchPosCatalogue } from './posCatalogueSearch.js';

const product = {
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
    stock_quantity: 4,
    stock_libre_quantity: 4,
    stock_invoice_quantity: 0,
    stock_policy: 'ALLOW_NEGATIVE',
    retail_price: 10,
    wholesale_price: 8,
    is_sellable: 1,
    active: 1,
    uoms: [{ id: 'uom-1', uom: 'pc', factor_to_base: 1, use_for_sale: 1 }],
    barcodes: [{ barcode: '619000000001', sku_uom_id: 'uom-1', is_primary: 1 }]
  }]
};

function response(body: any, ok = true): Response {
  return { ok, status: ok ? 200 : 500, json: async () => body } as Response;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('searchPosCatalogue', () => {
  it('calls the bounded catalogue endpoint and normalizes the public products', async () => {
    const fetchSpy = vi.fn(async (_input: RequestInfo | URL) => response({
      version: 1,
      products: [product],
      next_cursor: 'next-page',
      limit: 100
    }));
    vi.stubGlobal('fetch', fetchSpy);

    const result = await searchPosCatalogue('Savon');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const url = String(fetchSpy.mock.calls[0][0]);
    expect(url).toContain('/api/pos/catalogue?');
    expect(url).toContain('search=Savon');
    expect(url).toContain('limit=100');
    expect(result.next_cursor).toBe('next-page');
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0].skus[0]).toMatchObject({
      id: 'sku-1',
      product_model_id: 'model-1',
      stock_quantity: 4,
      retail_price: 10
    });
  });

  it('does not call the server for an empty term and surfaces a failed response', async () => {
    const fetchSpy = vi.fn(async () => response({}, false));
    vi.stubGlobal('fetch', fetchSpy);

    await expect(searchPosCatalogue('   ')).resolves.toEqual({ groups: [], next_cursor: null });
    expect(fetchSpy).not.toHaveBeenCalled();

    await expect(searchPosCatalogue('Savon')).rejects.toThrow('Catalogue search failed');
  });
});

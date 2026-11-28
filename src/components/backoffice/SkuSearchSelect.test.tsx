// @vitest-environment jsdom
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SkuSearchSelect } from './SkuSearchSelect.js';
import type { SkuCatalogItem } from '../../types/index.js';

const sku: SkuCatalogItem = {
  id: 'sku-1',
  product_model_id: 'model-1',
  product_name: 'Savon Liquide',
  code: 'SKU-SAVON',
  variant_label: '1 L',
  base_uom: 'L',
  stock_quantity: 12,
  min_stock: 2,
  cost_reference: 3,
  retail_price: 8,
  wholesale_price: 6,
  is_sellable: 1,
  track_stock: 1,
  item_type: 'SIMPLE',
  stock_role: 'GOODS',
  active: 1
};

const model = [{
  id: 'model-1',
  name: 'Savon Liquide',
  item_type: 'SIMPLE',
  stock_role: 'GOODS',
  active: 1,
  skus: [{ ...sku, purchase_tax_profile_id: null, uoms: [], barcodes: [] }]
}];

function response(body: any, ok = true): Response {
  return { ok, status: ok ? 200 : 500, json: async () => body } as Response;
}

describe('SkuSearchSelect', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('searches the server and returns the selected SKU without a full preload', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      return response(model);
    }));
    const onChange = vi.fn();

    render(<SkuSearchSelect value="" onChange={onChange} />);
    fireEvent.focus(screen.getByRole('combobox'));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Savon' } });

    const option = await screen.findByRole('option', { name: /Savon Liquide/i });
    expect(calls.some(url => url.includes('/api/catalog-v2/products?') && url.includes('search=Savon'))).toBe(true);
    expect(calls.some(url => url.includes('limit=10000'))).toBe(false);
    fireEvent.click(option);
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ id: 'sku-1', product_name: 'Savon Liquide' }));
  });

  it('selects the active option with Enter', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response(model)));
    const onChange = vi.fn();
    render(<SkuSearchSelect value="" onChange={onChange} />);
    const input = screen.getByRole('combobox');
    fireEvent.focus(input);
    await screen.findByRole('option', { name: /Savon Liquide/i });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ id: 'sku-1' }));
  });

  it('never shows the empty state while the request is still loading', async () => {
    let release: (value: Response) => void = () => {};
    const pending = new Promise<Response>(resolve => { release = resolve; });
    vi.stubGlobal('fetch', vi.fn(() => pending));

    render(<SkuSearchSelect value="" onChange={vi.fn()} />);
    fireEvent.focus(screen.getByRole('combobox'));
    expect(await screen.findByText('Recherche…')).toBeTruthy();
    expect(screen.queryByText(/Aucun article trouvé/i)).toBeNull();

    release(response([]));
    expect(await screen.findByText(/Aucun article trouvé/i)).toBeTruthy();
    expect(screen.queryByText('Recherche…')).toBeNull();
  });

  it('resolves an existing selection by SKU id for edit modals', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/catalog-v2/skus/sku-1')) {
        return response({
          ...sku,
          product_id: 'model-1',
          product_name: 'Savon Liquide',
          uoms: [],
          barcodes: []
        });
      }
      return response([]);
    }));

    render(<SkuSearchSelect value="sku-1" onChange={vi.fn()} />);
    await waitFor(() => {
      expect((screen.getByRole('combobox') as HTMLInputElement).value).toContain('Savon Liquide');
    });
  });
});

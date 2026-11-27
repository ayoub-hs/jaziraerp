// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { CatalogV2Tab } from './CatalogV2Tab.js';

const product = {
  id: 'prod-page-1',
  name: 'Produit Paginé',
  item_type: 'SIMPLE',
  stock_role: 'GOODS',
  active: 1,
  skus: [{
    id: 'sku-page-1',
    code: 'SKU-PAGE-1',
    name: 'Produit Paginé',
    base_uom: 'pc',
    track_stock: 1,
    stock_quantity: 10,
    retail_price: 5,
    wholesale_price: 4,
    cost_reference: 2,
    active: 1
  }]
};

describe('CatalogV2Tab pagination', () => {
  beforeEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('requests the first 50 rows instead of the full catalogue', async () => {
    const fetchSpy = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => [product]
    }));
    vi.stubGlobal('fetch', fetchSpy as any);

    render(<CatalogV2Tab isAdmin={false} />);
    await waitFor(() => expect(screen.getByText('Produit Paginé')).toBeTruthy());
    const url = String((fetchSpy.mock.calls[0] as any)[0]);
    expect(url).toContain('/api/catalog-v2/products?');
    expect(url).toContain('limit=50');
    expect(url).toContain('offset=0');
    expect(screen.queryByText('Aucun produit v2.')).toBeNull();
  });
});

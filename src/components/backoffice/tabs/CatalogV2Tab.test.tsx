// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent, within } from '@testing-library/react';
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
    await waitFor(() => expect(within(screen.getByTestId('catalogue-table')).getByText('Produit Paginé')).toBeTruthy());
    const url = String((fetchSpy.mock.calls[0] as any)[0]);
    expect(url).toContain('/api/catalog-v2/products?');
    expect(url).toContain('limit=50');
    expect(url).toContain('offset=0');
    expect(screen.queryByText('Aucun produit v2.')).toBeNull();
  });

  it('edits the lot and serial tracking flags from the SKU row', async () => {
    let putBody: any = null;
    const fetchSpy = vi.fn(async (url: string, options?: any) => {
      if (options?.method === 'PUT') {
        putBody = JSON.parse(options.body);
        return {
          ok: true,
          status: 200,
          json: async () => ({ ...product.skus[0], track_serials: 1 })
        };
      }
      return { ok: true, status: 200, json: async () => [product] };
    });
    vi.stubGlobal('fetch', fetchSpy as any);

    render(<CatalogV2Tab isAdmin={true} />);
    await waitFor(() => expect(within(screen.getByTestId('catalogue-table')).getByText('Produit Paginé')).toBeTruthy());
    fireEvent.click(within(screen.getByTestId('catalogue-table')).getByLabelText('Modifier SKU-PAGE-1'));

    expect(await screen.findByRole('heading', { name: /Modifier SKU-PAGE-1/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Suivre les séries / IMEI' }));
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(putBody).not.toBeNull());
    expect(putBody).toMatchObject({
      track_stock: 1,
      track_lots: 0,
      track_serials: 1
    });
    expect(String((fetchSpy.mock.calls.find(([url]) => String(url).includes('/api/catalog-v2/skus/')) || [])[0]))
      .toContain('/api/catalog-v2/skus/sku-page-1');
  });

  it('selects SKU rows and opens the bulk editor', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => [product]
    })) as any);
    render(<CatalogV2Tab isAdmin={true} />);
    await waitFor(() => expect(within(screen.getByTestId('catalogue-table')).getByText('SKU-PAGE-1')).toBeTruthy());

    fireEvent.click(within(screen.getByTestId('catalogue-table')).getByLabelText('Sélectionner SKU-PAGE-1'));
    expect(screen.getByText('1 SKU sélectionné(s)')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Modifier la sélection/ }));
    expect(await screen.findByText('Modifier 1 SKU')).toBeTruthy();
  });
});

// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StockLocationsPanel } from './StockLocationsPanel.js';

const locations = [
  { id: 'loc-main', name: 'Magasin', type: 'STORE', parent_id: null, active: 1, created_at: '' },
  { id: 'loc-van', name: 'Camion Sfax', type: 'VAN', parent_id: 'loc-main', active: 1, created_at: '' }
];

const stockRows = [
  {
    location_id: 'loc-main',
    location_name: 'Magasin',
    location_type: 'STORE',
    lot_id: 'lot-default',
    lot_code: 'DEFAULT',
    is_default_lot: 1,
    expiry_date: null,
    qty: 10,
    value: 20,
    invoice_qty: 10,
    libre_qty: 0
  }
];

const productModel = {
  id: 'model-transfer',
  name: 'Produit Transférable',
  item_type: 'SIMPLE',
  stock_role: 'GOODS',
  active: 1,
  skus: [{
    id: 'sku-plain',
    code: 'SKU-PLAIN',
    name: 'Produit Transférable',
    base_uom: 'pc',
    track_stock: 1,
    track_lots: 0,
    is_sellable: 1,
    retail_price: 5,
    wholesale_price: 4,
    cost_reference: 2,
    stock_quantity: 10,
    active: 1,
    uoms: [],
    barcodes: []
  }]
};

function json(body: any, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

afterEach(() => vi.unstubAllGlobals());

describe('StockLocationsPanel', () => {
  it('lists locations and creates one', async () => {
    const fetchMock = vi.fn(async (url: string, options?: any) => {
      if (url.startsWith('/api/inventory/locations') && !options?.method) return json(locations);
      if (url === '/api/inventory/locations' && options?.method === 'POST') {
        return json({ id: 'loc-market', name: 'Marché centre', type: 'MARKET', active: 1 }, 201);
      }
      return json({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock as any);

    render(<StockLocationsPanel isOpen onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getAllByText('Camion Sfax').length).toBeGreaterThan(0));
    expect(screen.getAllByText('Camionnette').length).toBeGreaterThan(0);

    fireEvent.change(screen.getByLabelText('Nom du nouvel emplacement'), {
      target: { value: 'Marché centre' }
    });
    fireEvent.change(screen.getByLabelText('Type du nouvel emplacement'), {
      target: { value: 'MARKET' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Créer/ }));

    await waitFor(() => {
      const post = fetchMock.mock.calls.find(
        ([url, options]: any[]) => url === '/api/inventory/locations' && options?.method === 'POST'
      );
      expect(post).toBeTruthy();
      expect(JSON.parse((post as any)[1].body)).toMatchObject({
        name: 'Marché centre',
        type: 'MARKET',
        parent_id: null
      });
    });
  });

  it('transfers stock from the source location with the selected origin', async () => {
    const fetchMock = vi.fn(async (url: string, options?: any) => {
      if (url.startsWith('/api/inventory/locations') && !options?.method) return json(locations);
      if (url.startsWith('/api/inventory/stock-by-location')) return json(stockRows);
      if (url.startsWith('/api/catalog-v2/products')) return json([productModel]);
      if (url === '/api/inventory/transfers' && options?.method === 'POST') {
        return json({ transfer_id: 't1' }, 201);
      }
      return json({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock as any);

    render(<StockLocationsPanel isOpen onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getAllByText('Camion Sfax').length).toBeGreaterThan(0));

    const skuInput = screen.getByLabelText('Article à transférer');
    fireEvent.focus(skuInput);
    const option = await screen.findByRole('option', { name: /Produit Transférable/ });
    fireEvent.click(option);

    await waitFor(() => {
      expect(screen.getByText(/Disponible à la source/).textContent).toContain('10');
    });

    fireEvent.change(screen.getByLabelText('Quantité à transférer'), { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: /Transférer/ }));

    await waitFor(() => {
      const post = fetchMock.mock.calls.find(
        ([url, options]: any[]) => url === '/api/inventory/transfers' && options?.method === 'POST'
      );
      expect(post).toBeTruthy();
      const body = JSON.parse((post as any)[1].body);
      expect(body).toMatchObject({
        sku_id: 'sku-plain',
        from_location_id: 'loc-main',
        to_location_id: 'loc-van',
        qty_base: 4,
        stock_origin: 'INVOICE'
      });
      expect(body.lot_id).toBeUndefined();
      expect(String(body.idempotency_key)).toMatch(/^ui-transfer-/);
    });
  });
});

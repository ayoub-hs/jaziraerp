// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ReservationsPanel } from './ReservationsPanel.js';

const model = {
  id: 'model-res',
  name: 'Article réservé',
  item_type: 'SIMPLE',
  stock_role: 'GOODS',
  active: 1,
  skus: [{
    id: 'sku-res',
    code: 'SKU-RES',
    name: 'Article réservé',
    base_uom: 'pc',
    track_stock: 1,
    track_lots: 0,
    is_sellable: 1,
    retail_price: 10,
    wholesale_price: 8,
    cost_reference: 5,
    stock_quantity: 10,
    active: 1,
    uoms: [],
    barcodes: []
  }]
};

const activeRow = {
  id: 'res-1',
  reservation_number: 'RES-20261211-0001',
  sku_id: 'sku-res',
  sku_code: 'SKU-RES',
  sku_name: 'Article réservé',
  variant_label: null,
  product_name: 'Article réservé',
  location_id: 'loc-main',
  location_name: 'Magasin',
  lot_id: null,
  lot_code: null,
  qty_base: 4,
  status: 'ACTIVE',
  expires_at: null,
  notes: 'Client Amine',
  created_at: '2026-12-11T09:00:00.000Z'
};

function json(body: any, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

afterEach(() => vi.unstubAllGlobals());

describe('ReservationsPanel', () => {
  it('shows ATP and creates a reservation', async () => {
    const fetchMock = vi.fn(async (url: string, options?: any) => {
      if (url === '/api/inventory/locations') return json([{ id: 'loc-main', name: 'Magasin', active: 1 }]);
      if (url.startsWith('/api/inventory/reservations?') && !options?.method) return json([]);
      if (url.startsWith('/api/inventory/stock-by-location')) return json([]);
      if (url.startsWith('/api/inventory/availability')) {
        return json({ stock_qty: 10, reserved_qty: 0, available_qty: 10 });
      }
      if (url.startsWith('/api/catalog-v2/products')) return json([model]);
      if (url === '/api/inventory/reservations' && options?.method === 'POST') {
        return json({ ...activeRow, reservation_number: 'RES-20261211-0002' }, 201);
      }
      return json({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock as any);

    render(<ReservationsPanel isOpen onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('Magasin')).toBeTruthy());

    fireEvent.focus(screen.getByRole('combobox', { name: 'Article à réserver' }));
    const option = await screen.findByRole('option', { name: /Article réservé/ });
    fireEvent.click(option);
    await waitFor(() => expect(screen.getByText(/disponible 10/)).toBeTruthy());

    fireEvent.change(screen.getByLabelText('Quantité à réserver'), { target: { value: '4' } });
    fireEvent.change(screen.getByPlaceholderText(/Client Amine/), { target: { value: 'Client test' } });
    fireEvent.click(screen.getByRole('button', { name: /^Réserver$/ }));

    await waitFor(() => {
      const post = fetchMock.mock.calls.find(
        ([url, options]: any[]) => url === '/api/inventory/reservations' && options?.method === 'POST'
      );
      expect(post).toBeTruthy();
      expect(JSON.parse((post as any)[1].body)).toMatchObject({
        sku_id: 'sku-res',
        location_id: 'loc-main',
        lot_id: null,
        qty_base: 4,
        notes: 'Client test'
      });
    });
    await waitFor(() => expect(screen.getByText(/RES-20261211-0002 créée/)).toBeTruthy());
  });

  it('cancels an active hold and shows all reservations', async () => {
    const fetchMock = vi.fn(async (url: string, options?: any) => {
      if (url === '/api/inventory/locations') return json([{ id: 'loc-main', name: 'Magasin', active: 1 }]);
      if (url.startsWith('/api/inventory/reservations?') && !options?.method) return json([activeRow]);
      if (url === '/api/inventory/reservations/res-1/cancel' && options?.method === 'POST') {
        return json({ ...activeRow, status: 'CANCELLED' });
      }
      return json({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock as any);

    render(<ReservationsPanel isOpen onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('RES-20261211-0001')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /Annuler/ }));

    await waitFor(() => {
      const post = fetchMock.mock.calls.find(
        ([url, options]: any[]) => String(url).endsWith('/cancel') && options?.method === 'POST'
      );
      expect(post).toBeTruthy();
    });

    fireEvent.click(screen.getByLabelText(/Tout afficher/));
    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes('limit=100'))).toBe(true);
    });
  });
});

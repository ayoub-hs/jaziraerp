// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StocktakePanel } from './StocktakePanel.js';

const baseLine: any = {
  id: 'line-1',
  sku_id: 'sku-count',
  sku_code: 'SKU-COUNT',
  sku_name: 'Article compté',
  variant_label: null,
  track_lots: 0,
  lot_id: 'lot-default',
  lot_code: 'DEFAULT',
  expiry_date: null,
  is_default_lot: 1,
  expected_qty: 10,
  invoice_qty: 10,
  libre_qty: 0,
  cost: 2,
  counted_qty: null,
  variance_qty: null,
  posted_variance_qty: null
};

const draft = {
  id: 'st-1',
  stocktake_number: 'INV-20261210-0001',
  location_id: 'loc-main',
  location_name: 'Magasin',
  location_type: 'STORE',
  status: 'DRAFT',
  notes: null,
  created_at: '2026-12-10T10:00:00.000Z',
  finalized_at: null,
  line_count: 1,
  counted_count: 0,
  lines: [baseLine]
};

function json(body: any, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

afterEach(() => vi.unstubAllGlobals());

describe('StocktakePanel', () => {
  it('creates, counts and finalizes a stocktake', async () => {
    let counted = draft;
    const fetchMock = vi.fn(async (url: string, options?: any) => {
      if (url === '/api/inventory/locations') return json([{ id: 'loc-main', name: 'Magasin', type: 'STORE', active: 1 }]);
      if (url === '/api/inventory/stocktakes' && !options?.method) return json([]);
      if (url === '/api/inventory/stocktakes' && options?.method === 'POST') return json(draft, 201);
      if (url === '/api/inventory/stocktakes/st-1' && !options?.method) return json(counted);
      if (url === '/api/inventory/stocktakes/st-1/counts' && options?.method === 'PUT') {
        counted = {
          ...draft,
          counted_count: 1,
          lines: [{ ...baseLine, counted_qty: 8, variance_qty: -2 }]
        };
        return json(counted);
      }
      if (url === '/api/inventory/stocktakes/st-1/finalize' && options?.method === 'POST') {
        const finalized = { ...counted, status: 'FINALIZED', finalized_at: '2026-12-10T11:00:00.000Z' };
        return json({
          stocktake: {
            ...finalized,
            lines: [{ ...baseLine, counted_qty: 8, variance_qty: -2, posted_variance_qty: -2 }]
          },
          posted: [{ sku_id: 'sku-count', delta: -2, origin: 'INVOICE', adjustment_id: 'adj-1' }]
        });
      }
      return json({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock as any);

    render(<StocktakePanel isOpen onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('Magasin')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: /Démarrer/ }));
    await waitFor(() => expect(screen.getByText('INV-20261210-0001')).toBeTruthy());
    expect(screen.getByText('Article compté')).toBeTruthy();

    const createCall = fetchMock.mock.calls.find(
      ([url, options]: any[]) => url === '/api/inventory/stocktakes' && options?.method === 'POST'
    );
    expect(JSON.parse((createCall as any)[1].body)).toEqual({ location_id: 'loc-main', notes: null, include_empty: false });

    fireEvent.change(screen.getByLabelText('Quantité comptée SKU-COUNT'), { target: { value: '8' } });
    fireEvent.click(screen.getByRole('button', { name: /Enregistrer les comptages/ }));
    await waitFor(() => {
      const put = fetchMock.mock.calls.find(
        ([url, options]: any[]) => String(url).endsWith('/counts') && options?.method === 'PUT'
      );
      expect(JSON.parse((put as any)[1].body)).toEqual({
        counts: [{ line_id: 'line-1', counted_qty: 8 }]
      });
    });

    fireEvent.click(screen.getByRole('button', { name: /Clôturer l’inventaire/ }));
    fireEvent.click(screen.getByRole('button', { name: /Confirmer la clôture/ }));
    await waitFor(() => expect(screen.getByText(/1 ajustement\(s\) de stock/)).toBeTruthy());
    expect(screen.getByText('Clôturé')).toBeTruthy();
  });

  it('keeps a finalized stocktake read-only', async () => {
    const fetchMock = vi.fn(async (url: string, options?: any) => {
      if (url === '/api/inventory/locations') return json([{ id: 'loc-main', name: 'Magasin', type: 'STORE', active: 1 }]);
      if (url === '/api/inventory/stocktakes' && !options?.method) return json([{ ...draft, line_count: 1, counted_count: 0 }]);
      if (url === '/api/inventory/stocktakes/st-1' && !options?.method) return json({ ...draft, status: 'FINALIZED', counted_count: 1 });
      if (url === '/api/inventory/stocktakes/st-1/finalize') {
        return json({ error: 'Clôture impossible.', code: 'STOCKTAKE_INCOMPLETE' }, 422);
      }
      return json({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock as any);

    render(<StocktakePanel isOpen onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('INV-20261210-0001')).toBeTruthy());
    // A finalized stocktake is read-only: no finalize button is offered.
    fireEvent.click(screen.getByRole('button', { name: 'Ouvrir' }));
    await waitFor(() => expect(screen.getByLabelText('Quantité comptée SKU-COUNT')).toBeTruthy());
    expect((screen.getByLabelText('Quantité comptée SKU-COUNT') as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: /Clôturer l’inventaire/ })).toBeNull();
  });
});

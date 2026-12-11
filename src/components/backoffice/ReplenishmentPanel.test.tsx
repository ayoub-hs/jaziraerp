// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ReplenishmentPanel } from './ReplenishmentPanel.js';

const body = {
  from: '2026-11-11',
  to: '2026-12-11',
  days: 30,
  coverage_days: 15,
  summary: { count: 1, stockouts: 0, suggested_qty: 13, suggested_value: 39 },
  rows: [{
    sku_id: 'sku-low',
    sku_code: 'SKU-LOW',
    sku_name: 'Article bas',
    variant_label: '1 L',
    product_name: 'Article bas',
    stock_qty: 2,
    invoice_qty: 2,
    libre_qty: 0,
    min_stock: 5,
    sold_qty: 30,
    daily_velocity: 1,
    days_of_cover: 2,
    suggested_qty: 13,
    cost_reference: 3,
    suggested_value: 39,
    last_purchase_date: '2026-12-01T00:00:00.000Z',
    supplier_name: 'Fournisseur Réappro'
  }]
};

function json(data: any) {
  return { ok: true, status: 200, json: async () => data };
}

afterEach(() => vi.unstubAllGlobals());

describe('ReplenishmentPanel', () => {
  it('renders suggestions and reloads when the lookback changes', async () => {
    const fetchMock = vi.fn(async (_url: string) => json(body));
    vi.stubGlobal('fetch', fetchMock as any);

    render(<ReplenishmentPanel />);
    await waitFor(() => expect(screen.getByText(/Article bas/)).toBeTruthy());
    expect(screen.getAllByText('13').length).toBeGreaterThan(0);
    expect(screen.getAllByText('39.000 DT').length).toBeGreaterThan(0);
    expect(screen.getByText('2 j')).toBeTruthy();
    expect(screen.getByText(/Fournisseur Réappro/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Période d'analyse"), { target: { value: '7' } });
    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes('days=7'))).toBe(true);
    });
  });
});

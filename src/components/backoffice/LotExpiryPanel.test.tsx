// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LotExpiryPanel } from './LotExpiryPanel.js';

const lot = {
  lot_id: 'lot-1',
  lot_code: 'LOT-10J',
  expiry_date: '2026-12-20',
  status: 'AVAILABLE',
  sku_id: 'sku-yaourt',
  sku_code: 'SKU-YAOURT',
  sku_name: 'Yaourt fraise',
  variant_label: null,
  product_name: 'Yaourt fraise',
  qty: 10,
  value: 20,
  days_to_expiry: 10
};

const expiryBody = {
  today: '2026-12-10',
  horizon: '2027-01-09',
  days: 30,
  include_expired: false,
  summary: {
    lots: 1,
    expired_lots: 0,
    expired_value: 0,
    within_7_days: 0,
    within_30_days: 1,
    total_value: 20
  },
  lots: [lot]
};

afterEach(() => vi.unstubAllGlobals());

describe('LotExpiryPanel', () => {
  it('lists expiring lots and opens the recall trace', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith('/api/reports/lot-expiry')) {
        return { ok: true, status: 200, json: async () => expiryBody };
      }
      if (url.startsWith('/api/reports/lot-recall')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            lot: { ...lot, remaining_qty: 8, remaining_value: 16 },
            summary: { purchased_qty: 10, sold_qty: 2, refunded_qty: 0, remaining_qty: 8, customers: 1 },
            purchases: [{
              purchase_id: 'p1',
              purchase_number: 'ACH-1',
              date: '2026-12-01',
              supplier_name: 'Fournisseur Rapport',
              qty_base: 10
            }],
            sales: [{
              sale_id: 's1',
              receipt_number: 'REC-1',
              date: '2026-12-05',
              customer_name: 'Amine Client',
              customer_phone: '+216 98 111 222',
              qty_base: 2,
              quantity_refunded: 0
            }]
          })
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    vi.stubGlobal('fetch', fetchMock as any);

    render(<LotExpiryPanel />);
    await waitFor(() => expect(screen.getByText('Yaourt fraise')).toBeTruthy());
    expect(screen.getByText('LOT-10J')).toBeTruthy();
    expect(screen.getByText('J-10')).toBeTruthy();
    expect(screen.getAllByText(/20\.000/).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: /Voir/ }));
    await waitFor(() => expect(screen.getByText('Traçabilité — lot LOT-10J')).toBeTruthy());
    expect(screen.getByText('ACH-1')).toBeTruthy();
    expect(screen.getByText('REC-1')).toBeTruthy();
    expect(screen.getByText('Amine Client')).toBeTruthy();
    expect(screen.getByText('+216 98 111 222')).toBeTruthy();
  });

  it('requests expired lots when the option is checked', async () => {
    const fetchMock = vi.fn(async (_url: string) => ({
      ok: true,
      status: 200,
      json: async () => ({ ...expiryBody, include_expired: true })
    }));
    vi.stubGlobal('fetch', fetchMock as any);

    render(<LotExpiryPanel />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    fireEvent.click(screen.getByLabelText('Inclure les lots périmés'));

    await waitFor(() => {
      const urls = fetchMock.mock.calls.map(([url]) => String(url));
      expect(urls.some(url => url.includes('include_expired=1'))).toBe(true);
    });
  });
});

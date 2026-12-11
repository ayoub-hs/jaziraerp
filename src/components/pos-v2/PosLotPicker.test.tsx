// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PosLotPicker } from './PosLotPicker.js';

const sku = {
  id: 'sku-lot',
  name: 'Yaourt',
  retail_price: 2.5
} as any;

function response(body: any): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PosLotPicker', () => {
  it('preselects the first FEFO lot and returns the chosen lot', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response([
      { id: 'lot-1', sku_id: 'sku-lot', lot_code: 'LOT-A', expiry_date: '2027-01-01', status: 'AVAILABLE', qty_base: 3 },
      { id: 'lot-2', sku_id: 'sku-lot', lot_code: 'LOT-B', expiry_date: '2027-02-01', status: 'AVAILABLE', qty_base: 5 }
    ])));
    const onSelect = vi.fn();
    render(<PosLotPicker sku={sku} onSelect={onSelect} onCancel={vi.fn()} />);

    await waitFor(() => expect(screen.getByText('LOT-A')).toBeTruthy());
    expect(screen.getByText(/FEFO/)).toBeTruthy();
    fireEvent.click(screen.getByText('LOT-B'));
    fireEvent.click(screen.getByRole('button', { name: /Utiliser ce lot/ }));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'lot-2', lot_code: 'LOT-B' }));
  });

  it('hides expired lots and explains why nothing can be sold', async () => {
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    vi.stubGlobal('fetch', vi.fn(async () => response([
      { id: 'lot-old', sku_id: 'sku-lot', lot_code: 'LOT-OLD', expiry_date: yesterday, status: 'AVAILABLE', qty_base: 4 }
    ])));
    render(<PosLotPicker sku={sku} onSelect={vi.fn()} onCancel={vi.fn()} />);
    await waitFor(() => expect(screen.getByText(/Tous les lots en stock sont périmés/)).toBeTruthy());
    expect(screen.queryByText('LOT-OLD')).toBeNull();
    expect((screen.getByRole('button', { name: /Utiliser ce lot/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('explains when no lot has stock', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response([
      { id: 'lot-1', sku_id: 'sku-lot', lot_code: 'LOT-A', expiry_date: null, status: 'AVAILABLE', qty_base: 0 }
    ])));
    render(<PosLotPicker sku={sku} onSelect={vi.fn()} onCancel={vi.fn()} />);
    await waitFor(() => expect(screen.getByText(/Aucun lot disponible avec du stock/)).toBeTruthy());
  });
});

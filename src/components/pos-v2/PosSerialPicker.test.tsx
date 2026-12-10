// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PosSerialPicker } from './PosSerialPicker.js';

const sku = { id: 'sku-serial', name: 'Téléphone' } as any;
const response = (body: any): Response => ({ ok: true, status: 200, json: async () => body } as Response);

afterEach(() => vi.unstubAllGlobals());

describe('PosSerialPicker', () => {
  it('lists in-stock serials and returns the chosen one', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response([
      { id: 's1', sku_id: 'sku-serial', serial_number: 'SN-1', status: 'IN_STOCK', warranty_until: '2027-01-01' },
      { id: 's2', sku_id: 'sku-serial', serial_number: 'SN-2', status: 'IN_STOCK', warranty_until: null }
    ])));
    const onSelect = vi.fn();
    render(<PosSerialPicker sku={sku} onSelect={onSelect} onCancel={vi.fn()} />);

    await waitFor(() => expect(screen.getByText('SN-1')).toBeTruthy());
    fireEvent.click(screen.getByText('SN-2'));
    fireEvent.click(screen.getByRole('button', { name: /Utiliser cette série/ }));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 's2', serial_number: 'SN-2' }));
  });

  it('explains when no serial is in stock', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response([])));
    render(<PosSerialPicker sku={sku} onSelect={vi.fn()} onCancel={vi.fn()} />);
    await waitFor(() => expect(screen.getByText(/Aucun numéro de série en stock/)).toBeTruthy());
  });
});

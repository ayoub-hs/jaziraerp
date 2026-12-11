// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BulkPriceModal } from './BulkPriceModal.js';

function json(body: any, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body
  } as Response;
}

const rows = [
  { id: 'sku-1', code: 'SKU-1', name: 'Javel 1L', retail_price: 10, wholesale_price: 8 },
  { id: 'sku-2', code: 'SKU-2', name: 'Javel 5L', retail_price: 20, wholesale_price: 16 }
];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('BulkPriceModal', () => {
  it('previews then applies a bulk retail price with a reason', async () => {
    const fetchMock = vi.fn(async (url: string, options?: any) => {
      if (url === '/api/catalog-v2/bulk-price/preview') {
        return json({ count: 2, retail_price: 12.5, wholesale_price: null, rows });
      }
      if (url === '/api/catalog-v2/bulk-price/apply') {
        return json({ batch_id: 'batch-1', count: 2, changed: [{ sku_id: 'sku-1' }, { sku_id: 'sku-2' }] });
      }
      return json({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    const onApplied = vi.fn();
    const onClose = vi.fn();

    render(<BulkPriceModal skuIds={['sku-1', 'sku-2']} onClose={onClose} onApplied={onApplied} />);
    fireEvent.change(screen.getByLabelText('Nouveau prix détail'), { target: { value: '12,5' } });
    fireEvent.click(screen.getByRole('button', { name: /Aperçu/ }));

    await waitFor(() => expect(screen.getByText(/2 SKU · 2 prix modifié/)).toBeTruthy());
    expect(screen.getByText(/10\.000 DT → 12\.500 DT/)).toBeTruthy();
    const previewCall = fetchMock.mock.calls.find(([url]) => url === '/api/catalog-v2/bulk-price/preview');
    expect(JSON.parse((previewCall as any)[1].body)).toEqual({
      sku_ids: ['sku-1', 'sku-2'],
      retail_price: 12.5
    });

    fireEvent.change(screen.getByLabelText('Motif du changement de prix'), { target: { value: 'Hausse fournisseur' } });
    fireEvent.click(screen.getByRole('button', { name: /Appliquer/ }));

    await waitFor(() => expect(onApplied).toHaveBeenCalled());
    const applyCall = fetchMock.mock.calls.find(([url]) => url === '/api/catalog-v2/bulk-price/apply');
    expect(JSON.parse((applyCall as any)[1].body)).toEqual({
      sku_ids: ['sku-1', 'sku-2'],
      retail_price: 12.5,
      reason: 'Hausse fournisseur'
    });
    await waitFor(() => expect(screen.getByText(/2 SKU mis à jour/)).toBeTruthy());
  });

  it('disables apply when the preview changes nothing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({
      count: 2,
      retail_price: 10,
      wholesale_price: null,
      rows: rows.map(row => ({ ...row, retail_price: 10 }))
    })));
    render(<BulkPriceModal skuIds={['sku-1', 'sku-2']} onClose={vi.fn()} onApplied={vi.fn()} />);

    fireEvent.change(screen.getByLabelText('Nouveau prix détail'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: /Aperçu/ }));

    await waitFor(() => expect(screen.getByText(/2 SKU · 0 prix modifié/)).toBeTruthy());
    expect(screen.getByText(/Aucun changement/)).toBeTruthy();
    expect((screen.getByRole('button', { name: /Appliquer/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('requires at least one price and shows a server refusal', async () => {
    const fetchMock = vi.fn(async () => json({ error: 'sku_ids est obligatoire.' }, 400));
    vi.stubGlobal('fetch', fetchMock);
    render(<BulkPriceModal skuIds={['sku-1']} onClose={vi.fn()} onApplied={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: /Aperçu/ }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('au moins un prix'));
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Nouveau prix gros'), { target: { value: '9' } });
    fireEvent.click(screen.getByRole('button', { name: /Aperçu/ }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('sku_ids est obligatoire'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

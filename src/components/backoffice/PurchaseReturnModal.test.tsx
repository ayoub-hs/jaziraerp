// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PurchaseReturnModal } from './PurchaseReturnModal.js';

const purchase = {
  id: 'purchase-1',
  purchase_number: 'ACH-1',
  supplier_name: 'Fournisseur test',
  total_amount: 800,
  date: '2026-12-01',
  has_invoice: 0,
  items: [{
    id: 'item-1',
    item_name: 'Téléphone',
    quantity: 2,
    unit_cost: 400,
    line_total_ttc: 800,
    returnable_quantity: 2
  }],
  serials: [
    { id: 'serial-1', purchase_item_id: 'item-1', serial_number: '356789012345678', status: 'IN_STOCK' },
    { id: 'serial-2', purchase_item_id: 'item-1', serial_number: '356789012345679', status: 'IN_STOCK' }
  ]
};

function json(body: any, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

afterEach(() => vi.unstubAllGlobals());

describe('PurchaseReturnModal serial selection', () => {
  it('requires one serial per returned unit and sends the selection', async () => {
    const fetchMock = vi.fn(async (url: string, options?: any) => {
      if (url === '/api/purchases/purchase-1' && !options?.method) return json(purchase);
      if (url === '/api/purchases/purchase-1/returns' && options?.method === 'POST') {
        return json({
          return: { id: 'ret-1', return_number: 'RET-1', total_ttc: 400, is_fiscal: 0, debt_reduced: 400, credit_added: 0 }
        }, 201);
      }
      return json({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock as any);

    render(<PurchaseReturnModal isOpen purchaseId="purchase-1" onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('356789012345678')).toBeTruthy());

    fireEvent.change(screen.getByLabelText('Quantité à retourner Téléphone'), { target: { value: '1' } });
    fireEvent.change(screen.getByPlaceholderText(/Marchandise endommagée/), { target: { value: 'Retour test' } });
    fireEvent.click(screen.getByRole('button', { name: /Créer l’avoir fournisseur/ }));

    await waitFor(() => {
      expect(screen.getByText(/Sélectionnez 1 série\(s\)/)).toBeTruthy();
    });
    const blocked = fetchMock.mock.calls.filter(
      ([url, options]: any[]) => url.endsWith('/returns') && options?.method === 'POST'
    );
    expect(blocked).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: '356789012345678' }));
    fireEvent.click(screen.getByRole('button', { name: /Créer l’avoir fournisseur/ }));

    await waitFor(() => {
      const post = fetchMock.mock.calls.find(
        ([url, options]: any[]) => url.endsWith('/returns') && options?.method === 'POST'
      );
      expect(post).toBeTruthy();
      const body = JSON.parse((post as any)[1].body);
      expect(body.items[0]).toMatchObject({
        purchase_item_id: 'item-1',
        quantity: 1,
        serial_ids: ['serial-1']
      });
    });
  });

  it('selects at most the requested quantity', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (
      url === '/api/purchases/purchase-1' ? json(purchase) : json({}, 404)
    )) as any);

    render(<PurchaseReturnModal isOpen purchaseId="purchase-1" onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('356789012345678')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Quantité à retourner Téléphone'), { target: { value: '1' } });

    fireEvent.click(screen.getByRole('button', { name: '356789012345678' }));
    fireEvent.click(screen.getByRole('button', { name: '356789012345679' }));
    const first = screen.getByRole('button', { name: '356789012345678' });
    const second = screen.getByRole('button', { name: '356789012345679' });
    expect(first.getAttribute('aria-pressed')).toBe('true');
    expect(second.getAttribute('aria-pressed')).toBe('false');
  });
});

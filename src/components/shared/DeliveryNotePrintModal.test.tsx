// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { DeliveryNotePrintModal } from './DeliveryNotePrintModal.js';

const fakeSale = {
  id: 'sale-test-bl',
  receipt_number: 'REC-20261010-0001',
  date: '2026-10-10T10:00:00.000Z',
  customer_id: 'cust-1',
  customer_name: 'Ste Sfax Distribution',
  customer_address: 'Route de Tunis Km 5',
  customer_phone: '74123456',
  subtotal_ht: 84.034,
  tva_rate: 0.19,
  tva_amount: 15.966,
  total_ttc: 100.000,
  total_discount: 0,
  cash_paid: 100.000,
  wallet_paid: 0,
  credit_amount: 0,
  status: 'COMPLETED',
  items: [{
    id: 'item-1',
    description: 'Javel 5L',
    quantity: 10,
    unit_price: 10.000,
    pack_multiplier: 1,
    total_line: 100.000
  }],
  delivery_note: {
    id: 'bl-123',
    sale_id: 'sale-test-bl',
    number: 'BL-20261010-0042',
    created_at: '2026-10-10T10:00:00.000Z'
  }
};

const existingNote = fakeSale.delivery_note;

function saleResponse(withNote: boolean) {
  return { ...fakeSale, delivery_note: withNote ? existingNote : null };
}

function installFetch(options: {
  noteOnGet?: boolean;
  onCreate?: () => { ok: boolean; status?: number; body?: any };
} = {}) {
  const calls: Array<{ url: string; method?: string }> = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const urlStr = String(url);
    calls.push({ url: urlStr, method: init?.method });
    if (urlStr.endsWith('/api/sales/sale-test-bl') && (init?.method || 'GET') === 'GET') {
      return { ok: true, status: 200, json: async () => saleResponse(Boolean(options.noteOnGet)) } as Response;
    }
    if (urlStr.endsWith('/api/sales/sale-test-bl/delivery-note')) {
      if (init?.method === 'POST') {
        const result = options.onCreate?.() || { ok: true };
        return {
          ok: result.ok,
          status: result.status || (result.ok ? 201 : 500),
          json: async () => result.body || {
            id: 'bl-new-1',
            sale_id: 'sale-test-bl',
            number: 'BL-20261010-0099',
            created_at: '2026-10-10T12:00:00.000Z'
          }
        } as Response;
      }
      return options.noteOnGet
        ? { ok: true, status: 200, json: async () => existingNote } as Response
        : { ok: false, status: 404, json: async () => ({ error: 'Delivery note not found' }) } as Response;
    }
    return { ok: false, status: 404, json: async () => ({}) } as Response;
  });
  return calls;
}

describe('DeliveryNotePrintModal — explicit BL creation', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('renders an existing BL without POSTing', async () => {
    const calls = installFetch({ noteOnGet: true });
    render(<DeliveryNotePrintModal isOpen onClose={vi.fn()} saleId="sale-test-bl" />);

    await waitFor(() => expect(screen.getByText('BL-20261010-0042')).toBeTruthy());
    expect(screen.getByText('BON DE LIVRAISON')).toBeTruthy();
    expect(screen.getByText('Ste Sfax Distribution')).toBeTruthy();
    expect(screen.getByText('Javel 5L')).toBeTruthy();
    expect(screen.getByText(/Signature et cachet du transporteur \/ livreur/i)).toBeTruthy();
    expect(screen.getByText(/Signature et cachet du client \/ réceptionnaire/i)).toBeTruthy();
    expect(calls.some(call => call.method === 'POST')).toBe(false);
  });

  it('opens a draft without a number or POST, then creates one only on the button', async () => {
    const calls = installFetch();
    render(<DeliveryNotePrintModal isOpen onClose={vi.fn()} saleId="sale-test-bl" />);

    await waitFor(() => expect(screen.getByText(/Aucun BL émis/i)).toBeTruthy());
    expect(screen.queryByText(/BL-2026/)).toBeNull();
    expect(screen.getByRole('button', { name: /Imprimer Bon de Livraison/i })).toHaveProperty('disabled', true);
    expect(calls.some(call => call.method === 'POST')).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: /Créer le bon de livraison/i }));

    await waitFor(() => expect(screen.getByText('BL-20261010-0099')).toBeTruthy());
    expect(calls.filter(call => call.method === 'POST')).toHaveLength(1);
    expect(screen.getByRole('button', { name: /Imprimer Bon de Livraison/i })).toHaveProperty('disabled', false);
  });

  it('does not create a number when POST fails, and retries explicitly', async () => {
    let createAttempts = 0;
    installFetch({
      onCreate: () => {
        createAttempts += 1;
        return createAttempts === 1
          ? { ok: false, status: 500, body: { error: 'Erreur serveur' } }
          : { ok: true };
      }
    });
    render(<DeliveryNotePrintModal isOpen onClose={vi.fn()} saleId="sale-test-bl" />);

    await waitFor(() => expect(screen.getByText(/Aucun BL émis/i)).toBeTruthy());
    const createBtn = screen.getByRole('button', { name: /Créer le bon de livraison/i });
    fireEvent.click(createBtn);

    await waitFor(() => expect(screen.getByText(/Erreur serveur/i)).toBeTruthy());
    expect(screen.queryByText(/BL-20261010-0099/)).toBeNull();
    expect(screen.getByRole('button', { name: /Imprimer Bon de Livraison/i })).toHaveProperty('disabled', true);

    fireEvent.click(screen.getByRole('button', { name: /Créer le bon de livraison/i }));
    await waitFor(() => expect(screen.getByText('BL-20261010-0099')).toBeTruthy());
    expect(createAttempts).toBe(2);
    expect(screen.getByRole('button', { name: /Imprimer Bon de Livraison/i })).toHaveProperty('disabled', false);
  });

  it('toggles between price mode and quantity-only mode', async () => {
    installFetch({ noteOnGet: true });
    render(<DeliveryNotePrintModal isOpen onClose={vi.fn()} saleId="sale-test-bl" />);
    await waitFor(() => expect(screen.getByText('BON DE LIVRAISON')).toBeTruthy());

    expect(screen.getByText(/Avec prix \(TTC\)/i)).toBeTruthy();
    expect(screen.getByText('TOTAL TTC:')).toBeTruthy();
    expect(screen.getAllByText('100.000 DT').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByTitle(/Basculer l'affichage des prix/i));
    expect(screen.getByText(/Sans prix \(Quantités seules\)/i)).toBeTruthy();
    expect(screen.queryByText('TOTAL TTC:')).toBeNull();
    expect(screen.queryAllByText('100.000 DT').length).toBe(0);
    expect(screen.getByText('Javel 5L')).toBeTruthy();
  });

  it('triggers window.print when print button is clicked', async () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});
    installFetch({ noteOnGet: true });
    render(<DeliveryNotePrintModal isOpen onClose={vi.fn()} saleId="sale-test-bl" />);
    await waitFor(() => expect(screen.getByText('BON DE LIVRAISON')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: /Imprimer Bon de Livraison/i }));
    expect(printSpy).toHaveBeenCalledTimes(1);
  });

  it('shows "Disponible après synchronisation" and disables print when sale is unsynced', async () => {
    render(<DeliveryNotePrintModal isOpen onClose={vi.fn()} saleId="temp_1791650000000" />);
    await waitFor(() => expect(screen.getByText(/Disponible après synchronisation/i)).toBeTruthy());
    expect(screen.getByRole('button', { name: /Imprimer Bon de Livraison/i })).toHaveProperty('disabled', true);
    expect(screen.queryByText(/BL-2026/)).toBeNull();
  });
});

// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { GiftReceiptModal } from './GiftReceiptModal.js';

const gift = {
  gift_code: 'BC-ABCD2345',
  issued_at: '2026-12-05T10:00:00.000Z',
  valid_until: '2027-01-04',
  status: 'ISSUED',
  sale_status: 'COMPLETED',
  sale_id: 'sale-1',
  receipt_number: 'REC-1',
  date: '2026-12-05T10:00:00.000Z',
  customer_name: null,
  shop: {
    name: 'Mon Entreprise',
    address: 'Rue du Marché',
    city: 'Sfax',
    postal_code: '3000',
    phone: '+216 71 000 000'
  },
  printer_width: 58,
  terms: 'Échange sous 7 jours, hors articles soldés.',
  not_invoice_note: 'Bon cadeau — ce document n’est pas une facture.',
  items: [
    { name: 'Coffret cadeau', variant_label: 'Grand', pack_label: null, quantity: 2, quantity_refunded: 0, remaining_quantity: 2, base_uom: 'pc' }
  ]
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('GiftReceiptModal', () => {
  it('prints a price-free gift receipt', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => gift
    })) as any);
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});

    render(<GiftReceiptModal isOpen saleId="sale-1" onClose={vi.fn()} />);
    await waitFor(() => expect(screen.getByText(/Coffret cadeau/)).toBeTruthy());
    expect(screen.getByText(/Bon cadeau \/ échange/)).toBeTruthy();
    expect(screen.getByText(/Code : BC-ABCD2345/)).toBeTruthy();
    expect(screen.getByText(/Valable jusqu’au 04\/01\/2027/)).toBeTruthy();
    expect(screen.getByText(/2 ×/)).toBeTruthy();
    expect(screen.getByText(/Échange sous 7 jours/)).toBeTruthy();
    expect(screen.getByText(/pas une facture/)).toBeTruthy();
    expect(document.body.textContent).not.toContain('DT');

    fireEvent.click(screen.getByRole('button', { name: /Imprimer le bon/ }));
    expect(print).toHaveBeenCalledTimes(1);
  });
});

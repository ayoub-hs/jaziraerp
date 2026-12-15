// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { FiscalInvoicePrintModal } from './FiscalInvoicePrintModal.js';

const invoice = {
  id: 'fi-1',
  invoice_number: 'FAC-2026-0001',
  date: '2026-11-27T10:00:00.000Z',
  customer_id: null,
  customer_name: 'Client Passager',
  customer_tax_id: null,
  customer_address: null,
  customer_city: null,
  customer_postal_code: null,
  customer_country: 'TN',
  customer_public_entity: 0,
  source_sale_id: 'sale-1',
  source_receipt_number: 'REC-20261127-0001',
  is_global: 0,
  subtotal_ht: 84.034,
  fodec_amount: 0,
  tva_amount: 15.966,
  timbre_amount: 1,
  vat_retention_paid: 0,
  total_ttc: 100,
  net_to_collect: 101,
  status: 'ISSUED',
  shop_name: 'Boutique Jazira',
  shop_address: 'Route de Gabès',
  shop_city: 'Sfax',
  shop_postal_code: '3000',
  shop_country: 'TN',
  shop_rib: '12345678901234567890',
  shop_phone: '+216 74 000 000',
  shop_tax_id: '1168830P',
  invoice_legal_mentions: 'Mention légale de facture',
  items: [{
    id: 'fii-1',
    sale_id: 'sale-1',
    sale_item_id: 'si-1',
    description: 'Javel 5L',
    quantity: 10,
    qty_base: 10,
    unit_price: 10,
    discount_allocated: 0,
    line_ht: 84.034,
    fodec_amount: 0,
    tva_amount: 15.966,
    line_ttc: 100,
    tax_rate: 19
  }],
  sources: [{ sale_item_id: 'si-1', quantity: 10, qty_base: 10 }],
  credit_notes: [],
  created_at: '2026-11-27T10:00:00.000Z'
};

describe('FiscalInvoicePrintModal', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('prints the A4 legal mentions, timbre and net to collect', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => invoice
    } as Response);
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});

    render(<FiscalInvoicePrintModal isOpen={true} onClose={vi.fn()} invoiceId="fi-1" />);

    await waitFor(() => expect(screen.getByText('FAC-2026-0001')).toBeTruthy());
    expect(screen.getByText('Client Passager')).toBeTruthy();
    expect(screen.getByText('Javel 5L')).toBeTruthy();
    expect(screen.getByText('Mention légale de facture')).toBeTruthy();
    expect(screen.getByText('MF : 1168830P')).toBeTruthy();
    expect(screen.getAllByText(/101\.000 DT/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Timbre/)).toBeTruthy();
    expect(screen.getAllByText(/Net à payer/).length).toBeGreaterThan(0);
    // T14: amount in words on the net incl. timbre (100 + 1 = 101).
    expect(screen.getByText(/Arrêtée la présente facture à la somme de cent un dinars et zéro millime/)).toBeTruthy();
    expect(screen.getByText('Cachet & Signature Société')).toBeTruthy();
    expect(screen.getByText('Règlement')).toBeTruthy();

    screen.getByRole('button', { name: /Imprimer/i }).click();
    expect(printSpy).toHaveBeenCalled();
  });

  it('shows the cancellation banner for a cancelled invoice', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({
        ...invoice,
        status: 'CANCELLED',
        cancellation_reason: 'Erreur de client'
      })
    } as Response);

    render(<FiscalInvoicePrintModal isOpen={true} onClose={vi.fn()} invoiceId="fi-1" />);
    await waitFor(() => expect(screen.getByText(/Annulé — Erreur de client/)).toBeTruthy());
  });
});

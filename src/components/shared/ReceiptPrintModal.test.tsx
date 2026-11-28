// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { ReceiptPrintModal } from './ReceiptPrintModal.js';
import { setCachedShopInfo } from '../../services/shopInfo.js';

const sale = {
  id: 'sale-receipt',
  receipt_number: 'REC-DEV-0001',
  date: '2026-11-27T10:00:00.000Z',
  customer_name: 'Client Ticket',
  subtotal_ht: 8.403,
  tva_rate: 0.19,
  tva_amount: 1.597,
  total_ttc: 10,
  total_due: 10,
  amount_to_collect: 10,
  cash_paid: 3,
  cash_tendered: 4,
  change_given: 1,
  card_paid: 2,
  check_paid: 1,
  traite_paid: 1,
  transfer_paid: 1,
  wallet_paid: 1,
  credit_amount: 1,
  status: 'COMPLETED',
  settlement_status: 'PARTIALLY_PAID',
  amount_paid: 9,
  amount_receivable: 1,
  items: [{
    id: 'line-1',
    description: 'Savon Test',
    quantity: 1,
    unit_price: 10,
    pack_multiplier: 1,
    line_total: 10
  }]
};

describe('ReceiptPrintModal payment breakdown', () => {
  beforeEach(() => {
    cleanup();
    localStorage.clear();
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => sale
    })) as any);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setCachedShopInfo({ printer_width: '58' });
  });

  it('uses the configured 80 mm print width', async () => {
    setCachedShopInfo({ printer_width: '80' });
    render(<ReceiptPrintModal isOpen onClose={vi.fn()} saleId={sale.id} />);
    await waitFor(() => expect(screen.getByText('REC-DEV-0001')).toBeTruthy());
    expect(screen.getByText('Ticket Thermique 80mm')).toBeTruthy();
    expect(screen.getByText('REC-DEV-0001').closest('.printable-receipt')?.className).toContain('print:w-[80mm]');
  });

  it('prints every tender, the change and a non-Payé status for a credit sale', async () => {
    render(<ReceiptPrintModal isOpen onClose={vi.fn()} saleId={sale.id} />);
    await waitFor(() => expect(screen.getByText('REC-DEV-0001')).toBeTruthy());

    for (const label of [
      'Espèces remises',
      'Espèces appliquées',
      'Carte',
      'Chèque',
      'Traite',
      'Virement',
      'Portefeuille',
      'Crédit',
      'Rendu',
      'Net encaissé',
      'Reste dû'
    ]) {
      expect(screen.getByText(label), label).toBeTruthy();
    }

    expect(screen.getByText('Partiel')).toBeTruthy();
    expect(screen.queryByText('Payé')).toBeNull();
  });
});

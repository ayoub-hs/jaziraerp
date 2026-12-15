// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import { SalesHistoryTab } from './SalesHistoryTab.js';

const sale = {
  id: 'sale-1',
  receipt_number: 'REC-DEV-0100',
  date: '2026-11-27T10:00:00.000Z',
  customer_name: 'Client Historique',
  session_number: 'SES-1',
  counter_name: 'Comptoir',
  total_ttc: 10,
  total_due: 10,
  subtotal_ht: 8.403,
  tva_amount: 1.597,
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
  document_type: 'FACTURE',
  invoice_number: 'FAC-2026-0001',
  items: [{
    id: 'line-1',
    name: 'Savon Test',
    quantity: 1,
    unit_price: 10,
    line_total: 10,
    quantity_refunded: 0,
    invoice_qty: 0,
    libre_qty: 1
  }]
};

describe('SalesHistoryTab settlement surfaces', () => {
  beforeEach(() => {
    cleanup();
    localStorage.clear();
    localStorage.setItem('aljazira_admin_token', 'admin-token');
    localStorage.setItem('aljazira_admin_session', JSON.stringify({
      role: 'ADMIN',
      cashier_id: 'cashier-admin',
      name: 'Administrateur',
      expires_at: new Date(Date.now() + 60_000).toISOString()
    }));

    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/refunds')) return { ok: true, status: 200, json: async () => [] };
      if (url.includes('/api/sales/sale-1')) return { ok: true, status: 200, json: async () => sale };
      if (url.includes('/api/sales?')) return { ok: true, status: 200, json: async () => [sale] };
      return { ok: false, status: 404, json: async () => ({ error: 'not found' }) };
    }) as any);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows every tender in the compact row and never says Payé for a credit-bearing sale', async () => {
    render(
      <SalesHistoryTab
        onPrintReceipt={vi.fn()}
        onPrintInvoice={vi.fn()}
        onPrintDeliveryNote={vi.fn()}
      />
    );
    await waitFor(() => expect(within(screen.getByTestId('sales-table')).getByText('REC-DEV-0100')).toBeTruthy());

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
      expect(screen.getByText(`${label}:`), label).toBeTruthy();
    }
    expect(within(screen.getByTestId('sales-table')).getByText('Partiel')).toBeTruthy();
    expect(screen.queryByText('Payé')).toBeNull();
    expect(screen.getByLabelText('Créer un BL')).toBeTruthy();
  });

  it('labels an existing delivery note with its number', async () => {
    const withNote = { ...sale, delivery_note_number: 'BL-20261127-0001' };
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/sales?')) return { ok: true, status: 200, json: async () => [withNote] };
      return { ok: false, status: 404, json: async () => ({}) };
    }) as any);

    render(
      <SalesHistoryTab
        onPrintReceipt={vi.fn()}
        onPrintInvoice={vi.fn()}
        onPrintDeliveryNote={vi.fn()}
      />
    );
    await waitFor(() => expect(within(screen.getByTestId('sales-table')).getByText('REC-DEV-0100')).toBeTruthy());
    expect(screen.getByLabelText('BL BL-20261127-0001')).toBeTruthy();
  });

  it('shows the full breakdown in the sale detail', async () => {
    render(
      <SalesHistoryTab
        onPrintReceipt={vi.fn()}
        onPrintInvoice={vi.fn()}
        onPrintDeliveryNote={vi.fn()}
      />
    );
    const receipt = await within(screen.getByTestId('sales-table')).findByText('REC-DEV-0100');
    fireEvent.click(receipt);

    await waitFor(() => expect(screen.getByText('Détail Vente : REC-DEV-0100')).toBeTruthy());
    expect(screen.getAllByText('Espèces remises').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Crédit').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Reste dû').length).toBeGreaterThan(0);
  });

  it('routes the A4 action on a ticket to the deferred invoice composer', async () => {
    const ticket = { ...sale, document_type: 'TICKET', invoice_number: null };
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/sales?')) return { ok: true, status: 200, json: async () => [ticket] };
      if (url.includes('/api/sales/sale-1')) return { ok: true, status: 200, json: async () => ticket };
      return { ok: false, status: 404, json: async () => ({}) };
    }) as any);

    render(
      <SalesHistoryTab
        onPrintReceipt={vi.fn()}
        onPrintInvoice={vi.fn()}
        onPrintDeliveryNote={vi.fn()}
      />
    );
    await waitFor(() => expect(within(screen.getByTestId('sales-table')).getByText('REC-DEV-0100')).toBeTruthy());
    fireEvent.click(screen.getByTitle('Facturer le ticket (facture différée)'));
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Facturer le ticket' })).toBeTruthy());
  });

  it('cancels a deferred invoice with a reason and reloads the sale', async () => {
    const fiscalInvoice = {
      id: 'fi-1',
      invoice_number: 'FAC-2026-0001',
      status: 'ISSUED',
      total_ttc: 10,
      timbre_amount: 1,
      vat_retention_paid: 0
    };
    const detail = { ...sale, fiscal_invoices: [fiscalInvoice] };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/fiscal-invoices/fi-1/cancel')) {
        expect(init?.method).toBe('POST');
        expect(JSON.parse(String(init?.body))).toEqual({ reason: 'Erreur de client' });
        return { ok: true, status: 200, json: async () => ({ ...fiscalInvoice, status: 'CANCELLED' }) };
      }
      if (url.includes('/refunds')) return { ok: true, status: 200, json: async () => [] };
      if (url.includes('/api/sales/sale-1')) return { ok: true, status: 200, json: async () => detail };
      if (url.includes('/api/sales?')) return { ok: true, status: 200, json: async () => [detail] };
      return { ok: false, status: 404, json: async () => ({}) };
    });
    vi.stubGlobal('fetch', fetchMock as any);

    render(
      <SalesHistoryTab
        onPrintReceipt={vi.fn()}
        onPrintInvoice={vi.fn()}
        onPrintDeliveryNote={vi.fn()}
      />
    );
    fireEvent.click(await within(screen.getByTestId('sales-table')).findByText('REC-DEV-0100'));
    await waitFor(() => expect(screen.getByText('FAC-2026-0001')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
    const dialog = await screen.findByRole('dialog', { name: 'Annuler la facture différée' });
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Erreur de client' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmer l’annulation' }));

    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/api/fiscal-invoices/fi-1/cancel'))).toBe(true);
    });
  });
});

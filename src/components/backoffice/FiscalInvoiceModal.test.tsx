// @vitest-environment jsdom
import React from 'react';
import { beforeEach, describe, expect, it, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FiscalInvoiceModal } from './FiscalInvoiceModal.js';

const sale = {
  id: 'sale-ticket',
  receipt_number: 'REC-20261128-0001',
  customer_name: 'Client Passager',
  shop_tax_id_snapshot: '1234567R',
  items: [{
    id: 'line-1',
    name: 'Article',
    quantity: 2,
    invoice_qty: 2,
    invoiced_qty: 0,
    invoice_qty_returned: 0,
    invoiced_qty_returned: 0,
    unit_price: 10,
    net_total: 20
  }]
};

describe('FiscalInvoiceModal', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => cleanup());

  it('shows the server 409 and does not pretend the invoice was issued', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/sales/sale-ticket')) return { ok: true, json: async () => sale };
      if (url.includes('/api/fiscal-invoices')) {
        return { ok: false, status: 409, json: async () => ({ error: 'La période fiscale est verrouillée.', code: 'PERIOD_LOCKED' }) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    }) as any);

    render(<FiscalInvoiceModal isOpen onClose={vi.fn()} saleId="sale-ticket" />);
    await waitFor(() => expect(screen.getByText(/REC-20261128-0001/)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Émettre la facture' }));
    await waitFor(() => expect(screen.getByText('La période fiscale est verrouillée.')).toBeTruthy());
    expect(screen.queryByText(/Facture FAC-\d{4}-\d{4} émise/)).toBeNull();
  });

  it('blocks issuance and warns when the shop MF is invalid', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/sales/sale-ticket')) {
        return { ok: true, json: async () => ({ ...sale, shop_tax_id_snapshot: '1234567A' }) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    }) as any);

    render(<FiscalInvoiceModal isOpen onClose={vi.fn()} saleId="sale-ticket" />);
    await waitFor(() => expect(screen.getByText(/Matricule fiscal invalide/)).toBeTruthy());
    expect((screen.getByRole('button', { name: 'Émettre la facture' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

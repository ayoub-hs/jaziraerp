// @vitest-environment jsdom
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { CreditNotePrintModal } from './CreditNotePrintModal.js';

describe('CreditNotePrintModal', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        id: 'cn-1',
        credit_note_number: 'AV-20261119-0001',
        refund_id: 'ref-1',
        refund_number: 'REF-20261119-0001',
        sale_id: 'sale-1',
        date: '2026-11-19',
        customer_name: 'Ali Ben Amor',
        customer_tax_id: '1234567A',
        original_document_ref: 'REC-20261119-0001',
        subtotal_ht: 3.361,
        tva_amount: 0.639,
        total_ttc: 4.000,
        tax_breakdown: [{ kind: 'VAT', rate: 19, amount: 0.639 }],
        reason: 'Retour',
        shop_name: 'Société Test',
        shop_address: 'Tunis',
        shop_tax_id: '7654321B',
        status: 'ISSUED',
        created_at: '2026-11-19T00:00:00.000Z',
        items: [
          {
            id: 'ri-1',
            sale_item_id: 'si-1',
            description: 'Javel 1L',
            quantity_refunded: 2,
            amount_refunded: 4.000
          }
        ]
      })
    })) as any;
  });

  it('renders the avoir number, original document and tax reversal', async () => {
    render(<CreditNotePrintModal isOpen={true} creditNoteId="cn-1" onClose={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getAllByText('AV-20261119-0001').length).toBeGreaterThan(0);
      expect(screen.getAllByText(/REC-20261119-0001/).length).toBeGreaterThan(0);
      expect(screen.getByText('Ali Ben Amor')).toBeTruthy();
      expect(screen.getByText(/Javel 1L/)).toBeTruthy();
      expect(screen.getAllByText(/0\.639/).length).toBeGreaterThan(0);
    });
  });
});

// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { GiftReceiptVerifyModal } from './GiftReceiptVerifyModal.js';

const gift = {
  gift_code: 'BC-ABCD2345',
  valid_until: '2027-01-04',
  receipt_number: 'REC-1',
  date: '2026-12-05T10:00:00.000Z',
  customer_name: 'Amine Client',
  items: [
    { name: 'Coffret cadeau', variant_label: null, remaining_quantity: 1, quantity_refunded: 1, base_uom: 'pc' }
  ]
};

function json(body: any, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

afterEach(() => vi.unstubAllGlobals());

describe('GiftReceiptVerifyModal', () => {
  it('accepts a valid code and uppercases it', async () => {
    const fetchMock = vi.fn(async () => json({ valid: true, status: 'ISSUED', reason: null, gift }));
    vi.stubGlobal('fetch', fetchMock as any);

    render(<GiftReceiptVerifyModal isOpen onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Code du bon/), { target: { value: 'bc-abcd2345' } });
    fireEvent.click(screen.getByRole('button', { name: /Vérifier/ }));

    await waitFor(() => expect(screen.getByText(/Bon valide/)).toBeTruthy());
    expect(String((fetchMock.mock.calls[0] as any[])[0])).toContain('/api/sales/gift-receipts/BC-ABCD2345');
    expect(screen.getByText(/Coffret cadeau/)).toBeTruthy();
    expect(screen.getByText(/1 pc/)).toBeTruthy();
    expect(screen.getByText(/retour partiel/)).toBeTruthy();
  });

  it('refuses an expired code with the server reason', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({
      valid: false,
      status: 'EXPIRED',
      reason: 'La fenêtre d’échange est dépassée.',
      gift
    })) as any);

    render(<GiftReceiptVerifyModal isOpen onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Code du bon/), { target: { value: 'BC-ABCD2345' } });
    fireEvent.click(screen.getByRole('button', { name: /Vérifier/ }));

    await waitFor(() => expect(screen.getByText(/Bon refusé — Expiré/)).toBeTruthy());
    expect(screen.getByText(/fenêtre d’échange est dépassée/)).toBeTruthy();
  });
});

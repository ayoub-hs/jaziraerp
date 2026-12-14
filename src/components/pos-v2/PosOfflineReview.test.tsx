// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { PosOfflineReview } from './PosOfflineReview.js';
import { syncManager } from '../../services/syncManager.js';
import { getAdminSession, isAdminAuthenticated } from '../../services/adminSession.js';

vi.mock('../../services/syncManager.js', () => ({
  syncManager: {
    getReviewItems: vi.fn(),
    correctReviewSale: vi.fn(),
    voidReviewItem: vi.fn(),
    retryReviewItems: vi.fn(),
    flushSyncQueue: vi.fn()
  }
}));

vi.mock('../../services/adminSession.js', () => ({
  isAdminAuthenticated: vi.fn(),
  getAdminSession: vi.fn()
}));

vi.mock('../../hooks/useModalScanPause.js', () => ({
  useModalScanPause: () => undefined
}));

const saleItem = {
  queue_id: 9,
  temp_client_id: 't-original',
  action_type: 'SALE',
  needs_review: true,
  error: 'INSUFFICIENT_WALLET',
  created_at: '2026-12-01T10:00:00.000Z',
  payload: {
    temp_client_id: 't-original',
    receipt_number: 'REC-DEV-0001',
    date: '2026-12-01T10:00:00.000Z',
    customer_id: 'cust-1',
    customer_snapshot: { name: 'Client Test' },
    items: [
      { sku_id: 'sku-1', quantity: 2, unit_price: 10, discount_amount: 0, qty_base: 2, tax_profile_id: 'tax-1', product_name_snapshot: 'Savon Test' }
    ],
    cash_paid: 20,
    cash_tendered: 20,
    card_paid: 0,
    check_paid: 0,
    traite_paid: 0,
    transfer_paid: 0,
    wallet_paid: 0,
    credit_amount: 0,
    total_ttc: 20,
    total_discount: 0
  }
};

describe('PosOfflineReview correction (T37)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.mocked(syncManager.getReviewItems).mockResolvedValue([saleItem] as any);
    vi.mocked(syncManager.correctReviewSale).mockResolvedValue('temp_corrected' as any);
    vi.mocked(isAdminAuthenticated).mockReturnValue(true);
    vi.mocked(getAdminSession).mockReturnValue({ role: 'ADMIN', cashier_id: null, name: 'Admin' } as any);
  });

  afterEach(() => cleanup());

  it('shows the server reason and the original sale, then submits a corrected line quantity', async () => {
    const onChanged = vi.fn();
    render(<PosOfflineReview isOpen onClose={vi.fn()} onChanged={onChanged} />);

    expect(await screen.findByText('INSUFFICIENT_WALLET')).toBeTruthy();
    expect(screen.getByText(/Savon Test/)).toBeTruthy();
    expect(screen.getByText(/Client Test/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Corriger' }));
    const qtyInput = await screen.findByLabelText(/Quantité Savon Test/);
    fireEvent.change(qtyInput, { target: { value: '1' } });

    fireEvent.click(screen.getByRole('button', { name: 'Renvoyer la vente corrigée' }));

    await waitFor(() => expect(syncManager.correctReviewSale).toHaveBeenCalledTimes(1));
    const [tempId, corrected, opts] = vi.mocked(syncManager.correctReviewSale).mock.calls[0] as any[];
    expect(tempId).toBe('t-original');
    expect(corrected.items).toHaveLength(1);
    expect(corrected.items[0].quantity).toBe(1);
    expect(corrected.cash_paid).toBe(20);
    expect(opts).toBeUndefined();
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('asks cashiers for a manager PIN and passes it to the correction', async () => {
    vi.mocked(isAdminAuthenticated).mockReturnValue(false);
    vi.mocked(getAdminSession).mockReturnValue({ role: 'CASHIER', cashier_id: 'cash-1', name: 'Caissier' } as any);
    render(<PosOfflineReview isOpen onClose={vi.fn()} onChanged={vi.fn()} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Corriger' }));
    const pinInput = await screen.findByLabelText(/PIN du responsable/);
    fireEvent.change(pinInput, { target: { value: '2468' } });
    fireEvent.click(screen.getByRole('button', { name: 'Renvoyer la vente corrigée' }));

    await waitFor(() => expect(syncManager.correctReviewSale).toHaveBeenCalledTimes(1));
    const opts = vi.mocked(syncManager.correctReviewSale).mock.calls[0][2] as any;
    expect(opts).toEqual({ approvalPin: '2468' });
  });
});

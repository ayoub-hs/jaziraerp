// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { CheckoutModal } from './CheckoutModal';
import type { CartItem, Customer, RegisterSession } from '../../types';

describe('CheckoutModal Counter Auto-Refresh after Vente Finalisée', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const mockCartItem: CartItem = {
    cart_item_id: 'item-1',
    product_id: 'prod-1',
    name: 'Eau Minérale 1.5L',
    unit_price: 1.000,
    quantity: 2,
    pack_multiplier: 1
  };

  const mockSession: RegisterSession = {
    id: 'ses-1',
    session_number: 'SES-01',
    counter_name: 'Caisse 1',
    opened_at: '2026-10-27',
    opening_cash: 100,
    status: 'OPEN'
  };

  it('automatically triggers onSaleDone and onClose after 3-second countdown upon sale completion', async () => {
    const onSaleDone = vi.fn();
    const onClose = vi.fn();
    const onCompleteSale = vi.fn().mockResolvedValue({
      sale_id: 'sale-123',
      receipt_number: 'REC-2026-0001'
    });

    render(
      <CheckoutModal
        isOpen={true}
        onClose={onClose}
        onSaleDone={onSaleDone}
        items={[mockCartItem]}
        customer={null}
        activeSession={mockSession}
        onCompleteSale={onCompleteSale}
        onPrintReceipt={vi.fn()}
        onPrintInvoice={vi.fn()}
      />
    );

    // Click Encaisser
    const payBtn = screen.getByRole('button', { name: /Valider et ouvrir le tiroir/i });
    await act(async () => {
      fireEvent.click(payBtn);
    });

    // Sale is now completed
    expect(screen.getByText('Transaction Confirmée !')).toBeTruthy();
    expect(screen.getByText('REC-2026-0001')).toBeTruthy();
    expect(screen.getByText(/3s/i)).toBeTruthy();

    expect(onSaleDone).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    // Advance 1 second -> 2s
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByText(/2s/i)).toBeTruthy();

    // Advance 1 second -> 1s
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByText(/1s/i)).toBeTruthy();

    // Advance 1 second -> 0s -> triggers onSaleDone & onClose
    act(() => {
      vi.advanceTimersByTime(1000);
    });

    expect(onSaleDone).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('pressing Enter immediately skips countdown and completes sale', async () => {
    const onSaleDone = vi.fn();
    const onClose = vi.fn();
    const onCompleteSale = vi.fn().mockResolvedValue({
      sale_id: 'sale-456',
      receipt_number: 'REC-2026-0002'
    });

    render(
      <CheckoutModal
        isOpen={true}
        onClose={onClose}
        onSaleDone={onSaleDone}
        items={[mockCartItem]}
        customer={null}
        activeSession={mockSession}
        onCompleteSale={onCompleteSale}
        onPrintReceipt={vi.fn()}
        onPrintInvoice={vi.fn()}
      />
    );

    const payBtn = screen.getByRole('button', { name: /Valider et ouvrir le tiroir/i });
    await act(async () => {
      fireEvent.click(payBtn);
    });

    expect(screen.getByText('Transaction Confirmée !')).toBeTruthy();

    // Press Enter immediately
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    });

    expect(onSaleDone).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('pressing Escape immediately skips countdown and completes sale', async () => {
    const onSaleDone = vi.fn();
    const onClose = vi.fn();
    const onCompleteSale = vi.fn().mockResolvedValue({
      sale_id: 'sale-789',
      receipt_number: 'REC-2026-0003'
    });

    render(
      <CheckoutModal
        isOpen={true}
        onClose={onClose}
        onSaleDone={onSaleDone}
        items={[mockCartItem]}
        customer={null}
        activeSession={mockSession}
        onCompleteSale={onCompleteSale}
        onPrintReceipt={vi.fn()}
        onPrintInvoice={vi.fn()}
      />
    );

    const payBtn = screen.getByRole('button', { name: /Valider et ouvrir le tiroir/i });
    await act(async () => {
      fireEvent.click(payBtn);
    });

    // Press Escape
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });

    expect(onSaleDone).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('clicking close button (X) when sale is completed invokes onSaleDone and onClose', async () => {
    const onSaleDone = vi.fn();
    const onClose = vi.fn();
    const onCompleteSale = vi.fn().mockResolvedValue({
      sale_id: 'sale-close',
      receipt_number: 'REC-2026-0004'
    });

    render(
      <CheckoutModal
        isOpen={true}
        onClose={onClose}
        onSaleDone={onSaleDone}
        items={[mockCartItem]}
        customer={null}
        activeSession={mockSession}
        onCompleteSale={onCompleteSale}
        onPrintReceipt={vi.fn()}
        onPrintInvoice={vi.fn()}
      />
    );

    const payBtn = screen.getByRole('button', { name: /Valider et ouvrir le tiroir/i });
    await act(async () => {
      fireEvent.click(payBtn);
    });

    const closeBtn = screen.getByRole('button', { name: 'Fermer' });
    act(() => {
      fireEvent.click(closeBtn);
    });

    expect(onSaleDone).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('clicking Facture (A4) or Ticket pauses the auto-advance countdown', async () => {
    const onSaleDone = vi.fn();
    const onClose = vi.fn();
    const onPrintInvoice = vi.fn();
    const onCompleteSale = vi.fn().mockResolvedValue({
      sale_id: 'sale-print',
      receipt_number: 'REC-2026-0005'
    });

    render(
      <CheckoutModal
        isOpen={true}
        onClose={onClose}
        onSaleDone={onSaleDone}
        items={[mockCartItem]}
        customer={null}
        activeSession={mockSession}
        onCompleteSale={onCompleteSale}
        onPrintReceipt={vi.fn()}
        onPrintInvoice={onPrintInvoice}
      />
    );

    const payBtn = screen.getByRole('button', { name: /Valider et ouvrir le tiroir/i });
    await act(async () => {
      fireEvent.click(payBtn);
    });

    expect(screen.getByText(/3s/i)).toBeTruthy();

    // Click Facture (A4)
    const invoiceBtn = screen.getByRole('button', { name: /Facture \(A4\)/i });
    act(() => {
      fireEvent.click(invoiceBtn);
    });

    expect(onPrintInvoice).toHaveBeenCalledWith('sale-print');

    // Countdown badge should now be removed
    expect(screen.queryByText(/3s/i)).toBeNull();

    // Advancing timers should NOT close the modal because user is printing
    act(() => {
      vi.advanceTimersByTime(10000);
    });

    expect(onSaleDone).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});

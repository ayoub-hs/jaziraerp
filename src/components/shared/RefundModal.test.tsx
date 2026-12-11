// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { RefundModal } from './RefundModal';

describe('RefundModal Component — F6 Field Names & Split-Payout UI', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  const mockSale = {
    id: 'sale-test-123',
    receipt_number: 'REC-20261020-0001',
    date: '2026-10-20T10:00:00Z',
    customer_id: 'cust-1',
    customer_name: 'Client Fidèle',
    total_ttc: 50.000,
    cash_paid: 20.000,
    credit_amount: 30.000,
    status: 'COMPLETED',
    session_id: 'ses-1',
    items: [
      {
        id: 'si-1',
        description: 'Javel 5L',
        quantity: 5,
        unit_price: 10.000,
        line_total: 50.000,
        // Backend DB column name is quantity_refunded (Finding F6)
        quantity_refunded: 2
      }
    ]
  };

  const mockPriorRefunds = [
    {
      id: 'ref-1',
      refund_number: 'REF-20261020-0001',
      date: '2026-10-20T10:30:00Z',
      // Backend DB columns (Finding F6)
      total_refunded: 20.000,
      credit_reduced: 20.000,
      cash_refunded: 0,
      wallet_refunded: 0,
      refund_method: 'CREDIT_REDUCTION',
      reason: '2 bidons endommagés'
    }
  ];

  const mockPreview = {
    sale_id: 'sale-test-123',
    total_refunded: 10.000,
    items: [
      {
        sale_item_id: 'si-1',
        quantity_refunded: 1,
        amount_refunded: 10.000,
        stock_restored: 1
      }
    ],
    capacities: {
      open_debt: 10.000,
      max_cash: 20.000,
      max_wallet: 20.000,
      prior_refunded: 20.000,
      prior_cash: 0,
      prior_wallet: 0,
      prior_credit: 20.000
    },
    suggested_allocation: {
      credit_reduced: 10.000,
      cash_refunded: 0,
      wallet_refunded: 0
    }
  };

  it('correctly reads quantity_refunded and total_refunded (F6 fix)', async () => {
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/register/open-sessions')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
      }
      if (url.includes('/api/sales/sale-test-123/refunds')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve(mockPriorRefunds) });
      }
      if (url.includes('/api/sales/sale-test-123/refund/preview')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve(mockPreview) });
      }
      if (url.includes('/api/sales/sale-test-123')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve(mockSale) });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
    });

    render(
      <RefundModal
        isOpen={true}
        onClose={() => {}}
        onRefundCompleted={() => {}}
        initialSaleId="sale-test-123"
      />
    );

    // 1. Prior refund shows total_refunded (20.000 DT) rather than 0.000 DT
    await waitFor(() => {
      expect(screen.getByText(/2 bidons endommagés/i)).toBeTruthy();
    });
    expect(screen.getAllByText(/20\.000\s*DT/i).length).toBeGreaterThan(0);

    // 2. Select dropdown option shows correct remaining quantity (5 - 2 = 3 restant)
    const select = screen.getByRole('combobox');
    expect(select.textContent).toMatch(/Restant\s*:\s*3/i);
  });

  it('renders split-payout inputs and pre-fills suggested debt-first allocation', async () => {
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/register/open-sessions')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve([
            { id: 'ses-1', session_number: 'SES-001', counter_name: 'Caisse 1' }
          ])
        });
      }
      if (url.includes('/api/sales/sale-test-123/refunds')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
      }
      if (url.includes('/api/sales/sale-test-123/refund/preview')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve(mockPreview) });
      }
      if (url.includes('/api/sales/sale-test-123')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve(mockSale) });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
    });

    render(
      <RefundModal
        isOpen={true}
        onClose={() => {}}
        onRefundCompleted={() => {}}
        initialSaleId="sale-test-123"
      />
    );

    // Should render split-payout section
    await waitFor(() => {
      expect(screen.getByLabelText(/Réduction de dette/i)).toBeTruthy();
      expect(screen.getByLabelText(/Espèces/i)).toBeTruthy();
      expect(screen.getByLabelText(/Portefeuille/i)).toBeTruthy();
    });

    // Inputs are pre-filled from preview suggested allocation
    await waitFor(() => {
      const creditInput = screen.getByLabelText(/Réduction de dette/i) as HTMLInputElement;
      expect(Number(creditInput.value)).toBe(10);
    });
  });

  it('requires a scoped approval grant for an over-cash refund and offers the avoir print', async () => {
    const overCashSale = {
      ...mockSale,
      cash_paid: 0,
      card_paid: 50,
      credit_amount: 0,
      items: [{ ...mockSale.items[0], quantity: 1, quantity_refunded: 0 }]
    };
    const overCashPreview = {
      ...mockPreview,
      total_refunded: 50,
      capacities: { open_debt: 0, max_cash: 0, max_wallet: 0, prior_refunded: 0, prior_cash: 0, prior_wallet: 0, prior_credit: 0 },
      suggested_allocation: { credit_reduced: 0, cash_refunded: 50, wallet_refunded: 0 }
    };
    let refundBody: any = null;
    let approvalBody: any = null;
    global.fetch = vi.fn().mockImplementation((url: string, init?: any) => {
      if (url.includes('/api/register/open-sessions')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve([{ id: 'ses-1', session_number: 'SES-001', counter_name: 'Caisse 1' }]) });
      }
      if (url.includes('/api/sales/sale-test-123/refunds')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
      }
      if (url.includes('/api/sales/sale-test-123/refund/preview')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve(overCashPreview) });
      }
      if (url.includes('/api/auth/approve')) {
        approvalBody = JSON.parse(init.body);
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({
            approval_token: 'a'.repeat(64),
            approver_name: 'Administrateur',
            approver_role: 'ADMIN',
            expires_at: new Date(Date.now() + 60_000).toISOString()
          })
        });
      }
      if (url.includes('/api/sales/sale-test-123/refund')) {
        refundBody = JSON.parse(init.body);
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({
            id: 'ref-over-1',
            total_refunded: 50,
            credit_note: { id: 'cn-over-1', credit_note_number: 'AV-TEST-0001' }
          })
        });
      }
      if (url.includes('/api/sales/sale-test-123')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve(overCashSale) });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
    });

    render(
      <RefundModal
        isOpen={true}
        onClose={() => {}}
        onRefundCompleted={() => {}}
        initialSaleId="sale-test-123"
        activeSessionId="ses-1"
      />
    );

    await waitFor(() => {
      expect((screen.getByLabelText(/Espèces/i) as HTMLInputElement).value).toBe('50.000');
    });
    expect(screen.getByText(/approbation responsable ou administrateur est requise/i)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('PIN responsable ou administrateur'), { target: { value: '0000' } });
    fireEvent.click(screen.getByRole('button', { name: /Confirmer le Remboursement/i }));

    await waitFor(() => expect(approvalBody).toBeTruthy());
    expect(approvalBody.scope).toBe('REFUND_OVER_CASH');
    expect(approvalBody.entity_hash).toBeTruthy();
    await waitFor(() => expect(refundBody).toBeTruthy());
    expect(refundBody.approval_token).toBe('a'.repeat(64));
    expect(refundBody.client_request_id).toBe(approvalBody.entity_hash);
    await waitFor(() => expect(screen.getByRole('button', { name: /Imprimer l'avoir/i })).toBeTruthy());
    expect(screen.getByRole('button', { name: /Voir l'avoir/i })).toBeTruthy();
  });

  it('submits split-payout amounts to the backend refund endpoint', async () => {
    const saleWith1Remaining = {
      ...mockSale,
      items: [
        {
          ...mockSale.items[0],
          quantity: 3,
          quantity_refunded: 2
        }
      ]
    };

    let capturedBody: any = null;
    global.fetch = vi.fn().mockImplementation((url: string, init?: any) => {
      if (url.includes('/api/register/open-sessions')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve([
            { id: 'ses-1', session_number: 'SES-001', counter_name: 'Caisse 1' }
          ])
        });
      }
      if (url.includes('/api/sales/sale-test-123/refunds')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
      }
      if (url.includes('/api/sales/sale-test-123/refund/preview')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve(mockPreview) });
      }
      if (url.includes('/api/sales/sale-test-123/refund')) {
        capturedBody = JSON.parse(init.body);
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ id: 'ref-new-1', total_refunded: 10 })
        });
      }
      if (url.includes('/api/sales/sale-test-123')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve(saleWith1Remaining) });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
    });

    const onRefundCompleted = vi.fn();
    const onStartExchange = vi.fn();

    render(
      <RefundModal
        isOpen={true}
        onClose={() => {}}
        onRefundCompleted={onRefundCompleted}
        initialSaleId="sale-test-123"
        activeSessionId="ses-1"
        onStartExchange={onStartExchange}
      />
    );

    // Wait for preview to pre-fill
    await waitFor(() => {
      const creditInput = screen.getByLabelText(/Réduction de dette/i) as HTMLInputElement;
      expect(Number(creditInput.value)).toBe(10);
    });

    // Change split to 6.000 debt reduction and 4.000 cash
    const creditInput = screen.getByLabelText(/Réduction de dette/i);
    const cashInput = screen.getByLabelText(/Espèces/i);
    fireEvent.change(creditInput, { target: { value: '6.000' } });
    fireEvent.change(cashInput, { target: { value: '4.000' } });

    // Submit form
    const submitBtn = screen.getByRole('button', { name: /Confirmer le Remboursement/i });
    expect((submitBtn as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(onRefundCompleted).toHaveBeenCalled();
    });

    expect(capturedBody).toBeTruthy();
    expect(capturedBody.credit_reduced).toBe(6);
    expect(capturedBody.cash_refunded).toBe(4);
    expect(capturedBody.wallet_refunded).toBe(0);
    expect(capturedBody.items[0].quantity).toBe(1);
    expect(capturedBody.items[0].restock).toBe(true);
    expect(capturedBody.items[0].restock_reason).toBeNull();
    expect(capturedBody.client_request_id).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: /Vendre les articles de remplacement/ }));
    expect(onStartExchange).toHaveBeenCalledWith({
      refundId: 'ref-new-1',
      refundTotal: 10,
      saleId: 'sale-test-123',
      receiptNumber: 'REC-20261020-0001',
      customerId: 'cust-1',
      customerName: 'Client Fidèle'
    });
  });

  it('sends a non-restock reason for a damaged return', async () => {
    const saleWith1Remaining = {
      ...mockSale,
      items: [{ ...mockSale.items[0], quantity: 3, quantity_refunded: 2 }]
    };
    let capturedBody: any = null;
    global.fetch = vi.fn().mockImplementation((url: string, init?: any) => {
      if (url.includes('/api/register/open-sessions')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve([
            { id: 'ses-1', session_number: 'SES-001', counter_name: 'Caisse 1' }
          ])
        });
      }
      if (url.includes('/api/sales/sale-test-123/refunds')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
      }
      if (url.includes('/api/sales/sale-test-123/refund/preview')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve(mockPreview) });
      }
      if (url.includes('/api/sales/sale-test-123/refund')) {
        capturedBody = JSON.parse(init.body);
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ id: 'ref-new-2', total_refunded: 10 })
        });
      }
      if (url.includes('/api/sales/sale-test-123')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve(saleWith1Remaining) });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
    });

    render(
      <RefundModal
        isOpen={true}
        onClose={() => {}}
        onRefundCompleted={() => {}}
        initialSaleId="sale-test-123"
        activeSessionId="ses-1"
      />
    );
    await waitFor(() => {
      expect((screen.getByLabelText(/Réduction de dette/i) as HTMLInputElement).value).toBe('10.000');
    });

    const restockToggle = screen.getByLabelText("Remettre l'article en stock") as HTMLInputElement;
    fireEvent.click(restockToggle);
    expect(restockToggle.checked).toBe(false);
    fireEvent.change(screen.getByLabelText('Motif de non-remise en stock'), { target: { value: 'DAMAGED' } });
    await waitFor(() => {
      expect((screen.getByRole('button', { name: /Confirmer le Remboursement/i }) as HTMLButtonElement).disabled).toBe(false);
    });
    fireEvent.click(screen.getByRole('button', { name: /Confirmer le Remboursement/i }));

    await waitFor(() => expect(capturedBody).toBeTruthy());
    expect(capturedBody.items[0]).toMatchObject({
      quantity: 1,
      restock: false,
      restock_reason: 'DAMAGED'
    });
  });
});

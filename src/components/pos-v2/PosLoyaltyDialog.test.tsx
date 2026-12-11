// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PosLoyaltyDialog } from './PosLoyaltyDialog.js';
import type { PosCustomer } from './posTypes.js';

const customer = {
  id: 'cust-1',
  name: 'Cliente Fidèle',
  type: 'RETAIL',
  wallet_balance: 0,
  loyalty_points: 1000
} as PosCustomer;

const account = {
  points_balance: 1000,
  configuration: {
    enabled: true,
    pointValue: 0.01,
    minRedeemPoints: 100,
    maxRedeemPercent: 50
  }
};

function json(body: any, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body
  } as Response;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderDialog(overrides: Partial<React.ComponentProps<typeof PosLoyaltyDialog>> = {}) {
  const onApply = vi.fn();
  const onClose = vi.fn();
  render(
    <PosLoyaltyDialog
      isOpen
      onClose={onClose}
      customer={customer}
      subtotal={119}
      applied={null}
      offline={false}
      onApply={onApply}
      onRemove={vi.fn()}
      {...overrides}
    />
  );
  return { onApply, onClose };
}

describe('PosLoyaltyDialog', () => {
  it('quotes points before applying the discount', async () => {
    const fetchMock = vi.fn(async (url: string, options?: any) => {
      if (url === '/api/loyalty/accounts/cust-1') return json(account);
      if (url === '/api/loyalty/quote' && options?.method === 'POST') {
        return json({ points: 500, value: 5, balance: 1000, max_points: 1000 });
      }
      return json({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    const { onApply, onClose } = renderDialog();

    await waitFor(() => expect(screen.getAllByText('1000 point(s)').length).toBeGreaterThan(0));
    fireEvent.change(screen.getByLabelText('Points à utiliser'), { target: { value: '500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Utiliser 500 point(s)' }));

    await waitFor(() => expect(onApply).toHaveBeenCalledWith({ points: 500, value: 5 }));
    const quote = fetchMock.mock.calls.find(
      ([url, options]: any[]) => url === '/api/loyalty/quote' && options?.method === 'POST'
    );
    expect(JSON.parse((quote as any)[1].body)).toEqual({
      customer_id: 'cust-1',
      subtotal: 119,
      points: 500
    });
    expect(onClose).toHaveBeenCalled();
  });

  it('disables redemption offline or when the programme is off', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(account)));
    renderDialog({ offline: true });
    await waitFor(() => expect(screen.getAllByText('1000 point(s)').length).toBeGreaterThan(0));
    expect(screen.getByRole('alert').textContent).toContain('Hors-ligne');
    expect((screen.getByRole('button', { name: /Utiliser/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows the server refusal and keeps the dialog open', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/api/loyalty/accounts/cust-1') return json(account);
      return json({ error: 'Ce panier accepte au maximum 5950 point(s).', code: 'LOYALTY_LIMIT_EXCEEDED' }, 409);
    }));
    const onApply = vi.fn();
    renderDialog({ onApply });
    await waitFor(() => expect(screen.getAllByText('1000 point(s)').length).toBeGreaterThan(0));
    fireEvent.change(screen.getByLabelText('Points à utiliser'), { target: { value: '900' } });
    fireEvent.click(screen.getByRole('button', { name: 'Utiliser 900 point(s)' }));

    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('maximum'));
    expect(onApply).not.toHaveBeenCalled();
  });
});

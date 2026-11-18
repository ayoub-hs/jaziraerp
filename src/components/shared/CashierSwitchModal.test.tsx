// @vitest-environment jsdom
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CashierSwitchModal } from './CashierSwitchModal.js';

describe('CashierSwitchModal', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url === '/api/cashiers') {
        return Promise.resolve({
          ok: true,
          json: async () => [
            { id: 'cashier-1', name: 'Fatma', role: 'CASHIER', has_pin: 1, active: 1 }
          ]
        });
      }
      if (url === '/api/auth/session') {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            token: 'cashier-token',
            expires_at: new Date(Date.now() + 3600_000).toISOString(),
            session: { role: 'CASHIER', cashier_id: 'cashier-1', name: 'Fatma' }
          })
        });
      }
      return Promise.reject(new Error(`Unhandled URL: ${url}`));
    }) as any;
  });

  it('creates a cashier bearer session and selects the cashier', async () => {
    const onSelectCashier = vi.fn();
    const onClose = vi.fn();

    render(
      <CashierSwitchModal
        isOpen={true}
        onClose={onClose}
        currentCashier={null}
        onSelectCashier={onSelectCashier}
      />
    );

    await waitFor(() => expect(screen.getByText('Fatma')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: '1' }));
    fireEvent.click(screen.getByRole('button', { name: '2' }));
    fireEvent.click(screen.getByRole('button', { name: '3' }));
    fireEvent.click(screen.getByRole('button', { name: '4' }));
    fireEvent.click(screen.getByText('Valider et basculer'));

    await waitFor(() => expect(onSelectCashier).toHaveBeenCalledTimes(1));
    expect(onSelectCashier.mock.calls[0][0]).toMatchObject({
      id: 'cashier-1',
      name: 'Fatma',
      role: 'CASHIER',
      has_pin: 1
    });
    expect(localStorage.getItem('aljazira_admin_token')).toBe('cashier-token');
    expect(onClose).toHaveBeenCalled();
  });

  it('cannot be dismissed when used as the boot identity gate', async () => {
    render(
      <CashierSwitchModal
        isOpen={true}
        onClose={vi.fn()}
        currentCashier={null}
        onSelectCashier={vi.fn()}
        dismissible={false}
      />
    );

    await waitFor(() => expect(screen.getByText('Fatma')).toBeTruthy());
    expect(screen.getByText('Identification du caissier')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Fermer' })).toBeNull();
  });
});

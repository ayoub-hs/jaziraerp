// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { CustomersTab } from './CustomersTab.js';
import type { Customer } from '../../../types/index.js';

const customer: Customer = {
  id: 'cust-1',
  name: 'Mohamed Ali',
  phone: '98111222',
  address: 'Djerba',
  type: 'RETAIL',
  reseller_discount_percent: 0,
  wallet_balance: 50,
  total_debt: 120,
  has_overdue_tickets: true
};

const paidUpCustomer: Customer = {
  id: 'cust-2',
  name: 'Client Sans Dette',
  phone: '98222333',
  type: 'RETAIL',
  reseller_discount_percent: 0,
  wallet_balance: 0,
  total_debt: 0,
  has_overdue_tickets: false
};

function props(overrides: Record<string, unknown> = {}) {
  return {
    customers: [customer, paidUpCustomer],
    onRefreshData: vi.fn(),
    onRefresh: vi.fn(),
    ...overrides
  };
}

describe('CustomersTab', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => cleanup());

  it('filters overdue customers and loads their open debt tickets', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((url: any) => {
      if (String(url) === '/api/customers/cust-1/tickets') {
        return Promise.resolve({
          ok: true,
          json: async () => [{
            id: 'ticket-1',
            ticket_number: 'BILLET-001',
            customer_id: 'cust-1',
            date: '2026-11-01T00:00:00Z',
            total_amount: 120,
            remaining_amount: 120,
            status: 'UNPAID',
            is_overdue: true
          }]
        } as any);
      }
      return Promise.reject(new Error(`Unhandled URL: ${url}`));
    });

    render(<CustomersTab {...props()} />);
    expect(screen.getByText('Comptes Clients & Billets de Dette')).toBeTruthy();
    expect(screen.getByText('Mohamed Ali')).toBeTruthy();
    expect(screen.getByText('Client Sans Dette')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /En retard \(1\)/ }));
    expect(screen.queryByText('Client Sans Dette')).toBeNull();

    fireEvent.click(screen.getByText('Mohamed Ali'));
    await waitFor(() => expect(screen.getByText('BILLET-001')).toBeTruthy());
    expect(screen.getByText('En retard (>30j)')).toBeTruthy();
  });

  it('records a FIFO debt payment and refreshes the customer list', async () => {
    const onRefreshData = vi.fn();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((url: any, opts: any) => {
      const u = String(url);
      if (u === '/api/customers/cust-1/tickets') {
        return Promise.resolve({ ok: true, json: async () => [] } as any);
      }
      if (u === '/api/customers/cust-1/payments' && opts?.method === 'POST') {
        return Promise.resolve({ ok: true, json: async () => ({ success: true }) } as any);
      }
      return Promise.reject(new Error(`Unhandled URL: ${u}`));
    });

    render(<CustomersTab {...props({ onRefreshData })} />);
    fireEvent.click(screen.getByText('Mohamed Ali'));

    fireEvent.change(screen.getAllByPlaceholderText('Montant DT')[0], { target: { value: '50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Régler' }));

    await waitFor(() => expect(screen.getByText(/Règlement de dette de 50.000 DT enregistré/)).toBeTruthy());
    expect(onRefreshData).toHaveBeenCalledTimes(1);
    const post = fetchSpy.mock.calls.find(([url, opts]) => String(url).endsWith('/payments') && (opts as any)?.method === 'POST');
    expect(post).toBeTruthy();
  });

  it('opens the create and delete dialogs', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => [] } as any);
    render(<CustomersTab {...props()} />);

    fireEvent.click(screen.getByRole('button', { name: /Nouveau Client/ }));
    expect(screen.getByText('Ajouter un Client')).toBeTruthy();

    fireEvent.click(screen.getAllByTitle('Supprimer le client')[0]);
    expect(screen.getByText('Supprimer le Client')).toBeTruthy();
  });

  it('pages the customer directory instead of rendering every card', () => {
    const many: Customer[] = Array.from({ length: 25 }, (_, index) => ({
      ...paidUpCustomer,
      id: `cust-page-${index}`,
      name: `Client ${String(index + 1).padStart(2, '0')}`,
      phone: `9800${String(index).padStart(4, '0')}`
    }));
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => [] } as any);
    render(<CustomersTab {...props({ customers: many })} />);

    expect(screen.getByText('Client 01')).toBeTruthy();
    expect(screen.getByText('Client 20')).toBeTruthy();
    expect(screen.queryByText('Client 21')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Page suivante des clients' }));
    expect(screen.getByText('Client 21')).toBeTruthy();
    expect(screen.getByText('Client 25')).toBeTruthy();
    expect(screen.queryByText('Client 01')).toBeNull();
  });
});

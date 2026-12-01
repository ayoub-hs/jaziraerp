// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { SuppliersTab } from './SuppliersTab.js';
import type { Supplier } from '../../../types/index.js';

const supplier: Supplier = {
  id: 'sup-1',
  name: 'Chimie Plus',
  phone: '74111222',
  address: 'Sfax',
  total_debt: 300,
  credit_balance: 20
};

function props(overrides: Record<string, unknown> = {}) {
  return {
    suppliers: [supplier],
    skus: [],
    onRefreshData: vi.fn(),
    onRefresh: vi.fn(),
    ...overrides
  };
}

function baseFetch(extra?: (url: string, opts: any) => Promise<any> | null) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation((url: any, opts: any) => {
    const u = String(url);
    const handled = extra?.(u, opts);
    if (handled) return handled;
    if (u === '/api/purchases') {
      return Promise.resolve({
        ok: true,
        json: async () => [{
          id: 'pur-1',
          purchase_number: 'ACH-001',
          date: '2026-11-21T10:00:00Z',
          supplier_name: 'Chimie Plus',
          item_count: 2,
          total_amount: 300,
          cash_paid: 0,
          debt_amount: 300,
          payment_status: 'CREDIT'
        }]
      } as any);
    }
    if (u === '/api/suppliers/sup-1/tickets') {
      return Promise.resolve({
        ok: true,
        json: async () => [{
          id: 'ticket-1',
          ticket_number: 'STKT-001',
          supplier_id: 'sup-1',
          date: '2026-11-21T10:00:00Z',
          total_amount: 300,
          remaining_amount: 300,
          status: 'UNPAID',
          purchase_number: 'ACH-001'
        }]
      } as any);
    }
    return Promise.reject(new Error(`Unhandled URL: ${u}`));
  });
}

describe('SuppliersTab', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => cleanup());

  it('pages the purchase history instead of rendering every row', async () => {
    const rows = Array.from({ length: 60 }, (_, index) => ({
      id: `pur-${index}`,
      purchase_number: `ACH-${String(index + 1).padStart(3, '0')}`,
      date: '2026-11-21T10:00:00Z',
      supplier_name: 'Chimie Plus',
      item_count: 1,
      total_amount: 10,
      cash_paid: 10,
      debt_amount: 0,
      payment_status: 'PAID'
    }));
    baseFetch(url => url === '/api/purchases'
      ? Promise.resolve({ ok: true, json: async () => rows } as any)
      : null);

    render(<SuppliersTab {...props()} />);
    await waitFor(() => expect(screen.getByText('Historique des Achats & Réceptions (60)')).toBeTruthy());
    expect(screen.getByText('ACH-001')).toBeTruthy();
    expect(screen.getByText('ACH-050')).toBeTruthy();
    expect(screen.queryByText('ACH-051')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Page suivante des achats' }));
    await waitFor(() => expect(screen.getByText('ACH-051')).toBeTruthy(), { timeout: 5000 });
    expect(screen.getByText('ACH-060')).toBeTruthy();
    expect(screen.queryByText('ACH-001')).toBeNull();
  });

  it('loads the supplier directory, purchase history and open debt tickets', async () => {
    baseFetch();
    render(<SuppliersTab {...props()} />);

    expect(screen.getByText('Fournisseurs & Achats')).toBeTruthy();
    expect(screen.getAllByText('Chimie Plus').length).toBeGreaterThanOrEqual(1);
    await waitFor(() => expect(screen.getByText('Historique des Achats & Réceptions (1)')).toBeTruthy());
    expect(screen.getByText('ACH-001')).toBeTruthy();
    expect(screen.getAllByText('300.000 DT').length).toBeGreaterThanOrEqual(1);

    fireEvent.click(screen.getByText('Chimie Plus', { selector: 'h4' }));
    await waitFor(() => expect(screen.getByText('STKT-001')).toBeTruthy());
  });

  it('pays a supplier debt and refreshes the ledger', async () => {
    const onRefreshData = vi.fn();
    const onRefresh = vi.fn();
    const fetchSpy = baseFetch((url, opts) => {
      if (url === '/api/suppliers/sup-1/debt/repay' && opts?.method === 'POST') {
        return Promise.resolve({ ok: true, json: async () => ({ success: true }) } as any);
      }
      return null;
    });

    render(<SuppliersTab {...props({ onRefreshData, onRefresh })} />);
    fireEvent.click(screen.getByText('Chimie Plus', { selector: 'h4' }));

    fireEvent.change(screen.getByPlaceholderText('Montant DT à payer'), { target: { value: '50' } });
    fireEvent.click(screen.getByRole('button', { name: /Payer Fournisseur/ }));

    await waitFor(() => expect(screen.getByText(/Paiement de dette de 50.000 DT enregistré/)).toBeTruthy());
    expect(onRefreshData).toHaveBeenCalledTimes(1);
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls.some(([url, opts]) =>
      String(url).endsWith('/debt/repay') && (opts as any)?.method === 'POST'
    )).toBe(true);
  });

  it('opens the new supplier and new purchase modals', () => {
    baseFetch();
    render(<SuppliersTab {...props()} />);

    fireEvent.click(screen.getByRole('button', { name: /Nouveau Fournisseur/ }));
    expect(screen.getByText('Ajouter un Fournisseur')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Nouvel Achat/ }));
    expect(screen.getByText('Enregistrer une Réception Fournisseur')).toBeTruthy();
  });
});

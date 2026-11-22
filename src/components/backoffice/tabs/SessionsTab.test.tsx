// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { SessionsTab } from './SessionsTab.js';

const session = {
  id: 's1',
  session_number: 'SES-001',
  counter_name: 'Countertop',
  opened_at: '2026-11-21T08:00:00Z',
  closed_at: '2026-11-21T18:00:00Z',
  opening_cash: 100,
  closing_cash_counted: 250,
  variance: -1.5,
  status: 'CLOSED',
  sale_count: 4,
  sales_total: 150
};

const counter = { id: 'c1', name: 'Caisse Test', is_active: 1, created_at: '2026-11-01T00:00:00Z' };

describe('SessionsTab', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => cleanup());

  it('loads the session history and opens the drill-down detail', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((url: any) => {
      const u = String(url);
      if (u === '/api/register/sessions') {
        return Promise.resolve({ ok: true, json: async () => [session] } as any);
      }
      if (u === '/api/register/counters?active=all') {
        return Promise.resolve({ ok: true, json: async () => [counter] } as any);
      }
      if (u === '/api/register/sessions/s1') {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            session: { ...session, expected_cash: 251.5, counted_cash: 250 },
            sales: [{
              id: 'sale-1',
              receipt_number: 'REC-001',
              date: '2026-11-21T10:00:00Z',
              customer_name: 'Client Test',
              total_ttc: 20,
              cash_paid: 20,
              status: 'COMPLETED'
            }],
            movements: []
          })
        } as any);
      }
      return Promise.reject(new Error(`Unhandled URL: ${u}`));
    });

    render(<SessionsTab />);

    expect(screen.getByText('Historique des Clôtures de Caisse')).toBeTruthy();
    await waitFor(() => expect(screen.getByText('Gérer les Caisses (1 Actives)')).toBeTruthy());
    expect(screen.getByText('SES-001')).toBeTruthy();
    expect(screen.getByText('CLOSED')).toBeTruthy();
    expect(screen.getByText('4')).toBeTruthy();
    expect(screen.getByText('150.000 DT')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Détails/ }));
    await waitFor(() => {
      expect(screen.getByText('Détail de la Session : SES-001')).toBeTruthy();
      expect(screen.getByText('REC-001')).toBeTruthy();
    });
    expect(screen.getByText('Client Test')).toBeTruthy();
  });

  it('creates and deletes counters from the counters modal', async () => {
    let counters = [counter];
    vi.spyOn(globalThis, 'fetch').mockImplementation((url: any, opts: any) => {
      const u = String(url);
      if (u === '/api/register/sessions') {
        return Promise.resolve({ ok: true, json: async () => [session] } as any);
      }
      if (u === '/api/register/counters?active=all') {
        return Promise.resolve({ ok: true, json: async () => counters } as any);
      }
      if (u === '/api/register/counters' && opts?.method === 'POST') {
        counters = [...counters, { id: 'c2', name: 'Caisse 2', is_active: 1, created_at: '2026-11-22T00:00:00Z' }];
        return Promise.resolve({ ok: true, json: async () => ({ success: true }) } as any);
      }
      if (u === '/api/register/counters/c1' && opts?.method === 'DELETE') {
        counters = counters.filter(c => c.id !== 'c1');
        return Promise.resolve({ ok: true, json: async () => ({ success: true }) } as any);
      }
      return Promise.reject(new Error(`Unhandled URL: ${u}`));
    });

    render(<SessionsTab />);
    await waitFor(() => expect(screen.getByText('Gérer les Caisses (1 Actives)')).toBeTruthy());

    fireEvent.click(screen.getByText('Gérer les Caisses (1 Actives)'));
    expect(screen.getByText('Gestion des Caisses & Terminaux')).toBeTruthy();
    expect(screen.getByText('Caisse Test')).toBeTruthy();

    fireEvent.change(screen.getByPlaceholderText(/Nom de la nouvelle caisse/), { target: { value: 'Caisse 2' } });
    fireEvent.click(screen.getByText('Ajouter'));
    await waitFor(() => expect(screen.getByText('Caisse 2')).toBeTruthy());

    fireEvent.click(screen.getAllByTitle('Désactiver / Supprimer')[0]);
    expect(screen.getByText('Supprimer / Désactiver la Caisse')).toBeTruthy();
    fireEvent.click(screen.getByText('Supprimer'));
    await waitFor(() => expect(screen.queryByText('Caisse Test')).toBeNull());
  });
});

// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { DashboardTab } from './DashboardTab.js';

describe('DashboardTab', () => {
  beforeEach(() => {
    cleanup();
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/reports/dashboard-summary')) {
        return {
          ok: true,
          json: async () => ({
            sales_count: 1,
            total_ttc: 100,
            cash_paid: 60,
            card_paid: 30,
            credit_amount: 10
          })
        };
      }
      if (url.includes('/api/accounting/stock-valuation')) {
        return { ok: true, json: async () => ({ total_inventory_valuation: 5000 }) };
      }
      if (url.includes('/api/reports/pending-invoices')) {
        return { ok: true, json: async () => ({ rows: [{ id: 'p1' }], totals: { remaining_ttc: 40 } }) };
      }
      if (url.includes('/api/health/ready')) {
        return { ok: true, json: async () => ({ status: 'ok', checks: { backup: '2h' } }) };
      }
      if (url.includes('/api/security/exceptions')) {
        const total = url.includes('severity=CRITICAL') ? 1 : 2;
        return { ok: true, json: async () => ({ rows: [], total, limit: 1, offset: 0 }) };
      }
      if (url.includes('/api/capabilities/health')) {
        return {
          ok: true,
          json: async () => ({ status: 'ok', checks: [] })
        };
      }
      if (url.endsWith('/api/capabilities')) {
        return { ok: true, json: async () => ({ capabilities: {} }) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    }) as any);
  });

  afterEach(() => vi.unstubAllGlobals());

  it('shows today sales, cash, card, credit, stock, pending and health', async () => {
    render(<DashboardTab />);
    await waitFor(() => expect(screen.getByTestId('backoffice-dashboard')).toBeTruthy());
    await waitFor(() => expect(screen.getAllByText('100.000 DT').length).toBeGreaterThan(0));
    expect(screen.getByText('60.000 DT')).toBeTruthy();
    expect(screen.getByText('30.000 DT')).toBeTruthy();
    expect(screen.getByText('10.000 DT')).toBeTruthy();
    expect(screen.getByText('5 000.000 DT')).toBeTruthy();
    expect(screen.getByText('1 · 40.000 DT')).toBeTruthy();
    expect(screen.getByText('Prête')).toBeTruthy();
    expect(screen.getByText('2h')).toBeTruthy();
    // T2: WARNING (2) + CRITICAL (1) exceptions awaiting review.
    expect(screen.getByText('Exceptions à vérifier')).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();
  });
});

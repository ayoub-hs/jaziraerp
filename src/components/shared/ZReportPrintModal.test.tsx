// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { ZReportPrintModal } from './ZReportPrintModal.js';

const closedSession = {
  session: {
    id: 's1',
    session_number: 'SES-Z-001',
    counter_name: 'Comptoir Z',
    opened_at: '2026-11-27T08:00:00Z',
    closed_at: '2026-11-27T18:00:00Z',
    status: 'CLOSED',
    opening_cash: 100,
    expected_cash: 251.5,
    counted_cash: 250,
    difference: -1.5,
    notes: 'RAS'
  },
  live_cash_breakdown: {
    opening_cash: 100,
    cash_sales: 170,
    cash_refunds: 18.5,
    cash_in: 0,
    cash_out: 0,
    expected_cash: 251.5
  },
  payments: {
    sales_count: 4,
    total_sales_ttc: 150,
    cash_paid: 170,
    card_paid: 5,
    check_paid: 0,
    traite_paid: 0,
    transfer_paid: 0,
    wallet_paid: 0,
    credit_amount: 0,
    timbre_total: 1,
    vat_retention_total: 0
  },
  tax_summary: { rates: [{ rate: 19, base: 126.05, amount: 23.95 }], fodec_amount: 0, timbre_amount: 1 },
  movements: [{ id: 'm1', type: 'CASH_IN', amount: 20, reason: 'Monnaie' }],
  notes: 'RAS'
};

describe('ZReportPrintModal', () => {
  beforeEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ printer_width: '58' })
    })) as any);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders the HTML Z with expected, counted, variance, tenders and taxes', () => {
    render(<ZReportPrintModal isOpen onClose={vi.fn()} sessionData={closedSession} />);
    const z = screen.getByTestId('z-report');
    expect(z.getAttribute('data-provisional')).toBe('false');
    expect(z.className).toContain('z-report-58');
    expect(screen.getByText('RAPPORT Z')).toBeTruthy();
    expect(screen.getByText('SES-Z-001')).toBeTruthy();
    expect(screen.getByText('Comptoir Z')).toBeTruthy();
    expect(screen.getByText('Attendu')).toBeTruthy();
    expect(screen.getByText('Compté')).toBeTruthy();
    expect(screen.getByText('Écart')).toBeTruthy();
    expect(screen.getByText('251.500 DT')).toBeTruthy();
    expect(screen.getByText('250.000 DT')).toBeTruthy();
    expect(screen.getByText('-1.500 DT')).toBeTruthy();
    expect(screen.getByText('TVA 19%')).toBeTruthy();
    expect(screen.getByText('Carte')).toBeTruthy();
    expect(screen.getByText('RAS')).toBeTruthy();
  });

  it('watermarks and blocks official printing for a provisional offline close', () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});
    render(<ZReportPrintModal isOpen onClose={vi.fn()} sessionData={closedSession} provisional />);
    expect(screen.getByTestId('z-report').getAttribute('data-provisional')).toBe('true');
    expect(screen.getAllByText(/PROVISOIRE/).length).toBeGreaterThan(0);
    const printBtn = screen.getByRole('button', { name: /^Imprimer$/ });
    expect((printBtn as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(printBtn);
    expect(printSpy).not.toHaveBeenCalled();
  });

  it('uses the 80 mm class when requested', () => {
    render(<ZReportPrintModal isOpen onClose={vi.fn()} sessionData={closedSession} width={80} />);
    expect(screen.getByTestId('z-report').className).toContain('z-report-80');
    expect(screen.getByText('80 mm · officiel')).toBeTruthy();
  });
});

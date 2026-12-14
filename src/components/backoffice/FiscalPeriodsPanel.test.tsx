// @vitest-environment jsdom
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FiscalPeriodsPanel } from './FiscalPeriodsPanel.js';

vi.mock('../../utils/csv.js', () => ({ exportToCsv: vi.fn() }));
import { exportToCsv } from '../../utils/csv.js';

const vatReport = {
  kind: 'VAT_RETURN',
  status: 'DRAFT',
  period: { from: '2026-12-01', to: '2026-12-31' },
  net_sales: { ht: 8.403, vat: 1.597 },
  purchases: { recoverable_vat: 0 },
  vat_due: 1.597,
  rates: [],
  all_sales: {
    label: 'Ventes taxables totales (toutes origines)',
    note: 'à valider par le comptable',
    ht: 16.806,
    fodec: 0,
    vat: 3.194,
    ttc: 20
  },
  legal_note: 'Brouillon de travail.'
};

describe('FiscalPeriodsPanel VAT report (T15)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    global.fetch = vi.fn(async (url: string) => {
      const key = String(url);
      if (key.includes('/api/fiscal/periods')) {
        return { ok: true, json: async () => ({ periods: [], fiscal_year_start_month: 1 }) } as Response;
      }
      if (key.includes('/api/reports/vat-return')) {
        return { ok: true, json: async () => vatReport } as Response;
      }
      return { ok: false, json: async () => ({}) } as Response;
    }) as any;
  });

  it('shows the all-origins line with the accountant note and exports it to CSV', async () => {
    render(<FiscalPeriodsPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Déclaration TVA' }));

    expect(await screen.findByText(/Ventes taxables totales \(toutes origines\)/)).toBeTruthy();
    expect(screen.getByText(/à valider par le comptable/)).toBeTruthy();
    expect(screen.getByText(/20\.000 DT/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Exporter CSV/i }));
    await waitFor(() => expect(exportToCsv).toHaveBeenCalledTimes(1));
    const rows = (exportToCsv as any).mock.calls[0][2] as unknown[][];
    expect(JSON.stringify(rows)).toContain('toutes origines');
  });
});

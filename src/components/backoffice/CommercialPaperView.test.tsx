// @vitest-environment jsdom
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CommercialPaperView } from './CommercialPaperView.js';

vi.mock('../../utils/csv.js', () => ({ exportToCsv: vi.fn() }));
import { exportToCsv } from '../../utils/csv.js';

const paper = {
  id: 'paper-1',
  paper_number: 'CHQ-900',
  type: 'CHEQUE',
  direction: 'RECEIVED',
  bank_name: 'BIAT',
  amount: 250,
  amount_words: '*** Deux cent cinquante dinars ***',
  drawer_name: 'Client Chèque',
  payee_name: 'Boutique',
  issue_date: '2026-12-01',
  due_date: '2026-12-15',
  status: 'EN_PORTEFEUILLE',
  verification_reference: 'VERIF-EFFET-9',
  created_at: '2026-12-01T10:00:00.000Z',
  updated_at: '2026-12-01T10:00:00.000Z'
};

describe('CommercialPaperView verification reference (T16)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    global.fetch = vi.fn(async (url: string) => {
      const key = String(url);
      if (key.includes('/api/commercial-paper/summary')) {
        return { ok: true, json: async () => ({}) } as Response;
      }
      if (key.includes('/api/commercial-paper')) {
        return { ok: true, json: async () => [paper] } as Response;
      }
      return { ok: false, json: async () => ({}) } as Response;
    }) as any;
  });

  it('shows the reference on the row and exports it to CSV', async () => {
    render(<CommercialPaperView customers={[]} suppliers={[]} />);
    expect(await screen.findByText('CHQ-900')).toBeTruthy();
    expect(screen.getByText(/Réf\. vérif\. : VERIF-EFFET-9/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Exporter CSV/i }));
    await waitFor(() => expect(exportToCsv).toHaveBeenCalledTimes(1));
    const rows = (exportToCsv as any).mock.calls[0][2] as unknown[][];
    expect(JSON.stringify(rows)).toContain('VERIF-EFFET-9');
  });
});

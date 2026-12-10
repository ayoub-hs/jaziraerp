// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { DocumentsSettingsPanel } from './DocumentsSettingsPanel.js';

const shop = {
  shop_name: 'Mon Entreprise',
  receipt_legal_mentions: 'RC 12345',
  invoice_legal_mentions: 'SARL au capital de 10 000 DT',
  delivery_note_legal_mentions: 'Réserves à signaler',
  gift_receipt_terms: 'Échange sous 7 jours',
  gift_receipt_validity_days: '30',
  document_retention_years: '10',
  document_retention_note: 'À confirmer',
  printer_width: '80'
};

describe('DocumentsSettingsPanel', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    global.fetch = vi.fn().mockImplementation(async (url: string, opts?: any) => {
      if (url === '/api/settings/shop' && opts?.method === 'PUT') {
        return { ok: true, json: async () => ({ ...shop, ...JSON.parse(opts.body) }) };
      }
      if (url === '/api/settings/shop') {
        return { ok: true, json: async () => shop };
      }
      return { ok: true, json: async () => ({}) };
    }) as any;
  });

  it('loads and saves the legal mentions and retention fields', async () => {
    render(<DocumentsSettingsPanel />);

    await waitFor(() => {
      expect(screen.getByDisplayValue('RC 12345')).toBeTruthy();
      expect(screen.getByDisplayValue('SARL au capital de 10 000 DT')).toBeTruthy();
      expect(screen.getByDisplayValue('Échange sous 7 jours')).toBeTruthy();
      expect(screen.getByDisplayValue('10')).toBeTruthy();
      expect((screen.getByLabelText('Largeur du ticket thermique') as HTMLSelectElement).value).toBe('80');
    });

    fireEvent.change(screen.getByDisplayValue('RC 12345'), {
      target: { value: 'RC 99999' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(screen.getByText('Mentions légales enregistrées.')).toBeTruthy());

    const putCall = (global.fetch as any).mock.calls.find(([url, opts]: any[]) =>
      url === '/api/settings/shop' && opts?.method === 'PUT'
    );
    expect(JSON.parse(putCall[1].body)).toEqual({
      receipt_legal_mentions: 'RC 99999',
      invoice_legal_mentions: 'SARL au capital de 10 000 DT',
      delivery_note_legal_mentions: 'Réserves à signaler',
      gift_receipt_terms: 'Échange sous 7 jours',
      gift_receipt_validity_days: '30',
      document_retention_years: '10',
      document_retention_note: 'À confirmer',
      printer_width: '80'
    });
  });
});

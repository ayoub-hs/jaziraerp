// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { PaymentsSettingsPanel } from './PaymentsSettingsPanel.js';

const baseShop = {
  shop_name: 'Mon Entreprise',
  shop_subtitle: '',
  shop_address: '',
  shop_phone: '',
  tax_id: '',
  withholding_agent: '0',
  enabled_payment_methods: JSON.stringify(['CASH', 'CARD', 'CHECK', 'TRAITE', 'TRANSFER', 'WALLET', 'CREDIT'])
};

function installFetch(putHandler?: (body: any) => Promise<any> | null) {
  global.fetch = vi.fn().mockImplementation(async (url: string, opts?: any) => {
    if (url.includes('/api/settings/shop') && opts?.method === 'PUT') {
      const body = JSON.parse(opts.body);
      const custom = putHandler?.(body);
      if (custom) return custom;
      return { ok: true, json: async () => ({ ...baseShop, ...body }) };
    }
    if (url.includes('/api/settings/shop')) {
      return { ok: true, json: async () => baseShop };
    }
    return { ok: true, json: async () => ({}) };
  }) as any;
}

function putBodies(): any[] {
  return (global.fetch as any).mock.calls
    .filter(([url, opts]: any[]) => url.includes('/api/settings/shop') && opts?.method === 'PUT')
    .map(([, opts]: any[]) => JSON.parse(opts.body));
}

describe('PaymentsSettingsPanel', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    installFetch();
  });

  it('keeps cash forced on and saves a disabled tender immediately', async () => {
    render(<PaymentsSettingsPanel />);
    await waitFor(() => expect(screen.getByText('Moyens de paiement')).toBeTruthy());

    const cashInput = screen.getByText('Espèces').closest('label')?.querySelector('input') as HTMLInputElement;
    expect(cashInput.checked).toBe(true);
    expect(cashInput.disabled).toBe(true);

    fireEvent.click(screen.getByText('Carte bancaire'));

    await waitFor(() => expect(screen.getByText('Moyens de paiement enregistrés.')).toBeTruthy());
    const body = putBodies()[putBodies().length - 1];
    const methods = JSON.parse(body.enabled_payment_methods);
    expect(methods).toContain('CASH');
    expect(methods).not.toContain('CARD');
  });

  it('rolls back the tender when the save fails', async () => {
    installFetch(() => Promise.resolve({ ok: false, json: async () => ({ error: 'nope' }) }));
    render(<PaymentsSettingsPanel />);
    await waitFor(() => expect(screen.getByText('Carte bancaire')).toBeTruthy());

    const cardInput = screen.getByText('Carte bancaire').closest('label')?.querySelector('input') as HTMLInputElement;
    expect(cardInput.checked).toBe(true);

    fireEvent.click(screen.getByText('Carte bancaire'));

    await waitFor(() => {
      expect(screen.getByText(/nope/)).toBeTruthy();
      expect(cardInput.checked).toBe(true);
    });
  });
});

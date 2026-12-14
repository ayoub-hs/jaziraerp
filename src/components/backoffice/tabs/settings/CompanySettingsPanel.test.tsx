// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { CompanySettingsPanel } from './CompanySettingsPanel.js';

const shop = {
  shop_name: 'Société Al Jazira SHSP',
  shop_subtitle: 'Détergents & Hygiène',
  shop_address: 'El May, Djerba',
  shop_phone: '+216 75 000 000',
  tax_id: '1234567/A/M/000'
};

function installFetch(overrides: Record<string, any> = {}) {
  global.fetch = vi.fn().mockImplementation(async (url: string, opts?: any) => {
    const key = `${opts?.method || 'GET'} ${url}`;
    if (overrides[key]) return overrides[key];
    if (url === '/api/settings/shop' && opts?.method === 'PUT') {
      return { ok: true, json: async () => ({ ...shop, ...JSON.parse(opts.body) }) };
    }
    if (url === '/api/settings/shop') {
      return { ok: true, json: async () => shop };
    }
    return { ok: true, json: async () => ({}) };
  }) as any;
}

describe('CompanySettingsPanel', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    installFetch();
  });

  it('loads the identity fields and saves only its own keys', async () => {
    render(<CompanySettingsPanel />);

    await waitFor(() => {
      expect(screen.getByDisplayValue('Société Al Jazira SHSP')).toBeTruthy();
      expect(screen.getByDisplayValue('Détergents & Hygiène')).toBeTruthy();
      expect(screen.getByDisplayValue('El May, Djerba')).toBeTruthy();
      expect(screen.getByDisplayValue('1234567/A/M/000')).toBeTruthy();
    });

    fireEvent.change(screen.getByDisplayValue('Société Al Jazira SHSP'), {
      target: { value: 'Nouvelle Société' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(screen.getByText('Coordonnées enregistrées.')).toBeTruthy());

    const putCall = (global.fetch as any).mock.calls.find(([url, opts]: any[]) =>
      url === '/api/settings/shop' && opts?.method === 'PUT'
    );
    expect(JSON.parse(putCall[1].body)).toEqual({
      shop_name: 'Nouvelle Société',
      shop_subtitle: 'Détergents & Hygiène',
      shop_address: 'El May, Djerba',
      shop_city: '',
      shop_postal_code: '',
      shop_country: 'TN',
      shop_rib: '',
      shop_phone: '+216 75 000 000',
      tax_id: '1234567/A/M/000',
      // T10: legacy NONE rows normalize to the flat STANDARD duty in the form.
      sale_timbre_mode: 'STANDARD',
      large_surface_ticket_timbre: '0',
      vat_retention_rate: '25',
      fiscal_origin_mode: 'LEGACY',
      deferred_invoice_timbre: '1',
      deferred_invoice_require_customer: '0'
    });
  });
});

// @vitest-environment jsdom
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TaxSettingsPanel } from './TaxSettingsPanel.js';
import type { ShopInfo } from '../../services/shopInfo.js';

const component = {
  id: 'tax-component-tva-19',
  code: 'TVA_19',
  label: 'TVA 19% (à vérifier)',
  kind: 'VAT' as const,
  calc_type: 'PERCENT' as const,
  rate: 19,
  fixed_amount: null,
  base: 'LINE_GROSS' as const,
  price_includes: 1,
  in_vat_base: 0,
  recoverable: 1,
  applies_to: 'SALE' as const,
  legal_reference: 'À vérifier',
  verification_status: 'DRAFT' as const,
  verified_by: null,
  verified_at: null,
  effective_from: null,
  effective_to: null,
  active: 1,
  notes: null,
  created_at: '2026-11-18T00:00:00.000Z',
  updated_at: '2026-11-18T00:00:00.000Z',
  profile_count: 1
};

const profile = {
  id: 'tax-profile-sale-standard',
  code: 'SALE_STANDARD',
  label: 'Ventes — TVA 19% (à vérifier)',
  applies_to: 'SALE' as const,
  active: 1,
  notes: null,
  created_at: '2026-11-18T00:00:00.000Z',
  updated_at: '2026-11-18T00:00:00.000Z',
  components: [{ ...component, sort_order: 10 }],
  product_count: 0,
  is_default_sale: true,
  is_default_purchase: false
};

const purchaseProfile = {
  ...profile,
  id: 'tax-profile-purchase-standard',
  code: 'PURCHASE_STANDARD',
  label: 'Achats — TVA 19% (à vérifier)',
  applies_to: 'PURCHASE' as const,
  components: [{ ...component, applies_to: 'PURCHASE' as const, sort_order: 10 }],
  is_default_sale: false,
  is_default_purchase: true
};

const shop: ShopInfo = {
  shop_name: 'Al Jazira',
  shop_subtitle: '',
  shop_address: '',
  shop_phone: '',
  tax_id: '1234567A',
  legal_form: 'SARL',
  taxpayer_category: 'PM',
  tax_residence: '1',
  activity: 'Commerce de détail',
  email: 'contact@example.tn',
  fiscal_year_start_month: '1',
  vat_regime: 'Réel',
  default_sale_tax_profile_id: profile.id,
  default_purchase_tax_profile_id: '',
  modules_configured: '1',
  withholding_agent: '0',
  enabled_modules: '[]'
};

function mockFetch() {
  global.fetch = vi.fn(async (url: string, options?: any) => {
    if (url === '/api/settings/shop' && (!options || !options.method || options.method === 'GET')) {
      return { ok: true, json: async () => shop };
    }
    if (url === '/api/settings/shop' && options?.method === 'PUT') {
      return {
        ok: true,
        json: async () => ({ ...shop, ...JSON.parse(options.body) })
      };
    }
    if (url === '/api/tax/components' && (!options || !options.method || options.method === 'GET')) {
      return { ok: true, json: async () => [component] };
    }
    if (url === '/api/tax/components' && options?.method === 'POST') {
      const body = JSON.parse(options.body);
      return { ok: true, json: async () => ({ ...component, ...body, id: 'new-component' }) };
    }
    if (url === '/api/tax/profiles' && (!options || !options.method || options.method === 'GET')) {
      return { ok: true, json: async () => [profile, purchaseProfile] };
    }
    if (url === '/api/tax/products' && (!options || !options.method || options.method === 'GET')) {
      return {
        ok: true,
        json: async () => [
          {
            id: 'prod-1',
            name: 'Savon',
            size_label: '1L',
            barcode: '123',
            active: 1,
            tax_profile_id: null,
            family_name: 'Savon',
            tax_profile_code: null,
            tax_profile_label: null,
            purchase_tax_profile_id: null,
            purchase_tax_profile_code: null,
            purchase_tax_profile_label: null
          }
        ]
      };
    }
    if (url.startsWith('/api/tax/products/') && options?.method === 'PUT') {
      return { ok: true, json: async () => ({ id: 'prod-1', tax_profile_id: profile.id }) };
    }
    return { ok: false, json: async () => ({ error: `Unhandled ${url}` }) };
  }) as any;
}

describe('TaxSettingsPanel', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    mockFetch();
  });

  it('shows the fiscal profile, the draft warning and tax rows', async () => {
    render(<TaxSettingsPanel />);

    await waitFor(() => {
      expect(screen.getByText('SALE_STANDARD')).toBeTruthy();
      expect(screen.getAllByText('TVA_19').length).toBeGreaterThan(0);
      expect(screen.getByText('À vérifier')).toBeTruthy();
    });

    expect(screen.getByDisplayValue('SARL')).toBeTruthy();
    expect(screen.getByDisplayValue('Commerce de détail')).toBeTruthy();
    expect(screen.getByText(/provisoires/i)).toBeTruthy();
  });

  it('saves the fiscal profile fields to shop settings', async () => {
    render(<TaxSettingsPanel />);

    await waitFor(() => expect(screen.getByDisplayValue('SARL')).toBeTruthy());
    fireEvent.change(screen.getByDisplayValue('SARL'), { target: { value: 'SUARL' } });
    fireEvent.click(screen.getByRole('button', { name: /Enregistrer le profil fiscal/i }));

    await waitFor(() => {
      const calls = (global.fetch as any).mock.calls.filter(
        ([url, options]: any[]) => url === '/api/settings/shop' && options?.method === 'PUT'
      );
      expect(calls).toHaveLength(1);
      const body = JSON.parse(calls[0][1].body);
      expect(body.legal_form).toBe('SUARL');
      expect(body.taxpayer_category).toBe('PM');
      expect(body.default_sale_tax_profile_id).toBe(profile.id);
    });
  });

  it('creates a tax component from the modal', async () => {
    render(<TaxSettingsPanel />);

    await waitFor(() => expect(screen.getAllByText('TVA_19').length).toBeGreaterThan(0));
    fireEvent.click(screen.getByRole('button', { name: /Nouveau composant/i }));

    fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'FODEC_TEST' } });
    fireEvent.change(screen.getByLabelText('Libellé'), { target: { value: 'FODEC test' } });
    fireEvent.change(screen.getByLabelText('Taux (%)'), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: /^Enregistrer$/i }));

    await waitFor(() => {
      const calls = (global.fetch as any).mock.calls.filter(
        ([url, options]: any[]) => url === '/api/tax/components' && options?.method === 'POST'
      );
      expect(calls).toHaveLength(1);
      const body = JSON.parse(calls[0][1].body);
      expect(body.code).toBe('FODEC_TEST');
      expect(body.rate).toBe(1);
      expect(body.kind).toBe('VAT');
    });
  });

  it('assigns a sale tax profile to a product', async () => {
    render(<TaxSettingsPanel />);

    await waitFor(() => expect(screen.getByLabelText(/Profil fiscal de vente de Savon/i)).toBeTruthy());
    fireEvent.change(screen.getByLabelText(/Profil fiscal de vente de Savon/i), {
      target: { value: profile.id }
    });

    await waitFor(() => {
      const calls = (global.fetch as any).mock.calls.filter(
        ([url, options]: any[]) =>
          url === '/api/tax/products/prod-1' && options?.method === 'PUT'
      );
      expect(calls).toHaveLength(1);
      expect(JSON.parse(calls[0][1].body).tax_profile_id).toBe(profile.id);
    });
  });

  it('assigns a purchase tax profile to a product', async () => {
    render(<TaxSettingsPanel />);

    const selector = await screen.findByLabelText(/Profil fiscal d'achat de Savon/i);
    fireEvent.change(selector, { target: { value: purchaseProfile.id } });

    await waitFor(() => {
      const calls = (global.fetch as any).mock.calls.filter(
        ([url, options]: any[]) =>
          url === '/api/tax/products/prod-1' && options?.method === 'PUT'
      );
      expect(calls).toHaveLength(1);
      expect(JSON.parse(calls[0][1].body).purchase_tax_profile_id).toBe(purchaseProfile.id);
    });
  });
});

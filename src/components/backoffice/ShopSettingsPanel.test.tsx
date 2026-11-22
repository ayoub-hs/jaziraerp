// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ShopSettingsPanel } from './ShopSettingsPanel';
import { authService } from '../../services/authService';

const shop = (modules: string[]) => ({
  shop_name: 'Société Al Jazira SHSP',
  shop_subtitle: 'Détergents & Hygiène',
  shop_address: 'El May, Djerba',
  shop_phone: '+216 75 000 000',
  tax_id: '1234567/A/M/000',
  default_retail_markup_percent: '30',
  default_wholesale_markup_percent: '20',
  withholding_agent: '0',
  enabled_modules: JSON.stringify(modules)
});

function installFetch(modules: string[]) {
  global.fetch = vi.fn().mockImplementation(async (url: string) => {
    if (url.includes('/api/settings/shop')) {
      return { ok: true, json: async () => shop(modules) };
    }
    if (url.includes('/api/settings/storage')) {
      return { ok: true, json: async () => ({ external_backup_path: '', auto_backup_on_z_report: '0' }) };
    }
    if (url.includes('/api/settings')) {
      return { ok: true, json: async () => ({}) };
    }
    if (url.includes('/api/auth/status')) {
      return { ok: true, json: async () => ({ configured: false, locked: false, shop_name: 'Société Al Jazira SHSP' }) };
    }
    if (url.includes('/api/delivery-zones')) {
      return { ok: true, json: async () => [] };
    }
    return { ok: true, json: async () => [] };
  }) as any;
}

describe('ShopSettingsPanel', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    installFetch(['manufacturing', 'management_reporting', 'commercial_paper', 'online_ordering', 'tej_withholding']);
  });

  it('renders the company identity and loads values from the API', async () => {
    render(<ShopSettingsPanel />);

    await waitFor(() => {
      expect(screen.getByDisplayValue('Société Al Jazira SHSP')).toBeTruthy();
      expect(screen.getByDisplayValue('Détergents & Hygiène')).toBeTruthy();
      expect(screen.getByDisplayValue('El May, Djerba')).toBeTruthy();
      expect(screen.getByDisplayValue('1234567/A/M/000')).toBeTruthy();
    });
  });

  it('hides bookshop service prices when the bookshop module is disabled', async () => {
    installFetch([]);
    render(<ShopSettingsPanel />);

    await waitFor(() => {
      expect(screen.queryByText(/Photocopie N&B/i)).toBeNull();
      expect(screen.getByText(/Activez le module Librairie/i)).toBeTruthy();
    });
  });

  it('shows bookshop service prices when the bookshop module is enabled', async () => {
    installFetch(['bookshop']);
    render(<ShopSettingsPanel />);

    await waitFor(() => {
      expect(screen.getByText(/Photocopie N&B/i)).toBeTruthy();
      expect(screen.getByText(/Plastification A4/i)).toBeTruthy();
    });
  });

  it('renders the Sécurité section with unconfigured state and triggers the modal', async () => {
    vi.spyOn(authService, 'isConfigured').mockReturnValue(false);
    vi.spyOn(authService, 'syncStatus').mockResolvedValue({
      configured: false,
      locked: false,
      shop_name: 'Société Al Jazira SHSP'
    });

    render(<ShopSettingsPanel />);

    await waitFor(() => {
      expect(screen.getByText('Sécurité non configurée')).toBeTruthy();
      expect(screen.getByText('Configurer le code PIN')).toBeTruthy();
    });

    fireEvent.click(screen.getByText('Configurer le code PIN'));
    await waitFor(() => expect(screen.getByText(/Configuration de Sécurité/i)).toBeTruthy());
  });

  it('renders the Sécurité section with configured state', async () => {
    vi.spyOn(authService, 'isConfigured').mockReturnValue(true);
    vi.spyOn(authService, 'syncStatus').mockResolvedValue({
      configured: true,
      locked: false,
      shop_name: 'Société Al Jazira SHSP'
    });

    render(<ShopSettingsPanel />);

    await waitFor(() => {
      expect(screen.getByText('Sécurité configurée')).toBeTruthy();
      expect(screen.getByText('Modifier le code PIN / MDP')).toBeTruthy();
    });
  });
});

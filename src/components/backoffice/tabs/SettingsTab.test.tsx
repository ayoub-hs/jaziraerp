// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { SettingsTab } from './SettingsTab.js';

const shop = {
  shop_name: 'Société Al Jazira SHSP',
  shop_subtitle: '',
  shop_address: 'El May, Djerba',
  shop_phone: '',
  tax_id: '',
  default_retail_markup_percent: '30',
  default_wholesale_markup_percent: '20',
  withholding_agent: '0',
  enabled_modules: '[]'
};

const general = {
  default_delivery_fee: '7.000',
  service_price_copy_bw: '0.100',
  service_price_copy_color: '0.500',
  service_price_print_bw: '0.150',
  service_price_print_color: '0.600',
  service_price_plastif: '1.000',
  service_price_reliure: '2.500'
};

describe('SettingsTab', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    window.history.replaceState({}, '', '/');
    global.fetch = vi.fn().mockImplementation(async (url: string) => {
      if (url === '/api/settings/shop') return { ok: true, json: async () => shop };
      if (url === '/api/settings') return { ok: true, json: async () => general };
      if (url === '/api/settings/storage') {
        return { ok: true, json: async () => ({ external_backup_path: '/mnt/usb', auto_backup_on_z_report: '1' }) };
      }
      if (url === '/api/health/ready') {
        return { ok: true, json: async () => ({ checks: { external_backup: 'ok' } }) };
      }
      if (url === '/api/auth/status') {
        return { ok: true, json: async () => ({ configured: true, locked: false, shop_name: 'Société Al Jazira SHSP' }) };
      }
      if (url.startsWith('/api/tax/')) {
        return { ok: true, json: async () => [] };
      }
      if (url.startsWith('/api/fiscal/')) {
        return { ok: true, json: async () => [] };
      }
      return { ok: true, json: async () => ({}) };
    }) as any;
  });

  afterEach(() => {
    window.history.replaceState({}, '', '/');
  });

  it('opens on Entreprise and navigates between the settings sections', async () => {
    render(<SettingsTab />);

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Entreprise' })).toBeTruthy());
    expect(screen.getByDisplayValue('Société Al Jazira SHSP')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Ventes & tarifs' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Ventes & tarifs' })).toBeTruthy());
    expect(screen.getByDisplayValue('30')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Documents & mentions' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Documents & mentions légales' })).toBeTruthy());
    expect(screen.getByText(/registre légal/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Paiements' }));
    await waitFor(() => expect(screen.getByText('Moyens de paiement')).toBeTruthy());
    expect(screen.getByText('Espèces')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Modules & métier' }));
    await waitFor(() => expect(screen.getByText('Boutique & Détail')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Sécurité' }));
    await waitFor(() => expect(screen.getByText('Sécurité configurée')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Sauvegardes' }));
    await waitFor(() => expect(screen.getByDisplayValue('/mnt/usb')).toBeTruthy());
  });

  it('guards section changes when the current form has unsaved edits', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<SettingsTab />);
    await waitFor(() => expect(screen.getByDisplayValue('Société Al Jazira SHSP')).toBeTruthy());

    fireEvent.change(screen.getByDisplayValue('Société Al Jazira SHSP'), {
      target: { value: 'Brouillon' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Paiements' }));

    expect(confirmSpy).toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Entreprise' })).toBeTruthy();

    confirmSpy.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Paiements' }));
    await waitFor(() => expect(screen.getByText('Moyens de paiement')).toBeTruthy());
  });

  it('restores the section from the URL', async () => {
    window.history.replaceState({}, '', '/backoffice/settings?section=payments');
    render(<SettingsTab />);

    await waitFor(() => expect(screen.getByText('Moyens de paiement')).toBeTruthy());
    expect(screen.queryByRole('heading', { name: 'Entreprise' })).toBeNull();
  });
});

// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ShopSettingsPanel } from './ShopSettingsPanel';
import { authService } from '../../services/authService';

describe('ShopSettingsPanel', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/settings/shop')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({
            shop_name: 'Société Al Jazira SHSP',
            shop_subtitle: 'Détergents & Hygiène',
            shop_address: 'El May, Djerba',
            shop_phone: '+216 75 000 000',
            tax_id: '1234567/A/M/000',
            default_retail_markup_percent: '30',
            default_wholesale_markup_percent: '20',
            withholding_agent: '0',
            enabled_modules: JSON.stringify([
              'manufacturing',
              'management_reporting',
              'commercial_paper',
              'online_ordering',
              'tej_withholding'
            ])
          })
        });
      }
      if (url.includes('/api/auth/status')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({
            configured: false,
            locked: false,
            shop_name: 'Société Al Jazira SHSP'
          })
        });
      }
      if (url.includes('/api/orders/pending-count')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ count: 2 })
        });
      }
      if (url.includes('/api/delivery-zones')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve([])
        });
      }
      if (url.includes('/api/materials')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve([{ id: 'm1' }, { id: 'm2' }]) });
      }
      if (url.includes('/api/production/batches')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve([{ id: 'b1' }]) });
      }
      if (url.includes('/api/containers')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
      }
      return Promise.reject(new Error(`Unhandled URL: ${url}`));
    });
  });

  it('renders shop settings form and loads values from API', async () => {
    render(<ShopSettingsPanel />);

    await waitFor(() => {
      expect(screen.getByDisplayValue('Société Al Jazira SHSP')).toBeTruthy();
      expect(screen.getByDisplayValue('Détergents & Hygiène')).toBeTruthy();
      expect(screen.getByDisplayValue('El May, Djerba')).toBeTruthy();
    });
  });

  it('treats an empty enabled_modules array as core-only', async () => {
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/settings/shop')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({
            shop_name: 'Mon Entreprise',
            shop_subtitle: '',
            shop_address: '',
            shop_phone: '',
            tax_id: '',
            withholding_agent: '0',
            enabled_modules: '[]'
          })
        });
      }
      if (url.includes('/api/settings')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
      }
      if (url.includes('/api/auth/status')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ configured: true, locked: false, shop_name: 'Mon Entreprise' })
        });
      }
      if (url.includes('/api/orders/pending-count')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ count: 0 }) });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
    }) as any;

    render(<ShopSettingsPanel />);

    await waitFor(() => {
      expect(screen.getByText('0 / 7 modules actifs')).toBeTruthy();
      expect(screen.getByText('Profil : Caisse seulement')).toBeTruthy();
      expect(screen.queryByText('Zones de Livraison')).toBeNull();
    });
  });

  it('renders the Sécurité section with unconfigured state and triggers modal on click', async () => {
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

    await waitFor(() => {
      expect(screen.getByText(/Configuration de Sécurité/i)).toBeTruthy();
    });
  });

  it('renders the Sécurité section with configured state when auth is configured', async () => {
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

  it('renders module presets and shows bookshop pricing only when bookshop is enabled', async () => {
    render(<ShopSettingsPanel />);

    await waitFor(() => {
      expect(screen.getByText('Boutique & Détail')).toBeTruthy();
      expect(screen.getByText('Fabrication & Chimie')).toBeTruthy();
      expect(screen.getByText('Librairie & Copie')).toBeTruthy();
      expect(screen.getByText('Grossiste & B2B')).toBeTruthy();
      expect(screen.getByText('Tous les Modules')).toBeTruthy();
    });
    expect(screen.queryByText('Restauration & Café')).toBeNull();

    fireEvent.click(screen.getByText('Librairie & Copie'));
    await waitFor(() => {
      expect(screen.getByText(/Photocopie N&B/i)).toBeTruthy();
      expect(screen.getByText('Profil : Librairie & Copie')).toBeTruthy();
    });

    const putBodies = (global.fetch as any).mock.calls
      .filter(([, opts]: any[]) => opts?.method === 'PUT')
      .map(([, opts]: any[]) => JSON.parse(opts.body));
    expect(putBodies).toContainEqual(expect.objectContaining({
      business_preset: 'BOOKSHOP',
      modules_configured: '1'
    }));

    fireEvent.click(screen.getByText('Boutique & Détail'));
    await waitFor(() => {
      expect(screen.queryByText(/Photocopie N&B/i)).toBeNull();
      expect(screen.getByText(/Activez le module Librairie/i)).toBeTruthy();
      expect(screen.getByText('Profil : Boutique & Détail')).toBeTruthy();
    });
  });

  it('warns before disabling online ordering when orders are pending', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<ShopSettingsPanel />);

    await waitFor(() => {
      expect(screen.getByText('Commandes en Ligne & Livraison')).toBeTruthy();
    });

    fireEvent.click(screen.getByText('Commandes en Ligne & Livraison'));

    await waitFor(() => expect(confirmSpy).toHaveBeenCalled());
    expect(String(confirmSpy.mock.calls[0][0])).toMatch(/2 commande/i);

    const putBodies = (global.fetch as any).mock.calls
      .filter(([, opts]: any[]) => opts?.method === 'PUT')
      .map(([, opts]: any[]) => JSON.parse(opts.body));
    const disabledOnlineOrdering = putBodies.some((body: any) => {
      if (!body.enabled_modules) return false;
      return !JSON.parse(body.enabled_modules).includes('online_ordering');
    });
    expect(disabledOnlineOrdering).toBe(false);
  });

  it('warns with the real count before hiding manufacturing history', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<ShopSettingsPanel />);

    await waitFor(() => {
      expect(screen.getByText('Fabrication & Matières Premières')).toBeTruthy();
    });

    fireEvent.click(screen.getByText('Fabrication & Matières Premières'));

    await waitFor(() => expect(confirmSpy).toHaveBeenCalled());
    expect(String(confirmSpy.mock.calls[0][0])).toMatch(/3 élément\(s\) de fabrication/);

    const putBodies = (global.fetch as any).mock.calls
      .filter(([, opts]: any[]) => opts?.method === 'PUT')
      .map(([, opts]: any[]) => JSON.parse(opts.body));
    expect(putBodies.some((body: any) => body.enabled_modules && !JSON.parse(body.enabled_modules).includes('manufacturing'))).toBe(false);
  });

  it('keeps cash forced on and saves disabled payment tenders', async () => {
    render(<ShopSettingsPanel />);

    await waitFor(() => expect(screen.getByText('Moyens de paiement')).toBeTruthy());
    const cashInput = screen.getByText('Espèces').closest('label')?.querySelector('input') as HTMLInputElement;
    expect(cashInput.checked).toBe(true);
    expect(cashInput.disabled).toBe(true);

    fireEvent.click(screen.getByText('Carte bancaire'));
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => {
      const putBodies = (global.fetch as any).mock.calls
        .filter(([url, opts]: any[]) => url.includes('/api/settings/shop') && opts?.method === 'PUT')
        .map(([, opts]: any[]) => JSON.parse(opts.body));
      const body = putBodies[putBodies.length - 1];
      const methods = JSON.parse(body.enabled_payment_methods);
      expect(methods).toContain('CASH');
      expect(methods).not.toContain('CARD');
    });
  });

  it('clears business_preset when a granular toggle makes the selection custom', async () => {
    render(<ShopSettingsPanel />);

    await waitFor(() => {
      expect(screen.getByText('Librairie & Services de Copie')).toBeTruthy();
    });

    fireEvent.click(screen.getByText('Librairie & Services de Copie'));

    await waitFor(() => {
      const putBodies = (global.fetch as any).mock.calls
        .filter(([url, opts]: any[]) => url.includes('/api/settings/shop') && opts?.method === 'PUT')
        .map(([, opts]: any[]) => JSON.parse(opts.body));
      const body = putBodies[putBodies.length - 1];
      expect(body.business_preset).toBe('');
      expect(body.modules_configured).toBe('1');
      expect(JSON.parse(body.enabled_modules)).toContain('bookshop');
    });
  });

  it('rolls the visible selection back when a granular save fails', async () => {
    global.fetch = vi.fn().mockImplementation((url: string, opts?: any) => {
      if (url.includes('/api/settings/shop') && opts?.method === 'PUT') {
        return Promise.resolve({ ok: false, json: () => Promise.resolve({ error: 'nope' }) });
      }
      if (url.includes('/api/settings/shop')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({
            shop_name: 'Mon Entreprise',
            shop_subtitle: '',
            shop_address: '',
            shop_phone: '',
            tax_id: '',
            withholding_agent: '0',
            modules_configured: '1',
            enabled_modules: JSON.stringify([
              'manufacturing',
              'management_reporting',
              'commercial_paper',
              'online_ordering',
              'tej_withholding'
            ])
          })
        });
      }
      if (url.includes('/api/settings')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
      }
      if (url.includes('/api/auth/status')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ configured: true, locked: false, shop_name: 'Mon Entreprise' })
        });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
    }) as any;

    render(<ShopSettingsPanel />);

    await waitFor(() => expect(screen.getByText('5 / 7 modules actifs')).toBeTruthy());
    fireEvent.click(screen.getByText('Librairie & Services de Copie'));

    await waitFor(() => {
      expect(screen.getByText('5 / 7 modules actifs')).toBeTruthy();
      expect(screen.getByText(/Impossible d’enregistrer les modules/i)).toBeTruthy();
    });
  });

  it('saves the withholding agent flag and forces TEJ into the modules payload', async () => {
    render(<ShopSettingsPanel />);

    await waitFor(() => {
      expect(screen.getByLabelText(/Agent de retenue à la source/i)).toBeTruthy();
    });

    fireEvent.click(screen.getByLabelText(/Agent de retenue à la source/i));
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => {
      const putBodies = (global.fetch as any).mock.calls
        .filter(([url, opts]: any[]) => url.includes('/api/settings/shop') && opts?.method === 'PUT')
        .map(([, opts]: any[]) => JSON.parse(opts.body));
      const body = putBodies[putBodies.length - 1];
      expect(body.withholding_agent).toBe('1');
      expect(JSON.parse(body.enabled_modules)).toContain('tej_withholding');
    });
  });
});

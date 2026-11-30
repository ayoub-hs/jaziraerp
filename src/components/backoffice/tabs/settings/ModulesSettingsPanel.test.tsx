// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ModulesSettingsPanel } from './ModulesSettingsPanel.js';

const baseShop = {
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
};

function installFetch(onPut?: (body: any) => Promise<any> | null) {
  global.fetch = vi.fn().mockImplementation(async (url: string, opts?: any) => {
    if (url.includes('/api/settings/shop') && opts?.method === 'PUT') {
      const body = JSON.parse(opts.body);
      const custom = onPut?.(body);
      if (custom) return custom;
      return {
        ok: true,
        json: async () => ({
          ...baseShop,
          ...body,
          withholding_agent: body.withholding_agent ?? baseShop.withholding_agent
        })
      };
    }
    if (url.includes('/api/settings/shop')) {
      return { ok: true, json: async () => baseShop };
    }
    if (url.includes('/api/orders/pending-count')) {
      return { ok: true, json: async () => ({ count: 2 }) };
    }
    if (url.includes('/api/catalog-v2/products')) {
      return {
        ok: true,
        json: async () => [
          { id: 'm1', stock_role: 'RAW_MATERIAL' },
          { id: 'm2', stock_role: 'RAW_MATERIAL' }
        ]
      };
    }
    if (url.includes('/api/production/batches')) {
      return { ok: true, json: async () => [{ id: 'b1' }] };
    }
    if (url.includes('/api/containers')) {
      return { ok: true, json: async () => [] };
    }
    return { ok: true, json: async () => [] };
  }) as any;
}

function putBodies(): any[] {
  return (global.fetch as any).mock.calls
    .filter(([url, opts]: any[]) => url.includes('/api/settings/shop') && opts?.method === 'PUT')
    .map(([, opts]: any[]) => JSON.parse(opts.body));
}

describe('ModulesSettingsPanel', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    installFetch();
  });

  it('loads the active modules and applies a preset', async () => {
    render(<ModulesSettingsPanel />);
    await waitFor(() => expect(screen.getByText('5 / 7 modules actifs')).toBeTruthy());

    expect(screen.getByText('Boutique & Détail')).toBeTruthy();
    expect(screen.getByText('Fabrication & Chimie')).toBeTruthy();
    expect(screen.getByText('Librairie & Copie')).toBeTruthy();
    expect(screen.getByText('Grossiste & B2B')).toBeTruthy();
    expect(screen.getByText('Tous les Modules')).toBeTruthy();

    fireEvent.click(screen.getByText('Librairie & Copie'));
    await waitFor(() => expect(screen.getByText('Profil : Librairie & Copie')).toBeTruthy());

    expect(putBodies()).toContainEqual(expect.objectContaining({
      business_preset: 'BOOKSHOP',
      modules_configured: '1'
    }));
  });

  it('treats an empty enabled_modules array as core-only', async () => {
    global.fetch = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('/api/settings/shop')) {
        return { ok: true, json: async () => ({ ...baseShop, enabled_modules: '[]' }) };
      }
      return { ok: true, json: async () => [] };
    }) as any;

    render(<ModulesSettingsPanel />);
    await waitFor(() => {
      expect(screen.getByText('0 / 7 modules actifs')).toBeTruthy();
      expect(screen.getByText('Profil : Caisse seulement')).toBeTruthy();
    });
  });

  it('warns before disabling online ordering when orders are pending', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<ModulesSettingsPanel />);
    await waitFor(() => expect(screen.getByText('Commandes en Ligne & Livraison')).toBeTruthy());

    fireEvent.click(screen.getByText('Commandes en Ligne & Livraison'));

    await waitFor(() => expect(confirmSpy).toHaveBeenCalled());
    expect(String(confirmSpy.mock.calls[0][0])).toMatch(/2 commande/i);
    expect(putBodies().some(body => {
      if (!body.enabled_modules) return false;
      return !JSON.parse(body.enabled_modules).includes('online_ordering');
    })).toBe(false);
  });

  it('warns with the real count before hiding manufacturing history', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<ModulesSettingsPanel />);
    await waitFor(() => expect(screen.getByText('Fabrication & Matières Premières')).toBeTruthy());

    fireEvent.click(screen.getByText('Fabrication & Matières Premières'));

    await waitFor(() => expect(confirmSpy).toHaveBeenCalled());
    expect(String(confirmSpy.mock.calls[0][0])).toMatch(/3 élément\(s\) de fabrication/);
    expect(putBodies().some(body => {
      return body.enabled_modules && !JSON.parse(body.enabled_modules).includes('manufacturing');
    })).toBe(false);
    expect(
      (global.fetch as any).mock.calls.some(([url]: any[]) => String(url).includes('/api/materials'))
    ).toBe(false);
  });

  it('marks bookshop as partial because the v2 POS has no service-sale surface', async () => {
    render(<ModulesSettingsPanel />);
    await waitFor(() => expect(screen.getByText('Librairie & Services de Copie')).toBeTruthy());

    expect(screen.getByText('Partiel')).toBeTruthy();
    expect(screen.getByText(/vente de services au comptoir n’est pas encore exposée/i)).toBeTruthy();
  });

  it('rolls the visible selection back when a granular save fails', async () => {
    installFetch(() => Promise.resolve({ ok: false, json: async () => ({ error: 'nope' }) }));
    render(<ModulesSettingsPanel />);
    await waitFor(() => expect(screen.getByText('5 / 7 modules actifs')).toBeTruthy());

    fireEvent.click(screen.getByText('Librairie & Services de Copie'));

    await waitFor(() => {
      expect(screen.getByText('5 / 7 modules actifs')).toBeTruthy();
      expect(screen.getByText(/Impossible d’enregistrer les modules/i)).toBeTruthy();
    });
  });

  it('clears business_preset when a granular toggle makes the selection custom', async () => {
    render(<ModulesSettingsPanel />);
    await waitFor(() => expect(screen.getByText('Librairie & Services de Copie')).toBeTruthy());

    fireEvent.click(screen.getByText('Librairie & Services de Copie'));

    await waitFor(() => {
      const body = putBodies()[putBodies().length - 1];
      expect(body.business_preset).toBe('');
      expect(body.modules_configured).toBe('1');
      expect(JSON.parse(body.enabled_modules)).toContain('bookshop');
    });
  });

  it('saves the withholding agent flag immediately and forces TEJ into the modules payload', async () => {
    render(<ModulesSettingsPanel />);
    await waitFor(() => expect(screen.getByLabelText(/Agent de retenue à la source/i)).toBeTruthy());

    fireEvent.click(screen.getByLabelText(/Agent de retenue à la source/i));

    await waitFor(() => expect(screen.getByText('Agent de retenue activé.')).toBeTruthy());
    const body = putBodies()[putBodies().length - 1];
    expect(body.withholding_agent).toBe('1');
    expect(JSON.parse(body.enabled_modules)).toContain('tej_withholding');
  });
});

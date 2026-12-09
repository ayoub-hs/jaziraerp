// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { SalesDefaultsPanel } from './SalesDefaultsPanel.js';

const baseShop = {
  shop_name: 'Mon Entreprise',
  default_retail_markup_percent: '30',
  default_wholesale_markup_percent: '20',
  enabled_modules: JSON.stringify(['bookshop'])
};

const generalSettings = {
  pos_delivery_enabled: '0',
  pos_price_approval_enabled: '0',
  cash_rounding_mode: 'NEAREST_50',
  default_delivery_fee: '7.000',
  service_price_copy_bw: '0.100',
  service_price_copy_color: '0.500',
  service_price_print_bw: '0.150',
  service_price_print_color: '0.600',
  service_price_plastif: '1.000',
  service_price_reliure: '2.500'
};

function installFetch(shop = baseShop) {
  global.fetch = vi.fn().mockImplementation(async (url: string, opts?: any) => {
    if (url === '/api/settings/shop' && opts?.method === 'PUT') {
      return { ok: true, json: async () => ({ ...shop, ...JSON.parse(opts.body) }) };
    }
    if (url === '/api/settings/shop') {
      return { ok: true, json: async () => shop };
    }
    if (url === '/api/settings' && opts?.method === 'PUT') {
      return { ok: true, json: async () => ({ ...generalSettings, ...JSON.parse(opts.body) }) };
    }
    if (url === '/api/settings') {
      return { ok: true, json: async () => generalSettings };
    }
    return { ok: true, json: async () => ({}) };
  }) as any;
}

describe('SalesDefaultsPanel', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    installFetch();
  });

  it('loads margins and service prices from both settings endpoints', async () => {
    render(<SalesDefaultsPanel />);

    await waitFor(() => {
      expect(screen.getByDisplayValue('30')).toBeTruthy();
      expect(screen.getByDisplayValue('20')).toBeTruthy();
      expect(screen.getByDisplayValue('7.000')).toBeTruthy();
      expect(screen.getByDisplayValue('0.100')).toBeTruthy();
    });
  });

  it('saves margins to the shop endpoint and prices to the general endpoint', async () => {
    render(<SalesDefaultsPanel />);
    await waitFor(() => expect(screen.getByDisplayValue('30')).toBeTruthy());

    fireEvent.change(screen.getByDisplayValue('30'), { target: { value: '35' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(screen.getByText('Tarifs et marges enregistrés.')).toBeTruthy());

    const shopPut = (global.fetch as any).mock.calls.find(([url, opts]: any[]) =>
      url === '/api/settings/shop' && opts?.method === 'PUT'
    );
    expect(JSON.parse(shopPut[1].body)).toEqual({
      default_retail_markup_percent: '35',
      default_wholesale_markup_percent: '20'
    });

    const generalPut = (global.fetch as any).mock.calls.find(([url, opts]: any[]) =>
      url === '/api/settings' && opts?.method === 'PUT'
    );
    expect(JSON.parse(generalPut[1].body)).toMatchObject({
      default_delivery_fee: '7.000',
      service_price_copy_bw: '0.100',
      service_price_reliure: '2.500'
    });
  });

  it('saves the cash rounding mode to the general settings endpoint', async () => {
    render(<SalesDefaultsPanel />);
    await waitFor(() => expect(screen.getByLabelText('Arrondi de la monnaie en espèces')).toBeTruthy());
    const select = screen.getByLabelText('Arrondi de la monnaie en espèces') as HTMLSelectElement;
    expect(select.value).toBe('NEAREST_50');

    fireEvent.change(select, { target: { value: 'NONE' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(screen.getByText('Tarifs et marges enregistrés.')).toBeTruthy());

    const generalPut = (global.fetch as any).mock.calls.find(([url, opts]: any[]) =>
      url === '/api/settings' && opts?.method === 'PUT'
    );
    expect(JSON.parse(generalPut[1].body)).toMatchObject({ cash_rounding_mode: 'NONE' });
  });

  it('saves the per-install counter delivery toggle', async () => {
    render(<SalesDefaultsPanel />);
    await waitFor(() => expect(screen.getByDisplayValue('7.000')).toBeTruthy());

    const deliveryToggle = screen.getByRole('checkbox', { name: /Activer la livraison au comptoir/i });
    expect((deliveryToggle as HTMLInputElement).checked).toBe(false);

    fireEvent.click(deliveryToggle);
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(screen.getByText('Tarifs et marges enregistrés.')).toBeTruthy());

    const generalPut = (global.fetch as any).mock.calls.find(([url, opts]: any[]) =>
      url === '/api/settings' && opts?.method === 'PUT'
    );
    expect(JSON.parse(generalPut[1].body)).toMatchObject({
      pos_delivery_enabled: '1',
      default_delivery_fee: '7.000'
    });
  });

  it('saves the price approval toggle', async () => {
    render(<SalesDefaultsPanel />);
    await waitFor(() => expect(screen.getByDisplayValue('7.000')).toBeTruthy());

    const approvalToggle = screen.getByRole('checkbox', { name: /Approbation des prix et remises/i });
    expect((approvalToggle as HTMLInputElement).checked).toBe(false);

    fireEvent.click(approvalToggle);
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(screen.getByText('Tarifs et marges enregistrés.')).toBeTruthy());

    const generalPut = (global.fetch as any).mock.calls.find(([url, opts]: any[]) =>
      url === '/api/settings' && opts?.method === 'PUT'
    );
    expect(JSON.parse(generalPut[1].body)).toMatchObject({
      pos_price_approval_enabled: '1'
    });
  });

  it('hides bookshop prices when the module is disabled', async () => {
    installFetch({ ...baseShop, enabled_modules: '[]' });
    render(<SalesDefaultsPanel />);

    await waitFor(() => {
      expect(screen.queryByText(/Photocopie N&B/i)).toBeNull();
      expect(screen.getByText(/Activez le module Librairie/i)).toBeTruthy();
      expect(screen.getByDisplayValue('7.000')).toBeTruthy();
    });
  });
});

// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Backoffice } from './Backoffice.js';

function setShopModules(modules: string[]) {
  localStorage.setItem('aljazira_shop_info', JSON.stringify({
    shop_name: 'Mon Entreprise',
    shop_subtitle: '',
    shop_address: '',
    shop_phone: '',
    tax_id: '',
    modules_configured: '1',
    enabled_modules: JSON.stringify(modules)
  }));
}

function setAdminSession() {
  localStorage.setItem('aljazira_admin_token', 'test-token');
  localStorage.setItem('aljazira_admin_session', JSON.stringify({
    role: 'ADMIN',
    cashier_id: null,
    name: 'Admin Test',
    expires_at: new Date(Date.now() + 60_000).toISOString()
  }));
}

function renderBackoffice() {
  return render(
    <Backoffice
      customers={[]}
      containerTypes={[]}
      onRefreshData={vi.fn()}
    />
  );
}

describe('Backoffice module gating', () => {
  beforeEach(() => {
    localStorage.clear();
    setAdminSession();
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => []
    }) as any;
    window.history.pushState({}, '', '/backoffice');
  });

  afterEach(() => {
    window.history.pushState({}, '', '/');
    vi.restoreAllMocks();
  });

  it('opens historical orders in read-only mode when online ordering is disabled', async () => {
    setShopModules([]);
    window.history.pushState({}, '', '/backoffice/orders');

    renderBackoffice();

    expect(await screen.findByText(/consultation seule/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Commandes$/ })).toBeTruthy();
  });

  it('shows the orders surface for an admin with online ordering enabled', async () => {
    setShopModules(['online_ordering']);
    window.history.pushState({}, '', '/backoffice/orders');

    renderBackoffice();

    expect(await screen.findByRole('button', { name: /^Commandes$/ })).toBeTruthy();
  });

  it('does not open the orders deep link for a non-admin', async () => {
    localStorage.removeItem('aljazira_admin_session');
    localStorage.removeItem('aljazira_admin_token');
    setShopModules(['online_ordering']);
    window.history.pushState({}, '', '/backoffice/orders');

    renderBackoffice();

    expect(await screen.findByText('Inventaire & Catalogue')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Commandes$/ })).toBeNull();
  });

  it('redirects a disabled manufacturing deep link to the catalogue', async () => {
    setShopModules([]);
    window.history.pushState({}, '', '/backoffice/production');

    renderBackoffice();

    expect(await screen.findByText('Inventaire & Catalogue')).toBeTruthy();
    expect(window.location.pathname).toBe('/backoffice/catalog');
  });

  it('redirects a disabled accounting deep link to the catalogue', async () => {
    setShopModules([]);
    window.history.pushState({}, '', '/backoffice/accounting');

    renderBackoffice();

    expect(await screen.findByText('Inventaire & Catalogue')).toBeTruthy();
    expect(window.location.pathname).toBe('/backoffice/catalog');
  });

  it('shows the archives tab only while a module with archives is disabled', async () => {
    setShopModules([]);
    window.history.pushState({}, '', '/backoffice/catalog');
    const first = renderBackoffice();
    expect(await screen.findByRole('button', { name: /Archives Modules/ })).toBeTruthy();
    first.unmount();

    setShopModules(['manufacturing', 'management_reporting']);
    window.history.pushState({}, '', '/backoffice/catalog');
    renderBackoffice();
    expect(await screen.findByText('Inventaire & Catalogue')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Archives Modules/ })).toBeNull();
  });
});

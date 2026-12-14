// @vitest-environment jsdom
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { BackofficeApp } from './BackofficeApp.js';
import { capabilitiesForAdmin } from '../../services/capabilities.js';

function response(body: any): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}

function setAdminSession() {
  localStorage.clear();
  localStorage.setItem('aljazira_admin_token', 'test-token');
  localStorage.setItem('aljazira_admin_session', JSON.stringify({
    role: 'ADMIN',
    cashier_id: null,
    name: 'Admin Test',
    expires_at: new Date(Date.now() + 60_000).toISOString()
  }));
}

function installFetch() {
  const calls: string[] = [];
  const spy = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (url.includes('/api/auth/me')) return response({ capabilities: capabilitiesForAdmin(true) });
    if (url.includes('/api/customers')) return response([]);
    if (url.includes('/api/containers')) return response([]);
    if (url.includes('/api/register/active')) return response({ active_session: null });
    if (url.includes('/api/settings/shop')) return response({ shop_name: 'Test Shop' });
    if (url.includes('/api/register/counters')) return response([]);
    if (url.includes('/api/sales')) return response([]);
    if (url.includes('/api/orders')) return response([]);
    if (url.includes('/api/suppliers')) return response([]);
    return response({});
  });
  vi.stubGlobal('fetch', spy);
  return calls;
}

describe('BackofficeApp lazy catalogue', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    setAdminSession();
  });

  it('mounts the sales tab without requesting the 10k catalogue', async () => {
    window.history.pushState({}, '', '/backoffice/sales');
    const calls = installFetch();
    render(<BackofficeApp />);
    await waitFor(() => expect(screen.queryByText('Chargement du back-office…')).toBeNull());
    expect(calls.some(url => url.includes('/api/catalog-v2/products'))).toBe(false);
    expect(calls.some(url => url.includes('limit=10000'))).toBe(false);
    expect(calls.some(url => url.includes('/api/customers'))).toBe(true);
  });

  it('mounts settings without requesting the 10k catalogue', async () => {
    window.history.pushState({}, '', '/backoffice/settings');
    const calls = installFetch();
    render(<BackofficeApp />);
    await waitFor(() => expect(screen.queryByText('Chargement du back-office…')).toBeNull());
    expect(calls.some(url => url.includes('/api/catalog-v2/products'))).toBe(false);
    expect(calls.some(url => url.includes('limit=10000'))).toBe(false);
  });
});

describe('BackofficeApp offline state (T21)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    setAdminSession();
    Object.defineProperty(window.navigator, 'onLine', { value: true, configurable: true });
  });

  it('shows the server-required message with a POS link when the initial load cannot reach the server', async () => {
    window.history.pushState({}, '', '/backoffice/sales');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }) as any);
    render(<BackofficeApp />);

    expect(await screen.findByText('Le back-office nécessite le serveur. La caisse continue hors-ligne.')).toBeTruthy();
    const posLink = screen.getByRole('link', { name: /caisse/i });
    expect(posLink.getAttribute('href')).toBe('/');
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeTruthy();
  });

  it('shows the offline banner after a successful load and hides it when back online', async () => {
    window.history.pushState({}, '', '/backoffice/sales');
    installFetch();
    render(<BackofficeApp />);
    // Wait for the sales tab itself (lazy chunk + data), not just the fallback.
    expect(await screen.findByText('Historique des Ventes', {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.queryByText('Le back-office nécessite le serveur. La caisse continue hors-ligne.')).toBeNull();

    Object.defineProperty(window.navigator, 'onLine', { value: false, configurable: true });
    fireEvent(window, new Event('offline'));
    expect(await screen.findByText('Le back-office nécessite le serveur. La caisse continue hors-ligne.', {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.getByRole('link', { name: /caisse/i }).getAttribute('href')).toBe('/');

    Object.defineProperty(window.navigator, 'onLine', { value: true, configurable: true });
    fireEvent(window, new Event('online'));
    await waitFor(() => expect(screen.queryByText('Le back-office nécessite le serveur. La caisse continue hors-ligne.')).toBeNull(), { timeout: 5000 });
  });
});

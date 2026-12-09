// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import { SecurityTab } from './SecurityTab.js';

function json(data: unknown) {
  return Promise.resolve({ ok: true, json: async () => data } as any);
}

describe('SecurityTab', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/security/device-tokens/dev-1/revoke')) {
        return json({ device: { id: 'dev-1', revoked_at: new Date().toISOString() } });
      }
      if (url.includes('/api/security/device-tokens')) {
        return json({
          rows: [{
            id: 'dev-1',
            cashier_id: 'cash-1',
            cashier_name: 'Amine',
            device_id: 'tablet-caisse-1',
            created_at: '2026-11-01T08:00:00.000Z',
            last_seen_at: '2026-11-27T08:00:00.000Z',
            expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
            revoked_at: null
          }],
          total: 1,
          limit: 20,
          offset: 0
        });
      }
      if (url.includes('/api/security/sessions')) {
        return json({
          rows: [{
            id: 'sess-1',
            cashier_name: 'Amine',
            role: 'CASHIER',
            created_at: '2026-11-27T07:00:00.000Z',
            last_seen_at: '2026-11-27T07:30:00.000Z',
            expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
            revoked_at: null,
            user_agent: null,
            ip: null
          }],
          total: 1,
          limit: 20,
          offset: 0
        });
      }
      if (url.includes('/api/security/audit')) {
        return json({
          rows: [{
            id: 'audit-1',
            at: '2026-11-27T09:00:00.000Z',
            actor_name: 'Administrateur',
            actor_role: 'ADMIN',
            action: 'PURCHASE_VOIDED',
            entity_type: 'PURCHASE',
            entity_id: 'pur-1',
            metadata_json: JSON.stringify({ reason: 'Erreur de saisie' })
          }],
          total: 1,
          limit: 20,
          offset: 0,
          actions: [{ action: 'PURCHASE_VOIDED', count: 1 }]
        });
      }
      return Promise.reject(new Error(`Unhandled URL: ${url} ${init?.method || 'GET'}`));
    }));
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('shows devices, login history and audit rows', async () => {
    render(<SecurityTab />);
    expect(screen.getByTestId('security-tab')).toBeTruthy();
    expect(screen.getByText('Sécurité & journal')).toBeTruthy();

    await waitFor(() => expect(screen.getByText('tablet-caisse-1')).toBeTruthy());
    expect(screen.getAllByText('Amine').length).toBe(2);
    expect(screen.getAllByText('Actif').length).toBe(2);
    await waitFor(() => expect(screen.getByText('PURCHASE_VOIDED')).toBeTruthy());
    expect(screen.getByText(/reason: Erreur de saisie/)).toBeTruthy();
  });

  it('revokes a device only after confirmation', async () => {
    render(<SecurityTab />);
    await waitFor(() => expect(screen.getByText('tablet-caisse-1')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Révoquer' }));
    const dialog = screen.getByRole('dialog', { name: 'Révoquer l’appareil' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Révoquer' }));

    await waitFor(() => {
      const call = (fetch as any).mock.calls.find(
        ([url, init]: [string, RequestInit]) =>
          String(url).includes('/api/security/device-tokens/dev-1/revoke') && init?.method === 'POST'
      );
      expect(call).toBeTruthy();
    });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Révoquer l’appareil' })).toBeNull());
  });
});

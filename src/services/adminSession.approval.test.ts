// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { requestApprovalGrant } from './adminSession.js';

const TOKEN_KEY = 'aljazira_admin_token';
const SESSION_KEY = 'aljazira_admin_session';

function response(body: any, ok = true, status = ok ? 200 : 403): Response {
  return { ok, status, json: async () => body } as Response;
}

describe('requestApprovalGrant', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(TOKEN_KEY, 'cashier-bearer');
    localStorage.setItem(SESSION_KEY, JSON.stringify({
      role: 'CASHIER',
      cashier_id: 'cashier-1',
      name: 'Caissier Principal',
      expires_at: new Date(Date.now() + 60_000).toISOString()
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('returns a scoped grant without replacing the cashier session', async () => {
    const fetchSpy = vi.fn(async () => response({
      approval_token: 'a'.repeat(64),
      approver_id: 'cashier-admin',
      approver_name: 'Administrateur',
      approver_role: 'ADMIN',
      expires_at: new Date(Date.now() + 120_000).toISOString()
    }));
    vi.stubGlobal('fetch', fetchSpy);

    const grant = await requestApprovalGrant('0000', 'PRICE_OVERRIDE', 'req-42');
    expect(grant).toMatchObject({
      approval_token: 'a'.repeat(64),
      approver_name: 'Administrateur',
      approver_role: 'ADMIN'
    });

    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/auth/approve');
    expect(JSON.parse(String(init.body))).toMatchObject({
      secret: '0000',
      scope: 'PRICE_OVERRIDE',
      entity_hash: 'req-42'
    });
    expect(JSON.parse(String(init.body)).device_id).toMatch(/^[A-Z0-9]{4,12}$/);

    expect(localStorage.getItem(TOKEN_KEY)).toBe('cashier-bearer');
    const stored = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
    expect(stored.role).toBe('CASHIER');
    expect(stored.cashier_id).toBe('cashier-1');
  });

  it('accepts a MANAGER approver without replacing the cashier session', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response({
      approval_token: 'b'.repeat(64),
      approver_id: 'manager-1',
      approver_name: 'Responsable',
      approver_role: 'MANAGER',
      expires_at: new Date(Date.now() + 120_000).toISOString()
    })));

    const grant = await requestApprovalGrant('2468', 'REFUND_OVER_CASH', 'req-44');
    expect(grant).toMatchObject({
      approval_token: 'b'.repeat(64),
      approver_name: 'Responsable',
      approver_role: 'MANAGER'
    });
    expect(JSON.parse(localStorage.getItem(SESSION_KEY) || 'null').role).toBe('CASHIER');
  });

  it('leaves the cashier session untouched when approval is refused', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response({
      error: 'Seul un administrateur peut approuver cette action.',
      code: 'NOT_AUTHORIZED'
    }, false)));

    await expect(requestApprovalGrant('1234', 'PRICE_OVERRIDE', 'req-43'))
      .rejects.toThrow('Seul un administrateur peut approuver cette action.');

    expect(localStorage.getItem(TOKEN_KEY)).toBe('cashier-bearer');
    expect(JSON.parse(localStorage.getItem(SESSION_KEY) || 'null').role).toBe('CASHIER');
  });
});

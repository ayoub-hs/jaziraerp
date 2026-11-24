// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { getAdminSession, getCashierSession, getDeviceToken } from './adminSession.js';

describe('cashier identity after bearer expiry', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('keeps the local cashier identity when only the device credential remains', () => {
    localStorage.setItem('aljazira_admin_session', JSON.stringify({
      role: 'CASHIER',
      cashier_id: 'cash-1',
      name: 'Caissier',
      expires_at: new Date(Date.now() - 1000).toISOString()
    }));
    localStorage.setItem('aljazira_device_session', JSON.stringify({
      role: 'CASHIER',
      cashier_id: 'cash-1',
      name: 'Caissier',
      expires_at: new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString()
    }));
    localStorage.setItem('aljazira_device_token', 'device-token');

    expect(getAdminSession()).toBeNull();
    expect(getCashierSession()?.cashier_id).toBe('cash-1');
    expect(getDeviceToken()).toBe('device-token');
  });

  it('does not invent a cashier identity without a device session', () => {
    expect(getCashierSession()).toBeNull();
  });
});

import { describe, it, expect, beforeEach } from 'vitest';
import { resetTestDb } from '../../tests/testApp.js';
import {
  CASHIER_SESSION_TTL_MS,
  SESSION_TTL_MS,
  createSession
} from './sessionService.js';

describe('session lifetimes', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('keeps ADMIN/master sessions short and cashier device sessions long enough for offline use', () => {
    const admin = createSession({
      cashier_id: null,
      cashier_name: 'Administrateur',
      role: 'ADMIN'
    });
    const cashier = createSession({
      cashier_id: 'cashier-1',
      cashier_name: 'Caissier',
      role: 'CASHIER'
    });

    const adminTtl = new Date(admin.session.expires_at).getTime() - new Date(admin.session.created_at).getTime();
    const cashierTtl = new Date(cashier.session.expires_at).getTime() - new Date(cashier.session.created_at).getTime();

    expect(adminTtl).toBe(SESSION_TTL_MS);
    expect(cashierTtl).toBe(CASHIER_SESSION_TTL_MS);
    expect(cashierTtl).toBeGreaterThan(6 * 24 * 60 * 60 * 1000);
  });
});

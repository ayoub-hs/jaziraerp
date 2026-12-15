import { beforeEach, describe, expect, it } from 'vitest';
import { app, request, resetTestDb, getDb, unauthenticatedRequest } from '../../tests/testApp.js';

/**
 * T8 (audit fix 2026-12): PIN failures are counted per device (5 strikes),
 * with a higher shop-wide backstop (20) so rotating device ids cannot walk
 * past it. Master-password failures keep their own separate limit.
 * /api-docs requires an ADMIN session.
 */

async function setupAuth() {
  const res = await request(app).post('/api/auth/setup')
    .send({ pin: '7788', password: 'secureMasterKey123' });
  expect(res.status).toBe(200);
  const cashier = await request(app).post('/api/cashiers')
    .send({ name: 'Caissier Verrou', pin: '4321', role: 'CASHIER' });
  expect(cashier.status).toBe(201);
  return cashier.body.id as string;
}

const unlock = (deviceId: string, pin: string) =>
  unauthenticatedRequest(app).post('/api/auth/unlock').send({ pin, device_id: deviceId });
const sessionPin = (deviceId: string, pin: string) =>
  unauthenticatedRequest(app).post('/api/auth/session').send({ pin, device_id: deviceId });
const sessionMaster = (password: string) =>
  unauthenticatedRequest(app).post('/api/auth/session').send({ master_password: password });

describe('per-device PIN lockout (T8)', () => {
  beforeEach(async () => {
    resetTestDb();
    await setupAuth();
  });

  it('locks device A after 5 failed unlock PINs while device B still signs in', async () => {
    for (let i = 1; i <= 4; i += 1) {
      const res = await unlock('DEV-A', '0000');
      expect(res.status).toBe(401);
      expect(res.body.attempts_left).toBe(5 - i);
    }
    const fifth = await unlock('DEV-A', '0000');
    expect(fifth.status).toBe(429);

    const correctLocked = await unlock('DEV-A', '7788');
    expect(correctLocked.status).toBe(429);

    const otherDevice = await unlock('DEV-B', '7788');
    expect(otherDevice.status).toBe(200);
  });

  it('locks a device after 5 failed cashier PIN sign-ins while another device succeeds', async () => {
    for (let i = 1; i <= 4; i += 1) {
      const res = await sessionPin('DEV-A', '0000');
      expect(res.status).toBe(401);
    }
    expect((await sessionPin('DEV-A', '0000')).status).toBe(429);
    expect((await sessionPin('DEV-A', '4321')).status).toBe(429);

    const otherDevice = await sessionPin('DEV-B', '4321');
    expect(otherDevice.status).toBe(200);
    expect(otherDevice.body.token).toBeTruthy();
  });

  it('still hits the shop-wide backstop when device ids rotate', async () => {
    let last: any = null;
    for (let i = 1; i <= 20; i += 1) {
      last = await unlock(`DEV-ROT-${i}`, '0000');
      if (i < 20) expect(last.status, `attempt ${i}`).toBe(401);
    }
    expect(last.status).toBe(429);

    // A brand-new device id does not escape the backstop lock.
    const fresh = await unlock('DEV-FRESH', '7788');
    expect(fresh.status).toBe(429);
  });

  it('keeps the master-password limit separate from PIN device buckets', async () => {
    for (let i = 0; i < 4; i += 1) {
      expect((await sessionMaster('wrong-master')).status).toBe(401);
    }
    // PIN sign-in from a device still works after 4 master failures.
    expect((await sessionPin('DEV-A', '4321')).status).toBe(200);

    // The 5th master failure locks master sign-in everywhere.
    expect((await sessionMaster('wrong-master')).status).toBe(429);
    expect((await sessionMaster('secureMasterKey123')).status).toBe(429);
  });

  it('counts supervisor approval PIN failures per device', async () => {
    const login = await sessionPin('DEV-B', '4321');
    expect(login.status).toBe(200);
    const approve = (secret: string, deviceId: string) =>
      unauthenticatedRequest(app).post('/api/auth/approve')
        .set('Authorization', `Bearer ${login.body.token}`)
        .send({ secret, scope: 'PRICE_OVERRIDE', entity_hash: 'entity-1', device_id: deviceId });

    for (let i = 1; i <= 4; i += 1) {
      expect((await approve('0000', 'DEV-A')).status).toBe(401);
    }
    expect((await approve('0000', 'DEV-A')).status).toBe(429);
    expect((await approve('7788', 'DEV-A')).status).toBe(429);

    const otherDevice = await approve('secureMasterKey123', 'DEV-B');
    expect(otherDevice.status).toBe(200);
    expect(otherDevice.body.approval_token).toBeTruthy();
  });
});

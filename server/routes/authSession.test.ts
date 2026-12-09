import { beforeEach, describe, expect, it } from 'vitest';
import {
  app,
  getDb,
  request,
  resetTestDb,
  TEST_ADMIN_TOKEN,
  unauthenticatedRequest
} from '../../tests/testApp.js';

async function setupCredentials() {
  const res = await request(app)
    .post('/api/auth/setup')
    .send({ pin: '1234', master_password: 'secret123' });
  expect(res.status).toBe(200);
}

async function adminSessionToken() {
  const res = await unauthenticatedRequest(app)
    .post('/api/auth/session')
    .send({ master_password: 'secret123' });
  expect(res.status).toBe(200);
  expect(res.body.session.role).toBe('ADMIN');
  return res.body.token as string;
}

async function cashierSessionToken() {
  const create = await request(app)
    .post('/api/cashiers')
    .send({ name: 'Caissier Test', pin: '4321', role: 'CASHIER' });
  expect(create.status).toBe(201);

  const login = await unauthenticatedRequest(app)
    .post('/api/auth/session')
    .send({ pin: '4321' });
  expect(login.status).toBe(200);
  expect(login.body.session.role).toBe('CASHIER');
  return login.body.token as string;
}

async function managerSessionToken() {
  const create = await request(app)
    .post('/api/cashiers')
    .send({ name: 'Responsable Test', pin: '2468', role: 'MANAGER' });
  expect(create.status).toBe(201);

  const login = await unauthenticatedRequest(app)
    .post('/api/auth/session')
    .send({ pin: '2468' });
  expect(login.status).toBe(200);
  expect(login.body.session.role).toBe('MANAGER');
  return { token: login.body.token as string, cashierId: create.body.id as string };
}

describe('bearer sessions, admin role and audit', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('creates an ADMIN session from the master password and returns its identity', async () => {
    await setupCredentials();
    const token = await adminSessionToken();

    const me = await unauthenticatedRequest(app)
      .get('/api/auth/session')
      .set('Authorization', `Bearer ${token}`);
    expect(me.status).toBe(200);
    expect(me.body.session.role).toBe('ADMIN');
    expect(me.body.session.name).toBe('Administrateur');
  });

  it('requires ADMIN for shop settings writes and lets the admin write', async () => {
    await setupCredentials();

    const anonymous = await unauthenticatedRequest(app)
      .put('/api/settings/shop')
      .send({ shop_name: 'Anonymous' });
    expect(anonymous.status).toBe(401);
    expect(anonymous.body.code).toBe('AUTH_REQUIRED');

    const cashierToken = await cashierSessionToken();
    const cashierWrite = await unauthenticatedRequest(app)
      .put('/api/settings/shop')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ shop_name: 'Cashier' });
    expect(cashierWrite.status).toBe(403);
    expect(cashierWrite.body.code).toBe('ADMIN_REQUIRED');

    const adminToken = await adminSessionToken();
    const adminWrite = await unauthenticatedRequest(app)
      .put('/api/settings/shop')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ shop_name: 'Admin Shop' });
    expect(adminWrite.status).toBe(200);
    expect(adminWrite.body.shop_name).toBe('Admin Shop');
  });

  it('writes an append-only audit entry with the session actor', async () => {
    await setupCredentials();
    const adminToken = await adminSessionToken();

    const write = await unauthenticatedRequest(app)
      .put('/api/settings/shop')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ shop_name: 'Audited Shop' });
    expect(write.status).toBe(200);

    const rows = getDb().prepare(
      "SELECT actor_name, actor_role, action, entity_type, entity_id, prev_hash, entry_hash FROM audit_log ORDER BY rowid DESC LIMIT 1"
    ).get() as any;

    expect(rows.actor_name).toBe('Administrateur');
    expect(rows.actor_role).toBe('ADMIN');
    expect(rows.action).toBe('SETTINGS_SHOP_UPDATED');
    expect(rows.entity_type).toBe('SETTINGS');
    expect(rows.entity_id).toBe('shop');
    expect(rows.prev_hash).toMatch(/^(GENESIS|[0-9a-f]{64})$/);
    expect(rows.entry_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('revokes a session and rejects expired tokens', async () => {
    await setupCredentials();
    const token = await adminSessionToken();

    const logout = await unauthenticatedRequest(app)
      .delete('/api/auth/session')
      .set('Authorization', `Bearer ${token}`);
    expect(logout.status).toBe(200);

    const after = await unauthenticatedRequest(app)
      .get('/api/auth/session')
      .set('Authorization', `Bearer ${token}`);
    expect(after.status).toBe(401);

    // Test harness session: force expiry and verify rejection.
    getDb().prepare("UPDATE auth_sessions SET expires_at = ? WHERE id = 'test-admin-session'")
      .run(new Date(Date.now() - 1000).toISOString());
    const expired = await unauthenticatedRequest(app)
      .get('/api/settings/shop')
      .set('Authorization', `Bearer ${TEST_ADMIN_TOKEN}`);
    expect(expired.status).toBe(200); // GET is public; use an admin write instead.
    const expiredWrite = await unauthenticatedRequest(app)
      .put('/api/settings/shop')
      .set('Authorization', `Bearer ${TEST_ADMIN_TOKEN}`)
      .send({ shop_name: 'Expired' });
    expect(expiredWrite.status).toBe(401);
  });

  it('idles out an ADMIN session but keeps a cashier offline session', async () => {
    await setupCredentials();
    const adminToken = await adminSessionToken();
    const cashierToken = await cashierSessionToken();
    const stale = new Date(Date.now() - 20 * 60 * 1000).toISOString();

    getDb().prepare("UPDATE auth_sessions SET last_seen_at = ? WHERE role = 'ADMIN'").run(stale);
    const adminAfterIdle = await unauthenticatedRequest(app)
      .put('/api/settings/shop')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ shop_name: 'Idle' });
    expect(adminAfterIdle.status).toBe(401);

    getDb().prepare("UPDATE auth_sessions SET last_seen_at = ? WHERE role = 'CASHIER'").run(stale);
    const cashierAfterIdle = await unauthenticatedRequest(app)
      .get('/api/catalog-v2/products')
      .set('Authorization', `Bearer ${cashierToken}`);
    expect(cashierAfterIdle.status).toBe(200);
  });

  it('issues a revocable device credential that is cashier-only', async () => {
    await setupCredentials();
    const create = await request(app)
      .post('/api/cashiers')
      .send({ name: 'Caissier Terrain', pin: '4321', role: 'CASHIER' });
    expect(create.status).toBe(201);

    const login = await unauthenticatedRequest(app)
      .post('/api/auth/session')
      .send({ pin: '4321', device_id: 'DEV01' });
    expect(login.status).toBe(200);
    expect(login.body.device_token).toBeTruthy();
    const device = login.body.device_token as string;

    const read = await unauthenticatedRequest(app)
      .get('/api/catalog-v2/products')
      .set('X-Device-Token', device);
    expect(read.status).toBe(200);

    const adminWrite = await unauthenticatedRequest(app)
      .put('/api/settings/shop')
      .set('X-Device-Token', device)
      .send({ shop_name: 'Device Admin Try' });
    expect(adminWrite.status).toBe(403);

    const logout = await unauthenticatedRequest(app)
      .delete('/api/auth/session')
      .set('X-Device-Token', device);
    expect(logout.status).toBe(200);

    const after = await unauthenticatedRequest(app)
      .get('/api/catalog-v2/products')
      .set('X-Device-Token', device);
    expect(after.status).toBe(401);
  });

  it('binds a PIN session to the selected cashier id', async () => {
    await setupCredentials();

    const first = await request(app)
      .post('/api/cashiers')
      .send({ name: 'Premier', pin: '1111', role: 'CASHIER' });
    expect(first.status).toBe(201);

    const second = await request(app)
      .post('/api/cashiers')
      .send({ name: 'Deuxième', pin: '2222', role: 'CASHIER' });
    expect(second.status).toBe(201);

    const wrong = await unauthenticatedRequest(app)
      .post('/api/auth/session')
      .send({ pin: '1111', cashier_id: second.body.id });
    expect(wrong.status).toBe(401);

    const right = await unauthenticatedRequest(app)
      .post('/api/auth/session')
      .send({ pin: '1111', cashier_id: first.body.id });
    expect(right.status).toBe(200);
    expect(right.body.session.cashier_id).toBe(first.body.id);
    expect(right.body.session.name).toBe('Premier');
  });

  it('exposes role capabilities for UI gating without widening the API', async () => {
    await setupCredentials();
    const cashierToken = await cashierSessionToken();

    const cashierMe = await unauthenticatedRequest(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${cashierToken}`);
    expect(cashierMe.status).toBe(200);
    expect(cashierMe.body.session.role).toBe('CASHIER');
    expect(cashierMe.body.capabilities).toMatchObject({
      pos_sell: true,
      manage_catalog: false,
      manage_purchases: false,
      view_reports: false,
      manage_settings: false,
      manage_cashiers: false,
      restore_backup: false
    });

    const adminToken = await adminSessionToken();
    const adminMe = await unauthenticatedRequest(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminMe.status).toBe(200);
    expect(adminMe.body.session.role).toBe('ADMIN');
    expect(adminMe.body.capabilities).toMatchObject({
      pos_sell: true,
      manage_catalog: true,
      manage_purchases: true,
      view_reports: true,
      manage_settings: true,
      manage_cashiers: true,
      restore_backup: true
    });

    const anonymous = await unauthenticatedRequest(app).get('/api/auth/me');
    expect(anonymous.status).toBe(401);
  });

  it('keeps a cashier PIN session read-only for admin areas', async () => {
    await setupCredentials();
    const token = await cashierSessionToken();

    const me = await unauthenticatedRequest(app)
      .get('/api/auth/session')
      .set('Authorization', `Bearer ${token}`);
    expect(me.status).toBe(200);
    expect(me.body.session.role).toBe('CASHIER');

    const settings = await unauthenticatedRequest(app)
      .put('/api/settings/shop')
      .set('Authorization', `Bearer ${token}`)
      .send({ shop_name: 'Nope' });
    expect(settings.status).toBe(403);
  });

  it('creates a MANAGER session with operational capabilities but no admin settings', async () => {
    await setupCredentials();
    const { token, cashierId } = await managerSessionToken();

    const me = await unauthenticatedRequest(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`);
    expect(me.status).toBe(200);
    expect(me.body.session.role).toBe('MANAGER');
    expect(me.body.session.cashier_id).toBe(cashierId);
    expect(me.body.capabilities).toMatchObject({
      pos_sell: true,
      price_override: true,
      refund_over_cash: true,
      view_reports: true,
      approve_operations: true,
      manage_catalog: false,
      manage_settings: false,
      manage_cashiers: false,
      restore_backup: false
    });

    const settings = await unauthenticatedRequest(app)
      .put('/api/settings/shop')
      .set('Authorization', `Bearer ${token}`)
      .send({ shop_name: 'Manager Shop' });
    expect(settings.status).toBe(403);
    expect(settings.body.code).toBe('ADMIN_REQUIRED');
  });

  it('idles out a MANAGER session after the manager timeout', async () => {
    await setupCredentials();
    const { token } = await managerSessionToken();
    const stale = new Date(Date.now() - 40 * 60 * 1000).toISOString();

    getDb().prepare("UPDATE auth_sessions SET last_seen_at = ? WHERE role = 'MANAGER'").run(stale);
    const after = await unauthenticatedRequest(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`);
    expect(after.status).toBe(401);
  });

  it('never upgrades a device token for a MANAGER profile to manager rights', async () => {
    await setupCredentials();
    const create = await request(app)
      .post('/api/cashiers')
      .send({ name: 'Manager Terrain', pin: '1357', role: 'MANAGER' });
    expect(create.status).toBe(201);

    const login = await unauthenticatedRequest(app)
      .post('/api/auth/session')
      .send({ pin: '1357', device_id: 'DEV-MGR' });
    expect(login.status).toBe(200);
    expect(login.body.session.role).toBe('MANAGER');
    const device = login.body.device_token as string;

    const me = await unauthenticatedRequest(app)
      .get('/api/auth/me')
      .set('X-Device-Token', device);
    expect(me.status).toBe(200);
    expect(me.body.session.role).toBe('CASHIER');

    const settings = await unauthenticatedRequest(app)
      .put('/api/settings/shop')
      .set('X-Device-Token', device)
      .send({ shop_name: 'Device Manager Try' });
    expect(settings.status).toBe(403);
  });
});

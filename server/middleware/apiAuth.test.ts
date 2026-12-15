import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { app, request, resetTestDb, unauthenticatedRequest } from '../../tests/testApp.js';

const WRITE_PROBES: Array<{ method: 'post' | 'put' | 'delete'; path: string }> = [
  { method: 'post', path: '/api/catalog-v2/products' },
  { method: 'put', path: '/api/catalog-v2/skus/unknown' },
  { method: 'delete', path: '/api/catalog-v2/skus/unknown' },
  { method: 'post', path: '/api/inventory/adjust' },
  { method: 'post', path: '/api/customers' },
  { method: 'put', path: '/api/customers/unknown' },
  { method: 'post', path: '/api/suppliers' },
  { method: 'post', path: '/api/purchases' },
  { method: 'post', path: '/api/accounting/expenses' },
  { method: 'post', path: '/api/register/open' },
  { method: 'post', path: '/api/register/close' },
  { method: 'post', path: '/api/sales' },
  { method: 'post', path: '/api/sales/unknown/refund' },
  { method: 'post', path: '/api/sync/flush' },
  { method: 'post', path: '/api/commercial-paper' },
  { method: 'post', path: '/api/bundles' },
  { method: 'post', path: '/api/catalog-v2/stock/move' },
  { method: 'post', path: '/api/hardware/drawer/kick' },
  { method: 'post', path: '/api/hardware/printer/print' },
  { method: 'post', path: '/api/auth/lock' }
];

describe('API write session gate', () => {
  beforeEach(() => {
    resetTestDb();
  });

  afterEach(() => {
    delete process.env.REQUIRE_AUTH;
  });

  it('rejects every unauthenticated business write before route validation', async () => {
    for (const probe of WRITE_PROBES) {
      const res = await (unauthenticatedRequest(app) as any)[probe.method](probe.path).send({});
      expect(res.status, `${probe.method.toUpperCase()} ${probe.path}`).toBe(401);
      expect(res.body.code, `${probe.method.toUpperCase()} ${probe.path}`).toBe('AUTH_REQUIRED');
    }
  });

  it('keeps self-authenticated writes reachable without a bearer session', async () => {
    const setup = await unauthenticatedRequest(app).post('/api/auth/setup').send({});
    expect(setup.status).toBe(400);
    expect(setup.body.code).not.toBe('AUTH_REQUIRED');

    const unlock = await unauthenticatedRequest(app).post('/api/auth/unlock').send({});
    expect(unlock.status).toBe(400);
    expect(unlock.body.code).not.toBe('AUTH_REQUIRED');

    const session = await unauthenticatedRequest(app).post('/api/auth/session').send({});
    expect(session.status).toBe(400);
    expect(session.body.code).not.toBe('AUTH_REQUIRED');

    const portal = await unauthenticatedRequest(app).post('/api/portal/orders').send({});
    expect(portal.status).toBe(401);
    expect(portal.body.code).toBe('PORTAL_UNAUTHORIZED');

    const restore = await unauthenticatedRequest(app).post('/api/backups/restore').send({});
    expect(restore.status).toBe(400);
    expect(restore.body.code).not.toBe('AUTH_REQUIRED');
  });

  it('lets an authenticated session reach the route validation', async () => {
    const res = await request(app).post('/api/catalog-v2/products').send({});
    expect(res.status).toBe(400);
    expect(res.body.code).not.toBe('AUTH_REQUIRED');
  });

  it('rejects a cashier token on admin-only catalog and purchasing writes', async () => {
    await request(app)
      .post('/api/auth/setup')
      .send({ pin: '9999', password: 'masterPass123' });

    const created = await request(app)
      .post('/api/cashiers')
      .send({ name: 'Caisse', pin: '4321', role: 'CASHIER' });
    expect(created.status).toBe(201);

    const login = await unauthenticatedRequest(app)
      .post('/api/auth/session')
      .send({ pin: '4321', cashier_id: created.body.id });
    expect(login.status).toBe(200);
    const token = login.body.token as string;

    for (const [method, path] of [
      ['post', '/api/catalog-v2/products'],
      ['post', '/api/inventory/adjust'],
      ['post', '/api/suppliers'],
      ['post', '/api/purchases'],
      ['post', '/api/accounting/expenses']
    ] as const) {
      const res = await (unauthenticatedRequest(app) as any)[method](path)
        .set('Authorization', `Bearer ${token}`)
        .send({});
      expect(res.status, `${method.toUpperCase()} ${path}`).toBe(403);
      expect(res.body.code, `${method.toUpperCase()} ${path}`).toBe('ADMIN_REQUIRED');
    }
  });

  it('protects management reads from anonymous and cashier callers', async () => {
    const paths = [
      '/api/suppliers',
      '/api/purchases',
      '/api/accounting/cash-flow',
      '/api/settings/storage',
      '/api/cashiers/audit-sales'
    ];

    for (const path of paths) {
      const anon = await unauthenticatedRequest(app).get(path);
      expect(anon.status, path).toBe(401);
    }

    await request(app)
      .post('/api/auth/setup')
      .send({ pin: '9999', password: 'masterPass123' });
    const created = await request(app)
      .post('/api/cashiers')
      .send({ name: 'Caisse', pin: '4321', role: 'CASHIER' });
    const login = await unauthenticatedRequest(app)
      .post('/api/auth/session')
      .send({ pin: '4321', cashier_id: created.body.id });
    const cashierToken = login.body.token as string;

    for (const path of paths) {
      const cashier = await unauthenticatedRequest(app)
        .get(path)
        .set('Authorization', `Bearer ${cashierToken}`);
      expect(cashier.status, path).toBe(403);
      expect(cashier.body.code, path).toBe('ADMIN_REQUIRED');

      const admin = await request(app).get(path);
      expect(admin.status, path).toBe(200);
    }
  });

  it('keeps the anonymous catalogue pull product-only', async () => {
    const anon = await unauthenticatedRequest(app).get('/api/sync/pull');
    expect(anon.status).toBe(200);
    expect(Array.isArray(anon.body.products)).toBe(true);
    expect(anon.body.customers).toBeUndefined();
    expect(anon.body.open_sessions).toBeUndefined();
    expect(anon.body.container_types).toBeUndefined();

    const authed = await request(app).get('/api/sync/pull');
    expect(authed.status).toBe(200);
    expect(Array.isArray(authed.body.customers)).toBe(true);
    expect(Array.isArray(authed.body.open_sessions)).toBe(true);
  });

  it('T33: ignores REQUIRE_AUTH=0 — anonymous writes still require a session', async () => {
    process.env.REQUIRE_AUTH = '0';
    const res = await unauthenticatedRequest(app).post('/api/sales').send({});
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('AUTH_REQUIRED');
  });
});

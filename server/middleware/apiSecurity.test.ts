import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, resetTestDb, getDb } from '../../tests/testApp.js';

/** Phase 0 guards: settings lock enforcement, CSRF origin check, no-store. */

function configureAuthAndLock(locked: boolean) {
  const db = getDb();
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('pin_hash', ?)").run('a'.repeat(128));
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('master_password_hash', ?)").run('b'.repeat(128));
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('is_auth_configured', 'true')").run();
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('is_locked', ?)").run(locked ? 'true' : 'false');
}

const newCustomer = { name: 'Client Test', type: 'RETAIL' };

describe('API security guards (Phase 0)', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('allows writes while auth has never been configured', async () => {
    const res = await request(app).post('/api/customers').send(newCustomer);
    expect(res.status).toBe(201);
  });

  it('rejects writes with 423 while the register is locked', async () => {
    configureAuthAndLock(true);

    const write = await request(app).post('/api/customers').send(newCustomer);
    expect(write.status).toBe(423);
    expect(write.body.locked).toBe(true);
    expect(write.body.error).toContain('verrouillée');

    const read = await request(app).get('/api/catalog-v2/products');
    expect(read.status).toBe(200);
  });

  it('never allows a locked register to mutate through PUT or DELETE', async () => {
    configureAuthAndLock(true);
    expect((await request(app).put('/api/settings').send({ default_delivery_fee: '1.000' })).status).toBe(423);
    expect((await request(app).delete('/api/products/prod-x')).status).toBe(423);
  });

  it('keeps unlock reachable while locked so the register can be opened', async () => {
    configureAuthAndLock(true);
    const res = await request(app).post('/api/auth/unlock').send({ pin: '0000' });
    expect(res.status).not.toBe(423);
    expect(res.status).toBe(401);
  });

  it('allows writes again once unlocked', async () => {
    configureAuthAndLock(false);
    const res = await request(app).post('/api/customers').send(newCustomer);
    expect(res.status).toBe(201);
  });

  it('rejects a cross-site write that carries an Origin header', async () => {
    const res = await request(app)
      .post('/api/customers')
      .set('Origin', 'https://evil.example')
      .send(newCustomer);
    expect(res.status).toBe(403);
    expect(res.body.error).toContain('Origine');
  });

  it('rejects a cross-site write flagged by Sec-Fetch-Site even without Origin', async () => {
    const res = await request(app)
      .post('/api/auth/lock')
      .set('Sec-Fetch-Site', 'cross-site');
    expect(res.status).toBe(403);
  });

  it('accepts a same-origin write behind the tailscale proxy', async () => {
    configureAuthAndLock(false);
    const res = await request(app)
      .post('/api/customers')
      .set('Host', 'shop.example.ts.net')
      .set('Origin', 'https://shop.example.ts.net')
      .send(newCustomer);
    expect(res.status).toBe(201);
  });

  it('accepts the allowlisted Capacitor app origin', async () => {
    configureAuthAndLock(false);
    const res = await request(app)
      .post('/api/customers')
      .set('Origin', 'https://localhost')
      .send(newCustomer);
    expect(res.status).toBe(201);
  });

  it('accepts the Vite dev-server loopback origin through the proxy', async () => {
    configureAuthAndLock(false);
    const res = await request(app)
      .post('/api/customers')
      .set('Host', '127.0.0.1:3000')
      .set('Origin', 'http://localhost:5174')
      .send(newCustomer);
    expect(res.status).toBe(201);
  });

  it('marks every API response as no-store', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('keeps the restore endpoint reachable while locked (own credential check)', async () => {
    configureAuthAndLock(true);
    const res = await request(app).post('/api/backups/restore').send({});
    expect(res.status).not.toBe(423);
    expect(res.status).toBe(400);
  });
});

import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import { getDb } from '../db/index.js';
import { cashiersRouter } from './cashiers.js';
import { hashSecret } from './auth.js';
import { hashPin } from '../services/cashierPin.js';
import { resetTestDb } from '../../tests/testApp.js';

describe('Cashiers & Shift Auditing API', () => {
  let app: express.Express;

  beforeEach(() => {
    const db = resetTestDb();
    const now = new Date().toISOString();
    const insertCashier = db.prepare(`
      INSERT INTO cashiers (id, name, pin, role, active, created_at)
      VALUES (?, ?, ?, ?, 1, ?)
    `);
    // Explicit test fixtures. Production never seeds cashiers.
    insertCashier.run('cashier-admin', 'Administrateur', hashPin('0000'), 'ADMIN', now);
    insertCashier.run('cashier-1', 'Caissier Principal', hashPin('1234'), 'CASHIER', now);

    app = express();
    app.use(express.json());
    // This suite exercises the cashier router itself; admin authorization is
    // covered by authSession.test.ts.
    app.use((req, _res, next) => {
      (req as any).auth = {
        session_id: 'test-session',
        cashier_id: null,
        cashier_name: 'Test Admin',
        role: 'ADMIN'
      };
      next();
    });
    app.use('/api/cashiers', cashiersRouter);
  });

  it('lists configured cashiers without exposing PIN', async () => {
    const res = await request(app).get('/api/cashiers');
    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThanOrEqual(2);
    expect(res.body[0].pin).toBeUndefined();
    expect(res.body.some((c: any) => c.name === 'Caissier Principal')).toBe(true);
  });

  it('verifies 4-digit PIN correctly for fast cashier switching', async () => {
    const res = await request(app)
      .post('/api/cashiers/verify-pin')
      .send({ pin: '1234' });

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.cashier.name).toBe('Caissier Principal');
  });

  it('rejects incorrect PIN with 401', async () => {
    const res = await request(app)
      .post('/api/cashiers/verify-pin')
      .send({ pin: '9999' });

    expect(res.status).toBe(401);
    expect(res.body.error).toBe('Code PIN incorrect.');
  });

  it('creates a new cashier with 4-digit PIN', async () => {
    const res = await request(app)
      .post('/api/cashiers')
      .send({
        name: 'Fatma Ben Ali',
        pin: '5678',
        role: 'CASHIER'
      });

    expect(res.status).toBe(201);
    expect(res.body.name).toBe('Fatma Ben Ali');

    // Verify new PIN works
    const authRes = await request(app)
      .post('/api/cashiers/verify-pin')
      .send({ pin: '5678' });
    expect(authRes.status).toBe(200);
    expect(authRes.body.cashier.name).toBe('Fatma Ben Ali');
  });

  it('rejects PIN with non-4 digits', async () => {
    const res = await request(app)
      .post('/api/cashiers')
      .send({
        name: 'Invalid Cashier',
        pin: '123',
        role: 'CASHIER'
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('exactement 4 chiffres');
  });

  it('allows setting a new PIN for a cashier via /api/cashiers/set-pin and verifies switching', async () => {
    const db = getDb();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('master_password_hash', ?)")
      .run(hashSecret('master-pass'));
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('is_auth_configured', 'true')").run();

    // 1. Create a cashier with a temporary PIN
    const createRes = await request(app)
      .post('/api/cashiers')
      .send({
        name: 'Nouveau Caissier',
        pin: '1111',
        role: 'CASHIER'
      });
    expect(createRes.status).toBe(201);
    const cashierId = createRes.body.id;

    // 2. Replacing an existing PIN requires authority
    const denied = await request(app)
      .post('/api/cashiers/set-pin')
      .send({ cashier_id: cashierId, pin: '4321' });
    expect(denied.status).toBe(401);
    expect(denied.body.error).toContain('Mot de passe maître');

    // 3. Set/update PIN via /set-pin with the master password
    const setPinRes = await request(app)
      .post('/api/cashiers/set-pin')
      .send({
        cashier_id: cashierId,
        pin: '4321',
        master_password: 'master-pass'
      });
    expect(setPinRes.status).toBe(200);
    expect(setPinRes.body.ok).toBe(true);

    // 4. Verify PIN authentication with both id and cashier_id payloads
    const authRes = await request(app)
      .post('/api/cashiers/verify-pin')
      .send({
        id: cashierId,
        pin: '4321'
      });
    expect(authRes.status).toBe(200);
    expect(authRes.body.cashier.name).toBe('Nouveau Caissier');
  });

  it('stores PINs hashed and upgrades a legacy plaintext PIN on first use', async () => {
    const db = getDb();
    db.prepare(
      "INSERT OR REPLACE INTO cashiers (id, name, pin, role, active, created_at) VALUES ('cashier-legacy', 'Legacy', '2468', 'CASHIER', 1, ?)"
    ).run(new Date().toISOString());

    const res = await request(app).post('/api/cashiers/verify-pin').send({ cashier_id: 'cashier-legacy', pin: '2468' });
    expect(res.status).toBe(200);

    const after: any = db.prepare("SELECT pin FROM cashiers WHERE id = 'cashier-legacy'").get();
    expect(after.pin).toMatch(/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
    expect(after.pin).not.toContain('2468');

    const again = await request(app).post('/api/cashiers/verify-pin').send({ cashier_id: 'cashier-legacy', pin: '2468' });
    expect(again.status).toBe(200);
  });

  it('locks out repeated wrong PINs instead of allowing unlimited guesses', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) {
      const res = await request(app).post('/api/cashiers/verify-pin').send({ cashier_id: 'cashier-admin', pin: '9999' });
      statuses.push(res.status);
    }
    expect(statuses.filter(s => s === 401).length).toBe(4);
    expect(statuses[statuses.length - 1]).toBe(429);
  });

  it('counts failures without a cashier id against a shared bucket', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) {
      const res = await request(app).post('/api/cashiers/verify-pin').send({ pin: '9998' });
      statuses.push(res.status);
    }
    expect(statuses[statuses.length - 1]).toBe(429);
  });

  it('provides sales audit breakdown via /api/cashiers/audit/sales-breakdown alias', async () => {
    const res = await request(app).get('/api/cashiers/audit/sales-breakdown?start_date=01/01/2026&end_date=31/12/2026');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
  });
});


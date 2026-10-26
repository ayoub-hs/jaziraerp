import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import { getDb } from '../db/index.js';
import { cashiersRouter } from './cashiers.js';

describe('Cashiers & Shift Auditing API', () => {
  let app: express.Express;

  beforeEach(() => {
    process.env.DATABASE_PATH = ':memory:';
    const db = getDb(':memory:');
    app = express();
    app.use(express.json());
    app.use('/api/cashiers', cashiersRouter);
  });

  it('lists default seeded cashiers without exposing PIN', async () => {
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
});

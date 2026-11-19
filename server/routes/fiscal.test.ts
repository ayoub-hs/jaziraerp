import { beforeEach, describe, expect, it } from 'vitest';
import {
  app,
  getDb,
  request,
  resetTestDb,
  unauthenticatedRequest
} from '../../tests/testApp.js';
import { businessDateISO } from '../utils/businessDate.js';

function seedSaleFixture() {
  const db = resetTestDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO products (id, name, stock_quantity, low_stock_threshold, cost_reference, retail_price, wholesale_price, active, created_at, updated_at)
    VALUES ('prod-fiscal', 'Produit Fiscal', 100, 1, 5, 10, 8, 1, ?, ?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
    VALUES ('ses-fiscal', 'SES-FISCAL', 'Countertop', ?, 0, 0, 'OPEN')
  `).run(now);
  return { db, now };
}

describe('Fiscal periods and locks', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('locks a month, rejects new sales and expenses, and reopens with a reason', async () => {
    const { db, now } = seedSaleFixture();
    const periodKey = businessDateISO(new Date(now)).slice(0, 7);

    const lock = await request(app)
      .post(`/api/fiscal/periods/${periodKey}/lock`)
      .send({ notes: 'Clôture test' });
    expect(lock.status).toBe(200);
    expect(lock.body.status).toBe('LOCKED');

    const sale = await request(app).post('/api/sales').send({
      session_id: 'ses-fiscal',
      items: [{ product_id: 'prod-fiscal', quantity: 1, unit_price: 10 }],
      cash_paid: 10,
      cash_tendered: 10
    });
    expect(sale.status).toBe(409);
    expect(sale.body.code).toBe('PERIOD_LOCKED');

    const expense = await request(app).post('/api/accounting/expenses').send({
      category: 'Test',
      amount: 5,
      payment_source: 'BANK_OTHER',
      date: now
    });
    expect(expense.status).toBe(409);
    expect(expense.body.code).toBe('PERIOD_LOCKED');

    const unlock = await request(app)
      .post(`/api/fiscal/periods/${periodKey}/unlock`)
      .send({ reason: 'Correction test' });
    expect(unlock.status).toBe(200);
    expect(unlock.body.status).toBe('OPEN');

    const saleAfter = await request(app).post('/api/sales').send({
      session_id: 'ses-fiscal',
      items: [{ product_id: 'prod-fiscal', quantity: 1, unit_price: 10 }],
      cash_paid: 10,
      cash_tendered: 10
    });
    expect(saleAfter.status).toBe(201);
    expect(saleAfter.body.total_ttc).toBe(10);
  });

  it('requires a reason to reopen a period', async () => {
    const periodKey = businessDateISO().slice(0, 7);
    await request(app).post(`/api/fiscal/periods/${periodKey}/lock`).send({});
    const res = await request(app)
      .post(`/api/fiscal/periods/${periodKey}/unlock`)
      .send({});
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/motif/i);
  });

  it('closes a full fiscal year and keeps admin-only access', async () => {
    const res = await request(app).post('/api/fiscal/close-year').send({ year: 2025 });
    expect(res.status).toBe(200);
    expect(res.body.periods).toHaveLength(12);
    expect(res.body.periods.every((period: any) => period.status === 'LOCKED')).toBe(true);

    const list = await request(app).get('/api/fiscal/periods?year=2025');
    expect(list.status).toBe(200);
    expect(list.body.periods.filter((period: any) => period.status === 'LOCKED')).toHaveLength(12);

    const anonymous = await unauthenticatedRequest(app).get('/api/fiscal/periods?year=2025');
    expect(anonymous.status).toBe(401);
  });
});

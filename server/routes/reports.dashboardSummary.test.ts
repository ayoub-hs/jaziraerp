import { beforeEach, describe, expect, it } from 'vitest';
import { app, request, resetTestDb, getDb, unauthenticatedRequest } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { businessDateISO } from '../utils/businessDate.js';

/**
 * T9 (audit fix 2026-12): the dashboard reads one server summary endpoint —
 * totals net of refunds with the same query logic as Reports, and no
 * client-side row cap.
 */

async function setupUsers() {
  await unauthenticatedRequest(app).post('/api/auth/setup')
    .send({ pin: '9999', password: 'masterPass123' });
  const cashier = await request(app).post('/api/cashiers')
    .send({ name: 'Caissier Dash', pin: '4321', role: 'CASHIER' });
  const manager = await request(app).post('/api/cashiers')
    .send({ name: 'Manager Dash', pin: '7777', role: 'MANAGER' });
  const cashierLogin = await unauthenticatedRequest(app).post('/api/auth/session')
    .send({ pin: '4321', cashier_id: cashier.body.id });
  const managerLogin = await unauthenticatedRequest(app).post('/api/auth/session')
    .send({ pin: '7777', cashier_id: manager.body.id });
  return { cashierToken: cashierLogin.body.token as string, managerToken: managerLogin.body.token as string };
}

const summary = () => request(app).get(`/api/reports/dashboard-summary?date=${businessDateISO()}`);

describe('dashboard summary endpoint (T9)', () => {
  let sessionId = '';

  beforeEach(async () => {
    resetTestDb();
    seedSku(getDb(), {
      skuId: 'sku-dash', productName: 'Dash', retailPrice: 10, wholesalePrice: 8,
      stockQty: 5000, stockCost: 4
    });
    const t = new Date().toISOString();
    getDb().prepare(`INSERT INTO customers (id, name, type, wallet_balance, created_at, updated_at)
      VALUES ('cust-dash', 'Client Dash', 'RETAIL', 0, ?, ?)`).run(t, t);
    const opened = await request(app).post('/api/register/open')
      .send({ counter_name: 'Countertop', opening_cash: 0 });
    sessionId = opened.body.id;
  });

  it('nets refunds exactly like the sales-by-customer report', async () => {
    const sale1 = await request(app).post('/api/sales').send({
      session_id: sessionId, customer_id: 'cust-dash',
      items: [{ sku_id: 'sku-dash', quantity: 2, unit_price: 10 }], cash_paid: 20
    });
    expect(sale1.status).toBe(201);
    const sale2 = await request(app).post('/api/sales').send({
      session_id: sessionId, customer_id: 'cust-dash',
      items: [{ sku_id: 'sku-dash', quantity: 1, unit_price: 20 }], card_paid: 20
    });
    expect(sale2.status).toBe(201);
    const sale3 = await request(app).post('/api/sales').send({
      session_id: sessionId, customer_id: 'cust-dash',
      items: [{ sku_id: 'sku-dash', quantity: 1, unit_price: 10 }], credit_amount: 10
    });
    expect(sale3.status).toBe(201);

    const item1 = sale1.body.items[0];
    const refund1 = await request(app).post(`/api/sales/${sale1.body.sale_id}/refund`).send({
      session_id: sessionId,
      items: [{ sale_item_id: item1.id, quantity: 1 }],
      cash_refunded: 10, reason: 'Partiel'
    });
    expect(refund1.status).toBe(201);

    const item2 = sale2.body.items[0];
    const refund2 = await request(app).post(`/api/sales/${sale2.body.sale_id}/refund`).send({
      session_id: sessionId,
      items: [{ sale_item_id: item2.id, quantity: 1 }],
      cash_refunded: 20, reason: 'Total carte'
    });
    expect(refund2.status).toBe(201);

    const day = businessDateISO();
    const dash = await summary();
    expect(dash.status).toBe(200);
    const report = await request(app).get(`/api/reports/sales-by-customer?start_date=${day}&end_date=${day}`);
    expect(report.status).toBe(200);

    expect(dash.body.date).toBe(day);
    expect(dash.body.sales_count).toBe(report.body.summary.total_sales_count);
    expect(dash.body.total_ttc).toBe(report.body.summary.total_net_ttc);
    expect(dash.body.cash_paid).toBe(report.body.summary.total_cash);
    expect(dash.body.wallet_paid).toBe(report.body.summary.total_wallet);
    expect(dash.body.credit_amount).toBe(report.body.summary.total_credit);
    // Concrete expectations: gross 50, refunds 30 → net 20.
    expect(dash.body.total_ttc).toBe(20);
  });

  it('has no 500-row cap: aggregates 600 same-day sales', async () => {
    const db = getDb();
    const now = new Date().toISOString();
    const insert = db.prepare(`
      INSERT INTO sales (id, receipt_number, session_id, date, customer_id, subtotal_ht, tva_rate, tva_amount,
        total_ttc, cash_paid, status, created_at)
      VALUES (?, ?, ?, ?, NULL, 0.840, 0.19, 0.160, 1.000, 1.000, 'COMPLETED', ?)
    `);
    const tx = db.transaction(() => {
      for (let i = 0; i < 600; i += 1) {
        insert.run(`sale-bulk-${i}`, `REC-BULK-${String(i).padStart(4, '0')}`, sessionId, now, now);
      }
    });
    tx();

    const dash = await summary();
    expect(dash.status).toBe(200);
    expect(dash.body.sales_count).toBe(600);
    expect(dash.body.total_ttc).toBe(600);
    expect(dash.body.cash_paid).toBe(600);
  });

  it('requires a manager or admin session and validates the date', async () => {
    const { cashierToken, managerToken } = await setupUsers();
    const day = businessDateISO();

    const anon = await unauthenticatedRequest(app).get(`/api/reports/dashboard-summary?date=${day}`);
    expect(anon.status).toBe(401);

    const cashier = await unauthenticatedRequest(app)
      .get(`/api/reports/dashboard-summary?date=${day}`)
      .set('Authorization', `Bearer ${cashierToken}`);
    expect(cashier.status).toBe(403);

    const manager = await unauthenticatedRequest(app)
      .get(`/api/reports/dashboard-summary?date=${day}`)
      .set('Authorization', `Bearer ${managerToken}`);
    expect(manager.status).toBe(200);

    const badDate = await request(app).get('/api/reports/dashboard-summary?date=not-a-date');
    expect(badDate.status).toBe(400);
  });
});

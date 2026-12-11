import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb, unauthenticatedRequest } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { businessDateISO } from '../utils/businessDate.js';

function seed(): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO suppliers (id, name, phone, address, matricule_fiscal, active, created_at, updated_at)
    VALUES ('sup-repl', 'Fournisseur Réappro', '+216 71 000 777', 'Sfax', '1234567E', 1, ?, ?)
  `).run(now, now);
  seedSku(db, {
    skuId: 'sku-low',
    productName: 'Article bas',
    retailPrice: 10,
    costReference: 3,
    stockQty: 0
  });
  db.prepare("UPDATE skus SET min_stock = 5 WHERE id = 'sku-low'").run();
  seedSku(db, {
    skuId: 'sku-ok',
    productName: 'Article OK',
    retailPrice: 5,
    costReference: 2,
    stockQty: 20
  });
  db.prepare("UPDATE skus SET min_stock = 2 WHERE id = 'sku-ok'").run();
  seedSku(db, {
    skuId: 'sku-zero',
    productName: 'Article rupture',
    retailPrice: 4,
    costReference: 1
  });
}

async function receive(quantity: number): Promise<void> {
  const res = await request(app).post('/api/purchases').send({
    supplier_id: 'sup-repl',
    date: businessDateISO(),
    has_invoice: 0,
    payment_status: 'CREDIT',
    payment_method: 'CASH',
    items: [{ sku_id: 'sku-low', quantity, unit_cost: 3 }]
  });
  expect(res.status).toBe(201);
}

async function sell(quantity: number): Promise<void> {
  const opened = await request(app).post('/api/register/open').send({
    counter_name: 'Comptoir réappro',
    opening_cash: 0
  });
  expect(opened.status).toBe(201);
  const sale = await request(app).post('/api/sales').send({
    items: [{ sku_id: 'sku-low', quantity, unit_price: 10 }],
    cash_paid: quantity * 10,
    cash_tendered: quantity * 10
  });
  expect(sale.status).toBe(201);
}

describe('replenishment report', () => {
  beforeEach(() => {
    resetTestDb();
    seed();
  });

  it('suggests quantities from velocity for low-stock and stockout SKUs', async () => {
    await receive(32);
    await sell(30);

    const res = await request(app).get('/api/reports/replenishment?days=30&coverage_days=15');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ days: 30, coverage_days: 15 });
    expect(res.body.summary).toMatchObject({
      count: 2,
      stockouts: 1,
      suggested_qty: 13,
      suggested_value: 39
    });
    expect(res.body.rows.map((row: any) => row.sku_id)).toEqual(['sku-low', 'sku-zero']);

    const low = res.body.rows[0];
    expect(low).toMatchObject({
      sku_id: 'sku-low',
      stock_qty: 2,
      min_stock: 5,
      sold_qty: 30,
      daily_velocity: 1,
      days_of_cover: 2,
      suggested_qty: 13,
      suggested_value: 39,
      supplier_name: 'Fournisseur Réappro'
    });
    expect(low.last_purchase_date).toContain(businessDateISO());
    const zero = res.body.rows[1];
    expect(zero).toMatchObject({ sku_id: 'sku-zero', stock_qty: 0, min_stock: 0, suggested_qty: 0 });
    expect(res.body.rows.some((row: any) => row.sku_id === 'sku-ok')).toBe(false);

    expect(res.body.suppliers).toHaveLength(2);
    expect(res.body.suppliers[0]).toMatchObject({
      supplier_name: 'Fournisseur Réappro',
      sku_count: 1,
      suggested_qty: 13,
      suggested_value: 39
    });
    expect(res.body.suppliers[0].skus[0]).toMatchObject({ sku_id: 'sku-low', suggested_qty: 13 });
    expect(res.body.suppliers[1]).toMatchObject({
      supplier_name: 'Sans fournisseur',
      sku_count: 1,
      suggested_qty: 0
    });
  });

  it('clamps the lookback and coverage windows and requires an admin session', async () => {
    const clamped = await request(app).get('/api/reports/replenishment?days=0&coverage_days=1000');
    expect(clamped.status).toBe(200);
    expect(clamped.body.days).toBe(1);
    expect(clamped.body.coverage_days).toBe(90);

    const anonymous = await unauthenticatedRequest(app).get('/api/reports/replenishment');
    expect(anonymous.status).toBe(401);
  });
});

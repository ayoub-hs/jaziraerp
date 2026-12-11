import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';

function seed(): void {
  seedSku(getDb(), {
    skuId: 'sku-atp',
    productName: 'Article ATP',
    retailPrice: 10,
    costReference: 4,
    stockQty: 5
  });
  seedSku(getDb(), {
    skuId: 'sku-atp-block',
    productName: 'Article ATP bloqué',
    retailPrice: 10,
    costReference: 4,
    stockQty: 2,
    stockPolicy: 'BLOCK'
  });
}

function setPolicy(value: 'BLOCK_ONLY' | 'ALL'): void {
  getDb().prepare(`
    INSERT INTO settings (key, value) VALUES ('stock_reservation_policy', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(value);
}

async function openRegister(): Promise<string> {
  const res = await request(app).post('/api/register/open').send({
    counter_name: 'Comptoir ATP',
    opening_cash: 0
  });
  expect(res.status).toBe(201);
  return res.body.id as string;
}

async function reserve(skuId: string, qty: number) {
  return request(app).post('/api/inventory/reservations').send({
    sku_id: skuId,
    location_id: 'loc-main',
    qty_base: qty
  });
}

async function sell(sessionId: string, skuId: string, quantity: number) {
  return request(app).post('/api/sales').send({
    session_id: sessionId,
    location_id: 'loc-main',
    items: [{ sku_id: skuId, quantity, unit_price: 10 }],
    cash_paid: 10 * quantity,
    cash_tendered: 10 * quantity
  });
}

describe('stock reservation policy', () => {
  beforeEach(() => {
    resetTestDb();
    seed();
  });

  it('keeps ALLOW_NEGATIVE unrestricted by reservations by default', async () => {
    const sessionId = await openRegister();
    expect((await reserve('sku-atp', 4)).status).toBe(201);
    const sale = await sell(sessionId, 'sku-atp', 3);
    expect(sale.status).toBe(201);
  });

  it('respects reservations for every article when the policy is ALL', async () => {
    setPolicy('ALL');
    const sessionId = await openRegister();
    expect((await reserve('sku-atp', 4)).status).toBe(201);

    const refused = await sell(sessionId, 'sku-atp', 2);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('STOCK_RESERVED');
    expect(refused.body).toMatchObject({ available: 1, reserved: 4, requested: 2 });

    const allowed = await sell(sessionId, 'sku-atp', 1);
    expect(allowed.status).toBe(201);
  });

  it('still allows negative stock when nothing is reserved under ALL', async () => {
    setPolicy('ALL');
    const sessionId = await openRegister();
    const sale = await sell(sessionId, 'sku-atp', 10);
    expect(sale.status).toBe(201);
    expect(sale.body.negative_stock_items?.[0]?.sku_id).toBe('sku-atp');
  });

  it('keeps the BLOCK policy stronger than reservations', async () => {
    setPolicy('ALL');
    const sessionId = await openRegister();
    expect((await reserve('sku-atp-block', 1)).status).toBe(201);
    const refused = await sell(sessionId, 'sku-atp-block', 2);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('STOCK_BLOCKED');
  });
});

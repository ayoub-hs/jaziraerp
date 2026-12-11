import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { recordStockMove } from '../services/stockLedgerService.js';

function seed(): void {
  const db = getDb();
  const now = new Date().toISOString();
  seedSku(db, {
    skuId: 'sku-block-res',
    productName: 'Article bloqué',
    retailPrice: 10,
    costReference: 5,
    stockQty: 10,
    stockPolicy: 'BLOCK'
  });
  seedSku(db, {
    skuId: 'sku-block-lot',
    productName: 'Article bloqué lot',
    trackLots: true,
    retailPrice: 8,
    costReference: 4,
    stockPolicy: 'BLOCK'
  });
  db.prepare(`
    INSERT INTO lots (id, sku_id, lot_code, is_default_lot, expiry_date, status, created_at, updated_at)
    VALUES ('lot-block', 'sku-block-lot', 'LOT-BLOCK', 0, '2027-06-30', 'AVAILABLE', ?, ?)
  `).run(now, now);
  recordStockMove(db, {
    skuId: 'sku-block-lot',
    qtyBase: 5,
    unitCost: 4,
    moveType: 'OPENING',
    stockOrigin: 'INVOICE',
    lotId: 'lot-block',
    idempotencyKey: 'test:block-lot'
  });
}

async function openRegister(): Promise<void> {
  const res = await request(app).post('/api/register/open').send({
    counter_name: 'Comptoir ATP',
    opening_cash: 0
  });
  expect(res.status).toBe(201);
}

async function sell(skuId: string, quantity: number, lotId?: string) {
  return request(app).post('/api/sales').send({
    items: [{ sku_id: skuId, quantity, unit_price: 10, lot_id: lotId }],
    cash_paid: quantity * 10,
    cash_tendered: quantity * 10
  });
}

describe('sale-time ATP for BLOCK SKUs', () => {
  beforeEach(() => {
    resetTestDb();
    seed();
  });

  it('subtracts active reservations from the BLOCK availability', async () => {
    await openRegister();
    const reserved = await request(app).post('/api/inventory/reservations').send({
      sku_id: 'sku-block-res',
      location_id: 'loc-main',
      qty_base: 4
    });
    expect(reserved.status).toBe(201);

    const blocked = await sell('sku-block-res', 7);
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('STOCK_BLOCKED');
    expect(blocked.body.available).toBe(6);
    expect(blocked.body.reserved).toBe(4);
    expect(blocked.body.error).toContain('4.000 réservé');

    const allowed = await sell('sku-block-res', 6);
    expect(allowed.status).toBe(201);

    const cancelled = await request(app)
      .post(`/api/inventory/reservations/${reserved.body.id}/cancel`)
      .send({});
    expect(cancelled.status).toBe(200);
    const remaining = await sell('sku-block-res', 4);
    expect(remaining.status).toBe(201);
  });

  it('scopes BLOCK availability to the reserved lot', async () => {
    await openRegister();
    const reserved = await request(app).post('/api/inventory/reservations').send({
      sku_id: 'sku-block-lot',
      location_id: 'loc-main',
      lot_id: 'lot-block',
      qty_base: 2
    });
    expect(reserved.status).toBe(201);

    const blocked = await sell('sku-block-lot', 4, 'lot-block');
    expect(blocked.status).toBe(409);
    expect(blocked.body).toMatchObject({ available: 3, reserved: 2 });

    const allowed = await sell('sku-block-lot', 3, 'lot-block');
    expect(allowed.status).toBe(201);
  });
});

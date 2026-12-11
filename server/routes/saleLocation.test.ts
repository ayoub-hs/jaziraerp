import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { getSkuStock, recordStockMove } from '../services/stockLedgerService.js';

const VAN = 'loc-van-test';

function seed(): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO stock_locations (id, name, type, active, created_at)
    VALUES (?, 'Camion test', 'VAN', 1, ?)
  `).run(VAN, now);
  seedSku(db, {
    skuId: 'sku-loc',
    productName: 'Article emplacement',
    retailPrice: 10,
    costReference: 4,
    stockQty: 0
  });
  seedSku(db, {
    skuId: 'sku-loc-block',
    productName: 'Article bloqué',
    retailPrice: 10,
    costReference: 4,
    stockQty: 0,
    stockPolicy: 'BLOCK'
  });
  recordStockMove(db, {
    skuId: 'sku-loc', qtyBase: 5, unitCost: 4, moveType: 'OPENING', locationId: VAN
  });
  recordStockMove(db, {
    skuId: 'sku-loc', qtyBase: 3, unitCost: 4, moveType: 'OPENING', locationId: 'loc-main'
  });
  recordStockMove(db, {
    skuId: 'sku-loc-block', qtyBase: 1, unitCost: 4, moveType: 'OPENING', locationId: VAN
  });
  recordStockMove(db, {
    skuId: 'sku-loc-block', qtyBase: 1, unitCost: 4, moveType: 'OPENING', locationId: 'loc-main'
  });
}

async function openRegister(): Promise<string> {
  const res = await request(app).post('/api/register/open').send({
    counter_name: 'Comptoir emplacement',
    opening_cash: 0
  });
  expect(res.status).toBe(201);
  return res.body.id as string;
}

describe('sale location', () => {
  beforeEach(() => {
    resetTestDb();
    seed();
  });

  it('sells and refunds from the selected location only', async () => {
    const sessionId = await openRegister();
    const sale = await request(app).post('/api/sales').send({
      session_id: sessionId,
      location_id: VAN,
      items: [{ sku_id: 'sku-loc', quantity: 2, unit_price: 10 }],
      cash_paid: 20,
      cash_tendered: 20
    });
    expect(sale.status).toBe(201);
    expect(sale.body.location_id).toBe(VAN);
    const stored: any = getDb().prepare('SELECT location_id FROM sales WHERE id = ?').get(sale.body.id);
    expect(stored.location_id).toBe(VAN);
    expect(getSkuStock(getDb(), 'sku-loc', VAN)).toBe(3);
    expect(getSkuStock(getDb(), 'sku-loc', 'loc-main')).toBe(3);

    const refund = await request(app)
      .post(`/api/sales/${sale.body.id}/refund`)
      .send({ items: [{ sale_item_id: sale.body.items[0].id, quantity: 1 }], cash_refunded: 10 });
    expect(refund.status).toBe(201);
    expect(getSkuStock(getDb(), 'sku-loc', VAN)).toBe(4);
    expect(getSkuStock(getDb(), 'sku-loc', 'loc-main')).toBe(3);
  });

  it('rejects an unknown location and projects stock per location in the bootstrap', async () => {
    await openRegister();
    const missing = await request(app).post('/api/sales').send({
      location_id: 'loc-ghost',
      items: [{ sku_id: 'sku-loc', quantity: 1, unit_price: 10 }],
      cash_paid: 10,
      cash_tendered: 10
    });
    expect(missing.status).toBe(400);
    expect(missing.body.code).toBe('SALE_LOCATION_NOT_FOUND');

    const vanBootstrap = await request(app).get(`/api/pos/bootstrap?location_id=${VAN}`);
    expect(vanBootstrap.status).toBe(200);
    expect(vanBootstrap.body.location_id).toBe(VAN);
    const vanSku = vanBootstrap.body.products
      .flatMap((product: any) => product.skus)
      .find((sku: any) => sku.id === 'sku-loc');
    expect(vanSku.stock_quantity).toBe(5);

    const mainBootstrap = await request(app).get('/api/pos/bootstrap?location_id=loc-main');
    const mainSku = mainBootstrap.body.products
      .flatMap((product: any) => product.skus)
      .find((sku: any) => sku.id === 'sku-loc');
    expect(mainSku.stock_quantity).toBe(3);
  });

  it('applies reservations at the sale location, not across locations', async () => {
    const sessionId = await openRegister();
    const reservation = await request(app).post('/api/inventory/reservations').send({
      sku_id: 'sku-loc-block',
      location_id: VAN,
      qty_base: 1
    });
    expect(reservation.status).toBe(201);

    const blocked = await request(app).post('/api/sales').send({
      session_id: sessionId,
      location_id: VAN,
      items: [{ sku_id: 'sku-loc-block', quantity: 1, unit_price: 10 }],
      cash_paid: 10,
      cash_tendered: 10
    });
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('STOCK_BLOCKED');

    const mainSale = await request(app).post('/api/sales').send({
      session_id: sessionId,
      location_id: 'loc-main',
      items: [{ sku_id: 'sku-loc-block', quantity: 1, unit_price: 10 }],
      cash_paid: 10,
      cash_tendered: 10
    });
    expect(mainSale.status).toBe(201);
    expect(getSkuStock(getDb(), 'sku-loc-block', 'loc-main')).toBe(0);
    expect(getSkuStock(getDb(), 'sku-loc-block', VAN)).toBe(1);
  });
});

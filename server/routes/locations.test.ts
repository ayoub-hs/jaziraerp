import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb, unauthenticatedRequest } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { recordStockMove } from '../services/stockLedgerService.js';

async function cashierToken(): Promise<string> {
  const setup = await unauthenticatedRequest(app)
    .post('/api/auth/setup')
    .send({ pin: '9999', password: 'masterPass123' });
  expect(setup.status).toBe(200);
  const created = await request(app)
    .post('/api/cashiers')
    .send({ name: 'Caissier Location', pin: '4321', role: 'CASHIER' });
  expect(created.status).toBe(201);
  const login = await unauthenticatedRequest(app)
    .post('/api/auth/session')
    .send({ pin: '4321', cashier_id: created.body.id });
  expect(login.status).toBe(200);
  return login.body.token as string;
}

describe('stock locations API', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('creates VAN, POP_UP and MARKET locations with an ADMIN session', async () => {
    for (const type of ['VAN', 'POP_UP', 'MARKET']) {
      const res = await request(app)
        .post('/api/inventory/locations')
        .send({ name: `Emplacement ${type}`, type });
      expect(res.status, type).toBe(201);
      expect(res.body).toMatchObject({ name: `Emplacement ${type}`, type, active: 1 });
    }

    const list = await request(app).get('/api/inventory/locations?active=all');
    expect(list.status).toBe(200);
    expect(list.body.filter((row: any) => row.type === 'VAN')).toHaveLength(1);
  });

  it('rejects an invalid type, a missing name and a parent cycle', async () => {
    const invalid = await request(app)
      .post('/api/inventory/locations')
      .send({ name: 'Inconnu', type: 'MOON' });
    expect(invalid.status).toBe(400);
    expect(invalid.body.code).toBe('INVALID_LOCATION_TYPE');

    const missing = await request(app)
      .post('/api/inventory/locations')
      .send({ name: ' ', type: 'STORE' });
    expect(missing.status).toBe(400);

    const parent = await request(app)
      .post('/api/inventory/locations')
      .send({ name: 'Parent', type: 'WAREHOUSE' });
    expect(parent.status).toBe(201);
    const child = await request(app)
      .post('/api/inventory/locations')
      .send({ name: 'Enfant', type: 'SHELF', parent_id: parent.body.id });
    expect(child.status).toBe(201);

    const cycle = await request(app)
      .put(`/api/inventory/locations/${parent.body.id}`)
      .send({ parent_id: child.body.id });
    expect(cycle.status).toBe(409);
    expect(cycle.body.code).toBe('LOCATION_CYCLE');
  });

  it('soft-deactivates a referenced location and deletes an unused one', async () => {
    seedSku(getDb(), {
      skuId: 'sku-location',
      productName: 'Article emplacement',
      retailPrice: 2,
      stockQty: 1,
      stockCost: 1
    });
    const created = await request(app)
      .post('/api/inventory/locations')
      .send({ name: 'Camion', type: 'VAN' });
    expect(created.status).toBe(201);
    recordStockMove(getDb(), {
      skuId: 'sku-location',
      locationId: created.body.id,
      qtyBase: 2,
      unitCost: 1,
      moveType: 'OPENING'
    });

    const removed = await request(app).delete(`/api/inventory/locations/${created.body.id}`);
    expect(removed.status).toBe(200);
    expect(removed.body.deactivated).toBe(true);
    expect(removed.body.location.active).toBe(0);

    const unused = await request(app)
      .post('/api/inventory/locations')
      .send({ name: 'Bureau', type: 'STORE' });
    const deleted = await request(app).delete(`/api/inventory/locations/${unused.body.id}`);
    expect(deleted.status).toBe(200);
    expect(deleted.body.deleted).toBe(true);
  });

  it('transfers stock atomically while preserving the origin pool and value', async () => {
    seedSku(getDb(), {
      skuId: 'sku-transfer',
      productName: 'Article transfert',
      retailPrice: 5,
      stockQty: 10,
      stockCost: 2
    });
    const van = await request(app)
      .post('/api/inventory/locations')
      .send({ name: 'Camion transfert', type: 'VAN' });
    expect(van.status).toBe(201);

    const transferred = await request(app)
      .post('/api/inventory/transfers')
      .send({
        sku_id: 'sku-transfer',
        from_location_id: 'loc-main',
        to_location_id: van.body.id,
        qty_base: 4,
        stock_origin: 'INVOICE',
        idempotency_key: 'transfer-1'
      });
    expect(transferred.status).toBe(201);
    expect(transferred.body.out.qty_base).toBe(-4);
    expect(transferred.body.inbound.qty_base).toBe(4);

    const levels = getDb().prepare(`
      SELECT location_id, origin, qty
      FROM stock_origin_levels
      WHERE sku_id = 'sku-transfer'
      ORDER BY location_id ASC
    `).all() as any[];
    expect(Object.fromEntries(levels.map(row => [row.location_id, row.qty]))).toEqual({
      'loc-main': 6,
      [van.body.id]: 4
    });
    const total: any = getDb().prepare(
      "SELECT SUM(qty) AS qty, SUM(value) AS value FROM stock_levels WHERE sku_id = 'sku-transfer'"
    ).get();
    expect(total.qty).toBe(10);
    expect(total.value).toBe(20);

    const again = await request(app)
      .post('/api/inventory/transfers')
      .send({
        sku_id: 'sku-transfer',
        from_location_id: 'loc-main',
        to_location_id: van.body.id,
        qty_base: 4,
        stock_origin: 'INVOICE',
        idempotency_key: 'transfer-1'
      });
    expect(again.status).toBe(200);
    expect(again.body.duplicate).toBe(true);
    expect((getDb().prepare("SELECT SUM(qty) AS qty FROM stock_levels WHERE sku_id = 'sku-transfer'").get() as any).qty)
      .toBe(10);

    const tooMuch = await request(app)
      .post('/api/inventory/transfers')
      .send({
        sku_id: 'sku-transfer',
        from_location_id: 'loc-main',
        to_location_id: van.body.id,
        qty_base: 100
      });
    expect(tooMuch.status).toBe(409);
    expect(tooMuch.body.code).toBe('INSUFFICIENT_STOCK');

    const same = await request(app)
      .post('/api/inventory/transfers')
      .send({
        sku_id: 'sku-transfer',
        from_location_id: 'loc-main',
        to_location_id: 'loc-main',
        qty_base: 1
      });
    expect(same.status).toBe(400);
    expect(same.body.code).toBe('SAME_LOCATION');
  });

  it('reports stock per location and origin for the transfer picker', async () => {
    seedSku(getDb(), {
      skuId: 'sku-by-loc',
      productName: 'Article par emplacement',
      retailPrice: 3,
      stockQty: 10,
      stockCost: 2
    });
    recordStockMove(getDb(), {
      skuId: 'sku-by-loc',
      qtyBase: 3,
      unitCost: 1,
      moveType: 'OPENING',
      stockOrigin: 'NO_INVOICE',
      idempotencyKey: 'by-loc:libre'
    });
    const van = await request(app)
      .post('/api/inventory/locations')
      .send({ name: 'Camion stock', type: 'VAN' });
    expect(van.status).toBe(201);
    const moved = await request(app)
      .post('/api/inventory/transfers')
      .send({
        sku_id: 'sku-by-loc',
        from_location_id: 'loc-main',
        to_location_id: van.body.id,
        qty_base: 4,
        stock_origin: 'INVOICE'
      });
    expect(moved.status).toBe(201);

    const res = await request(app).get('/api/inventory/stock-by-location?sku_id=sku-by-loc');
    expect(res.status).toBe(200);
    const main = res.body.find((row: any) => row.location_id === 'loc-main');
    expect(main).toMatchObject({
      location_name: 'Magasin',
      invoice_qty: 6,
      libre_qty: 3,
      qty: 9
    });
    const truck = res.body.find((row: any) => row.location_id === van.body.id);
    expect(truck).toMatchObject({ location_type: 'VAN', invoice_qty: 4, libre_qty: 0, qty: 4 });

    const missing = await request(app).get('/api/inventory/stock-by-location');
    expect(missing.status).toBe(400);
    const unknown = await request(app).get('/api/inventory/stock-by-location?sku_id=nope');
    expect(unknown.status).toBe(404);
  });

  it('keeps loc-main and admin writes protected', async () => {    const protectedRes = await request(app).delete('/api/inventory/locations/loc-main');
    expect(protectedRes.status).toBe(409);
    expect(protectedRes.body.code).toBe('LOCATION_DEFAULT');

    const token = await cashierToken();
    const cashierWrite = await unauthenticatedRequest(app)
      .post('/api/inventory/locations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Interdit', type: 'STORE' });
    expect(cashierWrite.status).toBe(403);
  });
});

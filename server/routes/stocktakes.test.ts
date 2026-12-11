import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { recordStockMove } from '../services/stockLedgerService.js';

function seed(): void {
  const db = getDb();
  const now = new Date().toISOString();
  seedSku(db, {
    skuId: 'sku-count',
    productName: 'Article compté',
    retailPrice: 5,
    costReference: 2,
    stockQty: 10,
    stockCost: 2
  });
  seedSku(db, {
    skuId: 'sku-lot-count',
    productName: 'Lot compté',
    trackLots: true,
    retailPrice: 4,
    costReference: 1
  });
  db.prepare(`
    INSERT INTO lots (id, sku_id, lot_code, is_default_lot, expiry_date, status, created_at, updated_at)
    VALUES ('lot-count', 'sku-lot-count', 'LOT-C', 0, '2027-01-01', 'AVAILABLE', ?, ?)
  `).run(now, now);
  recordStockMove(db, {
    skuId: 'sku-lot-count',
    qtyBase: 5,
    unitCost: 1,
    moveType: 'OPENING',
    stockOrigin: 'INVOICE',
    lotId: 'lot-count',
    idempotencyKey: 'test:lot-count'
  });
}

async function moveToVan(quantity: number) {
  const van = await request(app)
    .post('/api/inventory/locations')
    .send({ name: 'Camion inventaire', type: 'VAN' });
  expect(van.status).toBe(201);
  const moved = await request(app).post('/api/inventory/transfers').send({
    sku_id: 'sku-count',
    from_location_id: 'loc-main',
    to_location_id: van.body.id,
    qty_base: quantity,
    stock_origin: 'INVOICE'
  });
  expect(moved.status).toBe(201);
  return van.body.id as string;
}

async function createStocktake(locationId = 'loc-main') {
  return request(app).post('/api/inventory/stocktakes').send({
    location_id: locationId,
    notes: 'Comptage test'
  });
}

function lineFor(body: any, skuId: string) {
  return body.lines.find((line: any) => line.sku_id === skuId);
}

describe('stocktakes', () => {
  beforeEach(() => {
    resetTestDb();
    seed();
  });

  it('optionally includes active SKUs and real lots with no stock', async () => {
    const db = getDb();
    const now = new Date().toISOString();
    seedSku(db, {
      skuId: 'sku-empty',
      productName: 'Article vide',
      retailPrice: 1,
      stockQty: 0
    });
    seedSku(db, {
      skuId: 'sku-lot-empty',
      productName: 'Lot vide',
      trackLots: true,
      retailPrice: 1
    });
    db.prepare(`
      INSERT INTO lots (id, sku_id, lot_code, is_default_lot, expiry_date, status, created_at, updated_at)
      VALUES ('lot-empty', 'sku-lot-empty', 'LOT-EMPTY', 0, '2027-03-01', 'AVAILABLE', ?, ?)
    `).run(now, now);

    const normal = await createStocktake();
    expect(normal.status).toBe(201);
    expect(normal.body.lines).toHaveLength(2);
    expect(normal.body.lines.some((line: any) => line.sku_id === 'sku-empty')).toBe(false);

    const full = await request(app).post('/api/inventory/stocktakes').send({
      location_id: 'loc-main',
      include_empty: true
    });
    expect(full.status).toBe(201);
    const empty = full.body.lines.find((line: any) => line.sku_id === 'sku-empty');
    expect(empty).toMatchObject({ expected_qty: 0, lot_id: null, invoice_qty: 0, libre_qty: 0 });
    const emptyLot = full.body.lines.find((line: any) => line.lot_id === 'lot-empty');
    expect(emptyLot).toMatchObject({
      sku_id: 'sku-lot-empty',
      lot_code: 'LOT-EMPTY',
      expected_qty: 0
    });
  });

  it('snapshots the selected location with lots and expected quantities', async () => {
    await moveToVan(4);
    const res = await createStocktake();
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('DRAFT');
    expect(res.body.stocktake_number).toMatch(/^INV-\d{8}-\d{4}$/);
    expect(res.body.lines).toHaveLength(2);

    const plain = lineFor(res.body, 'sku-count');
    expect(plain).toMatchObject({ expected_qty: 6, invoice_qty: 6, libre_qty: 0, counted_qty: null });
    const tracked = lineFor(res.body, 'sku-lot-count');
    expect(tracked).toMatchObject({
      expected_qty: 5,
      lot_id: 'lot-count',
      lot_code: 'LOT-C',
      track_lots: 1
    });

    const van = await createStocktake('loc-missing');
    expect(van.status).toBe(404);
  });

  it('finalizes variances as COUNT_ERROR adjustments and closes the stocktake', async () => {
    const created = await createStocktake();
    const plain = lineFor(created.body, 'sku-count');
    const tracked = lineFor(created.body, 'sku-lot-count');

    const saved = await request(app)
      .put(`/api/inventory/stocktakes/${created.body.id}/counts`)
      .send({
        counts: [
          { line_id: plain.id, counted_qty: 5 },
          { line_id: tracked.id, counted_qty: 4 }
        ]
      });
    expect(saved.status).toBe(200);
    expect(lineFor(saved.body, 'sku-count')).toMatchObject({ variance_qty: -5 });
    expect(lineFor(saved.body, 'sku-lot-count')).toMatchObject({ variance_qty: -1 });

    const finalized = await request(app)
      .post(`/api/inventory/stocktakes/${created.body.id}/finalize`)
      .send({});
    expect(finalized.status).toBe(200);
    expect(finalized.body.stocktake.status).toBe('FINALIZED');
    expect(finalized.body.posted).toHaveLength(2);

    expect(lineFor(finalized.body.stocktake, 'sku-count')).toMatchObject({
      counted_qty: 5,
      posted_variance_qty: -5
    });

    const plainStock: any = getDb().prepare(
      "SELECT SUM(qty) AS qty FROM stock_levels WHERE sku_id = 'sku-count'"
    ).get();
    expect(plainStock.qty).toBe(5);
    const lotStock: any = getDb().prepare(
      "SELECT SUM(qty) AS qty FROM stock_levels WHERE sku_id = 'sku-lot-count' AND lot_id = 'lot-count'"
    ).get();
    expect(lotStock.qty).toBe(4);

    const adjustments = getDb().prepare(
      "SELECT quantity_delta, reason_code, reason FROM inventory_adjustments ORDER BY quantity_delta"
    ).all() as any[];
    expect(adjustments).toHaveLength(2);
    expect(adjustments.every(row => row.reason_code === 'COUNT_ERROR')).toBe(true);
    expect(adjustments[0].reason).toContain(created.body.stocktake_number);

    const audit: any = getDb().prepare(
      "SELECT action FROM audit_log WHERE action = 'STOCKTAKE_FINALIZED' ORDER BY rowid DESC LIMIT 1"
    ).get();
    expect(audit.action).toBe('STOCKTAKE_FINALIZED');

    const again = await request(app)
      .post(`/api/inventory/stocktakes/${created.body.id}/finalize`)
      .send({});
    expect(again.status).toBe(409);
  });

  it('posts counted minus current stock when stock moved during the count', async () => {
    const created = await createStocktake();
    const plain = lineFor(created.body, 'sku-count');
    const tracked = lineFor(created.body, 'sku-lot-count');

    // Snapshot expected 5/6; a movement of -1 arrives before finalization.
    recordStockMove(getDb(), {
      skuId: 'sku-count',
      qtyBase: -1,
      moveType: 'ADJUSTMENT',
      stockOrigin: 'INVOICE',
      idempotencyKey: 'test:during-count'
    });
    await request(app)
      .put(`/api/inventory/stocktakes/${created.body.id}/counts`)
      .send({
        counts: [
          { line_id: plain.id, counted_qty: 4 },
          { line_id: tracked.id, counted_qty: 6 }
        ]
      });

    const finalized = await request(app)
      .post(`/api/inventory/stocktakes/${created.body.id}/finalize`)
      .send({});
    expect(finalized.status).toBe(200);
    // Snapshot variance -6, but only -5 was posted after the movement.
    expect(lineFor(finalized.body.stocktake, 'sku-count')).toMatchObject({
      variance_qty: -6,
      posted_variance_qty: -5
    });
    // Positive variance goes to stock libre, never to the invoice pool.
    expect(lineFor(finalized.body.stocktake, 'sku-lot-count')).toMatchObject({
      posted_variance_qty: 1
    });
    const lotOrigins = getDb().prepare(`
      SELECT origin, SUM(qty) AS qty FROM stock_origin_levels
      WHERE sku_id = 'sku-lot-count' AND lot_id = 'lot-count'
      GROUP BY origin
    `).all() as any[];
    expect(Object.fromEntries(lotOrigins.map(row => [row.origin, row.qty]))).toEqual({
      INVOICE: 5,
      NO_INVOICE: 1
    });
    const plainStock: any = getDb().prepare(
      "SELECT SUM(qty) AS qty FROM stock_levels WHERE sku_id = 'sku-count'"
    ).get();
    expect(plainStock.qty).toBe(4);
  });

  it('requires every line counted before finalizing', async () => {
    const created = await createStocktake();
    const plain = lineFor(created.body, 'sku-count');
    await request(app)
      .put(`/api/inventory/stocktakes/${created.body.id}/counts`)
      .send({ counts: [{ line_id: plain.id, counted_qty: 6 }] });

    const incomplete = await request(app)
      .post(`/api/inventory/stocktakes/${created.body.id}/finalize`)
      .send({});
    expect(incomplete.status).toBe(422);
    expect(incomplete.body.code).toBe('STOCKTAKE_INCOMPLETE');
  });

  it('cancels a draft and rejects counts afterwards', async () => {
    const created = await createStocktake();
    const cancelled = await request(app)
      .post(`/api/inventory/stocktakes/${created.body.id}/cancel`)
      .send({});
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe('CANCELLED');

    const plain = lineFor(created.body, 'sku-count');
    const refused = await request(app)
      .put(`/api/inventory/stocktakes/${created.body.id}/counts`)
      .send({ counts: [{ line_id: plain.id, counted_qty: 1 }] });
    expect(refused.status).toBe(409);

    const list = await request(app).get('/api/inventory/stocktakes');
    expect(list.status).toBe(200);
    expect(list.body[0]).toMatchObject({ id: created.body.id, status: 'CANCELLED', line_count: 2 });
  });
});

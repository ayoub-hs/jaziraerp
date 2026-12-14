import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import {
  DEFAULT_LOCATION_ID,
  ensureDefaultLot,
  getSkuStock,
  getStockChanges,
  rebuildStockLevels,
  recordStockMove
} from './stockLedgerService.js';

async function createSimpleSku(overrides: Record<string, any> = {}) {
  const res = await request(app).post('/api/catalog-v2/products').send({
    name: 'Produit stock',
    item_type: 'SIMPLE',
    skus: [{
      code: `SKU-STOCK-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
      base_uom: 'pc',
      retail_price: 10,
      wholesale_price: 8,
      ...overrides
    }]
  });
  expect(res.status).toBe(201);
  return res.body.skus[0];
}

describe('stock ledger', () => {
  beforeEach(() => resetTestDb());

  it('records inbound/outbound moves and rebuilds the cached level', async () => {
    const sku = await createSimpleSku();
    const inMove = recordStockMove(getDb(), {
      skuId: sku.id,
      qtyBase: 10,
      unitCost: 2,
      moveType: 'OPENING',
      sourceType: 'TEST',
      idempotencyKey: 'opening-1'
    });
    expect(inMove.duplicate).toBe(false);
    expect(getSkuStock(getDb(), sku.id)).toBe(10);

    recordStockMove(getDb(), {
      skuId: sku.id,
      qtyBase: -2,
      unitCost: 2,
      moveType: 'SALE',
      sourceType: 'SALE',
      idempotencyKey: 'sale-1'
    });
    expect(getSkuStock(getDb(), sku.id)).toBe(8);

    const rebuilt = rebuildStockLevels(getDb(), false);
    expect(rebuilt.differences).toEqual([]);
  });

  it('is idempotent for the same offline replay key', async () => {
    const sku = await createSimpleSku();
    recordStockMove(getDb(), { skuId: sku.id, qtyBase: 5, moveType: 'OPENING', idempotencyKey: 'same-key' });
    const replay = recordStockMove(getDb(), { skuId: sku.id, qtyBase: 5, moveType: 'OPENING', idempotencyKey: 'same-key' });
    expect(replay.duplicate).toBe(true);
    expect(getSkuStock(getDb(), sku.id)).toBe(5);
  });

  it('detects and fixes cached stock drift', async () => {
    const sku = await createSimpleSku();
    recordStockMove(getDb(), { skuId: sku.id, qtyBase: 7, moveType: 'OPENING' });
    getDb().prepare('UPDATE stock_levels SET qty = 99 WHERE sku_id = ? AND location_id = ?')
      .run(sku.id, DEFAULT_LOCATION_ID);
    const check = rebuildStockLevels(getDb(), false);
    expect(check.differences).toHaveLength(1);
    expect(check.differences[0]).toMatchObject({ sku_id: sku.id, cached: 99, ledger: 7 });
    rebuildStockLevels(getDb(), true);
    expect(getSkuStock(getDb(), sku.id)).toBe(7);
  });

  it('refuses stock moves for services', async () => {
    const sku = await createSimpleSku({ track_stock: true });
    const service = await request(app).post('/api/catalog-v2/products').send({
      name: 'Service test',
      item_type: 'SERVICE',
      skus: [{ code: 'SKU-SERVICE-1', base_uom: 'pc', retail_price: 5 }]
    });
    expect(service.status).toBe(201);
    expect(service.body.skus[0].track_stock).toBe(0);
    expect(() => recordStockMove(getDb(), {
      skuId: service.body.skus[0].id,
      qtyBase: 1,
      moveType: 'ADJUSTMENT'
    })).toThrow(/ne suit pas le stock/i);
    expect(getSkuStock(getDb(), sku.id)).toBe(0);
  });

  it('requires a real lot when track_lots is enabled', async () => {
    const sku = await createSimpleSku({ track_lots: true });
    const db = getDb();
    const lotId = 'lot-real-1';
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO lots (id, sku_id, lot_code, is_default_lot, expiry_date, status, created_at, updated_at)
      VALUES (?, ?, 'LOT-1', 0, NULL, 'AVAILABLE', ?, ?)
    `).run(lotId, sku.id, now, now);

    expect(() => recordStockMove(db, {
      skuId: sku.id,
      qtyBase: 1,
      moveType: 'OPENING'
    })).toThrow(/lot est obligatoire/i);

    recordStockMove(db, {
      skuId: sku.id,
      qtyBase: 1,
      moveType: 'OPENING',
      lotId
    });
    expect(getSkuStock(db, sku.id)).toBe(1);
    expect(() => ensureDefaultLot(db, sku.id)).toThrow(/lot réel/i);
  });
});

describe('stock ledger weighted average', () => {
  beforeEach(() => resetTestDb());

  it('uses weighted-average cost for outbound moves', async () => {
    const sku = await createSimpleSku();
    recordStockMove(getDb(), { skuId: sku.id, qtyBase: 10, unitCost: 2, moveType: 'OPENING' });
    recordStockMove(getDb(), { skuId: sku.id, qtyBase: 10, unitCost: 4, moveType: 'PURCHASE' });
    const out = recordStockMove(getDb(), { skuId: sku.id, qtyBase: -5, unitCost: 999, moveType: 'SALE' });
    const move: any = getDb().prepare('SELECT unit_cost, total_cost FROM stock_moves WHERE id = ?').get(out.id);
    expect(move.unit_cost).toBe(3);
    expect(move.total_cost).toBe(-15);
    const level: any = getDb().prepare('SELECT qty, value FROM stock_levels WHERE sku_id = ?').get(sku.id);
    expect(level.qty).toBe(15);
    expect(level.value).toBe(45);
  });
});


describe('absolute stock change feed', () => {
  beforeEach(() => resetTestDb());

  it('returns absolute balance rows, not deltas', async () => {
    const sku = await createSimpleSku();
    recordStockMove(getDb(), { skuId: sku.id, qtyBase: 10, unitCost: 2, moveType: 'OPENING' });
    recordStockMove(getDb(), { skuId: sku.id, qtyBase: -3, moveType: 'SALE' });
    const feed = getStockChanges(getDb(), 0);
    expect(feed.full_resync).toBe(false);
    expect(feed.changes).toHaveLength(2);
    expect(feed.changes[1]).toMatchObject({ sku_id: sku.id, qty: 7 });
  });
});

describe('negative stock move rounding (T35)', () => {
  beforeEach(() => resetTestDb());

  it('rounds a negative move total half away from zero', async () => {
    const sku = await createSimpleSku();
    // Opening pool at exactly 1.001 so the outbound pool average is a tie source.
    recordStockMove(getDb(), { skuId: sku.id, qtyBase: 10, unitCost: 1.001, moveType: 'OPENING' });
    // -2.5 × 1.001 = -2.5025 → -2.503 (away from zero), not -2.502.
    const move = recordStockMove(getDb(), { skuId: sku.id, qtyBase: -2.5, unitCost: 1.001, moveType: 'SALE' });
    const row: any = getDb().prepare('SELECT total_cost FROM stock_moves WHERE id = ?').get(move.id);
    expect(row.total_cost).toBe(-2.503);
  });
});

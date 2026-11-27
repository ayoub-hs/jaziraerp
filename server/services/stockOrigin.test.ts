import { beforeEach, describe, expect, it } from 'vitest';
import { getDb, resetTestDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import {
  getSkuOriginLevels,
  getSkuOriginStock,
  getSkuStock,
  getStockChanges,
  rebuildStockLevels,
  recordStockMove
} from './stockLedgerService.js';

describe('fiscal stock origin ledger', () => {
  beforeEach(() => {
    resetTestDb();
    seedSku(getDb(), {
      skuId: 'sku-origin',
      productName: 'Produit origine',
      retailPrice: 10,
      stockQty: 0
    });
  });

  it('splits inbound stock between stock facturé and stock libre', () => {
    const db = getDb();
    recordStockMove(db, {
      skuId: 'sku-origin',
      qtyBase: 10,
      unitCost: 2,
      moveType: 'PURCHASE',
      sourceType: 'PURCHASE',
      sourceId: 'p-invoice',
      stockOrigin: 'INVOICE',
      idempotencyKey: 'origin-invoice-1'
    });
    recordStockMove(db, {
      skuId: 'sku-origin',
      qtyBase: 5,
      unitCost: 3,
      moveType: 'PURCHASE',
      sourceType: 'PURCHASE',
      sourceId: 'p-no-invoice',
      stockOrigin: 'NO_INVOICE',
      idempotencyKey: 'origin-libre-1'
    });

    expect(getSkuStock(db, 'sku-origin')).toBe(15);
    expect(getSkuOriginStock(db, 'sku-origin', 'INVOICE')).toBe(10);
    expect(getSkuOriginStock(db, 'sku-origin', 'NO_INVOICE')).toBe(5);
    const pools = getSkuOriginLevels(db, 'sku-origin');
    expect(pools).toEqual([
      { origin: 'INVOICE', qty: 10, value: 20 },
      { origin: 'NO_INVOICE', qty: 5, value: 15 }
    ]);
    const total: any = db.prepare('SELECT qty, value FROM stock_levels WHERE sku_id = ?').get('sku-origin');
    expect(total).toMatchObject({ qty: 15, value: 35 });
  });

  it('costs an outbound move from its own origin pool, not the blended average', () => {
    const db = getDb();
    recordStockMove(db, {
      skuId: 'sku-origin',
      qtyBase: 10,
      unitCost: 2,
      moveType: 'PURCHASE',
      stockOrigin: 'INVOICE',
      idempotencyKey: 'cost-invoice'
    });
    recordStockMove(db, {
      skuId: 'sku-origin',
      qtyBase: 10,
      unitCost: 10,
      moveType: 'PURCHASE',
      stockOrigin: 'NO_INVOICE',
      idempotencyKey: 'cost-libre'
    });

    const moved = recordStockMove(db, {
      skuId: 'sku-origin',
      qtyBase: -2,
      moveType: 'SALE',
      stockOrigin: 'INVOICE',
      idempotencyKey: 'cost-sale-invoice'
    });
    expect(moved.duplicate).toBe(false);
    const move: any = db.prepare('SELECT unit_cost, total_cost, stock_origin FROM stock_moves WHERE id = ?').get(moved.id);
    expect(move).toMatchObject({ unit_cost: 2, total_cost: -4, stock_origin: 'INVOICE' });

    expect(getSkuStock(db, 'sku-origin')).toBe(18);
    const pools = getSkuOriginLevels(db, 'sku-origin');
    expect(pools[0]).toEqual({ origin: 'INVOICE', qty: 8, value: 16 });
    expect(pools[1]).toEqual({ origin: 'NO_INVOICE', qty: 10, value: 100 });
    const total: any = db.prepare('SELECT qty, value FROM stock_levels WHERE sku_id = ?').get('sku-origin');
    expect(total).toMatchObject({ qty: 18, value: 116 });
  });

  it('keeps the origin sum equal to the total even when one pool goes negative', () => {
    const db = getDb();
    recordStockMove(db, {
      skuId: 'sku-origin',
      qtyBase: 3,
      unitCost: 2,
      moveType: 'OPENING',
      stockOrigin: 'INVOICE',
      idempotencyKey: 'neg-invoice'
    });
    recordStockMove(db, {
      skuId: 'sku-origin',
      qtyBase: -5,
      moveType: 'SALE',
      stockOrigin: 'NO_INVOICE',
      idempotencyKey: 'neg-libre'
    });
    expect(getSkuOriginStock(db, 'sku-origin', 'NO_INVOICE')).toBe(-5);
    expect(getSkuStack(db => getSkuStock(db, 'sku-origin'))).toBe(-2);
    const pools = getSkuOriginLevels(db, 'sku-origin');
    expect(pools.reduce((sum, pool) => sum + pool.qty, 0)).toBe(-2);
  });

  it('is idempotent and records the origin on the stock change feed', () => {
    const db = getDb();
    const first = recordStockMove(db, {
      skuId: 'sku-origin',
      qtyBase: 4,
      unitCost: 1,
      moveType: 'OPENING',
      stockOrigin: 'NO_INVOICE',
      idempotencyKey: 'origin-idem-1'
    });
    const replay = recordStockMove(db, {
      skuId: 'sku-origin',
      qtyBase: 4,
      unitCost: 1,
      moveType: 'OPENING',
      stockOrigin: 'NO_INVOICE',
      idempotencyKey: 'origin-idem-1'
    });
    expect(replay.duplicate).toBe(true);
    expect(replay.id).toBe(first.id);
    expect(getSkuStock(db, 'sku-origin')).toBe(4);

    const changes = getStockChanges(db, 0);
    expect(changes.full_resync).toBe(false);
    const last = changes.changes[changes.changes.length - 1];
    expect(last).toMatchObject({ origin: 'NO_INVOICE', qty: 4 });
  });

  it('rebuilds the total and the origin pools from the append-only moves', () => {
    const db = getDb();
    recordStockMove(db, {
      skuId: 'sku-origin',
      qtyBase: 6,
      unitCost: 2,
      moveType: 'PURCHASE',
      stockOrigin: 'INVOICE',
      idempotencyKey: 'rebuild-invoice'
    });
    recordStockMove(db, {
      skuId: 'sku-origin',
      qtyBase: 2,
      unitCost: 5,
      moveType: 'PURCHASE',
      stockOrigin: 'NO_INVOICE',
      idempotencyKey: 'rebuild-libre'
    });
    db.prepare('UPDATE stock_levels SET qty = 99 WHERE sku_id = ?').run('sku-origin');
    db.prepare("UPDATE stock_origin_levels SET qty = -1 WHERE sku_id = ? AND origin = 'NO_INVOICE'").run('sku-origin');

    const check = rebuildStockLevels(db, false);
    expect(check.differences).toHaveLength(1);
    expect(check.origin_differences.length).toBeGreaterThanOrEqual(1);

    rebuildStockLevels(db, true);
    expect(getSkuStock(db, 'sku-origin')).toBe(8);
    expect(getSkuOriginStock(db, 'sku-origin', 'INVOICE')).toBe(6);
    expect(getSkuOriginStock(db, 'sku-origin', 'NO_INVOICE')).toBe(2);
  });
});

// The stock level cache is global for one SKU; this helper keeps the negative
// pool assertion readable without importing a second database handle.
function getSkuStack(read: (db: any) => number): number {
  return read(getDb());
}

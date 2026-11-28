import { beforeEach, describe, expect, it } from 'vitest';
import { getDb, resetTestDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';

/**
 * WP9E0 — query-plan guardrails for the POS catalogue read path.
 *
 * The 5k-SKU fixture showed a `SCAN barcodes` for every SKU (the only barcode
 * index was partial on `is_primary = 1`) and a full products scan + temp B-tree
 * for the back-office page. These assertions fail when the supporting indexes
 * are removed, so the N+1 reader cannot silently regress to table scans.
 */
function queryPlan(db: any, sql: string, params: any[] = []): string[] {
  return (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as Array<{ detail: string }>)
    .map(row => row.detail);
}

function seedBarcodedSkus(count: number) {
  const db = getDb();
  for (let index = 1; index <= count; index += 1) {
    seedSku(db, {
      skuId: `perf-sku-${index}`,
      productName: `Perf product ${String(index).padStart(4, '0')}`,
      retailPrice: 10,
      stockQty: 5,
      stockCost: 2,
      barcodes: [{ barcode: `PERF${String(index).padStart(6, '0')}`, isPrimary: true }]
    });
  }
  return db;
}

describe('POS catalogue query plans', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('resolves barcodes by SKU through idx_barcodes_sku', () => {
    const db = seedBarcodedSkus(3);
    const plan = queryPlan(db, 'SELECT id, barcode, sku_uom_id, is_primary FROM barcodes WHERE sku_id = ?', ['perf-sku-1']);
    expect(plan.join('\n')).toContain('idx_barcodes_sku');
    expect(plan.join('\n')).not.toMatch(/\bSCAN barcodes\b/);
  });

  it('serves the active products page in name order without a temp B-tree', () => {
    const db = seedBarcodedSkus(120);
    const plan = queryPlan(db, 'SELECT id FROM products WHERE active = 1 ORDER BY name ASC LIMIT 50');
    const detail = plan.join('\n');
    expect(detail).toContain('idx_products_active_name');
    expect(detail).not.toMatch(/TEMP B-TREE/i);
    expect(detail).not.toMatch(/\bSCAN products\b/);
  });

  it('reads a product SKUs through idx_skus_product_active_sellable', () => {
    const db = seedBarcodedSkus(3);
    const plan = queryPlan(
      db,
      'SELECT id FROM skus WHERE product_id = ? AND active = 1 AND is_sellable = 1 ORDER BY variant_label ASC, code ASC',
      ['perf-sku-1']
    );
    expect(plan.join('\n')).toContain('idx_skus_product_active_sellable');
  });

  it('reads total and origin stock per SKU through their indexes', () => {
    const db = seedBarcodedSkus(3);
    const total = queryPlan(db, 'SELECT COALESCE(SUM(qty), 0) AS qty FROM stock_levels WHERE sku_id = ?', ['perf-sku-1']);
    expect(total.join('\n')).toContain('idx_stock_levels_sku');
    const origin = queryPlan(
      db,
      'SELECT origin, COALESCE(SUM(qty), 0) AS qty FROM stock_origin_levels WHERE sku_id = ? GROUP BY origin',
      ['perf-sku-1']
    );
    expect(origin.join('\n')).toContain('idx_stock_origin_sku');
  });
});

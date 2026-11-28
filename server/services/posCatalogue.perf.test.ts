import { beforeEach, describe, expect, it } from 'vitest';
import { getDb, resetTestDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { getProductModel } from './catalogV2Service.js';
import {
  listPosCataloguePage,
  listPosCatalogueProducts,
  listPosCatalogueSnapshot,
  projectPublicProduct
} from './posCatalogueService.js';

/**
 * WP9E0/WP9E1 — query-plan and query-count guardrails for the POS catalogue.
 *
 * The 5k-SKU fixture showed a `SCAN barcodes` for every SKU (the only barcode
 * index was partial on `is_primary = 1`), a full products scan + temp B-tree
 * for the back-office page, and ~10 queries per SKU through getProductModel /
 * getSku. These assertions fail when the supporting indexes are removed or the
 * reader regresses to per-row lookups.
 */
function queryPlan(db: any, sql: string, params: any[] = []): string[] {
  return (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as Array<{ detail: string }>)
    .map(row => row.detail);
}

/** Counts `db.prepare` calls around one reader execution. */
function withPreparedCount<T>(db: any, fn: () => T): { result: T; prepared: number } {
  const original = db.prepare;
  let prepared = 0;
  db.prepare = function (sql: string, ...args: any[]) {
    prepared += 1;
    return original.call(this, sql, ...args);
  };
  try {
    return { result: fn(), prepared };
  } finally {
    db.prepare = original;
  }
}

function collectKeys(value: unknown, keys: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, keys);
    return keys;
  }
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      keys.push(key);
      collectKeys(child, keys);
    }
  }
  return keys;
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

describe('POS catalogue set-based reader', () => {
  beforeEach(() => {
    resetTestDb();
  });

  function seedCatalogue() {
    const db = getDb();
    db.prepare("INSERT INTO categories (id, name, created_at) VALUES ('cat-drinks', 'Boissons', '2026-01-01')").run();
    seedSku(db, {
      skuId: 'alpha-1',
      productId: 'product-alpha',
      productName: 'Alpha',
      variantLabel: '1 L',
      variantKey: '1l',
      categoryId: 'cat-drinks',
      retailPrice: 12.5,
      wholesalePrice: 10,
      costReference: 7.125,
      stockQty: 20,
      stockCost: 7.125,
      stockOrigin: 'INVOICE',
      barcodes: [{ barcode: '619000000101', isPrimary: true }],
      uoms: [
        { id: 'alpha-1-pack6', uom: 'Pack de 6', factorToBase: 6, retailOverride: 70 },
        { id: 'alpha-1-pack12', uom: 'Carton de 12', factorToBase: 12, retailOverride: 130 }
      ]
    });
    seedSku(db, {
      skuId: 'alpha-5',
      productId: 'product-alpha',
      productName: 'Alpha',
      variantLabel: '5 L',
      variantKey: '5l',
      categoryId: 'cat-drinks',
      retailPrice: 45,
      wholesalePrice: 40,
      costReference: 30,
      stockQty: 7,
      stockCost: 30,
      stockOrigin: 'NO_INVOICE',
      barcodes: [{ barcode: '619000000102', isPrimary: true }]
    });
    seedSku(db, {
      skuId: 'alpha-hidden',
      productId: 'product-alpha',
      productName: 'Alpha',
      variantLabel: 'Archive',
      variantKey: 'archive',
      retailPrice: 1,
      stockQty: 1,
      stockCost: 1
    });
    db.prepare("UPDATE skus SET active = 0 WHERE id = 'alpha-hidden'").run();
    seedSku(db, {
      skuId: 'beta-only-hidden',
      productName: 'Beta masqué',
      retailPrice: 10,
      stockQty: 4,
      stockCost: 2
    });
    db.prepare("UPDATE skus SET active = 0 WHERE id = 'beta-only-hidden'").run();
    seedSku(db, {
      skuId: 'gamma-not-sellable',
      productName: 'Gamma non vendable',
      retailPrice: 10,
      isSellable: false,
      stockQty: 4,
      stockCost: 2
    });
    seedSku(db, {
      skuId: 'delta-inactive-product',
      productName: 'Delta produit inactif',
      retailPrice: 10,
      stockQty: 4,
      stockCost: 2
    });
    db.prepare("UPDATE products SET active = 0 WHERE id = 'delta-inactive-product'").run();
    return db;
  }

  it('reads the 5k-style snapshot in six bounded queries, with no per-row getSku', () => {
    const db = seedCatalogue();
    const { result: snapshot, prepared } = withPreparedCount(db, () => listPosCatalogueSnapshot(db));
    expect(prepared).toBe(6);
    expect(snapshot.map((product: any) => product.id)).toEqual(['product-alpha']);
    expect(snapshot[0].skus.map((sku: any) => sku.id)).toEqual(['alpha-1', 'alpha-5']);
  });

  it('matches the historical getProductModel projection for active sellable rows', () => {
    const db = seedCatalogue();
    const productIds = (db.prepare('SELECT id FROM products WHERE active = 1 ORDER BY name ASC, id ASC').all() as Array<{ id: string }>)
      .map(row => row.id);
    const expected = productIds
      .map(id => projectPublicProduct(getProductModel(db, id)))
      .map(product => ({
        ...product,
        skus: product.skus.filter((sku: any) => sku.active === 1 && sku.is_sellable === 1)
      }))
      .filter(product => product.skus.length > 0);

    expect(listPosCatalogueSnapshot(db)).toEqual(expected);
  });

  it('never exposes cost, options, identifiers or non-sellable rows', () => {
    const db = seedCatalogue();
    db.prepare(`
      INSERT INTO product_identifiers (id, product_id, sku_id, type, value, is_primary, created_at)
      VALUES ('ident-1', 'product-alpha', 'alpha-1', 'EAN', 'IDENT-SECRET', 1, '2026-01-01')
    `).run();
    db.prepare(`
      INSERT INTO product_options (id, product_id, code, name, position)
      VALUES ('opt-1', 'product-alpha', 'size', 'Taille', 1)
    `).run();
    const snapshot = listPosCatalogueSnapshot(db);
    const keys = new Set(collectKeys(snapshot));
    for (const forbidden of ['cost_reference', 'cost', 'purchase_tax_profile_id', 'identifiers', 'option_values', 'options', 'attributes_json']) {
      expect(keys.has(forbidden), `snapshot must not contain ${forbidden}`).toBe(false);
    }
    const skuIds = snapshot.flatMap((product: any) => product.skus.map((sku: any) => sku.id));
    expect(skuIds).toEqual(['alpha-1', 'alpha-5']);
  });

  it('keyset-paginates and searches without per-row lookups', () => {
    const db = seedBarcodedSkus(120);
    const first = listPosCataloguePage(db, { limit: 50 });
    expect(first.products).toHaveLength(50);
    expect(first.next_cursor).toBeTruthy();

    const second = listPosCataloguePage(db, { limit: 50, cursor: first.next_cursor });
    expect(second.products).toHaveLength(50);
    const third = listPosCataloguePage(db, { limit: 50, cursor: second.next_cursor });
    expect(third.products).toHaveLength(20);
    expect(third.next_cursor).toBeNull();

    const ids = [...first.products, ...second.products, ...third.products].map((product: any) => product.id);
    expect(ids).toEqual(Array.from({ length: 120 }, (_, index) => `perf-sku-${index + 1}`));

    const searched = withPreparedCount(db, () => listPosCataloguePage(db, { limit: 20, search: 'perf-sku-42' }));
    expect(searched.prepared).toBe(6);
    expect(searched.result.products).toHaveLength(1);
    expect(searched.result.products[0].skus[0].id).toBe('perf-sku-42');

    const byBarcode = listPosCataloguePage(db, { search: 'PERF000042' });
    expect(byBarcode.products.map((product: any) => product.id)).toEqual(['perf-sku-42']);
  });

  it('loads delta products by id set in one bounded pass', () => {
    const db = seedCatalogue();
    const { result: rows, prepared } = withPreparedCount(db, () => listPosCatalogueProducts(db, ['product-alpha', 'beta-only-hidden']));
    expect(prepared).toBe(6);
    expect(rows.map((product: any) => product.id)).toEqual(['product-alpha']);
  });
});

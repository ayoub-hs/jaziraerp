import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database, { Database as DatabaseType } from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { calculateSkuUnitCost } from './costingService.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function addBom(db: DatabaseType, outputId: string, outputQty: number, lines: Array<{ id: string; qty: number; loss?: number }>, active = 1, version = 1) {
  const now = '2026-01-01T00:00:00.000Z';
  db.prepare(`
    INSERT INTO boms (id, output_sku_id, output_qty, version, active, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(`bom-${outputId}-${version}`, outputId, outputQty, version, active, now, now);
  for (const line of lines) {
    db.prepare(`
      INSERT INTO bom_lines (id, bom_id, component_sku_id, qty_base, loss_pct)
      VALUES (?, ?, ?, ?, ?)
    `).run(`bl-${outputId}-${version}-${line.id}`, `bom-${outputId}-${version}`, line.id, line.qty, line.loss ?? 0);
  }
}

describe('calculateSkuUnitCost (BOM costing)', () => {
  let db: DatabaseType;

  beforeEach(() => {
    db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    db.exec(fs.readFileSync(path.join(__dirname, '../db/schema.sql'), 'utf8'));
  });

  afterEach(() => {
    db.close();
  });

  it('uses weighted-average component stock cost', () => {
    seedSku(db, { skuId: 'rm-a', productName: 'A', stockQty: 10, stockCost: 2 });
    seedSku(db, { skuId: 'rm-b', productName: 'B', stockQty: 10, stockCost: 4 });
    seedSku(db, { skuId: 'out-a', productName: 'Out', stockQty: 0, stockCost: 0 });
    addBom(db, 'out-a', 1, [{ id: 'rm-a', qty: 2 }, { id: 'rm-b', qty: 1 }]);
    expect(calculateSkuUnitCost(db, 'out-a').cost_per_finished_unit).toBe(8);
  });

  it('falls back to the component reference cost when no stock is on hand', () => {
    seedSku(db, { skuId: 'rm-no-stock', productName: 'No stock', stockQty: 0, stockCost: 3.5, costReference: 3.5 });
    seedSku(db, { skuId: 'out-no-stock', productName: 'Out', stockQty: 0, stockCost: 0 });
    addBom(db, 'out-no-stock', 1, [{ id: 'rm-no-stock', qty: 2 }]);
    expect(calculateSkuUnitCost(db, 'out-no-stock').cost_per_finished_unit).toBe(7);
  });

  it('scales component quantities by the BOM output quantity', () => {
    seedSku(db, { skuId: 'rm-scale', productName: 'Scale', stockQty: 100, stockCost: 1 });
    seedSku(db, { skuId: 'out-scale', productName: 'Out', stockQty: 0, stockCost: 0 });
    addBom(db, 'out-scale', 10, [{ id: 'rm-scale', qty: 10 }]);
    // BOM yields 10 units for 10 kg, so one unit costs 1 DT.
    expect(calculateSkuUnitCost(db, 'out-scale').cost_per_finished_unit).toBe(1);
  });

  it('includes BOM loss percentages', () => {
    seedSku(db, { skuId: 'rm-loss', productName: 'Loss', stockQty: 100, stockCost: 2 });
    seedSku(db, { skuId: 'out-loss', productName: 'Out', stockQty: 0, stockCost: 0 });
    addBom(db, 'out-loss', 1, [{ id: 'rm-loss', qty: 1, loss: 10 }]);
    expect(calculateSkuUnitCost(db, 'out-loss').cost_per_finished_unit).toBe(2.2);
  });

  it('counts a packaging component once', () => {
    seedSku(db, { skuId: 'rm-cap', productName: 'Cap', stockQty: 100, stockCost: 0.05 });
    seedSku(db, { skuId: 'out-cap', productName: 'Out', stockQty: 0, stockCost: 0 });
    addBom(db, 'out-cap', 1, [{ id: 'rm-cap', qty: 1 }]);
    const cost = calculateSkuUnitCost(db, 'out-cap');
    expect(cost.components).toHaveLength(1);
    expect(cost.cost_per_finished_unit).toBe(0.05);
  });

  it('rejects an unknown SKU', () => {
    expect(() => calculateSkuUnitCost(db, 'ghost')).toThrow(/introuvable/i);
  });

  it('rejects a SKU with no active BOM', () => {
    seedSku(db, { skuId: 'out-no-bom', productName: 'No BOM', stockQty: 0, stockCost: 0 });
    expect(() => calculateSkuUnitCost(db, 'out-no-bom')).toThrow(/nomenclature active/i);
  });

  it('uses the latest active BOM version and ignores inactive versions', () => {
    seedSku(db, { skuId: 'rm-version', productName: 'Version', stockQty: 100, stockCost: 1 });
    seedSku(db, { skuId: 'out-version', productName: 'Out', stockQty: 0, stockCost: 0 });
    addBom(db, 'out-version', 1, [{ id: 'rm-version', qty: 1 }], 1, 1);
    addBom(db, 'out-version', 1, [{ id: 'rm-version', qty: 3 }], 1, 2);
    addBom(db, 'out-version', 1, [{ id: 'rm-version', qty: 10 }], 0, 3);
    expect(calculateSkuUnitCost(db, 'out-version').cost_per_finished_unit).toBe(3);
  });
});

import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { recordStockMove } from './stockLedgerService.js';

/**
 * T29 (audit fix 2026-12, owner decision 15): in fiscal-origin ENABLED mode,
 * production consumes positive invoiced stock first, then non-invoiced; a
 * shortfall becomes negative non-invoiced stock and non-invoiced output.
 * Output is split between pools in proportion to consumed value (quantity
 * basis when the aggregate consumed value is zero). Reversal restores the
 * exact original split. LEGACY mode is unchanged.
 */

const r3 = (v: number) => Math.round(v * 1000) / 1000;

async function product(name: string, code: string, costReference = 5) {
  const res = await request(app).post('/api/catalog-v2/products').send({
    name,
    item_type: 'SIMPLE',
    skus: [{ code, base_uom: 'pc', retail_price: 10, wholesale_price: 8, cost_reference: costReference }]
  });
  expect(res.status).toBe(201);
  return res.body.skus[0];
}

function originLevel(skuId: string, origin: string): { qty: number; value: number } {
  const row: any = getDb().prepare(`
    SELECT COALESCE(SUM(qty),0) AS qty, COALESCE(SUM(value),0) AS value
    FROM stock_origin_levels WHERE sku_id = ? AND origin = ?
  `).get(skuId, origin);
  return { qty: r3(Number(row.qty) || 0), value: r3(Number(row.value) || 0) };
}

async function makeBom(outputId: string, lines: Array<{ component_sku_id: string; qty_base: number }>) {
  const bom = await request(app).post('/api/production/boms').send({
    output_sku_id: outputId,
    output_qty: 1,
    lines
  });
  expect(bom.status).toBe(201);
  return bom.body.id as string;
}

const produce = (bomId: string, qtyPlanned: number) =>
  request(app).post('/api/production/batches').send({ bom_id: bomId, qty_planned: qtyPlanned });

function enableFiscalOrigin() {
  getDb().prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('fiscal_origin_mode', 'ENABLED')").run();
}

describe('production fiscal-origin consumption and output split (T29)', () => {
  beforeEach(() => {
    resetTestDb();
    enableFiscalOrigin();
  });

  it('consumes non-invoiced stock only when that is all there is, output stays non-invoiced', async () => {
    const component = await product('Composant libre', 'SKU-T29-LIBRE');
    const output = await product('Sortie libre', 'SKU-T29-OUT-L');
    recordStockMove(getDb(), { skuId: component.id, qtyBase: 10, unitCost: 2, moveType: 'OPENING', stockOrigin: 'NO_INVOICE' });
    const bomId = await makeBom(output.id, [{ component_sku_id: component.id, qty_base: 2 }]);

    const order = await produce(bomId, 2);
    expect(order.status).toBe(201);
    expect(order.body.input_cost).toBe(8);
    expect(originLevel(component.id, 'NO_INVOICE')).toEqual({ qty: 6, value: 12 });
    expect(originLevel(component.id, 'INVOICE')).toEqual({ qty: 0, value: 0 });
    expect(originLevel(output.id, 'NO_INVOICE')).toEqual({ qty: 2, value: 8 });
    expect(originLevel(output.id, 'INVOICE')).toEqual({ qty: 0, value: 0 });
  });

  it('never consumes a negative invoiced balance as if it were stock', async () => {
    const component = await product('Composant déficit', 'SKU-T29-DEF');
    const output = await product('Sortie déficit', 'SKU-T29-OUT-D');
    recordStockMove(getDb(), { skuId: component.id, qtyBase: -6, unitCost: 3, moveType: 'OPENING', stockOrigin: 'INVOICE' });
    recordStockMove(getDb(), { skuId: component.id, qtyBase: 10, unitCost: 2, moveType: 'OPENING', stockOrigin: 'NO_INVOICE' });
    const bomId = await makeBom(output.id, [{ component_sku_id: component.id, qty_base: 2 }]);

    const order = await produce(bomId, 2);
    expect(order.status).toBe(201);
    expect(order.body.input_cost).toBe(8);
    // The -6 invoiced deficit is untouched; only libre stock was consumed.
    expect(originLevel(component.id, 'INVOICE')).toEqual({ qty: -6, value: -18 });
    expect(originLevel(component.id, 'NO_INVOICE')).toEqual({ qty: 6, value: 12 });
    expect(originLevel(output.id, 'INVOICE')).toEqual({ qty: 0, value: 0 });
    expect(originLevel(output.id, 'NO_INVOICE')).toEqual({ qty: 2, value: 8 });
  });

  it('splits mixed-origin output in proportion to consumed value across the BOM', async () => {
    const compA = await product('Composant A', 'SKU-T29-A');
    const compB = await product('Composant B', 'SKU-T29-B');
    const output = await product('Sortie mixte', 'SKU-T29-OUT-M');
    recordStockMove(getDb(), { skuId: compA.id, qtyBase: 10, unitCost: 3, moveType: 'OPENING', stockOrigin: 'INVOICE' });
    recordStockMove(getDb(), { skuId: compB.id, qtyBase: 10, unitCost: 2, moveType: 'OPENING', stockOrigin: 'NO_INVOICE' });
    const bomId = await makeBom(output.id, [
      { component_sku_id: compA.id, qty_base: 2 },
      { component_sku_id: compB.id, qty_base: 2 }
    ]);

    const order = await produce(bomId, 2);
    expect(order.status).toBe(201);
    expect(order.body.input_cost).toBe(20); // A: 4×3=12 invoiced, B: 4×2=8 libre
    // Output unit cost 10; 60% of value invoiced → 1.2 base units invoiced.
    expect(originLevel(output.id, 'INVOICE')).toEqual({ qty: 1.2, value: 12 });
    expect(originLevel(output.id, 'NO_INVOICE')).toEqual({ qty: 0.8, value: 8 });
  });

  it('consumes invoiced first within one material, then libre', async () => {
    const component = await product('Composant mixte', 'SKU-T29-MIX');
    const output = await product('Sortie mixte1', 'SKU-T29-OUT1');
    recordStockMove(getDb(), { skuId: component.id, qtyBase: 3, unitCost: 3, moveType: 'OPENING', stockOrigin: 'INVOICE' });
    recordStockMove(getDb(), { skuId: component.id, qtyBase: 3, unitCost: 2, moveType: 'OPENING', stockOrigin: 'NO_INVOICE' });
    const bomId = await makeBom(output.id, [{ component_sku_id: component.id, qty_base: 2 }]);

    const order = await produce(bomId, 3); // needs 6: 3 invoiced @3 + 3 libre @2 = 15
    expect(order.status).toBe(201);
    expect(order.body.input_cost).toBe(15);
    expect(originLevel(component.id, 'INVOICE').qty).toBe(0);
    expect(originLevel(component.id, 'NO_INVOICE').qty).toBe(0);
    expect(originLevel(output.id, 'INVOICE')).toEqual({ qty: 1.8, value: 9 });
    expect(originLevel(output.id, 'NO_INVOICE')).toEqual({ qty: 1.2, value: 6 });
  });

  it('carries a both-pools shortfall as negative non-invoiced stock and non-invoiced output', async () => {
    const component = await product('Composant court', 'SKU-T29-SHORT');
    const output = await product('Sortie courte', 'SKU-T29-OUT-S');
    const bomId = await makeBom(output.id, [{ component_sku_id: component.id, qty_base: 2 }]);

    const order = await produce(bomId, 2); // needs 4, has 0; cost_reference 5 → shortfall @5
    expect(order.status).toBe(201);
    expect(order.body.input_cost).toBe(20);
    expect(originLevel(component.id, 'NO_INVOICE')).toEqual({ qty: -4, value: -20 });
    expect(originLevel(component.id, 'INVOICE')).toEqual({ qty: 0, value: 0 });
    expect(originLevel(output.id, 'NO_INVOICE')).toEqual({ qty: 2, value: 20 });
    expect(originLevel(output.id, 'INVOICE')).toEqual({ qty: 0, value: 0 });
  });

  it('falls back to consumed quantity when aggregate consumed value is zero', async () => {
    const component = await product('Composant zéro', 'SKU-T29-ZERO', 0);
    const output = await product('Sortie zéro', 'SKU-T29-OUT-Z');
    recordStockMove(getDb(), { skuId: component.id, qtyBase: 3, unitCost: 0, moveType: 'OPENING', stockOrigin: 'INVOICE' });
    recordStockMove(getDb(), { skuId: component.id, qtyBase: 3, unitCost: 0, moveType: 'OPENING', stockOrigin: 'NO_INVOICE' });
    const bomId = await makeBom(output.id, [{ component_sku_id: component.id, qty_base: 2 }]);

    const order = await produce(bomId, 3); // needs 6 (3+3), value 0 → quantity basis 50/50
    expect(order.status).toBe(201);
    expect(order.body.input_cost).toBe(0);
    expect(originLevel(output.id, 'INVOICE')).toEqual({ qty: 1.5, value: 0 });
    expect(originLevel(output.id, 'NO_INVOICE')).toEqual({ qty: 1.5, value: 0 });
  });

  it('reverses a production order restoring the exact origin split, once only', async () => {
    const component = await product('Composant réversible', 'SKU-T29-REV');
    const output = await product('Sortie réversible', 'SKU-T29-OUT-R');
    recordStockMove(getDb(), { skuId: component.id, qtyBase: 3, unitCost: 3, moveType: 'OPENING', stockOrigin: 'INVOICE' });
    recordStockMove(getDb(), { skuId: component.id, qtyBase: 3, unitCost: 2, moveType: 'OPENING', stockOrigin: 'NO_INVOICE' });
    const bomId = await makeBom(output.id, [{ component_sku_id: component.id, qty_base: 2 }]);

    const order = await produce(bomId, 3);
    expect(order.status).toBe(201);
    expect(originLevel(output.id, 'INVOICE').qty).toBe(1.8);

    const reversed = await request(app).post(`/api/production/batches/${order.body.id}/reverse`).send({});
    expect(reversed.status).toBe(200);
    expect(reversed.body.status).toBe('CANCELLED');
    expect(originLevel(component.id, 'INVOICE')).toEqual({ qty: 3, value: 9 });
    expect(originLevel(component.id, 'NO_INVOICE')).toEqual({ qty: 3, value: 6 });
    expect(originLevel(output.id, 'INVOICE')).toEqual({ qty: 0, value: 0 });
    expect(originLevel(output.id, 'NO_INVOICE')).toEqual({ qty: 0, value: 0 });

    const again = await request(app).post(`/api/production/batches/${order.body.id}/reverse`).send({});
    expect(again.status).toBe(409);
  });

  it('keeps the legacy single-pool behaviour when fiscal origin mode is off', async () => {
    getDb().prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('fiscal_origin_mode', 'LEGACY')").run();
    const component = await product('Composant legacy', 'SKU-T29-LEG');
    const output = await product('Sortie legacy', 'SKU-T29-OUT-LEG');
    recordStockMove(getDb(), { skuId: component.id, qtyBase: 10, unitCost: 2, moveType: 'OPENING', stockOrigin: 'NO_INVOICE' });
    const bomId = await makeBom(output.id, [{ component_sku_id: component.id, qty_base: 2 }]);

    const order = await produce(bomId, 2);
    expect(order.status).toBe(201);
    // Legacy: consumption defaults to the invoiced pool (goes negative there).
    expect(originLevel(component.id, 'INVOICE').qty).toBe(-4);
    expect(originLevel(component.id, 'NO_INVOICE').qty).toBe(10);
    expect(originLevel(output.id, 'INVOICE').qty).toBe(2);
  });
});

import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { getSkuStock, recordStockMove } from './stockLedgerService.js';

async function product(name: string, code: string, skuOverrides: Record<string, any> = {}) {
  const res = await request(app).post('/api/catalog-v2/products').send({
    name,
    item_type: 'SIMPLE',
    skus: [{ code, base_uom: 'pc', retail_price: 10, wholesale_price: 8, cost_reference: 5, ...skuOverrides }]
  });
  expect(res.status).toBe(201);
  return res.body.skus[0];
}

describe('inventory v2 production', () => {
  beforeEach(() => resetTestDb());

  it('consumes components and creates output stock', async () => {
    const component = await product('Component', 'SKU-PROD-COMP');
    const output = await product('Output', 'SKU-PROD-OUT');
    recordStockMove(getDb(), { skuId: component.id, qtyBase: 10, unitCost: 2, moveType: 'OPENING' });

    const bom = await request(app).post('/api/production/boms').send({
      output_sku_id: output.id,
      output_qty: 1,
      lines: [{ component_sku_id: component.id, qty_base: 2 }]
    });
    expect(bom.status).toBe(201);
    expect(bom.body.lines).toHaveLength(1);

    const order = await request(app).post('/api/production/batches').send({
      bom_id: bom.body.id,
      qty_planned: 3
    });
    expect(order.status).toBe(201);
    expect(order.body.qty_produced).toBe(3);
    expect(getSkuStock(getDb(), component.id)).toBe(4);
    expect(getSkuStock(getDb(), output.id)).toBe(3);
    const rows: any = getDb().prepare('SELECT COUNT(*) AS c FROM production_orders WHERE id = ?').get(order.body.id);
    expect(rows.c).toBe(1);
  });
});

describe('production input cost fallback (T28)', () => {
  async function makeBom(componentIds: string[], outputId: string) {
    const bom = await request(app).post('/api/production/boms').send({
      output_sku_id: outputId,
      output_qty: 1,
      lines: componentIds.map(id => ({ component_sku_id: id, qty_base: 2 }))
    });
    expect(bom.status).toBe(201);
    return bom.body.id as string;
  }

  function orderRow(id: string): any {
    return getDb().prepare('SELECT * FROM production_orders WHERE id = ?').get(id);
  }
  function levelOf(skuId: string): any {
    return getDb().prepare('SELECT COALESCE(SUM(qty),0) AS qty, COALESCE(SUM(value),0) AS value FROM stock_levels WHERE sku_id = ?').get(skuId);
  }
  function consumeMoves(orderId: string): any[] {
    return getDb().prepare(`
      SELECT * FROM stock_moves WHERE source_type = 'PRODUCTION_ORDER' AND source_id = ? AND move_type = 'PRODUCTION_CONSUME'
      ORDER BY rowid
    `).all(orderId) as any[];
  }

  it('values output from cost_reference when there is no stock, and the ledger consumes at that cost', async () => {
    const component = await product('Composant réf', 'SKU-T28-COMP');
    const output = await product('Sortie réf', 'SKU-T28-OUT');
    const bomId = await makeBom([component.id], output.id);

    const order = await request(app).post('/api/production/batches').send({ bom_id: bomId, qty_planned: 3 });
    expect(order.status).toBe(201);
    expect(order.body.input_cost).toBe(30); // 3 × 2 × 5.000
    expect(order.body.input_cost_source).toBe('COST_REFERENCE');
    expect(order.body.input_cost_details[0]).toMatchObject({ source: 'COST_REFERENCE', unit_cost: 5 });

    const row = orderRow(order.body.id);
    expect(row.input_cost).toBe(30);
    expect(row.input_cost_source).toBe('COST_REFERENCE');

    const moves = consumeMoves(order.body.id);
    expect(moves).toHaveLength(1);
    expect(moves[0].total_cost).toBe(-30);
    expect(order.body.input_cost).toBe(-moves[0].total_cost);
    expect(levelOf(output.id).value).toBe(30);
  });

  it('prefers the last known average over cost_reference when the pool is empty', async () => {
    const component = await product('Composant moy', 'SKU-T28-MOY');
    const output = await product('Sortie moy', 'SKU-T28-OUT2');
    recordStockMove(getDb(), { skuId: component.id, qtyBase: 10, unitCost: 2, moveType: 'OPENING' });
    recordStockMove(getDb(), { skuId: component.id, qtyBase: -10, unitCost: 999, moveType: 'SALE' });
    expect(levelOf(component.id).qty).toBe(0);

    const bomId = await makeBom([component.id], output.id);
    const order = await request(app).post('/api/production/batches').send({ bom_id: bomId, qty_planned: 2 });
    expect(order.status).toBe(201);
    expect(order.body.input_cost).toBe(8); // 2 × 2 × 2.000 (last known), not 5.000 reference
    expect(order.body.input_cost_source).toBe('LAST_KNOWN_AVERAGE');
    expect(order.body.input_cost_details[0].source_date).toBeTruthy();
  });

  it('uses the last purchase cost per base unit (with conversion) when the last known average is stale', async () => {
    const db = getDb();
    const component = await product('Composant achat', 'SKU-T28-ACHAT');
    const output = await product('Sortie achat', 'SKU-T28-OUT3');
    recordStockMove(db, { skuId: component.id, qtyBase: 5, unitCost: 2, moveType: 'OPENING' });
    recordStockMove(db, { skuId: component.id, qtyBase: -5, unitCost: 2, moveType: 'SALE' });
    db.prepare("UPDATE stock_moves SET created_at = '2024-01-01T00:00:00.000Z' WHERE sku_id = ?").run(component.id);

    const t = new Date().toISOString();
    db.prepare(`INSERT INTO suppliers (id, name, created_at, updated_at) VALUES ('sup-t28', 'Fournisseur T28', ?, ?)`).run(t, t);
    db.prepare(`
      INSERT INTO purchases (id, purchase_number, supplier_id, date, total_amount, payment_status, created_at)
      VALUES ('pur-t28', 'PUR-T28', 'sup-t28', ?, 120, 'PAID', ?)
    `).run(t, t);
    // 1 carton entered at 120.000, 12 base units → 10.000 per base unit.
    db.prepare(`
      INSERT INTO purchase_items (id, purchase_id, sku_id, quantity, qty_entered, qty_base, unit_cost, total_cost)
      VALUES ('pi-t28', 'pur-t28', ?, 1, 1, 12, 120, 120)
    `).run(component.id);

    const bomId = await makeBom([component.id], output.id);
    const order = await request(app).post('/api/production/batches').send({ bom_id: bomId, qty_planned: 1 });
    expect(order.status).toBe(201);
    expect(order.body.input_cost).toBe(20); // 1 × 2 × 10.000
    expect(order.body.input_cost_source).toBe('LAST_PURCHASE_COST');
    expect(order.body.input_cost_details[0].conversion).toMatchObject({ qty_entered: 1, qty_base: 12 });
  });

  it('ignores stale sources and falls back to cost_reference', async () => {
    const db = getDb();
    const component = await product('Composant périmé', 'SKU-T28-STALE');
    const output = await product('Sortie périmée', 'SKU-T28-OUT4');
    recordStockMove(db, { skuId: component.id, qtyBase: 5, unitCost: 2, moveType: 'OPENING' });
    recordStockMove(db, { skuId: component.id, qtyBase: -5, unitCost: 2, moveType: 'SALE' });
    db.prepare("UPDATE stock_moves SET created_at = '2024-01-01T00:00:00.000Z' WHERE sku_id = ?").run(component.id);

    const bomId = await makeBom([component.id], output.id);
    const order = await request(app).post('/api/production/batches').send({ bom_id: bomId, qty_planned: 1 });
    expect(order.status).toBe(201);
    expect(order.body.input_cost).toBe(10); // 1 × 2 × 5.000 reference
    expect(order.body.input_cost_source).toBe('COST_REFERENCE');
  });

  it('allows the batch with no cost anywhere but flags it CRITICAL as unvalued', async () => {
    const component = await product('Composant zéro', 'SKU-T28-ZERO', { cost_reference: 0 });
    const output = await product('Sortie zéro', 'SKU-T28-OUT5');
    const bomId = await makeBom([component.id], output.id);

    const order = await request(app).post('/api/production/batches').send({ bom_id: bomId, qty_planned: 2 });
    expect(order.status).toBe(201);
    expect(order.body.input_cost).toBe(0);
    expect(order.body.input_cost_source).toBe('NONE');

    const row = orderRow(order.body.id);
    expect(row.input_cost_source).toBe('NONE');
    const flag: any = getDb().prepare(`
      SELECT severity, exception_type, metadata_json FROM audit_log
      WHERE entity_type = 'PRODUCTION_ORDER' AND entity_id = ? AND exception_type = 'PRODUCTION_COST_MISSING'
    `).get(order.body.id);
    expect(flag.severity).toBe('CRITICAL');
    expect(JSON.parse(flag.metadata_json).component_sku_id).toBe(component.id);
    expect(levelOf(output.id).value).toBe(0);
  });

  it('falls back when stocked value is zero (mixed zero-cost stock), ledger consumes at fallback', async () => {
    const component = await product('Composant mixte', 'SKU-T28-MIX');
    const output = await product('Sortie mixte', 'SKU-T28-OUT6');
    recordStockMove(getDb(), { skuId: component.id, qtyBase: 10, unitCost: 0, moveType: 'OPENING' });
    expect(levelOf(component.id)).toMatchObject({ qty: 10, value: 0 });

    const bomId = await makeBom([component.id], output.id);
    const order = await request(app).post('/api/production/batches').send({ bom_id: bomId, qty_planned: 1 });
    expect(order.status).toBe(201);
    // Pool average is 0 → last known average is also 0 (skipped) → reference 5.000.
    expect(order.body.input_cost).toBe(10);
    expect(order.body.input_cost_source).toBe('COST_REFERENCE');
    const moves = consumeMoves(order.body.id);
    expect(moves[0].total_cost).toBe(-10);
  });

  it('records MIXED when one component is stocked and another falls back, preview agrees', async () => {
    const stocked = await product('Composant stocké', 'SKU-T28-STK');
    const bare = await product('Composant nu', 'SKU-T28-NU');
    const output = await product('Sortie mixte2', 'SKU-T28-OUT7');
    recordStockMove(getDb(), { skuId: stocked.id, qtyBase: 10, unitCost: 3, moveType: 'OPENING' });
    const bomId = await makeBom([stocked.id, bare.id], output.id);

    const preview = await request(app).post('/api/production/cost-preview').send({ bom_id: bomId, qty_planned: 1 });
    expect(preview.status).toBe(200);
    const byCode = Object.fromEntries(preview.body.lines.map((l: any) => [l.code, l]));
    expect(byCode[stocked.code].source).toBe('POOL_AVERAGE');
    expect(byCode[bare.code].source).toBe('COST_REFERENCE');
    expect(preview.body.input_cost).toBe(16); // 2×3 + 2×5

    const order = await request(app).post('/api/production/batches').send({ bom_id: bomId, qty_planned: 1 });
    expect(order.status).toBe(201);
    expect(order.body.input_cost).toBe(16);
    expect(order.body.input_cost_source).toBe('MIXED');
    expect(order.body.input_cost_details).toHaveLength(2);
  });
});

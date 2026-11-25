import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, resetTestDb, getDb } from '../../tests/testApp.js';
import { skuStock } from '../../tests/fixtures/catalogV2.js';

async function material(code: string, unit: string, cost: number, stock: number) {
  const res = await request(app).post('/api/catalog-v2/products').send({
    name: code,
    item_type: 'SIMPLE',
    stock_role: 'RAW_MATERIAL',
    skus: [{ code, base_uom: unit, is_sellable: false, cost_reference: cost, retail_price: 0 }]
  });
  expect(res.status).toBe(201);
  const skuId = res.body.skus[0].id;
  if (stock !== 0) {
    const move = await request(app).post('/api/catalog-v2/stock/move').send({
      sku_id: skuId, qty_base: stock, unit_cost: cost, move_type: 'OPENING'
    });
    expect(move.status).toBe(201);
  }
  return skuId;
}

async function output(code: string, label = '2L', baseUom = 'pc') {
  const res = await request(app).post('/api/catalog-v2/products').send({
    name: `Produit ${label}`,
    item_type: 'SIMPLE',
    stock_role: 'FINISHED',
    skus: [{ code, base_uom: baseUom, variant_label: label, retail_price: 15, wholesale_price: 12 }]
  });
  expect(res.status).toBe(201);
  return res.body.skus[0].id;
}

async function bom(outputSkuId: string, lines: Array<{ component_sku_id: string; qty_base: number; loss_pct?: number }>, version = 1) {
  return request(app).post('/api/production/boms').send({
    output_sku_id: outputSkuId, output_qty: 1, version, lines
  });
}

describe('Production orders on BOM (v2)', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('runs a batch, scales components and updates stock and cost', async () => {
    const chem = await material('CHEM-1', 'kg', 0.8, 100);
    const bottle = await material('BOTTLE-1', 'pc', 0.35, 50);
    const out = await output('OUT-15L', '1.5L', 'L');
    const created = await bom(out, [
      { component_sku_id: chem, qty_base: 1.5 },
      { component_sku_id: bottle, qty_base: 1 }
    ]);
    expect(created.status).toBe(201);

    const produced = await request(app).post('/api/production/batches').send({
      bom_id: created.body.id, qty_planned: 10
    });
    expect(produced.status).toBe(201);
    expect(produced.body.qty_produced).toBe(10);
    expect(produced.body.input_cost).toBe(15.5);

    expect(skuStock(getDb(), chem)).toBe(85);
    expect(skuStock(getDb(), bottle)).toBe(40);
    expect(skuStock(getDb(), out)).toBe(10);
    const level: any = getDb().prepare('SELECT qty, value FROM stock_levels WHERE sku_id = ?').get(out);
    expect(level.value).toBe(15.5);
  });

  it('affects only the targeted size, not the other SKUs', async () => {
    const chem = await material('CHEM-2', 'kg', 1, 100);
    const oneL = await output('OUT-1L', '1L', 'L');
    const twoL = await output('OUT-2L', '2L', 'L');
    const bom1 = await bom(oneL, [{ component_sku_id: chem, qty_base: 1 }]);
    const bom2 = await bom(twoL, [{ component_sku_id: chem, qty_base: 2 }]);
    expect(bom1.status).toBe(201);
    expect(bom2.status).toBe(201);

    const produced = await request(app).post('/api/production/batches').send({
      bom_id: bom2.body.id, qty_planned: 20
    });
    expect(produced.status).toBe(201);
    expect(skuStock(getDb(), twoL)).toBe(20);
    expect(skuStock(getDb(), oneL)).toBe(0);
    expect(skuStock(getDb(), chem)).toBe(60);
  });

  it('allows production with insufficient component stock and records negative stock', async () => {
    const chem = await material('CHEM-NEG', 'kg', 2, 1);
    const out = await output('OUT-NEG', '1L', 'L');
    const created = await bom(out, [{ component_sku_id: chem, qty_base: 2 }]);
    const produced = await request(app).post('/api/production/batches').send({
      bom_id: created.body.id, qty_planned: 1
    });
    expect(produced.status).toBe(201);
    expect(skuStock(getDb(), chem)).toBe(-1);
    expect(skuStock(getDb(), out)).toBe(1);
  });

  it('rejects unknown output and component SKUs', async () => {
    const chem = await material('CHEM-4', 'kg', 1, 10);
    expect((await bom('ghost-output', [{ component_sku_id: chem, qty_base: 1 }])).status).toBe(404);
    const out = await output('OUT-4');
    expect((await bom(out, [{ component_sku_id: 'ghost-component', qty_base: 1 }])).status).toBe(404);
    expect((await bom(out, [])).status).toBe(400);
  });

  it('returns batch detail with output and consumed moves', async () => {
    const chem = await material('CHEM-5', 'kg', 2, 10);
    const out = await output('OUT-5');
    const created = await bom(out, [{ component_sku_id: chem, qty_base: 1 }]);
    const produced = await request(app).post('/api/production/batches').send({
      bom_id: created.body.id, qty_planned: 3
    });
    expect(produced.status).toBe(201);

    const detail = await request(app).get(`/api/production/batches/${produced.body.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.output_sku_code).toBe('OUT-5');
    expect(detail.body.qty_produced).toBe(3);
    expect(detail.body.moves).toHaveLength(2);
    const types = detail.body.moves.map((m: any) => m.move_type).sort();
    expect(types).toEqual(['PRODUCTION_CONSUME', 'PRODUCTION_OUTPUT']);
  });

  it('produces 20 x 2L with scaled chemical and packaging quantities', async () => {
    const chem = await material('CHEM-6', 'kg', 1.2, 500);
    const bottle = await material('BOTTLE-6', 'pc', 0.5, 100);
    const out = await output('OUT-6', '2L', 'L');
    const created = await bom(out, [
      { component_sku_id: chem, qty_base: 4 },
      { component_sku_id: bottle, qty_base: 1 }
    ]);
    const produced = await request(app).post('/api/production/batches').send({
      bom_id: created.body.id, qty_planned: 20
    });
    expect(produced.status).toBe(201);
    expect(produced.body.input_cost).toBe(106); // 80*1.2 + 20*0.5
    expect(skuStock(getDb(), chem)).toBe(420);
    expect(skuStock(getDb(), bottle)).toBe(80);
  });

  it('covers the four production error paths', async () => {
    const chem = await material('CHEM-7', 'kg', 1, 10);
    const out = await output('OUT-7');
    const created = await bom(out, [{ component_sku_id: chem, qty_base: 1 }]);

    expect((await request(app).post('/api/production/batches').send({ bom_id: created.body.id, qty_planned: 0 })).status).toBe(400);
    expect((await request(app).post('/api/production/batches').send({ bom_id: created.body.id, qty_planned: -5 })).status).toBe(400);
    expect((await request(app).post('/api/production/batches').send({ bom_id: 'ghost-bom', qty_planned: 1 })).status).toBe(404);
    const duplicate = await request(app).post('/api/production/boms').send({
      output_sku_id: out, output_qty: 1, version: 1,
      lines: [{ component_sku_id: chem, qty_base: 1 }]
    });
    expect(duplicate.status).toBe(409);
  });

  it('rejects duplicate components and invalid loss percentages', async () => {
    const chem = await material('CHEM-8', 'kg', 1, 10);
    const out = await output('OUT-8');
    expect((await bom(out, [
      { component_sku_id: chem, qty_base: 1 },
      { component_sku_id: chem, qty_base: 1 }
    ])).status).toBe(409);
    expect((await bom(out, [{ component_sku_id: chem, qty_base: 1, loss_pct: 100 }])).status).toBe(400);
  });

  it('returns a generic error without SQL text for an unknown batch', async () => {
    const res = await request(app).get('/api/production/batches/not-a-batch');
    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/introuvable/i);
    expect(res.body.error).not.toMatch(/SQLITE|no such table|no such column/i);
  });

  it('allows packaging components to go negative during production', async () => {
    const bottle = await material('BOTTLE-10', 'pc', 0.35, 0);
    const out = await output('OUT-10');
    const created = await bom(out, [{ component_sku_id: bottle, qty_base: 1 }]);
    const produced = await request(app).post('/api/production/batches').send({
      bom_id: created.body.id, qty_planned: 1
    });
    expect(produced.status).toBe(201);
    expect(skuStock(getDb(), bottle)).toBe(-1);
    expect(skuStock(getDb(), out)).toBe(1);
  });

  it('returns the batch history with output unit and BOM version', async () => {
    const chem = await material('CHEM-11', 'kg', 1, 10);
    const out = await output('OUT-11', '2L', 'L');
    const created = await bom(out, [{ component_sku_id: chem, qty_base: 2 }], 3);
    const produced = await request(app).post('/api/production/batches').send({
      bom_id: created.body.id, qty_planned: 5
    });
    expect(produced.status).toBe(201);

    const history = await request(app).get('/api/production/batches');
    expect(history.status).toBe(200);
    const row = history.body.find((b: any) => b.id === produced.body.id);
    expect(row).toBeDefined();
    expect(row.bom_version).toBe(3);
    expect(row.output_base_uom).toBe('L');
    expect(row.output_variant_label).toBe('2L');
    expect(row.qty_planned).toBe(5);
  });
});

import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, resetTestDb, getDb } from '../../tests/testApp.js';
import { seedSku, skuStock } from '../../tests/fixtures/catalogV2.js';

async function createMaterial(code: string, name: string, unit: string, cost: number, stock: number) {
  const res = await request(app).post('/api/catalog-v2/products').send({
    name,
    item_type: 'SIMPLE',
    stock_role: 'RAW_MATERIAL',
    skus: [{
      code,
      base_uom: unit,
      is_sellable: false,
      cost_reference: cost,
      retail_price: 0,
      wholesale_price: 0
    }]
  });
  expect(res.status).toBe(201);
  const skuId = res.body.skus[0].id;
  if (stock > 0) {
    const move = await request(app).post('/api/catalog-v2/stock/move').send({
      sku_id: skuId, qty_base: stock, unit_cost: cost, move_type: 'OPENING'
    });
    expect(move.status).toBe(201);
  }
  return { product: res.body, sku: res.body.skus[0], skuId };
}

async function createOutput() {
  seedSku(getDb(), {
    skuId: 'sku-pack-output',
    productName: 'Liquide Vaisselle 1.5L',
    variantLabel: '1.5L',
    baseUom: 'pc',
    retailPrice: 5,
    stockQty: 0,
    stockCost: 0
  });
  return 'sku-pack-output';
}

describe('BOM packaging components and production cost', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('creates a BOM with chemical and packaging components and lists them', async () => {
    const chem = await createMaterial('SKU-CHEM', 'Chemical Detergent', 'kg', 0.8, 100);
    const bottle = await createMaterial('SKU-BOTTLE', 'Bouteille 1.5L', 'pc', 0.35, 50);
    const output = await createOutput();

    const bom = await request(app).post('/api/production/boms').send({
      output_sku_id: output,
      output_qty: 1,
      lines: [
        { component_sku_id: chem.skuId, qty_base: 1.5 },
        { component_sku_id: bottle.skuId, qty_base: 1 }
      ]
    });
    expect(bom.status).toBe(201);
    expect(bom.body.lines).toHaveLength(2);
    const codes = bom.body.lines.map((l: any) => l.code).sort();
    expect(codes).toEqual(['SKU-BOTTLE', 'SKU-CHEM']);

    const fetched = await request(app).get(`/api/production/boms/${bom.body.id}`);
    expect(fetched.status).toBe(200);
    expect(fetched.body.lines).toHaveLength(2);
  });

  it('rejects a BOM without components', async () => {
    const output = await createOutput();
    const res = await request(app).post('/api/production/boms').send({
      output_sku_id: output, output_qty: 1, lines: []
    });
    expect(res.status).toBe(400);
  });

  it('rejects an unknown component SKU', async () => {
    const output = await createOutput();
    const res = await request(app).post('/api/production/boms').send({
      output_sku_id: output,
      output_qty: 1,
      lines: [{ component_sku_id: 'ghost-sku', qty_base: 1 }]
    });
    expect(res.status).toBe(404);
  });

  it('rejects a zero or negative component quantity', async () => {
    const chem = await createMaterial('SKU-CHEM-QTY', 'Chemical', 'kg', 1, 10);
    const output = await createOutput();
    const zero = await request(app).post('/api/production/boms').send({
      output_sku_id: output,
      output_qty: 1,
      lines: [{ component_sku_id: chem.skuId, qty_base: 0 }]
    });
    expect(zero.status).toBe(400);
    const negative = await request(app).post('/api/production/boms').send({
      output_sku_id: output,
      output_qty: 1,
      lines: [{ component_sku_id: chem.skuId, qty_base: -1 }]
    });
    expect(negative.status).toBe(400);
  });

  it('rejects the same component twice in one BOM', async () => {
    const chem = await createMaterial('SKU-CHEM-DUP', 'Chemical', 'kg', 1, 10);
    const output = await createOutput();
    const res = await request(app).post('/api/production/boms').send({
      output_sku_id: output,
      output_qty: 1,
      lines: [
        { component_sku_id: chem.skuId, qty_base: 1 },
        { component_sku_id: chem.skuId, qty_base: 2 }
      ]
    });
    expect(res.status).toBe(409);
  });

  it('accepts a packaging-role raw material as a BOM component', async () => {
    const bottle = await createMaterial('SKU-PKG-ROLE', 'Flacon 1L', 'pc', 0.35, 50);
    getDb().prepare("UPDATE raw_materials SET packaging_role = 'BOTTLE' WHERE id = ?").run('missing');
    const output = await createOutput();
    const res = await request(app).post('/api/production/boms').send({
      output_sku_id: output,
      output_qty: 1,
      lines: [{ component_sku_id: bottle.skuId, qty_base: 1 }]
    });
    expect(res.status).toBe(201);
  });

  it('keeps versions side by side for the same output SKU', async () => {
    const chem = await createMaterial('SKU-CHEM-VER', 'Chemical', 'kg', 1, 10);
    const output = await createOutput();
    const v1 = await request(app).post('/api/production/boms').send({
      output_sku_id: output, output_qty: 1, version: 1,
      lines: [{ component_sku_id: chem.skuId, qty_base: 1 }]
    });
    expect(v1.status).toBe(201);
    const v2 = await request(app).post('/api/production/boms').send({
      output_sku_id: output, output_qty: 1, version: 2,
      lines: [{ component_sku_id: chem.skuId, qty_base: 1.2 }]
    });
    expect(v2.status).toBe(201);

    const duplicate = await request(app).post('/api/production/boms').send({
      output_sku_id: output, output_qty: 1, version: 2,
      lines: [{ component_sku_id: chem.skuId, qty_base: 1 }]
    });
    expect(duplicate.status).toBe(409);

    const list = await request(app).get('/api/production/boms');
    expect(list.status).toBe(200);
    expect(list.body.filter((b: any) => b.output_sku_id === output)).toHaveLength(2);
  });

  it('produces output consuming chemical and packaging at their weighted cost', async () => {
    const chem = await createMaterial('SKU-COST-CHEM', 'Chemical', 'kg', 2, 100);
    const bottle = await createMaterial('SKU-COST-BOTTLE', 'Bottle', 'pc', 1, 100);
    const output = await createOutput();
    const bom = await request(app).post('/api/production/boms').send({
      output_sku_id: output,
      output_qty: 1,
      lines: [
        { component_sku_id: chem.skuId, qty_base: 2 },
        { component_sku_id: bottle.skuId, qty_base: 1 }
      ]
    });
    expect(bom.status).toBe(201);

    const produced = await request(app).post('/api/production/batches').send({
      bom_id: bom.body.id, qty_planned: 10
    });
    expect(produced.status).toBe(201);
    expect(produced.body.input_cost).toBe(50); // 10 * (2*2 + 1*1)

    expect(skuStock(getDb(), chem.skuId)).toBe(80);
    expect(skuStock(getDb(), bottle.skuId)).toBe(90);
    expect(skuStock(getDb(), output)).toBe(10);
    const level: any = getDb().prepare('SELECT qty, value FROM stock_levels WHERE sku_id = ?').get(output);
    expect(level.qty).toBe(10);
    expect(level.value).toBe(50);
  });

  it('rejects production for an output SKU that does not track stock', async () => {
    const chem = await createMaterial('SKU-CHEM-SERVICE', 'Chemical', 'kg', 1, 10);
    const outputProduct = await request(app).post('/api/catalog-v2/products').send({
      name: 'Service Output',
      item_type: 'SERVICE',
      skus: [{ code: 'SKU-SERVICE-OUT', base_uom: 'pc', retail_price: 0 }]
    });
    expect(outputProduct.status).toBe(201);
    // A SERVICE SKU is created with track_stock=0; BOM creation still requires a real sku.
    const output = outputProduct.body.skus[0].id;
    const bom = await request(app).post('/api/production/boms').send({
      output_sku_id: output,
      output_qty: 1,
      lines: [{ component_sku_id: chem.skuId, qty_base: 1 }]
    });
    expect(bom.status).toBe(201);
    const produced = await request(app).post('/api/production/batches').send({
      bom_id: bom.body.id, qty_planned: 1
    });
    expect(produced.status).toBe(400);
  });
});

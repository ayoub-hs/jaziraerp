import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, resetTestDb, getDb } from '../../tests/testApp.js';
import { seedSku, skuStock } from '../../tests/fixtures/catalogV2.js';

async function material(code: string, unit: string, stock: number, cost: number) {
  seedSku(getDb(), {
    skuId: code,
    productName: code,
    baseUom: unit,
    stockQty: stock,
    stockCost: cost,
    isSellable: false
  });
  return code;
}

async function output(code: string) {
  seedSku(getDb(), { skuId: code, productName: code, stockQty: 0, stockCost: 0, retailPrice: 10 });
  return code;
}

describe('BOM recipes on SKU components', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('creates a BOM linking multiple material and packaging components with quantities', async () => {
    const water = await material('mat-water', 'L', 1000, 0.1);
    const surfactant = await material('mat-surfactant', 'kg', 100, 6.5);
    const bottle = await material('mat-bottle', 'pc', 500, 0.4);
    const out = await output('sku-recipe-out');

    const res = await request(app).post('/api/production/boms').send({
      output_sku_id: out,
      output_qty: 100,
      lines: [
        { component_sku_id: water, qty_base: 85 },
        { component_sku_id: surfactant, qty_base: 15 },
        { component_sku_id: bottle, qty_base: 100 }
      ]
    });
    expect(res.status).toBe(201);
    expect(res.body.lines).toHaveLength(3);
    expect(res.body.output_sku_id).toBe(out);
    expect(res.body.output_qty).toBe(100);
  });

  it('updates the BOM cost when a component purchase price changes', async () => {
    const chemical = await material('mat-cost-chem', 'kg', 100, 5);
    const out = await output('sku-cost-out');
    const bom = await request(app).post('/api/production/boms').send({
      output_sku_id: out, output_qty: 1, lines: [{ component_sku_id: chemical, qty_base: 1 }]
    });
    expect(bom.status).toBe(201);
    const before = await request(app).post('/api/production/cost-preview').send({ bom_id: bom.body.id, qty_planned: 1 });
    expect(before.body.input_cost).toBe(5);

    const supplier = await request(app).post('/api/suppliers').send({ name: 'Cost Supplier' });
    const purchase = await request(app).post('/api/purchases').send({
      supplier_id: supplier.body.id,
      payment_status: 'PAID',
      items: [{ item_type: 'RESALE_PRODUCT', sku_id: chemical, quantity: 100, unit_cost: 7 }]
    });
    expect(purchase.status).toBe(201);

    const after = await request(app).post('/api/production/cost-preview').send({ bom_id: bom.body.id, qty_planned: 1 });
    expect(after.body.input_cost).toBe(6);
  });

  it('calculates scaled production requirements and proportional costs', async () => {
    const chemical = await material('mat-scale-chem', 'kg', 1000, 0.5);
    const bottle = await material('mat-scale-bottle', 'pc', 1000, 0.2);
    const out = await output('sku-scale-out');
    const bom = await request(app).post('/api/production/boms').send({
      output_sku_id: out,
      output_qty: 100,
      lines: [
        { component_sku_id: chemical, qty_base: 100 },
        { component_sku_id: bottle, qty_base: 100 }
      ]
    });
    expect(bom.status).toBe(201);

    const preview = await request(app).post('/api/production/cost-preview').send({
      bom_id: bom.body.id, qty_planned: 250
    });
    expect(preview.status).toBe(200);
    // 250 units need 250 kg and 250 bottles: 125 + 50 = 175 DT.
    expect(preview.body.input_cost).toBe(175);

    const produced = await request(app).post('/api/production/batches').send({
      bom_id: bom.body.id, qty_planned: 250
    });
    expect(produced.status).toBe(201);
    expect(skuStock(getDb(), chemical)).toBe(750);
    expect(skuStock(getDb(), bottle)).toBe(750);
    expect(skuStock(getDb(), out)).toBe(250);
  });
});

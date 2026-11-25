import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, resetTestDb, getDb } from '../../tests/testApp.js';
import { seedSku, skuStock } from '../../tests/fixtures/catalogV2.js';

async function makeBomWithComponents() {
  const db = getDb();
  seedSku(db, {
    skuId: 'sku-bc-chem',
    productName: 'Chemical',
    baseUom: 'kg',
    stockQty: 100,
    stockCost: 2
  });
  seedSku(db, {
    skuId: 'sku-bc-bottle',
    productName: 'Bottle',
    stockQty: 100,
    stockCost: 1
  });
  seedSku(db, {
    skuId: 'sku-bc-output',
    productName: 'Output',
    retailPrice: 15,
    stockQty: 0,
    stockCost: 0
  });
  const bom = await request(app).post('/api/production/boms').send({
    output_sku_id: 'sku-bc-output',
    output_qty: 1,
    lines: [
      { component_sku_id: 'sku-bc-chem', qty_base: 2 },
      { component_sku_id: 'sku-bc-bottle', qty_base: 1 }
    ]
  });
  expect(bom.status).toBe(201);
  return bom.body.id;
}

describe('Bulk price updates and production cost preview', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('previews bulk retail and wholesale prices without changing the SKUs', async () => {
    seedSku(getDb(), { skuId: 'sku-price-a', productName: 'A', retailPrice: 10, wholesalePrice: 8, stockQty: 1, stockCost: 5 });
    seedSku(getDb(), { skuId: 'sku-price-b', productName: 'B', retailPrice: 20, wholesalePrice: 16, stockQty: 1, stockCost: 5 });

    const res = await request(app).post('/api/catalog-v2/bulk-price/preview').send({
      sku_ids: ['sku-price-a', 'sku-price-b'],
      retail_price: 12,
      wholesale_price: 9
    });
    expect(res.status).toBe(200);
    expect(res.body.count).toBe(2);
    expect(res.body.retail_price).toBe(12);
    expect(res.body.rows).toHaveLength(2);
    expect(res.body.rows[0].retail_price).toBe(10);
    const sku: any = getDb().prepare('SELECT retail_price FROM skus WHERE id = ?').get('sku-price-a');
    expect(sku.retail_price).toBe(10);
  });

  it('rejects an empty or unknown bulk preview list', async () => {
    expect((await request(app).post('/api/catalog-v2/bulk-price/preview').send({ sku_ids: [], retail_price: 1 })).status).toBe(400);
    expect((await request(app).post('/api/catalog-v2/bulk-price/preview').send({ sku_ids: ['ghost-sku'], retail_price: 1 })).status).toBe(404);
  });

  it('applies bulk prices atomically and records price history', async () => {
    seedSku(getDb(), { skuId: 'sku-price-apply', productName: 'Apply', retailPrice: 10, wholesalePrice: 8, stockQty: 1, stockCost: 5 });
    const res = await request(app).post('/api/catalog-v2/bulk-price/apply').send({
      sku_ids: ['sku-price-apply'],
      retail_price: 12.5,
      wholesale_price: 9.5,
      reason: 'Campaign'
    });
    expect(res.status).toBe(200);
    expect(res.body.count).toBe(1);
    const sku: any = getDb().prepare('SELECT retail_price, wholesale_price FROM skus WHERE id = ?').get('sku-price-apply');
    expect(sku.retail_price).toBe(12.5);
    expect(sku.wholesale_price).toBe(9.5);
    const history: any[] = getDb().prepare('SELECT * FROM sku_price_history WHERE sku_id = ?').all('sku-price-apply');
    expect(history).toHaveLength(2);
    expect(history.map(h => h.field).sort()).toEqual(['RETAIL', 'WHOLESALE']);
  });

  it('rejects a bulk apply without any price', async () => {
    seedSku(getDb(), { skuId: 'sku-price-none', productName: 'None', stockQty: 1, stockCost: 1 });
    const res = await request(app).post('/api/catalog-v2/bulk-price/apply').send({
      sku_ids: ['sku-price-none']
    });
    expect(res.status).toBe(400);
  });

  it('previews the BOM cost from weighted-average component costs', async () => {
    const bomId = await makeBomWithComponents();
    const res = await request(app).post('/api/production/cost-preview').send({
      bom_id: bomId, qty_planned: 10
    });
    expect(res.status).toBe(200);
    expect(res.body.input_cost).toBe(50); // 10 * (2*2 + 1*1)
    expect(res.body.unit_cost).toBe(5);
    expect(res.body.lines).toHaveLength(2);
    expect(res.body.lines.find((l: any) => l.code === 'sku-bc-chem').line_cost).toBe(40);
  });

  it('reflects a new purchase cost in the BOM preview', async () => {
    const bomId = await makeBomWithComponents();
    const supplier = await request(app).post('/api/suppliers').send({ name: 'Cost Supplier' });
    const before = await request(app).post('/api/production/cost-preview').send({ bom_id: bomId, qty_planned: 10 });
    expect(before.body.input_cost).toBe(50);

    const purchase = await request(app).post('/api/purchases').send({
      supplier_id: supplier.body.id,
      payment_status: 'PAID',
      items: [{ item_type: 'RESALE_PRODUCT', sku_id: 'sku-bc-chem', quantity: 100, unit_cost: 4 }]
    });
    expect(purchase.status).toBe(201);

    const after = await request(app).post('/api/production/cost-preview').send({ bom_id: bomId, qty_planned: 10 });
    // (100*2 + 100*4) / 200 = 3 -> 10*2*3 + 10*1 = 70
    expect(after.body.input_cost).toBe(70);
  });

  it('rejects an unknown BOM or invalid production quantity in the preview', async () => {
    expect((await request(app).post('/api/production/cost-preview').send({ bom_id: 'ghost-bom', qty_planned: 1 })).status).toBe(404);
    const bomId = await makeBomWithComponents();
    expect((await request(app).post('/api/production/cost-preview').send({ bom_id: bomId, qty_planned: 0 })).status).toBe(400);
    expect((await request(app).post('/api/production/cost-preview').send({ bom_id: bomId, qty_planned: -2 })).status).toBe(400);
  });

  it('matches the preview cost when the production order runs', async () => {
    const bomId = await makeBomWithComponents();
    const preview = await request(app).post('/api/production/cost-preview').send({ bom_id: bomId, qty_planned: 10 });
    const produced = await request(app).post('/api/production/batches').send({ bom_id: bomId, qty_planned: 10 });
    expect(produced.status).toBe(201);
    expect(produced.body.input_cost).toBe(preview.body.input_cost);
    expect(skuStock(getDb(), 'sku-bc-output')).toBe(10);
  });

  it('stores the previewed unit cost on the output stock level', async () => {
    const bomId = await makeBomWithComponents();
    const preview = await request(app).post('/api/production/cost-preview').send({ bom_id: bomId, qty_planned: 10 });
    await request(app).post('/api/production/batches').send({ bom_id: bomId, qty_planned: 10 });
    const level: any = getDb().prepare('SELECT qty, value FROM stock_levels WHERE sku_id = ?').get('sku-bc-output');
    expect(level.qty).toBe(10);
    expect(level.value).toBe(preview.body.input_cost);
    const move: any = getDb().prepare("SELECT unit_cost FROM stock_moves WHERE sku_id = ? AND move_type = 'PRODUCTION_OUTPUT'").get('sku-bc-output');
    expect(move.unit_cost).toBe(preview.body.unit_cost);
  });
});

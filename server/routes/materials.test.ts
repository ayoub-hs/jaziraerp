import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, resetTestDb, getDb } from '../../tests/testApp.js';
import { skuStock } from '../../tests/fixtures/catalogV2.js';

async function createRawMaterial(body: Record<string, any>) {
  return request(app).post('/api/catalog-v2/products').send({
    item_type: 'SIMPLE',
    stock_role: 'RAW_MATERIAL',
    ...body,
    skus: [{
      code: body.code,
      base_uom: body.base_uom || 'kg',
      is_sellable: false,
      retail_price: 0,
      wholesale_price: 0,
      ...body.sku
    }]
  });
}

describe('Raw Material & Packaging SKUs (v2 HTTP Routes)', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('creates raw material and packaging SKUs with a base unit and no retail sale flag', async () => {
    const chemical = await createRawMaterial({
      name: 'Sodium Laureth Sulfate (SLES)',
      code: 'SKU-SLES',
      category_id: null,
      sku: { base_uom: 'kg', cost_reference: 4.5, min_stock: 50 }
    });
    expect(chemical.status).toBe(201);
    expect(chemical.body.stock_role).toBe('RAW_MATERIAL');
    expect(chemical.body.skus[0].is_sellable).toBe(0);
    expect(chemical.body.skus[0].base_uom).toBe('kg');
    expect(chemical.body.skus[0].cost_reference).toBe(4.5);

    const bottle = await createRawMaterial({
      name: '1L PET Bottle Transparent',
      code: 'SKU-BOTTLE-1L',
      sku: { base_uom: 'pc', cost_reference: 0.35, min_stock: 200 }
    });
    expect(bottle.status).toBe(201);
    expect(bottle.body.skus[0].base_uom).toBe('pc');

    const list = await request(app).get('/api/catalog-v2/products?active=all');
    expect(list.status).toBe(200);
    expect(list.body.filter((p: any) => p.stock_role === 'RAW_MATERIAL')).toHaveLength(2);
  });

  it('records a purchase receipt as a stock move and updates the reference cost', async () => {
    const supplier = await request(app).post('/api/suppliers').send({ name: 'Plastik Packaging Co' });
    expect(supplier.status).toBe(201);

    const material = await createRawMaterial({
      name: 'Sodium Laureth Sulfate (SLES)',
      code: 'SKU-SLES-BUY',
      sku: { base_uom: 'kg' }
    });
    expect(material.status).toBe(201);
    const skuId = material.body.skus[0].id;
    expect(skuStock(getDb(), skuId)).toBe(0);

    const purchase = await request(app).post('/api/purchases').send({
      supplier_id: supplier.body.id,
      payment_status: 'PAID',
      items: [{ item_type: 'RESALE_PRODUCT', sku_id: skuId, quantity: 200, unit_cost: 4.5 }]
    });
    expect(purchase.status).toBe(201);

    expect(skuStock(getDb(), skuId)).toBe(200);
    const sku: any = getDb().prepare('SELECT cost_reference FROM skus WHERE id = ?').get(skuId);
    expect(sku.cost_reference).toBe(4.5);
    const moves: any[] = getDb().prepare("SELECT * FROM stock_moves WHERE sku_id = ? AND move_type = 'PURCHASE'").all(skuId);
    expect(moves).toHaveLength(1);
    expect(moves[0].qty_base).toBe(200);
  });

  it('shows the weighted average cost trend across multiple purchases', async () => {
    const supplier = await request(app).post('/api/suppliers').send({ name: 'Trend Supplier' });
    const material = await createRawMaterial({
      name: 'Caustic Soda',
      code: 'SKU-CAUSTIC',
      sku: { base_uom: 'kg' }
    });
    const skuId = material.body.skus[0].id;

    for (const [qty, cost] of [[100, 5], [300, 3]] as const) {
      const purchase = await request(app).post('/api/purchases').send({
        supplier_id: supplier.body.id,
        payment_status: 'PAID',
        items: [{ item_type: 'RESALE_PRODUCT', sku_id: skuId, quantity: qty, unit_cost: cost }]
      });
      expect(purchase.status).toBe(201);
    }

    expect(skuStock(getDb(), skuId)).toBe(400);
    const level: any = getDb().prepare('SELECT qty, value FROM stock_levels WHERE sku_id = ?').get(skuId);
    expect(level.qty).toBe(400);
    // 100 * 5 + 300 * 3 = 1400 -> weighted average 3.5
    expect(level.value).toBe(1400);
    const sku: any = getDb().prepare('SELECT cost_reference FROM skus WHERE id = ?').get(skuId);
    expect(sku.cost_reference).toBe(3);
  });

  it('flags low stock when a raw material is below its minimum', async () => {
    const material = await createRawMaterial({
      name: 'Low Material',
      code: 'SKU-LOW-MAT',
      sku: { base_uom: 'kg', min_stock: 20 }
    });
    const skuId = material.body.skus[0].id;
    const move = await request(app).post('/api/catalog-v2/stock/move').send({
      sku_id: skuId, qty_base: 5, unit_cost: 1, move_type: 'OPENING'
    });
    expect(move.status).toBe(201);

    const low = await request(app).get('/api/catalog-v2/products?low_stock=true');
    expect(low.status).toBe(200);
    const product = low.body.find((p: any) => p.skus?.some((s: any) => s.id === skuId));
    expect(product).toBeDefined();
    expect(product.skus[0].is_low_stock).toBe(1);
  });
});

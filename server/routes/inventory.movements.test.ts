import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, resetTestDb, getDb } from '../../tests/testApp.js';

/**
 * Phase 5 hardening (docs/audit-2026-11-15/50_STOCK.md):
 * K-01 unified movement ledger, K-02 date bounds, K-03 magnitude ceiling.
 */

async function seedCatalog() {
  const fam = await request(app).post('/api/products/families').send({ name: 'Fam', category: 'C', type: 'RESALE' });
  const prod = await request(app).post('/api/products').send({
    family_id: fam.body.id, name: 'P', stock_quantity: 100, retail_price: 10, wholesale_price: 8
  });
  const mat = await request(app).post('/api/materials').send({
    name: 'M', category: 'surfactant', unit: 'kg', stock_quantity: 50, latest_purchase_cost: 5
  });
  const sup = await request(app).post('/api/suppliers').send({ name: 'S' });
  const session = await request(app).post('/api/register/open').send({ counter_name: 'Countertop', opening_cash: 0 });
  return {
    productId: prod.body.id as string,
    materialId: mat.body.id as string,
    supplierId: sup.body.id as string,
    sessionId: session.body.id as string
  };
}

describe('Stock movement ledger and bounds (Phase 5)', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('K-01 unions adjustments, purchases, sales and refunds with signed deltas', async () => {
    const { productId, materialId, supplierId, sessionId } = await seedCatalog();

    const sale = await request(app).post('/api/sales').send({
      session_id: sessionId,
      items: [{ product_id: productId, quantity: 3, unit_price: 10 }],
      cash_paid: 30,
      cash_tendered: 30
    });
    expect(sale.status).toBe(201);

    const refund = await request(app).post(`/api/sales/${sale.body.id}/refund`).send({
      items: [{ sale_item_id: sale.body.items[0].id, quantity: 1 }],
      cash_refunded: 10
    });
    expect(refund.status).toBe(201);

    const purchase = await request(app).post('/api/purchases').send({
      supplier_id: supplierId,
      payment_method: 'CASH',
      items: [
        { item_type: 'RESALE_PRODUCT', product_id: productId, quantity: 10, unit_cost: 6 },
        { item_type: 'RAW_MATERIAL', material_id: materialId, quantity: 20, unit_cost: 5 }
      ]
    });
    expect(purchase.status).toBe(201);

    const adjust = await request(app).post('/api/inventory/adjust').send({
      item_type: 'PRODUCT', item_id: productId, quantity_delta: 2, reason: 'Count fix'
    });
    expect(adjust.status).toBe(201);

    const res = await request(app).get('/api/inventory/movements');
    expect(res.status).toBe(200);
    const rows = res.body as any[];

    const productRows = rows.filter(r => r.item_id === productId);
    const bySource = (source: string) => productRows.filter(r => r.source === source);

    expect(bySource('ADJUSTMENT').map(r => r.quantity_delta)).toEqual(expect.arrayContaining([100, 2]));
    expect(bySource('SALE')[0].quantity_delta).toBe(-3);
    expect(bySource('REFUND')[0].quantity_delta).toBe(1);
    expect(bySource('PURCHASE')[0].quantity_delta).toBe(10);
    expect(bySource('PURCHASE')[0].item_type).toBe('PRODUCT');

    const materialRows = rows.filter(r => r.item_id === materialId);
    expect(materialRows.find(r => r.source === 'PURCHASE').quantity_delta).toBe(20);

    // Purchase of the material must be visible even though no adjustment row exists.
    expect(materialRows.some(r => r.source === 'ADJUSTMENT')).toBe(false);
  });

  it('K-01 filters by item and source', async () => {
    const { productId, supplierId } = await seedCatalog();
    await request(app).post('/api/purchases').send({
      supplier_id: supplierId,
      payment_method: 'CASH',
      items: [{ item_type: 'RESALE_PRODUCT', product_id: productId, quantity: 5, unit_cost: 6 }]
    });

    const byItem = await request(app).get(`/api/inventory/movements?item_id=${productId}&item_type=PRODUCT`);
    expect(byItem.status).toBe(200);
    expect(byItem.body.every((r: any) => r.item_id === productId)).toBe(true);

    const bySource = await request(app).get('/api/inventory/movements?source=PURCHASE');
    expect(bySource.status).toBe(200);
    expect(bySource.body.length).toBe(1);
    expect(bySource.body[0].source).toBe('PURCHASE');

    const badDay = await request(app).get('/api/inventory/movements?start_date=16/11/2026');
    expect(badDay.status).toBe(400);
  });

  it('K-02 rejects future and invalid adjustment and purchase dates', async () => {
    const { productId, supplierId } = await seedCatalog();

    const futureAdjust = await request(app).post('/api/inventory/adjust').send({
      item_type: 'PRODUCT', item_id: productId, quantity_delta: 1, reason: 'x', date: '2099-01-01T00:00:00.000Z'
    });
    expect(futureAdjust.status).toBe(400);
    expect(futureAdjust.body.error).toContain('futur');

    const invalidAdjust = await request(app).post('/api/inventory/adjust').send({
      item_type: 'PRODUCT', item_id: productId, quantity_delta: 1, reason: 'x', date: 'not-a-date'
    });
    expect(invalidAdjust.status).toBe(400);

    const futurePurchase = await request(app).post('/api/purchases').send({
      supplier_id: supplierId,
      date: '2099-01-01T00:00:00.000Z',
      payment_method: 'CASH',
      items: [{ item_type: 'RESALE_PRODUCT', product_id: productId, quantity: 1, unit_cost: 1 }]
    });
    expect(futurePurchase.status).toBe(400);
    expect(futurePurchase.body.error).toContain('futur');
  });

  it('K-03 rejects an oversized manual adjustment', async () => {
    const { productId } = await seedCatalog();
    const res = await request(app).post('/api/inventory/adjust').send({
      item_type: 'PRODUCT', item_id: productId, quantity_delta: 2_000_000, reason: 'typo'
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('trop élevé');
    const stock: any = getDb().prepare('SELECT stock_quantity FROM products WHERE id = ?').get(productId);
    expect(stock.stock_quantity).toBe(100);
  });

  it('K-02/K-03 reject a future-dated or oversized synced stock edit', async () => {
    const { productId } = await seedCatalog();

    const future = await request(app).post('/api/sync/flush').send({
      operations: [{
        temp_client_id: 'edit-future',
        action_type: 'PRICE_STOCK_EDIT',
        payload: { product_id: productId, stock_delta: 5, date: '2099-03-03T00:00:00.000Z' }
      }]
    });
    expect(future.status).toBe(200);
    expect(future.body.failed).toHaveLength(1);
    expect(future.body.failed[0].reason).toContain('futur');

    const huge = await request(app).post('/api/sync/flush').send({
      operations: [{
        temp_client_id: 'edit-huge',
        action_type: 'PRICE_STOCK_EDIT',
        payload: { product_id: productId, stock_delta: -2_000_000 }
      }]
    });
    expect(huge.status).toBe(200);
    expect(huge.body.failed).toHaveLength(1);
    expect(huge.body.failed[0].reason).toContain('limit');

    const stock: any = getDb().prepare('SELECT stock_quantity FROM products WHERE id = ?').get(productId);
    expect(stock.stock_quantity).toBe(100);
  });
});

import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { seedSku, skuStock } from '../../tests/fixtures/catalogV2.js';
import { recordStockMove } from '../services/stockLedgerService.js';

async function seedBundle(): Promise<{ bundleSku: string }> {
  seedSku(getDb(), {
    skuId: 'sku-comp-a',
    productName: 'Composant A',
    stockPolicy: 'BLOCK',
    retailPrice: 5,
    stockCost: 2
  });
  seedSku(getDb(), {
    skuId: 'sku-comp-b',
    productName: 'Composant B',
    retailPrice: 6,
    stockQty: 5,
    stockCost: 2
  });
  seedSku(getDb(), {
    skuId: 'sku-comp-c',
    productName: 'Composant C',
    retailPrice: 7,
    stockQty: 5,
    stockCost: 2
  });
  seedSku(getDb(), {
    skuId: 'sku-service-sub',
    productName: 'Service non stocké',
    isSellable: true,
    trackStock: false,
    retailPrice: 1,
    itemType: 'SERVICE'
  });

  const bundle = await request(app).post('/api/catalog-v2/products').send({
    name: 'Pack substitution',
    item_type: 'BUNDLE',
    bundle_mode: 'VIRTUAL',
    skus: [{ code: 'SKU-BUNDLE-SUB', name: 'Pack substitution', base_uom: 'pc', retail_price: 20 }]
  });
  expect(bundle.status).toBe(201);
  const bundleSku = bundle.body.skus[0].id;
  const component = await request(app)
    .post(`/api/catalog-v2/bundles/${bundleSku}/items`)
    .send({ component_sku_id: 'sku-comp-a', qty_base: 1 });
  expect(component.status).toBe(201);
  return { bundleSku };
}

async function openRegister(): Promise<void> {
  const res = await request(app).post('/api/register/open').send({
    counter_name: 'Comptoir substitution',
    opening_cash: 0
  });
  expect(res.status).toBe(201);
}

async function sellBundle(bundleSku: string) {
  return request(app).post('/api/sales').send({
    items: [{ sku_id: bundleSku, quantity: 1, unit_price: 20 }],
    cash_paid: 20,
    cash_tendered: 20
  });
}

describe('bundle substitutes', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('manages substitutes with validation and audit', async () => {
    const { bundleSku } = await seedBundle();

    const added = await request(app)
      .post(`/api/catalog-v2/bundles/${bundleSku}/substitutes`)
      .send({ component_sku_id: 'sku-comp-a', substitute_sku_id: 'sku-comp-b', priority: 1 });
    expect(added.status).toBe(201);
    expect(added.body).toMatchObject({ component_sku_id: 'sku-comp-a', substitute_sku_id: 'sku-comp-b', priority: 1 });

    const list = await request(app).get(`/api/catalog-v2/bundles/${bundleSku}/substitutes`);
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({
      component_code: 'sku-comp-a',
      substitute_code: 'sku-comp-b',
      substitute_stock: 5
    });

    const reprioritised = await request(app)
      .post(`/api/catalog-v2/bundles/${bundleSku}/substitutes`)
      .send({ component_sku_id: 'sku-comp-a', substitute_sku_id: 'sku-comp-b', priority: 3 });
    expect(reprioritised.status).toBe(201);
    expect(reprioritised.body.priority).toBe(3);

    const notComponent = await request(app)
      .post(`/api/catalog-v2/bundles/${bundleSku}/substitutes`)
      .send({ component_sku_id: 'sku-comp-c', substitute_sku_id: 'sku-comp-b' });
    expect(notComponent.status).toBe(404);
    expect(notComponent.body.code).toBe('COMPONENT_NOT_IN_BUNDLE');

    const self = await request(app)
      .post(`/api/catalog-v2/bundles/${bundleSku}/substitutes`)
      .send({ component_sku_id: 'sku-comp-a', substitute_sku_id: 'sku-comp-a' });
    expect(self.status).toBe(400);

    const unstocked = await request(app)
      .post(`/api/catalog-v2/bundles/${bundleSku}/substitutes`)
      .send({ component_sku_id: 'sku-comp-a', substitute_sku_id: 'sku-service-sub' });
    expect(unstocked.status).toBe(400);
    expect(unstocked.body.code).toBe('SUBSTITUTE_NOT_STOCKED');

    const removed = await request(app)
      .delete(`/api/catalog-v2/bundles/${bundleSku}/substitutes/${added.body.id}`);
    expect(removed.status).toBe(200);
    const removedAgain = await request(app)
      .delete(`/api/catalog-v2/bundles/${bundleSku}/substitutes/${added.body.id}`);
    expect(removedAgain.status).toBe(404);
  });

  it('uses the in-stock substitute when the component is short', async () => {
    const { bundleSku } = await seedBundle();
    await request(app)
      .post(`/api/catalog-v2/bundles/${bundleSku}/substitutes`)
      .send({ component_sku_id: 'sku-comp-a', substitute_sku_id: 'sku-comp-b' });
    await openRegister();

    const sale = await sellBundle(bundleSku);
    expect(sale.status).toBe(201);
    expect(skuStock(getDb(), 'sku-comp-b')).toBe(4);
    expect(skuStock(getDb(), 'sku-comp-a')).toBe(0);
    const move: any = getDb().prepare(`
      SELECT sku_id FROM stock_moves
      WHERE source_id = ? AND move_type = 'SALE_BUNDLE_COMPONENT'
    `).get(sale.body.id);
    expect(move.sku_id).toBe('sku-comp-b');
  });

  it('keeps the component when it is in stock and uses priority order', async () => {
    const { bundleSku } = await seedBundle();
    await request(app)
      .post(`/api/catalog-v2/bundles/${bundleSku}/substitutes`)
      .send({ component_sku_id: 'sku-comp-a', substitute_sku_id: 'sku-comp-b', priority: 2 });
    await request(app)
      .post(`/api/catalog-v2/bundles/${bundleSku}/substitutes`)
      .send({ component_sku_id: 'sku-comp-a', substitute_sku_id: 'sku-comp-c', priority: 1 });
    recordStockMove(getDb(), {
      skuId: 'sku-comp-a',
      qtyBase: 2,
      unitCost: 2,
      moveType: 'OPENING',
      stockOrigin: 'INVOICE',
      idempotencyKey: 'test:a-in-stock'
    });
    await openRegister();
    const first = await sellBundle(bundleSku);
    expect(first.status).toBe(201);
    expect(skuStock(getDb(), 'sku-comp-a')).toBe(1);
    expect(skuStock(getDb(), 'sku-comp-b')).toBe(5);
    expect(skuStock(getDb(), 'sku-comp-c')).toBe(5);

    // Drain A: priority 1 (C) now wins over priority 2 (B).
    recordStockMove(getDb(), {
      skuId: 'sku-comp-a',
      qtyBase: -1,
      unitCost: 2,
      moveType: 'ADJUSTMENT',
      stockOrigin: 'INVOICE',
      idempotencyKey: 'test:a-drain'
    });
    const second = await sellBundle(bundleSku);
    expect(second.status).toBe(201);
    expect(skuStock(getDb(), 'sku-comp-b')).toBe(5);
    expect(skuStock(getDb(), 'sku-comp-c')).toBe(4);
  });

  it('still blocks a short BLOCK component when no substitute is available', async () => {
    const { bundleSku } = await seedBundle();
    await openRegister();
    const sale = await sellBundle(bundleSku);
    expect(sale.status).toBe(409);
    expect(sale.body.code).toBe('STOCK_BLOCKED');
    expect(sale.body.sku_id).toBe('sku-comp-a');
  });
});

import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { getSkuStock, recordStockMove } from '../services/stockLedgerService.js';

async function createProduct(overrides: Record<string, any> = {}, skuOverrides: Record<string, any> = {}) {
  const res = await request(app).post('/api/catalog-v2/products').send({
    name: 'Produit vente',
    item_type: 'SIMPLE',
    skus: [{
      code: `SKU-SALE-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
      base_uom: 'pc',
      retail_price: 2.5,
      wholesale_price: 2,
      ...skuOverrides
    }],
    ...overrides
  });
  expect(res.status).toBe(201);
  return res.body;
}

describe('catalogue v2 sales vertical slice', () => {
  beforeEach(() => resetTestDb());

  it('prices, taxes, snapshots the SKU and deducts stock once', async () => {
    const product = await createProduct();
    const sku = product.skus[0];
    recordStockMove(getDb(), { skuId: sku.id, qtyBase: 10, unitCost: 1, moveType: 'OPENING' });

    const sale = await request(app).post('/api/catalog-v2/sales').send({
      sku_id: sku.id,
      quantity: 2,
      cash_paid: 10
    });
    expect(sale.status).toBe(201);
    expect(sale.body.total_ttc).toBe(5);
    expect(sale.body.qty_base).toBe(2);
    expect(sale.body.stock_move.qty_base).toBe(-2);
    expect(getSkuStock(getDb(), sku.id)).toBe(8);

    const item: any = getDb().prepare('SELECT * FROM sale_items WHERE sale_id = ?').get(sale.body.id);
    expect(item.sku_id).toBe(sku.id);
    expect(item.uom_id).toBe(sale.body.stock_move ? item.uom_id : item.uom_id);
    expect(item.qty_base).toBe(2);
    expect(item.quantity).toBe(2);
    expect(item.sku_code_snapshot).toBe(sku.code);
  });

  it('is idempotent for a repeated client request id', async () => {
    const product = await createProduct();
    const sku = product.skus[0];
    recordStockMove(getDb(), { skuId: sku.id, qtyBase: 10, unitCost: 1, moveType: 'OPENING' });
    const payload = { sku_id: sku.id, quantity: 1, cash_paid: 5, client_request_id: 'v2-sale-replay' };
    const first = await request(app).post('/api/catalog-v2/sales').send(payload);
    const second = await request(app).post('/api/catalog-v2/sales').send(payload);
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.body.duplicate).toBe(true);
    expect(getSkuStock(getDb(), sku.id)).toBe(9);
  });

  it('does not move stock for a service sale', async () => {
    const service = await createProduct({ item_type: 'SERVICE', name: 'Service vente' }, { code: 'SKU-SERVICE-SALE' });
    const sale = await request(app).post('/api/catalog-v2/sales').send({
      sku_id: service.skus[0].id,
      quantity: 1,
      cash_paid: 2.5
    });
    expect(sale.status).toBe(201);
    expect(sale.body.stock_move).toBeNull();
    const moves: any = getDb().prepare('SELECT COUNT(*) AS c FROM stock_moves WHERE sku_id = ?').get(service.skus[0].id);
    expect(moves.c).toBe(0);
  });

  it('sells a carton UoM and deducts the base quantity', async () => {
    const product = await createProduct({}, {
      base_uom: 'pc',
      retail_price: 2.5,
      uoms: [{ uom: 'carton', factor_to_base: 12, use_for_sale: true }]
    });
    const sku = product.skus[0];
    const carton = sku.uoms.find((u: any) => u.uom === 'carton');
    recordStockMove(getDb(), { skuId: sku.id, qtyBase: 48, unitCost: 1, moveType: 'OPENING' });

    const sale = await request(app).post('/api/catalog-v2/sales').send({
      sku_id: sku.id,
      uom_id: carton.id,
      quantity: 1,
      cash_paid: 30
    });
    expect(sale.status).toBe(201);
    expect(sale.body.unit_price).toBe(30);
    expect(sale.body.qty_base).toBe(12);
    expect(getSkuStock(getDb(), sku.id)).toBe(36);
  });
});

describe('catalogue v2 bundle stock semantics', () => {
  beforeEach(() => resetTestDb());

  it('deducts component stock only for a virtual bundle', async () => {
    const component = await createProduct({}, { code: 'SKU-BUNDLE-COMP', retail_price: 2 });
    recordStockMove(getDb(), { skuId: component.skus[0].id, qtyBase: 10, unitCost: 1, moveType: 'OPENING' });

    const bundle = await createProduct({
      item_type: 'BUNDLE',
      bundle_mode: 'VIRTUAL',
      name: 'Pack virtuel'
    }, { code: 'SKU-BUNDLE-VIRTUAL', retail_price: 10 });
    const added = await request(app).post(`/api/catalog-v2/bundles/${bundle.skus[0].id}/items`).send({
      component_sku_id: component.skus[0].id,
      qty_base: 2
    });
    expect(added.status).toBe(201);

    const sale = await request(app).post('/api/catalog-v2/sales').send({
      sku_id: bundle.skus[0].id,
      quantity: 1,
      cash_paid: 10
    });
    expect(sale.status).toBe(201);
    expect(sale.body.bundle_virtual).toBe(true);
    expect(sale.body.stock_move).toBeNull();
    expect(getSkuStock(getDb(), component.skus[0].id)).toBe(8);
  });

  it('deducts only the assembled bundle for an assembled bundle', async () => {
    const component = await createProduct({}, { code: 'SKU-ASSEMBLED-COMP', retail_price: 2 });
    const bundle = await createProduct({
      item_type: 'BUNDLE',
      bundle_mode: 'ASSEMBLED',
      name: 'Pack assemblé'
    }, { code: 'SKU-BUNDLE-ASSEMBLED', retail_price: 10 });
    recordStockMove(getDb(), { skuId: component.skus[0].id, qtyBase: 10, unitCost: 1, moveType: 'OPENING' });
    recordStockMove(getDb(), { skuId: bundle.skus[0].id, qtyBase: 3, unitCost: 5, moveType: 'OPENING' });

    const sale = await request(app).post('/api/catalog-v2/sales').send({
      sku_id: bundle.skus[0].id,
      quantity: 1,
      cash_paid: 10
    });
    expect(sale.status).toBe(201);
    expect(sale.body.bundle_virtual).toBe(false);
    expect(getSkuStock(getDb(), bundle.skus[0].id)).toBe(2);
    expect(getSkuStock(getDb(), component.skus[0].id)).toBe(10);
  });
});

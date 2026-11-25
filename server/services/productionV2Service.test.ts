import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { getSkuStock, recordStockMove } from './stockLedgerService.js';

async function product(name: string, code: string) {
  const res = await request(app).post('/api/catalog-v2/products').send({
    name,
    item_type: 'SIMPLE',
    skus: [{ code, base_uom: 'pc', retail_price: 10, wholesale_price: 8, cost_reference: 5 }]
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

    const bom = await request(app).post('/api/catalog-v2/boms').send({
      output_sku_id: output.id,
      output_qty: 1,
      lines: [{ component_sku_id: component.id, qty_base: 2 }]
    });
    expect(bom.status).toBe(201);
    expect(bom.body.lines).toHaveLength(1);

    const order = await request(app).post('/api/catalog-v2/production').send({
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

import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { getSkuStock } from '../services/stockLedgerService.js';

async function seedSupplier() {
  const now = new Date().toISOString();
  getDb().prepare(`
    INSERT INTO suppliers (id, name, phone, address, matricule_fiscal, active, created_at, updated_at)
    VALUES ('sup-v2', 'Fournisseur V2', NULL, NULL, '1234567A', 1, ?, ?)
  `).run(now, now);
}

async function createProduct(uoms: any[] = []) {
  const res = await request(app).post('/api/catalog-v2/products').send({
    name: 'Produit achat',
    item_type: 'SIMPLE',
    skus: [{
      code: `SKU-PUR-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
      base_uom: 'pc',
      retail_price: 5,
      wholesale_price: 4,
      cost_reference: 2,
      uoms
    }]
  });
  expect(res.status).toBe(201);
  return res.body.skus[0];
}

describe('catalogue v2 purchase slice', () => {
  beforeEach(() => {
    resetTestDb();
    seedSupplier();
  });

  it('receives stock and creates a supplier debt ticket for a credit purchase', async () => {
    const sku = await createProduct();
    const res = await request(app).post('/api/catalog-v2/purchases').send({
      supplier_id: 'sup-v2',
      payment_status: 'CREDIT',
      items: [{ sku_id: sku.id, quantity: 10, unit_cost: 2 }]
    });
    expect(res.status).toBe(201);
    expect(res.body.total_amount).toBe(20);
    expect(res.body.stock_moves).toBe(1);
    expect(getSkuStock(getDb(), sku.id)).toBe(10);

    const item: any = getDb().prepare('SELECT * FROM purchase_items WHERE purchase_id = ?').get(res.body.id);
    expect(item.sku_id).toBe(sku.id);
    expect(item.qty_base).toBe(10);
    const ticket: any = getDb().prepare('SELECT remaining_amount FROM supplier_debt_tickets WHERE purchase_id = ?').get(res.body.id);
    expect(ticket.remaining_amount).toBe(20);
  });

  it('does not create a supplier debt ticket for a paid purchase', async () => {
    const sku = await createProduct();
    const res = await request(app).post('/api/catalog-v2/purchases').send({
      supplier_id: 'sup-v2',
      payment_status: 'PAID',
      items: [{ sku_id: sku.id, quantity: 2, unit_cost: 2 }]
    });
    expect(res.status).toBe(201);
    expect(getSkuStock(getDb(), sku.id)).toBe(2);
    const tickets: any = getDb().prepare('SELECT COUNT(*) AS c FROM supplier_debt_tickets WHERE purchase_id = ?').get(res.body.id);
    expect(tickets.c).toBe(0);
  });

  it('converts a carton purchase into base stock', async () => {
    const sku = await createProduct([{ uom: 'carton', factor_to_base: 12, use_for_purchase: true, use_for_sale: false }]);
    const carton = sku.uoms.find((u: any) => u.uom === 'carton');
    const res = await request(app).post('/api/catalog-v2/purchases').send({
      supplier_id: 'sup-v2',
      payment_status: 'CREDIT',
      items: [{ sku_id: sku.id, uom_id: carton.id, quantity: 1, unit_cost: 24 }]
    });
    expect(res.status).toBe(201);
    expect(res.body.items[0].qty_base).toBe(12);
    expect(getSkuStock(getDb(), sku.id)).toBe(12);
  });
});

describe('catalogue v2 purchase return', () => {
  beforeEach(() => {
    resetTestDb();
    seedSupplier();
  });

  it('returns SKU stock and reduces supplier debt', async () => {
    const sku = await createProduct();
    const purchase = await request(app).post('/api/catalog-v2/purchases').send({
      supplier_id: 'sup-v2',
      payment_status: 'CREDIT',
      items: [{ sku_id: sku.id, quantity: 10, unit_cost: 2 }]
    });
    expect(purchase.status).toBe(201);
    const detail = await request(app).get(`/api/purchases/${purchase.body.id}`);
    const purchaseItem = detail.body.items[0];

    const returned = await request(app).post(`/api/purchases/${purchase.body.id}/returns`).send({
      date: new Date().toISOString().slice(0, 10),
      reason: 'Retour v2',
      items: [{ purchase_item_id: purchaseItem.id, quantity: 2 }]
    });
    expect(returned.status).toBe(201);
    expect(returned.body.return.return_number).toMatch(/^AVF-/);
    expect(getSkuStock(getDb(), sku.id)).toBe(8);
    const ticket: any = getDb().prepare('SELECT remaining_amount FROM supplier_debt_tickets WHERE purchase_id = ?').get(purchase.body.id);
    expect(ticket.remaining_amount).toBe(16);
    const returnItem: any = getDb().prepare('SELECT sku_id FROM purchase_return_items WHERE return_id = ?').get(returned.body.return.id);
    expect(returnItem.sku_id).toBe(sku.id);
  });
});

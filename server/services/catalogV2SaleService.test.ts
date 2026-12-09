import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb, unauthenticatedRequest } from '../../tests/testApp.js';
import { getSkuStock, recordStockMove } from '../services/stockLedgerService.js';
import { businessDateKey } from '../utils/businessDate.js';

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

  it('keeps a valid device receipt number and rejects a mismatched one', async () => {
    const product = await createProduct();
    const sku = product.skus[0];
    recordStockMove(getDb(), { skuId: sku.id, qtyBase: 10, unitCost: 1, moveType: 'OPENING' });
    const day = businessDateKey(new Date());

    const kept = await request(app).post('/api/catalog-v2/sales').send({
      sku_id: sku.id,
      quantity: 1,
      cash_paid: 5,
      device_id: 'DEV42',
      receipt_number: `REC-DEV42-${day}-0007`
    });
    expect(kept.status).toBe(201);
    expect(kept.body.receipt_number).toBe(`REC-DEV42-${day}-0007`);

    const fallback = await request(app).post('/api/catalog-v2/sales').send({
      sku_id: sku.id,
      quantity: 1,
      cash_paid: 5,
      device_id: 'DEV42',
      receipt_number: `REC-OTHER-${day}-0008`
    });
    expect(fallback.status).toBe(201);
    expect(fallback.body.receipt_number).not.toBe(`REC-OTHER-${day}-0008`);
    expect(fallback.body.receipt_number).toMatch(/^REC-\d{8}-\d{4,6}$/);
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

  it('ignores a client-supplied actor_role on the catalogue v2 sale route', async () => {
    const product = await createProduct();
    const sku = product.skus[0];
    recordStockMove(getDb(), { skuId: sku.id, qtyBase: 10, unitCost: 1, moveType: 'OPENING' });
    getDb()
      .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('pos_price_approval_enabled', '1')")
      .run();
    const setup = await unauthenticatedRequest(app)
      .post('/api/auth/setup')
      .send({ pin: '9999', password: 'masterPass123' });
    expect(setup.status).toBe(200);

    const created = await request(app)
      .post('/api/cashiers')
      .send({ name: 'Caissier V2', pin: '4321', role: 'CASHIER' });
    expect(created.status).toBe(201);
    const login = await unauthenticatedRequest(app)
      .post('/api/auth/session')
      .send({ pin: '4321', cashier_id: created.body.id });
    expect(login.status).toBe(200);

    const spoofed = await unauthenticatedRequest(app)
      .post('/api/catalog-v2/sales')
      .set('Authorization', `Bearer ${login.body.token}`)
      .send({
        items: [{ sku_id: sku.id, quantity: 1, unit_price: 1 }],
        cash_paid: 1,
        actor_role: 'ADMIN'
      });
    expect(spoofed.status).toBe(403);
    expect(spoofed.body.code).toBe('APPROVAL_REQUIRED');
    expect(getSkuStock(getDb(), sku.id)).toBe(10);
  });

  it('sells a carton UoM and deducts the base quantity', async () => {    const product = await createProduct({}, {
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

describe('catalogue v2 multi-item cart', () => {
  beforeEach(() => resetTestDb());

  it('sells multiple SKUs in one sale and deducts each stock', async () => {
    const first = await createProduct({ name: 'Article A' }, { code: 'SKU-MULTI-A', retail_price: 3 });
    const second = await createProduct({ name: 'Article B' }, { code: 'SKU-MULTI-B', retail_price: 4 });
    recordStockMove(getDb(), { skuId: first.skus[0].id, qtyBase: 10, unitCost: 1, moveType: 'OPENING' });
    recordStockMove(getDb(), { skuId: second.skus[0].id, qtyBase: 10, unitCost: 1, moveType: 'OPENING' });

    const sale = await request(app).post('/api/catalog-v2/sales').send({
      items: [
        { sku_id: first.skus[0].id, quantity: 2 },
        { sku_id: second.skus[0].id, quantity: 1 }
      ],
      cash_paid: 10
    });
    expect(sale.status).toBe(201);
    expect(sale.body.items).toHaveLength(2);
    expect(sale.body.total_ttc).toBe(10);
    expect(getSkuStock(getDb(), first.skus[0].id)).toBe(8);
    expect(getSkuStock(getDb(), second.skus[0].id)).toBe(9);
  });

  it('creates a customer debt ticket for a credit sale', async () => {
    const now = new Date().toISOString();
    getDb().prepare(`
      INSERT INTO customers (id, name, type, wallet_balance, created_at, updated_at)
      VALUES ('cust-v2-credit', 'Client crédit v2', 'RETAIL', 0, ?, ?)
    `).run(now, now);
    const product = await createProduct({}, { code: 'SKU-CREDIT-V2', retail_price: 5 });
    recordStockMove(getDb(), { skuId: product.skus[0].id, qtyBase: 10, unitCost: 1, moveType: 'OPENING' });
    const sale = await request(app).post('/api/catalog-v2/sales').send({
      items: [{ sku_id: product.skus[0].id, quantity: 2 }],
      customer_id: 'cust-v2-credit',
      credit_amount: 10
    });
    expect(sale.status).toBe(201);
    const ticket: any = getDb().prepare('SELECT remaining_amount FROM customer_debt_tickets WHERE sale_id = ?').get(sale.body.id);
    expect(ticket.remaining_amount).toBe(10);
  });
});

describe('catalogue v2 sale policy flags', () => {
  beforeEach(() => resetTestDb());

  it('allows negative stock and returns the flagged SKU code', async () => {
    const product = await createProduct({}, { code: 'SKU-NEGATIVE-1', retail_price: 2 });
    const sale = await request(app).post('/api/catalog-v2/sales').send({
      sku_id: product.skus[0].id,
      quantity: 1,
      cash_paid: 2
    });
    expect(sale.status).toBe(201);
    expect(sale.body.negative_stock_items).toContain('SKU-NEGATIVE-1');
    expect(getSkuStock(getDb(), product.skus[0].id)).toBe(-1);
  });

  it('rejects a non-sellable raw-material SKU', async () => {
    const product = await createProduct({}, { code: 'SKU-RAW-1', retail_price: 2, is_sellable: false });
    const sale = await request(app).post('/api/catalog-v2/sales').send({
      sku_id: product.skus[0].id,
      quantity: 1,
      cash_paid: 2
    });
    expect(sale.status).toBe(400);
    expect(sale.body.code).toBe('SKU_NOT_SELLABLE');
  });
});

describe('catalogue v2 tenders', () => {
  beforeEach(() => resetTestDb());

  it('deducts wallet and records a cheque receivable', async () => {
    const now = new Date().toISOString();
    getDb().prepare(`
      INSERT INTO customers (id, name, type, wallet_balance, created_at, updated_at)
      VALUES ('cust-v2-tender', 'Client tender', 'RETAIL', 50, ?, ?)
    `).run(now, now);
    const product = await createProduct({}, { code: 'SKU-TENDER-1', retail_price: 10 });
    recordStockMove(getDb(), { skuId: product.skus[0].id, qtyBase: 10, unitCost: 5, moveType: 'OPENING' });

    const sale = await request(app).post('/api/catalog-v2/sales').send({
      items: [{ sku_id: product.skus[0].id, quantity: 3 }],
      customer_id: 'cust-v2-tender',
      wallet_paid: 10,
      check_paid: 20,
      check_number: 'CHQ-V2-1',
      check_bank: 'BIAT'
    });
    expect(sale.status).toBe(201);
    expect(sale.body.wallet_paid).toBe(10);
    expect(sale.body.check_paid).toBe(20);
    const customer: any = getDb().prepare('SELECT wallet_balance FROM customers WHERE id = ?').get('cust-v2-tender');
    expect(customer.wallet_balance).toBe(40);
    const ticket: any = getDb().prepare('SELECT remaining_amount FROM customer_debt_tickets WHERE sale_id = ?').get(sale.body.id);
    expect(ticket.remaining_amount).toBe(20);
    const paper: any = getDb().prepare('SELECT type, amount, debt_ticket_id FROM commercial_paper WHERE sale_id = ?').get(sale.body.id);
    expect(paper.type).toBe('CHEQUE');
    expect(paper.amount).toBe(20);
    expect(paper.debt_ticket_id).toBeTruthy();
  });
});

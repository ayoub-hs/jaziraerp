import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb, unauthenticatedRequest } from '../../tests/testApp.js';
import { getSkuStock, recordStockMove } from '../services/stockLedgerService.js';
import { businessDateKey } from '../utils/businessDate.js';

/**
 * T1 (audit fix 2026-12): the catalogue-v2 sale endpoint is removed and every
 * operational sale goes through createSale (POST /api/sales). These tests are
 * the assertions formerly in catalogV2SaleService.test.ts, moved onto
 * createSale, plus the 404 contract for the deleted route.
 */

const SESSION_ID = 'session-single-engine';

function openSession() {
  getDb().prepare(`
    INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
    VALUES (?, 'SES-T1', 'T1', ?, 0, 0, 'OPEN')
  `).run(SESSION_ID, new Date().toISOString());
}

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

function sell(payload: Record<string, any>) {
  return request(app).post('/api/sales').send({ session_id: SESSION_ID, ...payload });
}

function insertCustomer(id: string, walletBalance = 0) {
  const now = new Date().toISOString();
  getDb().prepare(`
    INSERT INTO customers (id, name, type, wallet_balance, created_at, updated_at)
    VALUES (?, 'Client T1', 'RETAIL', ?, ?, ?)
  `).run(id, walletBalance, now, now);
}

describe('single sale engine (T1)', () => {
  beforeEach(() => {
    resetTestDb();
    openSession();
  });

  it('returns 404 for the removed catalogue-v2 sale endpoint and creates no sale', async () => {
    const product = await createProduct();
    const sku = product.skus[0];
    recordStockMove(getDb(), { skuId: sku.id, qtyBase: 10, unitCost: 1, moveType: 'OPENING' });

    const res = await request(app).post('/api/catalog-v2/sales').send({
      sku_id: sku.id,
      quantity: 1,
      cash_paid: 2.5
    });
    expect(res.status).toBe(404);
    const count: any = getDb().prepare('SELECT COUNT(*) AS c FROM sales').get();
    expect(count.c).toBe(0);
    expect(getSkuStock(getDb(), sku.id)).toBe(10);
  });

  it('prices, taxes, snapshots the SKU and deducts stock once', async () => {
    const product = await createProduct();
    const sku = product.skus[0];
    recordStockMove(getDb(), { skuId: sku.id, qtyBase: 10, unitCost: 1, moveType: 'OPENING' });

    const sale = await sell({
      items: [{ sku_id: sku.id, quantity: 2, unit_price: 2.5 }],
      cash_paid: 5
    });
    expect(sale.status).toBe(201);
    expect(sale.body.total_ttc).toBe(5);
    expect(sale.body.items).toHaveLength(1);
    expect(sale.body.items[0].quantity).toBe(2);
    expect(getSkuStock(getDb(), sku.id)).toBe(8);

    const item: any = getDb().prepare('SELECT * FROM sale_items WHERE sale_id = ?').get(sale.body.sale_id);
    expect(item.sku_id).toBe(sku.id);
    expect(item.qty_base).toBe(2);
    expect(item.quantity).toBe(2);
    expect(item.sku_code_snapshot).toBe(sku.code);
  });

  it('keeps a valid device receipt number and rejects a mismatched one', async () => {
    const product = await createProduct();
    const sku = product.skus[0];
    recordStockMove(getDb(), { skuId: sku.id, qtyBase: 10, unitCost: 1, moveType: 'OPENING' });
    const day = businessDateKey(new Date());

    const kept = await sell({
      items: [{ sku_id: sku.id, quantity: 1, unit_price: 2.5 }],
      cash_paid: 2.5,
      device_id: 'DEV42',
      receipt_number: `REC-DEV42-${day}-0007`
    });
    expect(kept.status).toBe(201);
    expect(kept.body.receipt_number).toBe(`REC-DEV42-${day}-0007`);

    const fallback = await sell({
      items: [{ sku_id: sku.id, quantity: 1, unit_price: 2.5 }],
      cash_paid: 2.5,
      device_id: 'DEV42',
      receipt_number: `REC-OTHER-${day}-0008`
    });
    expect(fallback.status).toBe(201);
    expect(fallback.body.receipt_number).not.toBe(`REC-OTHER-${day}-0008`);
    expect(fallback.body.receipt_number).toMatch(/^REC-DEV42-\d{8}-\d{4,6}$/);
  });

  it('is idempotent for a repeated client request id', async () => {
    const product = await createProduct();
    const sku = product.skus[0];
    recordStockMove(getDb(), { skuId: sku.id, qtyBase: 10, unitCost: 1, moveType: 'OPENING' });
    const payload = {
      items: [{ sku_id: sku.id, quantity: 1, unit_price: 2.5 }],
      cash_paid: 2.5,
      client_request_id: 'single-engine-replay'
    };
    const first = await sell(payload);
    const second = await sell(payload);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body.sale_id).toBe(first.body.sale_id);
    expect(getSkuStock(getDb(), sku.id)).toBe(9);
  });

  it('does not move stock for a service sale', async () => {
    const service = await createProduct({ item_type: 'SERVICE', name: 'Service vente' }, { code: 'SKU-SERVICE-SALE' });
    const sale = await sell({
      items: [{ sku_id: service.skus[0].id, quantity: 1, unit_price: 2.5 }],
      cash_paid: 2.5
    });
    expect(sale.status).toBe(201);
    const moves: any = getDb().prepare('SELECT COUNT(*) AS c FROM stock_moves WHERE sku_id = ?').get(service.skus[0].id);
    expect(moves.c).toBe(0);
  });

  it('ignores a client-supplied actor_role: a cashier price override still needs approval', async () => {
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
      .send({ name: 'Caissier T1', pin: '4321', role: 'CASHIER' });
    expect(created.status).toBe(201);
    const login = await unauthenticatedRequest(app)
      .post('/api/auth/session')
      .send({ pin: '4321', cashier_id: created.body.id });
    expect(login.status).toBe(200);

    const spoofed = await unauthenticatedRequest(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${login.body.token}`)
      .send({
        session_id: SESSION_ID,
        items: [{ sku_id: sku.id, quantity: 1, unit_price: 1 }],
        cash_paid: 1,
        actor_role: 'ADMIN'
      });
    expect(spoofed.status).toBe(403);
    expect(spoofed.body.code).toBe('APPROVAL_REQUIRED');
    expect(getSkuStock(getDb(), sku.id)).toBe(10);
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

    const sale = await sell({
      items: [{ sku_id: sku.id, uom_id: carton.id, quantity: 1, unit_price: 30 }],
      cash_paid: 30
    });
    expect(sale.status).toBe(201);
    expect(sale.body.items[0].unit_price).toBe(30);
    expect(getSkuStock(getDb(), sku.id)).toBe(36);
    const item: any = getDb().prepare('SELECT qty_base FROM sale_items WHERE sale_id = ?').get(sale.body.sale_id);
    expect(item.qty_base).toBe(12);
  });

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

    const sale = await sell({
      items: [{ sku_id: bundle.skus[0].id, quantity: 1, unit_price: 10 }],
      cash_paid: 10
    });
    expect(sale.status).toBe(201);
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

    const sale = await sell({
      items: [{ sku_id: bundle.skus[0].id, quantity: 1, unit_price: 10 }],
      cash_paid: 10
    });
    expect(sale.status).toBe(201);
    expect(getSkuStock(getDb(), bundle.skus[0].id)).toBe(2);
    expect(getSkuStock(getDb(), component.skus[0].id)).toBe(10);
  });

  it('sells multiple SKUs in one sale and deducts each stock', async () => {
    const first = await createProduct({ name: 'Article A' }, { code: 'SKU-MULTI-A', retail_price: 3 });
    const second = await createProduct({ name: 'Article B' }, { code: 'SKU-MULTI-B', retail_price: 4 });
    recordStockMove(getDb(), { skuId: first.skus[0].id, qtyBase: 10, unitCost: 1, moveType: 'OPENING' });
    recordStockMove(getDb(), { skuId: second.skus[0].id, qtyBase: 10, unitCost: 1, moveType: 'OPENING' });

    const sale = await sell({
      items: [
        { sku_id: first.skus[0].id, quantity: 2, unit_price: 3 },
        { sku_id: second.skus[0].id, quantity: 1, unit_price: 4 }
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
    insertCustomer('cust-t1-credit');
    const product = await createProduct({}, { code: 'SKU-CREDIT-T1', retail_price: 5 });
    recordStockMove(getDb(), { skuId: product.skus[0].id, qtyBase: 10, unitCost: 1, moveType: 'OPENING' });
    const sale = await sell({
      items: [{ sku_id: product.skus[0].id, quantity: 2, unit_price: 5 }],
      customer_id: 'cust-t1-credit',
      credit_amount: 10
    });
    expect(sale.status).toBe(201);
    const ticket: any = getDb().prepare('SELECT remaining_amount FROM customer_debt_tickets WHERE sale_id = ?').get(sale.body.sale_id);
    expect(ticket.remaining_amount).toBe(10);
  });

  it('allows negative stock and flags the SKU', async () => {
    const product = await createProduct({}, { code: 'SKU-NEGATIVE-T1', retail_price: 2 });
    const sale = await sell({
      items: [{ sku_id: product.skus[0].id, quantity: 1, unit_price: 2 }],
      cash_paid: 2
    });
    expect(sale.status).toBe(201);
    expect(sale.body.negative_stock_items.some((item: any) => item.sku_id === product.skus[0].id)).toBe(true);
    expect(getSkuStock(getDb(), product.skus[0].id)).toBe(-1);
  });

  it('rejects a non-sellable raw-material SKU', async () => {
    const product = await createProduct({}, { code: 'SKU-RAW-T1', retail_price: 2, is_sellable: false });
    const sale = await sell({
      items: [{ sku_id: product.skus[0].id, quantity: 1, unit_price: 2 }],
      cash_paid: 2
    });
    expect(sale.status).toBe(400);
    expect(sale.body.code).toBe('SKU_NOT_SELLABLE');
  });

  it('deducts wallet and records a cheque receivable', async () => {
    insertCustomer('cust-t1-tender', 50);
    const product = await createProduct({}, { code: 'SKU-TENDER-T1', retail_price: 10 });
    recordStockMove(getDb(), { skuId: product.skus[0].id, qtyBase: 10, unitCost: 5, moveType: 'OPENING' });

    const sale = await sell({
      items: [{ sku_id: product.skus[0].id, quantity: 3, unit_price: 10 }],
      customer_id: 'cust-t1-tender',
      wallet_paid: 10,
      check_paid: 20,
      check_number: 'CHQ-T1-1',
      check_bank: 'BIAT'
    });
    expect(sale.status).toBe(201);
    expect(sale.body.wallet_paid).toBe(10);
    expect(sale.body.check_paid).toBe(20);
    const customer: any = getDb().prepare('SELECT wallet_balance FROM customers WHERE id = ?').get('cust-t1-tender');
    expect(customer.wallet_balance).toBe(40);
    const ticket: any = getDb().prepare('SELECT remaining_amount FROM customer_debt_tickets WHERE sale_id = ?').get(sale.body.sale_id);
    expect(ticket.remaining_amount).toBe(20);
    const paper: any = getDb().prepare('SELECT type, amount, debt_ticket_id FROM commercial_paper WHERE sale_id = ?').get(sale.body.sale_id);
    expect(paper.type).toBe('CHEQUE');
    expect(paper.amount).toBe(20);
    expect(paper.debt_ticket_id).toBeTruthy();
  });
});

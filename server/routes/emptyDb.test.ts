import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, resetTestDb, getDb } from '../../tests/testApp.js';
import { seedSku, skuStock } from '../../tests/fixtures/catalogV2.js';
import { calculateSessionExpectedCash } from '../services/registerService.js';

describe('C2: Empty-Database & Full Lifecycle API Tests', () => {
  beforeEach(() => {
    resetTestDb();
  });

  describe('Part a: GET Routes on Pristine Empty Database', () => {
    // Helper to deeply verify that no numeric property is NaN, Infinity, or string "NaN"
    function assertNoNaNOrInfinity(obj: any, path = ''): void {
      if (obj === null || obj === undefined) return;
      if (typeof obj === 'number') {
        expect(Number.isNaN(obj), `Numeric field at ${path} is NaN`).toBe(false);
        expect(Number.isFinite(obj), `Numeric field at ${path} is Infinity`).toBe(true);
        return;
      }
      if (typeof obj === 'string') {
        expect(obj, `String field at ${path} contains "NaN"`).not.toBe('NaN');
        expect(obj, `String field at ${path} contains "Infinity"`).not.toBe('Infinity');
        return;
      }
      if (Array.isArray(obj)) {
        obj.forEach((item, idx) => assertNoNaNOrInfinity(item, `${path}[${idx}]`));
        return;
      }
      if (typeof obj === 'object') {
        for (const [key, val] of Object.entries(obj)) {
          assertNoNaNOrInfinity(val, path ? `${path}.${key}` : key);
        }
      }
    }

    const getRoutes = [
      '/api/auth/status',
      '/api/categories',
      '/api/suppliers',
      '/api/formulations',
      '/api/catalog-v2/products',
      '/api/catalog-v2/bootstrap',
      '/api/production/boms',
      '/api/production/batches',
      '/api/customers',
      '/api/purchases',
      '/api/containers/types',
      '/api/containers',
      '/api/containers/loans',
      '/api/containers/transactions',
      '/api/sales',
      '/api/catalog-v2/stock/changes',
      '/api/accounting/expenses',
      '/api/accounting/cash-flow',
      '/api/accounting/stock-valuation',
      '/api/register/counters',
      '/api/register/current',
      '/api/register/open-sessions',
      '/api/register/sessions',
      '/api/reports/sales-by-customer',
      '/api/reports/sales-by-register',
      '/api/reports/customer-debt-payments',
      '/api/reports/inventory-valuation',
      '/api/sync/pull',
      '/api/backups',
      '/api/hardware/drawer/status',
      '/api/hardware/printer/status'
    ];

    for (const route of getRoutes) {
      it(`returns HTTP 200 without NaN/Infinity on ${route}`, async () => {
        const res = await request(app).get(route);
        expect(res.status, `Failed GET ${route}: ${JSON.stringify(res.body)}`).toBe(200);
        assertNoNaNOrInfinity(res.body, route);
      });
    }

    it('asserts that aggregate reports have valid numbers on empty database', async () => {
      // 1. Accounting cash flow
      const cfRes = await request(app).get('/api/accounting/cash-flow');
      expect(cfRes.status).toBe(200);
      expect(typeof cfRes.body.total_inflow).toBe('number');
      expect(typeof cfRes.body.total_outflow).toBe('number');
      expect(typeof cfRes.body.money_in.sales_cash).toBe('number');
      expect(typeof cfRes.body.money_out.general_expenses).toBe('number');
      expect(typeof cfRes.body.net_cash_flow).toBe('number');
      expect(cfRes.body.net_cash_flow).toBe(0);

      // 2. Accounting stock valuation
      const svRes = await request(app).get('/api/accounting/stock-valuation');
      expect(svRes.status).toBe(200);
      expect(typeof svRes.body.total_inventory_valuation).toBe('number');
      expect(typeof svRes.body.raw_materials_valuation).toBe('number');
      expect(typeof svRes.body.finished_goods_valuation).toBe('number');
      expect(svRes.body.total_inventory_valuation).toBe(0);

      // 3. Reports: inventory valuation
      const ivRes = await request(app).get('/api/reports/inventory-valuation');
      expect(ivRes.status).toBe(200);
      expect(Array.isArray(ivRes.body.products)).toBe(true);
      expect(Array.isArray(ivRes.body.materials)).toBe(true);
      expect(ivRes.body.products.length).toBe(0);
      expect(ivRes.body.materials.length).toBe(0);

      // 4. Sync pull
      const syncRes = await request(app).get('/api/sync/pull');
      expect(syncRes.status).toBe(200);
      expect(Array.isArray(syncRes.body.products)).toBe(true);
      expect(Array.isArray(syncRes.body.customers)).toBe(true);
      expect(Array.isArray(syncRes.body.container_types)).toBe(true);
    });
  });

  describe('Part b: Full Lifecycle API Test from Empty Database', () => {
    it('executes full business lifecycle with exact hand-computed values', async () => {
      const db = getDb();
      const supplier = await request(app).post('/api/suppliers').send({ name: 'Sfax Chemical Co' });
      expect(supplier.status).toBe(201);

      const material = await request(app).post('/api/catalog-v2/products').send({
        name: 'Labsa Sulfonic Acid',
        item_type: 'SIMPLE',
        stock_role: 'RAW_MATERIAL',
        skus: [{ code: 'SKU-LABSA', base_uom: 'kg', is_sellable: false, cost_reference: 3, retail_price: 0 }]
      });
      expect(material.status).toBe(201);
      const materialId = material.body.skus[0].id;

      seedSku(db, {
        skuId: 'sku-soap-5l',
        productName: 'Savon Liquide 5L',
        variantLabel: '5L',
        baseUom: 'L',
        retailPrice: 15,
        wholesalePrice: 12,
        stockQty: 0,
        stockCost: 0
      });
      const bom = await request(app).post('/api/production/boms').send({
        output_sku_id: 'sku-soap-5l',
        output_qty: 1,
        lines: [{ component_sku_id: materialId, qty_base: 1 }]
      });
      expect(bom.status).toBe(201);

      const po1 = await request(app).post('/api/purchases').send({
        supplier_id: supplier.body.id,
        payment_status: 'PAID',
        cash_paid: 300,
        items: [{ item_type: 'RESALE_PRODUCT', sku_id: materialId, quantity: 100, unit_cost: 3 }]
      });
      expect(po1.status).toBe(201);

      const po2 = await request(app).post('/api/purchases').send({
        supplier_id: supplier.body.id,
        payment_status: 'CREDIT',
        cash_paid: 60,
        items: [{ item_type: 'RESALE_PRODUCT', sku_id: materialId, quantity: 50, unit_cost: 3.2 }]
      });
      expect(po2.status).toBe(201);
      expect(skuStock(db, materialId)).toBe(150);

      const produced = await request(app).post('/api/production/batches').send({
        bom_id: bom.body.id, qty_planned: 20
      });
      expect(produced.status).toBe(201);
      expect(skuStock(db, materialId)).toBe(130);
      expect(skuStock(db, 'sku-soap-5l')).toBe(20);

      const retail = await request(app).post('/api/customers').send({ name: 'Ali Trabelsi', type: 'RETAIL' });
      const reseller = await request(app).post('/api/customers').send({
        name: 'Comptoir Sud', type: 'RESELLER', reseller_discount_percent: 10
      });
      expect(retail.status).toBe(201);
      expect(reseller.status).toBe(201);

      const open = await request(app).post('/api/register/open').send({ counter_name: 'Countertop', opening_cash: 100 });
      expect(open.status).toBe(201);
      const sessionId = open.body.id;

      const sale1 = await request(app).post('/api/sales').send({
        session_id: sessionId,
        customer_id: retail.body.id,
        items: [{ sku_id: 'sku-soap-5l', quantity: 2, unit_price: 15 }],
        cash_paid: 30,
        cash_tendered: 50
      });
      expect(sale1.status).toBe(201);
      expect(sale1.body.change_given).toBe(20);

      await request(app).post(`/api/customers/${reseller.body.id}/wallet/top-up`).send({ amount: 100 });
      const sale2 = await request(app).post('/api/sales').send({
        session_id: sessionId,
        customer_id: reseller.body.id,
        items: [{ sku_id: 'sku-soap-5l', quantity: 4, unit_price: 13.5 }],
        wallet_paid: 54
      });
      expect(sale2.status).toBe(201);

      const sale3 = await request(app).post('/api/sales').send({
        session_id: sessionId,
        customer_id: reseller.body.id,
        items: [{ sku_id: 'sku-soap-5l', quantity: 2, unit_price: 13.5 }],
        credit_amount: 27
      });
      expect(sale3.status).toBe(201);

      const item = db.prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(sale1.body.id) as any;
      const refund = await request(app).post(`/api/sales/${sale1.body.id}/refund`).send({
        session_id: sessionId,
        items: [{ sale_item_id: item.id, quantity: 1 }],
        cash_refunded: 15,
        reason: 'Retour client'
      });
      expect(refund.status).toBe(201);

      const custPay = await request(app).post(`/api/customers/${reseller.body.id}/payments`).send({ amount: 37, payment_method: 'Cash' });
      expect(custPay.status).toBe(200);
      expect(custPay.body.overpayment_wallet_credit).toBe(10);

      const supPay = await request(app).post(`/api/suppliers/${supplier.body.id}/payments`).send({ amount: 100, payment_method: 'Bank' });
      expect(supPay.status).toBe(200);

      const expected = calculateSessionExpectedCash(db, sessionId).expected_cash;
      const close = await request(app).post('/api/register/close').send({ session_id: sessionId, counted_cash: expected });
      expect(close.status).toBe(200);
      expect(close.body.expected_cash).toBe(115);
      expect(close.body.difference).toBe(0);

      expect(skuStock(db, materialId)).toBe(130);
      expect(skuStock(db, 'sku-soap-5l')).toBe(13);
      const wallet: any = db.prepare('SELECT wallet_balance FROM customers WHERE id = ?').get(reseller.body.id);
      expect(wallet.wallet_balance).toBe(56);
      const custTicket: any = db.prepare('SELECT remaining_amount, status FROM customer_debt_tickets WHERE customer_id = ?').get(reseller.body.id);
      expect(custTicket).toMatchObject({ remaining_amount: 0, status: 'PAID' });
      const supTicket: any = db.prepare('SELECT remaining_amount, status FROM supplier_debt_tickets WHERE supplier_id = ?').get(supplier.body.id);
      expect(supTicket).toMatchObject({ remaining_amount: 0, status: 'PAID' });

      const session: any = db.prepare('SELECT status, opening_cash, expected_cash, counted_cash FROM register_sessions WHERE id = ?').get(sessionId);
      expect(session).toMatchObject({ status: 'CLOSED', opening_cash: 100, expected_cash: 115, counted_cash: 115 });

      const customerReport = await request(app).get('/api/reports/sales-by-customer');
      expect(customerReport.status).toBe(200);
      expect(customerReport.body.customer_sales.length).toBeGreaterThanOrEqual(2);

      const vat = await request(app).get(`/api/reports/vat-return?from=${new Date().toISOString().slice(0, 8)}01&to=${new Date().toISOString().slice(0, 10)}`);
      expect([200, 400]).toContain(vat.status);

      const flow = await request(app).get('/api/accounting/cash-flow');
      expect(flow.status).toBe(200);
      expect(typeof flow.body.net_cash_flow).toBe('number');

      const valuation = await request(app).get('/api/accounting/stock-valuation');
      expect(valuation.status).toBe(200);
      expect(valuation.body.total_inventory_valuation).toBeGreaterThan(0);
    });
  });
});

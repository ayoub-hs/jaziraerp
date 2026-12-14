import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, resetTestDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';

describe('PortSwigger Security & Business Logic Vulnerability Suite', () => {
  let db: any;
  let sessionId: string;
  let customerId: string;
  let productId: string;

  beforeEach(async () => {
    db = resetTestDb();

    // Setup open session
    const sessRes = await request(app)
      .post('/api/register/open')
      .send({ counter_name: 'Countertop', opening_cash: 100.0 });
    sessionId = sessRes.body.id;

    // Create a customer with 30 DT wallet balance
    customerId = 'cust_sec_1';
    db.prepare(`
      INSERT INTO customers (id, name, phone, type, wallet_balance, credit_limit, created_at, updated_at)
      VALUES (?, 'Security Test Client', '20111222', 'WHOLESALE', 30.000, 50.000, '2026-10-22', '2026-10-22')
    `).run(customerId);

    // Create a product
    productId = 'prod_sec_1';
    seedSku(db, {
      skuId: productId,
      productName: 'Cahier 96p',
      retailPrice: 2.5,
      wholesalePrice: 2,
      costReference: 1.5,
      stockQty: 50,
      stockCost: 1.5
    });
  });

  describe('1. Business Logic: Numeric & Price Tampering', () => {
    it('rejects negative item quantity', async () => {
      const res = await request(app)
        .post('/api/sales')
        .send({
          session_id: sessionId,
          items: [{ sku_id: productId, quantity: -2, unit_price: 2.500 }],
          cash_paid: 2.500,
          cash_tendered: 2.500
        });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/quantité/i);
    });

    it('rejects zero item quantity', async () => {
      const res = await request(app)
        .post('/api/sales')
        .send({
          session_id: sessionId,
          items: [{ sku_id: productId, quantity: 0, unit_price: 2.500 }],
          cash_paid: 0,
          cash_tendered: 0
        });
      expect(res.status).toBe(400);
    });

    it('rejects negative unit price', async () => {
      const res = await request(app)
        .post('/api/sales')
        .send({
          session_id: sessionId,
          items: [{ sku_id: productId, quantity: 2, unit_price: -5.000 }],
          cash_paid: 0,
          cash_tendered: 0
        });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/unit_price/i);
    });

    it('rejects line discount greater than line subtotal', async () => {
      const res = await request(app)
        .post('/api/sales')
        .send({
          session_id: sessionId,
          items: [{ sku_id: productId, quantity: 2, unit_price: 2.500, discount_amount: 10.000 }],
          cash_paid: 0,
          cash_tendered: 0
        });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/négatif|remise/i);
    });

    it('rejects global total discount greater than subtotal', async () => {
      const res = await request(app)
        .post('/api/sales')
        .send({
          session_id: sessionId,
          items: [{ sku_id: productId, quantity: 2, unit_price: 2.500 }],
          total_discount: 20.000,
          cash_paid: 0,
          cash_tendered: 0
        });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/total_discount.*ne peut pas dépasser le sous-total/i);
    });
  });

  describe('2. Business Logic: Multi-Tender Manipulation & Cash-Out Exploit', () => {
    it('rejects issuing a credit ticket when excess cash is tendered (cash change on credit exploit)', async () => {
      const res = await request(app)
        .post('/api/sales')
        .send({
          session_id: sessionId,
          customer_id: customerId,
          items: [{ sku_id: productId, quantity: 4, unit_price: 2.500 }],
          cash_paid: 0,
          cash_tendered: 10.000,
          credit_amount: 10.000
        });
      expect(res.status).toBe(400);
      expect(res.body.error).toContain('crédit');
    });

    it('rejects issuing credit to an anonymous customer', async () => {
      const res = await request(app)
        .post('/api/sales')
        .send({
          session_id: sessionId,
          customer_id: null,
          items: [{ sku_id: productId, quantity: 2, unit_price: 2.500 }],
          cash_paid: 0,
          cash_tendered: 0,
          credit_amount: 5.000
        });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/client/i);
    });

    it('rejects wallet payment for an anonymous customer', async () => {
      const res = await request(app)
        .post('/api/sales')
        .send({
          session_id: sessionId,
          customer_id: null,
          items: [{ sku_id: productId, quantity: 2, unit_price: 2.500 }],
          cash_paid: 0,
          cash_tendered: 0,
          wallet_paid: 5.000
        });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/client/i);
    });

    it('rejects wallet payment exceeding customer wallet balance', async () => {
      const res = await request(app)
        .post('/api/sales')
        .send({
          session_id: sessionId,
          customer_id: customerId,
          items: [{ sku_id: productId, quantity: 20, unit_price: 2.500 }],
          wallet_paid: 50.000,
          cash_paid: 0,
          cash_tendered: 0
        });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/portefeuille/i);
    });
  });

  describe('3. Business Logic: Lifecycle & State Transitions', () => {
    it('rejects sale processing when register session is closed', async () => {
      await request(app)
        .post('/api/register/close')
        .send({ session_id: sessionId, counted_cash: 100.0, notes: 'Closing' });

      const res = await request(app)
        .post('/api/sales')
        .send({
          session_id: sessionId,
          items: [{ sku_id: productId, quantity: 1, unit_price: 2.500 }],
          cash_paid: 2.500,
          cash_tendered: 2.500
        });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/caisse est fermée|register is closed/i);
    });

    it('rejects double-refunding or refunding on fully refunded sale', async () => {
      const saleRes = await request(app)
        .post('/api/sales')
        .send({
          session_id: sessionId,
          items: [{ sku_id: productId, quantity: 2, unit_price: 2.500 }],
          cash_paid: 5.000,
          cash_tendered: 5.000
        });
      const saleId = saleRes.body.sale.id;
      const saleItemId = saleRes.body.items[0].id;

      const ref1 = await request(app)
        .post(`/api/sales/${saleId}/refund`)
        .send({
          session_id: sessionId,
          client_request_id: 'ref_sec_1',
          items: [{ sale_item_id: saleItemId, quantity: 2 }],
          cash_refunded: 5.000
        });
      expect(ref1.status).toBe(201);

      const ref2 = await request(app)
        .post(`/api/sales/${saleId}/refund`)
        .send({
          session_id: sessionId,
          client_request_id: 'ref_sec_2',
          items: [{ sale_item_id: saleItemId, quantity: 1 }],
          cash_refunded: 2.500
        });
      expect(ref2.status).toBe(400);
      expect(ref2.body.error).toMatch(/intégralement remboursée|Quantité de remboursement invalide/i);
    });

    it('rejects double conversion of an already completed client order', async () => {
      // 1. Open session for counter 'Livraison'
      await request(app)
        .post('/api/register/open')
        .send({ counter_name: 'Livraison', opening_cash: 50.0 });

      // 2. Seed delivery zone
      db.prepare(`
        INSERT INTO delivery_zones (id, name, min_order_amount, delivery_fee, delivery_days, active, created_at)
        VALUES ('zone_sec', 'Zone Test', 0.000, 0.000, 'ALL', 1, '2026-10-22')
      `).run();

      // 3. Create client order
      const ordRes = await request(app)
        .post('/api/orders')
        .send({
          client_request_id: 'ord_sec_req_1',
          customer_id: customerId,
          customer_name: 'Security Test Client',
          customer_phone: '20111222',
          delivery_zone_id: 'zone_sec',
          delivery_address: 'Route de Tunis km 2',
          payment_preference: 'CASH_ON_DELIVERY',
          items: [{ sku_id: productId, quantity: 2 }]
        });
      expect(ordRes.status).toBe(201);
      const orderId = ordRes.body.id;

      // Update status to CONFIRMED
      await request(app)
        .patch(`/api/orders/${orderId}/status`)
        .send({ status: 'CONFIRMED' });

      // First convert
      const conv1 = await request(app)
        .post(`/api/orders/${orderId}/convert`)
        .send({
          client_request_id: 'conv_sec_1',
          cash_paid: ordRes.body.total_ttc,
          cash_tendered: ordRes.body.total_ttc
        });
      expect(conv1.status).toBe(200);

      // Second convert attempt
      const conv2 = await request(app)
        .post(`/api/orders/${orderId}/convert`)
        .send({
          client_request_id: 'conv_sec_2',
          cash_paid: ordRes.body.total_ttc,
          cash_tendered: ordRes.body.total_ttc
        });
      expect(conv2.status).toBe(409);
      expect(conv2.body.error).toMatch(/convertie|entièrement livrée/i);
    });
  });

  describe('4. Input Validation & Brute Force Protection', () => {
    it('handles SQL injection characters safely in queries', async () => {
      const sqlInjectionPayload = "'; DROP TABLE sales; --";
      const res = await request(app)
        .get(`/api/commercial-paper?search=${encodeURIComponent(sqlInjectionPayload)}`);
      expect(res.status).toBe(200);

      const tableCheck = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='sales'").get();
      expect(tableCheck).toBeDefined();
    });

    it('rejects non-existent cashier authentication and invalid PIN', async () => {
      const res = await request(app)
        .post('/api/cashiers/verify-pin')
        .send({
          pin: '9999'
        });
      expect(res.status).toBe(401);
      expect(res.body.error).toMatch(/incorrect/i);
    });
  });
});

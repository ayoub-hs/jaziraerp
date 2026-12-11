import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { createSale } from '../services/saleService.js';

const CUSTOMER = 'cust-exchange';

function seed(): void {
  seedSku(getDb(), {
    skuId: 'sku-exchange',
    productName: 'Article échange',
    retailPrice: 10,
    costReference: 4,
    stockQty: 20
  });
  getDb().prepare(`
    INSERT INTO customers (id, name, type, wallet_balance, created_at, updated_at)
    VALUES (?, 'Client échange', 'RETAIL', 0, '2026-12-11', '2026-12-11')
  `).run(CUSTOMER);
}

async function openRegister(): Promise<string> {
  const res = await request(app).post('/api/register/open').send({
    counter_name: 'Comptoir échange',
    opening_cash: 0
  });
  expect(res.status).toBe(201);
  return res.body.id as string;
}

async function sell(quantity: number, options: Record<string, unknown> = {}) {
  return request(app).post('/api/sales').send({
    customer_id: CUSTOMER,
    items: [{ sku_id: 'sku-exchange', quantity, unit_price: 10 }],
    cash_paid: 10 * quantity,
    cash_tendered: 10 * quantity,
    ...options
  });
}

async function refundOne(saleId: string, saleItemId: string) {
  const res = await request(app)
    .post(`/api/sales/${saleId}/refund`)
    .send({
      items: [{ sale_item_id: saleItemId, quantity: 1 }],
      cash_refunded: 10
    });
  expect(res.status).toBe(201);
  return res.body;
}

describe('exchange: refund + linked replacement sale', () => {
  beforeEach(() => {
    resetTestDb();
    seed();
  });

  it('links the replacement sale to the refund and keeps both documents', async () => {
    const sessionId = await openRegister();
    const sale = await sell(2);
    expect(sale.status).toBe(201);
    const refund = await refundOne(sale.body.id, sale.body.items[0].id);

    const replacement = await request(app).post('/api/sales').send({
      session_id: sessionId,
      customer_id: CUSTOMER,
      items: [{ sku_id: 'sku-exchange', quantity: 1, unit_price: 10 }],
      cash_paid: 10,
      cash_tendered: 10,
      exchange_refund_id: refund.id
    });
    expect(replacement.status).toBe(201);
    expect(replacement.body.exchange_refund_id).toBe(refund.id);

    const storedSale: any = getDb()
      .prepare('SELECT exchange_refund_id FROM sales WHERE id = ?')
      .get(replacement.body.id);
    expect(storedSale.exchange_refund_id).toBe(refund.id);
    const storedRefund: any = getDb()
      .prepare('SELECT exchange_sale_id FROM refunds WHERE id = ?')
      .get(refund.id);
    expect(storedRefund.exchange_sale_id).toBe(replacement.body.id);

    // Both documents still exist and stock reflects sale - refund + replacement.
    const counts: any = getDb().prepare(`
      SELECT (SELECT COUNT(*) FROM sales) AS sales,
             (SELECT COUNT(*) FROM refunds) AS refunds,
             (SELECT COUNT(*) FROM credit_notes) AS notes
    `).get();
    expect(counts).toMatchObject({ sales: 2, refunds: 1, notes: 1 });
  });

  it('rejects an unknown, already-linked refund or another customer', async () => {
    const sessionId = await openRegister();
    const sale = await sell(2);
    const refund = await refundOne(sale.body.id, sale.body.items[0].id);

    getDb().prepare(`
      INSERT INTO customers (id, name, type, wallet_balance, created_at, updated_at)
      VALUES ('cust-other', 'Autre client', 'RETAIL', 0, '2026-12-11', '2026-12-11')
    `).run();

    const unknown = await request(app).post('/api/sales').send({
      session_id: sessionId,
      customer_id: CUSTOMER,
      items: [{ sku_id: 'sku-exchange', quantity: 1, unit_price: 10 }],
      cash_paid: 10,
      cash_tendered: 10,
      exchange_refund_id: 'missing-refund'
    });
    expect(unknown.status).toBe(404);
    expect(unknown.body.code).toBe('EXCHANGE_REFUND_NOT_FOUND');

    const wrongCustomer = await request(app).post('/api/sales').send({
      session_id: sessionId,
      customer_id: 'cust-other',
      items: [{ sku_id: 'sku-exchange', quantity: 1, unit_price: 10 }],
      cash_paid: 10,
      cash_tendered: 10,
      exchange_refund_id: refund.id
    });
    expect(wrongCustomer.status).toBe(409);
    expect(wrongCustomer.body.code).toBe('EXCHANGE_CUSTOMER_MISMATCH');

    const first = await request(app).post('/api/sales').send({
      session_id: sessionId,
      customer_id: CUSTOMER,
      items: [{ sku_id: 'sku-exchange', quantity: 1, unit_price: 10 }],
      cash_paid: 10,
      cash_tendered: 10,
      exchange_refund_id: refund.id
    });
    expect(first.status).toBe(201);

    const second = await request(app).post('/api/sales').send({
      session_id: sessionId,
      customer_id: CUSTOMER,
      items: [{ sku_id: 'sku-exchange', quantity: 1, unit_price: 10 }],
      cash_paid: 10,
      cash_tendered: 10,
      exchange_refund_id: refund.id
    });
    expect(second.status).toBe(409);
    expect(second.body.code).toBe('EXCHANGE_ALREADY_LINKED');
  });

  it('is idempotent on replay and refused in SYNC mode', async () => {
    const sessionId = await openRegister();
    const sale = await sell(2);
    const refund = await refundOne(sale.body.id, sale.body.items[0].id);

    const payload = {
      session_id: sessionId,
      customer_id: CUSTOMER,
      items: [{ sku_id: 'sku-exchange', quantity: 1, unit_price: 10 }],
      cash_paid: 10,
      cash_tendered: 10,
      exchange_refund_id: refund.id,
      client_request_id: 'exchange-replay-1'
    };
    const first = await request(app).post('/api/sales').send(payload);
    expect(first.status).toBe(201);
    const replay = await request(app).post('/api/sales').send(payload);
    expect(replay.status).toBe(201);
    expect(replay.body.id).toBe(first.body.id);

    expect(() => createSale(getDb(), {
      session_id: sessionId,
      customer_id: CUSTOMER,
      items: [{ sku_id: 'sku-exchange', quantity: 1, unit_price: 10 }],
      cash_paid: 10,
      cash_tendered: 10,
      exchange_refund_id: refund.id
    }, { mode: 'SYNC' })).toThrowError(/enregistrée en ligne/);
  });
});

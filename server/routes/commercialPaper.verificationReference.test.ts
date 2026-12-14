import { beforeEach, describe, expect, it } from 'vitest';
import { app, request, resetTestDb, getDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';

/**
 * T16 (audit fix 2026-12): an optional bank-platform verification reference
 * for cheques (law 2024-41 context) on sale and payment entry. Stored on the
 * commercial paper / customer payment, shown in Effets and its CSV, and
 * never blocking a sale (the >30,000 DT warning is UI-only; accountant
 * confirmation of the field/warning pair is still pending).
 */

let sessionId = '';
let customerId = '';

beforeEach(async () => {
  resetTestDb();
  seedSku(getDb(), {
    skuId: 'sku-cheque', productName: 'Article chèque', retailPrice: 10,
    wholesalePrice: 8, stockQty: 100, stockCost: 4
  });
  const t = new Date().toISOString();
  getDb().prepare(`INSERT INTO customers (id, name, type, wallet_balance, created_at, updated_at)
    VALUES ('cust-cheque', 'Client Chèque', 'RETAIL', 0, ?, ?)`).run(t, t);
  customerId = 'cust-cheque';
  const opened = await request(app).post('/api/register/open')
    .send({ counter_name: 'Countertop', opening_cash: 0 });
  sessionId = opened.body.id;
});

describe('cheque verification reference (T16)', () => {
  it('stores the reference from a POS cheque sale on its commercial paper', async () => {
    const sale = await request(app).post('/api/sales').send({
      session_id: sessionId,
      customer_id: customerId,
      items: [{ sku_id: 'sku-cheque', quantity: 1, unit_price: 10 }],
      check_paid: 10,
      check_number: 'CHQ-REF-1',
      check_bank: 'BIAT',
      cheque_reference: 'VERIF-2026-001'
    });
    expect(sale.status).toBe(201);

    const paper: any = getDb().prepare(
      "SELECT verification_reference FROM commercial_paper WHERE type = 'CHEQUE' ORDER BY rowid DESC LIMIT 1"
    ).get();
    expect(paper.verification_reference).toBe('VERIF-2026-001');

    const list = await request(app).get('/api/commercial-paper');
    expect(list.status).toBe(200);
    const row = (list.body as any[]).find(p => p.paper_number === 'CHQ-REF-1');
    expect(row.verification_reference).toBe('VERIF-2026-001');
  });

  it('keeps the field optional: a cheque sale without a reference still succeeds, even above 30,000 DT', async () => {
    const sale = await request(app).post('/api/sales').send({
      session_id: sessionId,
      customer_id: customerId,
      items: [{ sku_id: 'sku-cheque', quantity: 1, unit_price: 31000 }],
      check_paid: 31000,
      check_number: 'CHQ-BIG-1',
      check_bank: 'BIAT'
    });
    expect(sale.status).toBe(201);
    const paper: any = getDb().prepare(
      "SELECT verification_reference FROM commercial_paper WHERE paper_number = 'CHQ-BIG-1'"
    ).get();
    expect(paper.verification_reference).toBeNull();
  });

  it('stores the reference from the Effets (commercial paper) creation form endpoint', async () => {
    const created = await request(app).post('/api/commercial-paper').send({
      type: 'CHEQUE',
      direction: 'CLIENT',
      paper_number: 'CHQ-EFFET-1',
      bank_name: 'BIAT',
      amount: 250,
      drawer_name: 'Client Chèque',
      customer_id: customerId,
      issue_date: new Date().toISOString().slice(0, 10),
      verification_reference: 'VERIF-EFFET-9'
    });
    expect(created.status).toBe(201);
    expect(created.body.verification_reference).toBe('VERIF-EFFET-9');
  });

  it('stores the reference on a customer payment entry', async () => {
    // Give the customer a debt via a credit sale, then repay by transfer.
    const creditSale = await request(app).post('/api/sales').send({
      session_id: sessionId,
      customer_id: customerId,
      items: [{ sku_id: 'sku-cheque', quantity: 2, unit_price: 10 }],
      credit_amount: 20
    });
    expect(creditSale.status).toBe(201);

    const payment = await request(app).post(`/api/customers/${customerId}/payments`).send({
      amount: 20,
      payment_method: 'TRANSFER',
      channel: 'BACKOFFICE',
      reference: 'VIR-2026-77',
      client_request_id: 'pay-ref-1'
    });
    expect(payment.status).toBe(200);
    const row: any = getDb().prepare(
      'SELECT verification_reference FROM customer_payments ORDER BY rowid DESC LIMIT 1'
    ).get();
    expect(row.verification_reference).toBe('VIR-2026-77');
  });
});

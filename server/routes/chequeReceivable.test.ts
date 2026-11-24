import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, resetTestDb, getDb } from '../../tests/testApp.js';
import { businessDateISO } from '../utils/businessDate.js';

function seed() {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, status)
    VALUES ('ses-chq', 'SES-CHQ', 'Countertop', ?, 0, 'OPEN')
  `).run(now);
  db.prepare(`
    INSERT INTO product_families (id, name, category, type, created_at, updated_at)
    VALUES ('fam-chq', 'Famille', 'Test', 'RESALE', ?, ?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO products (id, family_id, name, size_label, barcode, stock_quantity, retail_price, wholesale_price, created_at, updated_at)
    VALUES ('prod-chq', 'fam-chq', 'Produit', 'Piece', '619000009001', 100, 10, 10, ?, ?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO customers (id, name, type, wallet_balance, created_at, updated_at)
    VALUES ('cust-chq', 'Client Chèque', 'RETAIL', 0, ?, ?)
  `).run(now, now);
  return db;
}

function saleBody(overrides: Record<string, unknown> = {}) {
  return {
    session_id: 'ses-chq',
    customer_id: 'cust-chq',
    items: [{ product_id: 'prod-chq', quantity: 5, unit_price: 10 }],
    cash_paid: 20,
    cash_tendered: 20,
    check_paid: 30,
    check_number: 'CHQ-RECV-1',
    check_bank: 'BIAT',
    ...overrides
  };
}

async function clearPaper(paperId: string) {
  const deposit = await request(app)
    .put(`/api/commercial-paper/${paperId}/status`)
    .send({ status: 'DEPOSE', deposit_bank: 'BIAT' });
  expect(deposit.status).toBe(200);
  const cleared = await request(app)
    .put(`/api/commercial-paper/${paperId}/status`)
    .send({ status: 'ENCAISSE', clearance_date: businessDateISO() });
  expect(cleared.status).toBe(200);
  return cleared;
}

describe('cheque/traite receivable until clearance', () => {
  beforeEach(() => {
    resetTestDb();
    seed();
  });

  it('keeps a cheque sale as customer debt until the paper is ENCAISSE', async () => {
    const sale = await request(app).post('/api/sales').send(saleBody());
    expect(sale.status).toBe(201);

    const db = getDb();
    const ticket: any = db.prepare(
      'SELECT id, total_amount, remaining_amount, status FROM customer_debt_tickets WHERE sale_id = ?'
    ).get(sale.body.id);
    expect(ticket).toMatchObject({ total_amount: 30, remaining_amount: 30, status: 'UNPAID' });

    const paper: any = db.prepare(
      'SELECT id, status, debt_ticket_id FROM commercial_paper WHERE sale_id = ?'
    ).get(sale.body.id);
    expect(paper.status).toBe('EN_PORTEFEUILLE');
    expect(paper.debt_ticket_id).toBe(ticket.id);

    const before = await request(app).get('/api/accounting/cash-flow');
    expect(before.status).toBe(200);
    expect(before.body.money_in.sales_check).toBe(0);
    expect(before.body.money_in.sales_cash).toBe(20);
    expect(before.body.money_in.total_in).toBe(20);

    const cleared = await clearPaper(paper.id);
    expect(cleared.body.debt_settlement.amount_allocated).toBe(30);

    const paidTicket: any = db.prepare(
      'SELECT remaining_amount, status FROM customer_debt_tickets WHERE id = ?'
    ).get(ticket.id);
    expect(paidTicket).toMatchObject({ remaining_amount: 0, status: 'PAID' });

    const payment: any = db.prepare(
      'SELECT payment_method, channel, amount FROM customer_payments WHERE customer_id = ?'
    ).get('cust-chq');
    expect(payment).toMatchObject({ payment_method: 'CHEQUE', channel: 'INSTRUMENT', amount: 30 });

    const after = await request(app).get('/api/accounting/cash-flow');
    expect(after.body.money_in.sales_check).toBe(30);
    expect(after.body.money_in.customer_debt_repayments).toBe(0);
    expect(after.body.money_in.total_in).toBe(50);
  });

  it('leaves the debt open when the cheque bounces', async () => {
    const sale = await request(app).post('/api/sales').send(saleBody({ check_number: 'CHQ-BOUNCE-1' }));
    expect(sale.status).toBe(201);

    const db = getDb();
    const paper: any = db.prepare('SELECT id FROM commercial_paper WHERE sale_id = ?').get(sale.body.id);
    const ticket: any = db.prepare('SELECT id, remaining_amount, status FROM customer_debt_tickets WHERE sale_id = ?').get(sale.body.id);

    await request(app).put(`/api/commercial-paper/${paper.id}/status`).send({ status: 'DEPOSE', deposit_bank: 'BIAT' });
    const bounced = await request(app).put(`/api/commercial-paper/${paper.id}/status`).send({ status: 'IMPAYE' });
    expect(bounced.status).toBe(200);

    const after: any = db.prepare('SELECT remaining_amount, status FROM customer_debt_tickets WHERE id = ?').get(ticket.id);
    expect(after).toMatchObject({ remaining_amount: 30, status: 'UNPAID' });
  });

  it('credits the wallet when a cleared cheque was already paid in cash', async () => {
    const sale = await request(app).post('/api/sales').send(saleBody({ check_number: 'CHQ-DOUBLE-1' }));
    expect(sale.status).toBe(201);

    const payment = await request(app)
      .post('/api/customers/cust-chq/payments')
      .send({ amount: 30, payment_method: 'CASH', notes: 'Client paie la dette avant encaissement' });
    expect(payment.status).toBe(200);

    const db = getDb();
    const paper: any = db.prepare('SELECT id FROM commercial_paper WHERE sale_id = ?').get(sale.body.id);
    const cleared = await clearPaper(paper.id);
    expect(cleared.status).toBe(200);

    const customer: any = db.prepare('SELECT wallet_balance FROM customers WHERE id = ?').get('cust-chq');
    expect(customer.wallet_balance).toBe(30);
    const instrumentPayment: any = db.prepare(
      "SELECT amount, channel FROM customer_payments WHERE channel = 'INSTRUMENT'"
    ).get();
    expect(instrumentPayment).toMatchObject({ amount: 30, channel: 'INSTRUMENT' });
  });

  it('settles a manual customer paper only at clearance and rejects immediate cheque payments', async () => {
    const sale = await request(app).post('/api/sales').send({
      session_id: 'ses-chq',
      customer_id: 'cust-chq',
      items: [{ product_id: 'prod-chq', quantity: 1, unit_price: 10 }],
      credit_amount: 10
    });
    expect(sale.status).toBe(201);

    const paper = await request(app).post('/api/commercial-paper').send({
      paper_number: 'CHQ-MANUAL-1',
      type: 'CHEQUE',
      direction: 'RECEIVED',
      bank_name: 'BIAT',
      amount: 10,
      drawer_name: 'Client Chèque',
      customer_id: 'cust-chq'
    });
    expect(paper.status).toBe(201);

    const db = getDb();
    const ticket: any = db.prepare(
      'SELECT id, remaining_amount, status FROM customer_debt_tickets WHERE sale_id = ?'
    ).get(sale.body.id);
    expect(ticket).toMatchObject({ remaining_amount: 10, status: 'UNPAID' });

    const immediate = await request(app)
      .post('/api/customers/cust-chq/payments')
      .send({ amount: 10, payment_method: 'Chèque' });
    expect(immediate.status).toBe(400);
    expect(immediate.body.code).toBe('INSTRUMENT_REQUIRES_PAPER');
    expect((db.prepare('SELECT remaining_amount FROM customer_debt_tickets WHERE id = ?').get(ticket.id) as any).remaining_amount).toBe(10);

    const cleared = await clearPaper(paper.body.id);
    expect(cleared.status).toBe(200);
    const after: any = db.prepare('SELECT remaining_amount, status FROM customer_debt_tickets WHERE id = ?').get(ticket.id);
    expect(after).toMatchObject({ remaining_amount: 0, status: 'PAID' });
    const instrumentPayment: any = db.prepare(
      "SELECT amount, channel, payment_method FROM customer_payments WHERE customer_id = 'cust-chq' AND channel = 'INSTRUMENT'"
    ).get();
    expect(instrumentPayment).toMatchObject({ amount: 10, channel: 'INSTRUMENT', payment_method: 'CHEQUE' });
  });

  it('requires a customer for a cheque or traite tender', async () => {
    const cheque = await request(app).post('/api/sales').send(saleBody({ customer_id: null }));
    expect(cheque.status).toBe(400);
    expect(cheque.body.error).toMatch(/compte client/i);

    const traite = await request(app).post('/api/sales').send({
      session_id: 'ses-chq',
      customer_id: null,
      items: [{ product_id: 'prod-chq', quantity: 1, unit_price: 10 }],
      cash_paid: 0,
      traite_paid: 10,
      traite_number: 'TRT-NOCUST-1',
      traite_bank: 'BIAT',
      traite_due_date: '2026-12-31'
    });
    expect(traite.status).toBe(400);
  });

  it('keeps a client device receipt number and falls back on a duplicate', async () => {
    const day = businessDateISO().replace(/-/g, '');
    const receiptNumber = `REC-AB12CD-${day}-0001`;
    const payload = {
      session_id: 'ses-chq',
      customer_id: null,
      items: [{ product_id: 'prod-chq', quantity: 5, unit_price: 10 }],
      cash_paid: 50,
      cash_tendered: 50,
      device_id: 'AB12CD',
      receipt_number: receiptNumber
    };
    const first = await request(app).post('/api/sales').send(payload);
    expect(first.status).toBe(201);
    expect(first.body.receipt_number).toBe(receiptNumber);

    const second = await request(app).post('/api/sales').send(payload);
    expect(second.status).toBe(201);
    expect(second.body.receipt_number).not.toBe(receiptNumber);
    expect(second.body.receipt_number).toMatch(/^REC-AB12CD-\d{8}-\d{4}$/);
  });
});

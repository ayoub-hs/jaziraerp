import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, getDb, resetTestDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';

function seed() {
  getDb().prepare(`
    INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, status)
    VALUES ('ses-settle', 'SES-SETTLE', 'Countertop', ?, 0, 'OPEN')
  `).run(new Date().toISOString());
  seedSku(getDb(), {
    skuId: 'prod-settle',
    productName: 'Produit Règlement',
    variantLabel: 'Pièce',
    retailPrice: 10,
    wholesalePrice: 10,
    stockQty: 100,
    stockCost: 5,
    barcodes: [{ barcode: '619000009055', isPrimary: true }]
  });
}

function body(overrides: Record<string, unknown> = {}) {
  return {
    session_id: 'ses-settle',
    items: [{ sku_id: 'prod-settle', quantity: 1, unit_price: 10 }],
    cash_paid: 10,
    cash_tendered: 10,
    ...overrides
  };
}

async function createSale(overrides: Record<string, unknown> = {}) {
  const res = await request(app).post('/api/sales').send(body(overrides));
  expect(res.status).toBe(201);
  return res.body;
}

describe('sale settlement status', () => {
  beforeEach(() => {
    resetTestDb();
    seed();
  });

  it('marks a three-way cash/card/transfer sale as PAID with the full amount', async () => {
    const sale = await createSale({ cash_paid: 3, cash_tendered: 3, card_paid: 3, transfer_paid: 4 });
    const list = await request(app).get('/api/sales?limit=10');
    expect(list.status).toBe(200);
    const row = list.body.find((item: any) => item.id === sale.id);
    expect(row.settlement_status).toBe('PAID');
    expect(row.amount_paid).toBe(10);
    expect(row.amount_receivable).toBe(0);
    expect(row.cash_paid).toBe(3);
    expect(row.card_paid).toBe(3);
    expect(row.transfer_paid).toBe(4);
  });

  it('never marks a credit sale as PAID', async () => {
    const customer = await request(app).post('/api/customers').send({ name: 'Client Crédit', type: 'RETAIL' });
    expect(customer.status).toBe(201);

    const pureCredit = await createSale({
      customer_id: customer.body.id,
      cash_paid: 0,
      cash_tendered: 0,
      credit_amount: 10
    });
    const detail = await request(app).get(`/api/sales/${pureCredit.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.settlement_status).toBe('CREDIT');
    expect(detail.body.amount_credited).toBe(10);
    expect(detail.body.amount_paid).toBe(0);
    expect(detail.body.amount_receivable).toBe(10);

    const partial = await createSale({
      customer_id: customer.body.id,
      cash_paid: 4,
      cash_tendered: 4,
      credit_amount: 6
    });
    const partialDetail = await request(app).get(`/api/sales/${partial.id}`);
    expect(partialDetail.body.settlement_status).toBe('PARTIALLY_PAID');
    expect(partialDetail.body.amount_paid).toBe(4);
    expect(partialDetail.body.amount_credited).toBe(6);
    expect(partialDetail.body.amount_receivable).toBe(6);
  });

  it('keeps a cheque receivable until ENCAISSE and then reports PAID', async () => {
    const customer = await request(app).post('/api/customers').send({ name: 'Client Chèque', type: 'RETAIL' });
    expect(customer.status).toBe(201);

    const sale = await createSale({
      customer_id: customer.body.id,
      cash_paid: 0,
      cash_tendered: 0,
      check_paid: 10,
      check_number: `CHQ-SETTLE-${Date.now()}`,
      check_bank: 'BIAT'
    });

    const before = await request(app).get(`/api/sales/${sale.id}`);
    expect(before.body.settlement_status).toBe('RECEIVABLE');
    expect(before.body.amount_paid).toBe(0);
    expect(before.body.amount_receivable).toBe(10);
    expect(before.body.cheque_pending_amount).toBe(10);

    const paper: any = getDb()
      .prepare("SELECT id, status FROM commercial_paper WHERE sale_id = ? AND type = 'CHEQUE'")
      .get(sale.id);
    expect(paper?.status).toBe('EN_PORTEFEUILLE');

    const deposited = await request(app)
      .put(`/api/commercial-paper/${paper.id}/status`)
      .send({ status: 'DEPOSE', deposit_bank: 'BIAT' });
    expect(deposited.status).toBe(200);

    const cleared = await request(app)
      .put(`/api/commercial-paper/${paper.id}/status`)
      .send({ status: 'ENCAISSE' });
    expect(cleared.status).toBe(200);

    const after = await request(app).get(`/api/sales/${sale.id}`);
    expect(after.body.settlement_status).toBe('PAID');
    expect(after.body.amount_paid).toBe(10);
    expect(after.body.amount_receivable).toBe(0);
    expect(after.body.cheque_cleared_amount).toBe(10);
    expect(after.body.cheque_pending_amount).toBe(0);
  });
});

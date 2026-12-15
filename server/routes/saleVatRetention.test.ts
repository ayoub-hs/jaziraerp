import { beforeEach, describe, expect, it } from 'vitest';
import { app, request, resetTestDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { businessDateISO } from '../utils/businessDate.js';

function m(value: unknown): number {
  return Math.round(Number(value) * 1000);
}

describe('25 % VAT retention — Code TVA art. 19 bis', () => {
  let db: any;
  let sessionId: string;

  beforeEach(async () => {
    db = resetTestDb();
    seedSku(db, {
      skuId: 'sku-retention',
      productName: 'Article retenue',
      retailPrice: 1000,
      stockQty: 50,
      stockCost: 600
    });
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO customers (
        id, name, phone, address, city, postal_code, country, public_entity,
        type, wallet_balance, credit_limit, created_at, updated_at
      ) VALUES ('cust-public', 'Municipalité de Test', '+21670000000', '1 rue de la Mairie',
        'Tunis', '1000', 'TN', 1, 'RETAIL', 0, NULL, ?, ?)
    `).run(now, now);
    db.prepare(`
      INSERT INTO customers (
        id, name, phone, address, city, postal_code, country, public_entity,
        type, wallet_balance, credit_limit, created_at, updated_at
      ) VALUES ('cust-private', 'Client Privé', '+21670000001', '2 rue du Client',
        'Tunis', '1000', 'TN', 0, 'RETAIL', 0, NULL, ?, ?)
    `).run(now, now);
    const opened = await request(app).post('/api/register/open').send({ counter_name: 'Retenue', opening_cash: 0 });
    sessionId = opened.body.id;
  });

  it('withholds 25 % of the VAT on a public entity sale of 1.000 DT TTC or more', async () => {
    // 1.000 TTC at 19 %: HT 840.336, VAT 159.664, retention 39.916; with the
    // T10 timbre the amount to collect is 960.084 + 1.000 = 961.084.
    const sale = await request(app).post('/api/sales').send({
      session_id: sessionId,
      customer_id: 'cust-public',
      document_type: 'FACTURE',
      items: [{ sku_id: 'sku-retention', quantity: 1, unit_price: 1000 }],
      cash_paid: 961.084,
      cash_tendered: 961.084
    });

    expect(sale.status, JSON.stringify(sale.body)).toBe(201);
    expect(m(sale.body.tva_amount)).toBe(159664);
    expect(m(sale.body.vat_retention_paid)).toBe(39916);
    expect(sale.body.vat_retention_rate).toBe(25);
    expect(m(sale.body.amount_to_collect)).toBe(961084);
    expect(m(sale.body.total_due)).toBe(1001000);

    const row: any = db.prepare('SELECT vat_retention_paid, vat_retention_base, vat_retention_rate, document_type FROM sales WHERE id = ?').get(sale.body.sale_id);
    expect([m(row.vat_retention_paid), m(row.vat_retention_base), row.vat_retention_rate, row.document_type])
      .toEqual([39916, 159664, 25, 'FACTURE']);

    const day = businessDateISO();
    const vatReturn = await request(app).get(`/api/reports/vat-return?from=${day}&to=${day}`);
    expect(vatReturn.status).toBe(200);
    expect(m(vatReturn.body.net_sales.vat)).toBe(159664);
    expect(m(vatReturn.body.vat_retention.net)).toBe(39916);
  });

  it('does not withhold for a private customer, below 1.000 DT, or an explicit NONE override', async () => {
    const privateSale = await request(app).post('/api/sales').send({
      session_id: sessionId,
      customer_id: 'cust-private',
      items: [{ sku_id: 'sku-retention', quantity: 1, unit_price: 1000 }],
      cash_paid: 1000
    });
    expect(privateSale.status).toBe(201);
    expect(m(privateSale.body.vat_retention_paid)).toBe(0);

    const smallSale = await request(app).post('/api/sales').send({
      session_id: sessionId,
      customer_id: 'cust-public',
      items: [{ sku_id: 'sku-retention', quantity: 1, unit_price: 999 }],
      cash_paid: 999
    });
    expect(smallSale.status).toBe(201);
    expect(m(smallSale.body.vat_retention_paid)).toBe(0);

    const exemptSale = await request(app).post('/api/sales').send({
      session_id: sessionId,
      customer_id: 'cust-public',
      vat_retention_override: 'NONE',
      items: [{ sku_id: 'sku-retention', quantity: 1, unit_price: 1000 }],
      cash_paid: 1000
    });
    expect(exemptSale.status).toBe(201);
    expect(m(exemptSale.body.vat_retention_paid)).toBe(0);
  });

  it('keeps the retention out of the drawer and reports it as a non-cash Z tender', async () => {
    const sale = await request(app).post('/api/sales').send({
      session_id: sessionId,
      customer_id: 'cust-public',
      items: [{ sku_id: 'sku-retention', quantity: 1, unit_price: 1000 }],
      cash_paid: 960.084
    });
    expect(sale.status).toBe(201);

    const close = await request(app).post('/api/register/close').send({
      session_id: sessionId,
      counted_cash: 960.084
    });
    expect(close.status, JSON.stringify(close.body)).toBe(200);
    expect(m(close.body.payments.vat_retention_total)).toBe(39916);
    expect(m(close.body.payments.cash_paid)).toBe(960084);
    expect(m(close.body.expected_cash)).toBe(960084);
    expect(m(close.body.difference)).toBe(0);
  });

  it('reverses the retention on a full refund and pays back only the net cash', async () => {
    const sale = await request(app).post('/api/sales').send({
      session_id: sessionId,
      customer_id: 'cust-public',
      items: [{ sku_id: 'sku-retention', quantity: 1, unit_price: 1000 }],
      cash_paid: 960.084
    });
    expect(sale.status).toBe(201);

    const refund = await request(app).post(`/api/sales/${sale.body.sale_id}/refund`).send({
      session_id: sessionId,
      items: [{ sale_item_id: sale.body.items[0].id, quantity: 1 }],
      cash_refunded: 960.084,
      reason: 'Retention refund test'
    });

    expect(refund.status, JSON.stringify(refund.body)).toBe(201);
    expect(m(refund.body.total_refunded)).toBe(1000000);
    expect(m(refund.body.vat_retention_reversed)).toBe(39916);
    expect(m(refund.body.cash_refunded)).toBe(960084);
    expect(m(refund.body.credit_note.vat_retention_reversed)).toBe(39916);

    const row: any = db.prepare('SELECT vat_retention_reversed FROM refunds WHERE id = ?').get(refund.body.id);
    expect(m(row.vat_retention_reversed)).toBe(39916);
  });
});

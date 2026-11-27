import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { getSkuOriginStock, recordStockMove } from '../services/stockLedgerService.js';
import { businessDateISO } from '../utils/businessDate.js';
import { round3 } from '../utils/money.js';

function seed(options: { invoiceQty?: number; libreQty?: number; price?: number } = {}) {
  const db = resetTestDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
    VALUES ('ses-refund', 'SES-REFUND', 'Countertop', ?, 0, 0, 'OPEN')
  `).run(now);
  seedSku(db, {
    skuId: 'sku-refund',
    productName: 'Article remboursé',
    retailPrice: options.price ?? 10,
    wholesalePrice: options.price ?? 10,
    stockQty: options.invoiceQty ?? 10,
    stockCost: 4,
    stockOrigin: 'INVOICE'
  });
  if ((options.libreQty ?? 0) > 0) {
    recordStockMove(db, {
      skuId: 'sku-refund',
      qtyBase: options.libreQty!,
      unitCost: 2,
      moveType: 'OPENING',
      sourceType: 'TEST',
      stockOrigin: 'NO_INVOICE',
      idempotencyKey: 'test-refund-libre'
    });
  }
  db.prepare("INSERT INTO settings (key, value) VALUES ('fiscal_origin_mode', 'ENABLED') ON CONFLICT(key) DO UPDATE SET value = 'ENABLED'").run();
  db.prepare("INSERT INTO settings (key, value) VALUES ('comptoir_stock_priority', 'LIBRE') ON CONFLICT(key) DO UPDATE SET value = 'LIBRE'").run();
  return db;
}

async function sellTicket(quantity: number) {
  const price = Number((getDb().prepare("SELECT retail_price FROM skus WHERE id = 'sku-refund'").get() as any).retail_price);
  const res = await request(app).post('/api/sales').send({
    session_id: 'ses-refund',
    date: new Date().toISOString(),
    items: [{ sku_id: 'sku-refund', quantity, unit_price: price }],
    cash_paid: round3(quantity * price),
    cash_tendered: round3(quantity * price)
  });
  expect(res.status).toBe(201);
  return res.body;
}

async function invoice(saleId: string, saleItemId: string, quantity: number) {
  return request(app).post('/api/fiscal-invoices').send({
    sale_id: saleId,
    date: new Date().toISOString(),
    items: [{ sale_item_id: saleItemId, quantity }]
  });
}

async function refund(saleId: string, saleItemId: string, quantity: number) {
  return request(app).post(`/api/sales/${saleId}/refund`).send({
    session_id: 'ses-refund',
    date: new Date().toISOString(),
    reason: 'Retour client',
    items: [{ sale_item_id: saleItemId, quantity }]
  });
}

describe('deferred invoice refunds and cancellation', () => {
  beforeEach(() => {
    seed({ invoiceQty: 10, libreQty: 5 });
  });

  it('links the avoir to the deferred invoice and reverses only its fiscal VAT', async () => {
    const sale = await sellTicket(15);
    const item = sale.items[0];
    expect(item.invoice_qty).toBe(10);
    expect(item.libre_qty).toBe(5);
    const created = await invoice(sale.sale_id, item.id, 10);
    expect(created.status).toBe(201);

    const returned = await refund(sale.sale_id, item.id, 4);
    expect(returned.status).toBe(201);
    expect(returned.body.fiscal_invoice_id).toBe(created.body.id);
    expect(returned.body.credit_note.fiscal_invoice_id).toBe(created.body.id);
    expect(returned.body.fiscal_refunded_tva).toBeGreaterThan(0);
    expect(returned.body.fiscal_refunded_tva).toBeLessThanOrEqual(returned.body.refunded_tva);

    const db = getDb();
    const line: any = db.prepare('SELECT invoice_qty_returned, invoiced_qty_returned FROM sale_items WHERE id = ?').get(item.id);
    expect(line.invoice_qty_returned).toBe(4);
    expect(line.invoiced_qty_returned).toBe(4);
    expect(getSkuOriginStock(db, 'sku-refund', 'INVOICE')).toBe(4);
    expect(getSkuOriginStock(db, 'sku-refund', 'NO_INVOICE')).toBe(0);

    const pending = await request(app).get('/api/reports/pending-invoices');
    expect(pending.body.totals.remaining_ttc).toBe(0);

    const vat = await request(app)
      .get(`/api/reports/vat-return?from=${businessDateISO()}&to=${businessDateISO()}`);
    expect(vat.status).toBe(200);
    expect(vat.body.fiscal_invoices.vat).toBe(created.body.tva_amount);
    expect(vat.body.refunds.vat).toBe(returned.body.fiscal_refunded_tva);
    expect(vat.body.net_sales.vat).toBe(round3(created.body.tva_amount - returned.body.fiscal_refunded_tva));
    // The timbre is a document duty and is never refunded by the avoir.
    expect(returned.body.credit_note.total_ttc).toBe(returned.body.fiscal_refunded_ht + returned.body.fiscal_refunded_fodec + returned.body.fiscal_refunded_tva);
  });

  it('reduces the pending quantity when the returned goods were not yet invoiced and creates no fiscal VAT', async () => {
    const sale = await sellTicket(15);
    const item = sale.items[0];
    const returned = await refund(sale.sale_id, item.id, 3);
    expect(returned.status).toBe(201);
    expect(returned.body.fiscal_invoice_id).toBeNull();
    expect(returned.body.fiscal_refunded_tva).toBe(0);

    const pending = await request(app).get('/api/reports/pending-invoices');
    expect(pending.body.rows[0].remaining_qty).toBe(7);

    const invoiceSeven = await invoice(sale.sale_id, item.id, 7);
    expect(invoiceSeven.status).toBe(201);
    const invoiceEight = await invoice(sale.sale_id, item.id, 8);
    expect(invoiceEight.status).toBe(409);
    expect(invoiceEight.body.code).toBe('SALE_ITEM_FULLY_INVOICED');

    const vat = await request(app)
      .get(`/api/reports/vat-return?from=${businessDateISO()}&to=${businessDateISO()}`);
    expect(vat.body.refunds.vat).toBe(0);
  });

  it('cancels a deferred invoice, reopens the pending quantity and never renumbers or deletes it', async () => {
    const sale = await sellTicket(15);
    const item = sale.items[0];
    const created = await invoice(sale.sale_id, item.id, 10);
    expect(created.status).toBe(201);

    const cancelled = await request(app)
      .post(`/api/fiscal-invoices/${created.body.id}/cancel`)
      .send({ reason: 'Erreur de client' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe('CANCELLED');
    expect(cancelled.body.invoice_number).toBe(created.body.invoice_number);
    expect(cancelled.body.cancellation_reason).toBe('Erreur de client');

    const db = getDb();
    const row: any = db.prepare('SELECT status, invoice_number FROM fiscal_invoices WHERE id = ?').get(created.body.id);
    expect(row).toMatchObject({ status: 'CANCELLED', invoice_number: created.body.invoice_number });
    const line: any = db.prepare('SELECT invoiced_qty FROM sale_items WHERE id = ?').get(item.id);
    expect(line.invoiced_qty).toBe(0);
    const pending = await request(app).get('/api/reports/pending-invoices');
    expect(pending.body.rows[0].remaining_qty).toBe(10);
    const audit: any = db.prepare("SELECT COUNT(*) AS count FROM audit_log WHERE action = 'FISCAL_INVOICE_CANCELLED' AND entity_id = ?").get(created.body.id);
    expect(audit.count).toBe(1);

    const vat = await request(app)
      .get(`/api/reports/vat-return?from=${businessDateISO()}&to=${businessDateISO()}`);
    expect(vat.body.fiscal_invoices.vat).toBe(0);
  });

  it('blocks cancellation in a locked fiscal period and when an avoir exists', async () => {
    const sale = await sellTicket(15);
    const item = sale.items[0];
    const created = await invoice(sale.sale_id, item.id, 10);
    expect(created.status).toBe(201);

    const db = getDb();
    const period = businessDateISO().slice(0, 7);
    db.prepare(`
      INSERT INTO fiscal_periods (period_key, status, locked_at, locked_by, updated_at)
      VALUES (?, 'LOCKED', ?, 'test', ?)
    `).run(period, new Date().toISOString(), new Date().toISOString());
    const locked = await request(app)
      .post(`/api/fiscal-invoices/${created.body.id}/cancel`)
      .send({ reason: 'Période fermée' });
    expect(locked.status).toBe(409);
    expect(locked.body.code).toBe('PERIOD_LOCKED');
    db.prepare('DELETE FROM fiscal_periods WHERE period_key = ?').run(period);

    const returned = await refund(sale.sale_id, item.id, 1);
    expect(returned.status).toBe(201);
    const withRefund = await request(app)
      .post(`/api/fiscal-invoices/${created.body.id}/cancel`)
      .send({ reason: 'Avoir existant' });
    expect(withRefund.status).toBe(409);
    expect(withRefund.body.code).toBe('FISCAL_INVOICE_HAS_REFUNDS');
  });
});

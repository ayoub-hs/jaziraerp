import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { recordStockMove } from '../services/stockLedgerService.js';
import { businessDateISO } from '../utils/businessDate.js';

const TODAY = businessDateISO();

function seed(options: { invoiceQty?: number; libreQty?: number; price?: number; publicCustomer?: boolean } = {}) {
  const db = resetTestDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
    VALUES ('ses-deferred', 'SES-DEFERRED', 'Countertop', ?, 0, 0, 'OPEN')
  `).run(now);
  seedSku(db, {
    skuId: 'sku-deferred',
    productName: 'Article différé',
    retailPrice: options.price ?? 10,
    wholesalePrice: options.price ?? 10,
    stockQty: options.invoiceQty ?? 10,
    stockCost: 4,
    stockOrigin: 'INVOICE'
  });
  if ((options.libreQty ?? 0) > 0) {
    recordStockMove(db, {
      skuId: 'sku-deferred',
      qtyBase: options.libreQty!,
      unitCost: 2,
      moveType: 'OPENING',
      sourceType: 'TEST',
      stockOrigin: 'NO_INVOICE',
      idempotencyKey: 'test-deferred-libre'
    });
  }
  if (options.publicCustomer) {
    db.prepare(`
      INSERT INTO customers (id, name, type, matricule_fiscal, address, city, postal_code, country, public_entity, wallet_balance, created_at, updated_at)
      VALUES ('cust-public', 'Municipalité', 'RETAIL', '1168830P', 'Avenue', 'Sfax', '3000', 'TN', 1, 0, ?, ?)
    `).run(now, now);
  }
  db.prepare("INSERT INTO settings (key, value) VALUES ('fiscal_origin_mode', 'ENABLED') ON CONFLICT(key) DO UPDATE SET value = 'ENABLED'").run();
  db.prepare("INSERT INTO settings (key, value) VALUES ('comptoir_stock_priority', 'LIBRE') ON CONFLICT(key) DO UPDATE SET value = 'LIBRE'").run();
  return db;
}

async function sellTicket(quantity: number, customerId: string | null = null) {
  const db = getDb();
  const price = Number((db.prepare("SELECT retail_price FROM skus WHERE id = 'sku-deferred'").get() as any).retail_price);
  const total = Math.round(quantity * price * 1000) / 1000;
  const retention = customerId
    ? Math.round(((total / 1.19) * 0.19 * 0.25) * 1000) / 1000
    : 0;
  const res = await request(app).post('/api/sales').send({
    session_id: 'ses-deferred',
    date: new Date().toISOString(),
    customer_id: customerId,
    items: [{ sku_id: 'sku-deferred', quantity, unit_price: price }],
    cash_paid: Math.round((total - retention) * 1000) / 1000,
    cash_tendered: Math.round((total - retention) * 1000) / 1000
  });
  expect(res.status).toBe(201);
  return res.body;
}

async function invoice(saleId: string, items: Array<{ sale_item_id: string; quantity: number }>, extra: Record<string, any> = {}) {
  return request(app).post('/api/fiscal-invoices').send({
    sale_id: saleId,
    date: new Date().toISOString(),
    items,
    ...extra
  });
}

describe('deferred / partial invoice', () => {
  beforeEach(() => {
    seed({ invoiceQty: 10, libreQty: 5 });
  });

  it('invoices part of the stock-facturé quantity and leaves an exact pending remainder', async () => {
    const sale = await sellTicket(15);
    const item = sale.items[0];
    expect(item.invoice_qty).toBe(10);
    expect(item.libre_qty).toBe(5);

    const first = await invoice(sale.sale_id, [{ sale_item_id: item.id, quantity: 6 }]);
    expect(first.status).toBe(201);
    expect(first.body.invoice_number).toMatch(/^FAC-\d{4}-0001$/);
    expect(first.body.status).toBe('ISSUED');
    expect(first.body.customer_name).toBe('Client Passager');
    expect(first.body.source_sale_id).toBe(sale.sale_id);
    expect(first.body.timbre_amount).toBe(1);
    expect(first.body.total_ttc).toBe(60);
    expect(first.body.net_to_collect).toBe(61);
    expect(first.body.items[0].line_ttc).toBe(60);
    expect(first.body.sources[0].quantity).toBe(6);

    const db = getDb();
    const line: any = db.prepare('SELECT invoice_qty, invoiced_qty FROM sale_items WHERE id = ?').get(item.id);
    expect(line.invoiced_qty).toBe(6);

    const pending = await request(app).get('/api/reports/pending-invoices');
    expect(pending.status).toBe(200);
    expect(pending.body.rows).toHaveLength(1);
    expect(pending.body.rows[0].remaining_qty).toBe(4);
    expect(pending.body.totals.remaining_ttc).toBe(40);

    const second = await invoice(sale.sale_id, [{ sale_item_id: item.id, quantity: 4 }]);
    expect(second.status).toBe(201);
    expect(second.body.invoice_number).toMatch(/^FAC-\d{4}-0002$/);
    expect(second.body.timbre_amount).toBe(1);
    expect(second.body.total_ttc).toBe(40);

    const after: any = db.prepare('SELECT invoiced_qty FROM sale_items WHERE id = ?').get(item.id);
    expect(after.invoiced_qty).toBe(10);
    const pendingAfter = await request(app).get('/api/reports/pending-invoices');
    expect(pendingAfter.body.rows).toHaveLength(0);
    expect(pendingAfter.body.totals.remaining_ttc).toBe(0);
  });

  it('refuses to invoice stock libre, a second time beyond the facturé quantity, or an already invoiced sale', async () => {
    const sale = await sellTicket(15);
    const item = sale.items[0];
    const tooMuch = await invoice(sale.sale_id, [{ sale_item_id: item.id, quantity: 11 }]);
    expect(tooMuch.status).toBe(409);
    expect(tooMuch.body.code).toBe('INVOICE_QTY_EXCEEDED');

    const full = await invoice(sale.sale_id, [{ sale_item_id: item.id, quantity: 10 }]);
    expect(full.status).toBe(201);
    const again = await invoice(sale.sale_id, [{ sale_item_id: item.id, quantity: 1 }]);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('SALE_ITEM_FULLY_INVOICED');

    recordStockMove(getDb(), {
      skuId: 'sku-deferred',
      qtyBase: 1,
      unitCost: 4,
      moveType: 'OPENING',
      sourceType: 'TEST',
      stockOrigin: 'INVOICE',
      idempotencyKey: 'test-deferred-extra-invoice'
    });
    const factureSale = await request(app).post('/api/sales').send({
      session_id: 'ses-deferred',
      date: new Date().toISOString(),
      document_type: 'FACTURE',
      items: [{ sku_id: 'sku-deferred', quantity: 1, unit_price: 10 }],
      cash_paid: 10
    });
    expect(factureSale.status).toBe(201);
    const notTicket = await invoice(factureSale.body.sale_id, [{
      sale_item_id: factureSale.body.items[0].id,
      quantity: 1
    }]);
    expect(notTicket.status).toBe(409);
    expect(notTicket.body.code).toBe('SALE_ALREADY_INVOICED');
  });

  it('uses the frozen sale price and tax, not the current SKU price', async () => {
    getDb().prepare("UPDATE settings SET value = 'FACTURE' WHERE key = 'comptoir_stock_priority'").run();
    const sale = await sellTicket(2);
    expect(sale.items[0].invoice_qty).toBe(2);
    getDb().prepare("UPDATE skus SET retail_price = 99 WHERE id = 'sku-deferred'").run();
    const created = await invoice(sale.sale_id, [{ sale_item_id: sale.items[0].id, quantity: 2 }]);
    expect(created.status).toBe(201);
    expect(created.body.items[0].unit_price).toBe(10);
    expect(created.body.subtotal_ht).toBe(16.807);
    expect(created.body.tva_amount).toBe(3.193);
    expect(created.body.total_ttc).toBe(20);
  });

  it('does not apply the 25 % public-entity retention to partial invoices below 1.000 DT', async () => {
    seed({ invoiceQty: 12, libreQty: 0, price: 100, publicCustomer: true });
    const sale = await sellTicket(10, 'cust-public');
    expect(sale.vat_retention_paid).toBe(39.916);

    const below = await invoice(sale.sale_id, [{ sale_item_id: sale.items[0].id, quantity: 9 }]);
    expect(below.status).toBe(201);
    expect(below.body.total_ttc).toBe(900);
    expect(below.body.vat_retention_paid).toBe(0);
    expect(below.body.net_to_collect).toBe(901);

    const last = await invoice(sale.sale_id, [{ sale_item_id: sale.items[0].id, quantity: 1 }]);
    expect(last.status).toBe(201);
    expect(last.body.total_ttc).toBe(100);
    expect(last.body.vat_retention_paid).toBe(0);
  });

  it('applies the 25 % public-entity retention to a deferred invoice of 1.000 DT or more', async () => {
    seed({ invoiceQty: 10, libreQty: 0, price: 100, publicCustomer: true });
    const sale = await sellTicket(10, 'cust-public');
    const created = await invoice(sale.sale_id, [{ sale_item_id: sale.items[0].id, quantity: 10 }]);
    expect(created.status).toBe(201);
    expect(created.body.total_ttc).toBe(1000);
    expect(created.body.tva_amount).toBe(159.664);
    expect(created.body.vat_retention_paid).toBe(39.916);
    expect(created.body.timbre_amount).toBe(1);
    expect(created.body.net_to_collect).toBe(961.084);
  });

  it('adds one timbre per invoice and never deducts stock again at invoice time', async () => {
    getDb().prepare("UPDATE settings SET value = 'FACTURE' WHERE key = 'comptoir_stock_priority'").run();
    const sale = await sellTicket(3);
    expect(sale.items[0].invoice_qty).toBe(3);
    const db = getDb();
    const stockBefore: any = db.prepare("SELECT qty FROM stock_levels WHERE sku_id = 'sku-deferred'").get();
    const created = await invoice(sale.sale_id, [{ sale_item_id: sale.items[0].id, quantity: 2 }]);
    expect(created.status).toBe(201);
    expect(created.body.timbre_amount).toBe(1);
    const stockAfter: any = db.prepare("SELECT qty FROM stock_levels WHERE sku_id = 'sku-deferred'").get();
    expect(stockAfter.qty).toBe(stockBefore.qty);
    const moves = db.prepare("SELECT COUNT(*) AS count FROM stock_moves WHERE source_type = 'FISCAL_INVOICE'").get() as any;
    expect(moves.count).toBe(0);
  });

  it('requires a customer when the setting says so', async () => {
    const sale = await sellTicket(1);
    getDb().prepare("INSERT INTO settings (key, value) VALUES ('deferred_invoice_require_customer', '1') ON CONFLICT(key) DO UPDATE SET value = '1'").run();
    const refused = await invoice(sale.sale_id, [{ sale_item_id: sale.items[0].id, quantity: 1 }]);
    expect(refused.status).toBe(400);
    expect(refused.body.code).toBe('CUSTOMER_REQUIRED');
  });

  it('refuses a deferred invoice when the ticket has no stock facturé quantity', async () => {
    seed({ invoiceQty: 0, libreQty: 5 });
    const sale = await sellTicket(5);
    expect(sale.items[0].invoice_qty).toBe(0);
    expect(sale.items[0].libre_qty).toBe(5);
    const refused = await invoice(sale.sale_id, [{ sale_item_id: sale.items[0].id, quantity: 1 }]);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('SALE_ITEM_FULLY_INVOICED');
    const invoices: any = getDb().prepare('SELECT COUNT(*) AS count FROM fiscal_invoices').get();
    expect(invoices.count).toBe(0);
  });
});

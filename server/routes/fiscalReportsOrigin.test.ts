import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { recordStockMove } from '../services/stockLedgerService.js';
import { businessDateISO } from '../utils/businessDate.js';
import { round3 } from '../utils/money.js';

function seedFixtures(): void {
  const db = resetTestDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
    VALUES ('ses-report-origin', 'SES-REPORT-ORIGIN', 'Countertop', ?, 0, 0, 'OPEN')
  `).run(now);
  seedSku(db, {
    skuId: 'sku-report-origin',
    productName: 'Article rapport origine',
    retailPrice: 10,
    stockQty: 10,
    stockCost: 4,
    stockOrigin: 'INVOICE'
  });
  recordStockMove(db, {
    skuId: 'sku-report-origin',
    qtyBase: 5,
    unitCost: 2,
    moveType: 'OPENING',
    sourceType: 'TEST',
    stockOrigin: 'NO_INVOICE',
    idempotencyKey: 'report-libre-opening'
  });
  db.prepare("INSERT INTO settings (key, value) VALUES ('fiscal_origin_mode', 'ENABLED') ON CONFLICT(key) DO UPDATE SET value = 'ENABLED'").run();
  db.prepare("INSERT INTO settings (key, value) VALUES ('comptoir_stock_priority', 'LIBRE') ON CONFLICT(key) DO UPDATE SET value = 'LIBRE'").run();
}

async function sell(quantity: number): Promise<any> {
  const res = await request(app).post('/api/sales').send({
    session_id: 'ses-report-origin',
    date: new Date().toISOString(),
    items: [{ sku_id: 'sku-report-origin', quantity, unit_price: 10 }],
    cash_paid: round3(quantity * 10)
  });
  expect(res.status).toBe(201);
  return res.body;
}

describe('fiscal-origin reports', () => {
  beforeEach(() => {
    seedFixtures();
  });

  it('reports stock facturé / stock libre, pending, sales origin and margin', async () => {
    const sale = await sell(8);
    expect(sale.items[0].libre_qty).toBe(5);
    expect(sale.items[0].invoice_qty).toBe(3);

    const stock = await request(app).get('/api/reports/stock-origin');
    expect(stock.status).toBe(200);
    expect(stock.body.totals).toMatchObject({
      quantity: 7,
      invoice_quantity: 7,
      libre_quantity: 0
    });
    const row = stock.body.rows.find((entry: any) => entry.sku_id === 'sku-report-origin');
    expect(row).toMatchObject({
      stock_quantity: 7,
      stock_invoice_quantity: 7,
      stock_libre_quantity: 0
    });

    const sales = await request(app)
      .get(`/api/reports/sales-origin?from=${businessDateISO()}&to=${businessDateISO()}`);
    expect(sales.status).toBe(200);
    expect(sales.body.ventes_comptoir.count).toBe(1);
    expect(sales.body.ventes_comptoir.total_ttc).toBe(80);
    expect(sales.body.ventes_comptoir.a_facturer_ttc).toBe(30);
    expect(sales.body.ventes_comptoir.hors_facturation_ttc).toBe(50);
    expect(sales.body.ventes_comptoir.stock_facture_qty).toBe(3);
    expect(sales.body.ventes_comptoir.stock_libre_qty).toBe(5);

    const pending = await request(app).get('/api/reports/pending-invoices');
    expect(pending.status).toBe(200);
    expect(pending.body.totals.remaining_qty).toBe(3);
    expect(pending.body.totals.remaining_ttc).toBe(30);

    const margin = await request(app)
      .get(`/api/reports/origin-margin?from=${businessDateISO()}&to=${businessDateISO()}`);
    expect(margin.status).toBe(200);
    expect(margin.body.stock_facture.revenue_ttc).toBe(30);
    expect(margin.body.stock_facture.cost).toBe(12);
    expect(margin.body.stock_facture.margin).toBe(18);
    expect(margin.body.stock_libre.revenue_ttc).toBe(50);
    expect(margin.body.stock_libre.cost).toBe(10);
    expect(margin.body.stock_libre.margin).toBe(40);
  });

  it('adds deferred invoices and sources to the legal archive manifest', async () => {
    const sale = await sell(8);
    const invoice = await request(app).post('/api/fiscal-invoices').send({
      sale_id: sale.sale_id,
      date: new Date().toISOString(),
      items: [{ sale_item_id: sale.items[0].id, quantity: 3 }]
    });
    expect(invoice.status).toBe(201);

    const archive = await request(app)
      .get(`/api/exports/legal-archive?from=${businessDateISO()}&to=${businessDateISO()}`);
    expect(archive.status).toBe(200);
    expect(archive.body.manifest.counts.fiscal_invoices).toBe(1);
    expect(archive.body.data.fiscal_invoices).toHaveLength(1);
    expect(archive.body.data.fiscal_invoices[0].invoice_number).toBe(invoice.body.invoice_number);
    expect(archive.body.data.fiscal_invoices[0].items).toHaveLength(1);
    expect(archive.body.data.fiscal_invoices[0].sources[0].quantity).toBe(3);
    expect(archive.body.manifest.payload_sha256).toMatch(/^[0-9a-f]{64}$/);
    // The source ticket is archived too, with its own origin split.
    const archivedSale = archive.body.data.sales.find((row: any) => row.id === sale.sale_id);
    expect(archivedSale.items[0].invoice_qty).toBe(3);
    expect(archivedSale.items[0].libre_qty).toBe(5);
  });
});

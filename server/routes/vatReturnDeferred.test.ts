import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { businessDateISO } from '../utils/businessDate.js';
import { round3 } from '../utils/money.js';

function seedPurchaseTax(): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO tax_components (
      id, code, label, kind, calc_type, rate, fixed_amount, base,
      price_includes, in_vat_base, recoverable, applies_to,
      legal_reference, verification_status, verified_by, verified_at,
      effective_from, effective_to, active, notes, created_at, updated_at
    ) VALUES ('vat-scope-purchase-19', 'PUR_VAT_19', 'TVA achat 19% test', 'VAT', 'PERCENT', 19, NULL, 'LINE_NET',
      0, 0, 1, 'PURCHASE', 'Test', 'DRAFT', NULL, NULL, NULL, NULL, 1, NULL, ?, ?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO tax_profiles (id, code, label, applies_to, active, notes, created_at, updated_at)
    VALUES ('vat-scope-purchase-profile', 'PURCHASE_STANDARD', 'Achats TVA 19% test', 'PURCHASE', 1, NULL, ?, ?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO tax_profile_components (profile_id, component_id, sort_order)
    VALUES ('vat-scope-purchase-profile', 'vat-scope-purchase-19', 10)
  `).run();
  db.prepare(`
    INSERT INTO settings (key, value) VALUES ('default_purchase_tax_profile_id', 'vat-scope-purchase-profile')
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run();
}

function seedFixtures(): void {
  const db = resetTestDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
    VALUES ('ses-vat', 'SES-VAT', 'Countertop', ?, 0, 0, 'OPEN')
  `).run(now);
  db.prepare(`
    INSERT INTO suppliers (id, name, active, created_at, updated_at)
    VALUES ('sup-vat', 'Fournisseur TVA', 1, ?, ?)
  `).run(now, now);
  seedSku(db, {
    skuId: 'sku-vat-invoice',
    productName: 'Article facturé TVA',
    retailPrice: 119,
    stockQty: 100,
    stockCost: 50,
    stockOrigin: 'INVOICE'
  });
  seedSku(db, {
    skuId: 'sku-vat-libre',
    productName: 'Article libre TVA',
    retailPrice: 119,
    stockQty: 50,
    stockCost: 50,
    stockOrigin: 'NO_INVOICE'
  });
  db.prepare("INSERT INTO settings (key, value) VALUES ('fiscal_origin_mode', 'ENABLED') ON CONFLICT(key) DO UPDATE SET value = 'ENABLED'").run();
  db.prepare("INSERT INTO settings (key, value) VALUES ('comptoir_stock_priority', 'LIBRE') ON CONFLICT(key) DO UPDATE SET value = 'LIBRE'").run();
}

async function sell(body: Record<string, any>) {
  const res = await request(app).post('/api/sales').send({
    session_id: 'ses-vat',
    date: new Date().toISOString(),
    ...body
  });
  expect(res.status).toBe(201);
  return res.body;
}

async function vatReturn() {
  const res = await request(app)
    .get(`/api/reports/vat-return?from=${businessDateISO()}&to=${businessDateISO()}`);
  expect(res.status).toBe(200);
  return res.body;
}

describe('VAT return fiscal scope A', () => {
  beforeEach(() => {
    seedFixtures();
    seedPurchaseTax();
  });

  it('includes purchases with invoice, ventes facturées and deferred invoices only', async () => {
    const purchase = await request(app).post('/api/purchases').send({
      supplier_id: 'sup-vat',
      has_invoice: 1,
      date: businessDateISO(),
      payment_status: 'CREDIT',
      payment_method: 'CASH',
      items: [{ sku_id: 'sku-vat-invoice', quantity: 10, unit_cost: 100 }]
    });
    expect(purchase.status).toBe(201);
    expect(purchase.body.tva_amount).toBe(190);

    const ticket = await sell({
      items: [{ sku_id: 'sku-vat-invoice', quantity: 2, unit_price: 119, stock_origin: 'INVOICE' }],
      cash_paid: 238
    });
    expect(ticket.document_type).toBe('TICKET');
    expect(ticket.items[0].invoice_qty).toBe(2);

    // A ticket and its refund are outside the VAT return until a deferred invoice.
    const refund = await request(app).post(`/api/sales/${ticket.sale_id}/refund`).send({
      session_id: 'ses-vat',
      date: new Date().toISOString(),
      reason: 'Retour ticket non facturé',
      items: [{ sale_item_id: ticket.items[0].id, quantity: 1 }]
    });
    expect(refund.status).toBe(201);
    expect(refund.body.fiscal_refunded_tva).toBe(0);

    const facture = await sell({
      document_type: 'FACTURE',
      items: [{ sku_id: 'sku-vat-invoice', quantity: 1, unit_price: 119 }],
      // T10: +1.000 timbre on the facture.
      cash_paid: 120
    });
    expect(facture.document_type).toBe('FACTURE');

    const libre = await sell({
      items: [{ sku_id: 'sku-vat-libre', quantity: 1, unit_price: 119, stock_origin: 'NO_INVOICE' }],
      cash_paid: 119
    });
    expect(libre.items[0].libre_qty).toBe(1);

    const beforeDeferred = await vatReturn();
    expect(beforeDeferred.sales.ht).toBe(100);
    expect(beforeDeferred.sales.vat).toBe(19);
    expect(beforeDeferred.purchases.ht).toBe(1000);
    expect(beforeDeferred.purchases.recoverable_vat).toBe(190);
    expect(beforeDeferred.fiscal_invoices.count).toBe(0);
    expect(beforeDeferred.vat_due).toBe(19 - 190);

    const deferred = await request(app).post('/api/fiscal-invoices').send({
      sale_id: ticket.sale_id,
      date: new Date().toISOString(),
      items: [{ sale_item_id: ticket.items[0].id, quantity: 1 }]
    });
    expect(deferred.status).toBe(201);
    expect(deferred.body.total_ttc).toBe(119);

    const after = await vatReturn();
    expect(after.sales.ht).toBe(200);
    expect(after.sales.vat).toBe(38);
    expect(after.fiscal_invoices.count).toBe(1);
    expect(after.fiscal_invoices.ht).toBe(100);
    expect(after.fiscal_invoices.vat).toBe(19);
    expect(after.refunds.vat).toBe(0);
    expect(after.net_sales.ht).toBe(200);
    expect(after.vat_due).toBe(round3(38 - 190));
  });
});

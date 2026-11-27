import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { businessDateISO } from '../utils/businessDate.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { getSkuOriginStock } from '../services/stockLedgerService.js';

function seedPurchaseTax(): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO tax_components (
      id, code, label, kind, calc_type, rate, fixed_amount, base,
      price_includes, in_vat_base, recoverable, applies_to,
      legal_reference, verification_status, verified_by, verified_at,
      effective_from, effective_to, active, notes, created_at, updated_at
    ) VALUES ('pm-vat-19', 'PUR_VAT_19', 'TVA achat 19% test', 'VAT', 'PERCENT', 19, NULL, 'LINE_NET',
      0, 0, 1, 'PURCHASE', 'Test', 'DRAFT', NULL, NULL, NULL, NULL, 1, NULL, ?, ?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO tax_profiles (id, code, label, applies_to, active, notes, created_at, updated_at)
    VALUES ('pm-profile-19', 'PURCHASE_STANDARD', 'Achats TVA 19% test', 'PURCHASE', 1, NULL, ?, ?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO tax_profile_components (profile_id, component_id, sort_order)
    VALUES ('pm-profile-19', 'pm-vat-19', 10)
  `).run();
  db.prepare(`
    INSERT INTO settings (key, value) VALUES ('default_purchase_tax_profile_id', 'pm-profile-19')
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run();
}

function seedSupplier(): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO suppliers (id, name, active, created_at, updated_at)
    VALUES ('sup-mode', 'Fournisseur mode', 1, ?, ?)
  `).run(now, now);
  seedSku(db, {
    skuId: 'sku-mode',
    productName: 'Article mode achat',
    baseUom: 'pc',
    retailPrice: 5,
    stockQty: 0
  });
}

async function createPurchase(body: Record<string, any>) {
  return request(app).post('/api/purchases').send({
    supplier_id: 'sup-mode',
    date: businessDateISO(),
    payment_status: 'CREDIT',
    payment_method: 'CASH',
    items: [{ sku_id: 'sku-mode', quantity: 10, unit_cost: 2 }],
    ...body
  });
}

describe('achat avec facture / achat sans facture', () => {
  beforeEach(() => {
    resetTestDb();
    seedPurchaseTax();
    seedSupplier();
  });

  it('creates stock facturé and input VAT for an achat avec facture', async () => {
    const res = await createPurchase({
      has_invoice: 1,
      supplier_invoice_number: 'FA-2026-001'
    });
    expect(res.status).toBe(201);
    expect(res.body.total_amount).toBe(23.8);

    const db = getDb();
    const row: any = db.prepare('SELECT * FROM purchases WHERE id = ?').get(res.body.id);
    expect(row.has_invoice).toBe(1);
    expect(row.supplier_invoice_number).toBe('FA-2026-001');
    expect(row.tva_amount).toBe(3.8);
    expect(getSkuOriginStock(db, 'sku-mode', 'INVOICE')).toBe(10);
    expect(getSkuOriginStock(db, 'sku-mode', 'NO_INVOICE')).toBe(0);

    const report = await request(app).get(`/api/reports/vat-return?from=${businessDateISO()}&to=${businessDateISO()}`);
    expect(report.status).toBe(200);
    expect(report.body.purchases.ht).toBe(20);
    expect(report.body.purchases.recoverable_vat).toBe(3.8);
  });

  it('creates stock libre with no tax profile, no VAT, no supplier invoice and excludes it from the VAT return', async () => {
    const res = await createPurchase({
      has_invoice: 0,
      supplier_invoice_number: 'IGNORED-1',
      tax_profile_id: 'pm-profile-19'
    });
    expect(res.status).toBe(201);
    expect(res.body.total_amount).toBe(20);

    const db = getDb();
    const row: any = db.prepare('SELECT * FROM purchases WHERE id = ?').get(res.body.id);
    expect(row.has_invoice).toBe(0);
    expect(row.supplier_invoice_number).toBeNull();
    expect(row.subtotal_ht).toBe(20);
    expect(row.tva_amount).toBe(0);
    expect(row.tax_amount).toBe(0);
    expect(row.tax_profile_id).toBeNull();
    expect(getSkuOriginStock(db, 'sku-mode', 'INVOICE')).toBe(0);
    expect(getSkuOriginStock(db, 'sku-mode', 'NO_INVOICE')).toBe(10);

    const report = await request(app).get(`/api/reports/vat-return?from=${businessDateISO()}&to=${businessDateISO()}`);
    expect(report.status).toBe(200);
    expect(report.body.purchases.ht).toBe(0);
    expect(report.body.purchases.recoverable_vat).toBe(0);
    const noInvoiceReport = await request(app)
      .get(`/api/reports/purchases-origin?from=${businessDateISO()}&to=${businessDateISO()}`);
    expect(noInvoiceReport.status).toBe(200);
    expect(noInvoiceReport.body.without_invoice.purchase_count).toBe(1);
    expect(noInvoiceReport.body.with_invoice.purchase_count).toBe(0);
  });

  it('does not require a supplier invoice number for an achat sans facture and does not enforce its uniqueness', async () => {
    const first = await createPurchase({ has_invoice: 0, supplier_invoice_number: 'SAME' });
    const second = await createPurchase({ has_invoice: 0, supplier_invoice_number: 'SAME' });
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
  });

  it('keeps supplier invoice numbers unique for achats avec facture', async () => {
    const first = await createPurchase({ has_invoice: 1, supplier_invoice_number: 'DUP-1' });
    expect(first.status).toBe(201);
    const second = await createPurchase({ has_invoice: 1, supplier_invoice_number: 'DUP-1' });
    expect(second.status).toBe(409);
    expect(second.body.code).toBe('SUPPLIER_INVOICE_DUPLICATE');
  });
});

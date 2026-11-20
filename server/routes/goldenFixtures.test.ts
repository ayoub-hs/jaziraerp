import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { buildTejDeclarationBatch } from '../services/tejDeclarationService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DAY = '2026-03-15';

function fixture(name: string): string {
  return fs.readFileSync(path.join(__dirname, '__fixtures__', name), 'utf8');
}

function fixtureJson(name: string): any {
  return JSON.parse(fixture(name));
}

function seedSaleFixtures(): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO products (id, name, stock_quantity, low_stock_threshold, cost_reference, retail_price, wholesale_price, active, created_at, updated_at)
    VALUES ('prod-golden', 'Produit Golden', 100, 0, 5, 10, 8, 1, ?, ?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
    VALUES ('ses-golden', 'SES-GOLDEN', 'Countertop', '2026-01-01T00:00:00.000Z', 0, 0, 'OPEN')
  `).run();
}

function seedPurchaseFixtures(): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO suppliers (id, name, active, created_at, updated_at)
    VALUES ('sup-golden', 'Fournisseur Golden', 1, ?, ?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO raw_materials (id, name, category, unit, stock_quantity, low_stock_threshold, latest_purchase_cost, active, created_at, updated_at)
    VALUES ('mat-golden', 'Matiere Golden', 'Test', 'kg', 100, 0, 5, 1, ?, ?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO tax_components (
      id, code, label, kind, calc_type, rate, fixed_amount, base,
      price_includes, in_vat_base, recoverable, applies_to,
      legal_reference, verification_status, effective_from, effective_to,
      active, notes, created_at, updated_at
    ) VALUES ('pc-golden', 'PUR_GOLDEN_VAT', 'TVA achat golden', 'VAT', 'PERCENT', 19, NULL, 'LINE_NET',
      0, 0, 1, 'PURCHASE', 'Test', 'DRAFT', NULL, NULL, 1, NULL, ?, ?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO tax_profiles (id, code, label, applies_to, active, created_at, updated_at)
    VALUES ('pp-golden', 'PURCHASE_GOLDEN', 'Achats golden', 'PURCHASE', 1, ?, ?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO tax_profile_components (profile_id, component_id, sort_order)
    VALUES ('pp-golden', 'pc-golden', 10)
  `).run();
  db.prepare(`
    INSERT INTO settings (key, value) VALUES ('default_purchase_tax_profile_id', 'pp-golden')
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run();
}

async function createSale(): Promise<any> {
  const res = await request(app).post('/api/sales').send({
    session_id: 'ses-golden',
    date: DAY,
    items: [{ product_id: 'prod-golden', quantity: 1, unit_price: 10 }],
    cash_paid: 10,
    cash_tendered: 10
  });
  expect(res.status).toBe(201);
  const detail = await request(app).get(`/api/sales/${res.body.id}`);
  expect(detail.status).toBe(200);
  return detail.body;
}

async function createPurchaseAndReturn(): Promise<any> {
  const purchase = await request(app).post('/api/purchases').send({
    supplier_id: 'sup-golden',
    date: DAY,
    payment_status: 'CREDIT',
    cash_paid: 0,
    items: [{ item_type: 'RAW_MATERIAL', material_id: 'mat-golden', quantity: 100, unit_cost: 5 }]
  });
  expect(purchase.status).toBe(201);
  const detail = await request(app).get(`/api/purchases/${purchase.body.id}`);
  expect(detail.status).toBe(200);

  const returned = await request(app)
    .post(`/api/purchases/${purchase.body.id}/returns`)
    .send({
      date: DAY,
      reason: 'Golden return',
      items: [{ purchase_item_id: detail.body.items[0].id, quantity: 10 }]
    });
  expect(returned.status).toBe(201);
  return returned.body;
}

describe('Golden fixtures', () => {
  beforeEach(() => {
    resetTestDb();
    seedSaleFixtures();
    seedPurchaseFixtures();
  });

  it('keeps the filing-ready TEJ add declaration stable', () => {
    const cert: any = {
      id: 'golden-cert',
      certificate_number: 'FAC-2026-0001',
      direction: 'ISSUED',
      party_type: 'SUPPLIER',
      party_name: 'Fournisseur Golden',
      party_tax_id: '7654321B',
      party_address: 'Rue Golden, Tunis',
      party_email: 'golden@example.tn',
      invoice_reference: 'FAC-2026-0001',
      operation_date: DAY,
      gross_amount: 1190,
      rate_percent: 1.5,
      withheld_amount: 17.85,
      net_amount: 1172.15,
      tej_operation_code: 'RS7_000001',
      beneficiary_id_type: 'MF',
      beneficiary_category: 'PP',
      beneficiary_resident: 1,
      beneficiary_birth_date: null,
      beneficiary_country: null,
      beneficiary_activity: 'Fournitures',
      beneficiary_phone: '71234567',
      fiscal_year: '2026',
      cnpc: 0,
      p_charge: 0,
      ht_amount: 1000,
      vat_rate: 19,
      vat_amount: 190,
      ttc_amount: 1190,
      tej_taxes_json: null,
      tej_action: 'ADD'
    };
    const xml = buildTejDeclarationBatch(
      { add: [cert], modify: [], cancel: [] },
      { shop_name: 'Société Golden', shop_address: 'Tunis', shop_phone: '', tax_id: '1234567A', taxpayer_category: 'PM' },
      2026,
      3,
      0,
      { includeDraftComment: false }
    );
    expect(xml.trimEnd()).toBe(fixture('tej-add-golden.xml').trimEnd());
  });

  it('keeps the draft VAT return stable with a purchase return', async () => {
    await createSale();
    const second = await createSale();
    const refund = await request(app)
      .post(`/api/sales/${second.id}/refund`)
      .send({
        session_id: 'ses-golden',
        date: DAY,
        items: [{ sale_item_id: second.items[0].id, quantity: 1 }],
        cash_refunded: 10,
        reason: 'Golden refund'
      });
    expect(refund.status).toBe(201);
    await createPurchaseAndReturn();

    const report = await request(app).get(
      `/api/reports/vat-return?from=${DAY}&to=${DAY}`
    );
    expect(report.status).toBe(200);
    expect(report.body).toEqual(fixtureJson('vat-return-golden.json'));
  });

  it('keeps the draft withholding return stable', async () => {
    const first = await request(app).post('/api/withholding').send({
      direction: 'ISSUED',
      party_type: 'SUPPLIER',
      certificate_number: 'GOLD-001',
      party_name: 'Fournisseur Golden 1',
      party_tax_id: '7654321B',
      party_address: 'Tunis',
      party_email: 'golden1@example.tn',
      beneficiary_phone: '71234567',
      beneficiary_id_type: 'MF',
      beneficiary_category: 'PP',
      beneficiary_resident: 1,
      operation_date: DAY,
      gross_amount: 1000,
      rate_percent: 1.5,
      ht_amount: 1000,
      vat_amount: 0,
      ttc_amount: 1000,
      tej_operation_code: 'RS7_000001',
      fiscal_year: '2026'
    });
    expect(first.status).toBe(201);

    const second = await request(app).post('/api/withholding').send({
      direction: 'ISSUED',
      party_type: 'SUPPLIER',
      certificate_number: 'GOLD-002',
      party_name: 'Fournisseur Golden 2',
      party_tax_id: '7654321C',
      party_address: 'Tunis',
      party_email: 'golden2@example.tn',
      beneficiary_phone: '71234568',
      beneficiary_id_type: 'MF',
      beneficiary_category: 'PP',
      beneficiary_resident: 1,
      operation_date: DAY,
      gross_amount: 500,
      rate_percent: 1,
      ht_amount: 500,
      vat_amount: 0,
      ttc_amount: 500,
      tej_operation_code: 'RS7_000002',
      fiscal_year: '2026'
    });
    expect(second.status).toBe(201);

    const report = await request(app).get('/api/reports/withholding-return?year=2026&month=3');
    expect(report.status).toBe(200);
    expect(report.body).toEqual(fixtureJson('withholding-return-golden.json'));
  });

  it('keeps the purchase-return document summary stable', async () => {
    const returned = await createPurchaseAndReturn();
    const summary = {
      return_number: returned.return.return_number,
      subtotal_ht: returned.return.subtotal_ht,
      tva_amount: returned.return.tva_amount,
      tax_amount: returned.return.tax_amount,
      total_ttc: returned.return.total_ttc,
      debt_reduced: returned.return.debt_reduced,
      credit_added: returned.return.credit_added,
      items: returned.items.map((item: any) => ({
        item_name: item.item_name,
        quantity_returned: item.quantity_returned,
        unit_cost: item.unit_cost,
        subtotal_ht: item.subtotal_ht,
        tva_amount: item.tva_amount,
        tax_total: item.tax_total,
        line_total_ttc: item.line_total_ttc
      }))
    };
    expect(summary).toEqual(fixtureJson('purchase-return-golden.json'));
  });
});

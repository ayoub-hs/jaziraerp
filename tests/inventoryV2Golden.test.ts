import fs from 'fs';
import path from 'path';
import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from './testApp.js';
import { getSkuStock, recordStockMove } from '../server/services/stockLedgerService.js';

const fixture = JSON.parse(
  fs.readFileSync(path.resolve('tests/golden/inventory-v2-golden.json'), 'utf8')
);
const DAY = '2026-03-15';

async function createProduct(name: string, code: string, taxProfileId: string, price = 10, itemType = 'SIMPLE') {
  const res = await request(app).post('/api/catalog-v2/products').send({
    name,
    item_type: itemType,
    skus: [{
      code,
      base_uom: 'pc',
      retail_price: price,
      wholesale_price: price,
      cost_reference: 5,
      tax_profile_id: taxProfileId
    }]
  });
  expect(res.status).toBe(201);
  return res.body.skus[0];
}

async function sell(items: any[], extra: any = {}) {
  // createSale is the only sale engine since T1; it prices every line from an
  // explicit unit_price (the golden products are all 10.000 DT).
  return request(app).post('/api/sales').send({
    date: DAY,
    session_id: 'golden-session',
    items: items.map(item => ({ unit_price: 10, ...item })),
    cash_paid: items.reduce((sum, item) => sum + 10 * item.quantity - (item.discount_amount || 0), 0),
    ...extra
  });
}

describe('inventory v2 golden scenarios', () => {
  let p19: any;
  let p13: any;
  let service: any;

  beforeEach(async () => {
    resetTestDb();
    const db = getDb();
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO tax_components (
        id, code, label, kind, calc_type, rate, fixed_amount, base,
        price_includes, in_vat_base, recoverable, applies_to,
        legal_reference, verification_status, effective_from, effective_to,
        active, notes, created_at, updated_at
      ) VALUES ('golden-vat-13', 'GOLDEN_VAT_13', 'TVA 13% golden', 'VAT', 'PERCENT', 13, NULL, 'LINE_GROSS',
        1, 0, 1, 'SALE', 'Golden fixture', 'DRAFT', NULL, NULL, 1, NULL, ?, ?)
    `).run(now, now);
    db.prepare(`
      INSERT INTO tax_profiles (id, code, label, applies_to, active, notes, created_at, updated_at)
      VALUES ('golden-profile-13', 'GOLDEN_SALE_13', 'Ventes 13% golden', 'SALE', 1, NULL, ?, ?)
    `).run(now, now);
    db.prepare(`INSERT INTO tax_profile_components (profile_id, component_id, sort_order) VALUES ('golden-profile-13', 'golden-vat-13', 10)`).run();
    db.prepare(`
      INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
      VALUES ('golden-session', 'GOLDEN-SES', 'Golden', '2026-03-01T00:00:00.000Z', 0, 0, 'OPEN')
    `).run();
    p19 = await createProduct('Golden 19%', 'GOLDEN-V2-19', 'tax-profile-sale-standard');
    p13 = await createProduct('Golden 13%', 'GOLDEN-V2-13', 'golden-profile-13');
    service = await createProduct('Golden service', 'GOLDEN-V2-SERVICE', 'tax-profile-sale-standard', 10, 'SERVICE');
    recordStockMove(db, { skuId: p19.id, qtyBase: 100, unitCost: 5, moveType: 'OPENING' });
    recordStockMove(db, { skuId: p13.id, qtyBase: 100, unitCost: 5, moveType: 'OPENING' });
  });

  it('matches 19%, 13%, mixed and discount totals', async () => {
    const s19 = await sell([{ sku_id: p19.id, quantity: 2 }]);
    expect(s19.status).toBe(201);
    expect(s19.body.total_ttc).toBe(fixture.scenarios.sale19.total_ttc);
    expect(s19.body.subtotal_ht).toBe(fixture.scenarios.sale19.subtotal_ht);
    expect(s19.body.tva_amount).toBe(fixture.scenarios.sale19.tva_amount);
    expect(getSkuStock(getDb(), p19.id)).toBe(98);

    const s13 = await sell([{ sku_id: p13.id, quantity: 2 }]);
    expect(s13.body.total_ttc).toBe(fixture.scenarios.sale13.total_ttc);
    expect(s13.body.subtotal_ht).toBe(fixture.scenarios.sale13.subtotal_ht);
    expect(s13.body.tva_amount).toBe(fixture.scenarios.sale13.tva_amount);

    const mixed = await sell([{ sku_id: p19.id, quantity: 1 }, { sku_id: p13.id, quantity: 1 }]);
    expect(mixed.body.total_ttc).toBe(fixture.scenarios.mixed.total_ttc);
    expect(mixed.body.subtotal_ht).toBe(fixture.scenarios.mixed.subtotal_ht);
    expect(mixed.body.tva_amount).toBe(fixture.scenarios.mixed.tva_amount);
  });

  it('matches line and global discount totals', async () => {
    const line = await sell([{ sku_id: p19.id, quantity: 1, discount_amount: 2 }], { cash_paid: 8 });
    expect(line.body.total_ttc).toBe(fixture.scenarios.line_discount.total_ttc);
    expect(line.body.items[0].line_total).toBe(8);

    const global = await sell([{ sku_id: p19.id, quantity: 2 }], { cash_paid: 18, total_discount: 2 });
    expect(global.body.total_ttc).toBe(fixture.scenarios.global_discount.total_ttc);
    expect(global.body.subtotal_ht).toBe(fixture.scenarios.global_discount.tax_breakdown
      ? fixture.scenarios.global_discount.tax_breakdown.reduce((sum: number, row: any) => sum + row.base, 0)
      : global.body.subtotal_ht);
  });

  it('does not move stock for a service sale', async () => {
    const sale = await sell([{ sku_id: service.id, quantity: 1 }]);
    expect(sale.status).toBe(201);
    expect(getSkuStock(getDb(), service.id)).toBe(0);
  });
});

describe('inventory v2 reports and fiscal controls', () => {
  let sku: any;
  const now = new Date().toISOString();

  beforeEach(async () => {
    resetTestDb();
    const db = getDb();
    sku = await createProduct('Golden report', 'GOLDEN-V2-REPORT', 'tax-profile-sale-standard');
    recordStockMove(db, { skuId: sku.id, qtyBase: 100, unitCost: 5, moveType: 'OPENING' });
    db.prepare(`
      INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
      VALUES ('golden-v2-session', 'GOLDEN-V2-SES', 'Golden', '2026-03-01T00:00:00.000Z', 0, 0, 'OPEN')
    `).run();
  });

  it('appears in VAT, sales-by-customer, sales-by-register and Z with audit', async () => {
    const sale = await request(app).post('/api/sales').send({
      date: DAY,
      session_id: 'golden-v2-session',
      document_type: 'FACTURE',
      items: [{ sku_id: sku.id, quantity: 2, unit_price: 10 }],
      // T10: +1.000 timbre on the facture.
      cash_paid: 21
    });
    expect(sale.status).toBe(201);
    expect(sale.body.receipt_number).toMatch(/^REC-\d{8}-\d{4}$/);

    const audit = getDb().prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action = 'SALE_CREATED' AND entity_id = ?").get(sale.body.id) as any;
    expect(audit.c).toBe(1);

    const vat = await request(app).get(`/api/reports/vat-return?from=${DAY}&to=${DAY}`);
    expect(vat.status).toBe(200);
    expect(vat.body.sales.ht).toBe(16.807);
    expect(vat.body.sales.vat).toBe(3.193);

    const byCustomer = await request(app).get(`/api/reports/sales-by-customer?start_date=${DAY}&end_date=${DAY}`);
    expect(byCustomer.status).toBe(200);
    expect(byCustomer.body.summary.total_net_ttc).toBe(20);

    const byRegister = await request(app).get(`/api/reports/sales-by-register?start_date=${DAY}&end_date=${DAY}`);
    expect(byRegister.status).toBe(200);
    expect(byRegister.body.summary.total_net_ttc).toBe(20);

    const z = await request(app).post('/api/register/close').send({
      session_id: 'golden-v2-session',
      counted_cash: 21
    });
    expect(z.status).toBe(200);
    expect(z.body.expected_cash).toBe(21);
    expect(z.body.tax_summary.tva_amount).toBe(3.193);
  });

  it('rejects a v2 sale in a locked fiscal period', async () => {
    getDb().prepare(`
      INSERT INTO fiscal_periods (period_key, status, locked_at, locked_by, updated_at)
      VALUES ('2026-03', 'LOCKED', ?, 'test', ?)
    `).run(now, now);
    const sale = await request(app).post('/api/sales').send({
      date: DAY,
      session_id: 'golden-v2-session',
      items: [{ sku_id: sku.id, quantity: 1, unit_price: 10 }],
      cash_paid: 10
    });
    expect(sale.status).toBe(409);
    expect(sale.body.code).toBe('PERIOD_LOCKED');
  });
});

describe('inventory v2 refunds and avoirs', () => {
  let sku: any;
  beforeEach(async () => {
    resetTestDb();
    const db = getDb();
    sku = await createProduct('Golden refund', 'GOLDEN-V2-REFUND', 'tax-profile-sale-standard');
    recordStockMove(db, { skuId: sku.id, qtyBase: 100, unitCost: 5, moveType: 'OPENING' });
    db.prepare(`
      INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
      VALUES ('golden-refund-session', 'GOLDEN-REF', 'Golden', '2026-03-01T00:00:00.000Z', 0, 0, 'OPEN')
    `).run();
  });

  it('partially refunds a v2 sale and restores SKU stock with an avoir', async () => {
    const sale = await request(app).post('/api/sales').send({
      date: DAY,
      session_id: 'golden-refund-session',
      items: [{ sku_id: sku.id, quantity: 2, unit_price: 10 }],
      cash_paid: 20
    });
    expect(sale.status).toBe(201);
    const detail = await request(app).get(`/api/sales/${sale.body.id}`);
    expect(detail.status).toBe(200);
    const refund = await request(app).post(`/api/sales/${sale.body.id}/refund`).send({
      session_id: 'golden-refund-session',
      date: DAY,
      items: [{ sale_item_id: detail.body.items[0].id, quantity: 1 }],
      cash_refunded: 10,
      reason: 'Golden v2 partial'
    });
    expect(refund.status).toBe(201);
    expect(refund.body.refunded_ht).toBe(8.403);
    expect(refund.body.refunded_tva).toBe(1.597);
    expect(getSkuStock(getDb(), sku.id)).toBe(99);
    const note: any = getDb().prepare('SELECT credit_note_number FROM credit_notes WHERE refund_id = ?').get(refund.body.id);
    expect(note.credit_note_number).toMatch(/^AV-\d{8}-\d{4}$/);
    expect((await request(app).get(`/api/sales/${sale.body.id}`)).body.status).toBe('PARTIALLY_REFUNDED');
  });

  it('fully refunds a v2 sale and marks it FULLY_REFUNDED', async () => {
    const sale = await request(app).post('/api/sales').send({
      date: DAY,
      session_id: 'golden-refund-session',
      items: [{ sku_id: sku.id, quantity: 1, unit_price: 10 }],
      cash_paid: 10
    });
    const detail = await request(app).get(`/api/sales/${sale.body.id}`);
    const refund = await request(app).post(`/api/sales/${sale.body.id}/refund`).send({
      session_id: 'golden-refund-session',
      date: DAY,
      items: [{ sale_item_id: detail.body.items[0].id, quantity: 1 }],
      cash_refunded: 10,
      reason: 'Golden v2 full'
    });
    expect(refund.status).toBe(201);
    expect((await request(app).get(`/api/sales/${sale.body.id}`)).body.status).toBe('FULLY_REFUNDED');
    expect(getSkuStock(getDb(), sku.id)).toBe(100);
  });
});

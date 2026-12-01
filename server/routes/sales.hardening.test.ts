import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, resetTestDb, getDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { DELIVERY_FEE_LINE_NAME } from '../constants.js';

/**
 * Phase 1 hardening (docs/audit-2026-11-15/10_SALES.md):
 * S-01 persisted price overrides, S-02 sale date bounds, S-03 cashier
 * attribution, S-04 binding credit limit, S-05 duplicate instrument numbers,
 * S-06 magnitude ceilings.
 */

const SESSION_OPENED_AT = '2026-11-01 08:00:00';

function seedFixtures(opts: { creditLimit?: number | null } = {}) {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
    VALUES ('ses-h', 'SES-H', 'Countertop', ?, 0, 0, 'OPEN')
  `).run(SESSION_OPENED_AT);
  seedSku(db, {
    skuId: 'prod-h',
    productName: 'Produit',
    variantLabel: 'Piece',
    retailPrice: 10.000,
    wholesalePrice: 8.000,
    stockQty: 1000,
    stockCost: 5.000,
    barcodes: [{ barcode: '619000000099', isPrimary: true }]
  });
  db.prepare(`
    INSERT INTO customers (id, name, type, wallet_balance, credit_limit, created_at, updated_at)
    VALUES ('cust-h', 'Client', 'RETAIL', 0, ?, ?, ?)
  `).run(opts.creditLimit === undefined ? null : opts.creditLimit, now, now);
  db.prepare(`
    INSERT INTO cashiers (id, name, pin, role, active, created_at)
    VALUES ('cash-h', 'Ahmed Caissier', '0000', 'CASHIER', 1, ?), ('cash-off', 'Inactif', '0000', 'CASHIER', 0, ?)
  `).run(now, now);
  return db;
}

const saleBody = (over: any = {}) => ({
  session_id: 'ses-h',
  items: [{ sku_id: 'prod-h', quantity: 1, unit_price: 10 }],
  cash_paid: 10,
  ...over
});

describe('Sales hardening (Phase 1)', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('S-01 persists the price override flag and the catalog price', async () => {
    const db = seedFixtures();

    const res = await request(app).post('/api/sales').send({
      session_id: 'ses-h',
      items: [{ sku_id: 'prod-h', quantity: 2, unit_price: 0.001 }],
      cash_paid: 0.002
    });
    expect(res.status).toBe(201);

    const row: any = db.prepare('SELECT unit_price, catalog_unit_price, overridden FROM sale_items LIMIT 1').get();
    expect(row.unit_price).toBe(0.001);
    expect(row.catalog_unit_price).toBe(10);
    expect(row.overridden).toBe(1);

    const detail = await request(app).get(`/api/sales/${res.body.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.items[0].overridden).toBe(true);
  });

  it('S-01 leaves overridden at 0 when the price matches the catalog', async () => {
    const db = seedFixtures();
    await request(app).post('/api/sales').send(saleBody());
    const row: any = db.prepare('SELECT overridden, catalog_unit_price FROM sale_items LIMIT 1').get();
    expect(row.catalog_unit_price).toBe(10);
    expect(row.overridden).toBe(0);
  });

  it('S-01 reports override count and delta in the register report', async () => {
    seedFixtures();
    // 2 units sold 10.000 below catalog each → delta 20.000
    await request(app).post('/api/sales').send({
      session_id: 'ses-h',
      items: [{ sku_id: 'prod-h', quantity: 2, unit_price: 0.001 }],
      cash_paid: 0.002
    });
    await request(app).post('/api/sales').send(saleBody());

    const res = await request(app).get('/api/reports/sales-by-register');
    expect(res.status).toBe(200);
    expect(res.body.summary.price_override_count).toBe(1);
    expect(res.body.summary.price_override_delta).toBe(19.998);
  });

  it('rejects a cheque tender when instruments are disabled', async () => {
    const db = seedFixtures();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('enabled_modules', '[]')").run();

    const blocked = await request(app).post('/api/sales').send(saleBody({
      customer_id: 'cust-h',
      cash_paid: 0,
      check_paid: 10,
      check_number: 'CHQ-INSTRUMENTS-OFF',
      check_bank: 'BIAT'
    }));
    expect(blocked.status).toBe(422);
    expect(blocked.body.code).toBe('INSTRUMENTS_DISABLED');

    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('enabled_modules', '[\"commercial_paper\"]')").run();
    const allowed = await request(app).post('/api/sales').send(saleBody({
      customer_id: 'cust-h',
      cash_paid: 0,
      check_paid: 10,
      check_number: 'CHQ-INSTRUMENTS-ON',
      check_bank: 'BIAT'
    }));
    expect(allowed.status).toBe(201);
  });

  it('rejects a container loan when containers are disabled', async () => {
    const db = seedFixtures();
    db.prepare(`
      INSERT INTO container_types (id, name, capacity_liters, stock_quantity, active, created_at)
      VALUES ('ct-test', 'Bouteille test', 1, 10, 1, '2026-01-01')
    `).run();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('enabled_modules', '[]')").run();

    const body = saleBody({
      customer_id: 'cust-h',
      items: [{
        sku_id: 'prod-h',
        quantity: 1,
        unit_price: 10,
        loan_container: true,
        container_type_id: 'ct-test'
      }],
      cash_paid: 10
    });

    const blocked = await request(app).post('/api/sales').send(body);
    expect(blocked.status).toBe(422);
    expect(blocked.body.code).toBe('CONTAINERS_DISABLED');

    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('enabled_modules', '[\"containers\"]')").run();
    const allowed = await request(app).post('/api/sales').send(body);
    expect(allowed.status).toBe(201);
  });

  it('rejects a counter delivery fee when counter delivery is disabled', async () => {
    const db = seedFixtures();
    const body = saleBody({
      items: [
        { sku_id: 'prod-h', quantity: 1, unit_price: 10 },
        { is_quick_add: true, quick_add_name: DELIVERY_FEE_LINE_NAME, quantity: 1, unit_price: 5 }
      ],
      cash_paid: 15
    });

    const blocked = await request(app).post('/api/sales').send(body);
    expect(blocked.status).toBe(422);
    expect(blocked.body.code).toBe('DELIVERY_DISABLED');

    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('pos_delivery_enabled', '1')").run();
    const allowed = await request(app).post('/api/sales').send(body);
    expect(allowed.status).toBe(201);
  });

  it('rejects tenders disabled in settings while keeping cash available', async () => {
    const db = seedFixtures();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('enabled_payment_methods', ?)")
      .run(JSON.stringify(['CASH']));

    const cash = await request(app).post('/api/sales').send(saleBody({ cash_paid: 10 }));
    expect(cash.status).toBe(201);

    for (const body of [
      saleBody({ cash_paid: 0, check_paid: 10, check_number: 'CHQ-DISABLED-1' }),
      saleBody({ cash_paid: 0, card_paid: 10 }),
      saleBody({ cash_paid: 0, traite_paid: 10, customer_id: 'cust-h', traite_number: 'TRT-DISABLED-1' }),
      saleBody({ cash_paid: 0, transfer_paid: 10, transfer_reference: 'VIR-DISABLED-1' })
    ]) {
      const res = await request(app).post('/api/sales').send(body);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('PAYMENT_METHOD_DISABLED');
    }
  });

  it('S-02 rejects invalid, future and pre-session sale dates', async () => {
    seedFixtures();

    const invalid = await request(app).post('/api/sales').send(saleBody({ date: 'not-a-date' }));
    expect(invalid.status).toBe(400);
    expect(invalid.body.error).toContain('Date de vente invalide');

    const future = await request(app).post('/api/sales').send(saleBody({ date: '2099-12-31T23:00:00.000Z' }));
    expect(future.status).toBe(400);
    expect(future.body.error).toContain('futur');

    const backdated = await request(app).post('/api/sales').send(saleBody({ date: '1999-01-01T00:00:00.000Z' }));
    expect(backdated.status).toBe(400);
    expect(backdated.body.error).toContain('ouverture de la session');

    const ok = await request(app).post('/api/sales').send(saleBody({ date: '2026-11-01T09:00:00.000Z' }));
    expect(ok.status).toBe(201);
  });

  it('S-03 rejects unknown and inactive cashiers and takes the name from the database', async () => {
    seedFixtures();

    const unknown = await request(app).post('/api/sales').send(saleBody({ cashier_id: 'nope', cashier_name: 'Fantome' }));
    expect(unknown.status).toBe(400);
    expect(unknown.body.error).toContain('Caissier introuvable');

    const inactive = await request(app).post('/api/sales').send(saleBody({ cashier_id: 'cash-off' }));
    expect(inactive.status).toBe(400);
    expect(inactive.body.error).toContain('désactivé');

    const ok = await request(app).post('/api/sales').send(saleBody({ cashier_id: 'cash-h', cashier_name: 'Nom Usurpé' }));
    expect(ok.status).toBe(201);
    expect(ok.body.cashier_id).toBe('cash-h');
    expect(ok.body.cashier_name).toBe('Ahmed Caissier');
  });

  it('S-04 binds the credit limit to open debt plus the new credit amount', async () => {
    seedFixtures({ creditLimit: 100 });

    const creditSale = (qty: number) => request(app).post('/api/sales').send({
      session_id: 'ses-h',
      customer_id: 'cust-h',
      items: [{ sku_id: 'prod-h', quantity: qty, unit_price: 10 }],
      cash_paid: 0,
      credit_amount: qty * 10
    });

    const first = await creditSale(6); // 60 DT
    expect(first.status).toBe(201);

    const second = await creditSale(6); // would be 120 DT outstanding
    expect(second.status).toBe(400);
    expect(second.body.error).toContain('Plafond de crédit dépassé');

    const withinLimit = await creditSale(4); // 100 DT outstanding
    expect(withinLimit.status).toBe(201);
  });

  it('S-04 does not restrict customers without a configured limit', async () => {
    seedFixtures({ creditLimit: null });
    const res = await request(app).post('/api/sales').send(saleBody({ customer_id: 'cust-h', cash_paid: 0, credit_amount: 10 }));
    expect(res.status).toBe(201);
  });

  it('S-05 rejects a cheque number already recorded', async () => {
    seedFixtures();
    const body = saleBody({
      customer_id: 'cust-h',
      cash_paid: 0,
      check_paid: 10,
      check_number: 'CHQ-UNIQUE-1',
      check_bank: 'BIAT'
    });
    expect((await request(app).post('/api/sales').send(body)).status).toBe(201);

    const dup = await request(app).post('/api/sales').send(body);
    expect(dup.status).toBe(400);
    expect(dup.body.error).toContain('déjà enregistré');
  });

  it('S-05 rejects a traite number already recorded', async () => {
    seedFixtures();
    const body = saleBody({
      customer_id: 'cust-h',
      cash_paid: 0,
      traite_paid: 10,
      traite_number: 'TRT-UNIQUE-1',
      traite_bank: 'BIAT',
      traite_due_date: '2026-12-01'
    });
    expect((await request(app).post('/api/sales').send(body)).status).toBe(201);

    const dup = await request(app).post('/api/sales').send(body);
    expect(dup.status).toBe(400);
    expect(dup.body.error).toContain('déjà enregistré');
  });

  it('S-06 rejects absurd quantities and line totals', async () => {
    seedFixtures();

    const hugeQty = await request(app).post('/api/sales').send({
      session_id: 'ses-h',
      items: [{ sku_id: 'prod-h', quantity: 2_000_000, unit_price: 1 }],
      cash_paid: 2_000_000
    });
    expect(hugeQty.status).toBe(400);
    expect(hugeQty.body.error).toContain('Quantité trop élevée');

    const hugeLine = await request(app).post('/api/sales').send({
      session_id: 'ses-h',
      items: [{ sku_id: 'prod-h', quantity: 1, unit_price: 2_000_000 }],
      cash_paid: 2_000_000
    });
    expect(hugeLine.status).toBe(400);
    expect(hugeLine.body.error).toContain('Montant de ligne trop élevé');
  });
});

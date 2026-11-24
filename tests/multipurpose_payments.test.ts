import { describe, it, expect, beforeEach } from 'vitest';
import { resetTestDb, app, request, getDb } from './testApp.js';

describe('Multi-Purpose ERP & Commercial Paper Integration Tests', () => {
  beforeEach(() => {
    const db = resetTestDb();

    // Seed customers
    db.prepare(`
      INSERT INTO customers (id, name, type, reseller_discount_percent, wallet_balance, created_at, updated_at)
      VALUES
        ('cust-retail', 'Client Passager', 'RETAIL', 0, 0, '2026-09-07', '2026-09-07'),
        ('cust-b2b', 'Librairie Al Manar SARL', 'RESELLER', 10, 0, '2026-09-07', '2026-09-07')
    `).run();

    // Seed product
    db.prepare(`
      INSERT INTO product_families (id, name, category, type, created_at, updated_at)
      VALUES ('fam-books', 'Fournitures Scolaires', 'Papeterie', 'RESALE', '2026-09-07', '2026-09-07')
    `).run();

    db.prepare(`
      INSERT INTO products (id, family_id, name, size_label, barcode, stock_quantity, retail_price, wholesale_price, created_at, updated_at)
      VALUES ('prod-cahier', 'fam-books', 'Cahier de dessin 48p', '48p', '619123456789', 50, 2.500, 2.000, '2026-09-07', '2026-09-07')
    `).run();

    // Seed supplier
    db.prepare(`
      INSERT INTO suppliers (id, name, phone, email, address, created_at, updated_at)
      VALUES ('sup-papeterie', 'Papeterie Centrale Tunis', '71234567', 'contact@papeterie.tn', 'Tunis', '2026-09-07', '2026-09-07')
    `).run();

    // Open register session
    db.prepare(`
      INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
      VALUES ('ses-multi-01', 'SES-M01', 'Comptoir Principal', '2026-09-07 08:00:00', 100.000, 100.000, 'OPEN')
    `).run();
  });

  it('rejects a sale with traite_paid > 0 if no customer is provided', async () => {
    const res = await request(app)
      .post('/api/sales')
      .send({
        items: [{ product_id: 'prod-cahier', quantity: 10, unit_price: 2.500 }],
        traite_paid: 25.000,
        traite_bank: 'BIAT',
        traite_due_date: '2026-12-31'
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/traite.*client/i);
  });

  it('accepts a sale with traite_paid with valid customer and inserts into commercial_paper (RECEIVED)', async () => {
    const res = await request(app)
      .post('/api/sales')
      .send({
        customer_id: 'cust-b2b',
        items: [{ product_id: 'prod-cahier', quantity: 10, unit_price: 2.500 }],
        traite_paid: 25.000,
        traite_number: 'TRT-98765',
        traite_bank: 'BIAT',
        traite_due_date: '2026-12-31'
      });

    expect(res.status).toBe(201);
    expect(res.body.sale.traite_paid).toBe(25.000);
    expect(res.body.sale.traite_bank).toBe('BIAT');

    // Check commercial_paper insertion
    const db = getDb();
    const paper: any = db.prepare('SELECT * FROM commercial_paper WHERE sale_id = ?').get(res.body.sale.id);
    expect(paper).toBeDefined();
    expect(paper.type).toBe('TRAITE');
    expect(paper.direction).toBe('RECEIVED');
    expect(paper.amount).toBe(25.000);
    expect(paper.paper_number).toBe('TRT-98765');
    expect(paper.bank_name).toBe('BIAT');
    expect(paper.drawer_name).toBe('Librairie Al Manar SARL');
    expect(paper.status).toBe('EN_PORTEFEUILLE');
  });

  it('accepts a sale with virement (transfer_paid) and sets status to EN_ATTENTE', async () => {
    const res = await request(app)
      .post('/api/sales')
      .send({
        customer_id: 'cust-b2b',
        items: [{ product_id: 'prod-cahier', quantity: 4, unit_price: 2.500 }],
        transfer_paid: 10.000,
        transfer_reference: 'VIR-2026-001',
        transfer_bank: 'STB'
      });

    expect(res.status).toBe(201);
    expect(res.body.sale.transfer_paid).toBe(10.000);
    expect(res.body.sale.transfer_bank).toBe('STB');
    expect(res.body.sale.transfer_status).toBe('EN_ATTENTE');
  });

  it('guarantees Blind Cash Audit Invariant: traite & transfer do not affect expected cash drawer count', async () => {
    // 1. Sale with cash: 10.000 DT
    await request(app)
      .post('/api/sales')
      .send({
        session_id: 'ses-multi-01',
        items: [{ product_id: 'prod-cahier', quantity: 4, unit_price: 2.500 }],
        cash_paid: 10.000
      });

    // 2. Sale with traite: 25.000 DT
    await request(app)
      .post('/api/sales')
      .send({
        session_id: 'ses-multi-01',
        customer_id: 'cust-b2b',
        items: [{ product_id: 'prod-cahier', quantity: 10, unit_price: 2.500 }],
        traite_paid: 25.000,
        traite_bank: 'UIB',
        traite_due_date: '2026-11-30'
      });

    // 3. Sale with virement: 15.000 DT
    await request(app)
      .post('/api/sales')
      .send({
        session_id: 'ses-multi-01',
        customer_id: 'cust-b2b',
        items: [{ product_id: 'prod-cahier', quantity: 6, unit_price: 2.500 }],
        transfer_paid: 15.000,
        transfer_reference: 'VIR-99',
        transfer_bank: 'Attijari'
      });

    // Verify session expected_cash from interim Rapport X
    const xRes = await request(app).get('/api/register/sessions/ses-multi-01/report-x');
    expect(xRes.status).toBe(200);

    // Blind count: the interim X report must not reveal expected cash while OPEN.
    expect(xRes.body.cash_breakdown.expected_cash).toBeUndefined();

    // Cash is a blind-count component; only non-cash tenders remain visible.
    expect(xRes.body.payments.cash_paid).toBeUndefined();
    expect(xRes.body.cashiers.every((c: any) => c.cash_paid === undefined)).toBe(true);
    expect(xRes.body.payments.traite_paid).toBe(25.000);
    expect(xRes.body.payments.transfer_paid).toBe(15.000);
  });

  it('records a supplier purchase with multi-tender and issues commercial paper (ISSUED)', async () => {
    const res = await request(app)
      .post('/api/suppliers/purchases')
      .send({
        supplier_id: 'sup-papeterie',
        payment_method: 'SPLIT',
        cash_paid: 50.000,
        traite_paid: 150.000,
        traite_number: 'TRT-FOURN-01',
        traite_bank: 'Amen Bank',
        traite_due_date: '2026-12-15',
        transfer_paid: 100.000,
        transfer_reference: 'VIR-FOURN-01',
        items: [
          {
            product_id: 'prod-cahier',
            quantity: 150,
            unit_cost: 2.000
          }
        ]
      });

    expect(res.status).toBe(201);
    expect(res.body.traite_paid).toBe(150.000);
    expect(res.body.transfer_paid).toBe(100.000);

    // Verify commercial_paper insertion for ISSUED traite
    const db = getDb();
    const paper: any = db.prepare('SELECT * FROM commercial_paper WHERE purchase_id = ?').get(res.body.id);
    expect(paper).toBeDefined();
    expect(paper.type).toBe('TRAITE');
    expect(paper.direction).toBe('ISSUED');
    expect(paper.amount).toBe(150.000);
    expect(paper.payee_name).toBe('Papeterie Centrale Tunis');
    expect(paper.status).toBe('EN_PORTEFEUILLE');
  });

  it('persists and retrieves enabled_modules via shop settings API', async () => {
    const modulesToEnable = ['manufacturing', 'bookshop', 'reseller', 'online_ordering'];

    const updateRes = await request(app)
      .post('/api/settings/shop')
      .send({
        shop_name: 'Librairie & Café Al Jazira',
        enabled_modules: modulesToEnable
      });

    expect(updateRes.status).toBe(200);

    const getRes = await request(app).get('/api/settings/shop');
    expect(getRes.status).toBe(200);
    expect(getRes.body.shop_name).toBe('Librairie & Café Al Jazira');
    expect(JSON.parse(getRes.body.enabled_modules)).toEqual(modulesToEnable);
  });
});

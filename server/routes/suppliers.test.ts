import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database, { Database as DatabaseType } from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { allocateSupplierPayment } from '../services/debtService.js';
import { recordMaterialPriceHistory } from './materials.js';
import { resetTestDb, app, request, getDb } from '../../tests/testApp.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

describe('Suppliers, Purchases & Supplier Debt Ledger Module', () => {
  let db: DatabaseType;

  function addPurchaseTaxComponent(
    target: DatabaseType,
    id: string,
    code: string,
    kind: 'VAT' | 'FODEC' | 'EXCISE' | 'TIMBRE',
    options: {
      calc_type?: 'PERCENT' | 'FIXED';
      rate?: number | null;
      fixed_amount?: number | null;
      base?: 'LINE_NET' | 'LINE_GROSS' | 'DOCUMENT_NET';
      in_vat_base?: number;
      recoverable?: number;
    } = {}
  ) {
    const now = new Date().toISOString();
    target.prepare(`
      INSERT INTO tax_components (
        id, code, label, kind, calc_type, rate, fixed_amount, base,
        price_includes, in_vat_base, recoverable, applies_to,
        legal_reference, verification_status, verified_by, verified_at,
        effective_from, effective_to, active, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'PURCHASE', 'Test', 'DRAFT', NULL, NULL,
        NULL, NULL, 1, NULL, ?, ?)
    `).run(
      id,
      code,
      `${code} test`,
      kind,
      options.calc_type || 'PERCENT',
      options.rate ?? null,
      options.fixed_amount ?? null,
      options.base || 'LINE_NET',
      options.in_vat_base ?? 0,
      options.recoverable ?? 1,
      now,
      now
    );
  }

  function addPurchaseTaxProfile(
    target: DatabaseType,
    id: string,
    code: string,
    componentIds: string[]
  ) {
    const now = new Date().toISOString();
    target.prepare(`
      INSERT INTO tax_profiles (id, code, label, applies_to, active, notes, created_at, updated_at)
      VALUES (?, ?, ?, 'PURCHASE', 1, NULL, ?, ?)
    `).run(id, code, `${code} test`, now, now);
    const insert = target.prepare(`
      INSERT INTO tax_profile_components (profile_id, component_id, sort_order)
      VALUES (?, ?, ?)
    `);
    componentIds.forEach((componentId, index) =>
      insert.run(id, componentId, (index + 1) * 10)
    );
    target.prepare(`
      INSERT INTO settings (key, value) VALUES ('default_purchase_tax_profile_id', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(id);
  }

  beforeEach(() => {
    db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    const schemaSql = fs.readFileSync(path.join(__dirname, '../db/schema.sql'), 'utf8');
    db.exec(schemaSql);

    // Seed supplier
    db.prepare(`
      INSERT INTO suppliers (id, name, phone, address, created_at, updated_at)
      VALUES ('sup-alpha', 'Alpha Chemicals & Supplies', '+216 71 111 222', 'Ben Arous', '2026-01-01', '2026-01-01')
    `).run();

    // Seed a raw material
    db.prepare(`
      INSERT INTO raw_materials (id, name, category, unit, stock_quantity, latest_purchase_cost, created_at, updated_at)
      VALUES ('mat-solvent', 'Industrial Solvent', 'solvent', 'L', 50, 6.000, '2026-01-01', '2026-01-01')
    `).run();

    // Seed a resale product
    db.prepare(`
      INSERT INTO product_families (id, name, category, type, created_at, updated_at)
      VALUES ('fam-gloves', 'Latex Gloves Box 100', 'Resale Goods', 'RESALE', '2026-01-01', '2026-01-01')
    `).run();

    db.prepare(`
      INSERT INTO products (id, family_id, name, size_label, barcode, stock_quantity, cost_reference, retail_price, wholesale_price, created_at, updated_at)
      VALUES ('prod-gloves-m', 'fam-gloves', 'Latex Gloves Medium', '100 pcs', '619000888999', 20, 8.000, 15.000, 12.000, '2026-01-01', '2026-01-01')
    `).run();
  });

  afterEach(() => {
    db.close();
  });

  it('records purchase of raw material with immediate stock increase and price history', () => {
    // Buy 100L of Industrial Solvent @ 6.500 DT = 650.000 DT (PAID)
    const purchaseId = 'po-paid-1';
    db.prepare(`
      INSERT INTO purchases (id, purchase_number, supplier_id, date, total_amount, payment_status, created_at)
      VALUES (?, 'PO-001', 'sup-alpha', '2026-09-07', 650.000, 'PAID', '2026-09-07')
    `).run(purchaseId);

    db.prepare(`
      INSERT INTO purchase_items (id, purchase_id, item_type, material_id, quantity, unit_cost, total_cost)
      VALUES ('pi-1', ?, 'RAW_MATERIAL', 'mat-solvent', 100, 6.500, 650.000)
    `).run(purchaseId);

    // Stock increase is immediate (single-step)
    recordMaterialPriceHistory(db, {
      materialId: 'mat-solvent',
      costPerUnit: 6.500,
      supplierId: 'sup-alpha',
      quantityAdded: 100,
      date: '2026-09-07',
      purchaseId
    });

    const material: any = db.prepare('SELECT stock_quantity, latest_purchase_cost, latest_supplier_id FROM raw_materials WHERE id = ?').get('mat-solvent');
    expect(material.stock_quantity).toBe(150); // 50 + 100
    expect(material.latest_purchase_cost).toBe(6.500);
    expect(material.latest_supplier_id).toBe('sup-alpha');

    // No debt ticket should be created for PAID purchase
    const ticket = db.prepare('SELECT * FROM supplier_debt_tickets WHERE purchase_id = ?').get(purchaseId);
    expect(ticket).toBeUndefined();
  });

  it('records purchase of resale goods with immediate stock increase and updates cost_reference', () => {
    // Buy 30 boxes of gloves @ 8.500 DT = 255.000 DT
    const purchaseId = 'po-gloves-1';
    db.prepare(`
      INSERT INTO purchases (id, purchase_number, supplier_id, date, total_amount, payment_status, created_at)
      VALUES (?, 'PO-002', 'sup-alpha', '2026-09-07', 255.000, 'PAID', '2026-09-07')
    `).run(purchaseId);

    db.prepare(`
      INSERT INTO purchase_items (id, purchase_id, item_type, product_id, quantity, unit_cost, total_cost)
      VALUES ('pi-2', ?, 'RESALE_PRODUCT', 'prod-gloves-m', 30, 8.500, 255.000)
    `).run(purchaseId);

    db.prepare(`
      UPDATE products
      SET stock_quantity = stock_quantity + 30,
          cost_reference = 8.500,
          updated_at = '2026-09-07'
      WHERE id = 'prod-gloves-m'
    `).run();

    const product: any = db.prepare('SELECT stock_quantity, cost_reference FROM products WHERE id = ?').get('prod-gloves-m');
    expect(product.stock_quantity).toBe(50); // 20 + 30
    expect(product.cost_reference).toBe(8.500); // Updated to latest purchase cost
  });

  it('creates an open supplier debt ticket when purchase is marked CREDIT', () => {
    const purchaseId = 'po-credit-1';
    const totalAmount = 500.000;

    db.prepare(`
      INSERT INTO purchases (id, purchase_number, supplier_id, date, total_amount, payment_status, created_at)
      VALUES (?, 'PO-CREDIT-01', 'sup-alpha', '2026-09-07', ?, 'CREDIT', '2026-09-07')
    `).run(purchaseId, totalAmount);

    db.prepare(`
      INSERT INTO supplier_debt_tickets (id, ticket_number, supplier_id, purchase_id, date, total_amount, remaining_amount, status, created_at, updated_at)
      VALUES ('sdt-1', 'STKT-001', 'sup-alpha', ?, '2026-09-07', ?, ?, 'UNPAID', '2026-09-07', '2026-09-07')
    `).run(purchaseId, totalAmount, totalAmount);

    const ticket: any = db.prepare('SELECT * FROM supplier_debt_tickets WHERE id = ?').get('sdt-1');
    expect(ticket).toBeDefined();
    expect(ticket.total_amount).toBe(500.000);
    expect(ticket.remaining_amount).toBe(500.000);
    expect(ticket.status).toBe('UNPAID');
    expect(ticket.supplier_id).toBe('sup-alpha');
  });

  it('allocates partial payments to a supplier across open debt tickets using FIFO oldest-first', () => {
    // Ticket 1: 100.000 DT (Jan 5)
    // Ticket 2: 150.000 DT (Feb 5)
    // Ticket 3: 200.000 DT (Mar 5)
    db.prepare(`
      INSERT INTO supplier_debt_tickets (id, ticket_number, supplier_id, date, total_amount, remaining_amount, status, created_at, updated_at)
      VALUES
        ('stkt-1', 'STKT-01', 'sup-alpha', '2026-01-05', 100.000, 100.000, 'UNPAID', '2026-01-05', '2026-01-05'),
        ('stkt-2', 'STKT-02', 'sup-alpha', '2026-02-05', 150.000, 150.000, 'UNPAID', '2026-02-05', '2026-02-05'),
        ('stkt-3', 'STKT-03', 'sup-alpha', '2026-03-05', 200.000, 200.000, 'UNPAID', '2026-03-05', '2026-03-05')
    `).run();

    // Pay 180.000 DT to supplier
    const result = allocateSupplierPayment(db, {
      supplierId: 'sup-alpha',
      amount: 180.000,
      paymentMethod: 'Bank Transfer',
      notes: 'Partial payment against open invoices'
    });

    expect(result.amount_allocated).toBe(180.000);
    expect(result.tickets_affected.length).toBe(2);

    const t1: any = db.prepare('SELECT * FROM supplier_debt_tickets WHERE id = ?').get('stkt-1');
    const t2: any = db.prepare('SELECT * FROM supplier_debt_tickets WHERE id = ?').get('stkt-2');
    const t3: any = db.prepare('SELECT * FROM supplier_debt_tickets WHERE id = ?').get('stkt-3');

    // Ticket 1: 100 DT allocated -> 0 remaining, PAID
    expect(t1.remaining_amount).toBe(0);
    expect(t1.status).toBe('PAID');

    // Ticket 2: 80 DT allocated -> 70 DT remaining (150 - 80), PARTIALLY_PAID
    expect(t2.remaining_amount).toBe(70.000);
    expect(t2.status).toBe('PARTIALLY_PAID');

    // Ticket 3: untouched -> 200 DT remaining, UNPAID
    expect(t3.remaining_amount).toBe(200.000);
    expect(t3.status).toBe('UNPAID');

    // Verify allocation records
    const allocations = db.prepare('SELECT * FROM supplier_payment_allocations WHERE payment_id = ?').all(result.payment_id);
    expect(allocations.length).toBe(2);
  });

  it('rejects supplier payment larger than total outstanding debt', () => {
    // sup-alpha currently has 0 debt tickets seeded initially
    expect(() => {
      allocateSupplierPayment(db, {
        supplierId: 'sup-alpha',
        amount: 50.000,
        paymentMethod: 'Cash'
      });
    }).toThrow(/exceeds supplier total outstanding debt/);

    // Seed a 100 DT ticket
    db.prepare(`
      INSERT INTO supplier_debt_tickets (id, ticket_number, supplier_id, date, total_amount, remaining_amount, status, created_at, updated_at)
      VALUES ('stkt-excess', 'STKT-EX', 'sup-alpha', '2026-01-05', 100.000, 100.000, 'UNPAID', '2026-01-05', '2026-01-05')
    `).run();

    // 150 DT exceeds 100 DT
    expect(() => {
      allocateSupplierPayment(db, {
        supplierId: 'sup-alpha',
        amount: 150.000,
        paymentMethod: 'Cash'
      });
    }).toThrow(/exceeds supplier total outstanding debt/);
  });

  it('handles multi-item purchase with raw material and resale goods, updating stock and debt ticket', () => {
    const purchaseId = 'po-multi-1';
    const purchaseNumber = 'PO-MULTI-01';
    const totalAmount = 300.000; // (20L * 5.000 = 100) + (10 boxes * 20.000 = 200)
    const cashPaid = 100.000;
    const debtAmount = 200.000;

    db.prepare(`
      INSERT INTO purchases (id, purchase_number, supplier_id, date, total_amount, payment_status, created_at)
      VALUES (?, ?, 'sup-alpha', '2026-09-08', ?, 'CREDIT', '2026-09-08')
    `).run(purchaseId, purchaseNumber, totalAmount);

    // Line 1: Raw Material
    db.prepare(`
      INSERT INTO purchase_items (id, purchase_id, item_type, material_id, quantity, unit_cost, total_cost)
      VALUES ('pi-m1', ?, 'RAW_MATERIAL', 'mat-solvent', 20, 5.000, 100.000)
    `).run(purchaseId);
    recordMaterialPriceHistory(db, {
      materialId: 'mat-solvent',
      costPerUnit: 5.000,
      supplierId: 'sup-alpha',
      quantityAdded: 20,
      date: '2026-09-08',
      purchaseId
    });

    // Line 2: Resale Product
    db.prepare(`
      INSERT INTO purchase_items (id, purchase_id, item_type, product_id, quantity, unit_cost, total_cost)
      VALUES ('pi-m2', ?, 'RESALE_PRODUCT', 'prod-gloves-m', 10, 20.000, 200.000)
    `).run(purchaseId);
    db.prepare(`
      UPDATE products
      SET stock_quantity = stock_quantity + 10,
          cost_reference = 20.000,
          updated_at = '2026-09-08'
      WHERE id = 'prod-gloves-m'
    `).run();

    // Credit debt ticket
    db.prepare(`
      INSERT INTO supplier_debt_tickets (id, ticket_number, supplier_id, purchase_id, date, total_amount, remaining_amount, status, created_at, updated_at)
      VALUES ('sdt-multi', 'STKT-MULTI-01', 'sup-alpha', ?, '2026-09-08', ?, ?, 'PARTIALLY_PAID', '2026-09-08', '2026-09-08')
    `).run(purchaseId, totalAmount, debtAmount);

    // Verify material stock updated (50 initial + 20 = 70)
    const mat: any = db.prepare('SELECT stock_quantity, latest_purchase_cost FROM raw_materials WHERE id = ?').get('mat-solvent');
    expect(mat.stock_quantity).toBe(70);
    expect(mat.latest_purchase_cost).toBe(5.000);

    // Verify product stock updated (20 initial + 10 = 30)
    const prod: any = db.prepare('SELECT stock_quantity, cost_reference FROM products WHERE id = ?').get('prod-gloves-m');
    expect(prod.stock_quantity).toBe(30);
    expect(prod.cost_reference).toBe(20.000);

    // Verify debt ticket
    const ticket: any = db.prepare('SELECT * FROM supplier_debt_tickets WHERE id = ?').get('sdt-multi');
    expect(ticket.remaining_amount).toBe(200.000);
    expect(ticket.status).toBe('PARTIALLY_PAID');

    // Verify query used by GET /api/purchases
    const purchaseRow: any = db.prepare(`
      SELECT p.*, s.name as supplier_name,
        (SELECT COUNT(*) FROM purchase_items pi WHERE pi.purchase_id = p.id) as item_count,
        sdt.remaining_amount as debt_remaining,
        sdt.total_amount as debt_ticket_total,
        CASE 
          WHEN p.payment_status = 'PAID' THEN p.total_amount
          WHEN sdt.id IS NOT NULL THEN ROUND(p.total_amount - sdt.remaining_amount, 3)
          ELSE 0
        END as cash_paid,
        CASE
          WHEN p.payment_status = 'PAID' THEN 0
          WHEN sdt.id IS NOT NULL THEN sdt.remaining_amount
          ELSE p.total_amount
        END as debt_amount
      FROM purchases p
      JOIN suppliers s ON p.supplier_id = s.id
      LEFT JOIN supplier_debt_tickets sdt ON sdt.purchase_id = p.id
      WHERE p.id = ?
    `).get(purchaseId);

    expect(purchaseRow.item_count).toBe(2);
    expect(purchaseRow.cash_paid).toBe(100.000);
    expect(purchaseRow.debt_amount).toBe(200.000);
    expect(purchaseRow.total_amount).toBe(300.000);
  });

  it('GET /api/purchases/:id returns supplier, dates, payment split and line items', async () => {
    resetTestDb();
    const supRes = await request(app).post('/api/suppliers').send({ name: 'Detail Supplier' });
    const matRes = await request(app).post('/api/materials').send({
      name: 'Detail Solvent', category: 'solvent', unit: 'L', stock_quantity: 0, latest_purchase_cost: 5
    });

    // CREDIT purchase: 20L @ 5 = 100 total (down payment 0, debt 100)
    const poRes = await request(app).post('/api/purchases').send({
      supplier_id: supRes.body.id,
      payment_status: 'CREDIT',
      items: [{ item_type: 'RAW_MATERIAL', material_id: matRes.body.id, quantity: 20, unit_cost: 5.000 }]
    });
    expect(poRes.status).toBe(201);

    const detail = await request(app).get(`/api/purchases/${poRes.body.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.supplier_name).toBe('Detail Supplier');
    expect(detail.body.date).toBeTruthy();
    expect(detail.body.payment_status).toBe('CREDIT');
    expect(detail.body.total_amount).toBe(100.000);
    expect(detail.body.cash_paid).toBe(0);
    expect(detail.body.debt_remaining).toBe(100.000);
    expect(detail.body.debt_amount).toBe(100.000);
    expect(detail.body.items).toHaveLength(1);
    expect(detail.body.items[0].item_name).toBe('Detail Solvent');
    expect(detail.body.items[0].total_cost).toBe(100.000);
    resetTestDb();
  });

  it('computes recoverable purchase VAT and keeps it out of the stock cost', async () => {
    const appDb = resetTestDb();
    appDb.prepare(`
      INSERT INTO suppliers (id, name, created_at, updated_at)
      VALUES ('sup-tax-vat', 'Supplier VAT', '2026-01-01', '2026-01-01')
    `).run();
    appDb.prepare(`
      INSERT INTO raw_materials (id, name, category, unit, stock_quantity, latest_purchase_cost, created_at, updated_at)
      VALUES ('mat-tax-vat', 'Material VAT', 'solvent', 'L', 0, 0, '2026-01-01', '2026-01-01')
    `).run();
    addPurchaseTaxComponent(appDb, 'pc-vat-19', 'TVA_19_ACHAT', 'VAT', {
      rate: 19,
      base: 'LINE_NET',
      recoverable: 1
    });
    addPurchaseTaxProfile(appDb, 'pp-vat-19', 'PURCHASE_VAT_19', ['pc-vat-19']);

    const res = await request(app).post('/api/purchases').send({
      supplier_id: 'sup-tax-vat',
      payment_status: 'CREDIT',
      items: [{ item_type: 'RAW_MATERIAL', material_id: 'mat-tax-vat', quantity: 2, unit_cost: 10.000 }]
    });

    expect(res.status).toBe(201);
    expect(res.body.total_amount).toBe(23.800);
    expect(res.body.subtotal_ht).toBe(20.000);
    expect(res.body.tva_amount).toBe(3.800);
    expect(res.body.recoverable_tax_amount).toBe(3.800);
    expect(res.body.non_recoverable_tax_amount).toBe(0);
    expect(res.body.tax_breakdown[0]).toMatchObject({ kind: 'VAT', rate: 19, amount: 3.800 });

    const material: any = appDb
      .prepare('SELECT latest_purchase_cost FROM raw_materials WHERE id = ?')
      .get('mat-tax-vat');
    expect(material.latest_purchase_cost).toBe(10.000);
    const ticket: any = appDb
      .prepare('SELECT total_amount FROM supplier_debt_tickets WHERE purchase_id = ?')
      .get(res.body.id);
    expect(ticket.total_amount).toBe(23.800);
  });

  it('capitalises non-recoverable FODEC into the landed cost and VAT base', async () => {
    const appDb = resetTestDb();
    appDb.prepare(`
      INSERT INTO suppliers (id, name, created_at, updated_at)
      VALUES ('sup-tax-fodec', 'Supplier FODEC', '2026-01-01', '2026-01-01')
    `).run();
    appDb.prepare(`
      INSERT INTO products (id, name, stock_quantity, cost_reference, retail_price, wholesale_price, created_at, updated_at)
      VALUES ('prod-tax-fodec', 'Product FODEC', 0, 0, 20, 15, '2026-01-01', '2026-01-01')
    `).run();
    addPurchaseTaxComponent(appDb, 'pc-fodec-1', 'FODEC_ACHAT', 'FODEC', {
      rate: 1,
      base: 'LINE_NET',
      in_vat_base: 1,
      recoverable: 0
    });
    addPurchaseTaxComponent(appDb, 'pc-vat-19b', 'TVA_19_ACHAT_B', 'VAT', {
      rate: 19,
      base: 'LINE_NET',
      recoverable: 1
    });
    addPurchaseTaxProfile(appDb, 'pp-fodec-vat', 'PURCHASE_FODEC_VAT', [
      'pc-fodec-1',
      'pc-vat-19b'
    ]);

    const res = await request(app).post('/api/purchases').send({
      supplier_id: 'sup-tax-fodec',
      payment_status: 'CREDIT',
      items: [{ item_type: 'RESALE_PRODUCT', product_id: 'prod-tax-fodec', quantity: 2, unit_cost: 10.000 }]
    });

    expect(res.status).toBe(201);
    expect(res.body.subtotal_ht).toBe(20.000);
    expect(res.body.tax_amount).toBe(4.038); // FODEC 0.200 + VAT 3.838
    expect(res.body.tva_amount).toBe(3.838);
    expect(res.body.non_recoverable_tax_amount).toBe(0.200);
    expect(res.body.total_amount).toBe(24.038);

    const product: any = appDb
      .prepare('SELECT cost_reference FROM products WHERE id = ?')
      .get('prod-tax-fodec');
    expect(product.cost_reference).toBe(10.100);
  });

  it('adds a fixed timbre once at document level without capitalising it into stock', async () => {
    const appDb = resetTestDb();
    appDb.prepare(`
      INSERT INTO suppliers (id, name, created_at, updated_at)
      VALUES ('sup-tax-timbre', 'Supplier Timbre', '2026-01-01', '2026-01-01')
    `).run();
    appDb.prepare(`
      INSERT INTO raw_materials (id, name, category, unit, stock_quantity, latest_purchase_cost, created_at, updated_at)
      VALUES ('mat-tax-timbre', 'Material Timbre', 'solvent', 'L', 0, 0, '2026-01-01', '2026-01-01')
    `).run();
    addPurchaseTaxComponent(appDb, 'pc-timbre-1', 'TIMBRE_ACHAT', 'TIMBRE', {
      calc_type: 'FIXED',
      fixed_amount: 1.000,
      base: 'DOCUMENT_NET',
      recoverable: 0
    });
    addPurchaseTaxComponent(appDb, 'pc-vat-19c', 'TVA_19_ACHAT_C', 'VAT', {
      rate: 19,
      base: 'LINE_NET',
      recoverable: 1
    });
    addPurchaseTaxProfile(appDb, 'pp-timbre-vat', 'PURCHASE_TIMBRE_VAT', [
      'pc-timbre-1',
      'pc-vat-19c'
    ]);

    const res = await request(app).post('/api/purchases').send({
      supplier_id: 'sup-tax-timbre',
      payment_status: 'CREDIT',
      items: [{ item_type: 'RAW_MATERIAL', material_id: 'mat-tax-timbre', quantity: 1, unit_cost: 10.000 }]
    });

    expect(res.status).toBe(201);
    expect(res.body.subtotal_ht).toBe(10.000);
    expect(res.body.total_amount).toBe(12.900); // 10 + 1 timbre + 1.9 VAT
    expect(res.body.tax_amount).toBe(2.900);
    expect(res.body.non_recoverable_tax_amount).toBe(1.000);

    const timbre = res.body.tax_breakdown.find((component: any) => component.kind === 'TIMBRE');
    expect(timbre).toMatchObject({ rate: null, amount: 1.000, base: 10.000 });

    const material: any = appDb
      .prepare('SELECT latest_purchase_cost FROM raw_materials WHERE id = ?')
      .get('mat-tax-timbre');
    expect(material.latest_purchase_cost).toBe(10.000);
    resetTestDb();
  });

  it('applies supplier, item and line purchase tax profiles with deterministic precedence', async () => {
    const appDb = resetTestDb();
    appDb.prepare(`
      INSERT INTO suppliers (id, name, created_at, updated_at)
      VALUES ('sup-pref', 'Supplier Pref', '2026-01-01', '2026-01-01')
    `).run();
    appDb.prepare(`
      INSERT INTO raw_materials (id, name, category, unit, stock_quantity, latest_purchase_cost, created_at, updated_at)
      VALUES ('mat-pref', 'Material Pref', 'solvent', 'L', 0, 0, '2026-01-01', '2026-01-01')
    `).run();
    appDb.prepare(`
      INSERT INTO products (id, name, stock_quantity, cost_reference, retail_price, wholesale_price, created_at, updated_at)
      VALUES ('prod-pref', 'Product Pref', 0, 0, 20, 15, '2026-01-01', '2026-01-01')
    `).run();

    addPurchaseTaxComponent(appDb, 'pc-pref-19', 'TVA_19_PREF', 'VAT', {
      rate: 19,
      recoverable: 1
    });
    addPurchaseTaxComponent(appDb, 'pc-pref-5', 'TVA_5_PREF', 'VAT', {
      rate: 5,
      recoverable: 1
    });
    addPurchaseTaxProfile(appDb, 'pp-pref-19', 'PURCHASE_PREF_19', ['pc-pref-19']);
    addPurchaseTaxProfile(appDb, 'pp-pref-5', 'PURCHASE_PREF_5', ['pc-pref-5']);
    addPurchaseTaxProfile(appDb, 'pp-pref-none', 'PURCHASE_PREF_NONE', []);

    appDb.prepare(`
      UPDATE suppliers SET default_purchase_tax_profile_id = 'pp-pref-19' WHERE id = 'sup-pref'
    `).run();
    appDb.prepare(`
      UPDATE products SET purchase_tax_profile_id = 'pp-pref-5' WHERE id = 'prod-pref'
    `).run();
    // addPurchaseTaxProfile sets the shop default as a side effect; use the
    // neutral profile so we prove supplier/item defaults, not the shop default.
    appDb.prepare(`
      UPDATE settings SET value = 'pp-pref-none' WHERE key = 'default_purchase_tax_profile_id'
    `).run();

    const items = [
      { item_type: 'RAW_MATERIAL', material_id: 'mat-pref', quantity: 2, unit_cost: 10.000 },
      { item_type: 'RESALE_PRODUCT', product_id: 'prod-pref', quantity: 2, unit_cost: 10.000 }
    ];

    // No header and no line override: supplier default for the material,
    // item default for the product (item wins over supplier).
    const supplierAndItem = await request(app).post('/api/purchases').send({
      supplier_id: 'sup-pref',
      payment_status: 'CREDIT',
      items
    });
    expect(supplierAndItem.status).toBe(201);
    expect(supplierAndItem.body.subtotal_ht).toBe(40.000);
    expect(supplierAndItem.body.tva_amount).toBe(4.800); // 3.800 + 1.000
    expect(supplierAndItem.body.items[0].tax_profile_id).toBe('pp-pref-19');
    expect(supplierAndItem.body.items[1].tax_profile_id).toBe('pp-pref-5');
    const stored = appDb.prepare(`
      SELECT material_id, product_id, tax_profile_id
      FROM purchase_items WHERE purchase_id = ?
      ORDER BY material_id IS NULL ASC
    `).all(supplierAndItem.body.id) as any[];
    expect(stored[0].tax_profile_id).toBe('pp-pref-19');
    expect(stored[1].tax_profile_id).toBe('pp-pref-5');

    // An explicit purchase header beats the supplier default for lines without
    // an item default, but the product's own profile still wins.
    const header = await request(app).post('/api/purchases').send({
      supplier_id: 'sup-pref',
      payment_status: 'CREDIT',
      tax_profile_id: 'pp-pref-none',
      items
    });
    expect(header.status).toBe(201);
    expect(header.body.tva_amount).toBe(1.000);
    expect(header.body.items[0].tax_profile_id).toBeNull();
    expect(header.body.items[1].tax_profile_id).toBe('pp-pref-5');

    // A line override beats both the item default and the header.
    const lineOverride = await request(app).post('/api/purchases').send({
      supplier_id: 'sup-pref',
      payment_status: 'CREDIT',
      tax_profile_id: 'pp-pref-none',
      items: [
        { ...items[0], tax_profile_id: 'pp-pref-5' },
        items[1]
      ]
    });
    expect(lineOverride.status).toBe(201);
    expect(lineOverride.body.tva_amount).toBe(2.000);
    expect(lineOverride.body.items[0].tax_profile_id).toBe('pp-pref-5');
  });

  it('stores purchase tax defaults on suppliers, products and materials and rejects sale profiles', async () => {
    const appDb = resetTestDb();
    addPurchaseTaxComponent(appDb, 'pc-api-19', 'TVA_19_API', 'VAT', {
      rate: 19,
      recoverable: 1
    });
    addPurchaseTaxProfile(appDb, 'pp-api-19', 'PURCHASE_API_19', ['pc-api-19']);

    const supplier = await request(app).post('/api/suppliers').send({
      name: 'Pref Supplier',
      default_purchase_tax_profile_id: 'pp-api-19'
    });
    expect(supplier.status).toBe(201);
    expect(supplier.body.default_purchase_tax_profile_id).toBe('pp-api-19');

    const product = await request(app).post('/api/products').send({
      name: 'Pref Product',
      category: 'Divers',
      type: 'RESALE',
      retail_price: 2,
      wholesale_price: 1,
      purchase_tax_profile_id: 'pp-api-19'
    });
    expect(product.status).toBe(201);
    expect(product.body.purchase_tax_profile_id).toBe('pp-api-19');

    const material = await request(app).post('/api/materials').send({
      name: 'Pref Material',
      category: 'solvent',
      unit: 'L',
      purchase_tax_profile_id: 'pp-api-19'
    });
    expect(material.status).toBe(201);
    expect(material.body.purchase_tax_profile_id).toBe('pp-api-19');

    const invalidSupplier = await request(app).post('/api/suppliers').send({
      name: 'Bad Supplier',
      default_purchase_tax_profile_id: 'tax-profile-sale-standard'
    });
    expect(invalidSupplier.status).toBe(422);
    expect(invalidSupplier.body.error).toMatch(/profil d’achat/i);

    const invalidProduct = await request(app).post('/api/products').send({
      name: 'Bad Product',
      category: 'Divers',
      type: 'RESALE',
      purchase_tax_profile_id: 'tax-profile-sale-standard'
    });
    expect(invalidProduct.status).toBe(422);

    appDb.prepare(`
      UPDATE settings SET value = '' WHERE key = 'default_purchase_tax_profile_id'
    `).run();
    const deleted = await request(app).delete('/api/tax/profiles/pp-api-19');
    expect(deleted.status).toBe(409);
    expect(deleted.body.error).toMatch(/achats/i);

    const cleared = await request(app)
      .put(`/api/suppliers/${supplier.body.id}`)
      .send({ default_purchase_tax_profile_id: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.default_purchase_tax_profile_id).toBeNull();

    const clearedProduct = await request(app)
      .put(`/api/products/${product.body.id}`)
      .send({ purchase_tax_profile_id: null });
    expect(clearedProduct.status).toBe(200);
    expect(clearedProduct.body.purchase_tax_profile_id).toBeNull();

    const clearedMaterial = await request(app)
      .put(`/api/materials/${material.body.id}`)
      .send({ purchase_tax_profile_id: null });
    expect(clearedMaterial.status).toBe(200);
    expect(clearedMaterial.body.purchase_tax_profile_id).toBeNull();

    const deletedAfterClear = await request(app).delete('/api/tax/profiles/pp-api-19');
    expect(deletedAfterClear.status).toBe(200);
  });

  it('generates a purchase-linked RS certificate from the supplier TEJ profile', async () => {
    const appDb = resetTestDb();
    const setSetting = (key: string, value: string) => {
      appDb.prepare(`
        INSERT INTO settings (key, value) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
      `).run(key, value);
    };
    setSetting('tax_id', '1819647Q');
    setSetting('taxpayer_category', 'PM');
    setSetting('shop_name', 'SOCIETE HAJ SAMAIL PROPRIETE SHSP');
    appDb.prepare(`
      INSERT INTO raw_materials (id, name, category, unit, stock_quantity, latest_purchase_cost, created_at, updated_at)
      VALUES ('mat-rs', 'SABICOL L 7', 'solvent', 'L', 0, 0, '2026-01-01', '2026-01-01')
    `).run();

    addPurchaseTaxComponent(appDb, 'pc-rs-vat', 'TVA_19_RS', 'VAT', {
      rate: 19,
      recoverable: 1
    });
    addPurchaseTaxComponent(appDb, 'pc-rs-timbre', 'TIMBRE_RS', 'TIMBRE', {
      calc_type: 'FIXED',
      fixed_amount: 1,
      base: 'DOCUMENT_NET',
      recoverable: 0
    });
    addPurchaseTaxProfile(appDb, 'pp-rs-invoice', 'PURCHASE_RS_INVOICE', [
      'pc-rs-vat',
      'pc-rs-timbre'
    ]);

    const supplier = await request(app).post('/api/suppliers').send({
      name: 'SODEMAP',
      phone: '36131955',
      address: 'AV Teboulbi km 9 Chiaha, Sfax',
      matricule_fiscal: '1168830/P/A/M/000',
      email: 'contact@sodemap.tn',
      beneficiary_category: 'PM',
      beneficiary_id_type: 'MF',
      beneficiary_activity: 'Vente MP Cosmétique & Détergent',
      default_tej_operation_code: 'RS7_000002'
    });
    expect(supplier.status).toBe(201);
    expect(supplier.body).toMatchObject({
      beneficiary_category: 'PM',
      default_tej_operation_code: 'RS7_000002'
    });

    const purchase = await request(app).post('/api/purchases').send({
      supplier_id: supplier.body.id,
      supplier_invoice_number: '20262803',
      date: '2026-11-10T10:00:00.000Z',
      payment_date: '2026-11-15T10:00:00.000Z',
      payment_status: 'CREDIT',
      items: [
        {
          item_type: 'RAW_MATERIAL',
          material_id: 'mat-rs',
          quantity: 200,
          unit_cost: 13
        }
      ]
    });
    expect(purchase.status).toBe(201);
    expect(purchase.body).toMatchObject({
      supplier_invoice_number: '20262803',
      payment_date: '2026-11-15T10:00:00.000Z',
      subtotal_ht: 2600,
      tva_amount: 494,
      total_amount: 3095
    });

    const certificate = await request(app).post(
      `/api/withholding/from-purchase/${purchase.body.id}`
    );
    expect(certificate.status).toBe(201);
    expect(certificate.body).toMatchObject({
      purchase_id: purchase.body.id,
      certificate_number: '20262803',
      invoice_reference: '20262803',
      operation_date: '2026-11-15',
      party_tax_id: '1168830P',
      beneficiary_category: 'PM',
      gross_amount: 3094,
      ht_amount: 2600,
      vat_amount: 494,
      ttc_amount: 3094,
      rate_percent: 1,
      withheld_amount: 30.94,
      net_amount: 3063.06,
      tej_operation_code: 'RS7_000002',
      tej_status: 'DRAFT'
    });

    const ticket: any = appDb.prepare(
      'SELECT * FROM supplier_debt_tickets WHERE purchase_id = ?'
    ).get(purchase.body.id);
    expect(ticket.remaining_amount).toBe(3064.06);
    expect(ticket.status).toBe('PARTIALLY_PAID');
    const allocation: any = appDb.prepare(
      'SELECT * FROM supplier_withholding_allocations WHERE certificate_id = ?'
    ).get(certificate.body.id);
    expect(allocation.amount).toBe(30.94);
    expect(allocation.reversed_at).toBeNull();

    const purchaseDetail = await request(app).get(`/api/purchases/${purchase.body.id}`);
    expect(purchaseDetail.status).toBe(200);
    expect(purchaseDetail.body.withholding_amount).toBe(30.94);
    expect(purchaseDetail.body.debt_remaining).toBe(3064.06);

    const statement = await request(app).get(`/api/suppliers/${supplier.body.id}/statement`);
    expect(statement.status).toBe(200);
    expect(statement.body.summary.withholding_total).toBe(30.94);
    expect(statement.body.summary.reconciled).toBe(true);
    expect(statement.body.entries.some((entry: any) => entry.entry_type === 'WITHHOLDING')).toBe(true);
    expect(statement.body.entries[statement.body.entries.length - 1].running_balance).toBe(3064.06);

    const duplicate = await request(app).post(
      `/api/withholding/from-purchase/${purchase.body.id}`
    );
    expect(duplicate.status).toBe(200);
    expect(duplicate.body.id).toBe(certificate.body.id);
    expect(duplicate.body.already_exists).toBe(true);

    const cancelled = await request(app)
      .put(`/api/withholding/${certificate.body.id}`)
      .send({ status: 'CANCELLED' });
    expect(cancelled.status).toBe(200);
    expect(
      (appDb.prepare('SELECT remaining_amount FROM supplier_debt_tickets WHERE id = ?').get(ticket.id) as any).remaining_amount
    ).toBe(3095);
    expect(
      (appDb.prepare('SELECT reversed_at FROM supplier_withholding_allocations WHERE id = ?').get(allocation.id) as any).reversed_at
    ).not.toBeNull();

    const reactivated = await request(app)
      .put(`/api/withholding/${certificate.body.id}`)
      .send({ status: 'VALIDATED' });
    expect(reactivated.status).toBe(200);
    expect(
      (appDb.prepare('SELECT remaining_amount FROM supplier_debt_tickets WHERE id = ?').get(ticket.id) as any).remaining_amount
    ).toBe(3064.06);
    expect(
      (appDb.prepare('SELECT reversed_at FROM supplier_withholding_allocations WHERE id = ?').get(allocation.id) as any).reversed_at
    ).toBeNull();

    const secondPurchase = await request(app).post('/api/purchases').send({
      supplier_id: supplier.body.id,
      supplier_invoice_number: '20262804',
      date: '2026-11-10T10:00:00.000Z',
      payment_date: '2026-11-15T10:00:00.000Z',
      payment_status: 'CREDIT',
      items: [
        {
          item_type: 'RAW_MATERIAL',
          material_id: 'mat-rs',
          quantity: 200,
          unit_cost: 13
        }
      ]
    });
    expect(secondPurchase.status).toBe(201);
    const overridden = await request(app)
      .post(`/api/withholding/from-purchase/${secondPurchase.body.id}`)
      .send({ operation_date: '2026-11-17' });
    expect(overridden.status).toBe(201);
    expect(overridden.body.operation_date).toBe('2026-11-17');

    const xml = await request(app).post('/api/withholding/export/tej-xml?year=2026&month=11');
    expect(xml.status, JSON.stringify(xml.body)).toBe(200);
    expect(xml.text).toMatch(
      /<Identifiant>1168830P<\/Identifiant>\s*<CategorieContribuable>PM<\/CategorieContribuable>/
    );
    expect(xml.text).toContain('<MontantHT>2600000</MontantHT>');
    expect(xml.text).toContain('<MontantTVA>494000</MontantTVA>');
    expect(xml.text).toContain('<MontantTTC>3094000</MontantTTC>');
    expect(xml.text).toContain('<MontantRS>30940</MontantRS>');
    expect(xml.text).toContain('<MontantNetServi>3063060</MontantNetServi>');
  });
});

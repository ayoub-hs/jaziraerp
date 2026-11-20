import { beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  app,
  getDb,
  request,
  resetTestDb,
  unauthenticatedRequest
} from '../../tests/testApp.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function fixtureJson(name: string): any {
  return JSON.parse(fs.readFileSync(path.join(__dirname, '__fixtures__', name), 'utf8'));
}

function seedAging(): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO customers (id, name, phone, type, wallet_balance, active, created_at, updated_at)
    VALUES ('cust-age-1', 'Client Âgé 1', '111', 'RETAIL', 0, 1, ?, ?)`).run(now, now);
  db.prepare(`INSERT INTO customers (id, name, phone, type, wallet_balance, active, created_at, updated_at)
    VALUES ('cust-age-2', 'Client Âgé 2', '222', 'RETAIL', 0, 1, ?, ?)`).run(now, now);
  db.prepare(`INSERT INTO suppliers (id, name, phone, active, created_at, updated_at)
    VALUES ('sup-age-1', 'Fournisseur Âgé 1', '333', 1, ?, ?)`).run(now, now);
  db.prepare(`INSERT INTO suppliers (id, name, phone, active, created_at, updated_at)
    VALUES ('sup-age-2', 'Fournisseur Âgé 2', '444', 1, ?, ?)`).run(now, now);

  const insertCustomerTicket = db.prepare(`
    INSERT INTO customer_debt_tickets (id, ticket_number, customer_id, date, total_amount, remaining_amount, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'UNPAID', ?, ?)
  `);
  insertCustomerTicket.run('t-c1-current', 'T-C1-CUR', 'cust-age-1', '2026-06-30', 100, 100, now, now);
  insertCustomerTicket.run('t-c1-61', 'T-C1-61', 'cust-age-1', '2026-04-10', 50, 50, now, now);
  insertCustomerTicket.run('t-c2-31', 'T-C2-31', 'cust-age-2', '2026-05-15', 25, 25, now, now);
  insertCustomerTicket.run('t-c2-90', 'T-C2-90', 'cust-age-2', '2026-02-01', 75, 75, now, now);

  const insertSupplierTicket = db.prepare(`
    INSERT INTO supplier_debt_tickets (id, ticket_number, supplier_id, date, total_amount, remaining_amount, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'UNPAID', ?, ?)
  `);
  insertSupplierTicket.run('st-31', 'ST-31', 'sup-age-1', '2026-05-15', 200, 200, now, now);
  insertSupplierTicket.run('st-90', 'ST-90', 'sup-age-1', '2026-01-01', 100, 100, now, now);
}

function seedPurchaseReturns(): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO suppliers (id, name, active, created_at, updated_at)
    VALUES ('sup-ret-1', 'Fournisseur Retour 1', 1, ?, ?)`).run(now, now);
  db.prepare(`INSERT INTO suppliers (id, name, active, created_at, updated_at)
    VALUES ('sup-ret-2', 'Fournisseur Retour 2', 1, ?, ?)`).run(now, now);
  const insertPurchase = db.prepare(`
    INSERT INTO purchases (id, purchase_number, supplier_id, date, total_amount, payment_status, created_at)
    VALUES (?, ?, ?, ?, ?, 'CREDIT', ?)
  `);
  insertPurchase.run('pur-r1', 'PO-R1', 'sup-ret-1', '2026-03-01', 500, now);
  insertPurchase.run('pur-r2', 'PO-R2', 'sup-ret-2', '2026-03-02', 100, now);

  db.prepare(`
    INSERT INTO purchase_returns (
      id, return_number, purchase_id, supplier_id, date, reason,
      supplier_name, shop_name, purchase_number, purchase_date,
      subtotal_ht, tva_amount, tax_amount, total_ttc,
      debt_reduced, credit_added, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run('ret-1', 'AVF-20260310-0001', 'pur-r1', 'sup-ret-1', '2026-03-10', 'Retour 1',
    'Fournisseur Retour 1', 'Shop', 'PO-R1', '2026-03-01',
    100, 19, 19, 119, 100, 19, now);
  db.prepare(`
    INSERT INTO purchase_returns (
      id, return_number, purchase_id, supplier_id, date, reason,
      supplier_name, shop_name, purchase_number, purchase_date,
      subtotal_ht, tva_amount, tax_amount, total_ttc,
      debt_reduced, credit_added, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run('ret-2', 'AVF-20260312-0001', 'pur-r1', 'sup-ret-1', '2026-03-12', 'Retour 2',
    'Fournisseur Retour 1', 'Shop', 'PO-R1', '2026-03-01',
    50, 9.5, 9.5, 59.5, 59.5, 0, now);
  db.prepare(`
    INSERT INTO purchase_returns (
      id, return_number, purchase_id, supplier_id, date, reason,
      supplier_name, shop_name, purchase_number, purchase_date,
      subtotal_ht, tva_amount, tax_amount, total_ttc,
      debt_reduced, credit_added, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run('ret-3', 'AVF-20260315-0001', 'pur-r2', 'sup-ret-2', '2026-03-15', 'Retour 3',
    'Fournisseur Retour 2', 'Shop', 'PO-R2', '2026-03-02',
    30, 5.7, 5.7, 35.7, 0, 35.7, now);
}

describe('Aging and purchase-return reports', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('groups customer debt into 0-30, 31-60, 61-90 and 90+ buckets', async () => {
    seedAging();
    const res = await request(app).get('/api/reports/customer-aging?as_of=2026-06-30');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      kind: 'CUSTOMER_AGING',
      as_of: '2026-06-30',
      buckets: {
        current: 100,
        days_31_60: 25,
        days_61_90: 50,
        days_over_90: 75
      },
      total: 250
    });
    const [first, second] = res.body.customers;
    expect(first).toMatchObject({
      customer_id: 'cust-age-1',
      total: 150,
      current: 100,
      days_61_90: 50,
      ticket_count: 2
    });
    expect(second).toMatchObject({
      customer_id: 'cust-age-2',
      total: 100,
      days_31_60: 25,
      days_over_90: 75,
      ticket_count: 2
    });
    expect(res.body).toEqual(fixtureJson('customer-aging-golden.json'));
  });

  it('groups supplier debt into the same buckets', async () => {
    seedAging();
    const res = await request(app).get('/api/reports/supplier-aging?as_of=2026-06-30');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      kind: 'SUPPLIER_AGING',
      as_of: '2026-06-30',
      buckets: {
        current: 0,
        days_31_60: 200,
        days_61_90: 0,
        days_over_90: 100
      },
      total: 300
    });
    expect(res.body.suppliers[0]).toMatchObject({
      supplier_id: 'sup-age-1',
      total: 300,
      days_31_60: 200,
      days_over_90: 100
    });
    expect(res.body).toEqual(fixtureJson('supplier-aging-golden.json'));
  });

  it('summarises purchase returns by supplier for a period', async () => {
    seedPurchaseReturns();
    const res = await request(app).get('/api/reports/purchase-returns?from=2026-03-01&to=2026-03-31');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      kind: 'PURCHASE_RETURNS',
      period: { from: '2026-03-01', to: '2026-03-31' },
      totals: {
        count: 3,
        ht: 180,
        tax: 34.2,
        ttc: 214.2,
        debt_reduced: 159.5,
        credit_added: 54.7
      }
    });
    expect(res.body.by_supplier).toHaveLength(2);
    expect(res.body.by_supplier[0]).toMatchObject({
      supplier_id: 'sup-ret-1',
      count: 2,
      ttc: 178.5,
      debt_reduced: 159.5,
      credit_added: 19
    });
    expect(res.body.by_supplier[1]).toMatchObject({
      supplier_id: 'sup-ret-2',
      count: 1,
      ttc: 35.7,
      debt_reduced: 0,
      credit_added: 35.7
    });
    expect(res.body.returns[0].return_number).toBe('AVF-20260310-0001');
  });

  it('keeps all three reports admin-only and validates dates', async () => {
    seedAging();
    seedPurchaseReturns();

    for (const path of [
      '/api/reports/customer-aging?as_of=2026-06-30',
      '/api/reports/supplier-aging?as_of=2026-06-30',
      '/api/reports/purchase-returns?from=2026-03-01&to=2026-03-31'
    ]) {
      const anonymous = await unauthenticatedRequest(app).get(path);
      expect(anonymous.status, path).toBe(401);
    }

    const badDate = await request(app).get('/api/reports/customer-aging?as_of=not-a-date');
    expect(badDate.status).toBe(400);
    const badRange = await request(app).get('/api/reports/purchase-returns?from=2026-04-01&to=2026-03-01');
    expect(badRange.status).toBe(400);
  });
});

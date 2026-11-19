import crypto from 'crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  app,
  getDb,
  request,
  resetTestDb,
  unauthenticatedRequest
} from '../../tests/testApp.js';
import { businessDateISO } from '../utils/businessDate.js';

const CASHIER_TOKEN = 'test-cashier-session-token';

function seedCashierSession(): void {
  const db = getDb();
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const hash = crypto.createHash('sha256').update(CASHIER_TOKEN).digest('hex');
  db.prepare(`
    INSERT INTO auth_sessions (
      id, token_hash, cashier_id, cashier_name, role,
      created_at, last_seen_at, expires_at, revoked_at, user_agent, ip
    ) VALUES ('test-cashier-session', ?, 'cashier-lock', 'Caissier Test', 'CASHIER', ?, ?, ?, NULL, NULL, NULL)
  `).run(hash, now, now, expiresAt);
}

function seedLockFixtures(today: string): string {
  const db = getDb();
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO products (id, name, stock_quantity, low_stock_threshold, cost_reference, retail_price, wholesale_price, active, created_at, updated_at)
    VALUES ('prod-lock', 'Produit Verrou', 10, 1, 5, 10, 8, 1, ?, ?)
  `).run(now, now);

  db.prepare(`
    INSERT INTO customers (id, name, type, wallet_balance, active, created_at, updated_at)
    VALUES ('cust-lock', 'Client Verrou', 'RETAIL', 0, 1, ?, ?)
  `).run(now, now);

  db.prepare(`
    INSERT INTO customer_debt_tickets (id, ticket_number, customer_id, date, total_amount, remaining_amount, status, created_at, updated_at)
    VALUES ('ticket-cust-lock', 'TCK-LOCK-1', 'cust-lock', ?, 100, 100, 'UNPAID', ?, ?)
  `).run(today, now, now);

  db.prepare(`
    INSERT INTO suppliers (id, name, active, created_at, updated_at)
    VALUES ('sup-lock', 'Fournisseur Verrou', 1, ?, ?)
  `).run(now, now);

  db.prepare(`
    INSERT INTO supplier_debt_tickets (id, ticket_number, supplier_id, date, total_amount, remaining_amount, status, created_at, updated_at)
    VALUES ('ticket-sup-lock', 'TSK-LOCK-1', 'sup-lock', ?, 100, 100, 'UNPAID', ?, ?)
  `).run(today, now, now);

  db.prepare(`
    INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
    VALUES ('ses-lock', 'SES-LOCK', 'Countertop', ?, 0, 0, 'OPEN')
  `).run(now);

  db.prepare(`
    INSERT INTO general_expenses (id, date, category, amount, payment_source, description, created_at)
    VALUES ('exp-lock', ?, 'Test', 10, 'BANK_OTHER', 'Depense verrou', ?)
  `).run(now, now);

  db.prepare(`
    INSERT INTO commercial_paper (
      id, paper_number, type, direction, bank_name, amount, amount_words,
      drawer_name, payee_name, issue_date, status, created_at, updated_at
    ) VALUES ('paper-lock', 'CHQ-LOCK-1', 'CHEQUE', 'RECEIVED', 'BIAT', 100, 'cent dinars',
      'Tireur', 'Beneficiaire', ?, 'EN_PORTEFEUILLE', ?, ?)
  `).run(today, now, now);

  return now;
}

describe('Fiscal lock matrix', () => {
  let today: string;
  let periodKey: string;

  beforeEach(async () => {
    resetTestDb();
    today = businessDateISO();
    periodKey = today.slice(0, 7);
    seedCashierSession();
    seedLockFixtures(today);

    const lock = await request(app)
      .post(`/api/fiscal/periods/${periodKey}/lock`)
      .send({ notes: 'Test matrice' });
    expect(lock.status).toBe(200);
  });

  it('rejects customer and supplier money movements in a locked month', async () => {
    const customerPayment = await request(app)
      .post('/api/customers/cust-lock/payments')
      .send({ amount: 10, date: today });
    expect(customerPayment.status).toBe(409);
    expect(customerPayment.body.code).toBe('PERIOD_LOCKED');

    const walletTopUp = await request(app)
      .post('/api/customers/cust-lock/wallet/top-up')
      .send({ amount: 10, date: today });
    expect(walletTopUp.status).toBe(409);
    expect(walletTopUp.body.code).toBe('PERIOD_LOCKED');

    const supplierPayment = await request(app)
      .post('/api/suppliers/sup-lock/payments')
      .send({ amount: 10, date: today });
    expect(supplierPayment.status).toBe(409);
    expect(supplierPayment.body.code).toBe('PERIOD_LOCKED');

    const db = getDb();
    expect((db.prepare('SELECT COUNT(*) as c FROM customer_payments').get() as any).c).toBe(0);
    expect((db.prepare('SELECT COUNT(*) as c FROM customer_wallet_transactions').get() as any).c).toBe(0);
    expect((db.prepare('SELECT COUNT(*) as c FROM supplier_payments').get() as any).c).toBe(0);
  });

  it('rejects stock adjustments, commercial paper and register events in a locked month', async () => {
    const adjust = await request(app)
      .post('/api/inventory/adjust')
      .send({
        item_type: 'PRODUCT',
        item_id: 'prod-lock',
        quantity_delta: -1,
        reason: 'Test verrou',
        date: today
      });
    expect(adjust.status).toBe(409);
    expect(adjust.body.code).toBe('PERIOD_LOCKED');

    const paperCreate = await request(app)
      .post('/api/commercial-paper')
      .send({
        paper_number: 'CHQ-LOCK-2',
        type: 'CHEQUE',
        bank_name: 'BIAT',
        amount: 100,
        drawer_name: 'Tireur',
        payee_name: 'Beneficiaire',
        issue_date: today
      });
    expect(paperCreate.status).toBe(409);
    expect(paperCreate.body.code).toBe('PERIOD_LOCKED');

    const paperStatus = await request(app)
      .put('/api/commercial-paper/paper-lock/status')
      .send({ status: 'DEPOSE', deposit_date: today });
    expect(paperStatus.status).toBe(409);
    expect(paperStatus.body.code).toBe('PERIOD_LOCKED');

    const movement = await request(app)
      .post('/api/register/movement')
      .send({
        session_id: 'ses-lock',
        type: 'CASH_IN',
        amount: 5,
        reason: 'Test verrou',
        date: today
      });
    expect(movement.status).toBe(409);
    expect(movement.body.code).toBe('PERIOD_LOCKED');

    const close = await request(app)
      .post('/api/register/close')
      .send({ session_id: 'ses-lock', counted_cash: 0 });
    expect(close.status).toBe(409);
    expect(close.body.code).toBe('PERIOD_LOCKED');

    const deleteExpense = await request(app).delete('/api/accounting/expenses/exp-lock');
    expect(deleteExpense.status).toBe(409);
    expect(deleteExpense.body.code).toBe('PERIOD_LOCKED');

    const db = getDb();
    expect((db.prepare('SELECT stock_quantity FROM products WHERE id = ?').get('prod-lock') as any).stock_quantity).toBe(10);
    expect((db.prepare('SELECT COUNT(*) as c FROM inventory_adjustments').get() as any).c).toBe(0);
    expect((db.prepare('SELECT status FROM commercial_paper WHERE id = ?').get('paper-lock') as any).status).toBe('EN_PORTEFEUILLE');
    expect((db.prepare('SELECT COUNT(*) as c FROM register_cash_movements').get() as any).c).toBe(0);
    expect((db.prepare('SELECT COUNT(*) as c FROM general_expenses').get() as any).c).toBe(1);
  });

  it('rejects an adjustment rollback dated in a locked month', async () => {
    const db = getDb();
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO inventory_adjustments (id, date, item_type, product_id, quantity_delta, reason, created_at)
      VALUES ('adj-lock', ?, 'PRODUCT', 'prod-lock', 1, 'Ancien ajustement', ?)
    `).run(today, now);

    const res = await request(app).delete('/api/inventory/adjustments/adj-lock');
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('PERIOD_LOCKED');
    expect((db.prepare('SELECT COUNT(*) as c FROM inventory_adjustments').get() as any).c).toBe(1);
  });
});

describe('Sensitive API authentication', () => {
  beforeEach(() => {
    resetTestDb();
    seedCashierSession();
  });

  it('requires an admin session for withholding, credit notes and reports', async () => {
    const paths = [
      '/api/withholding',
      '/api/credit-notes',
      '/api/reports/sales-by-customer',
      '/api/reports/sales-by-register',
      '/api/reports/customer-debt-payments',
      '/api/reports/inventory-valuation',
      '/api/reports/vat-return?from=2026-01-01&to=2026-01-31',
      '/api/reports/withholding-return?year=2026&month=1'
    ];

    for (const path of paths) {
      const anonymous = await unauthenticatedRequest(app).get(path);
      expect(anonymous.status, `${path} anonymous`).toBe(401);

      const cashier = await unauthenticatedRequest(app)
        .get(path)
        .set('Authorization', `Bearer ${CASHIER_TOKEN}`);
      expect(cashier.status, `${path} cashier`).toBe(403);

      const admin = await request(app).get(path);
      expect(admin.status, `${path} admin`).toBe(200);
    }
  });

  it('keeps reporting and withholding reads available to admins with data', async () => {
    const created = await request(app).post('/api/withholding').send({
      direction: 'ISSUED',
      party_type: 'SUPPLIER',
      party_name: 'Fournisseur Auth',
      operation_date: businessDateISO(),
      gross_amount: 1000,
      rate_percent: 1.5
    });
    expect(created.status).toBe(201);

    const list = await request(app).get('/api/withholding');
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
  });
});

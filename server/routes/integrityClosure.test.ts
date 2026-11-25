import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { businessDateISO } from '../utils/businessDate.js';
import { seedSku, skuStock } from '../../tests/fixtures/catalogV2.js';

function seedCoreFixtures(): void {
  const db = getDb();
  const now = new Date().toISOString();
  const today = businessDateISO();

  db.prepare(`
    INSERT INTO customers (id, name, type, wallet_balance, active, created_at, updated_at)
    VALUES ('cust-integrity', 'Client Intégrité', 'RETAIL', 0, 1, ?, ?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO customer_debt_tickets (id, ticket_number, customer_id, date, total_amount, remaining_amount, status, created_at, updated_at)
    VALUES ('ticket-cust-integrity', 'TKT-INT-1', 'cust-integrity', ?, 100, 100, 'UNPAID', ?, ?)
  `).run(today, now, now);

  db.prepare(`
    INSERT INTO suppliers (id, name, active, created_at, updated_at)
    VALUES ('sup-integrity', 'Fournisseur Intégrité', 1, ?, ?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO supplier_debt_tickets (id, ticket_number, supplier_id, date, total_amount, remaining_amount, status, created_at, updated_at)
    VALUES ('ticket-sup-integrity', 'STKT-INT-1', 'sup-integrity', ?, 100, 100, 'UNPAID', ?, ?)
  `).run(today, now, now);

  seedSku(db, {
    skuId: 'prod-integrity',
    productName: 'Produit Intégrité',
    retailPrice: 10,
    wholesalePrice: 8,
    costReference: 5,
    stockQty: 50,
    stockCost: 5
  });

  db.prepare(`
    INSERT INTO container_types (id, name, capacity_liters, stock_quantity, created_at)
    VALUES ('ctype-integrity', 'Bidon Intégrité', 5, 20, ?)
  `).run(now);

  db.prepare(`
    INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
    VALUES ('ses-integrity', 'SES-INT-1', 'Countertop', ?, 0, 0, 'OPEN')
  `).run(now);
}

function auditCount(action: string): number {
  return Number((getDb().prepare('SELECT COUNT(*) as c FROM audit_log WHERE action = ?').get(action) as any).c);
}

describe('Integrity closure: dated writes and audit coverage', () => {
  beforeEach(() => {
    resetTestDb();
    seedCoreFixtures();
  });

  it('requires an open period for production, container and register-open writes', async () => {
    const today = businessDateISO();
    const lock = await request(app)
      .post(`/api/fiscal/periods/${today.slice(0, 7)}/lock`)
      .send({ notes: 'Intégrité' });
    expect(lock.status).toBe(200);

    const production = await request(app).post('/api/production/batches').send({
      formulation_id: 'missing',
      target_product_id: 'missing',
      units_produced: 1,
      date: today
    });
    expect(production.status).toBe(409);
    expect(production.body.code).toBe('PERIOD_LOCKED');

    const container = await request(app).post('/api/containers/transactions').send({
      customer_id: 'cust-integrity',
      container_type_id: 'ctype-integrity',
      action: 'GIVE',
      quantity: 1,
      date: today
    });
    expect(container.status).toBe(409);
    expect(container.body.code).toBe('PERIOD_LOCKED');

    const open = await request(app).post('/api/register/open').send({ counter_name: 'Locked Counter' });
    expect(open.status).toBe(409);
    expect(open.body.code).toBe('PERIOD_LOCKED');
  });

  it('rejects locked offline cash, container and stock edits with clear reasons', async () => {
    const today = businessDateISO();
    const lock = await request(app)
      .post(`/api/fiscal/periods/${today.slice(0, 7)}/lock`)
      .send({ notes: 'Intégrité sync' });
    expect(lock.status).toBe(200);

    const flush = await request(app).post('/api/sync/flush').send({
      operations: [
        {
          temp_client_id: 'sync-cash-lock',
          action_type: 'CASH_MOVEMENT',
          payload: {
            session_id: 'ses-integrity',
            type: 'CASH_IN',
            amount: 5,
            reason: 'Test verrou',
            date: today
          }
        },
        {
          temp_client_id: 'sync-container-lock',
          action_type: 'CONTAINER_TRANSACTION',
          payload: {
            customer_id: 'cust-integrity',
            container_type_id: 'ctype-integrity',
            action: 'GIVE',
            quantity: 1,
            date: today
          }
        },
        {
          temp_client_id: 'sync-stock-lock',
          action_type: 'PRICE_STOCK_EDIT',
          payload: {
            sku_id: 'prod-integrity',
            stock_delta: 1,
            date: today
          }
        }
      ]
    });

    expect(flush.status).toBe(200);
    expect(flush.body.failed).toHaveLength(3);
    for (const failure of flush.body.failed) {
      expect(String(failure.reason)).toMatch(/clôturée|locked/i);
    }
    expect((getDb().prepare('SELECT COUNT(*) as c FROM register_cash_movements').get() as any).c).toBe(0);
    expect((getDb().prepare('SELECT COUNT(*) as c FROM container_transactions').get() as any).c).toBe(0);
    expect((getDb().prepare('SELECT COUNT(*) as c FROM inventory_adjustments').get() as any).c).toBe(0);
  });

  it('writes audit entries for customer/supplier money movements and stock/expense actions', async () => {
    const today = businessDateISO();

    const customerPayment = await request(app)
      .post('/api/customers/cust-integrity/payments')
      .send({ amount: 10, date: today });
    expect(customerPayment.status).toBe(200);

    const supplierPayment = await request(app)
      .post('/api/suppliers/sup-integrity/payments')
      .send({ amount: 10, date: today });
    expect(supplierPayment.status).toBe(200);

    const adjustment = await request(app).post('/api/inventory/adjust').send({
      item_type: 'PRODUCT',
      item_id: 'prod-integrity',
      quantity_delta: -2,
      reason: 'Audit test',
      date: today
    });
    expect(adjustment.status).toBe(201);

    const expense = await request(app).post('/api/accounting/expenses').send({
      category: 'Audit',
      amount: 5,
      payment_source: 'BANK_OTHER',
      date: today
    });
    expect(expense.status).toBe(201);
    const deleted = await request(app).delete(`/api/accounting/expenses/${expense.body.id}`);
    expect(deleted.status).toBe(200);

    const productUpdate = await request(app)
      .put('/api/catalog-v2/skus/prod-integrity')
      .send({ retail_price: 11 });
    expect(productUpdate.status).toBe(200);

    expect(auditCount('CUSTOMER_PAYMENT_RECORDED')).toBe(1);
    expect(auditCount('SUPPLIER_PAYMENT_RECORDED')).toBe(1);
    expect(auditCount('INVENTORY_ADJUSTMENT_CREATED')).toBe(1);
    expect(auditCount('EXPENSE_CREATED')).toBe(1);
    expect(auditCount('EXPENSE_DELETED')).toBe(1);
    expect(auditCount('CATALOG_V2_SKU_UPDATED')).toBe(1);
  });

  it('writes audit entries for register and commercial-paper lifecycle actions', async () => {
    const today = businessDateISO();

    const open = await request(app).post('/api/register/open').send({ counter_name: 'Audit Counter' });
    expect(open.status).toBe(201);

    const movement = await request(app).post('/api/register/movement').send({
      session_id: open.body.id,
      type: 'CASH_IN',
      amount: 5,
      reason: 'Audit movement',
      date: today
    });
    expect(movement.status).toBe(201);

    const close = await request(app).post('/api/register/close').send({
      session_id: open.body.id,
      counted_cash: 5
    });
    expect(close.status).toBe(200);

    const paper = await request(app).post('/api/commercial-paper').send({
      paper_number: 'CHQ-AUDIT-1',
      type: 'CHEQUE',
      direction: 'RECEIVED',
      bank_name: 'BIAT',
      amount: 100,
      drawer_name: 'Client Audit',
      payee_name: 'Al Jazira',
      issue_date: today
    });
    expect(paper.status).toBe(201);

    const status = await request(app)
      .put(`/api/commercial-paper/${paper.body.id}/status`)
      .send({ status: 'DEPOSE', deposit_date: today });
    expect(status.status).toBe(200);

    expect(auditCount('REGISTER_SESSION_OPENED')).toBe(1);
    expect(auditCount('REGISTER_CASH_MOVEMENT_CREATED')).toBe(1);
    expect(auditCount('REGISTER_SESSION_CLOSED')).toBe(1);
    expect(auditCount('COMMERCIAL_PAPER_CREATED')).toBe(1);
    expect(auditCount('COMMERCIAL_PAPER_STATUS_CHANGED')).toBe(1);
  });

  it('writes an audit entry for a container transaction', async () => {
    const today = businessDateISO();
    const res = await request(app).post('/api/containers/transactions').send({
      customer_id: 'cust-integrity',
      container_type_id: 'ctype-integrity',
      action: 'GIVE',
      quantity: 2,
      notes: 'Audit container',
      date: today
    });
    expect(res.status).toBe(201);
    expect(auditCount('CONTAINER_TRANSACTION_CREATED')).toBe(1);
  });
});

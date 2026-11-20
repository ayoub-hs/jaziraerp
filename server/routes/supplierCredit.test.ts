import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { businessDateISO } from '../utils/businessDate.js';

function seedSupplierCreditFixture(): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO suppliers (id, name, phone, address, matricule_fiscal, active, created_at, updated_at)
    VALUES ('sup-credit', 'Fournisseur Crédit', '+216 71 000 222', 'Tunis', '1234567A', 1, ?, ?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO raw_materials (id, name, category, unit, stock_quantity, low_stock_threshold, latest_purchase_cost, active, created_at, updated_at)
    VALUES ('mat-credit', 'Matiere Crédit', 'Test', 'kg', 500, 0, 5, 1, ?, ?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO tax_components (
      id, code, label, kind, calc_type, rate, fixed_amount, base,
      price_includes, in_vat_base, recoverable, applies_to,
      legal_reference, verification_status, effective_from, effective_to,
      active, notes, created_at, updated_at
    ) VALUES ('pc-credit-vat', 'PUR_CREDIT_VAT', 'TVA achat crédit', 'VAT', 'PERCENT', 19, NULL, 'LINE_NET',
      0, 0, 1, 'PURCHASE', 'Test', 'DRAFT', NULL, NULL, 1, NULL, ?, ?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO tax_profiles (id, code, label, applies_to, active, created_at, updated_at)
    VALUES ('pp-credit-vat', 'PURCHASE_CREDIT', 'Achats crédit', 'PURCHASE', 1, ?, ?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO tax_profile_components (profile_id, component_id, sort_order)
    VALUES ('pp-credit-vat', 'pc-credit-vat', 10)
  `).run();
  db.prepare(`
    INSERT INTO settings (key, value) VALUES ('default_purchase_tax_profile_id', 'pp-credit-vat')
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run();
}

async function createPurchase(options: {
  quantity: number;
  unitCost: number;
  paid: boolean;
}): Promise<any> {
  const total = Math.round(options.quantity * options.unitCost * 1.19 * 1000) / 1000;
  const res = await request(app).post('/api/purchases').send({
    supplier_id: 'sup-credit',
    date: businessDateISO(),
    payment_status: options.paid ? 'PAID' : 'CREDIT',
    payment_method: 'CASH',
    cash_paid: options.paid ? total : 0,
    items: [{
      item_type: 'RAW_MATERIAL',
      material_id: 'mat-credit',
      quantity: options.quantity,
      unit_cost: options.unitCost
    }]
  });
  expect(res.status).toBe(201);
  return res.body;
}

async function purchaseItemId(purchaseId: string): Promise<string> {
  const detail = await request(app).get(`/api/purchases/${purchaseId}`);
  expect(detail.status).toBe(200);
  return detail.body.items[0].id;
}

async function returnQuantity(purchaseId: string, itemId: string, quantity: number): Promise<any> {
  const res = await request(app)
    .post(`/api/purchases/${purchaseId}/returns`)
    .send({
      date: businessDateISO(),
      reason: 'Retour crédit fournisseur',
      items: [{ purchase_item_id: itemId, quantity }]
    });
  expect(res.status).toBe(201);
  return res.body;
}

describe('Supplier credit settlement and statement', () => {
  beforeEach(() => {
    resetTestDb();
    seedSupplierCreditFixture();
  });

  it('applies supplier credit to the oldest open debt and reconciles the statement', async () => {
    const paidPurchase = await createPurchase({ quantity: 100, unitCost: 5, paid: true });
    const paidItem = await purchaseItemId(paidPurchase.id);
    const returned = await returnQuantity(paidPurchase.id, paidItem, 10);
    expect(returned.return.credit_added).toBe(59.5);

    const creditPurchase = await createPurchase({ quantity: 1, unitCost: 100, paid: false });
    const db = getDb();
    expect((db.prepare('SELECT remaining_amount FROM supplier_debt_tickets WHERE purchase_id = ?')
      .get(creditPurchase.id) as any).remaining_amount).toBe(119);

    const applied = await request(app)
      .post('/api/suppliers/sup-credit/credit/apply')
      .send({ amount: 59.5, date: businessDateISO(), notes: 'Compensation avoir' });
    expect(applied.status).toBe(200);
    expect(applied.body.application.amount).toBe(59.5);
    expect(applied.body.allocations).toHaveLength(1);
    expect(applied.body.allocations[0].amount_allocated).toBe(59.5);
    expect(applied.body.supplier_credit_balance).toBe(0);

    expect((db.prepare('SELECT remaining_amount, status FROM supplier_debt_tickets WHERE purchase_id = ?')
      .get(creditPurchase.id) as any)).toMatchObject({ remaining_amount: 59.5, status: 'PARTIALLY_PAID' });

    const supplier = await request(app).get('/api/suppliers/sup-credit');
    expect(supplier.body.credit_balance).toBe(0);
    expect(supplier.body.total_debt).toBe(59.5);

    const statement = await request(app).get('/api/suppliers/sup-credit/statement');
    expect(statement.status).toBe(200);
    expect(statement.body.entries).toHaveLength(4);
    expect(statement.body.summary).toMatchObject({
      purchase_total: 714,
      payment_total: 595,
      return_total: 59.5,
      total_debit: 714,
      total_credit: 654.5,
      document_net: 59.5,
      open_debt: 59.5,
      credit_balance: 0,
      net_position: 59.5,
      reconciled: true
    });
    expect(statement.body.entries[statement.body.entries.length - 1].running_balance).toBe(59.5);
  });

  it('carries forward credit that cannot be applied to the open debt', async () => {
    const paidPurchase = await createPurchase({ quantity: 100, unitCost: 5, paid: true });
    const paidItem = await purchaseItemId(paidPurchase.id);
    await returnQuantity(paidPurchase.id, paidItem, 10); // 59.5 credit

    const tooMuch = await request(app)
      .post('/api/suppliers/sup-credit/credit/apply')
      .send({ amount: 100, date: businessDateISO() });
    expect(tooMuch.status).toBe(409);
    expect(tooMuch.body.error).toMatch(/crédit disponible insuffisant/i);

    await createPurchase({ quantity: 1, unitCost: 100, paid: false }); // 119 debt
    // Build credit above the open debt (3 x 59.5 = 178.5).
    for (let i = 0; i < 2; i++) {
      const extraPaid = await createPurchase({ quantity: 100, unitCost: 5, paid: true });
      const extraItem = await purchaseItemId(extraPaid.id);
      await returnQuantity(extraPaid.id, extraItem, 10);
    }

    const aboveDebt = await request(app)
      .post('/api/suppliers/sup-credit/credit/apply')
      .send({ amount: 130, date: businessDateISO() });
    expect(aboveDebt.status).toBe(200);
    expect(aboveDebt.body).toMatchObject({
      requested_amount: 130,
      applied_amount: 119,
      carried_forward: 59.5,
      supplier_credit_balance: 59.5
    });
    expect(aboveDebt.body.application.amount).toBe(119);
    expect(aboveDebt.body.allocations).toHaveLength(1);

    const db = getDb();
    expect((db.prepare('SELECT credit_balance FROM suppliers WHERE id = ?')
      .get('sup-credit') as any).credit_balance).toBe(59.5);
    expect((db.prepare('SELECT COUNT(*) as c FROM supplier_credit_applications').get() as any).c).toBe(1);

    const statement = await request(app).get('/api/suppliers/sup-credit/statement');
    expect(statement.status).toBe(200);
    expect(statement.body.summary).toMatchObject({
      open_debt: 0,
      credit_balance: 59.5,
      net_position: -59.5,
      reconciled: true
    });

    const noDebt = await request(app)
      .post('/api/suppliers/sup-credit/credit/apply')
      .send({ amount: 0.001, date: businessDateISO() });
    expect(noDebt.status).toBe(200);
    expect(noDebt.body).toMatchObject({
      application: null,
      allocations: [],
      requested_amount: 0.001,
      applied_amount: 0,
      carried_forward: 59.5,
      supplier_credit_balance: 59.5
    });
    expect((db.prepare('SELECT COUNT(*) as c FROM supplier_credit_applications').get() as any).c).toBe(1);
  });

  it('is idempotent and audited', async () => {
    const paidPurchase = await createPurchase({ quantity: 100, unitCost: 5, paid: true });
    const paidItem = await purchaseItemId(paidPurchase.id);
    await returnQuantity(paidPurchase.id, paidItem, 10);
    await createPurchase({ quantity: 1, unitCost: 100, paid: false });

    const payload = {
      client_request_id: 'credit-idem-1',
      amount: 59.5,
      date: businessDateISO(),
      notes: 'Idempotent'
    };
    const first = await request(app).post('/api/suppliers/sup-credit/credit/apply').send(payload);
    const second = await request(app).post('/api/suppliers/sup-credit/credit/apply').send(payload);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.body.application.id).toBe(first.body.application.id);

    const db = getDb();
    expect((db.prepare('SELECT COUNT(*) as c FROM supplier_credit_applications').get() as any).c).toBe(1);
    expect((db.prepare('SELECT COUNT(*) as c FROM supplier_credit_allocations').get() as any).c).toBe(1);
    expect((db.prepare("SELECT credit_balance FROM suppliers WHERE id = 'sup-credit'").get() as any).credit_balance).toBe(0);
    expect((db.prepare("SELECT COUNT(*) as c FROM audit_log WHERE action = 'SUPPLIER_CREDIT_APPLIED'").get() as any).c).toBe(1);
  });

  it('blocks credit application in a locked fiscal period', async () => {
    const paidPurchase = await createPurchase({ quantity: 100, unitCost: 5, paid: true });
    const paidItem = await purchaseItemId(paidPurchase.id);
    await returnQuantity(paidPurchase.id, paidItem, 10);
    await createPurchase({ quantity: 1, unitCost: 100, paid: false });

    const today = businessDateISO();
    const lock = await request(app)
      .post(`/api/fiscal/periods/${today.slice(0, 7)}/lock`)
      .send({ notes: 'Test crédit' });
    expect(lock.status).toBe(200);

    const applied = await request(app)
      .post('/api/suppliers/sup-credit/credit/apply')
      .send({ amount: 59.5, date: today });
    expect(applied.status).toBe(409);
    expect(applied.body.code).toBe('PERIOD_LOCKED');
  });
});

import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, unauthenticatedRequest, resetTestDb, getDb } from '../../tests/testApp.js';

function seed() {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, status)
    VALUES ('ses-appr', 'SES-APPR', 'Countertop', ?, 0, 'OPEN')
  `).run(now);
  db.prepare(`
    INSERT INTO product_families (id, name, category, type, created_at, updated_at)
    VALUES ('fam-appr', 'Famille', 'Test', 'RESALE', ?, ?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO products (id, family_id, name, size_label, barcode, stock_quantity, retail_price, wholesale_price, created_at, updated_at)
    VALUES ('prod-appr', 'fam-appr', 'Produit', 'Piece', '619000009002', 100, 10, 10, ?, ?)
  `).run(now, now);
}

async function cashierToken(): Promise<string> {
  getDb()
    .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('is_auth_configured', 'true')")
    .run();
  await request(app).post('/api/cashiers').send({ name: 'Caissier Prix', pin: '4321', role: 'CASHIER' });
  const login = await unauthenticatedRequest(app).post('/api/auth/session').send({ pin: '4321' });
  expect(login.status).toBe(200);
  return login.body.token as string;
}

function saleBody(unitPrice: number) {
  return {
    session_id: 'ses-appr',
    items: [{ product_id: 'prod-appr', quantity: 1, unit_price: unitPrice }],
    cash_paid: unitPrice,
    cash_tendered: unitPrice
  };
}

describe('POS price and discount approval setting', () => {
  beforeEach(() => {
    resetTestDb();
    seed();
  });

  it('blocks a cashier override when the owner enables approval', async () => {
    await request(app).put('/api/settings').send({ pos_price_approval_enabled: '1' });
    const token = await cashierToken();

    const denied = await unauthenticatedRequest(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send(saleBody(5));
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('APPROVAL_REQUIRED');

    const normal = await unauthenticatedRequest(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send(saleBody(10));
    expect(normal.status).toBe(201);

    const approved = await request(app).post('/api/sales').send(saleBody(5));
    expect(approved.status).toBe(201);

    const audit: any = getDb()
      .prepare("SELECT actor_name, metadata_json FROM audit_log WHERE action = 'SALE_PRICE_OVERRIDE' ORDER BY rowid DESC LIMIT 1")
      .get();
    expect(audit.actor_name).toBe('Test Admin');
    expect(JSON.parse(audit.metadata_json).approved).toBe(true);
  });

  it('allows a cashier override with an audit trail when approval is disabled', async () => {
    const token = await cashierToken();

    const sale = await unauthenticatedRequest(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send(saleBody(5));
    expect(sale.status).toBe(201);

    const audit: any = getDb()
      .prepare("SELECT actor_name, metadata_json FROM audit_log WHERE action = 'SALE_PRICE_OVERRIDE' ORDER BY rowid DESC LIMIT 1")
      .get();
    expect(audit.actor_name).toBe('Caissier Prix');
    const metadata = JSON.parse(audit.metadata_json);
    expect(metadata.approved).toBe(false);
    expect(metadata.approval_enabled).toBe(false);
  });

  it('also treats a line or global discount as an approval event', async () => {
    await request(app).put('/api/settings').send({ pos_price_approval_enabled: '1' });
    const token = await cashierToken();

    const lineDiscount = await unauthenticatedRequest(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send({
        session_id: 'ses-appr',
        items: [{ product_id: 'prod-appr', quantity: 1, unit_price: 10, discount_amount: 2 }],
        cash_paid: 8,
        cash_tendered: 8
      });
    expect(lineDiscount.status).toBe(403);

    const globalDiscount = await unauthenticatedRequest(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send({
        ...saleBody(10),
        total_discount: 1
      });
    expect(globalDiscount.status).toBe(403);
  });
});

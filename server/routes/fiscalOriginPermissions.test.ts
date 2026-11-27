import crypto from 'crypto';
import supertest from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { businessDateISO } from '../utils/businessDate.js';

const CASHIER_TOKEN = 'fiscal-origin-cashier-token';
const DEVICE_TOKEN = 'fiscal-origin-device-token';

function seedCashier(): void {
  const db = getDb();
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  db.prepare(`
    INSERT INTO cashiers (id, name, pin, role, active, created_at)
    VALUES ('cashier-origin', 'Caissier Origine', '', 'CASHIER', 1, ?)
  `).run(now);
  db.prepare(`
    INSERT INTO auth_sessions (
      id, token_hash, cashier_id, cashier_name, role,
      created_at, last_seen_at, expires_at, revoked_at, user_agent, ip
    ) VALUES ('session-origin', ?, 'cashier-origin', 'Caissier Origine', 'CASHIER', ?, ?, ?, NULL, NULL, NULL)
  `).run(crypto.createHash('sha256').update(CASHIER_TOKEN).digest('hex'), now, now, expiresAt);
  db.prepare(`
    INSERT INTO device_tokens (id, token_hash, cashier_id, device_id, created_at, last_seen_at, expires_at, revoked_at)
    VALUES ('device-origin', ?, 'cashier-origin', 'DEV-ORIGIN', ?, ?, ?, NULL)
  `).run(
    crypto.createHash('sha256').update(DEVICE_TOKEN).digest('hex'),
    now,
    now,
    new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString()
  );
}

function seedFixtures(): void {
  const db = resetTestDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
    VALUES ('ses-perm', 'SES-PERM', 'Countertop', ?, 0, 0, 'OPEN')
  `).run(now);
  seedSku(db, {
    skuId: 'sku-perm',
    productName: 'Article permission',
    retailPrice: 10,
    stockQty: 20,
    stockCost: 4,
    stockOrigin: 'INVOICE'
  });
  db.prepare("INSERT INTO settings (key, value) VALUES ('fiscal_origin_mode', 'ENABLED') ON CONFLICT(key) DO UPDATE SET value = 'ENABLED'").run();
  seedCashier();
}

async function createTicket(): Promise<any> {
  const res = await request(app).post('/api/sales').send({
    session_id: 'ses-perm',
    date: new Date().toISOString(),
    items: [{ sku_id: 'sku-perm', quantity: 2, unit_price: 10, stock_origin: 'INVOICE' }],
    cash_paid: 20
  });
  expect(res.status).toBe(201);
  return res.body;
}

describe('fiscal-origin permissions', () => {
  beforeEach(() => {
    seedFixtures();
  });

  it('lets an ADMIN issue and cancel a deferred invoice', async () => {
    const ticket = await createTicket();
    const created = await request(app).post('/api/fiscal-invoices').send({
      sale_id: ticket.sale_id,
      date: new Date().toISOString(),
      items: [{ sale_item_id: ticket.items[0].id, quantity: 1 }]
    });
    expect(created.status).toBe(201);
    const cancelled = await request(app)
      .post(`/api/fiscal-invoices/${created.body.id}/cancel`)
      .send({ reason: 'Test admin' });
    expect(cancelled.status).toBe(200);
  });

  it('refuses a cashier bearer session on create, read and cancel', async () => {
    const ticket = await createTicket();
    const created = await request(app).post('/api/fiscal-invoices').send({
      sale_id: ticket.sale_id,
      date: new Date().toISOString(),
      items: [{ sale_item_id: ticket.items[0].id, quantity: 1 }]
    });
    expect(created.status).toBe(201);

    const cashierCreate = await supertest(app)
      .post('/api/fiscal-invoices')
      .set('Authorization', `Bearer ${CASHIER_TOKEN}`)
      .send({
        sale_id: ticket.sale_id,
        date: new Date().toISOString(),
        items: [{ sale_item_id: ticket.items[0].id, quantity: 1 }]
      });
    expect(cashierCreate.status).toBe(403);
    expect(cashierCreate.body.code).toBe('ADMIN_REQUIRED');

    const cashierList = await supertest(app)
      .get('/api/fiscal-invoices')
      .set('Authorization', `Bearer ${CASHIER_TOKEN}`);
    expect(cashierList.status).toBe(403);

    const cashierCancel = await supertest(app)
      .post(`/api/fiscal-invoices/${created.body.id}/cancel`)
      .set('Authorization', `Bearer ${CASHIER_TOKEN}`)
      .send({ reason: 'Test caissier' });
    expect(cashierCancel.status).toBe(403);
  });

  it('refuses a cashier device token on the admin fiscal routes', async () => {
    const res = await supertest(app)
      .post('/api/fiscal-invoices')
      .set('X-Device-Token', DEVICE_TOKEN)
      .send({
        sale_id: 'any',
        date: new Date().toISOString(),
        items: []
      });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('ADMIN_REQUIRED');
  });

  it('keeps the cashier able to make a vente comptoir', async () => {
    const res = await supertest(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${CASHIER_TOKEN}`)
      .send({
        session_id: 'ses-perm',
        date: new Date().toISOString(),
        items: [{ sku_id: 'sku-perm', quantity: 2, unit_price: 10, stock_origin: 'INVOICE' }],
        cash_paid: 20
      });
    expect(res.status).toBe(201);
    expect(res.body.document_type).toBe('TICKET');
    expect(res.body.items[0].invoice_qty).toBe(2);
  });
});

import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, unauthenticatedRequest, resetTestDb, getDb } from '../../tests/testApp.js';

const NOW = () => new Date().toISOString();

function seedZone(minOrderAmount = 0, deliveryFee = 2): string {
  const db = getDb();
  db.prepare(`
    INSERT INTO delivery_zones (id, name, min_order_amount, delivery_fee, active, created_at)
    VALUES ('zone-1', 'Djerba', ?, ?, 1, ?)
  `).run(minOrderAmount, deliveryFee, NOW());
  return 'zone-1';
}

function seedProduct(opts: { id?: string; retail?: number; wholesale?: number } = {}): string {
  const db = getDb();
  const now = NOW();
  const id = opts.id || 'prod-portal';
  db.prepare(`
    INSERT INTO products (
      id, name, size_label, stock_quantity, low_stock_threshold, cost_reference,
      retail_price, wholesale_price, active, created_at, updated_at
    ) VALUES (?, ?, 'Pièce', 50, 5, 1, ?, ?, 1, ?, ?)
  `).run(id, `Produit ${id}`, opts.retail ?? 10, opts.wholesale ?? 8, now, now);
  return id;
}

async function issueToken(): Promise<string> {
  const res = await request(app).post('/api/orders/portal-token/rotate');
  expect(res.status).toBe(201);
  return res.body.token;
}

function orderBody(overrides: Record<string, unknown> = {}) {
  return {
    client_request_id: 'portal-req-1',
    source: 'PUBLIC_WEB',
    customer_name: 'Client Portail',
    customer_phone: '98 123 456',
    delivery_address: 'El May, Djerba',
    delivery_zone_id: 'zone-1',
    items: [{ product_id: 'prod-portal', quantity: 2 }],
    payment_preference: 'CASH_ON_DELIVERY',
    ...overrides
  };
}

function ingest(token: string, body: Record<string, unknown>) {
  return unauthenticatedRequest(app)
    .post('/api/portal/orders')
    .set('x-portal-token', token)
    .send(body);
}

describe('Portal order ingest (separate node boundary)', () => {
  beforeEach(() => {
    resetTestDb();
    seedZone(0, 2);
    seedProduct();
  });

  it('issues a token once and stores only its hash', async () => {
    const token = await issueToken();
    expect(token.startsWith('jaz_')).toBe(true);

    const stored: any = getDb()
      .prepare("SELECT value FROM settings WHERE key = 'portal_ingest_token_hash'")
      .get();
    expect(stored.value).not.toBe(token);
    expect(stored.value).toMatch(/^[a-f0-9]{64}$/);

    const status = await request(app).get('/api/orders/portal-token');
    expect(status.status).toBe(200);
    expect(status.body).toMatchObject({ configured: true, enabled: true });
    expect(status.body.token).toBeUndefined();
    expect(JSON.stringify(status.body)).not.toContain(token);
  });

  it('creates a NEW order with catalog prices, the zone fee and a normalized phone', async () => {
    const token = await issueToken();
    const res = await ingest(token, orderBody());

    expect(res.status).toBe(201);
    expect(res.body.status).toBe('NEW');
    expect(res.body.source).toBe('PUBLIC_WEB');
    expect(res.body.customer_phone).toBe('98123456');
    expect(res.body.subtotal_ttc).toBe(20);
    expect(res.body.delivery_fee).toBe(2);
    expect(res.body.total_ttc).toBe(22);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0]).toMatchObject({
      product_id: 'prod-portal',
      ordered_quantity: 2,
      unit_price_ttc: 10,
      line_total_ttc: 20
    });
    expect(res.body.order_number).toMatch(/^ORD-\d{8}-\d{4}$/);

    const stored: any = getDb()
      .prepare("SELECT idempotency_key, status FROM client_orders WHERE id = ?")
      .get(res.body.id);
    expect(stored.status).toBe('NEW');
    expect(stored.idempotency_key).toBe('portal:portal-req-1');
  });

  it('replays the same client_request_id without creating a duplicate order', async () => {
    const token = await issueToken();
    const first = await ingest(token, orderBody());
    const replay = await ingest(token, orderBody());

    expect(first.status).toBe(201);
    expect(replay.status).toBe(201);
    expect(replay.body.id).toBe(first.body.id);
    expect(replay.body.order_number).toBe(first.body.order_number);
    expect((getDb().prepare('SELECT COUNT(*) as c FROM client_orders').get() as any).c).toBe(1);
  });

  it('rejects a reused request id with a different payload', async () => {
    const token = await issueToken();
    await ingest(token, orderBody());
    const conflict = await ingest(token, orderBody({ items: [{ product_id: 'prod-portal', quantity: 3 }] }));

    expect(conflict.status).toBe(409);
    expect((getDb().prepare('SELECT COUNT(*) as c FROM client_orders').get() as any).c).toBe(1);
  });

  it('requires a valid, enabled token', async () => {
    const missing = await unauthenticatedRequest(app).post('/api/portal/orders').send(orderBody());
    expect(missing.status).toBe(401);
    expect(missing.body.code).toBe('PORTAL_UNAUTHORIZED');

    const token = await issueToken();
    const invalid = await ingest('jaz_invalid', orderBody());
    expect(invalid.status).toBe(401);

    const disabled = await request(app).post('/api/orders/portal-token/disable');
    expect(disabled.status).toBe(200);
    expect(disabled.body.enabled).toBe(false);
    const afterDisable = await ingest(token, orderBody());
    expect(afterDisable.status).toBe(401);

    const nextToken = await issueToken();
    expect(nextToken).not.toBe(token);
    expect((await ingest(token, orderBody())).status).toBe(401);
    expect((await ingest(nextToken, orderBody())).status).toBe(201);
  });

  it('requires an admin session to rotate or disable the portal token', async () => {
    const rotate = await unauthenticatedRequest(app).post('/api/orders/portal-token/rotate');
    expect(rotate.status).toBe(401);
    const disable = await unauthenticatedRequest(app).post('/api/orders/portal-token/disable');
    expect(disable.status).toBe(401);
  });

  it('honours the delivery-zone minimum and rejects credit without a customer', async () => {
    getDb().prepare("UPDATE delivery_zones SET min_order_amount = 100 WHERE id = 'zone-1'").run();
    const token = await issueToken();

    const belowMin = await ingest(token, orderBody());
    expect(belowMin.status).toBe(400);
    expect(belowMin.body.error).toMatch(/minimum/i);

    const credit = await ingest(token, orderBody({ items: [{ product_id: 'prod-portal', quantity: 20 }], payment_preference: 'CREDIT_ACCOUNT' }));
    expect(credit.status).toBe(400);
    expect(credit.body.error).toMatch(/crédit/i);
  });

  it('prices a reseller order from the customer tier', async () => {
    const db = getDb();
    db.prepare(`
      INSERT INTO customers (id, name, phone, type, reseller_discount_percent, wallet_balance, active, created_at, updated_at)
      VALUES ('cust-reseller', 'Revendeur Test', '98111222', 'RESELLER', 10, 0, 1, ?, ?)
    `).run(NOW(), NOW());
    const token = await issueToken();

    const res = await ingest(token, orderBody({
      source: 'RESELLER_PORTAL',
      customer_id: 'cust-reseller',
      customer_name: undefined,
      customer_phone: undefined
    }));

    expect(res.status).toBe(201);
    expect(res.body.source).toBe('RESELLER_PORTAL');
    expect(res.body.customer_id).toBe('cust-reseller');
    expect(res.body.subtotal_ttc).toBe(14.4); // 2 x 8.000 x 0.90
    expect(res.body.items[0].unit_price_ttc).toBe(7.2);
  });

  it('is gated by online_ordering for writes while historical reads stay available', async () => {
    const token = await issueToken();
    getDb().prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('enabled_modules', '[]')").run();

    const blocked = await ingest(token, orderBody());
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('MODULE_DISABLED');

    // Admin order history is a read and must remain available (WRITES gate).
    const history = await request(app).get('/api/orders');
    expect(history.status).toBe(200);
  });

  it('keeps accepting portal orders while the register is locked (no stock/cash impact)', async () => {
    const token = await issueToken();
    const db = getDb();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('is_auth_configured', 'true')").run();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('is_locked', 'true')").run();

    const res = await ingest(token, orderBody());
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('NEW');

    const adminWrite = await request(app).post('/api/orders').send({});
    expect(adminWrite.status).toBe(423);
  });
});

import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, unauthenticatedRequest, resetTestDb, getDb } from '../../tests/testApp.js';

const NOW = () => new Date().toISOString();

function openSession(id = 'sess-stock') {
  const db = getDb();
  const now = NOW();
  db.prepare(`
    INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
    VALUES (?, ?, 'Countertop', ?, 0, 0, 'OPEN')
  `).run(id, `SES-${id}`, now);
  return id;
}

function seedProduct(opts: {
  id?: string;
  stock?: number;
  policy?: 'ALLOW_NEGATIVE' | 'BLOCK';
  isService?: number;
  price?: number;
} = {}) {
  const db = getDb();
  const now = NOW();
  const id = opts.id || 'prod-stock';
  db.prepare(`
    INSERT INTO products (
      id, name, size_label, stock_quantity, low_stock_threshold, cost_reference,
      retail_price, wholesale_price, is_service, stock_policy, active, created_at, updated_at
    ) VALUES (?, ?, 'Pièce', ?, 5, 1, ?, ?, ?, ?, 1, ?, ?)
  `).run(
    id,
    `Produit ${id}`,
    opts.stock ?? 2,
    opts.price ?? 10,
    opts.price ?? 10,
    opts.isService ?? 0,
    opts.policy || 'ALLOW_NEGATIVE',
    now,
    now
  );
  return id;
}

async function sell(productId: string, quantity: number, sessionId: string) {
  return request(app).post('/api/sales').send({
    session_id: sessionId,
    items: [{ product_id: productId, quantity, unit_price: 10 }],
    cash_paid: quantity * 10
  });
}

describe('Stock policy (negative stock default, per-SKU BLOCK)', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('allows an online sale to take an ALLOW_NEGATIVE SKU below zero and flags it', async () => {
    const sessionId = openSession();
    seedProduct({ stock: 2, policy: 'ALLOW_NEGATIVE' });

    const res = await sell('prod-stock', 3, sessionId);
    expect(res.status).toBe(201);
    expect(res.body.negative_stock_items).toHaveLength(1);
    expect(res.body.negative_stock_items[0]).toMatchObject({
      product_id: 'prod-stock',
      quantity: 3,
      stock_before: 2,
      stock_after: -1
    });

    const product: any = getDb().prepare('SELECT stock_quantity FROM products WHERE id = ?').get('prod-stock');
    expect(product.stock_quantity).toBe(-1);

    const audit: any = getDb()
      .prepare("SELECT metadata_json FROM audit_log WHERE action = 'STOCK_WENT_NEGATIVE'")
      .get();
    expect(audit).toBeTruthy();
    expect(JSON.parse(audit.metadata_json).items[0].stock_after).toBe(-1);
  });

  it('rejects an online sale for a BLOCK SKU without touching stock or creating a sale', async () => {
    const sessionId = openSession();
    seedProduct({ stock: 2, policy: 'BLOCK' });

    const res = await sell('prod-stock', 3, sessionId);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('STOCK_BLOCKED');
    expect(res.body.available).toBe(2);
    expect(res.body.requested).toBe(3);

    const product: any = getDb().prepare('SELECT stock_quantity FROM products WHERE id = ?').get('prod-stock');
    expect(product.stock_quantity).toBe(2);
    expect((getDb().prepare('SELECT COUNT(*) as c FROM sales').get() as any).c).toBe(0);
  });

  it('lets a BLOCK SKU sell exactly the available quantity down to zero', async () => {
    const sessionId = openSession();
    seedProduct({ stock: 3, policy: 'BLOCK' });

    const res = await sell('prod-stock', 3, sessionId);
    expect(res.status).toBe(201);
    expect(res.body.negative_stock_items).toHaveLength(0);

    const product: any = getDb().prepare('SELECT stock_quantity FROM products WHERE id = ?').get('prod-stock');
    expect(product.stock_quantity).toBe(0);
  });

  it('blocks the whole sale when two lines of the same BLOCK SKU exceed stock together', async () => {
    const sessionId = openSession();
    seedProduct({ stock: 3, policy: 'BLOCK' });

    const res = await request(app).post('/api/sales').send({
      session_id: sessionId,
      items: [
        { product_id: 'prod-stock', quantity: 2, unit_price: 10 },
        { product_id: 'prod-stock', quantity: 2, unit_price: 10 }
      ],
      cash_paid: 40
    });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('STOCK_BLOCKED');
    const product: any = getDb().prepare('SELECT stock_quantity FROM products WHERE id = ?').get('prod-stock');
    expect(product.stock_quantity).toBe(3);
    expect((getDb().prepare('SELECT COUNT(*) as c FROM sales').get() as any).c).toBe(0);
  });

  it('never blocks a service or a quick-add line', async () => {
    const sessionId = openSession();
    seedProduct({ id: 'svc', stock: 0, policy: 'BLOCK', isService: 1 });

    const serviceSale = await sell('svc', 5, sessionId);
    expect(serviceSale.status).toBe(201);
    expect(serviceSale.body.negative_stock_items).toHaveLength(0);

    const quickAdd = await request(app).post('/api/sales').send({
      session_id: sessionId,
      items: [{ is_quick_add: 1, quick_add_name: 'Service divers', quantity: 1, unit_price: 5 }],
      cash_paid: 5
    });
    expect(quickAdd.status).toBe(201);
    expect(quickAdd.body.negative_stock_items).toHaveLength(0);
  });

  it('syncs an already-completed offline sale through a BLOCK policy and records the shortage', async () => {
    const sessionId = openSession();
    seedProduct({ stock: 1, policy: 'BLOCK' });

    const res = await request(app).post('/api/sync/flush').send({
      operations: [{
        temp_client_id: 'offline-block-1',
        action_type: 'SALE',
        payload: {
          session_id: sessionId,
          date: NOW(),
          items: [{ product_id: 'prod-stock', quantity: 2, unit_price: 10 }],
          cash_paid: 20
        }
      }]
    });

    expect(res.status).toBe(200);
    expect(res.body.failed).toHaveLength(0);
    expect(res.body.reconciled[0].status).toBe('SYNCED');
    expect(res.body.reconciled[0].negative_stock_items).toHaveLength(1);
    expect(res.body.reconciled[0].negative_stock_items[0].stock_after).toBe(-1);

    const product: any = getDb().prepare('SELECT stock_quantity FROM products WHERE id = ?').get('prod-stock');
    expect(product.stock_quantity).toBe(-1);
  });

  it('exposes the negative quantities in the admin discrepancy report only', async () => {
    const db = getDb();
    const now = NOW();
    seedProduct({ id: 'neg-product', stock: -2, policy: 'ALLOW_NEGATIVE' });
    seedProduct({ id: 'pos-product', stock: 4, policy: 'BLOCK' });
    db.prepare(`
      INSERT INTO raw_materials (id, name, category, unit, stock_quantity, latest_purchase_cost, low_stock_threshold, active, created_at, updated_at)
      VALUES ('neg-material', 'Sel fin', 'Matière', 'kg', -5, 2, 0, 1, ?, ?)
    `).run(now, now);

    const res = await request(app).get('/api/reports/negative-stock');
    expect(res.status).toBe(200);
    expect(res.body.products).toHaveLength(1);
    expect(res.body.products[0].id).toBe('neg-product');
    expect(res.body.products[0].stock_quantity).toBe(-2);
    expect(res.body.products[0].stock_cost_value).toBe(-2);
    expect(res.body.materials).toHaveLength(1);
    expect(res.body.materials[0].id).toBe('neg-material');
    expect(res.body.summary.product_count).toBe(1);
    expect(res.body.summary.material_count).toBe(1);
    expect(res.body.summary.product_shortage_units).toBe(2);
    expect(res.body.summary.material_shortage_units).toBe(5);
    expect(res.body.summary.grand_total_cost_impact).toBe(12);

    const unauth = await unauthenticatedRequest(app).get('/api/reports/negative-stock');
    expect(unauth.status).toBe(401);
  });

  it('validates and persists stock_policy through the product API', async () => {
    const create = await request(app).post('/api/products').send({
      name: 'Bloc à bloquer',
      category: 'Divers',
      type: 'RESALE',
      stock_quantity: 5,
      retail_price: 10,
      wholesale_price: 8,
      stock_policy: 'BLOCK'
    });
    expect(create.status).toBe(201);
    expect(create.body.stock_policy).toBe('BLOCK');

    const invalid = await request(app).post('/api/products').send({
      name: 'Politique invalide',
      category: 'Divers',
      type: 'RESALE',
      stock_policy: 'NOPE'
    });
    expect(invalid.status).toBe(400);

    const update = await request(app)
      .put(`/api/products/${create.body.id}`)
      .send({ stock_policy: 'ALLOW_NEGATIVE' });
    expect(update.status).toBe(200);
    expect(update.body.stock_policy).toBe('ALLOW_NEGATIVE');
  });
});

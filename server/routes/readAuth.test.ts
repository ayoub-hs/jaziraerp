import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, unauthenticatedRequest, resetTestDb, getDb } from '../../tests/testApp.js';

async function cashierToken(): Promise<string> {
  getDb()
    .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('is_auth_configured', 'true')")
    .run();
  const create = await request(app)
    .post('/api/cashiers')
    .send({ name: 'Caissier Lecture', pin: '4321', role: 'CASHIER' });
  expect(create.status).toBe(201);
  const login = await unauthenticatedRequest(app)
    .post('/api/auth/session')
    .send({ pin: '4321' });
  expect(login.status).toBe(200);
  return login.body.token as string;
}

async function createProduct(): Promise<string> {
  const res = await request(app).post('/api/catalog-v2/products').send({
    name: 'Produit Lecture',
    item_type: 'SIMPLE',
    skus: [{ code: 'SKU-LECTURE', retail_price: 10, wholesale_price: 8, cost_reference: 4.5 }]
  });
  expect(res.status).toBe(201);
  return res.body.id as string;
}

describe('read authorization for customer, sale and cost data', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('rejects anonymous reads of products, customers, sales and refunds', async () => {
    for (const path of [
      '/api/catalog-v2/products',
      '/api/customers',
      '/api/sales',
      '/api/refunds/any',
      '/api/register/open-sessions',
      '/api/containers',
      '/api/commercial-paper'
    ]) {
      const res = await unauthenticatedRequest(app).get(path);
      expect(res.status, path).toBe(401);
    }
  });

  it('hides product cost from a cashier but returns it to an admin', async () => {
    const productId = await createProduct();
    const token = await cashierToken();

    const list = await unauthenticatedRequest(app)
      .get('/api/catalog-v2/products')
      .set('Authorization', `Bearer ${token}`);
    expect(list.status).toBe(200);
    const listed = list.body.find((row: any) => row.id === productId);
    expect(listed).toBeTruthy();
    expect(listed.skus?.some((sku: any) => sku.cost_reference !== undefined)).toBe(false);

    const detail = await unauthenticatedRequest(app)
      .get(`/api/catalog-v2/products/${productId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(detail.status).toBe(200);
    expect(detail.body.skus.every((sku: any) => sku.cost_reference === undefined)).toBe(true);

    const adminDetail = await request(app).get(`/api/catalog-v2/products/${productId}`);
    expect(adminDetail.status).toBe(200);
    expect(adminDetail.body.skus[0].cost_reference).toBe(4.5);

    const costPreview = await unauthenticatedRequest(app)
      .get('/api/reports/inventory-valuation')
      .set('Authorization', `Bearer ${token}`);
    expect(costPreview.status).toBe(403);
  });

  it('keeps manufacturing and commercial-paper reads admin-only', async () => {
    const token = await cashierToken();

    for (const path of ['/api/production/batches', '/api/commercial-paper']) {
      const cashier = await unauthenticatedRequest(app)
        .get(path)
        .set('Authorization', `Bearer ${token}`);
      expect(cashier.status, path).toBe(403);

      const admin = await request(app).get(path);
      expect(admin.status, path).toBe(200);
    }
  });

  it('lets a cashier search sales by customer but not enumerate them, and read customers but not the full ledger', async () => {
    const token = await cashierToken();
    const customer = await request(app).post('/api/customers').send({ name: 'Client Lecture' });
    expect(customer.status).toBe(201);

    // T5: a bare cashier sales listing is enumeration and is denied; a
    // customer search (scoped to the cashier's own sales) is allowed.
    const bare = await unauthenticatedRequest(app)
      .get('/api/sales')
      .set('Authorization', `Bearer ${token}`);
    expect(bare.status).toBe(403);
    expect(bare.body.code).toBe('SALE_SEARCH_REQUIRED');

    const sales = await unauthenticatedRequest(app)
      .get(`/api/sales?customer_id=${customer.body.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(sales.status).toBe(200);

    const customerDetail = await unauthenticatedRequest(app)
      .get(`/api/customers/${customer.body.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(customerDetail.status).toBe(200);

    const statement = await unauthenticatedRequest(app)
      .get(`/api/customers/${customer.body.id}/statement`)
      .set('Authorization', `Bearer ${token}`);
    expect(statement.status).toBe(403);
  });
});

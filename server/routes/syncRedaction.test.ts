import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, getDb, resetTestDb, unauthenticatedRequest } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';

function collectKeys(value: unknown, keys: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, keys);
    return keys;
  }
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      keys.push(key);
      collectKeys(child, keys);
    }
  }
  return keys;
}

function expectNoSensitiveKeys(payload: unknown) {
  const keys = new Set(collectKeys(payload));
  for (const forbidden of [
    'cost_reference',
    'purchase_cost',
    'latest_purchase_cost',
    'expected_cash',
    'counted_cash',
    'difference',
    'opening_cash'
  ]) {
    expect(keys.has(forbidden), `payload must not contain ${forbidden}`).toBe(false);
  }
}

async function createCashierToken(): Promise<string> {
  const setup = await unauthenticatedRequest(app)
    .post('/api/auth/setup')
    .send({ pin: '9999', password: 'masterPass123' });
  expect(setup.status).toBe(200);

  const created = await request(app)
    .post('/api/cashiers')
    .send({ name: 'Caisse Redaction', pin: '4321', role: 'CASHIER' });
  expect(created.status).toBe(201);

  const login = await unauthenticatedRequest(app)
    .post('/api/auth/session')
    .send({ pin: '4321', cashier_id: created.body.id });
  expect(login.status).toBe(200);
  return login.body.token as string;
}

async function seedSensitiveRows() {
  seedSku(getDb(), {
    skuId: 'sku-redaction',
    productName: 'Savon Redaction',
    variantLabel: '1 L',
    retailPrice: 12.5,
    wholesalePrice: 10,
    costReference: 7.125,
    stockQty: 20,
    stockCost: 7.125,
    barcodes: [{ barcode: '619000777888', isPrimary: true }]
  });

  const customer = await request(app)
    .post('/api/customers')
    .send({
      name: 'Client Confidentiel',
      phone: '21600123',
      address: '12 rue du Secret',
      city: 'Tunis',
      postal_code: '1000',
      matricule_fiscal: '1819647Q',
      type: 'RESELLER',
      reseller_discount_percent: 5,
      wallet_balance: 15.5,
      credit_limit: 500
    });
  expect(customer.status).toBe(201);

  const session = await request(app)
    .post('/api/register/open')
    .send({ counter_name: 'Comptoir Test', opening_cash: 123.456 });
  expect(session.status).toBe(201);
}

describe('GET /api/sync/pull redaction', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('returns catalogue only to an unauthenticated caller', async () => {
    await seedSensitiveRows();

    const res = await unauthenticatedRequest(app).get('/api/sync/pull');
    expect(res.status).toBe(200);

    expect(Object.keys(res.body).sort()).toEqual(['location_id', 'products', 'server_time']);
    expect(res.body.location_id).toBe('loc-main');
    expect(Array.isArray(res.body.products)).toBe(true);
    expect(res.body.products.length).toBeGreaterThan(0);
    expect(res.body.customers).toBeUndefined();
    expect(res.body.open_sessions).toBeUndefined();
    expect(res.body.container_types).toBeUndefined();

    const raw = JSON.stringify(res.body);
    expect(raw).not.toContain('Client Confidentiel');
    expect(raw).not.toContain('21600123');
    expect(raw).not.toContain('1819647Q');
    expect(raw).not.toContain('Comptoir Test');
    expectNoSensitiveKeys(res.body);
  });

  it('keeps the product data the POS needs while removing cost fields', async () => {
    await seedSensitiveRows();

    const res = await unauthenticatedRequest(app).get('/api/sync/pull');
    expect(res.status).toBe(200);
    const model = res.body.products.find((product: any) => product.id === 'sku-redaction');
    expect(model).toBeDefined();
    expect(model.name).toBe('Savon Redaction');

    const sku = model.skus.find((row: any) => row.id === 'sku-redaction');
    expect(sku).toMatchObject({
      id: 'sku-redaction',
      code: 'sku-redaction',
      name: 'Savon Redaction',
      base_uom: 'pc',
      retail_price: 12.5,
      wholesale_price: 10,
      stock_policy: 'ALLOW_NEGATIVE',
      track_stock: 1
    });
    // T38 (D11): anonymous catalogue keeps names/prices but omits stock quantities.
    expect(sku.stock_quantity).toBeUndefined();
    expect(sku.stock_invoice_quantity).toBeUndefined();
    expect(sku.stock_libre_quantity).toBeUndefined();
    expect(sku.min_stock).toBeUndefined();
    const anonKeys = new Set(collectKeys(res.body));
    for (const forbidden of ['stock_quantity', 'stock_invoice_quantity', 'stock_libre_quantity']) {
      expect(anonKeys.has(forbidden), `anonymous payload must not contain ${forbidden}`).toBe(false);
    }
    expect(sku.cost_reference).toBeUndefined();
    expect(sku.barcodes).toEqual([
      expect.objectContaining({ barcode: '619000777888', is_primary: 1 })
    ]);
    expect(sku.uoms.map((uom: any) => uom.factor_to_base)).toEqual([1]);
    expectNoSensitiveKeys(res.body);
  });

  it('returns customers and a session summary to an authenticated cashier without cash or cost fields', async () => {
    await seedSensitiveRows();
    const token = await createCashierToken();

    const res = await unauthenticatedRequest(app)
      .get('/api/sync/pull')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);

    expect(Array.isArray(res.body.customers)).toBe(true);
    const customer = res.body.customers.find((row: any) => row.name === 'Client Confidentiel');
    expect(customer).toMatchObject({
      name: 'Client Confidentiel',
      phone: '21600123',
      address: '12 rue du Secret',
      city: 'Tunis',
      postal_code: '1000',
      matricule_fiscal: '1819647Q',
      type: 'RESELLER',
      reseller_discount_percent: 5,
      wallet_balance: 15.5,
      credit_limit: 500
    });
    expect(customer.total_debt).toBe(0);

    // Signed-in pull is unchanged: stock quantities stay visible (T38).
    const authedModel = res.body.products.find((product: any) => product.id === 'sku-redaction');
    const authedSku = authedModel.skus.find((row: any) => row.id === 'sku-redaction');
    expect(authedSku.stock_quantity).toBe(20);

    expect(Array.isArray(res.body.open_sessions)).toBe(true);
    expect(res.body.open_sessions).toHaveLength(1);
    expect(Object.keys(res.body.open_sessions[0]).sort()).toEqual([
      'counter_name',
      'id',
      'opened_at',
      'session_number',
      'status'
    ]);

    expectNoSensitiveKeys(res.body);
  });

  it('keeps a 40-SKU public payload compact', async () => {
    for (let index = 0; index < 40; index += 1) {
      seedSku(getDb(), {
        skuId: `sku-bulk-${index}`,
        productName: `Produit Bulk ${index}`,
        variantLabel: '1 L',
        retailPrice: 10 + index,
        stockQty: 5,
        stockCost: 4,
        uoms: [
          { uom: 'Pack of 6', factorToBase: 6, retailOverride: 55 + index },
          { uom: 'Box of 12', factorToBase: 12, retailOverride: 110 + index }
        ],
        barcodes: [{ barcode: `61900000${String(index).padStart(4, '0')}`, isPrimary: true }]
      });
    }

    const res = await unauthenticatedRequest(app).get('/api/sync/pull');
    expect(res.status).toBe(200);
    expect(res.body.products).toHaveLength(40);

    const bytes = Buffer.byteLength(JSON.stringify(res.body), 'utf8');
    // Baseline at 40 SKUs after projection: keep the public catalogue well
    // below the pre-WP1 multi-megabyte payload.
    expect(bytes).toBeLessThan(250_000);

    const compressed = await unauthenticatedRequest(app)
      .get('/api/sync/pull')
      .set('Accept-Encoding', 'gzip');
    expect(compressed.status).toBe(200);
    expect(compressed.headers['content-encoding']).toBe('gzip');
    expect(compressed.headers['cache-control']).toBe('private, no-cache');
    expect(compressed.body.products).toHaveLength(40);

    const etag = compressed.headers.etag;
    expect(etag).toBeTruthy();
    const notModified = await unauthenticatedRequest(app)
      .get('/api/sync/pull')
      .set('If-None-Match', etag);
    expect(notModified.status).toBe(304);
  });
});

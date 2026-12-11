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

async function cashierToken(): Promise<string> {
  const setup = await unauthenticatedRequest(app)
    .post('/api/auth/setup')
    .send({ pin: '9999', password: 'masterPass123' });
  expect(setup.status).toBe(200);

  const created = await request(app)
    .post('/api/cashiers')
    .send({ name: 'Caisse Bootstrap', pin: '4321', role: 'CASHIER' });
  expect(created.status).toBe(201);

  const login = await unauthenticatedRequest(app)
    .post('/api/auth/session')
    .send({ pin: '4321', cashier_id: created.body.id, device_id: 'DEV-BOOT' });
  expect(login.status).toBe(200);
  return login.body.token as string;
}

describe('GET /api/pos/bootstrap', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('requires a cashier or device session', async () => {
    const res = await unauthenticatedRequest(app).get('/api/pos/bootstrap');
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('AUTH_REQUIRED');
  });

  it('returns one redacted authenticated bootstrap', async () => {
    seedSku(getDb(), {
      skuId: 'sku-bootstrap',
      productName: 'Savon Bootstrap',
      variantLabel: '1 L',
      retailPrice: 12.5,
      wholesalePrice: 10,
      costReference: 7.125,
      stockQty: 20,
      stockCost: 7.125,
      barcodes: [{ barcode: '619000777999', isPrimary: true }]
    });
    const customer = await request(app).post('/api/customers').send({
      name: 'Client Bootstrap',
      phone: '21600123',
      type: 'RETAIL',
      wallet_balance: 5
    });
    expect(customer.status).toBe(201);
    const session = await request(app)
      .post('/api/register/open')
      .send({ counter_name: 'Comptoir Bootstrap', opening_cash: 100 });
    expect(session.status).toBe(201);

    const token = await cashierToken();
    const res = await unauthenticatedRequest(app)
      .get('/api/pos/bootstrap')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);

    expect(Object.keys(res.body).sort()).toEqual([
      'container_types',
      'customers',
      'location_id',
      'open_sessions',
      'products',
      'server_time'
    ]);
    expect(res.body.location_id).toBe('loc-main');
    expect(res.body.customers).toHaveLength(1);
    expect(res.body.customers[0]).toMatchObject({
      name: 'Client Bootstrap',
      wallet_balance: 5,
      total_debt: 0
    });
    expect(res.body.open_sessions).toHaveLength(1);
    expect(Object.keys(res.body.open_sessions[0]).sort()).toEqual([
      'counter_name',
      'id',
      'opened_at',
      'session_number',
      'status'
    ]);

    const keys = new Set(collectKeys(res.body));
    for (const forbidden of ['cost_reference', 'expected_cash', 'counted_cash', 'difference', 'opening_cash']) {
      expect(keys.has(forbidden), `bootstrap must not contain ${forbidden}`).toBe(false);
    }
  });
});

import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, getDb, resetTestDb, unauthenticatedRequest } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';

function seed() {
  seedSku(getDb(), {
    skuId: 'sku-delta',
    productName: 'Produit Delta',
    variantLabel: '1 L',
    retailPrice: 10,
    stockQty: 5,
    stockCost: 4
  });
}

describe('GET /api/sync/delta', () => {
  beforeEach(() => {
    resetTestDb();
    seed();
  });

  it('requires a session', async () => {
    const res = await unauthenticatedRequest(app).get('/api/sync/delta');
    expect(res.status).toBe(401);
  });

  it('returns the full state without since and only changed rows after it', async () => {
    await request(app).post('/api/customers').send({
      name: 'Client Delta',
      type: 'RETAIL',
      wallet_balance: 5
    });
    const before = new Date(Date.now() - 1000).toISOString();
    const full = await request(app).get('/api/sync/delta');
    expect(full.status).toBe(200);
    expect(full.body.products).toHaveLength(1);
    expect(full.body.customers).toHaveLength(1);
    expect(full.body.settings.printer_width).toBe('58');

    const unchanged = await request(app).get(`/api/sync/delta?since=${encodeURIComponent(new Date(Date.now() + 60_000).toISOString())}`);
    expect(unchanged.status).toBe(200);
    expect(unchanged.body.products).toHaveLength(0);
    expect(unchanged.body.customers).toHaveLength(0);

    // Touch the SKU, customer and settings after the since cursor.
    const future = new Date(Date.now() + 5_000).toISOString();
    getDb().prepare('UPDATE skus SET updated_at = ? WHERE id = ?').run(future, 'sku-delta');
    getDb().prepare('UPDATE customers SET updated_at = ? WHERE name = ?').run(future, 'Client Delta');
    getDb().prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('shop_name', 'Delta Shop')").run();

    const changed = await request(app).get(`/api/sync/delta?since=${encodeURIComponent(before)}`);
    expect(changed.status).toBe(200);
    expect(changed.body.products.map((row: any) => row.id)).toContain('sku-delta');
    expect(changed.body.customers.map((row: any) => row.name)).toContain('Client Delta');
    expect(changed.body.settings.shop_name).toBe('Delta Shop');
  });

  it('rejects an invalid since cursor', async () => {
    const res = await request(app).get('/api/sync/delta?since=not-a-date');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_SINCE');
  });
});

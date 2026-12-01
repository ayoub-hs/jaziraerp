import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb, unauthenticatedRequest } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';

function setModules(modules: string[]): void {
  getDb()
    .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('enabled_modules', ?)")
    .run(JSON.stringify(modules));
}

describe('capability API', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('returns the resolved capability snapshot for the session', async () => {
    const res = await request(app).get('/api/capabilities');
    expect(res.status).toBe(200);
    expect(res.body.version).toBe(1);
    expect(res.body.role).toBe('ADMIN');
    expect(res.body.capabilities).toMatchObject({
      manufacturing: true,
      containers: true,
      reseller: true,
      instruments: true,
      finance: true,
      tej_withholding: true,
      online_ordering: true,
      'services.copy_tiers': true
    });
    expect(res.body.definitions).toHaveLength(10);
  });

  it('fails closed for a core-only configuration', async () => {
    setModules([]);
    const res = await request(app).get('/api/capabilities');
    expect(res.status).toBe(200);
    for (const value of Object.values(res.body.capabilities)) {
      expect(value).toBe(false);
    }
  });

  it('returns usage counts and configuration health for admins', async () => {
    const usage = await request(app).get('/api/capabilities/usage');
    expect(usage.status).toBe(200);
    expect(usage.body.rows).toHaveLength(10);
    expect(usage.body.rows.find((row: any) => row.key === 'containers')).toBeTruthy();

    const health = await request(app).get('/api/capabilities/health');
    expect(health.status).toBe(200);
    expect(['ok', 'degraded', 'blocking']).toContain(health.body.status);
    expect(health.body.checks.map((check: any) => check.id)).toEqual(
      expect.arrayContaining(['identity', 'sale_tax', 'payments', 'printer', 'cashier', 'backup'])
    );
  });

  it('flags an empty catalogue as blocking until a sellable SKU exists', async () => {
    const before = await request(app).get('/api/capabilities/health');
    const beforeCheck = before.body.checks.find((check: any) => check.id === 'catalog');
    expect(beforeCheck.status).toBe('blocking');

    seedSku(getDb(), { skuId: 'sku-health', code: 'SKU-HEALTH', skuName: 'Article santé' });

    const after = await request(app).get('/api/capabilities/health');
    const afterCheck = after.body.checks.find((check: any) => check.id === 'catalog');
    expect(afterCheck.status).toBe('ok');
    expect(afterCheck.message).toContain('1');
  });

  it('requires a session', async () => {
    const res = await unauthenticatedRequest(app).get('/api/capabilities');
    expect(res.status).toBe(401);
  });
});

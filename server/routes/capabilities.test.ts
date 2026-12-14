import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb, unauthenticatedRequest } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import fs from 'node:fs';
import Database from 'better-sqlite3';
import os from 'node:os';
import path from 'node:path';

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
    expect(res.body.profile).toMatchObject({
      pos_profile: 'STANDARD',
      catalogue_mode: 'CARDS',
      pricing_mode: 'RETAIL',
      stock_mode: 'ORIGIN',
      receipt_mode: 'THERMAL',
      activeFlags: [],
      warnings: []
    });
    expect(res.body.flag_definitions).toHaveLength(14);
    expect(res.body.flag_definitions[0]).toMatchObject({
      key: 'pos.images',
      settingKey: 'pos_flag_images',
      phase: 'P1',
      owner: 'E2'
    });
    expect(res.body.profile.flags['pos.images']).toBe(false);
  });

  it('resolves an explicitly enabled profile and flag set server-side', async () => {
    getDb().prepare(`
      INSERT OR REPLACE INTO settings (key, value) VALUES
        ('pos_profile', 'ADVANCED'),
        ('catalogue_mode', 'LIST'),
        ('pricing_mode', 'PRICE_LISTS'),
        ('stock_mode', 'LOCATIONS'),
        ('receipt_mode', 'BOTH'),
        ('pos_flag_images', '1'),
        ('pos_flag_variant_matrix', '1')
    `).run();

    const res = await request(app).get('/api/capabilities');
    expect(res.status).toBe(200);
    expect(res.body.profile).toMatchObject({
      pos_profile: 'ADVANCED',
      catalogue_mode: 'CARDS',
      pricing_mode: 'PRICE_LISTS',
      stock_mode: 'LOCATIONS',
      receipt_mode: 'BOTH',
      activeFlags: ['pos.images', 'pos.variant_matrix']
    });
    expect(res.body.profile.flags['pos.images']).toBe(true);
    expect(res.body.profile.flags['pos.serials']).toBe(false);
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

  // --- T25: external backup first-run gate + 48 h freshness warning ---

  function setSetting(key: string, value: string) {
    getDb().prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)").run(key, value);
  }

  function externalCheck(body: any) {
    return body.checks.find((check: any) => check.id === 'external_backup');
  }

  function makeExternalDir(withBackupAgeHours?: number): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-ext-backup-'));
    if (withBackupAgeHours !== undefined) {
      const file = path.join(dir, 'backup-external-20260101-000000.sqlite');
      const validDb = new Database(file);
      validDb.close();
      const past = new Date(Date.now() - withBackupAgeHours * 3600_000);
      fs.utimesSync(file, past, past);
    }
    return dir;
  }

  it('blocks first run until an external path is tested/copied or explicitly skipped (T25)', async () => {
    const health1 = await request(app).get('/api/capabilities/health');
    expect(externalCheck(health1.body)).toMatchObject({ status: 'blocking' });

    // Explicit owner skip clears the block.
    setSetting('external_backup_skipped', '1');
    const health2 = await request(app).get('/api/capabilities/health');
    expect(externalCheck(health2.body)).toMatchObject({ status: 'ok' });

    // A configured path that was never tested blocks again.
    const dir = makeExternalDir();
    setSetting('external_backup_path', dir);
    const health3 = await request(app).get('/api/capabilities/health');
    expect(externalCheck(health3.body)).toMatchObject({ status: 'blocking' });

    // A successful access test (persisted marker) downgrades to warn until a copy exists.
    const tested = await request(app).post('/api/backups/test-path').send({ path: dir });
    expect(tested.status).toBe(200);
    expect(tested.body.accessible).toBeTruthy();
    const health4 = await request(app).get('/api/capabilities/health');
    expect(externalCheck(health4.body)).toMatchObject({ status: 'warn' });

    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('warns when the last external copy is older than 48 h and is ok when fresh (T25)', async () => {
    const staleDir = makeExternalDir(49);
    setSetting('external_backup_path', staleDir);
    const stale = await request(app).get('/api/capabilities/health');
    const staleCheck = externalCheck(stale.body);
    expect(staleCheck.status).toBe('warn');
    expect(staleCheck.message).toContain('48');

    const freshDir = makeExternalDir(1);
    setSetting('external_backup_path', freshDir);
    const fresh = await request(app).get('/api/capabilities/health');
    // os.tmpdir() shares the test DB filesystem: fresh but not genuinely external.
    const freshCheck = externalCheck(fresh.body);
    expect(freshCheck.status).toBe('warn');
    expect(freshCheck.message).toContain('même système de fichiers');

    setSetting('external_backup_path', '/nonexistent/erp-backup-dir');
    const broken = await request(app).get('/api/capabilities/health');
    expect(externalCheck(broken.body)).toMatchObject({ status: 'blocking' });

    fs.rmSync(staleDir, { recursive: true, force: true });
    fs.rmSync(freshDir, { recursive: true, force: true });
  });

  it('round-trips the explicit external-backup skip through storage settings (T25)', async () => {
    const put = await request(app).put('/api/settings/storage').send({ external_backup_skipped: '1' });
    expect(put.status).toBe(200);
    expect(put.body.external_backup_skipped).toBe('1');

    const get = await request(app).get('/api/settings/storage');
    expect(get.body.external_backup_skipped).toBe('1');

    const health = await request(app).get('/api/capabilities/health');
    expect(externalCheck(health.body)).toMatchObject({ status: 'ok' });
  });

  it('blocks when the newest external copy fails SQLite integrity (T25)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-ext-corrupt-'));
    fs.writeFileSync(path.join(dir, 'backup-external-20260101-000000.sqlite'), 'ceci n’est pas une base SQLite');
    setSetting('external_backup_path', dir);

    const res = await request(app).get('/api/capabilities/health');
    const check = externalCheck(res.body);
    expect(check.status).toBe('blocking');
    expect(check.message).toContain('intégrité');

    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('is ok for a fresh valid copy on a different filesystem (T25)', async () => {
    const dir = fs.mkdtempSync('/dev/shm/erp-ext-');
    const file = path.join(dir, 'backup-external-20260101-000000.sqlite');
    const validDb = new Database(file);
    validDb.close();
    setSetting('external_backup_path', dir);

    const res = await request(app).get('/api/capabilities/health');
    expect(externalCheck(res.body)).toMatchObject({ status: 'ok' });

    fs.rmSync(dir, { recursive: true, force: true });
  });
});

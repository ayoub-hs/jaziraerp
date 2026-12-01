import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { MODULE_GATES } from '../../shared/modules.js';

function setModules(modules: string[] | null): void {
  const db = getDb();
  db.prepare("DELETE FROM settings WHERE key = 'enabled_modules'").run();
  if (modules !== null) {
    db.prepare("INSERT INTO settings (key, value) VALUES ('enabled_modules', ?)")
      .run(JSON.stringify(modules));
  }
}

describe('module guards', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('blocks manufacturing and container writes but keeps reads available', async () => {
    setModules([]);

    const cases = [
      { write: '/api/production/batches', read: '/api/production/batches' }
    ];

    for (const { write, read } of cases) {
      const blocked = await request(app).post(write).send({});
      expect(blocked.status).toBe(403);
      expect(blocked.body.code).toBe('MODULE_DISABLED');
      expect(blocked.body.module).toBe('manufacturing');

      expect((await request(app).get(read)).status).toBe(200);
    }

    const containerWrite = await request(app).post('/api/containers/types').send({});
    expect(containerWrite.status).toBe(403);
    expect(containerWrite.body.module).toBe('containers');
    expect((await request(app).get('/api/containers')).status).toBe(200);
  });

  it('allows containers when enabled without enabling manufacturing', async () => {
    setModules(['containers']);
    const res = await request(app)
      .post('/api/containers/types')
      .send({ name: 'Bouteille 1L' });
    expect(res.status).toBe(201);
  });

  it('allows manufacturing writes when enabled', async () => {
    setModules(['manufacturing']);
    const res = await request(app).post('/api/production/batches').send({});
    expect(res.status).not.toBe(403);
  });

  it('gates online ordering writes while keeping historical reads available', async () => {
    setModules([]);

    for (const path of ['/api/orders', '/api/delivery-zones']) {
      expect((await request(app).get(path)).status).toBe(200);
      expect((await request(app).post(path).send({})).status).toBe(403);
    }

    setModules(['online_ordering']);
    expect((await request(app).get('/api/orders')).status).toBe(200);
    expect((await request(app).get('/api/delivery-zones')).status).toBe(200);
  });

  it('gates paper, accounting and TEJ writes only', async () => {
    setModules([]);

    for (const path of ['/api/commercial-paper', '/api/accounting/expenses', '/api/withholding']) {
      const write = await request(app).post(path).send({});
      expect(write.status).toBe(403);
      expect(write.body.code).toBe('MODULE_DISABLED');

      expect((await request(app).get(path)).status).toBe(200);
    }
  });

  it('blocks every declared module write gate before route validation', async () => {
    setModules([]);

    for (const [module, gate] of Object.entries(MODULE_GATES)) {
      for (const routePath of gate!.paths) {
        const res = await request(app).post(routePath).send({});
        expect(res.status, `${module} ${routePath}`).toBe(403);
        expect(res.body.code, `${module} ${routePath}`).toBe('MODULE_DISABLED');
        expect(res.body.module, `${module} ${routePath}`).toBe(module);
      }
    }
  });

  it('keeps TEJ available when withholding_agent is enabled, even if the module is off', async () => {
    setModules([]);
    getDb()
      .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('withholding_agent', '1')")
      .run();

    const write = await request(app).post('/api/withholding').send({});
    expect(write.status).not.toBe(403);
  });

  it('fails closed to core-only when the setting is missing or invalid', async () => {
    setModules(null);
    expect((await request(app).post('/api/production/batches').send({})).status).toBe(403);

    setModules([]);
    getDb()
      .prepare("UPDATE settings SET value = 'not-json' WHERE key = 'enabled_modules'")
      .run();
    expect((await request(app).post('/api/production/batches').send({})).status).toBe(403);
  });

  it('gates the TEJ snapshot export as a write, not as a GET read', async () => {
    setModules([]);

    // The export snapshots a declaration and relinks certificates. It must not
    // be reachable through the WRITES gate while TEJ is disabled.
    const disabled = await request(app)
      .post('/api/withholding/export/tej-xml?year=2026&month=11');
    expect(disabled.status).toBe(403);
    expect(disabled.body.module).toBe('tej_withholding');

    // The old GET spelling must not exist as a mutation route.
    const oldGet = await request(app)
      .get('/api/withholding/export/tej-xml?year=2026&month=11');
    expect(oldGet.status).toBe(404);
  });

  it('applies the register lock to the TEJ snapshot export', async () => {
    setModules(['tej_withholding']);
    const db = getDb();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('is_auth_configured', 'true')").run();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('is_locked', 'true')").run();

    const locked = await request(app)
      .post('/api/withholding/export/tej-xml?year=2026&month=11');
    expect(locked.status).toBe(423);
  });
});

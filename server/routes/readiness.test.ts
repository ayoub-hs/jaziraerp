import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import Database from 'better-sqlite3';
import os from 'os';
import path from 'path';
import { app, request, resetTestDb, getDb } from '../../tests/testApp.js';

/**
 * The readiness probe reads the real host filesystem. Stub it so the suite is
 * deterministic on a nearly full CI/dev disk instead of asserting that this
 * machine happens to have free space.
 */
function stubDisk(freePercent: number): void {
  const blocks = 1000;
  vi.spyOn(fs as any, 'statfsSync').mockReturnValue({
    blocks,
    bsize: 4096,
    bavail: Math.round((freePercent / 100) * blocks)
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Readiness probe', () => {
  it('reports DB, backup and disk checks without exposing host paths', async () => {
    stubDisk(50);
    resetTestDb();
    const res = await request(app).get('/api/health/ready');
    expect(res.status).toBe(200);
    expect(res.body.checks.db).toBe('ok');
    expect(['ok', 'stale', 'missing', 'error']).toContain(res.body.checks.backups);
    expect(['ok', 'low', 'critical', 'unknown']).toContain(res.body.checks.disk);
    expect(['ok', 'degraded']).toContain(res.body.status);
    expect(JSON.stringify(res.body)).not.toContain('/home/');
    expect(JSON.stringify(res.body)).not.toContain(process.cwd());
  });

  it('reports the off-machine backup freshness without exposing its path', async () => {
    stubDisk(50);
    resetTestDb();
    const db = getDb();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-ready-external-'));
    try {
      db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('external_backup_path', ?)").run(dir);

      let res = await request(app).get('/api/health/ready');
      expect(res.body.checks.external_backup).toBe('missing');
      expect(JSON.stringify(res.body)).not.toContain(dir);

      const oldFile = path.join(dir, 'backup-external-2026-01-01_00-00-00.sqlite');
      new Database(oldFile).close();
      const old = new Date(Date.now() - 72 * 3_600_000);
      fs.utimesSync(oldFile, old, old);
      res = await request(app).get('/api/health/ready');
      expect(res.body.checks.external_backup).toBe('stale');

      const freshFile = path.join(dir, 'backup-external-2026-11-22_00-00-00.sqlite');
      new Database(freshFile).close();
      res = await request(app).get('/api/health/ready');
      expect(res.body.checks.external_backup).toBe('ok');
      expect(JSON.stringify(res.body)).not.toContain(dir);

      // A corrupt newest copy is an error, not merely stale (review fix 2).
      fs.writeFileSync(freshFile, 'ceci n’est pas une base SQLite');
      const now = new Date();
      fs.utimesSync(freshFile, now, now);
      res = await request(app).get('/api/health/ready');
      expect(res.body.checks.external_backup).toBe('error');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('marks the external copy disabled when no path is configured', async () => {
    stubDisk(50);
    resetTestDb();
    const res = await request(app).get('/api/health/ready');
    expect(res.body.checks.external_backup).toBe('disabled');
    expect(['ok', 'degraded']).toContain(res.body.status);
  });

  it('marks a critically full disk as down', async () => {
    stubDisk(1);
    resetTestDb();
    const res = await request(app).get('/api/health/ready');
    expect(res.status).toBe(503);
    expect(res.body.checks.disk).toBe('critical');
    expect(res.body.status).toBe('down');
  });

  it('keeps the simple health endpoint unchanged', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });
});

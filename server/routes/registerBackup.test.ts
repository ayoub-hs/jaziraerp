import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { app, request, resetTestDb, getDb } from '../../tests/testApp.js';

async function openSession(counterName = 'Countertop'): Promise<string> {
  const res = await request(app)
    .post('/api/register/open')
    .send({ counter_name: counterName, opening_cash: 50 });
  expect(res.status).toBe(201);
  return res.body.id;
}

async function closeSession(sessionId: string) {
  return request(app)
    .post('/api/register/close')
    .send({ session_id: sessionId, counted_cash: 50 });
}

describe('Z-report external backup status', () => {
  let externalDir: string;

  beforeEach(() => {
    resetTestDb();
    externalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-z-backup-'));
  });

  afterEach(() => {
    fs.rmSync(externalDir, { recursive: true, force: true });
  });

  it('copies the snapshot to the off-machine directory and reports OK', async () => {
    const db = getDb();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('auto_backup_on_z_report', '1')").run();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('external_backup_path', ?)").run(externalDir);

    const sessionId = await openSession();
    const res = await closeSession(sessionId);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('CLOSED');
    expect(res.body.external_backup.status).toBe('OK');
    expect(res.body.external_backup.filename).toMatch(/^backup-external-.*\.sqlite$/);
    expect(fs.existsSync(path.join(externalDir, res.body.external_backup.filename))).toBe(true);
    expect(JSON.stringify(res.body)).not.toContain(externalDir);
  });

  it('keeps the close successful and reports FAILED when the mount is missing', async () => {
    const missingDir = path.join(externalDir, 'not-mounted');
    const db = getDb();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('auto_backup_on_z_report', '1')").run();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('external_backup_path', ?)").run(missingDir);

    const sessionId = await openSession();
    const res = await closeSession(sessionId);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('CLOSED');
    expect(res.body.external_backup).toEqual({ status: 'FAILED' });
    expect(JSON.stringify(res.body)).not.toContain(missingDir);

    const stored: any = db.prepare('SELECT status FROM register_sessions WHERE id = ?').get(sessionId);
    expect(stored.status).toBe('CLOSED');
    expect(fs.existsSync(missingDir)).toBe(false);
  });

  it('reports DISABLED when the automatic external copy is not configured', async () => {
    const sessionId = await openSession();
    const res = await closeSession(sessionId);

    expect(res.status).toBe(200);
    expect(res.body.external_backup).toEqual({ status: 'DISABLED' });
  });
});

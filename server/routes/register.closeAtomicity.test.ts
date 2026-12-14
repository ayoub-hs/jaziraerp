import { beforeEach, describe, expect, it } from 'vitest';
import { app, request, resetTestDb, getDb } from '../../tests/testApp.js';

/**
 * T36 (audit fix 2026-12): register close and its audit entries commit
 * together. If the audit write fails, the session stays OPEN and the retry
 * closes it exactly once.
 */

describe('register close atomicity (T36)', () => {
  beforeEach(() => resetTestDb());

  it('leaves the session OPEN when the close audit write fails, then closes on retry', async () => {
    const opened = await request(app).post('/api/register/open')
      .send({ counter_name: 'Countertop', opening_cash: 100 });
    expect(opened.status).toBe(201);
    const sessionId = opened.body.id as string;

    const db = getDb();
    db.prepare('ALTER TABLE audit_log RENAME TO audit_log_hidden').run();
    let failed: any;
    try {
      failed = await request(app).post('/api/register/close')
        .send({ session_id: sessionId, counted_cash: 100 });
    } finally {
      db.prepare('ALTER TABLE audit_log_hidden RENAME TO audit_log').run();
    }
    expect(failed.status).not.toBe(200);
    const stillOpen: any = db.prepare('SELECT status FROM register_sessions WHERE id = ?').get(sessionId);
    expect(stillOpen.status).toBe('OPEN');

    const closed = await request(app).post('/api/register/close')
      .send({ session_id: sessionId, counted_cash: 100 });
    expect(closed.status).toBe(200);
    const after: any = db.prepare('SELECT status FROM register_sessions WHERE id = ?').get(sessionId);
    expect(after.status).toBe('CLOSED');
    const audits: any = db.prepare(`
      SELECT COUNT(*) AS c FROM audit_log WHERE action = 'REGISTER_SESSION_CLOSED' AND entity_id = ?
    `).get(sessionId);
    expect(audits.c).toBe(1);
  });
});

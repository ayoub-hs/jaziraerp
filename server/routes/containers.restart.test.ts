import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * T32 restart case: a process killed between claiming a request id and
 * committing its transaction leaves a stale PROCESSING row. On the next
 * boot the idempotency cleanup (server/db/index.ts) must clear claims older
 * than 10 minutes so the retry can succeed, while fresh claims survive.
 * Simulated with a throwaway database file and a fresh module registry.
 */

describe('stale idempotency claim cleanup on restart (T32)', () => {
  let dir = '';

  afterEach(() => {
    vi.resetModules();
    delete process.env.DATABASE_PATH;
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
    dir = '';
  });

  it('clears stale PROCESSING claims at boot and keeps fresh ones', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jazira-restart-'));
    const dbPath = path.join(dir, 'restart.sqlite');
    process.env.DATABASE_PATH = dbPath;

    vi.resetModules();
    const first = await import('../db/index.js');
    const db = first.getDb();
    const now = Date.now();
    const insert = db.prepare(`
      INSERT INTO processed_requests (request_id, action_type, payload_hash, status, created_at)
      VALUES (?, 'CONTAINER_TRANSACTION', 'hash', 'PROCESSING', ?)
    `);
    insert.run('stale-claim', new Date(now - 11 * 60_000).toISOString());
    insert.run('fresh-claim', new Date(now - 60_000).toISOString());
    db.close?.();

    // Simulate a restart: fresh module registry, same database file.
    vi.resetModules();
    const second = await import('../db/index.js');
    const dbAfter = second.getDb();
    const remaining = (dbAfter.prepare('SELECT request_id FROM processed_requests ORDER BY request_id').all() as any[])
      .map(row => row.request_id);
    expect(remaining).toEqual(['fresh-claim']);
  });
});

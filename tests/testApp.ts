import path from 'path';
import fs from 'fs';
import os from 'os';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import type { Database as DatabaseType } from 'better-sqlite3';
import { getDb, seedTaxDefaults } from '../server/db/index.js';
import app from '../server/index.js';
import supertest from 'supertest';
import { SHIPPED_MODULES } from '../shared/modules.js';

export const TEST_ADMIN_TOKEN = 'test-admin-session-token';
const TEST_ADMIN_TOKEN_HASH = crypto.createHash('sha256').update(TEST_ADMIN_TOKEN).digest('hex');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Resets the shared test database by dropping all tables and re-applying schema.sql.
 * Ensures an isolated, pristine state for every test case.
 */
export function resetTestDb(): DatabaseType {
  const db = getDb();
  const dbName = db.name;
  if (dbName !== ':memory:' && !dbName.startsWith(os.tmpdir())) {
    throw new Error(`Refusing to reset a non-test database: ${dbName}`);
  }
  db.pragma('foreign_keys = OFF');

  // Drop + recreate in one transaction. The schema has ~93 tables and SQLite
  // commits (and fsyncs) per DDL statement otherwise; under host I/O pressure
  // that can exceed the 10 s hook timeout even though every statement is fast.
  const reset = db.transaction(() => {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[];
    for (const table of tables) {
      db.prepare(`DROP TABLE IF EXISTS "${table.name}"`).run();
    }

    const schemaPath = path.join(__dirname, '../server/db/schema.sql');
    const schemaSql = fs.readFileSync(schemaPath, 'utf8');
    db.exec(schemaSql);
    seedTaxDefaults(db);

    // Router tests exercise every shipped module by default. Guard tests override
    // this row per case; a missing row is core-only.
    db.prepare("INSERT INTO settings (key, value) VALUES ('enabled_modules', ?)")
      .run(JSON.stringify(SHIPPED_MODULES));
    db.prepare("INSERT INTO settings (key, value) VALUES ('tax_id', '1234567R') ON CONFLICT(key) DO UPDATE SET value = '1234567R'")
      .run();

    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    db.prepare(`
      INSERT INTO auth_sessions (
        id, token_hash, cashier_id, cashier_name, role,
        created_at, last_seen_at, expires_at, revoked_at, user_agent, ip
      ) VALUES ('test-admin-session', ?, NULL, 'Test Admin', 'ADMIN', ?, ?, ?, NULL, NULL, NULL)
    `).run(TEST_ADMIN_TOKEN_HASH, now, now, expiresAt);
  });
  reset();

  db.pragma('foreign_keys = ON');

  return db;
}

export { app, getDb };

/**
 * Test requests are ADMIN by default: most router tests exercise admin writes.
 * Use `unauthenticatedRequest` to assert 401/403 behaviour.
 */
export function request(appInstance: any) {
  const agent = supertest(appInstance);
  return new Proxy(agent, {
    get(target: any, prop: string | symbol) {
      if (typeof prop === 'string' && ['get', 'post', 'put', 'patch', 'delete'].includes(prop)) {
        return (...args: any[]) =>
          target[prop](...args).set('Authorization', `Bearer ${TEST_ADMIN_TOKEN}`);
      }
      return Reflect.get(target, prop);
    }
  });
}

export const unauthenticatedRequest = supertest;

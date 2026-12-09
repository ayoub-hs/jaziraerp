import { afterEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { getDb } from './index.js';

const tempFiles: string[] = [];

function tempDbFile(): string {
  const file = path.join(
    os.tmpdir(),
    `erp-role-migration-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`
  );
  tempFiles.push(file);
  return file;
}

function createLegacyDatabase(file: string): void {
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE cashiers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      pin TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('CASHIER', 'ADMIN')),
      shift_start_time TEXT,
      shift_end_time TEXT,
      auto_shift INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
      created_at TEXT NOT NULL
    );

    CREATE TABLE auth_sessions (
      id TEXT PRIMARY KEY,
      token_hash TEXT UNIQUE NOT NULL,
      cashier_id TEXT,
      cashier_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('ADMIN', 'CASHIER')),
      created_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      user_agent TEXT,
      ip TEXT
    );

    CREATE INDEX idx_auth_sessions_token ON auth_sessions(token_hash);
    CREATE INDEX idx_auth_sessions_expiry ON auth_sessions(expires_at);

    CREATE TABLE device_tokens (
      id TEXT PRIMARY KEY,
      token_hash TEXT UNIQUE NOT NULL,
      cashier_id TEXT NOT NULL REFERENCES cashiers(id),
      device_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      revoked_at TEXT
    );

    INSERT INTO cashiers (id, name, pin, role, active, created_at)
    VALUES ('legacy-admin', 'Ancien Admin', 'hash', 'ADMIN', 1, '2026-01-01T00:00:00.000Z');

    INSERT INTO cashiers (id, name, pin, role, active, created_at)
    VALUES ('legacy-cashier', 'Ancien Caissier', 'hash', 'CASHIER', 1, '2026-01-01T00:00:00.000Z');

    INSERT INTO auth_sessions (
      id, token_hash, cashier_id, cashier_name, role,
      created_at, last_seen_at, expires_at, revoked_at
    ) VALUES (
      'legacy-session', 'legacy-token-hash', 'legacy-cashier', 'Ancien Caissier', 'CASHIER',
      '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z', NULL
    );

    INSERT INTO device_tokens (
      id, token_hash, cashier_id, device_id, created_at, last_seen_at, expires_at, revoked_at
    ) VALUES (
      'legacy-device', 'legacy-device-hash', 'legacy-cashier', 'DEV-LEGACY',
      '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z', NULL
    );
  `);
  db.close();
}

afterEach(() => {
  for (const file of tempFiles.splice(0)) {
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        fs.rmSync(`${file}${suffix}`, { force: true });
      } catch {
        // Best effort cleanup.
      }
    }
  }
});

describe('MANAGER role migration', () => {  it('rebuilds the old CHECK constraints, preserves rows and accepts MANAGER', () => {
    const file = tempDbFile();
    createLegacyDatabase(file);

    const db = getDb(file);
    try {
      const count = (table: string): number =>
        Number((db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as any).c);
      expect(count('cashiers')).toBe(2);
      expect(count('auth_sessions')).toBe(1);
      expect(count('device_tokens')).toBe(1);

      const cashierSql = String(
        (db.prepare("SELECT sql FROM sqlite_master WHERE name = 'cashiers'").get() as any).sql
      );
      const sessionSql = String(
        (db.prepare("SELECT sql FROM sqlite_master WHERE name = 'auth_sessions'").get() as any).sql
      );
      expect(cashierSql).toContain('MANAGER');
      expect(sessionSql).toContain('MANAGER');

      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO cashiers (id, name, pin, role, active, created_at)
        VALUES ('new-manager', 'Responsable', 'hash', 'MANAGER', 1, ?)
      `).run(now);
      db.prepare(`
        INSERT INTO auth_sessions (
          id, token_hash, cashier_id, cashier_name, role,
          created_at, last_seen_at, expires_at, revoked_at
        ) VALUES ('manager-session', 'manager-token', 'new-manager', 'Responsable', 'MANAGER', ?, ?, ?, NULL)
      `).run(now, now, '2099-01-01T00:00:00.000Z');

      expect((db.prepare('SELECT role FROM cashiers WHERE id = ?').get('new-manager') as any).role)
        .toBe('MANAGER');
      expect((db.prepare('SELECT role FROM auth_sessions WHERE id = ?').get('manager-session') as any).role)
        .toBe('MANAGER');

      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);

      const indexes = (db.prepare("PRAGMA index_list('auth_sessions')").all() as any[])
        .map(row => row.name);
      expect(indexes).toEqual(expect.arrayContaining(['idx_auth_sessions_token', 'idx_auth_sessions_expiry']));
    } finally {
      db.close();
    }
  });

  it('is idempotent: a second open leaves the MANAGER-capable schema untouched', () => {
    const file = tempDbFile();
    createLegacyDatabase(file);

    const first = getDb(file);
    first.close();

    const second = getDb(file);
    try {
      const cashierSql = String(
        (second.prepare("SELECT sql FROM sqlite_master WHERE name = 'cashiers'").get() as any).sql
      );
      expect(cashierSql).toContain('MANAGER');
      expect(typeof (second.prepare('SELECT COUNT(*) AS c FROM cashiers').get() as any).c).toBe('number');
    } finally {
      second.close();
    }
  });

  it('widens stock location types and preserves the seeded location', () => {
    const file = tempDbFile();
    const legacy = new Database(file);
    legacy.exec(`
      CREATE TABLE stock_locations (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        type TEXT NOT NULL DEFAULT 'STORE' CHECK (type IN ('STORE', 'WAREHOUSE', 'SHELF', 'PRODUCTION')),
        parent_id TEXT REFERENCES stock_locations(id) ON DELETE SET NULL,
        active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
        created_at TEXT NOT NULL
      );
      INSERT INTO stock_locations (id, name, type, parent_id, active, created_at)
      VALUES ('loc-main', 'Magasin', 'STORE', NULL, 1, '2026-01-01T00:00:00.000Z');
      INSERT INTO stock_locations (id, name, type, parent_id, active, created_at)
      VALUES ('loc-warehouse', 'Dépôt', 'WAREHOUSE', NULL, 1, '2026-01-01T00:00:00.000Z');
    `);
    legacy.close();

    const db = getDb(file);
    try {
      const sql = String(
        (db.prepare("SELECT sql FROM sqlite_master WHERE name = 'stock_locations'").get() as any).sql
      );
      expect(sql).toContain('VAN');
      expect((db.prepare("SELECT COUNT(*) AS c FROM stock_locations WHERE id IN ('loc-main', 'loc-warehouse')").get() as any).c)
        .toBe(2);

      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO stock_locations (id, name, type, parent_id, active, created_at)
        VALUES ('loc-van', 'Camion 1', 'VAN', NULL, 1, ?)
      `).run(now);
      expect((db.prepare("SELECT type FROM stock_locations WHERE id = 'loc-van'").get() as any).type).toBe('VAN');
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });
});

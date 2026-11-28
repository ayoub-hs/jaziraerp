import { describe, it, expect, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { getDb, cleanupOldSettings, disableSeededCashiers } from './index.js';
import { hashPin } from '../services/cashierPin.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

describe('DB boot reconciliation of duplicate OPEN sessions', () => {
  const tmpFiles: string[] = [];
  afterEach(() => {
    for (const f of tmpFiles) {
      try {
        fs.unlinkSync(f);
      } catch {}
    }
    tmpFiles.length = 0;
  });

  it('boots a DB with two OPEN sessions on one counter into one OPEN session plus the index', () => {
    const tmp = path.join(os.tmpdir(), `erp-boot-dedupe-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`);
    tmpFiles.push(tmp);

    // Seed a legacy DB: raw schema (no partial index) + two OPEN same-counter sessions.
    const seed = new Database(tmp);
    seed.pragma('journal_mode = WAL');
    seed.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
    const insert = seed.prepare(`
      INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, status, notes)
      VALUES (?, ?, ?, ?, ?, 'OPEN', '')
    `);
    insert.run('old-open', 'SES-OLD', 'Countertop', '2026-01-01T08:00:00.000Z', 100);
    insert.run('new-open', 'SES-NEW', 'Countertop', '2026-01-02T08:00:00.000Z', 50);
    seed.close();

    // Boot: runs init (dedupe in tx + guarded partial index creation).
    const db = getDb(tmp);

    const openRows: any[] = db
      .prepare("SELECT id FROM register_sessions WHERE counter_name = ? AND status = 'OPEN'")
      .all('Countertop');
    expect(openRows.map(r => r.id)).toEqual(['new-open']);

    const closed: any = db.prepare('SELECT status, notes FROM register_sessions WHERE id = ?').get('old-open');
    expect(closed.status).toBe('CLOSED');
    expect(closed.notes).toBe('auto-closed duplicate');

    const idx: any = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_one_open_session_per_counter'")
      .get();
    expect(idx?.name).toBe('idx_one_open_session_per_counter');

    db.close();
  });

  it('disables only the historical seeded cashiers on upgrade', () => {
    const memoryDb = new Database(':memory:');
    memoryDb.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
    const now = new Date().toISOString();
    const insert = memoryDb.prepare(`
      INSERT INTO cashiers (id, name, pin, role, active, created_at)
      VALUES (?, ?, ?, ?, 1, ?)
    `);
    insert.run('cashier-admin', 'Administrateur', hashPin('0000'), 'ADMIN', now);
    insert.run('cashier-1', 'Caissier Principal', hashPin('1234'), 'CASHIER', now);
    insert.run('cashier-changed', 'Administrateur', hashPin('9876'), 'ADMIN', now);

    disableSeededCashiers(memoryDb);

    expect(memoryDb.prepare("SELECT active, pin FROM cashiers WHERE id = 'cashier-admin'").get())
      .toEqual({ active: 0, pin: '' });
    expect(memoryDb.prepare("SELECT active, pin FROM cashiers WHERE id = 'cashier-1'").get())
      .toEqual({ active: 0, pin: '' });
    expect(memoryDb.prepare("SELECT active FROM cashiers WHERE id = 'cashier-changed'").get())
      .toEqual({ active: 1 });
    expect((memoryDb.prepare("SELECT value FROM settings WHERE key = 'seeded_cashiers_disabled_2026_11'").get() as any).value)
      .toBe('1');

    // A second boot must not touch a cashier whose PIN was changed after the
    // migration marker.
    memoryDb.prepare("UPDATE cashiers SET active = 1, pin = ? WHERE id = 'cashier-admin'").run(hashPin('0000'));
    disableSeededCashiers(memoryDb);
    expect(memoryDb.prepare("SELECT active FROM cashiers WHERE id = 'cashier-admin'").get())
      .toEqual({ active: 1 });

    memoryDb.close();
  });

  it('clears a legacy configured_hash instead of installing known dev credentials', () => {
    const memoryDb = new Database(':memory:');
    memoryDb.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
    memoryDb.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('pin_hash', 'configured_hash')").run();
    memoryDb.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('master_password_hash', 'legacy-placeholder')").run();
    memoryDb.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('is_auth_configured', 'true')").run();
    memoryDb.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('is_locked', 'false')").run();

    cleanupOldSettings(memoryDb);

    expect(memoryDb.prepare("SELECT value FROM settings WHERE key = 'pin_hash'").get()).toBeUndefined();
    expect(memoryDb.prepare("SELECT value FROM settings WHERE key = 'master_password_hash'").get()).toBeUndefined();
    expect((memoryDb.prepare("SELECT value FROM settings WHERE key = 'is_auth_configured'").get() as any).value).toBe('false');
    expect((memoryDb.prepare("SELECT value FROM settings WHERE key = 'is_locked'").get() as any).value).toBe('true');

    memoryDb.close();
  });

  it('preserves a valid configured PIN hash', () => {
    const memoryDb = new Database(':memory:');
    memoryDb.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
    const validHash = 'a'.repeat(128);
    memoryDb.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('pin_hash', ?)").run(validHash);
    memoryDb.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('is_auth_configured', 'true')").run();

    cleanupOldSettings(memoryDb);

    expect((memoryDb.prepare("SELECT value FROM settings WHERE key = 'pin_hash'").get() as any).value).toBe(validHash);
    expect((memoryDb.prepare("SELECT value FROM settings WHERE key = 'is_auth_configured'").get() as any).value).toBe('true');

    memoryDb.close();
  });
});

describe('SQLite durability and read tuning (WP9E6)', () => {
  it('pins synchronous=FULL, a 32 MB cache and a 256 MB mmap window per connection', () => {
    const db = getDb();
    expect(String(db.pragma('journal_mode', { simple: true })).toLowerCase()).toBe('wal');
    // SQLite: 0=OFF, 1=NORMAL, 2=FULL, 3=EXTRA.
    expect(Number(db.pragma('synchronous', { simple: true }))).toBe(2);
    expect(Number(db.pragma('cache_size', { simple: true }))).toBe(-32000);
    expect(Number(db.pragma('mmap_size', { simple: true }))).toBe(268435456);
    expect(Number(db.pragma('foreign_keys', { simple: true }))).toBe(1);
    expect(Number(db.pragma('busy_timeout', { simple: true }))).toBe(10000);
  });
});

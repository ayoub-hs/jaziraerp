import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database, { Database as DatabaseType } from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import { seed } from '../scripts/seed.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

describe('Database Seeder (scripts/seed.ts)', () => {
  let tempDbPath: string;

  beforeEach(() => {
    tempDbPath = path.join(os.tmpdir(), `test-seed-${Date.now()}-${Math.random().toString(36).substring(7)}.sqlite`);
    const db = new Database(tempDbPath);
    const schemaSql = fs.readFileSync(path.join(__dirname, '../server/db/schema.sql'), 'utf8');
    db.exec(schemaSql);
    // Insert mock auth settings
    db.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('pin_hash', 'keep_this_hash'), ('is_locked', 'false')`).run();
    db.close();
  });

  afterEach(() => {
    try { fs.unlinkSync(tempDbPath); } catch {}
    try { fs.unlinkSync(`${tempDbPath}-wal`); } catch {}
    try { fs.unlinkSync(`${tempDbPath}-shm`); } catch {}
  });

  it('populates initial realistic seed entities', () => {
    seed(tempDbPath);

    const db = new Database(tempDbPath);
    const prodCount = (db.prepare('SELECT COUNT(*) as count FROM products').get() as any).count;
    const custCount = (db.prepare('SELECT COUNT(*) as count FROM customers').get() as any).count;
    const zoneCount = (db.prepare('SELECT COUNT(*) as count FROM delivery_zones').get() as any).count;
    const orderCount = (db.prepare('SELECT COUNT(*) as count FROM client_orders').get() as any).count;
    const containerCount = (db.prepare('SELECT COUNT(*) as count FROM container_types').get() as any).count;
    const rawCount = (db.prepare("SELECT COUNT(*) as count FROM products WHERE stock_role = 'RAW_MATERIAL'").get() as any).count;

    // The realistic seed includes the variable demo product added in ff99870
    // (54 product models), not the earlier 53.
    expect(prodCount).toBe(54);
    expect(custCount).toBe(8);
    expect(zoneCount).toBe(6);
    expect(orderCount).toBe(4);
    expect(containerCount).toBe(4);
    expect(rawCount).toBe(9);

    // Verify auth settings were preserved
    const pin = (db.prepare("SELECT value FROM settings WHERE key = 'pin_hash'").get() as any).value;
    expect(pin).toBe('keep_this_hash');

    db.close();
  });

  it('is completely idempotent when run multiple times', () => {
    seed(tempDbPath);
    expect(() => seed(tempDbPath)).not.toThrow();

    const db = new Database(tempDbPath);
    const prodCount = (db.prepare('SELECT COUNT(*) as count FROM products').get() as any).count;
    const orderCount = (db.prepare('SELECT COUNT(*) as count FROM client_orders').get() as any).count;
    expect(prodCount).toBe(54);
    expect(orderCount).toBe(4);
    db.close();
  });
});

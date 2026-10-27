import { describe, it, expect } from 'vitest';
import Database from 'better-sqlite3';
import { seedDevDatabase } from '../scripts/seed_dev.js';
import fs from 'fs';

describe('Database Dev Seeding', () => {
  const testDbPath = '/tmp/erp-seed-test.sqlite';

  it('seeds a fresh database and allows re-seeding without foreign key errors', () => {
    if (fs.existsSync(testDbPath)) {
      fs.unlinkSync(testDbPath);
    }

    // 1. Initial seed
    expect(() => seedDevDatabase(testDbPath)).not.toThrow();

    const db = new Database(testDbPath);
    const productCount = db.prepare('SELECT COUNT(*) as count FROM products').get() as { count: number };
    expect(productCount.count).toBeGreaterThanOrEqual(40);
    db.close();

    // 2. Re-seeding over existing populated database (should be idempotent and not trigger FK constraint error)
    expect(() => seedDevDatabase(testDbPath)).not.toThrow();

    const db2 = new Database(testDbPath);
    const productCountAfter = db2.prepare('SELECT COUNT(*) as count FROM products').get() as { count: number };
    expect(productCountAfter.count).toBe(productCount.count);
    db2.close();

    if (fs.existsSync(testDbPath)) {
      fs.unlinkSync(testDbPath);
    }
  });
});

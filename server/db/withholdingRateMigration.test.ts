import { afterAll, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { getDb } from './index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jazira-rate-migration-'));
const dbPath = path.join(tempDir, 'old.sqlite');

afterAll(() => {
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe('withholding rate CHECK migration', () => {
  it('rebuilds an old 1.5%-only table, preserves rows and accepts 1 %, 0.5 % and 3 %', () => {
    const schema = fs
      .readFileSync(path.join(__dirname, '../db/schema.sql'), 'utf8')
      .replace(
        'rate_percent IN (0, 0.5, 1, 1.5, 3, 5, 10, 15)',
        'rate_percent IN (1.5, 5, 10, 15)'
      );

    const old = new Database(dbPath);
    old.pragma('foreign_keys = ON');
    old.exec(schema);
    old.prepare(`
      INSERT INTO withholding_certificates (
        id, certificate_number, direction, party_type, party_name,
        operation_date, gross_amount, rate_percent, withheld_amount,
        net_amount, amount_words, status, created_at, updated_at
      ) VALUES (
        'old-cert', 'CRS-OLD-1', 'ISSUED', 'SUPPLIER', 'Ancien Fournisseur',
        '2026-01-15', 1000, 1.5, 15, 985, 'quinze dinars', 'VALIDATED',
        '2026-01-15T00:00:00.000Z', '2026-01-15T00:00:00.000Z'
      )
    `).run();
    old.close();

    const migrated = getDb(dbPath);
    try {
      const preserved: any = migrated
        .prepare("SELECT rate_percent, party_name FROM withholding_certificates WHERE id = 'old-cert'")
        .get();
      expect(preserved).toMatchObject({ rate_percent: 1.5, party_name: 'Ancien Fournisseur' });

      const tableSql: any = migrated
        .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='withholding_certificates'")
        .get();
      expect(String(tableSql.sql)).toContain('rate_percent IN (0, 0.5, 1, 1.5, 3, 5, 10, 15)');

      expect(() => {
        const insert = migrated.prepare(`
          INSERT INTO withholding_certificates (
            id, certificate_number, direction, party_type, party_name,
            operation_date, gross_amount, rate_percent, withheld_amount,
            net_amount, amount_words, status, created_at, updated_at
          ) VALUES (?, ?, 'ISSUED', 'SUPPLIER', ?, '2026-11-04', 1000, ?, ?, ?, 'montant', 'VALIDATED', '2026-11-04T00:00:00.000Z', '2026-11-04T00:00:00.000Z')
        `);
        insert.run('new-cert-1', 'CRS-NEW-1', 'Fournisseur 1%', 1, 10, 990);
        insert.run('new-cert-05', 'CRS-NEW-05', 'Fournisseur 0,5%', 0.5, 5, 995);
        insert.run('new-cert-0', 'CRS-NEW-0', 'Fournisseur exonéré', 0, 0, 1000);
        insert.run('new-cert-3', 'CRS-NEW-3', 'Fournisseur honoraires 3%', 3, 30, 970);
      }).not.toThrow();
    } finally {
      migrated.close();
    }
  });
});

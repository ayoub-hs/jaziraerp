/**
 * Full backup -> mutate -> restore drill on a throwaway database.
 *
 * Usage: npm run ops:restore-drill
 *
 * It never touches the live database. Exit code 1 means restore is not safe.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { getDb, closeDb } from '../server/db/index.js';
import { BackupService } from '../server/services/backupService.js';

async function main(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jazira-restore-drill-'));
  const backupDir = path.join(root, 'backups');
  fs.mkdirSync(backupDir, { recursive: true });
  const dbPath = path.join(root, 'drill.sqlite');
  process.env.DATABASE_PATH = dbPath;

  const db = getDb();
  const now = new Date().toISOString();
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('drill_marker', 'ORIGINAL')").run();
  db.prepare(`
    INSERT INTO suppliers (id, name, active, created_at, updated_at)
    VALUES ('drill-supplier', 'Fournisseur Drill', 1, ?, ?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO products (id, name, stock_quantity, low_stock_threshold, cost_reference, retail_price, wholesale_price, active, created_at, updated_at)
    VALUES ('drill-product', 'Produit Drill', 7, 0, 1, 2, 2, 1, ?, ?)
  `).run(now, now);

  const service = new BackupService(backupDir);
  const backup = await service.createBackup();
  db.prepare("UPDATE settings SET value = 'MUTATED' WHERE key = 'drill_marker'").run();
  db.prepare("DELETE FROM products WHERE id = 'drill-product'").run();

  const restored = await service.restoreBackup({ filename: backup.filename });
  const reopened = getDb();
  const marker = reopened.prepare("SELECT value FROM settings WHERE key = 'drill_marker'").get() as any;
  const product = reopened.prepare("SELECT id, stock_quantity FROM products WHERE id = 'drill-product'").get() as any;
  const supplier = reopened.prepare("SELECT id FROM suppliers WHERE id = 'drill-supplier'").get() as any;
  const integrity = reopened.prepare('PRAGMA integrity_check').all() as any[];

  const checks = {
    backup_created: Boolean(backup.filename),
    restore_success: restored.success,
    marker_restored: marker?.value === 'ORIGINAL',
    product_restored: Number(product?.stock_quantity) === 7,
    supplier_restored: Boolean(supplier),
    integrity_ok: integrity.every(row => String((row as any).integrity_check ?? row).toLowerCase() === 'ok')
  };

  console.log('Restore drill:', checks);
  const failed = Object.entries(checks).filter(([, ok]) => !ok);
  closeDb();
  fs.rmSync(root, { recursive: true, force: true });
  if (failed.length > 0) {
    console.error('Restore drill failed:', failed.map(([name]) => name).join(', '));
    process.exit(1);
  }
  console.log('Restore drill passed.');
}

main().catch(err => {
  console.error('Restore drill crashed:', err);
  try { closeDb(); } catch {}
  process.exit(1);
});

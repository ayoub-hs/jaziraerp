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
    INSERT INTO products (id, name, item_type, stock_role, active, created_at, updated_at)
    VALUES ('drill-product', 'Produit Drill', 'SIMPLE', 'GOODS', 1, ?, ?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO skus (
      id, product_id, code, name, variant_key, base_uom, quantity_precision,
      retail_price, wholesale_price, cost_reference, track_stock, is_sellable,
      stock_policy, active, created_at, updated_at
    ) VALUES ('drill-sku', 'drill-product', 'DRILL-SKU', 'Produit Drill', 'default', 'pc', 0,
      2, 2, 1, 1, 1, 'ALLOW_NEGATIVE', 1, ?, ?)
  `).run(now, now);

  const service = new BackupService(backupDir);
  const backup = await service.createBackup();
  db.prepare("UPDATE settings SET value = 'MUTATED' WHERE key = 'drill_marker'").run();
  db.prepare("DELETE FROM skus WHERE id = 'drill-sku'").run();
  db.prepare("DELETE FROM products WHERE id = 'drill-product'").run();

  const restored = await service.restoreBackup({ filename: backup.filename });
  const reopened = getDb();
  const marker = reopened.prepare("SELECT value FROM settings WHERE key = 'drill_marker'").get() as any;
  const sku = reopened.prepare("SELECT id FROM skus WHERE id = 'drill-sku'").get() as any;
  const supplier = reopened.prepare("SELECT id FROM suppliers WHERE id = 'drill-supplier'").get() as any;
  const integrity = reopened.prepare('PRAGMA integrity_check').all() as any[];

  const checks = {
    backup_created: Boolean(backup.filename),
    restore_success: restored.success,
    marker_restored: marker?.value === 'ORIGINAL',
    sku_restored: Boolean(sku),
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

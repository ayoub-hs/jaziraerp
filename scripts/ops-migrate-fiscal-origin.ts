/**
 * Fiscal-origin migration (stock facturé / stock libre).
 *
 * The application already applies this migration idempotently at boot
 * (`server/db/index.ts`). This script is the operator-facing dry-run/apply tool
 * for a copied database, before the owner flips `fiscal_origin_mode=ENABLED`.
 *
 * Usage:
 *   DATABASE_PATH=/path/to/copy.sqlite npx tsx scripts/ops-migrate-fiscal-origin.ts
 *   DATABASE_PATH=/path/to/copy.sqlite npx tsx scripts/ops-migrate-fiscal-origin.ts --apply
 *
 * Dry-run is the default. It never opens the live `data/erp.sqlite` unless that
 * path is explicitly passed; take a backup and run ops:preflight first.
 */
import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';

const dbPath = process.env.DATABASE_PATH || path.join(process.cwd(), 'data/erp.sqlite');
const apply = process.argv.includes('--apply');

if (!fs.existsSync(dbPath)) {
  console.error(`[fiscal-origin] Database not found: ${dbPath}`);
  process.exit(1);
}

const db = new Database(dbPath, { readonly: !apply });
db.pragma('foreign_keys = ON');

function hasColumn(table: string, column: string): boolean {
  try {
    return (db.prepare(`PRAGMA table_info(${table})`).all() as any[]).some(row => row.name === column);
  } catch {
    return false;
  }
}

const checks = [
  ['purchases', 'has_invoice', 'INTEGER NOT NULL DEFAULT 1'],
  ['purchase_returns', 'is_fiscal', 'INTEGER NOT NULL DEFAULT 1'],
  ['stock_moves', 'stock_origin', "TEXT NOT NULL DEFAULT 'INVOICE'"],
  ['stock_changes', 'origin', "TEXT NOT NULL DEFAULT 'INVOICE'"],
  ['sale_items', 'invoice_qty', 'REAL NOT NULL DEFAULT 0'],
  ['sale_items', 'libre_qty', 'REAL NOT NULL DEFAULT 0'],
  ['sale_items', 'invoiced_qty', 'REAL NOT NULL DEFAULT 0'],
  ['sale_items', 'invoice_qty_returned', 'REAL NOT NULL DEFAULT 0'],
  ['sale_items', 'invoiced_qty_returned', 'REAL NOT NULL DEFAULT 0'],
  ['sale_items', 'invoice_qty_base', 'REAL NOT NULL DEFAULT 0'],
  ['sale_items', 'libre_qty_base', 'REAL NOT NULL DEFAULT 0'],
  ['inventory_adjustments', 'stock_origin', "TEXT NOT NULL DEFAULT 'INVOICE'"],
  ['refunds', 'fiscal_invoice_id', 'TEXT'],
  ['refunds', 'fiscal_refunded_ht', 'REAL NOT NULL DEFAULT 0'],
  ['refunds', 'fiscal_refunded_tva', 'REAL NOT NULL DEFAULT 0'],
  ['refunds', 'fiscal_refunded_fodec', 'REAL NOT NULL DEFAULT 0'],
  ['refunds', 'fiscal_vat_retention_reversed', 'REAL NOT NULL DEFAULT 0'],
  ['refund_items', 'invoiced_qty', 'REAL NOT NULL DEFAULT 0'],
  ['refund_items', 'invoice_origin_qty', 'REAL NOT NULL DEFAULT 0'],
  ['credit_notes', 'fiscal_invoice_id', 'TEXT']
] as const;

const missing = checks.filter(([table, column]) => !hasColumn(table, column));

const stockLevels = db.prepare(`
  SELECT COUNT(*) AS rows, COALESCE(ROUND(SUM(qty), 3), 0) AS qty, COALESCE(ROUND(SUM(value), 3), 0) AS value
  FROM stock_levels
`).get() as any;
const originLevels = (() => {
  try {
    return db.prepare(`
      SELECT COUNT(*) AS rows, COALESCE(ROUND(SUM(qty), 3), 0) AS qty, COALESCE(ROUND(SUM(value), 3), 0) AS value
      FROM stock_origin_levels
    `).get() as any;
  } catch {
    return { rows: 0, qty: 0, value: 0 };
  }
})();

console.log(`[fiscal-origin] Database: ${dbPath}`);
console.log(`[fiscal-origin] Mode: ${apply ? 'APPLY' : 'DRY-RUN (pass --apply to write)'}`);
console.log(`[fiscal-origin] Missing columns: ${missing.length === 0 ? 'none' : missing.map(([t, c]) => `${t}.${c}`).join(', ')}`);
console.log(`[fiscal-origin] Total stock: ${stockLevels.rows} row(s), qty ${stockLevels.qty}, value ${stockLevels.value}`);
console.log(`[fiscal-origin] Origin stock: ${originLevels.rows} row(s), qty ${originLevels.qty}, value ${originLevels.value}`);

if (!apply) {
  const currentMode = db.prepare("SELECT value FROM settings WHERE key = 'fiscal_origin_mode'").get() as any;
  console.log(`[fiscal-origin] fiscal_origin_mode: ${currentMode?.value || '(missing → LEGACY)'}`);
  console.log('[fiscal-origin] Dry-run complete. Back up, run npm run ops:preflight, then re-run with --apply.');
  db.close();
  process.exit(0);
}

const tx = db.transaction(() => {
  for (const [table, column, definition] of missing) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS stock_origin_levels (
      sku_id TEXT NOT NULL REFERENCES skus(id) ON DELETE CASCADE,
      location_id TEXT NOT NULL REFERENCES stock_locations(id) ON DELETE CASCADE,
      lot_id TEXT NOT NULL REFERENCES lots(id) ON DELETE CASCADE,
      origin TEXT NOT NULL CHECK (origin IN ('INVOICE', 'NO_INVOICE')),
      qty REAL NOT NULL DEFAULT 0,
      value REAL NOT NULL DEFAULT 0,
      last_move_id TEXT REFERENCES stock_moves(id) ON DELETE SET NULL,
      PRIMARY KEY (sku_id, location_id, lot_id, origin)
    );
    CREATE INDEX IF NOT EXISTS idx_stock_origin_sku ON stock_origin_levels(sku_id, origin);
  `);
  db.prepare(`
    INSERT OR IGNORE INTO stock_origin_levels
      (sku_id, location_id, lot_id, origin, qty, value, last_move_id)
    SELECT sku_id, location_id, lot_id, 'INVOICE', qty, value, last_move_id
    FROM stock_levels
  `).run();
  db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('fiscal_origin_mode', 'LEGACY')").run();
  db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('comptoir_stock_priority', 'LIBRE')").run();
  db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('deferred_invoice_timbre', '1')").run();
  db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('deferred_invoice_require_customer', '0')").run();
  db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('comptoir_vat_treatment', 'DEFERRED')").run();
  db.prepare(`
    UPDATE sale_items
    SET invoice_qty = quantity, invoice_qty_base = base_stock_deducted
    WHERE invoice_qty = 0 AND libre_qty = 0 AND quantity > 0
  `).run();
});
tx();

const after: any = db.prepare(`
  SELECT COALESCE(ROUND(SUM(qty), 3), 0) AS qty, COALESCE(ROUND(SUM(value), 3), 0) AS value
  FROM stock_origin_levels WHERE origin = 'INVOICE'
`).get();
const total: any = db.prepare('SELECT COALESCE(ROUND(SUM(qty), 3), 0) AS qty FROM stock_levels').get();
console.log(`[fiscal-origin] Applied. INVOICE pool qty ${after.qty} value ${after.value}; total qty ${total.qty}.`);
if (Math.abs(Number(after.qty) - Number(total.qty)) > 0.001) {
  console.error('[fiscal-origin] WARNING: origin pool sum differs from stock_levels. Investigate before ENABLED.');
  process.exitCode = 2;
}
db.close();

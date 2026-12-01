import Database from 'better-sqlite3';
import { seedDevDatabase } from './seed_dev.js';
import { recordStockMove } from '../server/services/stockLedgerService.js';

/**
 * Deterministic E2E seed. Reuses the dev catalogue, then patches the shop
 * profile so TEJ and the full module set are available.
 */
export function seedE2eDatabase(targetDbPath?: string): string {
  const dbPath = targetDbPath || process.env.DATABASE_PATH || '/tmp/jazira-e2e.sqlite';
  seedDevDatabase(dbPath);

  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  const set = db.prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);
  set.run('tax_id', '1234567R');
  set.run('taxpayer_category', 'PM');
  set.run('shop_address', 'Tunis');
  set.run('shop_phone', '+216 71 000 000');
  set.run('enabled_modules', JSON.stringify([
    'manufacturing',
    'containers',
    'management_reporting',
    'commercial_paper',
    'online_ordering',
    'tej_withholding',
    'reseller'
  ]));
  set.run('fiscal_origin_mode', 'LEGACY');
  set.run('comptoir_stock_priority', 'LIBRE');
  set.run('deferred_invoice_timbre', '1');
  set.run('deferred_invoice_require_customer', '0');

  // A known stock-libre pool for the POS split/deferred E2E flow.
  recordStockMove(db, {
    skuId: 'prod-02',
    qtyBase: 20,
    unitCost: 3.1,
    moveType: 'OPENING',
    sourceType: 'E2E_SEED',
    stockOrigin: 'NO_INVOICE',
    idempotencyKey: 'seed-e2e:opening:libre:prod-02'
  });
  db.close();
  console.log(`[E2E Seed] Ready at ${dbPath}`);
  return dbPath;
}

if (process.argv[1] && process.argv[1].endsWith('seed_e2e.ts')) {
  seedE2eDatabase();
}

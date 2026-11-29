/**
 * WP9E6 pilot check — SQLite durability cost on the shop machine.
 *
 *   npm run test:sqlite:durability
 *
 * Runs 100 real `createSale()` commits with `synchronous=NORMAL` and 100 with
 * `synchronous=FULL` against a throwaway temp database, then prints the average
 * per sale. Run this once on the actual counter machine (SD card / old HDD)
 * before the pilot; the sandbox numbers are not the shop's disk.
 *
 * Never opens data/erp.sqlite.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { performance } from 'perf_hooks';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jazira-durability-'));
const dbPath = path.join(root, 'bench.sqlite');
process.env.DATABASE_PATH = dbPath;
process.env.NODE_ENV = 'test';
process.env.HARDWARE_DISABLED = '1';

const { resetTestDb, app, request } = await import('../tests/testApp.js');
const { seedSku } = await import('../tests/fixtures/catalogV2.js');
const { createSale } = await import('../server/services/saleService.js');

const db = resetTestDb();
seedSku(db, {
  skuId: 'durability-sku',
  productName: 'Durability bench',
  retailPrice: 10,
  stockQty: 1_000_000,
  stockCost: 5
});
const session = await request(app).post('/api/register/open').send({
  counter_name: 'Durability bench',
  opening_cash: 0
});
if (session.status !== 201) throw new Error(`register open: ${session.status}`);

function configure(synchronous: 'NORMAL' | 'FULL') {
  db.pragma(`synchronous = ${synchronous}`);
  db.pragma('cache_size = -32000');
  db.pragma('mmap_size = 268435456');
  return {
    synchronous: Number(db.pragma('synchronous', { simple: true })),
    journal: String(db.pragma('journal_mode', { simple: true }))
  };
}

let batch = 0;
function run(label: 'NORMAL' | 'FULL', count = 100) {
  const settings = configure(label);
  const prefix = `durability-${label}-${batch++}-`;
  const started = performance.now();
  for (let index = 0; index < count; index += 1) {
    createSale(db, {
      session_id: session.body.id,
      items: [{ sku_id: 'durability-sku', quantity: 1, unit_price: 10 }],
      cash_paid: 10,
      client_request_id: `${prefix}${index}`
    });
  }
  const elapsed = performance.now() - started;
  return {
    label,
    settings,
    count,
    total_ms: Math.round(elapsed),
    per_sale_ms: Number((elapsed / count).toFixed(2))
  };
}

// Warm the statement cache before comparing.
run('NORMAL', 10);
const normal = run('NORMAL', 100);
const full = run('FULL', 100);

console.log('\nSQLite durability benchmark (throwaway DB)');
console.log(`database: ${dbPath}`);
console.log(`host: ${os.hostname()} · ${os.platform()} ${os.release()} · ${os.cpus()[0]?.model || 'unknown CPU'}`);
console.log(JSON.stringify({ normal, full }, null, 2));
console.log('\nRun this on the counter machine before the pilot. FULL is the fiscal decision;');
console.log('do not lower it to NORMAL without written owner acceptance.');

db.close();
fs.rmSync(root, { recursive: true, force: true });

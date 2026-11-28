/**
 * Phase 6 scale baseline (not part of `npm test`).
 *
 *   npx tsx scripts/verify-scale.ts
 *
 * Seeds 5,000 UUID SKUs, 20,000 sales, 500 refunds, 500 adjustments and 200
 * purchases on a throwaway database, then checks the ledger invariants and
 * records bootstrap/sync/sale/report timings. Never touches `data/erp.sqlite`.
 * Gzip is printed as information only (WP9E7); no wire-size budget is enforced.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { performance } from 'perf_hooks';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jazira-scale-'));
process.env.DATABASE_PATH = path.join(root, 'scale.sqlite');
process.env.NODE_ENV = 'test';
process.env.HARDWARE_DISABLED = '1';

const { resetTestDb, getDb, app, request } = await import('../tests/testApp.js');
const { seedSku } = await import('../tests/fixtures/catalogV2.js');
const { createSale } = await import('../server/services/saleService.js');
const { recordStockMove, rebuildStockLevels } = await import('../server/services/stockLedgerService.js');
const { round3 } = await import('../server/utils/money.js');

const db = resetTestDb();
const now = new Date().toISOString();

function prng(seed: number) {
  let s = seed >>> 0;
  return () => {
    let t = (s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = prng(20261126);

db.prepare(`
  INSERT INTO customers (id, name, type, wallet_balance, created_at, updated_at)
  VALUES ('scale-customer', 'Scale Customer', 'RETAIL', 0, ?, ?)
`).run(now, now);

const SKU_COUNT = 5000;
const SALES = 20000;
const skuIds = Array.from({ length: SKU_COUNT }, () => crypto.randomUUID());
const seedStart = performance.now();
for (let index = 1; index <= SKU_COUNT; index += 1) {
  seedSku(db, {
    skuId: skuIds[index - 1],
    productName: `Scale product ${String(index).padStart(4, '0')}`,
    retailPrice: 10,
    wholesalePrice: 8,
    stockQty: 500,
    stockCost: 4,
    barcodes: [{ barcode: `619${String(9_000_000_000 + index)}`, isPrimary: true }]
  });
}
const seedMs = performance.now() - seedStart;

const session = await request(app).post('/api/register/open').send({
  counter_name: 'Scale counter',
  opening_cash: 0
});
if (session.status !== 201) throw new Error(`register open: ${session.status} ${JSON.stringify(session.body)}`);

const saleStart = performance.now();
for (let index = 0; index < SALES; index += 1) {
  createSale(db, {
    session_id: session.body.id,
    items: [{
      sku_id: skuIds[Math.floor(rng() * SKU_COUNT)],
      quantity: 1,
      unit_price: 10
    }],
    cash_paid: 10
  });
}
const saleMs = performance.now() - saleStart;

const refundStart = performance.now();
const sold = db.prepare('SELECT sale_id, id FROM sale_items LIMIT 500').all() as any[];
for (const line of sold) {
  await request(app).post(`/api/sales/${line.sale_id}/refund`).send({
    items: [{ sale_item_id: line.id, quantity: 1 }],
    reason: 'Scale refund'
  });
}
const refundMs = performance.now() - refundStart;

const adjustStart = performance.now();
for (let index = 0; index < 500; index += 1) {
  const adj = await request(app).post('/api/inventory/adjust').send({
    sku_id: skuIds[Math.floor(rng() * SKU_COUNT)],
    quantity_delta: index % 2 === 0 ? 1 : -1,
    reason: 'Scale adjustment'
  });
  if (adj.status !== 201) throw new Error(`adjust ${adj.status}`);
}
const adjustMs = performance.now() - adjustStart;

const supplierStart = performance.now();
const supplier = await request(app).post('/api/suppliers').send({ name: 'Scale supplier' });
const purchaseStart = performance.now();
for (let index = 0; index < 200; index += 1) {
  const bought = await request(app).post('/api/purchases').send({
    supplier_id: supplier.body.id,
    payment_status: 'CREDIT',
    items: [{ sku_id: skuIds[Math.floor(rng() * SKU_COUNT)], quantity: 1, unit_cost: 2 }]
  });
  if (bought.status !== 201) throw new Error(`purchase ${bought.status} ${JSON.stringify(bought.body)}`);
}
const purchaseMs = performance.now() - purchaseStart + (performance.now() - supplierStart) * 0;

const checkStart = performance.now();
const levels: any[] = db.prepare('SELECT sku_id, location_id, lot_id, qty, value FROM stock_levels').all();
let stockFailures = 0;
for (const level of levels) {
  const ledger: any = db.prepare(`
    SELECT ROUND(COALESCE(SUM(qty_base), 0), 3) AS qty,
           ROUND(COALESCE(SUM(total_cost), 0), 3) AS value
    FROM stock_moves WHERE sku_id = ? AND location_id = ? AND lot_id = ?
  `).get(level.sku_id, level.location_id, level.lot_id);
  if (Math.round(Number(ledger.qty) * 1000) !== Math.round(Number(level.qty) * 1000) ||
      Math.round(Number(ledger.value) * 1000) !== Math.round(Number(level.value) * 1000)) {
    stockFailures += 1;
  }
}
const rebuild = rebuildStockLevels(db, false);
const sales = db.prepare('SELECT COUNT(*) AS c FROM sales').get() as any;
const salesCheck: any = db.prepare(`
  SELECT COUNT(*) AS c FROM sales
  WHERE ABS(ROUND(subtotal_ht + tva_amount - total_ttc, 3)) > 0.0005
`).get();
const checkMs = performance.now() - checkStart;

const time = async (label: string, url: string) => {
  const start = performance.now();
  const response = await request(app).get(url);
  console.log(`${label}: HTTP ${response.status}, ${(performance.now() - start).toFixed(0)} ms`);
  return response;
};
console.log('\nScale baseline');
console.log(`SKUs: ${SKU_COUNT} in ${seedMs.toFixed(0)} ms`);
console.log(`Sales: ${SALES} in ${saleMs.toFixed(0)} ms (${(saleMs / SALES).toFixed(2)} ms/sale)`);
console.log(`Refunds: 500 in ${refundMs.toFixed(0)} ms`);
console.log(`Adjustments: 500 in ${adjustMs.toFixed(0)} ms`);
console.log(`Purchases: 200 in ${purchaseMs.toFixed(0)} ms`);
console.log(`Checks: ${checkMs.toFixed(0)} ms`);
console.log(`stock_levels rows: ${levels.length}, S1 failures: ${stockFailures}, rebuild differences: ${rebuild.differences.length}`);
console.log(`sales rows: ${sales.c}, M1 failures: ${salesCheck.c}`);
await time('bootstrap', '/api/catalog-v2/bootstrap');
const posBootstrap = await time('pos bootstrap', '/api/pos/bootstrap');
await time('sync pull', '/api/sync/pull');
if (posBootstrap.ok) {
  const raw = JSON.stringify(posBootstrap.body);
  const rawBytes = Buffer.byteLength(raw);
  const compressed = await request(app)
    .get('/api/pos/bootstrap')
    .set('Accept-Encoding', 'gzip');
  const gzipBytes = Number(compressed.headers['content-length']) || 0;
  console.log(`pos bootstrap bytes: ${rawBytes}, gzip: ${gzipBytes} (information only)`);
  console.log('pos bootstrap raw/gzip budgets are not enforced; see docs/testing/performance-budgets.md.');
}
await time('sync delta', '/api/sync/delta?since=2026-01-01T00:00:00.000Z');
await time('vat return', '/api/reports/vat-return?from=2026-01-01&to=2026-12-31');
await time('stock valuation', '/api/accounting/stock-valuation');

const ok = stockFailures === 0
  && rebuild.differences.length === 0
  && Number(salesCheck.c) === 0;
db.close();
fs.rmSync(root, { recursive: true, force: true });
if (!ok) {
  console.error('Scale checks failed: invariants (stock ledger, rebuild or sales totals).');
  process.exit(1);
}
console.log('Scale invariants passed.');

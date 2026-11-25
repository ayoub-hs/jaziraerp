import os from 'os';
import path from 'path';

if (!process.env.DATABASE_PATH || !process.env.DATABASE_PATH.startsWith(os.tmpdir())) {
  process.env.DATABASE_PATH = path.join(os.tmpdir(), 'erp-invariant-test.sqlite');
}
process.env.NODE_ENV = 'test';

const { resetTestDb, app, request, getDb } = await import('./testApp.js');
const { round3 } = await import('../server/utils/money.js');
const { seedSku, skuStock } = await import('./fixtures/catalogV2.js');
const { getSkuStock } = await import('../server/services/stockLedgerService.js');

class PRNG {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0;
  }
  next(): number {
    let t = (this.s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  nextInt(min: number, max: number): number {
    return Math.floor(this.next() * (max - min + 1)) + min;
  }
  nextFloat(min: number, max: number, decimals = 3): number {
    const value = min + this.next() * (max - min);
    const factor = 10 ** decimals;
    return Math.round(value * factor) / factor;
  }
}

interface InvariantFailure {
  invariant: string;
  step: number;
  operation: string;
  details: string;
  seed: number;
}

export async function runHarness(seed: number, numSteps = 120): Promise<{ failures: InvariantFailure[]; totalSteps: number }> {
  const rng = new PRNG(seed);
  const db = resetTestDb();
  const failures: InvariantFailure[] = [];
  const fail = (invariant: string, step: number, operation: string, details: string) =>
    failures.push({ invariant, step, operation, details, seed });

  const now = '2026-01-01T00:00:00.000Z';
  db.prepare(`
    INSERT INTO customers (id, name, type, wallet_balance, created_at, updated_at)
    VALUES ('cust-inv', 'Invariant Client', 'RETAIL', 1000, ?, ?)
  `).run(now, now);
  seedSku(db, { skuId: 'sku-inv-a', productName: 'A', retailPrice: 10, wholesalePrice: 8, stockQty: 500, stockCost: 4 });
  seedSku(db, { skuId: 'sku-inv-b', productName: 'B', retailPrice: 20, wholesalePrice: 16, stockQty: 500, stockCost: 7 });
  seedSku(db, { skuId: 'sku-inv-service', productName: 'S', retailPrice: 5, stockQty: 0, stockCost: 0, itemType: 'SERVICE' });
  const session = await request(app).post('/api/register/open').send({ counter_name: 'Countertop', opening_cash: 100 });
  const skuIds = ['sku-inv-a', 'sku-inv-b', 'sku-inv-service'];

  for (let step = 1; step <= numSteps; step += 1) {
    const roll = rng.next();
    try {
      if (roll < 0.55) {
        const skuId = skuIds[rng.nextInt(0, skuIds.length - 1)];
        const qty = rng.nextInt(1, 5);
        const price = rng.nextFloat(1, 20);
        const sale = await request(app).post('/api/sales').send({
          session_id: session.body.id,
          customer_id: 'cust-inv',
          items: [{ sku_id: skuId, quantity: qty, unit_price: price }],
          cash_paid: round3(qty * price)
        });
        if (sale.status !== 201) fail('sale_created', step, 'SALE', JSON.stringify(sale.body));
      } else if (roll < 0.8) {
        const skuId = skuIds[rng.nextInt(0, 1)];
        const delta = rng.nextInt(-10, 10) || 1;
        const move = await request(app).post('/api/catalog-v2/stock/move').send({
          sku_id: skuId,
          qty_base: delta,
          unit_cost: rng.nextFloat(0.5, 8),
          move_type: 'ADJUSTMENT'
        });
        if (move.status !== 201) fail('adjustment_created', step, 'ADJUSTMENT', JSON.stringify(move.body));
      } else {
        const skuId = skuIds[rng.nextInt(0, 1)];
        const qty = rng.nextInt(1, 10);
        const cost = rng.nextFloat(0.5, 10);
        const supplier = db.prepare("SELECT id FROM suppliers LIMIT 1").get() as any;
        let supplierId = supplier?.id;
        if (!supplierId) {
          supplierId = 'sup-inv';
          db.prepare("INSERT INTO suppliers (id, name, created_at, updated_at) VALUES ('sup-inv', 'S', ?, ?)").run(now, now);
        }
        const purchase = await request(app).post('/api/purchases').send({
          supplier_id: supplierId,
          payment_status: 'PAID',
          items: [{ item_type: 'RESALE_PRODUCT', sku_id: skuId, quantity: qty, unit_cost: cost }]
        });
        if (purchase.status !== 201) fail('purchase_created', step, 'PURCHASE', JSON.stringify(purchase.body));
      }
    } catch (err: any) {
      fail('operation_did_not_throw', step, 'REQUEST', err.message);
    }

    // Ledger/cached stock invariant after each step.
    const levels: any[] = db.prepare('SELECT sku_id, location_id, lot_id, qty, value FROM stock_levels').all();
    for (const level of levels) {
      const ledger: any = db.prepare(`
        SELECT ROUND(SUM(qty_base), 3) AS qty, ROUND(SUM(qty_base * unit_cost), 3) AS value
        FROM stock_moves WHERE sku_id = ? AND location_id = ? AND lot_id = ?
      `).get(level.sku_id, level.location_id, level.lot_id);
      if (round3(Number(ledger?.qty) || 0) !== round3(Number(level.qty) || 0)) {
        fail('cached_stock_matches_ledger', step, 'STOCK', `${level.sku_id}: cached=${level.qty} ledger=${ledger?.qty}`);
      }
      if (Math.abs(round3(Number(ledger?.value) || 0) - round3(Number(level.value) || 0)) > 0.001) {
        fail('cached_value_matches_ledger', step, 'STOCK', `${level.sku_id}: cached=${level.value} ledger=${ledger?.value}`);
      }
    }
  }

  const sales: any[] = db.prepare('SELECT total_ttc, subtotal_ht, tva_amount FROM sales').all();
  for (const sale of sales) {
    if (Math.abs(round3(Number(sale.subtotal_ht) + Number(sale.tva_amount)) - round3(Number(sale.total_ttc))) > 0.001) {
      fail('sale_tax_reconciles', 0, 'TAX', JSON.stringify(sale));
    }
  }

  const rebuild: any = await request(app).post('/api/catalog-v2/stock/rebuild').send({ apply: false });
  if (rebuild.status === 200 && Array.isArray(rebuild.body.differences) && rebuild.body.differences.length > 0) {
    fail('ledger_rebuild_has_no_diff', 0, 'REBUILD', JSON.stringify(rebuild.body.differences.slice(0, 5)));
  }

  return { failures, totalSteps: numSteps };
}

async function main() {
  const seeds = [1, 2, 3, 42, 99];
  const all: InvariantFailure[] = [];
  for (const seed of seeds) {
    const result = await runHarness(seed, 120);
    all.push(...result.failures);
    console.log(`seed ${seed}: ${result.totalSteps} steps, ${result.failures.length} failures`);
  }
  if (all.length === 0) {
    console.log('All v2 invariant checks passed.');
    return;
  }
  for (const failure of all.slice(0, 20)) console.error(failure);
  process.exitCode = 1;
}

await main();

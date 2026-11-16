// Phase 3 audit, part 2: reconciliation with a cash refund, movement response
// leakage, expense date bounds.
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = '/tmp/opencode/audit-phase0/phase3b.sqlite';
process.env.HARDWARE_DISABLED = '1';

import fs from 'fs';

const repo = '/home/admin/VibeCoding/JaziraERP';
const dbFile = process.env.DATABASE_PATH;
for (const suffix of ['', '-wal', '-shm']) {
  try { fs.unlinkSync(dbFile + suffix); } catch {}
}

const mod: any = await import(`file://${repo}/server/index.ts`);
const app = mod.default;
const dbMod: any = await import(`file://${repo}/server/db/index.ts`);
const db = dbMod.getDb();
const now = new Date().toISOString();

db.prepare(`INSERT INTO product_families (id, name, category, type, created_at, updated_at)
  VALUES ('f', 'F', 'T', 'RESALE', ?, ?)`).run(now, now);
db.prepare(`INSERT INTO products (id, family_id, name, size_label, barcode, stock_quantity, retail_price, wholesale_price, is_service, created_at, updated_at)
  VALUES ('p', 'f', 'Produit', 'Piece', '619000000042', 1000, 10.000, 10.000, 0, ?, ?)`).run(now, now);

const server = app.listen(3121, '127.0.0.1');
await new Promise<void>(r => server.once('listening', () => r()));
const base = 'http://127.0.0.1:3121';

const out: any[] = [];
const get = async (p: string) => { const r = await fetch(base + p); return { status: r.status, body: await r.json().catch(() => null) }; };
const post = async (p: string, b: any) => {
  const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  return { status: r.status, body: await r.json().catch(() => null) };
};

const open = await post('/api/register/open', { counter_name: 'Countertop', opening_cash: 100 });
const sessionId = open.body.id;

// Cash sale 30 (tender 50, change 20)
const sale = await post('/api/sales', {
  session_id: sessionId,
  items: [{ product_id: 'p', quantity: 3, unit_price: 10 }],
  cash_paid: 30, cash_tendered: 50
});
// Cash refund of one unit (10)
const refund = await post(`/api/sales/${sale.body.id}/refund`, {
  items: [{ sale_item_id: sale.body.items[0].id, quantity: 1 }],
  cash_refunded: 10
});
// Expense 15 from register cash
await post('/api/accounting/expenses', { category: 'Fuel', amount: 15, payment_source: 'REGISTER_CASH', session_id: sessionId });
// CASH_IN 7, CASH_OUT 3
const mov = await post('/api/register/movement', { session_id: sessionId, type: 'CASH_IN', amount: 7, reason: 'Float' });
await post('/api/register/movement', { session_id: sessionId, type: 'CASH_OUT', amount: 3, reason: 'Ice' });

out.push({
  name: 'A_reconciliation',
  status: 0,
  body: {
    refund_status: refund.status,
    expected_independent: 100 + 30 - 10 - 15 + 7 - 3,
    close: (await post('/api/register/close', { session_id: sessionId, counted_cash: 109 })).body
  }
});

// Movement response leaks live expected cash
out.push({
  name: 'B_movement_response',
  status: mov.status,
  body: { keys: Object.keys(mov.body || {}), live_expected: mov.body?.live_cash_status?.expected_cash }
});

// Future-dated expense is accepted and lands in the future period
{
  const open2 = await post('/api/register/open', { counter_name: 'Back', opening_cash: 0 });
  const exp = await post('/api/accounting/expenses', {
    category: 'Rent', amount: 50, payment_source: 'REGISTER_CASH', session_id: open2.body.id,
    date: '2099-06-01T10:00:00.000Z'
  });
  const currentFlow = await get('/api/accounting/cash-flow');
  const futureFlow = await get('/api/accounting/cash-flow?start_date=2099-06-01&end_date=2099-06-01');
  out.push({
    name: 'C_future_expense',
    status: exp.status,
    body: {
      stored_date: exp.body?.date,
      movement_date: db.prepare("SELECT date FROM register_cash_movements WHERE expense_id = ?").get(exp.body?.id),
      current_period_out: currentFlow.body?.money_out?.total_out ?? currentFlow.body?.total_outflow,
      future_period_out: futureFlow.body?.money_out?.total_out ?? futureFlow.body?.total_outflow
    }
  });
}

console.log(JSON.stringify(out, null, 2));
server.close();
process.exit(0);

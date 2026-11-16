// Phase 1 audit, part 2: wallet concurrency, credit limit, date and attribution
// validation, tender edge cases. Same isolated DB as probe-sales (fixtures kept).
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = '/tmp/opencode/audit-phase0/phase1b.sqlite';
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

db.prepare(`INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
  VALUES ('s', 'SES-B-1', 'Countertop', ?, 0, 0, 'OPEN')`).run(now);
db.prepare(`INSERT INTO product_families (id, name, category, type, created_at, updated_at)
  VALUES ('f', 'F', 'T', 'RESALE', ?, ?)`).run(now, now);
db.prepare(`INSERT INTO products (id, family_id, name, size_label, barcode, stock_quantity, retail_price, wholesale_price, is_service, created_at, updated_at)
  VALUES ('p', 'f', 'P', 'Piece', '619000000009', 1000, 10.000, 8.000, 0, ?, ?)`).run(now, now);
db.prepare(`INSERT INTO customers (id, name, type, wallet_balance, credit_limit, created_at, updated_at)
  VALUES ('cw', 'Portefeuille', 'RETAIL', 30.000, 100.000, ?, ?)`).run(now, now);
db.prepare(`INSERT INTO cashiers (id, name, pin, role, active, created_at)
  VALUES ('cash-off', 'Inactif', '0000', 'CASHIER', 0, ?)`).run(now);

const server = app.listen(3115, '127.0.0.1');
await new Promise<void>(r => server.once('listening', () => r()));
const base = 'http://127.0.0.1:3115';

const out: any[] = [];
const post = async (path: string, body: any) => {
  const res = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { json = text.slice(0, 160); }
  return { status: res.status, body: json };
};
const sale = async (name: string, body: any) => {
  const r = await post('/api/sales', { session_id: 's', ...body });
  out.push({ name, status: r.status, body: r.body?.error ? { error: r.body.error } : { id: r.body?.id, total: r.body?.total_ttc, change: r.body?.change_given } });
  return r;
};
const row = (sql: string, ...a: any[]) => db.prepare(sql).get(...a);

// A. Wallet overdraw with a coherent total
await sale('A_wallet_overdraw', { items: [{ product_id: 'p', quantity: 6, unit_price: 10 }], wallet_paid: 60, cash_paid: 0, customer_id: 'cw' });
out.push({ name: 'A_wallet_balance', status: 0, body: row(`SELECT wallet_balance FROM customers WHERE id='cw'`) });

// B. Split cash + wallet
await sale('B_split_wallet', { items: [{ product_id: 'p', quantity: 6, unit_price: 10 }], wallet_paid: 30, cash_paid: 30, customer_id: 'cw' });
out.push({ name: 'B_wallet_balance', status: 0, body: row(`SELECT wallet_balance FROM customers WHERE id='cw'`) });

// C. Concurrent wallet spend: two 30 DT sales against a 30 DT balance
db.prepare(`UPDATE customers SET wallet_balance = 30 WHERE id='cw'`).run();
{
  const body = { session_id: 's', items: [{ product_id: 'p', quantity: 3, unit_price: 10 }], wallet_paid: 30, cash_paid: 0, customer_id: 'cw' };
  const [a, b] = await Promise.all([post('/api/sales', body), post('/api/sales', body)]);
  out.push({ name: 'C_concurrent_wallet', status: 0, body: { a: a.status, b: b.status, balance: row(`SELECT wallet_balance FROM customers WHERE id='cw'`)?.wallet_balance, sales: row(`SELECT COUNT(*) c FROM sales`)?.c } });
}

// D. Invalid sale date
await sale('D_invalid_date', { date: 'not-a-date', items: [{ product_id: 'p', quantity: 1, unit_price: 10 }], cash_paid: 10 });
out.push({ name: 'D_date_row', status: 0, body: row(`SELECT date FROM sales ORDER BY created_at DESC LIMIT 1`) });

// E. Future date
await sale('E_future_date', { date: '2099-12-31T23:00:00.000Z', items: [{ product_id: 'p', quantity: 1, unit_price: 10 }], cash_paid: 10 });

// F. Credit above the customer's credit limit
await sale('F_credit_over_limit', { customer_id: 'cw', items: [{ product_id: 'p', quantity: 50, unit_price: 10 }], credit_amount: 500, cash_paid: 0 });
out.push({ name: 'F_limit_row', status: 0, body: row(`SELECT wallet_balance, credit_limit FROM customers WHERE id='cw'`) });

// G. Inactive / unknown cashier attribution
await sale('G_inactive_cashier', { cashier_id: 'cash-off', cashier_name: 'Inactif', items: [{ product_id: 'p', quantity: 1, unit_price: 10 }], cash_paid: 10 });

// H. Cash tendered below applied cash
await sale('H_tender_below', { items: [{ product_id: 'p', quantity: 1, unit_price: 10 }], cash_paid: 10, cash_tendered: 5 });

// I. Change together with credit
await sale('I_change_with_credit', { customer_id: 'cw', items: [{ product_id: 'p', quantity: 1, unit_price: 10 }], cash_paid: 5, cash_tendered: 10, credit_amount: 5 });

// J. Non-finite price
await sale('J_infinite_price', { items: [{ product_id: 'p', quantity: 1, unit_price: Infinity }], cash_paid: 0 });
await sale('K_nan_price', { items: [{ product_id: 'p', quantity: 1, unit_price: 'abc' }], cash_paid: 0 });

// L. String price
await sale('L_string_price', { items: [{ product_id: 'p', quantity: 1, unit_price: '10.000' }], cash_paid: 10 });

// M. Very large amounts
await sale('M_huge', { items: [{ product_id: 'p', quantity: 1000000, unit_price: 1000000 }], cash_paid: 1000000000000 });

// N. Stock went negative?
out.push({ name: 'N_stock', status: 0, body: row(`SELECT stock_quantity FROM products WHERE id='p'`) });

console.log(JSON.stringify(out, null, 2));
server.close();
process.exit(0);

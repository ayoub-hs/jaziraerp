// Phase 2 audit, part 2: discount reconciliation across partial refunds,
// fractional quantities, session/payout guards.
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = '/tmp/opencode/audit-phase0/phase2b.sqlite';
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
  VALUES ('s', 'SES-R2-1', 'Countertop', ?, 100, 100, 'OPEN')`).run(now);
db.prepare(`INSERT INTO product_families (id, name, category, type, created_at, updated_at)
  VALUES ('f', 'F', 'T', 'RESALE', ?, ?)`).run(now, now);
db.prepare(`INSERT INTO products (id, family_id, name, size_label, barcode, stock_quantity, retail_price, wholesale_price, is_service, created_at, updated_at)
  VALUES ('p', 'f', 'Produit', 'Piece', '619000000031', 1000, 3.333, 3.333, 0, ?, ?)`).run(now, now);
db.prepare(`INSERT INTO products (id, family_id, name, size_label, barcode, stock_quantity, retail_price, wholesale_price, is_service, created_at, updated_at)
  VALUES ('liq', 'f', 'Liquide', 'L', NULL, 1000, 10.000, 10.000, 0, ?, ?)`).run(now, now);
db.prepare(`INSERT INTO customers (id, name, type, wallet_balance, created_at, updated_at)
  VALUES ('c', 'Client', 'RETAIL', 0, ?, ?)`).run(now, now);

const server = app.listen(3119, '127.0.0.1');
await new Promise<void>(r => server.once('listening', () => r()));
const base = 'http://127.0.0.1:3119';

const out: any[] = [];
const post = async (path: string, body: any) => {
  const res = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  let json: any = null;
  const text = await res.text();
  try { json = JSON.parse(text); } catch { json = text.slice(0, 180); }
  return { status: res.status, body: json };
};

// A. Global discount reconciled across three partial refunds.
{
  const sale = await post('/api/sales', {
    session_id: 's',
    items: [
      { product_id: 'p', quantity: 1, unit_price: 3.333 },
      { product_id: 'p', quantity: 1, unit_price: 3.333 },
      { product_id: 'p', quantity: 1, unit_price: 3.333 }
    ],
    total_discount: 1.000,
    cash_paid: 8.999
  });
  out.push({ name: 'A_sale', status: sale.status, body: { total: sale.body?.total_ttc, items: sale.body?.items?.map((i: any) => i.line_total) } });
  const amounts: number[] = [];
  for (const item of sale.body.items) {
    const r = await post(`/api/sales/${sale.body.id}/refund`, { items: [{ sale_item_id: item.id, quantity: 1 }] });
    amounts.push(r.body?.total_refunded);
  }
  out.push({ name: 'A_refunds', status: 0, body: { amounts, sum: Math.round(amounts.reduce((a, b) => a + (b || 0), 0) * 1000) / 1000, sale_total: sale.body.total_ttc } });
  out.push({ name: 'A_final', status: 0, body: db.prepare("SELECT status FROM sales WHERE id=?").get(sale.body.id) });
}

// B. Fractional quantity on a liquid line.
{
  const sale = await post('/api/sales', {
    session_id: 's',
    items: [{ product_id: 'liq', quantity: 1.5, unit_price: 10 }],
    cash_paid: 15
  });
  const r1 = await post(`/api/sales/${sale.body.id}/refund`, { items: [{ sale_item_id: sale.body.items[0].id, quantity: 0.5 }] });
  const r2 = await post(`/api/sales/${sale.body.id}/refund`, { items: [{ sale_item_id: sale.body.items[0].id, quantity: 1 }] });
  out.push({
    name: 'B_fractional',
    status: 0,
    body: {
      first: r1.body?.total_refunded,
      second: r2.body?.total_refunded,
      sum: Math.round((((r1.body?.total_refunded || 0) + (r2.body?.total_refunded || 0)) * 1000)) / 1000,
      sale_total: sale.body.total_ttc,
      status: r2.body?.sale_status,
      stock: db.prepare("SELECT stock_quantity FROM products WHERE id='liq'").get()
    }
  });
}

// C. Cash refund with no open session.
{
  const sale = await post('/api/sales', { session_id: 's', items: [{ product_id: 'p', quantity: 1, unit_price: 3.333 }], cash_paid: 3.333 });
  db.prepare("UPDATE register_sessions SET status='CLOSED' WHERE id='s'").run();
  const r = await post(`/api/sales/${sale.body.id}/refund`, { items: [{ sale_item_id: sale.body.items[0].id, quantity: 1 }] });
  out.push({ name: 'C_no_session_refund', status: r.status, body: r.body?.error });
  db.prepare("UPDATE register_sessions SET status='OPEN' WHERE id='s'").run();
}

// D. Wallet payout on a walk-in sale.
{
  const sale = await post('/api/sales', { session_id: 's', items: [{ product_id: 'p', quantity: 1, unit_price: 3.333 }], cash_paid: 3.333 });
  const r = await post(`/api/sales/${sale.body.id}/refund`, { items: [{ sale_item_id: sale.body.items[0].id, quantity: 1 }], wallet_refunded: 3.333, cash_refunded: 0, credit_reduced: 0 });
  out.push({ name: 'D_wallet_walkin', status: r.status, body: r.body?.error });
}

// E. Credit reduction when the ticket is already paid.
{
  const sale = await post('/api/sales', { session_id: 's', customer_id: 'c', items: [{ product_id: 'p', quantity: 1, unit_price: 3.333 }], cash_paid: 0, credit_amount: 3.333 });
  db.prepare("UPDATE customer_debt_tickets SET remaining_amount = 0, status = 'PAID' WHERE sale_id = ?").run(sale.body.id);
  const r = await post(`/api/sales/${sale.body.id}/refund`, { items: [{ sale_item_id: sale.body.items[0].id, quantity: 1 }], credit_reduced: 3.333, cash_refunded: 0, wallet_refunded: 0 });
  out.push({ name: 'E_credit_paid_ticket', status: r.status, body: r.body?.error });
}

// F. Free sale refund.
{
  const sale = await post('/api/sales', { session_id: 's', items: [{ product_id: 'p', quantity: 1, unit_price: 0 }], cash_paid: 0 });
  const r = await post(`/api/sales/${sale.body.id}/refund`, { items: [{ sale_item_id: sale.body.items[0].id, quantity: 1 }] });
  out.push({ name: 'F_free_sale_refund', status: r.status, body: r.body?.error || { total: r.body?.total_refunded, status: r.body?.sale_status } });
}

// G. Preview returns capacities and suggestion.
{
  const sale = await post('/api/sales', { session_id: 's', customer_id: 'c', items: [{ product_id: 'p', quantity: 2, unit_price: 3.333 }], cash_paid: 0, credit_amount: 6.666 });
  const pv = await fetch(base + `/api/sales/${sale.body.id}/refund/preview`).then(async r => ({ status: r.status, body: await r.json() }));
  out.push({ name: 'G_preview', status: pv.status, body: { total: pv.body?.total_refunded, capacities: pv.body?.capacities, suggested: pv.body?.suggested_allocation } });
}

console.log(JSON.stringify(out, null, 2));
server.close();
process.exit(0);

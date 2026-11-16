// Phase 1 audit, part 4: transaction atomicity on the in-transaction wallet
// failure, mixed-tender recording, duplicate traite numbers.
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = '/tmp/opencode/audit-phase0/phase1d.sqlite';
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
  VALUES ('s', 'SES-D-1', 'Countertop', ?, 0, 0, 'OPEN')`).run(now);
db.prepare(`INSERT INTO product_families (id, name, category, type, created_at, updated_at)
  VALUES ('f', 'F', 'T', 'RESALE', ?, ?)`).run(now, now);
db.prepare(`INSERT INTO products (id, family_id, name, size_label, barcode, stock_quantity, retail_price, wholesale_price, is_service, created_at, updated_at)
  VALUES ('p', 'f', 'P', 'Piece', '619000000011', 100, 10.000, 8.000, 0, ?, ?)`).run(now, now);
db.prepare(`INSERT INTO customers (id, name, type, wallet_balance, created_at, updated_at)
  VALUES ('c', 'Client', 'RETAIL', 10.000, ?, ?)`).run(now, now);

const server = app.listen(3117, '127.0.0.1');
await new Promise<void>(r => server.once('listening', () => r()));
const base = 'http://127.0.0.1:3117';

const out: any[] = [];
const post = async (body: any) => {
  const res = await fetch(base + '/api/sales', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
};

// Atomicity: two concurrent wallet sales, only one can be paid from 10 DT.
{
  const body = { session_id: 's', items: [{ product_id: 'p', quantity: 5, unit_price: 2 }], cash_paid: 0, wallet_paid: 10, customer_id: 'c' };
  const [a, b] = await Promise.all([post(body), post(body)]);
  out.push({
    name: 'atomicity',
    status: 0,
    body: {
      statuses: [a.status, b.status],
      error: [a, b].find(r => r.status !== 201)?.body?.error,
      sales: db.prepare('SELECT COUNT(*) c FROM sales').get(),
      stock: db.prepare("SELECT stock_quantity FROM products WHERE id='p'").get(),
      wallet: db.prepare("SELECT wallet_balance FROM customers WHERE id='c'").get(),
      wallet_tx: db.prepare('SELECT COUNT(*) c FROM customer_wallet_transactions').get()
    }
  });
}

// Mixed tender with a B2B customer.
{
  const r = await post({
    session_id: 's',
    customer_id: 'c',
    items: [{ product_id: 'p', quantity: 10, unit_price: 10 }],
    cash_paid: 40, cash_tendered: 40,
    check_paid: 20, check_number: 'CHQ-MIX-1', check_bank: 'BIAT',
    traite_paid: 20, traite_number: 'TRT-MIX-1', traite_bank: 'BIAT', traite_due_date: '2026-12-01',
    transfer_paid: 10, transfer_reference: 'VIR-MIX-1', transfer_bank: 'BIAT',
    card_paid: 10
  });
  out.push({
    name: 'mixed_tender',
    status: r.status,
    body: {
      error: r.body?.error,
      totals: db.prepare(`SELECT cash_paid, check_paid, card_paid, traite_paid, transfer_paid, total_ttc FROM sales ORDER BY created_at DESC LIMIT 1`).get(),
      papers: db.prepare(`SELECT type, amount, paper_number FROM commercial_paper`).all()
    }
  });
}

// Duplicate traite number on a second sale.
{
  const r = await post({
    session_id: 's',
    customer_id: 'c',
    items: [{ product_id: 'p', quantity: 2, unit_price: 10 }],
    cash_paid: 0, traite_paid: 20, traite_number: 'TRT-MIX-1', traite_bank: 'BIAT', traite_due_date: '2026-12-01'
  });
  out.push({
    name: 'duplicate_traite',
    status: r.status,
    body: {
      paper_count: db.prepare(`SELECT COUNT(*) c FROM commercial_paper WHERE paper_number='TRT-MIX-1'`).get()
    }
  });
}

console.log(JSON.stringify(out, null, 2));
server.close();
process.exit(0);

// Phase 4 audit: customer/supplier debt and wallet ledgers.
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = '/tmp/opencode/audit-phase0/phase4.sqlite';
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

db.prepare(`INSERT INTO customers (id, name, type, wallet_balance, credit_limit, created_at, updated_at)
  VALUES ('c1', 'Client Un', 'RESELLER', 0, NULL, ?, ?), ('c2', 'Client Deux', 'RETAIL', 0, 100, ?, ?)`).run(now, now, now, now);
db.prepare(`INSERT INTO suppliers (id, name, created_at, updated_at) VALUES ('s1', 'Fournisseur', ?, ?)`).run(now, now);

// Two open tickets for c1: 40 (older) and 60 (newer)
db.prepare(`INSERT INTO customer_debt_tickets (id, ticket_number, customer_id, date, total_amount, remaining_amount, status, created_at, updated_at)
  VALUES ('t1', 'TKT-1', 'c1', '2026-08-01T10:00:00.000Z', 40, 40, 'UNPAID', ?, ?),
         ('t2', 'TKT-2', 'c1', '2026-08-15T10:00:00.000Z', 60, 60, 'UNPAID', ?, ?)`).run(now, now, now, now);
// Supplier ticket 100
db.prepare(`INSERT INTO supplier_debt_tickets (id, ticket_number, supplier_id, purchase_id, date, total_amount, remaining_amount, status, created_at, updated_at)
  VALUES ('st1', 'STKT-1', 's1', NULL, '2026-08-01T10:00:00.000Z', 100, 100, 'UNPAID', ?, ?)`).run(now, now);

const server = app.listen(3122, '127.0.0.1');
await new Promise<void>(r => server.once('listening', () => r()));
const base = 'http://127.0.0.1:3122';

const out: any[] = [];
const post = async (path: string, body: any) => {
  const res = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const get = async (path: string) => {
  const res = await fetch(base + path);
  return { status: res.status, body: await res.json().catch(() => null) };
};
const tickets = () => db.prepare("SELECT id, remaining_amount, status FROM customer_debt_tickets WHERE customer_id='c1' ORDER BY id").all();
const wallet = () => db.prepare("SELECT wallet_balance FROM customers WHERE id='c1'").get() as any;

// 1. FIFO partial payment 50
{
  const r = await post('/api/customers/c1/payments', { amount: 50, payment_method: 'Cash', notes: 'Partial' });
  out.push({ name: '01_fifo_50', status: r.status, body: { allocated: r.body?.amount_allocated, over: r.body?.overpayment_wallet_credit, affected: r.body?.tickets_affected?.map((t: any) => [t.ticket_number, t.amount_allocated, t.new_remaining, t.new_status]), tickets: tickets() } });
}

// 2. Overpayment 70 against remaining 50
{
  const r = await post('/api/customers/c1/payments', { amount: 70, payment_method: 'Cash' });
  out.push({ name: '02_overpay_70', status: r.status, body: { allocated: r.body?.amount_allocated, over: r.body?.overpayment_wallet_credit, tickets: tickets(), wallet: wallet()?.wallet_balance } });
}

// 3. Statement reconciliation
{
  const st = await get('/api/customers/c1/statement');
  const entries = st.body?.debt?.entries || [];
  const lastRunning = entries.length ? entries[entries.length - 1].running_balance : null;
  const walletEntries = st.body?.wallet?.entries || [];
  const walletLast = walletEntries.length ? walletEntries[walletEntries.length - 1].running_balance : null;
  out.push({
    name: '03_statement',
    status: st.status,
    body: {
      debt_final: st.body?.debt?.final_balance,
      debt_running: lastRunning,
      debt_entry_types: entries.map((e: any) => e.entry_type),
      wallet_final: st.body?.wallet?.final_balance,
      wallet_running: walletLast,
      wallet_stored: wallet()?.wallet_balance,
      wallet_types: walletEntries.map((e: any) => e.reference)
    }
  });
}

// 4. Wallet top-up replay (no idempotency gate?)
{
  const body = { amount: 10, notes: 'Top up', client_request_id: 'topup-idem-1' };
  const a = await post('/api/customers/c1/wallet/top-up', body);
  const b = await post('/api/customers/c1/wallet/top-up', body);
  out.push({
    name: '04_topup_replay',
    status: 0,
    body: {
      a: a.status,
      b: b.status,
      same_tx: a.body?.transaction_id === b.body?.transaction_id,
      wallet: wallet()?.wallet_balance,
      topups: db.prepare("SELECT COUNT(*) c FROM customer_wallet_transactions WHERE type='TOP_UP' AND amount=10").get()
    }
  });
}

// 5. Payment replay with client_request_id
{
  const body = { amount: 5, payment_method: 'Cash', client_request_id: 'pay-idem-1' };
  const a = await post('/api/customers/c1/payments', body);
  const b = await post('/api/customers/c1/payments', body);
  out.push({ name: '05_payment_replay', status: 0, body: { a: a.status, b: b.status, same: a.body?.payment_id === b.body?.payment_id, payments: db.prepare("SELECT COUNT(*) c FROM customer_payments WHERE amount=5").get() } });
}

// 6. Date manipulation on payment and top-up
{
  const p = await post('/api/customers/c1/payments', { amount: 1, payment_method: 'Cash', date: '2099-05-05T10:00:00.000Z' });
  const t = await post('/api/customers/c1/wallet/top-up', { amount: 1, date: 'not-a-date' });
  out.push({ name: '06_dates', status: 0, body: { payment: p.status, topup: t.status, stored: db.prepare("SELECT date FROM customer_payments WHERE amount=1 ORDER BY created_at DESC LIMIT 1").get(), topup_date: db.prepare("SELECT date FROM customer_wallet_transactions WHERE type='TOP_UP' AND amount=1 ORDER BY created_at DESC LIMIT 1").get() } });
}

// 7. Supplier FIFO + overpayment refusal
{
  const partial = await post('/api/suppliers/s1/payments', { amount: 40, payment_method: 'Cash' });
  const excess = await post('/api/suppliers/s1/payments', { amount: 100, payment_method: 'Cash' });
  const rest = await post('/api/suppliers/s1/payments', { amount: 60, payment_method: 'Bank Transfer' });
  out.push({
    name: '07_supplier',
    status: 0,
    body: {
      partial: partial.status,
      excess: { status: excess.status, error: excess.body?.error },
      rest: rest.status,
      ticket: db.prepare("SELECT remaining_amount, status FROM supplier_debt_tickets WHERE id='st1'").get(),
      payments: db.prepare("SELECT amount, payment_method FROM supplier_payments WHERE supplier_id='s1' ORDER BY created_at").all(),
      allocations: db.prepare("SELECT SUM(amount_allocated) v FROM supplier_payment_allocations").get()
    }
  });
}

// 8. Supplier payment date manipulation
{
  const r = await post('/api/suppliers/s1/payments', { amount: 1, payment_method: 'Cash', date: '2099-01-01T00:00:00.000Z' });
  out.push({ name: '08_supplier_date', status: r.status, body: { error: r.body?.error, stored: db.prepare("SELECT date FROM supplier_payments WHERE amount=1 ORDER BY created_at DESC LIMIT 1").get() } });
}

// 9. Credit exposure after repayment: c2 has limit 100
{
  db.prepare(`INSERT INTO customer_debt_tickets (id, ticket_number, customer_id, date, total_amount, remaining_amount, status, created_at, updated_at)
    VALUES ('t3', 'TKT-3', 'c2', '2026-09-01T10:00:00.000Z', 100, 100, 'UNPAID', ?, ?)`).run(now, now);
  const blocked = await post('/api/sales', { customer_id: 'c2', items: [{ is_quick_add: 1, quick_add_name: 'X', quantity: 1, unit_price: 1 }], cash_paid: 0, credit_amount: 1 });
  const repay = await post('/api/customers/c2/payments', { amount: 100, payment_method: 'Cash' });
  const allowed = await post('/api/sales', { customer_id: 'c2', items: [{ is_quick_add: 1, quick_add_name: 'Y', quantity: 1, unit_price: 1 }], cash_paid: 0, credit_amount: 1 });
  out.push({
    name: '09_credit_exposure',
    status: 0,
    body: {
      blocked: { status: blocked.status, error: blocked.body?.error },
      repay: repay.status,
      allowed_after_repay: allowed.status,
      new_debt: db.prepare("SELECT remaining_amount FROM customer_debt_tickets WHERE sale_id = ?").get(allowed.body?.id)
    }
  });
}

// 10. Cash debt repayment and the drawer
{
  const reg = await get('/api/register/current');
  out.push({
    name: '10_cash_drawer',
    status: 0,
    body: {
      expected_hidden: reg.body?.expected_cash === undefined,
      cash_payments_total: db.prepare("SELECT COALESCE(SUM(amount),0) v FROM customer_payments WHERE payment_method IN ('Cash','ESPECES')").get(),
      note: 'registerService sums sales.cash_paid + refunds + movements only'
    }
  });
}

console.log(JSON.stringify(out, null, 2));
server.close();
process.exit(0);

// Phase 4 audit, part 2: exposure after repayment, supplier dates/papers,
// validation edges.
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = '/tmp/opencode/audit-phase0/phase4b.sqlite';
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
  VALUES ('c2', 'Limité', 'RETAIL', 0, 100, ?, ?)`).run(now, now);
db.prepare(`INSERT INTO suppliers (id, name, created_at, updated_at) VALUES ('s1', 'Fournisseur', ?, ?)`).run(now, now);
db.prepare(`INSERT INTO customer_debt_tickets (id, ticket_number, customer_id, date, total_amount, remaining_amount, status, created_at, updated_at)
  VALUES ('t3', 'TKT-3', 'c2', '2026-09-01T10:00:00.000Z', 100, 100, 'UNPAID', ?, ?)`).run(now, now);
db.prepare(`INSERT INTO supplier_debt_tickets (id, ticket_number, supplier_id, purchase_id, date, total_amount, remaining_amount, status, created_at, updated_at)
  VALUES ('st1', 'STKT-1', 's1', NULL, '2026-08-01T10:00:00.000Z', 50, 50, 'UNPAID', ?, ?)`).run(now, now);

const server = app.listen(3123, '127.0.0.1');
await new Promise<void>(r => server.once('listening', () => r()));
const base = 'http://127.0.0.1:3123';

const out: any[] = [];
const post = async (p: string, b: any) => {
  const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  return { status: r.status, body: await r.json().catch(() => null) };
};

const open = await post('/api/register/open', { counter_name: 'Countertop', opening_cash: 0 });
const sessionId = open.body.id;

// 1. Credit exposure: blocked at the limit, partial repayment frees credit
{
  const blocked = await post('/api/sales', { session_id: sessionId, customer_id: 'c2', items: [{ is_quick_add: 1, quick_add_name: 'X', quantity: 1, unit_price: 1 }], cash_paid: 0, credit_amount: 1 });
  const repay = await post('/api/customers/c2/payments', { amount: 40, payment_method: 'Cash' });
  const exactly = await post('/api/sales', { session_id: sessionId, customer_id: 'c2', items: [{ is_quick_add: 1, quick_add_name: 'Y', quantity: 1, unit_price: 60 }], cash_paid: 0, credit_amount: 60 });
  const over = await post('/api/sales', { session_id: sessionId, customer_id: 'c2', items: [{ is_quick_add: 1, quick_add_name: 'Z', quantity: 1, unit_price: 1 }], cash_paid: 0, credit_amount: 1 });
  out.push({
    name: '01_exposure',
    status: 0,
    body: {
      blocked: { status: blocked.status, error: blocked.body?.error },
      repay: repay.status,
      exactly_after_repay: exactly.status,
      next_over_limit: { status: over.status, error: over.body?.error },
      open_debt: db.prepare("SELECT COALESCE(SUM(remaining_amount),0) v FROM customer_debt_tickets WHERE customer_id='c2' AND status IN ('UNPAID','PARTIALLY_PAID')").get()
    }
  });
}

// 2. Supplier payment with a forged date and a cheque paper
{
  const r = await post('/api/suppliers/s1/payments', {
    amount: 50, payment_method: 'Cheque', date: '2099-01-01T00:00:00.000Z',
    paper_number: 'CHQ-SUP-1', bank_name: 'BIAT', due_date: '2099-02-01T00:00:00.000Z'
  });
  out.push({
    name: '02_supplier_date_paper',
    status: r.status,
    body: {
      error: r.body?.error,
      stored_date: db.prepare("SELECT date FROM supplier_payments WHERE supplier_id='s1'").get(),
      paper: db.prepare("SELECT paper_number, type, direction, status, amount, issue_date, due_date FROM commercial_paper WHERE paper_number='CHQ-SUP-1'").get(),
      ticket: db.prepare("SELECT remaining_amount, status FROM supplier_debt_tickets WHERE id='st1'").get()
    }
  });
}

// 3. Customer payment reflects in statement ordering even with a forged date
{
  const r = await post('/api/customers/c2/payments', { amount: 1, payment_method: 'Cash', date: '2099-05-05T10:00:00.000Z' });
  const st = await fetch(base + '/api/customers/c2/statement').then(x => x.json());
  out.push({
    name: '03_statement_future_payment',
    status: r.status,
    body: {
      entries: (st.debt?.entries || []).map((e: any) => ({ type: e.entry_type, date: e.date, credit: e.credit, running: e.running_balance })),
      final: st.debt?.final_balance
    }
  });
}

// 4. Validation edges
{
  const zero = await post('/api/customers/c2/wallet/top-up', { amount: 0 });
  const negative = await post('/api/customers/c2/wallet/top-up', { amount: -5 });
  const paymentZero = await post('/api/customers/c2/payments', { amount: 0 });
  const unknown = await post('/api/customers/nope/payments', { amount: 1 });
  out.push({
    name: '04_validation',
    status: 0,
    body: {
      topup_zero: zero.status,
      topup_negative: negative.status,
      payment_zero: paymentZero.status,
      unknown_customer: { status: unknown.status, error: unknown.body?.error }
    }
  });
}

// 5. Wallet top-up has no idempotency key handling
{
  const r = await post('/api/customers/c2/wallet/top-up', { amount: 7, client_request_id: 'topup-key-1' });
  const r2 = await post('/api/customers/c2/wallet/top-up', { amount: 7, client_request_id: 'topup-key-1' });
  out.push({ name: '05_topup_key', status: 0, body: { first: r.status, second: r2.status, rows: db.prepare("SELECT COUNT(*) c FROM customer_wallet_transactions WHERE type='TOP_UP' AND amount=7").get(), processed: db.prepare("SELECT COUNT(*) c FROM processed_requests WHERE request_id='topup-key-1'").get() } });
}

console.log(JSON.stringify(out, null, 2));
server.close();
process.exit(0);

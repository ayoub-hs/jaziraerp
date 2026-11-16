// Phase 3 audit: register cash and the blind count.
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = '/tmp/opencode/audit-phase0/phase3.sqlite';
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
  VALUES ('p', 'f', 'Produit', 'Piece', '619000000041', 1000, 10.000, 10.000, 0, ?, ?)`).run(now, now);
db.prepare(`INSERT INTO customers (id, name, type, wallet_balance, created_at, updated_at)
  VALUES ('c', 'Client', 'RETAIL', 0, ?, ?)`).run(now, now);

const server = app.listen(3120, '127.0.0.1');
await new Promise<void>(r => server.once('listening', () => r()));
const base = 'http://127.0.0.1:3120';

const out: any[] = [];
const get = async (path: string) => {
  const res = await fetch(base + path);
  return { status: res.status, body: await res.json().catch(() => null) };
};
const post = async (path: string, body: any) => {
  const res = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
};

// 1. Open with 100 DT float
const open = await post('/api/register/open', { counter_name: 'Countertop', opening_cash: 100 });
out.push({ name: '01_open', status: open.status, body: { id: open.body?.id, opening_cash: open.body?.opening_cash, expected_cash: open.body?.expected_cash } });
const sessionId = open.body.id;

// 2. Cash sale 30 (tendered 50, change 20)
await post('/api/sales', { session_id: sessionId, items: [{ product_id: 'p', quantity: 3, unit_price: 10 }], cash_paid: 30, cash_tendered: 50 });
// 3. Split cash 20 + card 10
await post('/api/sales', { session_id: sessionId, items: [{ product_id: 'p', quantity: 3, unit_price: 10 }], cash_paid: 20, card_paid: 10 });
// 4. Wallet sale 15 (top-up 50 first; wallet must not affect drawer)
await post('/api/customers/c/wallet/top-up', { amount: 50 });
await post('/api/sales', { session_id: sessionId, customer_id: 'c', items: [{ product_id: 'p', quantity: 2, unit_price: 10 }], cash_paid: 0, wallet_paid: 15 });
// 5. Cash refund 5 (one unit of the cash sale)
const salesList: any = await get(`/api/sales?session_id=${sessionId}`);
const firstSale = salesList.body.find((s: any) => Number(s.cash_paid) === 30);
const saleDetail: any = await get(`/api/sales/${firstSale.id}`);
await post(`/api/sales/${firstSale.id}/refund`, { items: [{ sale_item_id: saleDetail.body.items[0].id, quantity: 1 }], cash_refunded: 5 });
// 6. REGISTER_CASH expense 15
const expense = await post('/api/accounting/expenses', { category: 'Fuel', amount: 15, payment_source: 'REGISTER_CASH', session_id: sessionId });
// 7. CASH_IN 7
await post('/api/register/movement', { session_id: sessionId, type: 'CASH_IN', amount: 7, reason: 'Float top-up' });
// 8. CASH_OUT 3
await post('/api/register/movement', { session_id: sessionId, type: 'CASH_OUT', amount: 3, reason: 'Small purchase' });

out.push({
  name: '02_expected_independent',
  status: 0,
  body: {
    formula: '100 + 30 + 20 - 5 - 15 + 7 - 3 = 134',
    sales_cash: db.prepare('SELECT COALESCE(SUM(cash_paid),0) v FROM sales WHERE session_id = ?').get(sessionId),
    refunds_cash: db.prepare('SELECT COALESCE(SUM(cash_refunded),0) v FROM refunds WHERE session_id = ?').get(sessionId),
    movements: db.prepare("SELECT type, SUM(amount) v FROM register_cash_movements WHERE session_id = ? GROUP BY type").all(sessionId)
  }
});

// 9-10. Blind count exposure while OPEN
{
  const current = await get('/api/register/current');
  const active = await get('/api/register/active');
  const openSessions = await get('/api/register/open-sessions');
  const detail = await get(`/api/register/sessions/${sessionId}`);
  const reportX = await get(`/api/register/sessions/${sessionId}/report-x`);
  const list = await get('/api/register/sessions');
  const openRow = list.body.find((s: any) => s.id === sessionId);

  out.push({
    name: '03_blind_count_exposure',
    status: 0,
    body: {
      current_expected: current.body?.expected_cash ?? current.body?.active_session?.expected_cash,
      active_expected: active.body?.expected_cash,
      open_sessions_expected: openSessions.body?.[0]?.expected_cash,
      session_detail_expected: detail.body?.expected_cash,
      report_x_expected: reportX.body?.cash_breakdown?.expected_cash,
      sessions_list_expected: openRow?.expected_cash
    }
  });
}

// 11. Close with counted 134
const close = await post('/api/register/close', { session_id: sessionId, counted_cash: 134 });
out.push({
  name: '04_close',
  status: close.status,
  body: {
    expected: close.body?.expected_cash,
    counted: close.body?.counted_cash,
    difference: close.body?.difference,
    audit_breakdown: close.body?.audit_breakdown
  }
});

// 12. Close again
out.push({ name: '05_close_twice', ...(await post('/api/register/close', { session_id: sessionId, counted_cash: 134 })) });

// 13. Movement on closed session
out.push({ name: '06_movement_closed', ...(await post('/api/register/movement', { session_id: sessionId, type: 'CASH_IN', amount: 1, reason: 'x' })) });

// 14. Invalid movement amounts
out.push({ name: '07_movement_negative', ...(await post('/api/register/movement', { session_id: sessionId, type: 'CASH_IN', amount: -5, reason: 'x' })) });
out.push({ name: '08_movement_zero', ...(await post('/api/register/movement', { session_id: sessionId, type: 'CASH_OUT', amount: 0, reason: 'x' })) });

// 15. Delete expense after close (history rewrite?)
{
  const del = await fetch(base + `/api/accounting/expenses/${expense.body.id}`, { method: 'DELETE' });
  const sessionRow: any = db.prepare('SELECT expected_cash, counted_cash, difference, status FROM register_sessions WHERE id = ?').get(sessionId);
  const liveMovements: any = db.prepare("SELECT COALESCE(SUM(CASE WHEN type='CASH_IN' THEN amount ELSE -amount END),0) v FROM register_cash_movements WHERE session_id = ?").get(sessionId);
  out.push({
    name: '09_delete_expense_after_close',
    status: del.status,
    body: { stored: sessionRow, live_movement_net: liveMovements }
  });
}

// 16. Concurrent duplicate-open guard
{
  const a = await post('/api/register/open', { counter_name: 'Mobile', opening_cash: 10 });
  const b = await post('/api/register/open', { counter_name: 'Mobile', opening_cash: 10 });
  out.push({ name: '10_duplicate_open', status: 0, body: { a: a.status, b: b.status, b_error: b.body?.error } });
}

// 17. Movement idempotency on the Mobile session
{
  const id = db.prepare("SELECT id FROM register_sessions WHERE counter_name='Mobile' AND status='OPEN'").get() as any;
  const body = { session_id: id.id, type: 'CASH_IN', amount: 5, reason: 'Idem', client_request_id: 'mov-idem-1' };
  const a = await post('/api/register/movement', body);
  const b = await post('/api/register/movement', body);
  out.push({ name: '11_movement_idempotency', status: 0, body: { a: a.status, b: b.status, same: a.body?.movement?.id === b.body?.movement?.id, rows: db.prepare("SELECT COUNT(*) c FROM register_cash_movements WHERE reason='Idem'").get() } });
}

// 18. Movement with a forged future date
{
  const id = db.prepare("SELECT id FROM register_sessions WHERE counter_name='Mobile' AND status='OPEN'").get() as any;
  const r = await post('/api/register/movement', { session_id: id.id, type: 'CASH_OUT', amount: 2, reason: 'Future-dated', date: '2099-01-01T00:00:00.000Z' });
  out.push({ name: '12_movement_future_date', status: r.status, body: { id: r.body?.movement?.id, date: r.body?.movement?.date } });
}

// 19. Negative opening float
out.push({ name: '13_negative_float', ...(await post('/api/register/open', { counter_name: 'Back', opening_cash: -5 })) });

// 20. Close with invalid counted cash
{
  const id = db.prepare("SELECT id FROM register_sessions WHERE counter_name='Mobile' AND status='OPEN'").get() as any;
  out.push({ name: '14_close_negative_count', ...(await post('/api/register/close', { session_id: id.id, counted_cash: -1 })) });
  out.push({ name: '15_close_nan_count', ...(await post('/api/register/close', { session_id: id.id, counted_cash: 'abc' })) });
}

console.log(JSON.stringify(out, null, 2));
server.close();
process.exit(0);

// Phase 6 audit: offline sync parity.
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = '/tmp/opencode/audit-phase0/phase6.sqlite';
process.env.HARDWARE_DISABLED = '1';

import fs from 'fs';

const repo = '/home/admin/VibeCoding/JaziraERP';
const dbFile = process.env.DATABASE_PATH;
for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(dbFile + s); } catch {} }

const mod: any = await import(`file://${repo}/server/index.ts`);
const app = mod.default;
const dbMod: any = await import(`file://${repo}/server/db/index.ts`);
const db = dbMod.getDb();
const now = new Date().toISOString();

db.prepare(`INSERT INTO product_families (id,name,category,type,created_at,updated_at) VALUES ('f','F','C','RESALE',?,?)`).run(now, now);
db.prepare(`INSERT INTO products (id,family_id,name,size_label,barcode,stock_quantity,retail_price,wholesale_price,is_service,created_at,updated_at)
  VALUES ('p','f','P','Piece','619000000061',100,10,8,0,?,?)`).run(now, now);
db.prepare(`INSERT INTO customers (id,name,type,wallet_balance,credit_limit,created_at,updated_at)
  VALUES ('c','Client','RETAIL',0,100,?,?)`).run(now, now);
db.prepare(`INSERT INTO cashiers (id,name,pin,role,active,created_at) VALUES ('cash1','Ahmed','0000','CASHIER',1,?)`).run(now);
db.prepare(`INSERT INTO container_types (id,name,capacity_liters,stock_quantity,created_at) VALUES ('ct','Bidon',5,10,?)`).run(now);

const server = app.listen(3127, '127.0.0.1');
await new Promise<void>(r => server.once('listening', () => r()));
const base = 'http://127.0.0.1:3127';

const out: any[] = [];
const post = async (p: string, b: any) => {
  const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const flush = (op: any) => post('/api/sync/flush', { operations: [op] });
const saleOp = (id: string, payload: any) => ({
  temp_client_id: id,
  action_type: 'SALE',
  payload: { temp_client_id: id, client_request_id: id, date: now, ...payload }
});

// Open a session
const sess = await post('/api/register/open', { counter_name: 'Countertop', opening_cash: 0 });
const sessionId = sess.body.id;

// A. Offline credit sale above the customer's limit
{
  const r = await flush(saleOp('off-credit', {
    session_id: sessionId,
    customer_id: 'c',
    items: [{ product_id: 'p', quantity: 15, unit_price: 10 }],
    cash_paid: 0,
    credit_amount: 150
  }));
  out.push({
    name: 'A_credit_over_limit',
    status: r.status,
    body: {
      reconciled: r.body?.reconciled?.length,
      failed: r.body?.failed,
      ticket: db.prepare("SELECT remaining_amount FROM customer_debt_tickets ORDER BY created_at DESC LIMIT 1").get()
    }
  });
}

// B. Offline sale with a cashier in the payload
{
  const r = await flush(saleOp('off-cashier', {
    session_id: sessionId,
    cashier_id: 'cash1',
    cashier_name: 'Ahmed',
    items: [{ product_id: 'p', quantity: 1, unit_price: 10 }],
    cash_paid: 10
  }));
  out.push({
    name: 'B_cashier',
    status: r.status,
    body: { sale: db.prepare("SELECT cashier_id, cashier_name FROM sales WHERE synced_from_client_id = 'off-cashier'").get() }
  });
}

// D. Container RETURN with correction=true beyond what is owed
{
  await flush({
    temp_client_id: 'cont-give',
    action_type: 'CONTAINER_TRANSACTION',
    payload: { customer_id: 'c', container_type_id: 'ct', action: 'GIVE', quantity: 2, date: now }
  });
  const stockAfterGive: any = db.prepare("SELECT stock_quantity FROM container_types WHERE id='ct'").get();
  const r = await flush({
    temp_client_id: 'cont-return',
    action_type: 'CONTAINER_TRANSACTION',
    payload: { customer_id: 'c', container_type_id: 'ct', action: 'RETURN', quantity: 5, correction: true, date: now }
  });
  out.push({
    name: 'D_container_correction',
    status: r.status,
    body: {
      failed: r.body?.failed,
      stock_after_give: stockAfterGive.stock_quantity,
      stock_after_return: db.prepare("SELECT stock_quantity FROM container_types WHERE id='ct'").get(),
      owed: db.prepare("SELECT quantity_owed FROM customer_container_loans WHERE customer_id='c' AND container_type_id='ct'").get()
    }
  });
}

// E. Lost online response: online container GIVE then the same queued payload
{
  const online = await post('/api/containers/transactions', {
    customer_id: 'c', container_type_id: 'ct', action: 'GIVE', quantity: 1, notes: 'online attempt'
  });
  await flush({
    temp_client_id: 'cont-dup',
    action_type: 'CONTAINER_TRANSACTION',
    payload: { customer_id: 'c', container_type_id: 'ct', action: 'GIVE', quantity: 1, notes: 'online attempt', date: now }
  });
  out.push({
    name: 'E_container_duplicate',
    status: online.status,
    body: {
      give_tx: db.prepare("SELECT COUNT(*) c FROM container_transactions WHERE customer_id='c' AND container_type_id='ct' AND action='GIVE'").get(),
      owed: db.prepare("SELECT quantity_owed FROM customer_container_loans WHERE customer_id='c' AND container_type_id='ct'").get()
    }
  });
}

// F. Stale offline price overwrites a newer price
{
  db.prepare("UPDATE products SET retail_price = 12 WHERE id='p'").run();
  await flush({
    temp_client_id: 'price-stale',
    action_type: 'PRICE_STOCK_EDIT',
    payload: { product_id: 'p', retail_price: 10, stock_delta: 0, date: now }
  });
  out.push({
    name: 'F_stale_price',
    status: 0,
    body: { retail_price: db.prepare("SELECT retail_price FROM products WHERE id='p'").get() }
  });
}

// G. Cash movement with a forged future date
{
  const r = await flush({
    temp_client_id: 'mov-future',
    action_type: 'CASH_MOVEMENT',
    payload: { session_id: sessionId, type: 'CASH_IN', amount: 5, reason: 'x', date: '2099-01-01T00:00:00.000Z' }
  });
  out.push({
    name: 'G_movement_date',
    status: r.status,
    body: {
      reconciled: r.body?.reconciled?.length,
      failed: r.body?.failed,
      stored: db.prepare("SELECT date FROM register_cash_movements WHERE reason='x'").get()
    }
  });
}

// H. Offline sale reusing an existing cheque number
{
  const online = await post('/api/sales', {
    session_id: sessionId,
    items: [{ product_id: 'p', quantity: 1, unit_price: 10 }],
    cash_paid: 0,
    check_paid: 10,
    check_number: 'CHQ-PARITY-1',
    check_bank: 'BIAT'
  });
  const offline = await flush(saleOp('off-cheque-dup', {
    session_id: sessionId,
    items: [{ product_id: 'p', quantity: 1, unit_price: 10 }],
    cash_paid: 0,
    check_paid: 10,
    check_number: 'CHQ-PARITY-1',
    check_bank: 'BIAT'
  }));
  out.push({
    name: 'H_duplicate_cheque',
    status: offline.status,
    body: {
      online: online.status,
      failed: offline.body?.failed,
      papers: db.prepare("SELECT COUNT(*) c FROM commercial_paper WHERE paper_number='CHQ-PARITY-1'").get()
    }
  });
}

// I. Offline magnitude ceiling bypass
{
  const r = await flush(saleOp('off-huge', {
    session_id: sessionId,
    items: [{ product_id: 'p', quantity: 2_000_000, unit_price: 0 }],
    cash_paid: 0
  }));
  out.push({
    name: 'I_huge_qty',
    status: r.status,
    body: {
      reconciled: r.body?.reconciled?.length,
      failed: r.body?.failed,
      stock: db.prepare("SELECT stock_quantity FROM products WHERE id='p'").get()
    }
  });
}

// C. Sale flushed after the session closed
{
  const close = await post('/api/register/close', { session_id: sessionId, counted_cash: 0 });
  const r = await flush(saleOp('off-after-close', {
    session_id: sessionId,
    items: [{ product_id: 'p', quantity: 1, unit_price: 10 }],
    cash_paid: 10
  }));
  out.push({
    name: 'C_after_close',
    status: r.status,
    body: {
      close: close.status,
      reconciled: r.body?.reconciled?.length,
      sale: db.prepare("SELECT session_id, cash_paid FROM sales WHERE synced_from_client_id='off-after-close'").get(),
      open_sessions: db.prepare("SELECT COUNT(*) c FROM register_sessions WHERE status='OPEN'").get()
    }
  });
}

console.log(JSON.stringify(out, null, 2));
server.close();
process.exit(0);

// Phase 1 audit, part 3: raw JSON edge values, receipt-number concurrency,
// idempotency claim release. Same isolated-DB pattern.
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = '/tmp/opencode/audit-phase0/phase1c.sqlite';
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
  VALUES ('s', 'SES-C-1', 'Countertop', ?, 0, 0, 'OPEN')`).run(now);
db.prepare(`INSERT INTO product_families (id, name, category, type, created_at, updated_at)
  VALUES ('f', 'F', 'T', 'RESALE', ?, ?)`).run(now, now);
db.prepare(`INSERT INTO products (id, family_id, name, size_label, barcode, stock_quantity, retail_price, wholesale_price, is_service, created_at, updated_at)
  VALUES ('p', 'f', 'P', 'Piece', '619000000010', 100000, 10.000, 8.000, 0, ?, ?)`).run(now, now);

const server = app.listen(3116, '127.0.0.1');
await new Promise<void>(r => server.once('listening', () => r()));
const base = 'http://127.0.0.1:3116';

const out: any[] = [];
const raw = async (name: string, bodyText: string) => {
  const res = await fetch(base + '/api/sales', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: bodyText });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { json = text.slice(0, 160); }
  out.push({ name, status: res.status, body: json?.error ? { error: json.error } : { id: json?.id } });
  return { status: res.status, json };
};

// 1. Raw JSON numbers that parse to Infinity
await raw('1_infinity_unit_price', '{"session_id":"s","items":[{"product_id":"p","quantity":1,"unit_price":1e999}],"cash_paid":0}');
await raw('2_infinity_cash', '{"session_id":"s","items":[{"product_id":"p","quantity":1,"unit_price":10}],"cash_paid":1e999}');
await raw('3_infinity_quantity', '{"session_id":"s","items":[{"product_id":"p","quantity":1e999,"unit_price":10}],"cash_paid":10}');

// 4. Idempotency claim released after a validation failure
const failed = await raw('4a_bad_payload_with_request_id',
  '{"session_id":"s","items":[{"product_id":"p","quantity":1,"unit_price":10}],"cash_paid":9,"client_request_id":"audit-release-1"}');
const retried = await raw('4b_same_request_id_after_fix',
  '{"session_id":"s","items":[{"product_id":"p","quantity":1,"unit_price":10}],"cash_paid":10,"client_request_id":"audit-release-1"}');
out.push({ name: '4c_release_check', status: 0, body: { failed: failed.status, retried: retried.status } });

// 5. Receipt number under 10 parallel sales
{
  const bodies = Array.from({ length: 10 }, (_, i) =>
    JSON.stringify({ session_id: 's', items: [{ product_id: 'p', quantity: 1, unit_price: 10 }], cash_paid: 10, customer_id: null, _i: i })
  );
  const responses = await Promise.all(bodies.map(b => fetch(base + '/api/sales', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: b
  }).then(async r => ({ status: r.status, body: await r.json().catch(() => null) }))));
  out.push({
    name: '5_parallel_receipts',
    status: 0,
    body: {
      statuses: responses.map(r => r.status),
      distinct_receipts: new Set(responses.map(r => r.body?.receipt_number).filter(Boolean)).size,
      successes: responses.filter(r => r.status === 201).length
    }
  });
}

// 6. Mixed tender recorded consistently
const mixed = await raw('6_mixed_tender', JSON.stringify({
  session_id: 's',
  items: [{ product_id: 'p', quantity: 10, unit_price: 10 }],
  cash_paid: 40, cash_tendered: 40,
  check_paid: 20, check_number: 'CHQ-MIX-1', check_bank: 'BIAT',
  traite_paid: 20, traite_number: 'TRT-MIX-1', traite_bank: 'BIAT', traite_due_date: '2026-12-01',
  transfer_paid: 10, transfer_reference: 'VIR-MIX-1', transfer_bank: 'BIAT',
  card_paid: 10
}));
out.push({
  name: '6a_mixed_row',
  status: 0,
  body: db.prepare(`SELECT cash_paid, check_paid, card_paid, traite_paid, transfer_paid, total_ttc, transfer_status FROM sales ORDER BY created_at DESC LIMIT 1`).get()
});
out.push({
  name: '6b_mixed_papers',
  status: 0,
  body: db.prepare(`SELECT type, amount, paper_number FROM commercial_paper ORDER BY created_at DESC LIMIT 2`).all()
});

// 7. Unknown customer
await raw('7_unknown_customer', JSON.stringify({
  session_id: 's', customer_id: 'nope', items: [{ product_id: 'p', quantity: 1, unit_price: 10 }], cash_paid: 10
}));

console.log(JSON.stringify(out, null, 2));
server.close();
process.exit(0);

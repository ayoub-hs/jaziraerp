// Phase 2 audit: refunds. Isolated DB, real HTTP.
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = '/tmp/opencode/audit-phase0/phase2.sqlite';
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
  VALUES ('s', 'SES-R-1', 'Countertop', ?, 100, 100, 'OPEN')`).run(now);
db.prepare(`INSERT INTO product_families (id, name, category, type, created_at, updated_at)
  VALUES ('f', 'F', 'T', 'RESALE', ?, ?)`).run(now, now);
db.prepare(`INSERT INTO products (id, family_id, name, size_label, barcode, stock_quantity, retail_price, wholesale_price, is_service, created_at, updated_at)
  VALUES ('p', 'f', 'Produit', 'Piece', '619000000021', 100, 10.000, 8.000, 0, ?, ?)`).run(now, now);
db.prepare(`INSERT INTO products (id, family_id, name, size_label, barcode, stock_quantity, retail_price, wholesale_price, is_service, created_at, updated_at)
  VALUES ('pp', 'f', 'Pack', 'Pack', NULL, 100, 10.000, 8.000, 0, ?, ?)`).run(now, now);
db.prepare(`INSERT INTO product_pack_sizes (id, product_id, pack_label, multiplier, price_override)
  VALUES ('pack6', 'pp', 'Pack x6', 6, 60.000)`).run();
db.prepare(`INSERT INTO products (id, family_id, name, size_label, barcode, stock_quantity, retail_price, wholesale_price, is_service, created_at, updated_at)
  VALUES ('ps', 'f', 'Service', 'Piece', NULL, 0, 1.000, 1.000, 1, ?, ?)`).run(now, now);
db.prepare(`INSERT INTO customers (id, name, type, wallet_balance, created_at, updated_at)
  VALUES ('c', 'Client', 'RETAIL', 0, ?, ?)`).run(now, now);

const server = app.listen(3118, '127.0.0.1');
await new Promise<void>(r => server.once('listening', () => r()));
const base = 'http://127.0.0.1:3118';

const out: any[] = [];
const post = async (path: string, body: any) => {
  const res = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { json = text.slice(0, 200); }
  return { status: res.status, body: json };
};

async function makeSale(over: any) {
  const r = await post('/api/sales', {
    session_id: 's',
    items: [{ product_id: 'p', quantity: 2, unit_price: 10 }],
    cash_paid: 20,
    ...over
  });
  return r;
}

const refund = async (name: string, saleId: string, body: any) => {
  const r = await post(`/api/sales/${saleId}/refund`, body);
  out.push({
    name,
    status: r.status,
    body: r.body?.error
      ? { error: r.body.error }
      : { total: r.body?.total_refunded, cash: r.body?.cash_refunded, wallet: r.body?.wallet_refunded, credit: r.body?.credit_reduced, status: r.body?.sale_status }
  });
  return r;
};
const items = (saleBody: any) => (saleBody.items || []).map((i: any) => ({ sale_item_id: i.id, quantity: i.quantity }));

// 1. Cheque-only sale → can it be refunded?
{
  const sale = await makeSale({ cash_paid: 0, check_paid: 20, check_number: 'CHQ-REF-1', check_bank: 'BIAT' });
  out.push({ name: '1_cheque_sale', status: sale.status, body: { id: sale.body?.id, total: sale.body?.total_ttc } });
  await refund('1_cheque_refund', sale.body.id, { items: items(sale.body) });
}

// 2. Card-only sale
{
  const sale = await makeSale({ cash_paid: 0, card_paid: 20 });
  await refund('2_card_refund', sale.body.id, { items: items(sale.body) });
}

// 3. Transfer-only sale
{
  const sale = await makeSale({ cash_paid: 0, transfer_paid: 20, transfer_reference: 'VIR-1', transfer_bank: 'BIAT' });
  await refund('3_transfer_refund', sale.body.id, { items: items(sale.body) });
}

// 4. Traite sale (customer)
{
  const sale = await makeSale({ customer_id: 'c', cash_paid: 0, traite_paid: 20, traite_number: 'TRT-REF-1', traite_bank: 'BIAT', traite_due_date: '2026-12-01' });
  await refund('4_traite_refund', sale.body.id, { items: items(sale.body) });
}

// 5. Mixed cash + cheque: full cash refund should be capped at cash_paid
{
  const sale = await makeSale({ cash_paid: 10, cash_tendered: 10, check_paid: 10, check_number: 'CHQ-REF-2', check_bank: 'BIAT' });
  await refund('5_mixed_full_cash', sale.body.id, { items: items(sale.body), cash_refunded: 20 });
  await refund('5b_mixed_cash_only', sale.body.id, { items: items(sale.body), cash_refunded: 10, wallet_refunded: 0, credit_reduced: 0 });
  out.push({ name: '5c_sale_after', status: 0, body: db.prepare("SELECT status FROM sales WHERE id = ?").get(sale.body.id) });
}

// 6. Cash sale refund: happy path, stock, status, wallet/cash
{
  const stockBefore: any = db.prepare("SELECT stock_quantity FROM products WHERE id='p'").get();
  const sale = await makeSale({});
  const r = await refund('6_cash_refund', sale.body.id, { items: items(sale.body) });
  const stockAfter: any = db.prepare("SELECT stock_quantity FROM products WHERE id='p'").get();
  out.push({ name: '6b_stock_delta', status: 0, body: { before: stockBefore.stock_quantity, after: stockAfter.stock_quantity } });
  out.push({ name: '6c_sale_status', status: 0, body: db.prepare("SELECT status FROM sales WHERE id = ?").get(sale.body.id) });
  out.push({ name: '6d_refund_row', status: 0, body: db.prepare("SELECT total_refunded, cash_refunded, wallet_refunded, credit_reduced, session_id FROM refunds WHERE id = ?").get(r.body?.id) });
}

// 7. Pack refund restores multiplier units
{
  const sale = await post('/api/sales', {
    session_id: 's',
    items: [{ product_id: 'pp', pack_size_id: 'pack6', quantity: 2, unit_price: 60 }],
    cash_paid: 120
  });
  const stockBefore: any = db.prepare("SELECT stock_quantity FROM products WHERE id='pp'").get();
  const r = await refund('7_pack_partial_refund', sale.body.id, {
    items: [{ sale_item_id: sale.body.items[0].id, quantity: 1 }]
  });
  const stockAfter: any = db.prepare("SELECT stock_quantity FROM products WHERE id='pp'").get();
  out.push({ name: '7b_pack_stock', status: 0, body: { stock_before: stockBefore.stock_quantity, stock_after: stockAfter.stock_quantity, refunded: r.body?.total_refunded } });
}

// 8. Service refund does not touch stock
{
  const sale = await post('/api/sales', { session_id: 's', items: [{ product_id: 'ps', quantity: 5, unit_price: 1 }], cash_paid: 5 });
  const stockBefore: any = db.prepare("SELECT stock_quantity FROM products WHERE id='ps'").get();
  await refund('8_service_refund', sale.body.id, { items: items(sale.body) });
  const stockAfter: any = db.prepare("SELECT stock_quantity FROM products WHERE id='ps'").get();
  out.push({ name: '8b_service_stock', status: 0, body: { before: stockBefore.stock_quantity, after: stockAfter.stock_quantity } });
}

// 9. Over-quantity and double full refund
{
  const sale = await makeSale({});
  await refund('9a_first_full', sale.body.id, { items: items(sale.body) });
  await refund('9b_second_full', sale.body.id, { items: items(sale.body) });
  const sale2 = await makeSale({});
  await refund('9c_over_qty', sale2.body.id, { items: [{ sale_item_id: sale2.body.items[0].id, quantity: 3 }] });
  await refund('9d_fractional', sale2.body.id, { items: [{ sale_item_id: sale2.body.items[0].id, quantity: 0.5 }] });
}

// 10. Refund date manipulation
{
  const sale = await makeSale({});
  await refund('10a_future_date', sale.body.id, { items: [ { sale_item_id: sale.body.items[0].id, quantity: 1 } ], date: '2099-12-31T23:00:00.000Z' });
  const sale2 = await makeSale({});
  await refund('10b_invalid_date', sale2.body.id, { items: [ { sale_item_id: sale2.body.items[0].id, quantity: 1 } ], date: 'not-a-date' });
  out.push({ name: '10c_dates', status: 0, body: db.prepare('SELECT date FROM refunds ORDER BY created_at DESC LIMIT 2').all() });
}

// 11. Credit sale: full refund must reduce the debt ticket
{
  const sale = await makeSale({ customer_id: 'c', cash_paid: 0, credit_amount: 20 });
  out.push({ name: '11a_ticket_before', status: 0, body: db.prepare("SELECT remaining_amount, status FROM customer_debt_tickets WHERE sale_id = ?").get(sale.body.id) });
  await refund('11b_credit_refund', sale.body.id, { items: items(sale.body) });
  out.push({ name: '11c_ticket_after', status: 0, body: db.prepare("SELECT remaining_amount, status FROM customer_debt_tickets WHERE sale_id = ?").get(sale.body.id) });
}

// 12. Credit sale with partial refund that would leave debt > goods
{
  const sale = await makeSale({ customer_id: 'c', cash_paid: 0, credit_amount: 20 });
  await refund('12_partial_leaves_debt', sale.body.id, { items: [{ sale_item_id: sale.body.items[0].id, quantity: 1 }] });
  out.push({ name: '12b_ticket', status: 0, body: db.prepare("SELECT remaining_amount, status FROM customer_debt_tickets WHERE sale_id = ?").get(sale.body.id) });
}

// 13. Idempotent replay
{
  const sale = await makeSale({});
  const body = { items: [{ sale_item_id: sale.body.items[0].id, quantity: 1 }], client_request_id: 'refund-idem-1' };
  const a = await refund('13a_idem_first', sale.body.id, body);
  const b = await refund('13b_idem_replay', sale.body.id, body);
  out.push({ name: '13c_same_refund', status: 0, body: { first: a.body?.id, second: b.body?.id, refunds: db.prepare('SELECT COUNT(*) c FROM refunds').get() } });
}

// 14. Ten parallel refunds of the last remaining unit
{
  const sale = await makeSale({});
  const saleItemId = sale.body.items[0].id;
  const responses = await Promise.all(Array.from({ length: 10 }, (_, i) =>
    post(`/api/sales/${sale.body.id}/refund`, { items: [{ sale_item_id: saleItemId, quantity: 1 }], client_request_id: `refund-race-${i}` })
  ));
  out.push({ name: '14_parallel', status: 0, body: { statuses: responses.map(r => r.status), refunded_qty: db.prepare('SELECT quantity_refunded FROM sale_items WHERE id = ?').get(saleItemId) } });
}

// 15. Refund into wallet for a customer cash sale
{
  const sale = await makeSale({ customer_id: 'c', cash_paid: 20 });
  await refund('15a_wallet_from_cash', sale.body.id, { items: items(sale.body), wallet_refunded: 20 });
  out.push({ name: '15b_wallet', status: 0, body: db.prepare("SELECT wallet_balance FROM customers WHERE id='c'").get() });
}

console.log(JSON.stringify(out, null, 2));
server.close();
process.exit(0);

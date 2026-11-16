// Phase 1 audit: sales / tender allocation. Runs the real Express app against
// an isolated database seeded with known fixtures. Prints observations only;
// findings are written up in docs/audit-2026-11-15/10_SALES.md.
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = '/tmp/opencode/audit-phase0/phase1.sqlite';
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

// ---------- fixtures ----------
db.prepare(`INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
  VALUES ('sess-open', 'SES-AUDIT-1', 'Countertop', ?, 100, 100, 'OPEN')`).run(now);
db.prepare(`INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, counted_cash, expected_cash, status)
  VALUES ('sess-closed', 'SES-AUDIT-2', 'Countertop', ?, 100, 100, 100, 'CLOSED')`).run(now);

db.prepare(`INSERT INTO product_families (id, name, category, type, created_at, updated_at)
  VALUES ('fam-audit', 'Audit Family', 'Test', 'RESALE', ?, ?)`).run(now, now);
db.prepare(`INSERT INTO products (id, family_id, name, size_label, barcode, stock_quantity, cost_reference, retail_price, wholesale_price, is_service, created_at, updated_at)
  VALUES ('p1', 'fam-audit', 'Produit Audit', 'Piece', '619000000001', 100, 5, 10.000, 8.000, 0, ?, ?)`).run(now, now);
db.prepare(`INSERT INTO products (id, family_id, name, size_label, barcode, stock_quantity, retail_price, wholesale_price, is_service, created_at, updated_at)
  VALUES ('p-service', 'fam-audit', 'Photocopie', 'Piece', NULL, 0, 0.100, 0.100, 1, ?, ?)`).run(now, now);
db.prepare(`INSERT INTO products (id, family_id, name, size_label, barcode, stock_quantity, retail_price, wholesale_price, is_service, created_at, updated_at)
  VALUES ('p-pack', 'fam-audit', 'Pack Audit', 'Pack', NULL, 100, 10.000, 8.000, 0, ?, ?)`).run(now, now);
db.prepare(`INSERT INTO product_pack_sizes (id, product_id, pack_label, multiplier, price_override)
  VALUES ('pack6', 'p-pack', 'Pack x6', 6, 55.000)`).run();

db.prepare(`INSERT INTO customers (id, name, type, reseller_discount_percent, wallet_balance, created_at, updated_at)
  VALUES ('c-retail', 'Client Detail', 'RETAIL', 0, 50.000, ?, ?)`).run(now, now);
db.prepare(`INSERT INTO customers (id, name, type, reseller_discount_percent, wallet_balance, created_at, updated_at)
  VALUES ('c-wholesale', 'Grossiste', 'WHOLESALE', 0, 0, ?, ?)`).run(now, now);

const server = app.listen(3114, '127.0.0.1');
await new Promise<void>(r => server.once('listening', () => r()));
const base = 'http://127.0.0.1:3114';

type Result = { name: string; status: number; body: any };
const results: Result[] = [];
const sale = async (name: string, body: any) => {
  const res = await fetch(base + '/api/sales', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { json = text.slice(0, 200); }
  results.push({ name, status: res.status, body: json });
  return { status: res.status, body: json as any };
};
const row = (sql: string, ...args: any[]) => db.prepare(sql).get(...args);
const all = (sql: string, ...args: any[]) => db.prepare(sql).all(...args);

const baseSale = (over: any = {}) => ({
  session_id: 'sess-open',
  items: [{ product_id: 'p1', quantity: 1, unit_price: 10 }],
  cash_paid: 10,
  ...over
});

// 1. Client-supplied price override
await sale('1_price_override_0.001', {
  session_id: 'sess-open',
  items: [{ product_id: 'p1', quantity: 1, unit_price: 0.001 }],
  cash_paid: 0.001
});
{
  const r = row(`SELECT si.unit_price, si.catalog_unit_price, si.line_total, s.total_ttc
                 FROM sale_items si JOIN sales s ON s.id = si.sale_id
                 ORDER BY s.created_at DESC LIMIT 1`);
  results.push({ name: '1_row_check', status: 0, body: r });
}

// 2. Free sale
await sale('2_zero_price', {
  session_id: 'sess-open',
  items: [{ product_id: 'p1', quantity: 1, unit_price: 0 }],
  cash_paid: 0
});

// 3. Tender mismatch
await sale('3_tender_short', baseSale({ cash_paid: 9 }));

// 4. Client-supplied change_given is ignored
await sale('4_change_ignored', baseSale({ cash_paid: 10, cash_tendered: 20, change_given: 999 }));

// 5. Wallet overdraw
await sale('5_wallet_overdraw', baseSale({ cash_paid: 0, wallet_paid: 60, customer_id: 'c-retail' }));

// 6. Wallet exact
await sale('6_wallet_exact', baseSale({ cash_paid: 0, wallet_paid: 10, customer_id: 'c-retail' }));
results.push({
  name: '6_wallet_after',
  status: 0,
  body: row(`SELECT wallet_balance FROM customers WHERE id = 'c-retail'`)
});

// 7/8. Credit and traite without customer
await sale('7_credit_no_customer', baseSale({ cash_paid: 0, credit_amount: 10 }));
await sale('8_traite_no_customer', baseSale({ cash_paid: 0, traite_paid: 10 }));

// 9. Pack multiplier stock deduction
await sale('9_pack', {
  session_id: 'sess-open',
  items: [{ product_id: 'p-pack', pack_size_id: 'pack6', quantity: 2, unit_price: 55 }],
  cash_paid: 110
});
results.push({
  name: '9_pack_row',
  status: 0,
  body: row(`SELECT si.base_stock_deducted, si.pack_multiplier, p.stock_quantity
             FROM sale_items si JOIN products p ON p.id = si.product_id
             ORDER BY si.rowid DESC LIMIT 1`)
});

// 10. Backdated sale
await sale('10_backdated_1999', baseSale({ date: '1999-01-01T00:00:00.000Z' }));
results.push({
  name: '10_backdated_row',
  status: 0,
  body: row(`SELECT date, receipt_number FROM sales ORDER BY created_at DESC LIMIT 1`)
});

// 11. Forged cashier attribution
await sale('11_cashier_forged', baseSale({ cashier_id: 'does-not-exist', cashier_name: 'Fantome' }));
results.push({
  name: '11_cashier_row',
  status: 0,
  body: row(`SELECT cashier_id, cashier_name FROM sales ORDER BY created_at DESC LIMIT 1`)
});

// 12. Idempotent replay
const idemBody = { ...baseSale(), client_request_id: 'audit-sale-idem-1' };
const first = await sale('12_idem_first', idemBody);
const second = await sale('12_idem_replay', idemBody);
results.push({
  name: '12_idem_same_id',
  status: 0,
  body: {
    first_id: first.body?.id,
    second_id: second.body?.id,
    sales_with_that_id: row(`SELECT COUNT(*) c FROM sales WHERE id = ?`, first.body?.id)?.c
  }
});

// 13. Same request id, different payload
await sale('13_idem_conflict', { ...baseSale(), client_request_id: 'audit-sale-idem-1', cash_paid: 11, cash_tendered: 11 });

// 14. Duplicate cheque number across two sales
await sale('14_cheque_1', baseSale({ cash_paid: 0, check_paid: 10, check_number: 'CHQ-DUP-777', check_bank: 'BIAT' }));
await sale('15_cheque_2', baseSale({ cash_paid: 0, check_paid: 10, check_number: 'CHQ-DUP-777', check_bank: 'BIAT' }));
results.push({
  name: '15_duplicate_cheques',
  status: 0,
  body: all(`SELECT paper_number, amount, sale_id FROM commercial_paper WHERE paper_number = 'CHQ-DUP-777'`)
});

// 16. Sale on a closed session
await sale('16_closed_session', { ...baseSale(), session_id: 'sess-closed' });

// 17. Negative global discount
await sale('17_negative_discount', baseSale({ total_discount: -10, cash_paid: 20 }));
results.push({
  name: '17_negative_discount_row',
  status: 0,
  body: row(`SELECT total_discount, total_ttc, subtotal_ht FROM sales ORDER BY created_at DESC LIMIT 1`)
});

// 18. Discount above subtotal
await sale('18_discount_above_subtotal', baseSale({ total_discount: 11, cash_paid: 0 }));

// 19. Quantity zero / negative
await sale('19_qty_zero', baseSale({ items: [{ product_id: 'p1', quantity: 0, unit_price: 10 }] }));
await sale('20_qty_negative', baseSale({ items: [{ product_id: 'p1', quantity: -1, unit_price: 10 }] }));

// 21. Pack from another product
await sale('21_pack_wrong_product', baseSale({ items: [{ product_id: 'p1', pack_size_id: 'pack6', quantity: 1, unit_price: 55 }] }));

// 22. Service item does not deduct stock
await sale('22_service', { session_id: 'sess-open', items: [{ product_id: 'p-service', quantity: 10, unit_price: 0.1 }], cash_paid: 1 });
results.push({
  name: '22_service_row',
  status: 0,
  body: row(`SELECT base_stock_deducted FROM sale_items ORDER BY rowid DESC LIMIT 1`)
});

// 23. Quick add with arbitrary price
await sale('23_quick_add', { session_id: 'sess-open', items: [{ is_quick_add: true, quick_add_name: 'Article libre', quantity: 1, unit_price: 9999 }], cash_paid: 9999 });

// 24. Traite sale for a customer: paper + tender consistency
await sale('24_traite_ok', {
  session_id: 'sess-open',
  customer_id: 'c-wholesale',
  items: [{ product_id: 'p1', quantity: 1, unit_price: 8 }],
  cash_paid: 0,
  traite_paid: 8,
  traite_number: 'TRT-AUDIT-1',
  traite_bank: 'BIAT',
  traite_due_date: '2026-12-31'
});
results.push({
  name: '24_traite_papers',
  status: 0,
  body: all(`SELECT paper_number, type, direction, amount, status, sale_id IS NOT NULL AS linked FROM commercial_paper WHERE paper_number = 'TRT-AUDIT-1'`)
});

// 25. Concurrent identical submissions with the same request id
{
  const body = { ...baseSale(), client_request_id: 'audit-sale-idem-race' };
  const [a, b] = await Promise.all([
    fetch(base + '/api/sales', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    fetch(base + '/api/sales', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  ]);
  const ja: any = await a.json().catch(() => null);
  const jb: any = await b.json().catch(() => null);
  results.push({
    name: '25_idem_race',
    status: 0,
    body: { a: a.status, b: b.status, same_id: ja?.id && ja.id === jb?.id, sale_count: row(`SELECT COUNT(*) c FROM sales WHERE id = ?`, ja?.id)?.c }
  });
}

// 26. Tax/total reconciliation on a fresh sale
await sale('26_tax_check', { session_id: 'sess-open', items: [{ product_id: 'p1', quantity: 3, unit_price: 3.333 }], cash_paid: 9.999 });
results.push({
  name: '26_tax_row',
  status: 0,
  body: row(`SELECT subtotal_ht, tva_amount, total_ttc, cash_paid, change_given FROM sales ORDER BY created_at DESC LIMIT 1`)
});

// 27. Stock after all catalog sales (informational)
results.push({
  name: '27_stock',
  status: 0,
  body: all(`SELECT id, stock_quantity FROM products WHERE id IN ('p1','p-pack','p-service') ORDER BY id`)
});

console.log(JSON.stringify(results, null, 2));
server.close();
process.exit(0);

// Phase 8 audit: instruments, compliance, reports, backups.
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = '/tmp/opencode/audit-phase0/phase8.sqlite';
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
  VALUES ('p','f','Produit','Piece','619000000111',1000,10,8,0,?,?)`).run(now, now);
db.prepare(`INSERT INTO customers (id,name,type,wallet_balance,created_at,updated_at) VALUES ('c','Client','RETAIL',0,?,?)`).run(now, now);
db.prepare(`INSERT INTO suppliers (id,name,created_at,updated_at) VALUES ('s','Fournisseur',?,?)`).run(now, now);

const server = app.listen(3130, '127.0.0.1');
await new Promise<void>(r => server.once('listening', () => r()));
const base = 'http://127.0.0.1:3130';

const out: any[] = [];
const post = async (p: string, b: any) => {
  const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const put = async (p: string, b: any) => {
  const r = await fetch(base + p, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const get = async (p: string) => {
  const r = await fetch(base + p);
  const text = await r.text();
  let body: any = null;
  try { body = JSON.parse(text); } catch { body = text.slice(0, 200); }
  return { status: r.status, body, text, headers: r.headers };
};

const session = await post('/api/register/open', { counter_name: 'Countertop', opening_cash: 0 });

// 1. Mixed-tender sale: only cash should count as cash-in on a cash basis
{
  const sale = await post('/api/sales', {
    session_id: session.body.id,
    customer_id: 'c',
    items: [{ product_id: 'p', quantity: 10, unit_price: 10 }],
    cash_paid: 20, cash_tendered: 20,
    check_paid: 30, check_number: 'CHQ-P8-1', check_bank: 'BIAT',
    card_paid: 10,
    traite_paid: 20, traite_number: 'TRT-P8-1', traite_bank: 'BIAT', traite_due_date: '2026-12-01',
    transfer_paid: 20, transfer_reference: 'VIR-P8-1', transfer_bank: 'BIAT'
  });
  const flow = await get('/api/accounting/cash-flow');
  out.push({
    name: '01_mixed_sale_cashflow',
    status: sale.status,
    body: { total: sale.body?.total_ttc, money_in: flow.body?.money_in, total_in: flow.body?.total_inflow ?? flow.body?.money_in?.total_in }
  });
}

// 2. Customer payment by cheque is counted as money-in regardless of method
{
  const pay = await post('/api/customers/c/payments', { amount: 50, payment_method: 'Cheque', notes: 'chèque' });
  const flow = await get('/api/accounting/cash-flow');
  out.push({ name: '02_cheque_payment_in', status: pay.status, body: { money_in: flow.body?.money_in } });
}

// 3. Purchase paid by cheque counts as money-out; bank expense counts as cash-out
{
  const purchase = await post('/api/purchases', {
    supplier_id: 's', payment_method: 'CHEQUE', check_number: 'CHQ-SUP-P8', check_bank: 'BIAT',
    items: [{ item_type: 'RESALE_PRODUCT', product_id: 'p', quantity: 4, unit_cost: 10 }]
  });
  await post('/api/accounting/expenses', { category: 'Rent', amount: 15, payment_source: 'BANK_OTHER' });
  const flow = await get('/api/accounting/cash-flow');
  out.push({ name: '03_outflows', status: purchase.status, body: { money_out: flow.body?.money_out, net: flow.body?.net_cash_flow } });
}

// 4. Manual commercial paper: duplicate number, arbitrary status, backwards transition
{
  const create = () => post('/api/commercial-paper', {
    paper_number: 'CHQ-MANUAL-1', type: 'CHEQUE', direction: 'RECEIVED',
    bank_name: 'BIAT', amount: 100, drawer_name: 'Client X', status: 'ENCAISSE',
    issue_date: '2026-11-01'
  });
  const a = await create();
  const b = await create();
  const back = await put(`/api/commercial-paper/${a.body?.id}/status`, { status: 'EN_PORTEFEUILLE' });
  out.push({
    name: '04_paper_lifecycle',
    status: 0,
    body: {
      first: a.status,
      second: b.status,
      duplicate_rows: db.prepare("SELECT COUNT(*) c FROM commercial_paper WHERE paper_number='CHQ-MANUAL-1'").get(),
      backward_transition: { status: back.status, new_status: back.body?.status, deposit_date: back.body?.deposit_date },
      cashflow_effect: (await get('/api/accounting/cash-flow')).body?.money_in
    }
  });
}

// 5. TEJ XML escaping and enum validation
{
  const cert = await post('/api/withholding', {
    direction: 'RECEIVED', party_type: 'CUSTOMER', party_name: 'Client & Fils <SARL>',
    party_tax_id: '1234567/A/M/000', invoice_reference: 'FAC-1 & <2>',
    gross_amount: 100, rate_percent: 1.5
  });
  const xml = await get(`/api/withholding/${cert.body?.id}/tej-xml`);
  const invalidEnum = await post('/api/withholding', {
    direction: 'NOPE', party_type: 'ALIEN', party_name: 'X', gross_amount: 100, rate_percent: 1.5
  });
  const duplicate = await post('/api/withholding', {
    direction: 'RECEIVED', party_type: 'CUSTOMER', party_name: 'Client', invoice_reference: 'FAC-1 & <2>',
    gross_amount: 100, rate_percent: 1.5
  });
  out.push({
    name: '05_tej_xml',
    status: xml.status,
    body: {
      cert: cert.status,
      xml_invalid_amp: /&(?!amp;|lt;|gt;|quot;|apos;)/.test(xml.text),
      xml_snippet: xml.text.slice(0, 0) || xml.text.match(/<ReferenceFacture>.*<\/ReferenceFacture>/)?.[0],
      invalid_direction: { status: invalidEnum.status, error: invalidEnum.body?.error },
      duplicate_cert: duplicate.status,
      certs: db.prepare('SELECT COUNT(*) c FROM withholding_certificates').get()
    }
  });
}

// 6. Bulk export endpoint used by the UI
{
  const bulk = await get('/api/withholding/export/tej-xml?year=2026&month=11');
  out.push({ name: '06_bulk_export', status: bulk.status, body: bulk.body });
}

// 7. Report netting after a refund
{
  const refundSale = await post('/api/sales', {
    session_id: session.body.id, customer_id: 'c',
    items: [{ product_id: 'p', quantity: 10, unit_price: 10 }],
    cash_paid: 0, credit_amount: 100
  });
  const item = db.prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(refundSale.body.id) as any;
  await post(`/api/sales/${refundSale.body.id}/refund`, { items: [{ sale_item_id: item.id, quantity: 4 }], credit_reduced: 40 });
  const report = await get('/api/reports/sales-by-customer');
  out.push({ name: '07_report_net', status: report.status, body: report.body?.summary });
}

// 8. Inventory valuation report shape
{
  const val = await get('/api/reports/inventory-valuation');
  out.push({ name: '08_valuation', status: val.status, body: Array.isArray(val.body) ? { rows: val.body.length, sample: val.body[0] } : val.body });
}

console.log(JSON.stringify(out, null, 2));
server.close();
process.exit(0);

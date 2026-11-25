import fs from 'fs';
import path from 'path';

process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = '/tmp/opencode/inventory-golden.sqlite';

type Json = Record<string, any>;

const outDir = path.resolve('tests/golden');
const outFile = path.join(outDir, 'inventory-v2-golden.json');

function normalize(value: any): any {
  if (Array.isArray(value)) return value.map(normalize);
  if (!value || typeof value !== 'object') return value;
  const result: Json = {};
  for (const [key, raw] of Object.entries(value)) {
    if (/^(id|sale_id|session_id|refund_id|credit_note_id|purchase_id|supplier_id|customer_id|ticket_id|paper_id|receipt_number|refund_number|credit_note_number|invoice_number|purchase_number|ticket_number|paper_number|created_at|updated_at|date|printed_at|server_time|timestamp)$/i.test(key)) {
      continue;
    }
    result[key] = normalize(raw);
  }
  return result;
}

async function main() {
  const { app, request, resetTestDb, getDb } = await import('../tests/testApp.js');
  resetTestDb();
  const db = getDb();
  const now = new Date().toISOString();
  const day = '2026-03-15';

  // 13% sale profile for mixed-rate fixtures.
  db.prepare(`
    INSERT INTO tax_components (
      id, code, label, kind, calc_type, rate, fixed_amount, base,
      price_includes, in_vat_base, recoverable, applies_to,
      legal_reference, verification_status, effective_from, effective_to,
      active, notes, created_at, updated_at
    ) VALUES ('golden-vat-13', 'GOLDEN_VAT_13', 'TVA 13% golden', 'VAT', 'PERCENT', 13, NULL, 'LINE_GROSS',
      1, 0, 1, 'SALE', 'Golden fixture', 'DRAFT', NULL, NULL, 1, NULL, ?, ?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO tax_profiles (id, code, label, applies_to, active, notes, created_at, updated_at)
    VALUES ('golden-profile-13', 'GOLDEN_SALE_13', 'Ventes 13% golden', 'SALE', 1, NULL, ?, ?)
  `).run(now, now);
  db.prepare(`INSERT INTO tax_profile_components (profile_id, component_id, sort_order) VALUES ('golden-profile-13', 'golden-vat-13', 10)`).run();

  db.prepare(`
    INSERT INTO products (id, name, stock_quantity, low_stock_threshold, cost_reference, retail_price, wholesale_price, tax_profile_id, is_service, active, created_at, updated_at)
    VALUES ('golden-prod-19', 'Golden 19%', 100, 0, 5, 10, 8, 'tax-profile-sale-standard', 0, 1, ?, ?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO products (id, name, stock_quantity, low_stock_threshold, cost_reference, retail_price, wholesale_price, tax_profile_id, is_service, active, created_at, updated_at)
    VALUES ('golden-prod-13', 'Golden 13%', 100, 0, 5, 10, 8, 'golden-profile-13', 0, 1, ?, ?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO products (id, name, stock_quantity, low_stock_threshold, cost_reference, retail_price, wholesale_price, tax_profile_id, is_service, active, created_at, updated_at)
    VALUES ('golden-service', 'Golden service', 0, 0, 0, 10, 8, 'tax-profile-sale-standard', 1, 1, ?, ?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO customers (id, name, type, reseller_discount_percent, wallet_balance, created_at, updated_at)
    VALUES ('golden-customer', 'Golden customer', 'RETAIL', 0, 0, ?, ?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO suppliers (id, name, active, created_at, updated_at)
    VALUES ('golden-supplier', 'Golden supplier', 1, ?, ?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
    VALUES ('golden-session', 'GOLDEN-SES', 'Golden', '2026-03-01T00:00:00.000Z', 0, 0, 'OPEN')
  `).run();

  const sale = async (items: any[], extra: any = {}) => {
    const res = await request(app).post('/api/sales').send({
      session_id: 'golden-session',
      date: day,
      items,
      cash_paid: extra.cash_paid ?? 0,
      cash_tendered: extra.cash_tendered ?? extra.cash_paid ?? 0,
      ...extra
    });
    if (res.status !== 201) throw new Error(`sale failed ${res.status}: ${JSON.stringify(res.body)}`);
    const detail = await request(app).get(`/api/sales/${res.body.id}`);
    return detail.body;
  };

  const result: Json = { generated_from: 'legacy app before inventory-v2 swap', scenarios: {} };

  const sale19 = await sale([{ product_id: 'golden-prod-19', quantity: 2, unit_price: 10 }], { cash_paid: 20 });
  result.scenarios.sale19 = {
    total_ttc: sale19.total_ttc,
    subtotal_ht: sale19.subtotal_ht,
    tva_amount: sale19.tva_amount,
    tax_breakdown: sale19.tax_breakdown,
    items: sale19.items.map((item: any) => ({ quantity: item.quantity, line_total: item.line_total, tax_total: item.tax_total, net_total: item.net_total })),
    stock: Number(db.prepare("SELECT stock_quantity FROM products WHERE id='golden-prod-19'").get().stock_quantity)
  };

  const sale13 = await sale([{ product_id: 'golden-prod-13', quantity: 2, unit_price: 10 }], { cash_paid: 20 });
  result.scenarios.sale13 = {
    total_ttc: sale13.total_ttc,
    subtotal_ht: sale13.subtotal_ht,
    tva_amount: sale13.tva_amount,
    tax_breakdown: sale13.tax_breakdown
  };

  const mixed = await sale([
    { product_id: 'golden-prod-19', quantity: 1, unit_price: 10 },
    { product_id: 'golden-prod-13', quantity: 1, unit_price: 10 }
  ], { cash_paid: 20 });
  result.scenarios.mixed = {
    total_ttc: mixed.total_ttc,
    subtotal_ht: mixed.subtotal_ht,
    tva_amount: mixed.tva_amount,
    tax_breakdown: mixed.tax_breakdown
  };

  const lineDiscount = await sale([{ product_id: 'golden-prod-19', quantity: 1, unit_price: 10, discount_amount: 2 }], { cash_paid: 8 });
  result.scenarios.line_discount = {
    total_ttc: lineDiscount.total_ttc,
    tax_breakdown: lineDiscount.tax_breakdown,
    items: lineDiscount.items.map((item: any) => ({ line_total: item.line_total, discount_amount: item.discount_amount, tax_total: item.tax_total }))
  };

  const globalDiscount = await sale([{ product_id: 'golden-prod-19', quantity: 2, unit_price: 10 }], { cash_paid: 18, total_discount: 2 });
  result.scenarios.global_discount = {
    total_ttc: globalDiscount.total_ttc,
    total_discount: globalDiscount.total_discount,
    tax_breakdown: globalDiscount.tax_breakdown
  };

  const refundSale = await sale([{ product_id: 'golden-prod-19', quantity: 2, unit_price: 10 }], { cash_paid: 20 });
  const partialRefund = await request(app).post(`/api/sales/${refundSale.id}/refund`).send({
    session_id: 'golden-session',
    date: day,
    items: [{ sale_item_id: refundSale.items[0].id, quantity: 1 }],
    cash_refunded: 10,
    reason: 'Golden partial'
  });
  const partialDetail = await request(app).get(`/api/sales/${refundSale.id}`);
  result.scenarios.partial_refund = {
    refund_status: partialRefund.status,
    refund: normalize(partialRefund.body),
    sale_status: partialDetail.body.status,
    refunded_ht: partialRefund.body.refunded_ht,
    refunded_tva: partialRefund.body.refunded_tva,
    credit_note: normalize(partialRefund.body.credit_note || null)
  };

  const fullSale = await sale([{ product_id: 'golden-prod-19', quantity: 1, unit_price: 10 }], { cash_paid: 10 });
  const fullRefund = await request(app).post(`/api/sales/${fullSale.id}/refund`).send({
    session_id: 'golden-session',
    date: day,
    items: [{ sale_item_id: fullSale.items[0].id, quantity: 1 }],
    cash_refunded: 10,
    reason: 'Golden full'
  });
  result.scenarios.full_refund = {
    refund_status: fullRefund.status,
    refund: normalize(fullRefund.body),
    sale_status: (await request(app).get(`/api/sales/${fullSale.id}`)).body.status
  };

  const serviceSale = await sale([{ product_id: 'golden-service', quantity: 1, unit_price: 10 }], { cash_paid: 10 });
  result.scenarios.service_sale = {
    total_ttc: serviceSale.total_ttc,
    stock: Number(db.prepare("SELECT stock_quantity FROM products WHERE id='golden-service'").get().stock_quantity)
  };

  const vat = await request(app).get(`/api/reports/vat-return?from=${day}&to=${day}`);
  result.scenarios.vat_return = normalize(vat.body);
  const byCustomer = await request(app).get(`/api/reports/sales-by-customer?start_date=${day}&end_date=${day}`);
  result.scenarios.sales_by_customer = normalize(byCustomer.body);
  const byRegister = await request(app).get(`/api/reports/sales-by-register?start_date=${day}&end_date=${day}`);
  result.scenarios.sales_by_register = normalize(byRegister.body);

  const z = await request(app).post('/api/register/close').send({ session_id: 'golden-session', counted_cash: 0 });
  result.scenarios.z_report = normalize(z.body);

  // Cheque receivable
  db.prepare(`INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status) VALUES ('golden-cheque-session', 'GOLDEN-CHQ', 'Golden', '2026-03-01T00:00:00.000Z', 0, 0, 'OPEN')`).run();
  const cheque = await request(app).post('/api/sales').send({
    session_id: 'golden-cheque-session',
    customer_id: 'golden-customer',
    date: day,
    items: [{ product_id: 'golden-prod-19', quantity: 1, unit_price: 10 }],
    check_paid: 10,
    check_number: 'GOLD-CHQ-1',
    check_bank: 'BIAT'
  });
  result.scenarios.cheque_sale = normalize(cheque.body);

  // Purchase + landed cost + debt + return
  db.prepare(`
    INSERT INTO raw_materials (id, name, category, unit, stock_quantity, low_stock_threshold, latest_purchase_cost, active, created_at, updated_at)
    VALUES ('golden-material', 'Golden material', 'Test', 'kg', 10, 0, 5, 1, ?, ?)
  `).run(now, now);
  const purchase = await request(app).post('/api/purchases').send({
    supplier_id: 'golden-supplier',
    date: day,
    payment_status: 'CREDIT',
    items: [{ item_type: 'RAW_MATERIAL', material_id: 'golden-material', quantity: 10, unit_cost: 5 }]
  });
  const purchaseDetail = await request(app).get(`/api/purchases/${purchase.body.id}`);
  result.scenarios.purchase = {
    total_amount: purchase.body.total_amount,
    subtotal_ht: purchase.body.subtotal_ht,
    tax_amount: purchase.body.tax_amount,
    debt_ticket: normalize(purchase.body.debt_ticket),
    stock: Number(db.prepare("SELECT stock_quantity FROM raw_materials WHERE id='golden-material'").get().stock_quantity)
  };
  const purchaseReturn = await request(app).post(`/api/purchases/${purchase.body.id}/returns`).send({
    date: day,
    reason: 'Golden return',
    items: [{ purchase_item_id: purchaseDetail.body.items[0].id, quantity: 2 }]
  });
  result.scenarios.purchase_return = normalize(purchaseReturn.body);

  // Offline replay
  const syncSession = await request(app).post('/api/register/open').send({ counter_name: 'GoldenSync', opening_cash: 0 });
  const sync = await request(app).post('/api/sync/flush').send({
    operations: [{
      temp_client_id: 'golden-offline-1',
      action_type: 'SALE',
      payload: {
        temp_client_id: 'golden-offline-1',
        client_request_id: 'golden-offline-1',
        session_id: syncSession.body.id,
        date: day,
        items: [{ product_id: 'golden-prod-19', quantity: 1, unit_price: 10 }],
        cash_paid: 10,
        cash_tendered: 10
      }
    }]
  });
  result.scenarios.offline_replay = normalize(sync.body);

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(outFile, `${JSON.stringify(result, null, 2)}\n`);
  console.log(`Golden fixtures written to ${outFile}`);
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});

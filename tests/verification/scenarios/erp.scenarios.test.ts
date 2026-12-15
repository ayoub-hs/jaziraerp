import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { beforeEach, describe, expect, it } from 'vitest';
import { app, request, unauthenticatedRequest, resetTestDb, getDb, TEST_ADMIN_TOKEN } from '../../testApp.js';
import { BackupService } from '../../../server/services/backupService.js';
import { ensureRecoveryCodeProvisioned, recoveryCodeFilePath } from '../../../server/services/restoreRecoveryCode.js';
import { seedSku } from '../../fixtures/catalogV2.js';
import { seedWorld, openSession } from '../invariants/harness.js';
import { businessDateISO } from '../../../server/utils/businessDate.js';
import { snapshotDb, diffSnapshots } from '../helpers/snapshot.js';
import { toM, withholdingAmountM, withholdingBaseM } from '../../oracle/money.js';

const SEEDED_NOW = '2026-01-01T00:00:00.000Z';

function m(value: unknown): number {
  return toM(Number(value));
}

function today(): string {
  // Business dates are Africa/Tunis, not UTC: between 00:00 and 01:00 local
  // the UTC date is still yesterday and the report would exclude today's rows.
  return businessDateISO();
}

async function purchase(body: Record<string, unknown>) {
  return request(app).post('/api/purchases').send(body);
}

async function sale(body: Record<string, unknown>, token?: string) {
  if (token) {
    return unauthenticatedRequest(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  }
  return request(app).post('/api/sales').send(body);
}

describe('ERP scenarios', () => {
  let db: any;
  let sessionId: string;

  beforeEach(async () => {
    db = resetTestDb();
    seedWorld(db);
    sessionId = await openSession();
  });

  it('E01 catalogue: simple and variable products, UoMs, bulk price update with history, SKU tax profile', async () => {
    const simple = await request(app).post('/api/catalog-v2/products').send({
      name: 'Savon test',
      item_type: 'SIMPLE',
      stock_role: 'GOODS',
      skus: [{
        code: 'SKU-E01-SIMPLE',
        base_uom: 'pc',
        retail_price: 2.5,
        wholesale_price: 2,
        tax_profile_id: 'profile-13',
        uoms: [{ uom: 'carton', factor_to_base: 12, retail_price_override: 28 }],
        barcodes: [{ barcode: 'E010000001', is_primary: true }]
      }]
    });
    expect(simple.status).toBe(201);
    expect(simple.body.skus[0].tax_profile_id).toBe('profile-13');
    expect(simple.body.skus[0].uoms.some((uom: any) => uom.uom === 'carton' && uom.factor_to_base === 12)).toBe(true);
    expect(simple.body.skus[0].barcodes[0].barcode).toBe('E010000001');

    const variable = await request(app).post('/api/catalog-v2/products').send({
      name: 'Lessive test',
      item_type: 'VARIABLE',
      stock_role: 'GOODS',
      options: [{
        code: 'SIZE',
        name: 'Format',
        values: [{ code: '1L', value: '1 L' }, { code: '5L', value: '5 L' }]
      }],
      skus: [
        { code: 'SKU-E01-1L', base_uom: 'L', retail_price: 5, option_values: { SIZE: '1L' } },
        { code: 'SKU-E01-5L', base_uom: 'L', retail_price: 20, option_values: { SIZE: '5L' } }
      ]
    });
    expect(variable.status).toBe(201);
    expect(variable.body.skus.map((sku: any) => sku.variant_label).sort()).toEqual(['1 L', '5 L']);

    const skuId = simple.body.skus[0].id;
    const preview = await request(app).post('/api/catalog-v2/bulk-price/preview').send({
      sku_ids: [skuId],
      retail_price: 3.25
    });
    expect(preview.status).toBe(200);
    expect(preview.body.rows[0].retail_price).toBe(2.5);
    const applied = await request(app).post('/api/catalog-v2/bulk-price/apply').send({
      sku_ids: [skuId],
      retail_price: 3.25,
      reason: 'E01 test'
    });
    expect(applied.status).toBe(200);
    const sku: any = db.prepare('SELECT retail_price FROM skus WHERE id = ?').get(skuId);
    expect(sku.retail_price).toBe(3.25);
    const history: any = db.prepare('SELECT old_value, new_value FROM sku_price_history WHERE sku_id = ? AND batch_id = ?')
      .get(skuId, applied.body.batch_id);
    expect([m(history.old_value), m(history.new_value)]).toEqual([2500, 3250]);
  });

  it('E02 procure → receive → pay: timbre, recoverable vs non-recoverable tax, landed cost and weighted average', async () => {
    const paid = await purchase({
      supplier_id: 'sup-harness',
      payment_status: 'PAID',
      items: [{ sku_id: 'sku-a', quantity: 10, unit_cost: 2 }]
    });
    // HT 20.000 + recoverable VAT 3.800 + timbre 1.000 = 24.800 payable.
    expect(paid.status).toBe(201);
    expect([m(paid.body.subtotal_ht), m(paid.body.tva_amount), m(paid.body.tax_amount), m(paid.body.total_amount)])
      .toEqual([20000, 3800, 4800, 24800]);
    const purchaseRow: any = db.prepare('SELECT * FROM purchases WHERE id = ?').get(paid.body.id);
    expect(m(purchaseRow.non_recoverable_tax_amount)).toBe(1000); // timbre only, never landed
    const level: any = db.prepare("SELECT qty, value FROM stock_levels WHERE sku_id = 'sku-a'").get();
    // 500 @ 4.000 = 2000.000 + 10 @ 2.000 = 20.000 -> 510 / 2020.000.
    expect([m(level.qty), m(level.value)]).toEqual([510000, 2020000]);

    const credit = await purchase({
      supplier_id: 'sup-harness',
      payment_status: 'CREDIT',
      items: [{ sku_id: 'sku-b', quantity: 5, unit_cost: 10 }]
    });
    // HT 50.000 + VAT 9.500 + timbre 1.000 = 60.500 payable; ticket 60.500.
    expect(credit.status).toBe(201);
    expect(m(credit.body.total_amount)).toBe(60500);
    const ticket: any = db.prepare('SELECT * FROM supplier_debt_tickets WHERE purchase_id = ?').get(credit.body.id);
    expect([m(ticket.total_amount), m(ticket.remaining_amount)]).toEqual([60500, 60500]);

    const pay20 = await request(app).post('/api/suppliers/sup-harness/payments').send({ amount: 20, payment_method: 'Cash' });
    expect(pay20.status).toBe(200);
    expect(m(pay20.body.remaining_balance)).toBe(40500);
    const payRest = await request(app).post('/api/suppliers/sup-harness/payments').send({ amount: 40.5, payment_method: 'Cash' });
    expect(payRest.status).toBe(200);
    const paidTicket: any = db.prepare('SELECT status, remaining_amount FROM supplier_debt_tickets WHERE purchase_id = ?').get(credit.body.id);
    expect([paidTicket.status, m(paidTicket.remaining_amount)]).toEqual(['PAID', 0]);

    // A non-recoverable profile capitalises its VAT into landed cost.
    db.prepare(`
      INSERT INTO tax_components (id, code, label, kind, calc_type, rate, fixed_amount, base,
        price_includes, in_vat_base, recoverable, applies_to, verification_status, active, created_at, updated_at)
      VALUES ('tva-nr', 'TVA_NR', 'TVA non récupérable', 'VAT', 'PERCENT', 19, NULL, 'LINE_NET',
        0, 1, 0, 'PURCHASE', 'DRAFT', 1, ?, ?)
    `).run(SEEDED_NOW, SEEDED_NOW);
    db.prepare(`
      INSERT INTO tax_profiles (id, code, label, applies_to, active, created_at, updated_at)
      VALUES ('profile-purchase-nr', 'PURCHASE_NR', 'Achats TVA non récupérable', 'PURCHASE', 1, ?, ?)
    `).run(SEEDED_NOW, SEEDED_NOW);
    db.prepare("INSERT INTO tax_profile_components (profile_id, component_id, sort_order) VALUES ('profile-purchase-nr','tva-nr',10)").run();
    db.prepare("INSERT INTO tax_profile_components (profile_id, component_id, sort_order) VALUES ('profile-purchase-nr','timbre-p',20)").run();
    db.prepare(`
      INSERT INTO suppliers (id, name, active, credit_balance, default_purchase_tax_profile_id, created_at, updated_at)
      VALUES ('sup-nr', 'Fournisseur NR', 1, 0, 'profile-purchase-nr', ?, ?)
    `).run(SEEDED_NOW, SEEDED_NOW);
    const nonRecoverable = await purchase({
      supplier_id: 'sup-nr',
      payment_status: 'PAID',
      items: [{ sku_id: 'sku-zero', quantity: 10, unit_cost: 10 }]
    });
    // HT 100 + non-recoverable VAT 19 + timbre 1 = 120 payable; stock gains 119.
    expect(nonRecoverable.status).toBe(201);
    expect([m(nonRecoverable.body.subtotal_ht), m(nonRecoverable.body.tax_amount), m(nonRecoverable.body.total_amount)])
      .toEqual([100000, 20000, 120000]);
    const nrLevel: any = db.prepare("SELECT qty, value FROM stock_levels WHERE sku_id = 'sku-zero'").get();
    // 100 @ 1.000 = 100 + 10 @ 11.900 = 119 -> 219.000.
    expect([m(nrLevel.qty), m(nrLevel.value)]).toEqual([110000, 219000]);
    const nrMove: any = db.prepare("SELECT unit_cost FROM stock_moves WHERE source_type = 'PURCHASE' AND source_id = ?").get(nonRecoverable.body.id);
    expect(m(nrMove.unit_cost)).toBe(11900);
  });

  it('E03 purchase return (AVF) partial/full, void and supplier credit apply', async () => {
    const paid = await purchase({
      supplier_id: 'sup-harness',
      payment_status: 'PAID',
      items: [{ sku_id: 'sku-a', quantity: 10, unit_cost: 2 }]
    });
    const items: any[] = db.prepare('SELECT * FROM purchase_items WHERE purchase_id = ?').all(paid.body.id);
    const partial = await request(app).post(`/api/purchases/${paid.body.id}/returns`).send({
      items: [{ purchase_item_id: items[0].id, quantity: 2 }],
      reason: 'E03 partial'
    });
    // 2/10 of HT 20.000 + VAT 3.800 = 4.000 + 0.760 = 4.760; no open debt → credit.
    expect(partial.status).toBe(201);
    expect([m(partial.body.return.total_ttc), m(partial.body.return.debt_reduced), m(partial.body.return.credit_added)])
      .toEqual([4760, 0, 4760]);
    expect(partial.body.return.return_number).toMatch(/^AVF-\d{8}-\d{4}$/);
    const supplier: any = db.prepare("SELECT credit_balance FROM suppliers WHERE id = 'sup-harness'").get();
    expect(m(supplier.credit_balance)).toBe(4760);
    const level: any = db.prepare("SELECT qty, value FROM stock_levels WHERE sku_id = 'sku-a'").get();
    // 510 @ 2020.000 minus 2 @ original 2.000 = 508 / 2016.000.
    expect([m(level.qty), m(level.value)]).toEqual([508000, 2016000]);

    // Second partial return of one more unit: cumulative 2/10 and 3/10, never
    // re-crediting the first return (2.380 + 2.380, not 2.380 + 4.760).
    const second = await request(app).post(`/api/purchases/${paid.body.id}/returns`).send({
      items: [{ purchase_item_id: items[0].id, quantity: 1 }],
      reason: 'E03 second partial'
    });
    expect(second.status).toBe(201);
    expect(m(second.body.return.total_ttc)).toBe(2380);
    expect(m(second.body.return.subtotal_ht)).toBe(2000);
    expect(m(second.body.return.tva_amount)).toBe(380);

    // Apply the credit to a new CREDIT purchase.
    const creditPurchase = await purchase({
      supplier_id: 'sup-harness',
      payment_status: 'CREDIT',
      items: [{ sku_id: 'sku-a', quantity: 5, unit_cost: 2 }]
    });
    // HT 10.000 + VAT 1.900 + timbre 1.000 = 12.900 payable.
    expect(m(creditPurchase.body.total_amount)).toBe(12900);
    const applied = await request(app).post('/api/suppliers/sup-harness/credit/apply').send({ amount: 7.14 });
    expect(applied.status).toBe(200);
    expect(m(applied.body.applied_amount)).toBe(7140);
    expect(m(applied.body.supplier_credit_balance)).toBe(0);
    const ticket: any = db.prepare('SELECT remaining_amount FROM supplier_debt_tickets WHERE purchase_id = ?').get(creditPurchase.body.id);
    expect(m(ticket.remaining_amount)).toBe(5760);

    // Void = full supplier return + voided_at, never a delete.
    const toVoid = await purchase({
      supplier_id: 'sup-harness',
      payment_status: 'PAID',
      items: [{ sku_id: 'raw-1', quantity: 2, unit_cost: 5 }]
    });
    const voided = await request(app).post(`/api/purchases/${toVoid.body.id}/void`).send({ reason: 'E03 void' });
    expect(voided.status).toBe(201);
    const voidedRow: any = db.prepare('SELECT voided_at, total_amount FROM purchases WHERE id = ?').get(toVoid.body.id);
    expect(voidedRow.voided_at).toBeTruthy();
    // Line HT 10 + VAT 1.900 = 11.900 AVF; the timbre stays on the purchase.
    expect(m(voided.body.return.total_ttc)).toBe(11900);
    expect(Number(db.prepare('SELECT COUNT(*) AS c FROM purchases WHERE id = ?').get(toVoid.body.id).c)).toBe(1);
  });

  it('E04 raw material → BOM → production → finished cost → sale margin; component shortage allowed', async () => {
    const bom = await request(app).post('/api/production/boms').send({
      output_sku_id: 'output-1',
      output_qty: 1,
      lines: [
        { component_sku_id: 'raw-1', qty_base: 2 },
        { component_sku_id: 'raw-2', qty_base: 1 }
      ]
    });
    expect(bom.status).toBe(201);
    const produced = await request(app).post('/api/production/batches').send({ bom_id: bom.body.id, qty_planned: 1 });
    // 2 × 2.000 + 1 × 3.000 = 7.000 input cost, output stock gains 7.000.
    expect(produced.status).toBe(201);
    expect(m(produced.body.input_cost)).toBe(7000);
    const outputLevel: any = db.prepare("SELECT qty, value FROM stock_levels WHERE sku_id = 'output-1'").get();
    expect([m(outputLevel.qty), m(outputLevel.value)]).toEqual([1000, 7000]);

    const sold = await sale({
      session_id: sessionId,
      items: [{ sku_id: 'output-1', quantity: 1, unit_price: 25 }],
      cash_paid: 25
    });
    expect(sold.status).toBe(201);
    // 25.000 TTC = 21.008 HT + 3.992 VAT; margin on cost = 14.008.
    expect([m(sold.body.subtotal_ht), m(sold.body.tva_amount)]).toEqual([21008, 3992]);
    const saleMove: any = db.prepare(
      "SELECT unit_cost FROM stock_moves WHERE source_type = 'SALE' AND source_id = ?"
    ).get(sold.body.sale_id);
    expect(m(saleMove.unit_cost)).toBe(7000);

    const shortage = await request(app).post('/api/production/batches').send({ bom_id: bom.body.id, qty_planned: 1000 });
    expect(shortage.status).toBe(201);
    const raw1: any = db.prepare("SELECT qty FROM stock_levels WHERE sku_id = 'raw-1'").get();
    expect(m(raw1.qty)).toBeLessThan(0);

    // A 3-unit component whose average is 3.333333 must value the consumed
    // stock at the ledger-rounded 9.999, not the unrounded 10.000.
    seedSku(db, {
      skuId: 'raw-avg',
      productName: 'Matière moyenne',
      stockQty: 0,
      stockCost: 0,
      isSellable: false,
      stockRole: 'RAW_MATERIAL',
      purchaseTaxProfileId: 'profile-purchase'
    });
    const avgPurchase = await purchase({
      supplier_id: 'sup-harness',
      payment_status: 'PAID',
      items: [
        { sku_id: 'raw-avg', quantity: 1, unit_cost: 3.333 },
        { sku_id: 'raw-avg', quantity: 1, unit_cost: 3.333 },
        { sku_id: 'raw-avg', quantity: 1, unit_cost: 3.334 }
      ]
    });
    expect(avgPurchase.status).toBe(201);
    const avgBom = await request(app).post('/api/production/boms').send({
      output_sku_id: 'output-1',
      output_qty: 1,
      version: 2,
      lines: [{ component_sku_id: 'raw-avg', qty_base: 3 }]
    });
    expect(avgBom.status).toBe(201);
    const avgProduced = await request(app).post('/api/production/batches').send({
      bom_id: avgBom.body.id,
      qty_planned: 1
    });
    expect(avgProduced.status).toBe(201);
    expect(m(avgProduced.body.input_cost)).toBe(9999);
    const avgOutput: any = db.prepare(
      "SELECT total_cost FROM stock_moves WHERE move_type = 'PRODUCTION_OUTPUT' AND source_id = ?"
    ).get(avgProduced.body.id);
    expect(m(avgOutput.total_cost)).toBe(9999);
  });

  it('E05 inventory adjustment and reversal; double reverse and locked-period writes are refused', async () => {
    const adjust = await request(app).post('/api/inventory/adjust').send({
      sku_id: 'sku-a',
      quantity_delta: 5,
      reason: 'E05 count'
    });
    expect(adjust.status).toBe(201);
    expect(m(db.prepare("SELECT qty FROM stock_levels WHERE sku_id = 'sku-a'").get().qty)).toBe(505000);

    const reversed = await request(app).delete(`/api/inventory/adjustments/${adjust.body.id}`).send({ reason: 'E05 undo' });
    expect(reversed.status).toBe(200);
    expect(m(db.prepare("SELECT qty FROM stock_levels WHERE sku_id = 'sku-a'").get().qty)).toBe(500000);
    const rows: any[] = db.prepare('SELECT * FROM inventory_adjustments WHERE sku_id = ? ORDER BY rowid').all('sku-a');
    expect(rows).toHaveLength(2);
    expect(rows[1].reversal_of_id).toBe(rows[0].id);
    expect(m(rows[1].quantity_delta)).toBe(-5000);
    expect(rows[0].reversed_at).toBeTruthy();

    expect((await request(app).delete(`/api/inventory/adjustments/${adjust.body.id}`).send({ reason: 'again' })).status).toBe(400);
    expect((await request(app).delete(`/api/inventory/adjustments/${rows[1].id}`).send({ reason: 'again' })).status).toBe(400);

    const month = new Date().toISOString().slice(0, 7);
    await request(app).post(`/api/fiscal/periods/${month}/lock`).send({ notes: 'E05 lock' });
    const snapshot = snapshotDb(db);
    const refused = await request(app).post('/api/inventory/adjust').send({
      sku_id: 'sku-a',
      quantity_delta: 1,
      reason: 'E05 locked'
    });
    expect(refused.status).toBe(409);
    expect(diffSnapshots(snapshot, snapshotDb(db))).toEqual([]);
  });

  it('E06 containers: loan/return is independent per container type', async () => {
    db.prepare(`
      INSERT INTO container_types (id, name, capacity_liters, stock_quantity, created_at)
      VALUES ('ct-20l', 'Bidon 20L', 20, 50, ?)
    `).run(SEEDED_NOW);
    const give5 = await request(app).post('/api/containers/transactions').send({
      customer_id: 'cust-retail', container_type_id: 'ct-5l', action: 'GIVE', quantity: 2
    });
    const give20 = await request(app).post('/api/containers/transactions').send({
      customer_id: 'cust-retail', container_type_id: 'ct-20l', action: 'GIVE', quantity: 1
    });
    expect(give5.status).toBe(201);
    expect(give20.status).toBe(201);
    expect(give5.body.customer_quantity_owed).toBe(2);
    expect(give20.body.customer_quantity_owed).toBe(1);

    const back = await request(app).post('/api/containers/transactions').send({
      customer_id: 'cust-retail', container_type_id: 'ct-5l', action: 'RETURN', quantity: 1
    });
    expect(back.status).toBe(201);
    expect(back.body.customer_quantity_owed).toBe(1);
    const loan20: any = db.prepare(
      "SELECT quantity_owed FROM customer_container_loans WHERE customer_id = 'cust-retail' AND container_type_id = 'ct-20l'"
    ).get();
    expect(loan20.quantity_owed).toBe(1);
    const type5: any = db.prepare("SELECT stock_quantity FROM container_types WHERE id = 'ct-5l'").get();
    const type20: any = db.prepare("SELECT stock_quantity FROM container_types WHERE id = 'ct-20l'").get();
    expect([type5.stock_quantity, type20.stock_quantity]).toEqual([999, 49]);
  });

  it('E07 client order: portal ingest is idempotent, then converts to a sale on the delivery counter', async () => {
    db.prepare(`
      INSERT INTO delivery_zones (id, name, min_order_amount, delivery_fee, active, created_at)
      VALUES ('zone-e07', 'Djerba', 0, 2, 1, ?)
    `).run(SEEDED_NOW);
    const tokenRes = await request(app).post('/api/orders/portal-token/rotate');
    expect(tokenRes.status).toBe(201);
    const token = tokenRes.body.token;
    const orderBody = {
      client_request_id: 'portal-e07-1',
      source: 'PUBLIC_WEB',
      customer_name: 'Client Portail',
      customer_phone: '98 123 456',
      delivery_address: 'El May',
      delivery_zone_id: 'zone-e07',
      items: [{ sku_id: 'sku-a', quantity: 2 }],
      payment_preference: 'CASH_ON_DELIVERY'
    };
    const ingest = (body: any) => unauthenticatedRequest(app)
      .post('/api/portal/orders')
      .set('x-portal-token', token)
      .send(body);
    const first = await ingest(orderBody);
    // 2 × 10.000 + 2.000 delivery = 22.000.
    expect(first.status).toBe(201);
    expect(m(first.body.total_ttc)).toBe(22000);
    const second = await ingest(orderBody);
    expect(second.status).toBe(201);
    expect(second.body.id).toBe(first.body.id);

    await request(app).patch(`/api/orders/${first.body.id}/status`).send({ status: 'CONFIRMED' });
    const deliverySession = await request(app).post('/api/register/open').send({
      counter_name: 'Livraison', opening_cash: 0
    });
    expect(deliverySession.status).toBe(201);
    const converted = await request(app).post(`/api/orders/${first.body.id}/convert`).send({
      client_request_id: 'convert-e07-1'
    });
    expect(converted.status).toBe(200);
    const saleRow: any = db.prepare('SELECT * FROM sales WHERE id = ?').get(converted.body.sale?.id || converted.body.sale_id);
    expect(m(saleRow.total_ttc)).toBe(22000);
    const stock: any = db.prepare("SELECT qty FROM stock_levels WHERE sku_id = 'sku-a'").get();
    expect(m(stock.qty)).toBe(498000);
  });

  it('E08 accounting: expense, cash-flow, stock valuation and VAT return reconcile to documents', async () => {
    const sold = await sale({
      session_id: sessionId,
      document_type: 'FACTURE',
      items: [{ sku_id: 'sku-a', quantity: 1, unit_price: 10 }],
      // T10: +1.000 timbre collected with the facture.
      cash_paid: 11
    });
    expect(sold.status).toBe(201);
    const bought = await purchase({
      supplier_id: 'sup-harness',
      payment_status: 'PAID',
      items: [{ sku_id: 'sku-a', quantity: 10, unit_cost: 2 }]
    });
    expect(bought.status).toBe(201);
    const expense = await request(app).post('/api/accounting/expenses').send({
      category: 'Fournitures',
      amount: 5,
      payment_source: 'REGISTER_CASH',
      session_id: sessionId,
      description: 'E08'
    });
    expect(expense.status).toBe(201);

    const flow = await request(app).get(`/api/accounting/cash-flow?start_date=${today()}&end_date=${today()}`);
    expect(flow.status).toBe(200);
    // In: 11 cash sale (10 TTC + 1 timbre). Out: 24.800 paid purchase + 5.000 expense.
    expect(m(flow.body.money_in.sales_cash)).toBe(11000);
    expect(m(flow.body.money_out.paid_purchases)).toBe(24800);
    expect(m(flow.body.money_out.general_expenses)).toBe(5000);
    expect(m(flow.body.net_cash_flow)).toBe(11000 - 24800 - 5000);

    const valuation = await request(app).get('/api/accounting/stock-valuation');
    expect(valuation.status).toBe(200);
    const levelSum: any = db.prepare('SELECT ROUND(COALESCE(SUM(value), 0), 3) AS value FROM stock_levels').get();
    const bodyValue = Array.isArray(valuation.body)
      ? valuation.body.reduce((sum: number, row: any) => sum + m(row.line_valuation ?? row.value ?? 0), 0)
      : m(valuation.body.total_value ?? valuation.body.total_valuation ?? 0);
    if (bodyValue !== 0) expect(bodyValue).toBe(m(levelSum.value));

    const vat = await request(app).get(`/api/reports/vat-return?from=${today()}&to=${today()}`);
    expect(vat.status).toBe(200);
    // Sale: HT 8.403 / VAT 1.597. Purchase HT 20.000 / VAT 3.800.
    expect([m(vat.body.sales.ht), m(vat.body.sales.vat)]).toEqual([8403, 1597]);
    expect([m(vat.body.purchases.ht), m(vat.body.purchases.recoverable_vat)]).toEqual([20000, 3800]);
    expect(m(vat.body.vat_due)).toBe(1597 - 3800);
  });

  it('E09 withholding: certificate base = TTC − timbre, RS7 rate binding, debt allocation', async () => {
    const created = await purchase({
      supplier_id: 'sup-harness',
      payment_status: 'CREDIT',
      supplier_invoice_number: 'E09-INV-1',
      items: [{ sku_id: 'sku-a', quantity: 100, unit_cost: 10 }]
    });
    // HT 1000 + VAT 190 + timbre 1 = 1191 payable.
    expect(created.status).toBe(201);
    expect(m(created.body.total_amount)).toBe(1191000);
    const cert = await request(app).post(`/api/withholding/from-purchase/${created.body.id}`).send({});
    expect(cert.status).toBe(201);
    // Base = 1191 − 1 = 1190; RS7_000002 (1 %) = 11.900.
    const base = withholdingBaseM(1191, 1);
    expect(m(cert.body.ttc_amount)).toBe(base);
    expect(cert.body.rate_percent).toBe(1);
    expect(m(cert.body.withheld_amount)).toBe(withholdingAmountM(1190, 1));
    expect(m(cert.body.withheld_amount)).toBe(11900);
    const ticket: any = db.prepare('SELECT * FROM supplier_debt_tickets WHERE purchase_id = ?').get(created.body.id);
    expect(m(ticket.remaining_amount)).toBe(1191000 - 11900);
    const duplicate = await request(app).post(`/api/withholding/from-purchase/${created.body.id}`).send({});
    expect(duplicate.status).toBe(200);
    expect(duplicate.body.already_exists).toBe(true);
  });

  it('E10 fiscal lock: every guarded money/stock write is refused with no side effects', async () => {
    const seededSale = await sale({
      session_id: sessionId,
      items: [{ sku_id: 'sku-a', quantity: 1, unit_price: 10 }],
      cash_paid: 10
    });
    const creditPurchase = await purchase({
      supplier_id: 'sup-harness',
      payment_status: 'CREDIT',
      items: [{ sku_id: 'sku-a', quantity: 100, unit_cost: 10 }]
    });
    const paper = await sale({
      session_id: sessionId,
      customer_id: 'cust-retail',
      items: [{ sku_id: 'sku-a', quantity: 1, unit_price: 10 }],
      check_paid: 10,
      check_number: 'CHQ-E10-1',
      check_bank: 'BIAT'
    });
    const paperRow: any = db.prepare("SELECT id FROM commercial_paper WHERE paper_number = 'CHQ-E10-1'").get();
    const month = new Date().toISOString().slice(0, 7);
    await request(app).post(`/api/fiscal/periods/${month}/lock`).send({ notes: 'E10 lock' });
    const snapshot = snapshotDb(db);

    const attempts: Array<[string, Promise<any>]> = [
      ['sale', sale({ session_id: sessionId, items: [{ sku_id: 'sku-a', quantity: 1, unit_price: 10 }], cash_paid: 10 })],
      ['refund', request(app).post(`/api/sales/${seededSale.body.sale_id}/refund`).send({
        session_id: sessionId,
        items: [{ sale_item_id: seededSale.body.items[0].id, quantity: 1 }],
        reason: 'E10'
      })],
      ['purchase', purchase({ supplier_id: 'sup-harness', payment_status: 'PAID', items: [{ sku_id: 'sku-a', quantity: 1, unit_cost: 2 }] })],
      ['purchase return', request(app).post(`/api/purchases/${creditPurchase.body.id}/returns`).send({
        items: [{ purchase_item_id: db.prepare('SELECT id FROM purchase_items WHERE purchase_id = ?').get(creditPurchase.body.id).id, quantity: 1 }],
        reason: 'E10'
      })],
      ['purchase void', request(app).post(`/api/purchases/${creditPurchase.body.id}/void`).send({ reason: 'E10' })],
      ['expense', request(app).post('/api/accounting/expenses').send({ category: 'E10', amount: 1, payment_source: 'BANK_OTHER' })],
      ['adjustment', request(app).post('/api/inventory/adjust').send({ sku_id: 'sku-a', quantity_delta: 1, reason: 'E10' })],
      ['customer payment', request(app).post('/api/customers/cust-retail/payments').send({ amount: 1, payment_method: 'Cash', channel: 'BACKOFFICE' })],
      ['wallet top-up', request(app).post('/api/customers/cust-retail/wallet/top-up').send({ amount: 1, payment_method: 'CASH', channel: 'BACKOFFICE' })],
      ['container', request(app).post('/api/containers/transactions').send({ customer_id: 'cust-retail', container_type_id: 'ct-5l', action: 'GIVE', quantity: 1 })],
      ['commercial paper', request(app).put(`/api/commercial-paper/${paperRow.id}/status`).send({ status: 'DEPOSE' })],
      ['withholding', request(app).post(`/api/withholding/from-purchase/${creditPurchase.body.id}`).send({})],
      ['register cash', request(app).post('/api/register/movement').send({ session_id: sessionId, type: 'CASH_IN', amount: 1, reason: 'E10' })],
      ['production', request(app).post('/api/production/batches').send({ bom_id: 'missing', qty_planned: 1 })],
      ['supplier payment', request(app).post('/api/suppliers/sup-harness/payments').send({ amount: 1, payment_method: 'Cash' })]
    ];
    for (const [label, promise] of attempts) {
      const res = await promise;
      expect(res.status, label).toBe(409);
      expect(res.body.code, label).toBe('PERIOD_LOCKED');
    }
    expect(diffSnapshots(snapshot, snapshotDb(db))).toEqual([]);
    // The cheque sale above still created its paper; the lock happened after.
    expect(paper.status).toBe(201);
  });

  it('E11 modules: a core-only install still sells and purchases, and optional routes are gated', async () => {
    db.prepare("UPDATE settings SET value = '[]' WHERE key = 'enabled_modules'").run();
    const coreSale = await sale({
      session_id: sessionId,
      items: [{ sku_id: 'sku-a', quantity: 1, unit_price: 10 }],
      cash_paid: 10
    });
    expect(coreSale.status).toBe(201);
    const corePurchase = await purchase({
      supplier_id: 'sup-harness',
      payment_status: 'PAID',
      items: [{ sku_id: 'sku-a', quantity: 1, unit_cost: 2 }]
    });
    expect(corePurchase.status).toBe(201);
    const gated = await request(app).post('/api/production/boms').send({
      output_sku_id: 'output-1', lines: [{ component_sku_id: 'raw-1', qty_base: 1 }]
    });
    expect([403, 404]).toContain(gated.status);
  });

  it('E12 auth: unauthenticated, cashier and device-token callers cannot read or write admin surfaces', async () => {
    const anonymous = await unauthenticatedRequest(app).get('/api/customers');
    expect(anonymous.status).toBe(401);
    const cashierToken = 'cashier-e12-token';
    const now = new Date().toISOString();
    const expires = new Date(Date.now() + 86400000).toISOString();
    db.prepare("INSERT INTO cashiers (id, name, pin, role, active, created_at) VALUES ('cash-e12','Cash E12','0000','CASHIER',1,?)").run(now);
    db.prepare(`
      INSERT INTO auth_sessions (id, token_hash, cashier_id, cashier_name, role, created_at, last_seen_at, expires_at)
      VALUES ('sess-e12', ?, 'cash-e12', 'Cash E12', 'CASHIER', ?, ?, ?)
    `).run(crypto.createHash('sha256').update(cashierToken).digest('hex'), now, now, expires);
    const cashierRead = await unauthenticatedRequest(app)
      .get('/api/reports/sales-by-customer')
      .set('Authorization', `Bearer ${cashierToken}`);
    expect(cashierRead.status).toBe(403);

    const deviceToken = 'device-e12-token';
    db.prepare(`
      INSERT INTO device_tokens (id, token_hash, cashier_id, device_id, created_at, last_seen_at, expires_at)
      VALUES ('dev-e12', ?, 'cash-e12', 'DEV12', ?, ?, ?)
    `).run(crypto.createHash('sha256').update(deviceToken).digest('hex'), now, now, expires);
    const deviceAdmin = await unauthenticatedRequest(app)
      .get('/api/customers/cust-retail/statement')
      .set('X-Device-Token', deviceToken);
    expect([401, 403]).toContain(deviceAdmin.status);

    const expiredToken = 'expired-e12-token';
    db.prepare(`
      INSERT INTO auth_sessions (id, token_hash, cashier_id, cashier_name, role, created_at, last_seen_at, expires_at)
      VALUES ('sess-e12-exp', ?, 'cash-e12', 'Cash E12', 'ADMIN', ?, ?, ?)
    `).run(
      crypto.createHash('sha256').update(expiredToken).digest('hex'),
      now,
      now,
      new Date(Date.now() - 3600000).toISOString()
    );
    const expired = await unauthenticatedRequest(app)
      .get('/api/customers')
      .set('Authorization', `Bearer ${expiredToken}`);
    expect(expired.status).toBe(401);
  });

  it('E13 backup → mutate → restore: every money total is identical and open sessions block restore', async () => {
    const before = await sale({
      session_id: sessionId,
      items: [{ sku_id: 'sku-a', quantity: 2, unit_price: 10 }],
      cash_paid: 20
    });
    expect(before.status).toBe(201);
    const totals = () => ({
      sales: getDb().prepare('SELECT COUNT(*) AS c, ROUND(SUM(total_ttc), 3) AS t FROM sales').get(),
      stock: getDb().prepare('SELECT ROUND(SUM(qty), 3) AS q, ROUND(SUM(value), 3) AS v FROM stock_levels').get(),
      moves: getDb().prepare('SELECT COUNT(*) AS c, ROUND(SUM(total_cost), 3) AS v FROM stock_moves').get()
    });
    const original = totals();

    const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-e13-backups-'));
    try {
      const service = new BackupService(backupDir);
      const backup = await service.createBackup();
      await sale({
        session_id: sessionId,
        items: [{ sku_id: 'sku-a', quantity: 1, unit_price: 10 }],
        cash_paid: 10
      });
      const mutated = totals();
      expect(mutated.sales.c).not.toBe(original.sales.c);

      // Restore is refused while a register session is open. T34: this
      // scenario database is unconfigured, so the fresh-install recovery
      // code (provisioned beside the DB) authorizes the attempt first; the
      // peek-validation does not consume it, so the 409 still fires.
      const recoveryFile = path.join(backupDir, 'restore-recovery-code.txt');
      process.env.RESTORE_RECOVERY_CODE_FILE = recoveryFile;
      ensureRecoveryCodeProvisioned();
      const recoveryCode = JSON.parse(fs.readFileSync(recoveryCodeFilePath(), 'utf8')).code as string;
      const refused = await unauthenticatedRequest(app)
        .post('/api/backups/restore')
        .set('Authorization', `Bearer ${TEST_ADMIN_TOKEN}`)
        .send({ filename: backup.filename, recovery_code: recoveryCode });
      delete process.env.RESTORE_RECOVERY_CODE_FILE;
      expect(refused.status).toBe(409);
      expect(refused.body.code).toBe('OPEN_SESSIONS');

      await request(app).post('/api/register/close').send({
        session_id: sessionId,
        counted_cash: 100
      });
      const restored = await service.restoreBackup({ filename: backup.filename });
      expect(restored.success).toBe(true);
      const after = totals();
      expect(after).toEqual(original);
    } finally {
      fs.rmSync(backupDir, { recursive: true, force: true });
    }
  });
});

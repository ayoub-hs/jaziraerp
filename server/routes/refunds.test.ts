import { describe, it, expect, beforeEach } from 'vitest';
import { resetTestDb, app, request, unauthenticatedRequest, getDb } from '../../tests/testApp.js';
import { calculateSessionExpectedCash } from '../services/registerService.js';
import { seedSku, skuStock } from '../../tests/fixtures/catalogV2.js';

describe('Returns & Line-Item Partial Refunds Module — Real HTTP Integration Tests', () => {
  beforeEach(() => {
    const db = resetTestDb();

    // Seed customer
    db.prepare(`
      INSERT INTO customers (id, name, type, wallet_balance, created_at, updated_at)
      VALUES ('cust-refund-test', 'Ali Ben Amor', 'WHOLESALE', 0, '2026-09-07', '2026-09-07')
    `).run();

    // Seed products in the v2 product → SKU model.
    seedSku(db, {
      skuId: 'prod-bleach',
      productName: 'Javel Bleach',
      variantLabel: '1L',
      retailPrice: 2.000,
      wholesalePrice: 1.500,
      stockQty: 50,
      stockCost: 1.000,
      barcodes: [{ barcode: '619000333001', isPrimary: true }]
    });
    seedSku(db, {
      skuId: 'prod-degreaser',
      productName: 'Heavy Degreaser',
      variantLabel: '5L',
      retailPrice: 15.000,
      wholesalePrice: 12.000,
      stockQty: 30,
      stockCost: 8.000,
      barcodes: [{ barcode: '619000333005', isPrimary: true }]
    });

    db.prepare(`
      INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, status)
      VALUES ('ses-refund-test', 'SES-REF-01', 'Countertop', '2026-09-07 08:00:00', 100.000, 'OPEN')
    `).run();
  });

  it('lets the refunding cashier read their avoir but not another cashier', async () => {
    await request(app).post('/api/auth/setup').send({ pin: '9999', password: 'strongMasterPassword123' });
    await request(app).post('/api/cashiers').send({ name: 'Caissier A', pin: '4321', role: 'CASHIER' });
    await request(app).post('/api/cashiers').send({ name: 'Caissier B', pin: '8765', role: 'CASHIER' });
    const loginA = await unauthenticatedRequest(app).post('/api/auth/session').send({ pin: '4321' });
    const loginB = await unauthenticatedRequest(app).post('/api/auth/session').send({ pin: '8765' });
    expect(loginA.status).toBe(200);
    expect(loginB.status).toBe(200);
    const tokenA = loginA.body.token as string;
    const tokenB = loginB.body.token as string;

    // T5: the refunding cashier may only refund their own sales, so cashier A
    // is also the seller here (the avoir scoping assertions are unchanged).
    const saleRes = await unauthenticatedRequest(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        session_id: 'ses-refund-test',
        customer_id: 'cust-refund-test',
        items: [{ sku_id: 'prod-bleach', quantity: 2, unit_price: 2.000 }],
        cash_paid: 4.000,
        cash_tendered: 4.000
      });
    expect(saleRes.status).toBe(201);
    const item: any = getDb().prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(saleRes.body.id);

    const refund = await unauthenticatedRequest(app)
      .post(`/api/sales/${saleRes.body.id}/refund`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ items: [{ sale_item_id: item.id, quantity: 1 }], cash_refunded: 2.000, reason: 'Retour A' });
    expect(refund.status).toBe(201);
    const noteId = refund.body.credit_note.id;

    const own = await unauthenticatedRequest(app)
      .get(`/api/credit-notes/${noteId}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(own.status).toBe(200);

    const other = await unauthenticatedRequest(app)
      .get(`/api/credit-notes/${noteId}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(other.status).toBe(403);
  });

  it('processes partial refund on a single line item, restores stock, and sets status to PARTIALLY_REFUNDED', async () => {
    // 1. Create a sale: 5x Bleach @ 2.000 = 10 DT, 2x Degreaser @ 15.000 = 30 DT. Total 40 DT cash
    const saleRes = await request(app)
      .post('/api/sales')
      .send({
        customer_id: 'cust-refund-test',
        items: [
          { sku_id: 'prod-bleach', quantity: 5, unit_price: 2.000 },
          { sku_id: 'prod-degreaser', quantity: 2, unit_price: 15.000 }
        ],
        cash_paid: 40.000,
        cash_tendered: 40.000
      });

    expect(saleRes.status).toBe(201);
    const saleId = saleRes.body.id;

    const db = getDb();
    const bleachItem: any = db.prepare('SELECT id FROM sale_items WHERE sale_id = ? AND sku_id = ?').get(saleId, 'prod-bleach');
    expect(bleachItem).toBeDefined();

    // Stock dropped from 50 to 45
    expect(skuStock(db, 'prod-bleach')).toBe(45);

    // 2. Refund 2 of the 5 Bleach bottles in cash (2 * 2.000 = 4.000 DT)
    const refundRes = await request(app)
      .post(`/api/sales/${saleId}/refund`)
      .send({
        items: [{ sale_item_id: bleachItem.id, quantity: 2 }],
        cash_refunded: 4.000,
        reason: 'Customer bought too many'
      });

    expect(refundRes.status).toBe(201);
    expect(refundRes.body.total_refunded).toBe(4.000);
    expect(refundRes.body.sale_status).toBe('PARTIALLY_REFUNDED');
    expect(refundRes.body.credit_note).toMatchObject({
      original_document_ref: saleRes.body.receipt_number,
      total_ttc: 4.000
    });
    expect(refundRes.body.credit_note.credit_note_number).toMatch(/^AV-\d{8}-\d{4}$/);

    const creditNote: any = db
      .prepare('SELECT * FROM credit_notes WHERE refund_id = ?')
      .get(refundRes.body.id);
    expect(creditNote).toBeDefined();
    expect(creditNote.total_ttc).toBe(4.000);
    expect(creditNote.original_document_ref).toBe(saleRes.body.receipt_number);
    expect(creditNote.customer_name).toBe('Ali Ben Amor');

    const noteDetail = await request(app).get(`/api/credit-notes/${creditNote.id}`);
    expect(noteDetail.status).toBe(200);
    expect(noteDetail.body.credit_note_number).toBe(creditNote.credit_note_number);
    expect(noteDetail.body.items).toHaveLength(1);
    expect(noteDetail.body.items[0].quantity_refunded).toBe(2);
    expect(noteDetail.body.items[0].amount_refunded).toBe(4.000);

    const noteList = await request(app).get('/api/credit-notes');
    expect(noteList.status).toBe(200);
    expect(noteList.body.some((note: any) => note.id === creditNote.id)).toBe(true);

    // 3. Verify stock restored in DB (45 + 2 = 47)
    expect(skuStock(db, 'prod-bleach')).toBe(47);

    // 4. Verify sale_items quantity_refunded = 2
    const updatedSaleItem: any = db.prepare('SELECT quantity_refunded FROM sale_items WHERE id = ?').get(bleachItem.id);
    expect(updatedSaleItem.quantity_refunded).toBe(2);

    // 5. Verify sale status is PARTIALLY_REFUNDED
    const updatedSale: any = db.prepare('SELECT status FROM sales WHERE id = ?').get(saleId);
    expect(updatedSale.status).toBe('PARTIALLY_REFUNDED');
  });

  it('keeps a damaged return out of stock with a mandatory reason', async () => {
    const db = getDb();
    const saleRes = await request(app).post('/api/sales').send({
      items: [{ sku_id: 'prod-bleach', quantity: 3, unit_price: 2 }],
      cash_paid: 6,
      cash_tendered: 6
    });
    expect(saleRes.status).toBe(201);
    const item: any = db.prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(saleRes.body.id);
    expect(skuStock(db, 'prod-bleach')).toBe(47);

    const missingReason = await request(app)
      .post(`/api/sales/${saleRes.body.id}/refund`)
      .send({
        items: [{ sale_item_id: item.id, quantity: 1, restock: false }],
        cash_refunded: 2,
        reason: 'Article endommagé'
      });
    expect(missingReason.status).toBe(400);
    expect(missingReason.body.code).toBe('RESTOCK_REASON_REQUIRED');
    expect(skuStock(db, 'prod-bleach')).toBe(47);

    const invalidReason = await request(app)
      .post(`/api/sales/${saleRes.body.id}/refund`)
      .send({
        items: [{ sale_item_id: item.id, quantity: 1, restock: false, restock_reason: 'BOGUS' }],
        cash_refunded: 2
      });
    expect(invalidReason.status).toBe(400);
    expect(invalidReason.body.code).toBe('RESTOCK_REASON_REQUIRED');

    const refund = await request(app)
      .post(`/api/sales/${saleRes.body.id}/refund`)
      .send({
        items: [{ sale_item_id: item.id, quantity: 1, restock: false, restock_reason: 'damaged' }],
        cash_refunded: 2,
        reason: 'Article endommagé'
      });
    expect(refund.status).toBe(201);
    expect(refund.body.total_refunded).toBe(2);
    expect(refund.body.credit_note.total_ttc).toBe(2);
    expect(skuStock(db, 'prod-bleach')).toBe(47);
    const refundLine: any = db.prepare('SELECT restock, restock_reason FROM refund_items WHERE refund_id = ?')
      .get(refund.body.id);
    expect(refundLine).toMatchObject({ restock: 0, restock_reason: 'DAMAGED' });
    const counter: any = db.prepare('SELECT quantity_refunded FROM sale_items WHERE id = ?').get(item.id);
    expect(counter.quantity_refunded).toBe(1);

    const preview = await request(app)
      .post(`/api/sales/${saleRes.body.id}/refund/preview`)
      .send({
        items: [{ sale_item_id: item.id, quantity: 1, restock: false, restock_reason: 'EXPIRED' }]
      });
    expect(preview.status).toBe(200);
    expect(preview.body.items[0]).toMatchObject({ stock_restored: 0, restock: false });

    const restocked = await request(app)
      .post(`/api/sales/${saleRes.body.id}/refund`)
      .send({ items: [{ sale_item_id: item.id, quantity: 1 }], cash_refunded: 2 });
    expect(restocked.status).toBe(201);
    expect(skuStock(db, 'prod-bleach')).toBe(48);
    const restockedLine: any = db.prepare('SELECT restock FROM refund_items WHERE refund_id = ?')
      .get(restocked.body.id);
    expect(restockedLine.restock).toBe(1);
  });

  it('targets specific debt ticket tied to sale_id for credit-reduction refunds, leaving older open tickets untouched', async () => {
    const db = getDb();

    // Older debt ticket for customer (50.000 DT from August)
    db.prepare(`
      INSERT INTO customer_debt_tickets (id, ticket_number, customer_id, date, total_amount, remaining_amount, status, created_at, updated_at)
      VALUES ('tkt-old', 'TKT-OLD-001', 'cust-refund-test', '2026-08-01', 50.000, 50.000, 'UNPAID', '2026-08-01', '2026-08-01')
    `).run();

    // New Sale 2 on CREDIT for 30.000 DT (15x Bleach @ 2.000 DT)
    const saleRes = await request(app)
      .post('/api/sales')
      .send({
        customer_id: 'cust-refund-test',
        items: [{ sku_id: 'prod-bleach', quantity: 15, unit_price: 2.000 }],
        credit_amount: 30.000,
        cash_paid: 0
      });

    expect(saleRes.status).toBe(201);
    const saleId = saleRes.body.id;

    // Ticket tied to Sale 2 is automatically created
    const sale2Ticket: any = db.prepare('SELECT id, remaining_amount, status FROM customer_debt_tickets WHERE sale_id = ?').get(saleId);
    expect(sale2Ticket).toBeDefined();
    expect(sale2Ticket.remaining_amount).toBe(30.000);

    const saleItem: any = db.prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(saleId);

    // Refund 5 units (10.000 DT) reducing credit
    const refundRes = await request(app)
      .post(`/api/sales/${saleId}/refund`)
      .send({
        items: [{ sale_item_id: saleItem.id, quantity: 5 }],
        credit_reduced: 10.000,
        reason: 'Faulty packaging on 5 bottles'
      });

    expect(refundRes.status).toBe(201);
    expect(refundRes.body.credit_reduced).toBe(10.000);

    // 1. Sale 2 ticket is reduced to 20.000 DT
    const updatedSale2Ticket: any = db.prepare('SELECT remaining_amount, status FROM customer_debt_tickets WHERE id = ?').get(sale2Ticket.id);
    expect(updatedSale2Ticket.remaining_amount).toBe(20.000);
    expect(updatedSale2Ticket.status).toBe('PARTIALLY_PAID');

    // 2. Older ticket remains 50.000 DT and UNTOUCHED (FIFO was NOT applied)
    const oldTicket: any = db.prepare('SELECT remaining_amount, status FROM customer_debt_tickets WHERE id = ?').get('tkt-old');
    expect(oldTicket.remaining_amount).toBe(50.000);
    expect(oldTicket.status).toBe('UNPAID');
  });

  it('supports multiple sequential partial refunds until sale becomes FULLY_REFUNDED', async () => {
    // 10 units @ 2.000 = 20.000 DT
    const saleRes = await request(app)
      .post('/api/sales')
      .send({
        customer_id: 'cust-refund-test',
        items: [{ sku_id: 'prod-bleach', quantity: 10, unit_price: 2.000 }],
        cash_paid: 20.000,
        cash_tendered: 20.000
      });

    expect(saleRes.status).toBe(201);
    const saleId = saleRes.body.id;

    const db = getDb();
    const item: any = db.prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(saleId);

    // Refund 1: 4 units (8.000 DT)
    const ref1 = await request(app)
      .post(`/api/sales/${saleId}/refund`)
      .send({
        items: [{ sale_item_id: item.id, quantity: 4 }],
        cash_refunded: 8.000,
        reason: 'First batch return'
      });

    expect(ref1.status).toBe(201);
    expect(ref1.body.sale_status).toBe('PARTIALLY_REFUNDED');

    // Refund 2: Remaining 6 units (12.000 DT)
    const ref2 = await request(app)
      .post(`/api/sales/${saleId}/refund`)
      .send({
        items: [{ sale_item_id: item.id, quantity: 6 }],
        cash_refunded: 12.000,
        reason: 'Second batch return'
      });

    expect(ref2.status).toBe(201);
    expect(ref2.body.sale_status).toBe('FULLY_REFUNDED');

    const finalSale: any = db.prepare('SELECT status FROM sales WHERE id = ?').get(saleId);
    expect(finalSale.status).toBe('FULLY_REFUNDED');

    // Stock fully restored (50 - 10 + 4 + 6 = 50)
    expect(skuStock(db, 'prod-bleach')).toBe(50);
  });

  it('supports wallet credit payout on refund and credits customer wallet balance', async () => {
    // Sale of 10 Bleach @ 2.000 DT = 20 DT cash
    const saleRes = await request(app)
      .post('/api/sales')
      .send({
        customer_id: 'cust-refund-test',
        items: [{ sku_id: 'prod-bleach', quantity: 10, unit_price: 2.000 }],
        cash_paid: 20.000,
        cash_tendered: 20.000
      });

    const saleId = saleRes.body.id;
    const db = getDb();
    const item: any = db.prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(saleId);

    // Customer has 0 wallet balance
    let cust: any = db.prepare('SELECT wallet_balance FROM customers WHERE id = ?').get('cust-refund-test');
    expect(cust.wallet_balance).toBe(0);

    // Refund 5 units (10.000 DT) paid out as wallet credit
    const refundRes = await request(app)
      .post(`/api/sales/${saleId}/refund`)
      .send({
        items: [{ sale_item_id: item.id, quantity: 5 }],
        wallet_refunded: 10.000,
        reason: 'Customer chose store credit'
      });

    expect(refundRes.status).toBe(201);
    expect(refundRes.body.wallet_refunded).toBe(10.000);

    // Customer wallet credited
    cust = db.prepare('SELECT wallet_balance FROM customers WHERE id = ?').get('cust-refund-test');
    expect(cust.wallet_balance).toBe(10.000);

    // Verify GET /api/sales/:id/refunds returns this refund
    const listRes = await request(app).get(`/api/sales/${saleId}/refunds`);
    expect(listRes.status).toBe(200);
    expect(listRes.body).toHaveLength(1);
    expect(listRes.body[0].wallet_refunded).toBe(10.000);
  });

  it('guarantees exact remaining amount is refunded on the last unit of a line without rounding loss', async () => {
    // 3 items @ 5.000 with 5.000 discount -> line_total = 10.000 DT (3.333333... DT effective each)
    const saleRes = await request(app)
      .post('/api/sales')
      .send({
        items: [{ is_quick_add: 1, quick_add_name: '3-for-10 Special', quantity: 3, unit_price: 5.000, discount_amount: 5.000 }],
        subtotal_ht: 8.403,
        tva_rate: 0.19,
        tva_amount: 1.597,
        total_ttc: 10.000,
        cash_paid: 10.000
      });

    expect(saleRes.status).toBe(201);
    const saleId = saleRes.body.sale.id;
    const db = getDb();
    const item: any = db.prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(saleId);

    // Refund unit 1: effectiveUnitPrice = 10 / 3 = 3.333 DT
    const r1 = await request(app)
      .post(`/api/sales/${saleId}/refund`)
      .send({
        items: [{ sale_item_id: item.id, quantity: 1 }],
        cash_refunded: 3.333
      });
    expect(r1.status).toBe(201);
    expect(r1.body.total_refunded).toBe(3.333);

    // Refund unit 2: effectiveUnitPrice = 10 / 3 = 3.333 DT
    const r2 = await request(app)
      .post(`/api/sales/${saleId}/refund`)
      .send({
        items: [{ sale_item_id: item.id, quantity: 1 }],
        cash_refunded: 3.333
      });
    expect(r2.status).toBe(201);
    expect(r2.body.total_refunded).toBe(3.333);

    // Refund unit 3 (last remaining unit): 10.000 - (3.333 + 3.333) = 3.334 DT
    const r3 = await request(app)
      .post(`/api/sales/${saleId}/refund`)
      .send({
        items: [{ sale_item_id: item.id, quantity: 1 }],
        cash_refunded: 3.334
      });
    expect(r3.status).toBe(201);
    expect(r3.body.total_refunded).toBe(3.334);
    expect(r3.body.sale_status).toBe('FULLY_REFUNDED');

    // Total of all 3 refunds equals 10.000 DT exactly
    const sumRefunds: any = db.prepare('SELECT SUM(total_refunded) as sum FROM refunds WHERE sale_id = ?').get(saleId);
    expect(sumRefunds.sum).toBe(10.000);
  });

  it('rejects cash refund with 400 when register session is closed, but links to open session and updates expected cash when open', async () => {
    const db = getDb();

    // 1. Create a cash sale
    const saleRes = await request(app)
      .post('/api/sales')
      .send({
        customer_id: 'cust-refund-test',
        items: [{ sku_id: 'prod-bleach', quantity: 2, unit_price: 2.000 }],
        cash_paid: 4.000,
        cash_tendered: 4.000
      });
    expect(saleRes.status).toBe(201);
    const saleId = saleRes.body.id;
    const bleachItem: any = db.prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(saleId);

    // 2. Close the open session
    db.prepare("UPDATE register_sessions SET status = 'CLOSED' WHERE id = 'ses-refund-test'").run();

    // 3. Attempt cash refund with closed register -> 400
    const closedRes = await request(app)
      .post(`/api/sales/${saleId}/refund`)
      .send({
        items: [{ sale_item_id: bleachItem.id, quantity: 1 }],
        cash_refunded: 2.000
      });
    expect(closedRes.status).toBe(400);
    expect(closedRes.body.error).toContain('La caisse est fermée');

    // 4. Reopen register session
    db.prepare("UPDATE register_sessions SET status = 'OPEN' WHERE id = 'ses-refund-test'").run();

    // 5. Attempt cash refund again -> succeeds (201) and links to open session
    const openRes = await request(app)
      .post(`/api/sales/${saleId}/refund`)
      .send({
        items: [{ sale_item_id: bleachItem.id, quantity: 1 }],
        cash_refunded: 2.000
      });
    expect(openRes.status).toBe(201);

    const refundRow: any = db.prepare('SELECT session_id FROM refunds WHERE id = ?').get(openRes.body.id);
    expect(refundRow.session_id).toBe('ses-refund-test');
  });

  it('supports two open register sessions and accurately tracks expected_cash on the chosen session', async () => {
    const db = getDb();

    // 1. Session 1 is already seeded ('ses-refund-test', opening_cash 100.000).
    // Let's create Session 2 ('ses-mobile', opening_cash 50.000).
    db.prepare(`
      INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, status)
      VALUES ('ses-mobile', 'SES-MOB-01', 'Mobile Counter', '2026-09-07 09:00:00', 50.000, 'OPEN')
    `).run();

    // 2. Make a sale on Session 1 for 40.000 DT cash (2x Degreaser @ 20.000 DT)
    const saleRes = await request(app)
      .post('/api/sales')
      .send({
        customer_id: 'cust-refund-test',
        session_id: 'ses-refund-test',
        items: [{ sku_id: 'prod-degreaser', quantity: 2, unit_price: 20.000 }],
        cash_paid: 40.000,
        cash_tendered: 40.000
      });
    expect(saleRes.status).toBe(201);
    const saleId = saleRes.body.id;
    const degreaserItem: any = db.prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(saleId);

    // Initial expected_cash check:
    // Session 1: 100 opening + 40 cash sales = 140.000 DT
    // Session 2: 50 opening + 0 cash sales = 50.000 DT
    const status1Before = await request(app).get('/api/register/sessions/ses-refund-test');
    expect(status1Before.body.live_cash_breakdown.expected_cash).toBeUndefined(); // blind count while OPEN
    expect(calculateSessionExpectedCash(db, 'ses-refund-test').expected_cash).toBe(140.000);

    const status2Before = await request(app).get('/api/register/sessions/ses-mobile');
    expect(status2Before.body.live_cash_breakdown.expected_cash).toBeUndefined(); // blind count while OPEN
    expect(calculateSessionExpectedCash(db, 'ses-mobile').expected_cash).toBe(50.000);

    // 3. Process cash refund of 1 unit (20.000 DT) specifically from Session 2 (ses-mobile)
    const refundMobileRes = await request(app)
      .post(`/api/sales/${saleId}/refund`)
      .send({
        session_id: 'ses-mobile',
        items: [{ sale_item_id: degreaserItem.id, quantity: 1 }],
        cash_refunded: 20.000,
        reason: 'Refunded from mobile counter'
      });
    expect(refundMobileRes.status).toBe(201);

    // 4. Assert expected_cash after refunding on Session 2:
    // Session 1 expected_cash: still 140.000 DT (untouched!)
    // Session 2 expected_cash: 50 opening - 20 cash refund = 30.000 DT
    const status1After = await request(app).get('/api/register/sessions/ses-refund-test');
    expect(status1After.body.live_cash_breakdown.expected_cash).toBeUndefined(); // blind count while OPEN
    expect(calculateSessionExpectedCash(db, 'ses-refund-test').expected_cash).toBe(140.000);

    const status2After = await request(app).get('/api/register/sessions/ses-mobile');
    expect(status2After.body.live_cash_breakdown.expected_cash).toBeUndefined(); // blind count while OPEN
    expect(calculateSessionExpectedCash(db, 'ses-mobile').expected_cash).toBe(30.000);

    // 5. Ambiguity test: if no session_id is provided, server defaults to sale's session (ses-refund-test)
    // Refund the remaining 1 unit (20.000 DT) without specifying session_id
    const refundDefaultRes = await request(app)
      .post(`/api/sales/${saleId}/refund`)
      .send({
        items: [{ sale_item_id: degreaserItem.id, quantity: 1 }],
        cash_refunded: 20.000
      });
    expect(refundDefaultRes.status).toBe(201);

    // Session 1 expected_cash: 140 - 20 = 120.000 DT
    // Session 2 expected_cash: still 30.000 DT
    const status1Final = await request(app).get('/api/register/sessions/ses-refund-test');
    expect(status1Final.body.live_cash_breakdown.expected_cash).toBeUndefined(); // blind count while OPEN
    expect(calculateSessionExpectedCash(db, 'ses-refund-test').expected_cash).toBe(120.000);

    const status2Final = await request(app).get('/api/register/sessions/ses-mobile');
    expect(status2Final.body.live_cash_breakdown.expected_cash).toBeUndefined(); // blind count while OPEN
    expect(calculateSessionExpectedCash(db, 'ses-mobile').expected_cash).toBe(30.000);
  });

  it('honors refund_method CREDIT_REDUCTION to reduce open debt ticket on mixed cash+credit sale', async () => {
    const db = getDb();

    // 1. Create a mixed sale: 2x Degreaser @ 15.000 = 30 DT total (10 DT cash, 20 DT credit)
    const saleRes = await request(app)
      .post('/api/sales')
      .send({
        customer_id: 'cust-refund-test',
        items: [{ sku_id: 'prod-degreaser', quantity: 2, unit_price: 15.000 }],
        cash_paid: 10.000,
        cash_tendered: 10.000,
        credit_amount: 20.000
      });

    expect(saleRes.status).toBe(201);
    const saleId = saleRes.body.id;

    // Verify debt ticket was created with 20 DT remaining
    const ticketBefore: any = db.prepare('SELECT * FROM customer_debt_tickets WHERE sale_id = ?').get(saleId);
    expect(ticketBefore).toBeDefined();
    expect(ticketBefore.remaining_amount).toBe(20.000);

    const degreaserItem: any = db.prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(saleId);

    // 2. Process refund for 1 unit (15 DT) selecting refund_method: 'CREDIT_REDUCTION'
    const refundRes = await request(app)
      .post(`/api/sales/${saleId}/refund`)
      .send({
        refund_method: 'CREDIT_REDUCTION',
        items: [{ sale_item_id: degreaserItem.id, quantity: 1 }],
        reason: 'Client requested credit balance reduction'
      });

    expect(refundRes.status).toBe(201);
    expect(refundRes.body.credit_reduced).toBe(15.000);
    expect(refundRes.body.cash_refunded).toBe(0);

    // 3. Verify debt ticket remaining amount reduced from 20 DT to 5 DT
    const ticketAfter: any = db.prepare('SELECT * FROM customer_debt_tickets WHERE sale_id = ?').get(saleId);
    expect(ticketAfter.remaining_amount).toBe(5.000);
    expect(ticketAfter.status).toBe('PARTIALLY_PAID');
  });

  describe('REF-01: Global cart discount pro-rata refund allocation and 400 capping', () => {
    it('allocates global cart discount pro-rata on full return (20 DT items - 5 DT discount = 15 DT refund)', async () => {
      // 10x Bleach @ 2.000 = 20.000 DT, total_discount = 5.000 DT => total_ttc = 15.000 DT
      const saleRes = await request(app)
        .post('/api/sales')
        .send({
          customer_id: 'cust-refund-test',
          items: [{ sku_id: 'prod-bleach', quantity: 10, unit_price: 2.000 }],
          total_discount: 5.000,
          cash_paid: 15.000,
          cash_tendered: 15.000
        });

      expect(saleRes.status).toBe(201);
      const saleId = saleRes.body.id;
      const itemId = saleRes.body.items[0].id;

      // Full return of all 10 items
      const refundRes = await request(app)
        .post(`/api/sales/${saleId}/refund`)
        .send({
          items: [{ sale_item_id: itemId, quantity: 10 }],
          reason: 'Full return on discounted sale'
        });

      expect(refundRes.status).toBe(201);
      // Under old code, this was 20.000 DT (gross line_total), leaking 5 DT cash!
      // Must be exactly 15.000 DT
      expect(refundRes.body.total_refunded).toBe(15.000);
      expect(refundRes.body.cash_refunded).toBe(15.000);
    });

    it('allocates global cart discount pro-rata across partial returns summing to net total (15.000 DT)', async () => {
      // 2 items: 5x Bleach @ 2.000 = 10.000 DT, 1x Degreaser @ 10.000 = 10.000 DT. Total 20.000 DT.
      // Global discount = 5.000 DT. Total TTC = 15.000 DT.
      // Pro-rata: each line has 10 DT gross, so each line gets 2.500 DT discount => net 7.500 DT each.
      const saleRes = await request(app)
        .post('/api/sales')
        .send({
          customer_id: 'cust-refund-test',
          items: [
            { sku_id: 'prod-bleach', quantity: 5, unit_price: 2.000 },
            { sku_id: 'prod-degreaser', quantity: 1, unit_price: 10.000 }
          ],
          total_discount: 5.000,
          cash_paid: 15.000,
          cash_tendered: 15.000
        });

      expect(saleRes.status).toBe(201);
      const saleId = saleRes.body.id;
      const bleachItemId = saleRes.body.items[0].id;
      const degreaserItemId = saleRes.body.items[1].id;

      // Partial return 1: return all bleach items (net should be 7.500 DT)
      const ref1 = await request(app)
        .post(`/api/sales/${saleId}/refund`)
        .send({
          items: [{ sale_item_id: bleachItemId, quantity: 5 }],
          reason: 'Partial return line 1'
        });
      expect(ref1.status).toBe(201);
      expect(ref1.body.total_refunded).toBe(7.500);

      // Partial return 2: return degreaser item (net should be 7.500 DT)
      const ref2 = await request(app)
        .post(`/api/sales/${saleId}/refund`)
        .send({
          items: [{ sale_item_id: degreaserItemId, quantity: 1 }],
          reason: 'Partial return line 2'
        });
      expect(ref2.status).toBe(201);
      expect(ref2.body.total_refunded).toBe(7.500);

      // Cumulative refunds exactly equal sale total_ttc (15.000 DT)
      expect(ref1.body.total_refunded + ref2.body.total_refunded).toBe(15.000);
    });

    it('correctly allocates discount on a reseller credit sale refunded via CREDIT_REDUCTION', async () => {
      const db = getDb();
      db.prepare(`
        INSERT INTO customers (id, name, type, reseller_discount_percent, wallet_balance, created_at, updated_at)
        VALUES ('cust-reseller-ref', 'Reseller Discount Co', 'RESELLER', 10, 0, '2026-09-07', '2026-09-07')
      `).run();

      // 2x Degreaser @ 10.000 = 20.000 DT, global cart discount 5.000 DT => 15.000 DT credit sale
      const saleRes = await request(app)
        .post('/api/sales')
        .send({
          customer_id: 'cust-reseller-ref',
          items: [{ sku_id: 'prod-degreaser', quantity: 2, unit_price: 10.000 }],
          total_discount: 5.000,
          credit_amount: 15.000
        });

      expect(saleRes.status).toBe(201);
      const saleId = saleRes.body.id;
      const itemId = saleRes.body.items[0].id;

      // Debt ticket created with 15.000 DT remaining
      const ticketBefore: any = db.prepare('SELECT * FROM customer_debt_tickets WHERE sale_id = ?').get(saleId);
      expect(ticketBefore.remaining_amount).toBe(15.000);

      // Refund 1 unit: net should be 7.500 DT credit reduction
      const refRes = await request(app)
        .post(`/api/sales/${saleId}/refund`)
        .send({
          refund_method: 'CREDIT_REDUCTION',
          items: [{ sale_item_id: itemId, quantity: 1 }],
          reason: 'Reseller return 1 unit'
        });

      expect(refRes.status).toBe(201);
      expect(refRes.body.credit_reduced).toBe(7.500);

      const ticketAfter: any = db.prepare('SELECT * FROM customer_debt_tickets WHERE sale_id = ?').get(saleId);
      expect(ticketAfter.remaining_amount).toBe(7.500);
    });

    it('rejects with HTTP 400 when cumulative refunds would exceed sale.total_ttc', async () => {
      // 10 DT sale
      const saleRes = await request(app)
        .post('/api/sales')
        .send({
          customer_id: 'cust-refund-test',
          items: [{ sku_id: 'prod-bleach', quantity: 5, unit_price: 2.000 }],
          cash_paid: 10.000,
          cash_tendered: 10.000
        });

      expect(saleRes.status).toBe(201);
      const saleId = saleRes.body.id;
      const itemId = saleRes.body.items[0].id;

      // Refund all 5 units => 10 DT refunded
      const ref1 = await request(app)
        .post(`/api/sales/${saleId}/refund`)
        .send({
          items: [{ sale_item_id: itemId, quantity: 5 }]
        });
      expect(ref1.status).toBe(201);

      // Attempting to refund again on already fully refunded sale returns 400
      const ref2 = await request(app)
        .post(`/api/sales/${saleId}/refund`)
        .send({
          items: [{ sale_item_id: itemId, quantity: 1 }]
        });
      expect(ref2.status).toBe(400);
      expect(ref2.body.error).toBeDefined();
    });

    it('returns debt_ticket in GET /api/sales/:id and enforces remaining debt cap with wallet split (REF-02)', async () => {
      const db = getDb();

      // 1. Create a credit sale of 20.000 DT (2 x 10.000 DT item)
      const saleRes = await request(app)
        .post('/api/sales')
        .send({
          customer_id: 'cust-refund-test',
          items: [{ sku_id: 'prod-bleach', quantity: 10, unit_price: 2.000 }],
          credit_amount: 20.000
        });

      expect(saleRes.status).toBe(201);
      const saleId = saleRes.body.id;
      const itemId = saleRes.body.items[0].id;

      // 2. GET /api/sales/:id should include the debt ticket
      const getSaleRes = await request(app).get(`/api/sales/${saleId}`);
      expect(getSaleRes.status).toBe(200);
      expect(getSaleRes.body.debt_ticket).toBeDefined();
      expect(getSaleRes.body.debt_ticket.total_amount).toBe(20.000);
      expect(getSaleRes.body.debt_ticket.remaining_amount).toBe(20.000);

      // 3. Customer pays 15.000 DT towards debt, leaving 5.000 DT remaining debt
      const payRes = await request(app)
        .post('/api/customers/cust-refund-test/payments')
        .send({
          amount: 15.000,
          payment_method: 'CASH',
          notes: 'Partial payment on debt ticket'
        });
      expect(payRes.status).toBe(200);

      // Verify ticket now has remaining_amount = 5.000 DT
      const getSaleRes2 = await request(app).get(`/api/sales/${saleId}`);
      expect(getSaleRes2.body.debt_ticket).toBeDefined();
      expect(getSaleRes2.body.debt_ticket.remaining_amount).toBe(5.000);

      // 4. Customer returns 5 units (10.000 DT total refund).
      // Attempting to reduce credit by 10.000 DT must fail with HTTP 400 (cannot reduce below 0)
      const overCreditRef = await request(app)
        .post(`/api/sales/${saleId}/refund`)
        .send({
          items: [{ sale_item_id: itemId, quantity: 5 }],
          credit_reduced: 10.000
        });
      expect(overCreditRef.status).toBe(400);
      expect(overCreditRef.body.error).toContain('dépasse le solde restant du billet');

      // 5. Proper split: Cap credit_reduced at ticket remaining (5.000 DT), refund remaining 5.000 DT to WALLET
      const splitRef = await request(app)
        .post(`/api/sales/${saleId}/refund`)
        .send({
          items: [{ sale_item_id: itemId, quantity: 5 }],
          credit_reduced: 5.000,
          wallet_refunded: 5.000,
          reason: 'Return with split to remaining debt and wallet'
        });
      expect(splitRef.status).toBe(201);
      expect(splitRef.body.credit_reduced).toBe(5.000);
      expect(splitRef.body.wallet_refunded).toBe(5.000);

      // Debt ticket is now fully paid (remaining_amount = 0)
      const ticketFinal: any = db.prepare('SELECT * FROM customer_debt_tickets WHERE sale_id = ?').get(saleId);
      expect(ticketFinal.remaining_amount).toBe(0.000);
      expect(ticketFinal.status).toBe('PAID');

      // Customer wallet balance increased by 5.000 DT
      const custFinal: any = db.prepare('SELECT wallet_balance FROM customers WHERE id = ?').get('cust-refund-test');
      expect(custFinal.wallet_balance).toBe(5.000);
    });

    it('rejects duplicate sale_item_ids in refund request when merged quantity exceeds available (Item 1)', async () => {
      const db = getDb();

      // 1. Create a sale with quantity = 3 of prod-bleach + 1 of prod-degreaser (total 21.000 DT)
      const saleRes = await request(app)
        .post('/api/sales')
        .send({
          session_id: 'ses-refund-test',
          customer_id: 'cust-refund-test',
          items: [
            { sku_id: 'prod-bleach', quantity: 3, unit_price: 2.000 },
            { sku_id: 'prod-degreaser', quantity: 1, unit_price: 15.000 }
          ],
          cash_paid: 21.000,
          cash_tendered: 21.000
        });

      expect(saleRes.status).toBe(201);
      const saleId = saleRes.body.id;
      const itemId = saleRes.body.items[0].id;

      // Initial state before refund attempt
      const stockBefore = skuStock(db, 'prod-bleach');
      const sesBefore: any = db.prepare('SELECT expected_cash FROM register_sessions WHERE id = ?').get('ses-refund-test');
      const cashBefore = sesBefore.expected_cash;

      // 2. Attempt refund with same line twice: 2 + 2 = 4 on a quantity of 3
      const dupRefRes = await request(app)
        .post(`/api/sales/${saleId}/refund`)
        .send({
          session_id: 'ses-refund-test',
          items: [
            { sale_item_id: itemId, quantity: 2 },
            { sale_item_id: itemId, quantity: 2 }
          ]
        });

      // Must be rejected with HTTP 400
      expect(dupRefRes.status).toBe(400);

      // Verify stock, quantity_refunded and cash remain unchanged
      expect(skuStock(db, 'prod-bleach')).toBe(stockBefore);

      const itemAfter: any = db.prepare('SELECT quantity_refunded FROM sale_items WHERE id = ?').get(itemId);
      expect(itemAfter.quantity_refunded).toBe(0);

      const sesAfter: any = db.prepare('SELECT expected_cash FROM register_sessions WHERE id = ?').get('ses-refund-test');
      expect(sesAfter.expected_cash).toBe(cashBefore);
    });
  });

  describe('Hostile-payload tests for the refund endpoint (Batch 3 Item 2)', () => {
    let saleId: string;
    let itemId: string;
    let otherSaleId: string;
    let otherItemId: string;

    beforeEach(async () => {
      // Create primary sale with 3x prod-bleach (total 6.000 DT)
      const res1 = await request(app)
        .post('/api/sales')
        .send({
          session_id: 'ses-refund-test',
          customer_id: 'cust-refund-test',
          items: [{ sku_id: 'prod-bleach', quantity: 3, unit_price: 2.000 }],
          cash_paid: 6.000,
          cash_tendered: 6.000
        });
      expect(res1.status).toBe(201);
      saleId = res1.body.id;
      itemId = res1.body.items[0].id;

      // Create a second sale for cross-sale item test
      const res2 = await request(app)
        .post('/api/sales')
        .send({
          session_id: 'ses-refund-test',
          customer_id: 'cust-refund-test',
          items: [{ sku_id: 'prod-degreaser', quantity: 1, unit_price: 15.000 }],
          cash_paid: 15.000,
          cash_tendered: 15.000
        });
      expect(res2.status).toBe(201);
      otherSaleId = res2.body.id;
      otherItemId = res2.body.items[0].id;
    });

    it('rejects refund request with empty items array', async () => {
      const res = await request(app)
        .post(`/api/sales/${saleId}/refund`)
        .send({
          session_id: 'ses-refund-test',
          items: []
        });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/Au moins une ligne doit être remboursée/i);
    });

    it('rejects refund request with quantity 0', async () => {
      const res = await request(app)
        .post(`/api/sales/${saleId}/refund`)
        .send({
          session_id: 'ses-refund-test',
          items: [{ sale_item_id: itemId, quantity: 0 }]
        });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/Quantité de remboursement invalide/i);
    });

    it('rejects refund request with negative quantity (-1)', async () => {
      const res = await request(app)
        .post(`/api/sales/${saleId}/refund`)
        .send({
          session_id: 'ses-refund-test',
          items: [{ sale_item_id: itemId, quantity: -1 }]
        });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/Quantité de remboursement invalide/i);
    });

    it('rejects refund request with NaN quantity', async () => {
      const res = await request(app)
        .post(`/api/sales/${saleId}/refund`)
        .send({
          session_id: 'ses-refund-test',
          items: [{ sale_item_id: itemId, quantity: 'NaN' }]
        });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/Quantité de remboursement invalide/i);
    });

    it('rejects refund request with non-numeric string quantity ("abc")', async () => {
      const res = await request(app)
        .post(`/api/sales/${saleId}/refund`)
        .send({
          session_id: 'ses-refund-test',
          items: [{ sale_item_id: itemId, quantity: 'abc' }]
        });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/Quantité de remboursement invalide/i);
    });

    it('rejects fractional quantity on integer-only lines (1.5 on item with quantity 3)', async () => {
      const res = await request(app)
        .post(`/api/sales/${saleId}/refund`)
        .send({
          session_id: 'ses-refund-test',
          items: [{ sale_item_id: itemId, quantity: 1.5 }]
        });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/Quantité fractionnaire/i);
    });

    it('rejects unknown sale_item_id', async () => {
      const res = await request(app)
        .post(`/api/sales/${saleId}/refund`)
        .send({
          session_id: 'ses-refund-test',
          items: [{ sale_item_id: 'non-existent-line-id', quantity: 1 }]
        });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/ligne de vente introuvable/i);
    });

    it('rejects sale_item_id from another sale', async () => {
      const res = await request(app)
        .post(`/api/sales/${saleId}/refund`)
        .send({
          session_id: 'ses-refund-test',
          items: [{ sale_item_id: otherItemId, quantity: 1 }]
        });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/ligne de vente introuvable/i);
    });

    it('rejects payouts not summing to the refund total', async () => {
      // 1 item of bleach @ 2.000 DT refunded, but payout says 5.000 DT cash
      const res = await request(app)
        .post(`/api/sales/${saleId}/refund`)
        .send({
          session_id: 'ses-refund-test',
          items: [{ sale_item_id: itemId, quantity: 1 }],
          cash_refunded: 5.000
        });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/total ventilé.*ne correspond pas|payout total.*does not equal/i);
    });

    it('rejects negative payout amounts', async () => {
      const res = await request(app)
        .post(`/api/sales/${saleId}/refund`)
        .send({
          session_id: 'ses-refund-test',
          items: [{ sale_item_id: itemId, quantity: 1 }],
          cash_refunded: -2.000
        });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/montants.*ne peuvent pas être négatifs|payout amounts cannot be negative/i);
    });
  });

  describe('Phase 2 (F2): Debt-first allocation, tender-capped capacities, and read-only preview', () => {
    it('rejects cash refund on an unpaid credit sale with 400 and protects cash drawer', async () => {
      // 1. Create 100% credit sale of 20 DT (10 bleach @ 2.000 DT)
      const saleRes = await request(app)
        .post('/api/sales')
        .send({
          customer_id: 'cust-refund-test',
          items: [{ sku_id: 'prod-bleach', quantity: 10, unit_price: 2.000 }],
          credit_amount: 20.000,
          cash_paid: 0
        });
      expect(saleRes.status).toBe(201);
      const saleId = saleRes.body.id;
      const db = getDb();
      const item: any = db.prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(saleId);

      // Attempting to refund cash from drawer on an unpaid credit sale must fail with 400
      const refundRes = await request(app)
        .post(`/api/sales/${saleId}/refund`)
        .send({
          items: [{ sale_item_id: item.id, quantity: 5 }],
          cash_refunded: 10.000
        });
      expect(refundRes.status).toBe(400);
      expect(refundRes.body.error).toMatch(/dépasse|espèces|capacité|dette/i);
    });

    it('debt-first auto-allocation: automatically reduces open debt ticket before cash or wallet', async () => {
      // Credit sale of 30 DT (15 bleach @ 2.000 DT)
      const saleRes = await request(app)
        .post('/api/sales')
        .send({
          customer_id: 'cust-refund-test',
          items: [{ sku_id: 'prod-bleach', quantity: 15, unit_price: 2.000 }],
          credit_amount: 30.000,
          cash_paid: 0
        });
      expect(saleRes.status).toBe(201);
      const saleId = saleRes.body.id;
      const db = getDb();
      const item: any = db.prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(saleId);

      // Request refund of 5 units (10.000 DT) without specifying payout method
      const refundRes = await request(app)
        .post(`/api/sales/${saleId}/refund`)
        .send({
          items: [{ sale_item_id: item.id, quantity: 5 }]
        });
      expect(refundRes.status).toBe(201);
      expect(refundRes.body.credit_reduced).toBe(10.000);
      expect(refundRes.body.cash_refunded).toBe(0);
      expect(refundRes.body.wallet_refunded).toBe(0);

      // Ticket remaining becomes 20.000 DT
      const ticket: any = db.prepare('SELECT remaining_amount, status FROM customer_debt_tickets WHERE sale_id = ?').get(saleId);
      expect(ticket.remaining_amount).toBe(20.000);
      expect(ticket.status).toBe('PARTIALLY_PAID');
    });

    it('cash refund capacity is strictly capped by cash actually tendered minus prior cash refunds', async () => {
      // Split sale: 10.000 DT cash + 30.000 DT credit = 40.000 DT total (20 bleach @ 2.000 DT)
      const saleRes = await request(app)
        .post('/api/sales')
        .send({
          customer_id: 'cust-refund-test',
          items: [{ sku_id: 'prod-bleach', quantity: 20, unit_price: 2.000 }],
          cash_paid: 10.000,
          cash_tendered: 10.000,
          credit_amount: 30.000
        });
      expect(saleRes.status).toBe(201);
      const saleId = saleRes.body.id;
      const db = getDb();
      const item: any = db.prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(saleId);

      // Attempting to refund 25.000 DT in cash must fail because cash tendered was only 10.000 DT
      const refundRes = await request(app)
        .post(`/api/sales/${saleId}/refund`)
        .send({
          items: [{ sale_item_id: item.id, quantity: 15 }], // 30 DT refund
          credit_reduced: 5.000,
          cash_refunded: 25.000
        });
      expect(refundRes.status).toBe(400);
      expect(refundRes.body.error).toMatch(/dépasse|espèces|capacité|dette/i);
    });

    it('counts debt paid after the sale as value received and can refund it in cash', async () => {
      // 1. Credit sale of 40 DT (20 bleach @ 2.000 DT)
      const saleRes = await request(app)
        .post('/api/sales')
        .send({
          customer_id: 'cust-refund-test',
          items: [{ sku_id: 'prod-bleach', quantity: 20, unit_price: 2.000 }],
          credit_amount: 40.000,
          cash_paid: 0
        });
      expect(saleRes.status).toBe(201);
      const saleId = saleRes.body.id;
      const db = getDb();
      const item: any = db.prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(saleId);

      // 2. Customer later pays 25 DT towards their debt off-store
      const payRes = await request(app)
        .post('/api/customers/cust-refund-test/payments')
        .send({
          amount: 25.000,
          payment_method: 'Cash',
          notes: 'Backoffice debt settlement'
        });
      expect(payRes.status).toBe(200);

      // Ticket now has 15 DT remaining
      const ticket: any = db.prepare('SELECT remaining_amount FROM customer_debt_tickets WHERE sale_id = ?').get(saleId);
      expect(ticket.remaining_amount).toBe(15.000);

      // 3. A payout larger than the refunded item total is rejected.
      const overpay = await request(app)
        .post(`/api/sales/${saleId}/refund`)
        .send({
          items: [{ sale_item_id: item.id, quantity: 20 }],
          credit_reduced: 15.000,
          cash_refunded: 30.000
        });
      expect(overpay.status).toBe(400);
      expect(overpay.body.error).toMatch(/total ventilé|ne correspond/i);

      // 4. Proper composition: 15 DT credit closes the ticket, 25 DT cash
      // returns the payment the customer made after the sale.
      const properRefund = await request(app)
        .post(`/api/sales/${saleId}/refund`)
        .send({
          items: [{ sale_item_id: item.id, quantity: 20 }],
          credit_reduced: 15.000,
          cash_refunded: 25.000
        });
      expect(properRefund.status).toBe(201);
      expect(properRefund.body.credit_reduced).toBe(15.000);
      expect(properRefund.body.cash_refunded).toBe(25.000);
      expect(properRefund.body.sale_status).toBe('FULLY_REFUNDED');

      // Nothing moved to the wallet: the customer was paid back in cash.
      const cust: any = db.prepare('SELECT wallet_balance FROM customers WHERE id = ?').get('cust-refund-test');
      expect(cust.wallet_balance).toBe(0);

      // Ticket status is PAID (0 remaining)
      const finalTicket: any = db.prepare('SELECT remaining_amount, status FROM customer_debt_tickets WHERE sale_id = ?').get(saleId);
      expect(finalTicket.remaining_amount).toBe(0);
      expect(finalTicket.status).toBe('PAID');
    });

    it('rejects any refund where FULLY_REFUNDED coexists with an open debt ticket', async () => {
      // Credit sale of 50 DT (25 bleach @ 2.000 DT)
      const saleRes = await request(app)
        .post('/api/sales')
        .send({
          customer_id: 'cust-refund-test',
          items: [{ sku_id: 'prod-bleach', quantity: 25, unit_price: 2.000 }],
          credit_amount: 50.000,
          cash_paid: 0
        });
      expect(saleRes.status).toBe(201);
      const saleId = saleRes.body.id;
      const db = getDb();
      const item: any = db.prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(saleId);

      // Customer tries full return of all 25 units (50 DT), but requests credit_reduced: 20 and wallet_refunded: 30,
      // leaving 30 DT open on the debt ticket while the sale becomes FULLY_REFUNDED. Must be rejected!
      const res = await request(app)
        .post(`/api/sales/${saleId}/refund`)
        .send({
          items: [{ sale_item_id: item.id, quantity: 25 }],
          credit_reduced: 20.000,
          wallet_refunded: 30.000
        });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/dette|ticket|ouvert|FULLY_REFUNDED|priorité|capacité/i);
    });

    it('provides a read-only preview endpoint calculating debt-first allocation and capacities', async () => {
      // 1. Create split sale: 20 DT cash + 30 DT credit = 50 DT total
      const saleRes = await request(app)
        .post('/api/sales')
        .send({
          customer_id: 'cust-refund-test',
          items: [{ sku_id: 'prod-bleach', quantity: 25, unit_price: 2.000 }],
          cash_paid: 20.000,
          cash_tendered: 20.000,
          credit_amount: 30.000
        });
      const saleId = saleRes.body.id;
      const db = getDb();
      const item: any = db.prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(saleId);

      // GET preview
      const getPreview = await request(app).get(`/api/sales/${saleId}/refund/preview`);
      expect(getPreview.status).toBe(200);
      expect(getPreview.body.capacities.open_debt).toBe(30.000);
      expect(getPreview.body.capacities.max_cash).toBe(20.000);

      // POST preview for 15 units (30 DT)
      const postPreview = await request(app)
        .post(`/api/sales/${saleId}/refund/preview`)
        .send({
          items: [{ sale_item_id: item.id, quantity: 15 }]
        });
      expect(postPreview.status).toBe(200);
      expect(postPreview.body.total_refunded).toBe(30.000);
      expect(postPreview.body.suggested_allocation.credit_reduced).toBe(30.000);
      expect(postPreview.body.suggested_allocation.cash_refunded).toBe(0);

      // Verify no DB writes occurred
      const countRefunds: any = db.prepare('SELECT COUNT(*) as count FROM refunds WHERE sale_id = ?').get(saleId);
      expect(countRefunds.count).toBe(0);
    });

    it('rejects a full refund of a credit sale that leaves debt open while retained goods value is 0 (fails if ONLY Guard 1 removed)', async () => {
      // Sale: 50.000 DT (25 bleach @ 2.000 DT), 100% credit
      const saleRes = await request(app)
        .post('/api/sales')
        .send({
          customer_id: 'cust-refund-test',
          items: [{ sku_id: 'prod-bleach', quantity: 25, unit_price: 2.000 }],
          credit_amount: 50.000,
          cash_paid: 0
        });
      expect(saleRes.status).toBe(201);
      const saleId = saleRes.body.id;
      const db = getDb();
      const item: any = db.prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(saleId);

      // Full return of all 25 units (50 DT). Retained goods value = 0 DT.
      // Cashier explicitly sets credit_reduced: 20.000 and wallet_refunded: 30.000.
      // This leaves 30.000 DT open debt on a FULLY_REFUNDED sale.
      const res = await request(app)
        .post(`/api/sales/${saleId}/refund`)
        .send({
          items: [{ sale_item_id: item.id, quantity: 25 }],
          credit_reduced: 20.000,
          wallet_refunded: 30.000
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toContain('FULLY_REFUNDED');
      expect(res.body.error).toContain('ne peut pas conserver un ticket de dette ouvert');
    });

    it('rejects a partial refund that leaves open debt greater than retained goods value while NOT fully refunded (fails if ONLY Guard 2 removed)', async () => {
      // Sale: 30 Bleach @ 2.000 = 60 DT, 2 Degreaser @ 15.000 = 30 DT. Total: 90.000 DT
      // Payment: 30.000 DT cash + 60.000 DT credit
      const saleRes = await request(app)
        .post('/api/sales')
        .send({
          customer_id: 'cust-refund-test',
          items: [
            { sku_id: 'prod-bleach', quantity: 30, unit_price: 2.000 },
            { sku_id: 'prod-degreaser', quantity: 2, unit_price: 15.000 }
          ],
          cash_paid: 30.000,
          cash_tendered: 30.000,
          credit_amount: 60.000
        });
      expect(saleRes.status).toBe(201);
      const saleId = saleRes.body.id;
      const db = getDb();
      const bleachItem: any = db.prepare('SELECT id FROM sale_items WHERE sale_id = ? AND sku_id = ?').get(saleId, 'prod-bleach');

      // Customer returns ONLY bleach (60.000 DT). Degreaser (30.000 DT) is retained!
      // isFullRefund is FALSE (only 1 of 2 items returned, 30 DT goods retained).
      // Cashier specifies credit_reduced: 10.000, cash_refunded: 30.000, wallet_refunded: 20.000.
      // remainingDebt = 60 - 10 = 50.000 DT.
      // remainingGoodsValue = 90 - 60 = 30.000 DT.
      // 50.000 DT debt > 30.000 DT retained goods.
      const res = await request(app)
        .post(`/api/sales/${saleId}/refund`)
        .send({
          session_id: 'ses-refund-test',
          items: [{ sale_item_id: bleachItem.id, quantity: 30 }],
          credit_reduced: 10.000,
          cash_refunded: 30.000,
          wallet_refunded: 20.000
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toContain('ne peut pas dépasser la valeur des articles conservés');
      expect(res.body.error).toContain('50.000 DT');
      expect(res.body.error).toContain('30.000 DT');
    });

    it('rejects cash+wallet payout exceeding actual paid capacity when debt is already settled (fails if ONLY Guard 3 removed)', async () => {
      // Sale: 25 bleach @ 2.000 = 50.000 DT. Payment: 20.000 DT cash + 30.000 DT credit
      const saleRes = await request(app)
        .post('/api/sales')
        .send({
          customer_id: 'cust-refund-test',
          items: [{ sku_id: 'prod-bleach', quantity: 25, unit_price: 2.000 }],
          cash_paid: 20.000,
          cash_tendered: 20.000,
          credit_amount: 30.000
        });
      expect(saleRes.status).toBe(201);
      const saleId = saleRes.body.id;
      const db = getDb();
      const item: any = db.prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(saleId);

      // Simulate debt ticket closed / settled off-system (e.g. status PAID, remaining 0)
      // so open_debt = 0 and actual_paid = 20.000 DT
      db.prepare(`UPDATE customer_debt_tickets SET remaining_amount = 0, status = 'PAID' WHERE sale_id = ?`).run(saleId);

      // Customer returns 20 units (40.000 DT). 5 units (10.000 DT) retained.
      // isFullRefund is FALSE -> Guard 1 does NOT fire.
      // open_debt is 0 -> remainingDebt = 0 <= 10.000 DT (remainingGoodsValue) -> Guard 2 does NOT fire!
      // Cashier requests 20 DT cash + 20 DT wallet = 40.000 DT payout.
      // maxPaidRefundable is 20.000 DT. Payout 40.000 DT exceeds paid capacity!
      const res = await request(app)
        .post(`/api/sales/${saleId}/refund`)
        .send({
          session_id: 'ses-refund-test',
          items: [{ sale_item_id: item.id, quantity: 20 }],
          cash_refunded: 20.000,
          wallet_refunded: 20.000,
          credit_reduced: 0
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toContain('dépasse la capacité payée pour cette vente');
      expect(res.body.error).toContain('40.000 DT');
      expect(res.body.error).toContain('20.000 DT');
    });

    it('preview endpoint: correctly calculates max_wallet across walk-in, cash customer, off-store debt paid, and prior refunds', async () => {
      const db = getDb();

      // (a) Walk-in sale: max_wallet must be 0
      const walkInRes = await request(app)
        .post('/api/sales')
        .send({
          customer_id: null,
          items: [{ sku_id: 'prod-bleach', quantity: 10, unit_price: 2.000 }],
          cash_paid: 20.000,
          cash_tendered: 20.000
        });
      expect(walkInRes.status).toBe(201);
      const walkInPreview = await request(app).get(`/api/sales/${walkInRes.body.id}/refund/preview`);
      expect(walkInPreview.status).toBe(200);
      expect(walkInPreview.body.capacities.max_wallet).toBe(0);

      // (b) Customer sale paid cash: max_wallet equals cash paid (20.000 DT)
      const custCashRes = await request(app)
        .post('/api/sales')
        .send({
          customer_id: 'cust-refund-test',
          items: [{ sku_id: 'prod-bleach', quantity: 10, unit_price: 2.000 }],
          cash_paid: 20.000,
          cash_tendered: 20.000
        });
      expect(custCashRes.status).toBe(201);
      const custCashPreview = await request(app).get(`/api/sales/${custCashRes.body.id}/refund/preview`);
      expect(custCashPreview.status).toBe(200);
      expect(custCashPreview.body.capacities.max_wallet).toBe(20.000);

      // (c) Credit sale with debt paid off-store, and after a prior wallet refund:
      // Sale: 50.000 DT (25 bleach @ 2.000 DT) on 100% credit
      const creditSaleRes = await request(app)
        .post('/api/sales')
        .send({
          customer_id: 'cust-refund-test',
          items: [{ sku_id: 'prod-bleach', quantity: 25, unit_price: 2.000 }],
          credit_amount: 50.000,
          cash_paid: 0
        });
      expect(creditSaleRes.status).toBe(201);
      const creditSaleId = creditSaleRes.body.id;
      // Customer pays 30.000 DT off-store towards their debt
      const payRes = await request(app)
        .post('/api/customers/cust-refund-test/payments')
        .send({
          amount: 30.000,
          payment_method: 'Bank Transfer',
          notes: 'Off-store settlement'
        });
      expect(payRes.status).toBe(200);

      // Prior wallet refund of 5 units (10.000 DT)
      const item: any = db.prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(creditSaleId);
      const priorRefundRes = await request(app)
        .post(`/api/sales/${creditSaleId}/refund`)
        .send({
          items: [{ sale_item_id: item.id, quantity: 5 }],
          wallet_refunded: 10.000,
          credit_reduced: 0
        });
      expect(priorRefundRes.status).toBe(201);

      // GET preview: max_wallet should be actual_paid (30.000) - prior_wallet (10.000) = 20.000 DT
      const previewRes = await request(app).get(`/api/sales/${creditSaleId}/refund/preview`);
      expect(previewRes.status).toBe(200);
      expect(previewRes.body.capacities.debt_paid_on_ticket).toBe(30.000);
      expect(previewRes.body.capacities.prior_wallet).toBe(10.000);
      expect(previewRes.body.capacities.max_wallet).toBe(20.000);

      // POST preview: assert suggested allocation sums to refund total
      const postPreviewRes = await request(app)
        .post(`/api/sales/${creditSaleId}/refund/preview`)
        .send({
          items: [{ sale_item_id: item.id, quantity: 15 }]
        });
      expect(postPreviewRes.status).toBe(200);
      const total = postPreviewRes.body.total_refunded; // 15 * 2.000 = 30.000 DT
      expect(total).toBe(30.000);
      const { credit_reduced, cash_refunded, wallet_refunded } = postPreviewRes.body.suggested_allocation;
      expect(credit_reduced + cash_refunded + wallet_refunded).toBeCloseTo(total, 3);
      expect(credit_reduced).toBe(20.000); // open debt was 20.000 DT
      expect(cash_refunded).toBe(10.000);  // debt payments count as value received
      expect(wallet_refunded).toBe(0);     // nothing was paid from the wallet
    });

    it('rejects wallet refund for a walk-in sale without a customer with translated French error', async () => {
      // Walk-in sale: 20 DT cash
      const saleRes = await request(app)
        .post('/api/sales')
        .send({
          customer_id: null,
          items: [{ sku_id: 'prod-bleach', quantity: 10, unit_price: 2.000 }],
          cash_paid: 20.000,
          cash_tendered: 20.000
        });
      expect(saleRes.status).toBe(201);
      const saleId = saleRes.body.id;
      const db = getDb();
      const item: any = db.prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(saleId);

      // Attempt wallet refund on walk-in sale
      const res = await request(app)
        .post(`/api/sales/${saleId}/refund`)
        .send({
          items: [{ sale_item_id: item.id, quantity: 5 }],
          wallet_refunded: 10.000
        });
      expect(res.status).toBe(400);
      expect(res.body.error).toContain('Impossible de rembourser sur le portefeuille');
      expect(res.body.error).toContain('pas de compte client associé');
    });
  });

  describe('Phase 2 audit fixes (R-01..R-04)', () => {
    const makeSale = (over: any = {}) =>
      request(app).post('/api/sales').send({
        session_id: 'ses-refund-test',
        items: [{ sku_id: 'prod-bleach', quantity: 2, unit_price: 2 }],
        cash_paid: 4,
        ...over
      });

    it('R-01 refunds an uncleared cheque as a debt reduction and cancels the paper', async () => {
      const sale = await makeSale({
        customer_id: 'cust-refund-test',
        cash_paid: 0, check_paid: 4, check_number: 'CHQ-AUDIT-R1', check_bank: 'BIAT'
      });
      expect(sale.status).toBe(201);

      const refund = await request(app)
        .post(`/api/sales/${sale.body.id}/refund`)
        .send({
          items: sale.body.items.map((i: any) => ({ sale_item_id: i.id, quantity: i.quantity })),
          credit_reduced: 4
        });

      expect(refund.status).toBe(201);
      expect(refund.body.cash_refunded).toBe(0);
      expect(refund.body.credit_reduced).toBe(4);
      expect(refund.body.total_refunded).toBe(4);

      const paper: any = getDb().prepare("SELECT status, notes FROM commercial_paper WHERE sale_id = ?").get(sale.body.id);
      expect(paper.status).toBe('ANNULE');
      expect(paper.notes).toContain('Annulé par remboursement');
    });

    it('requires an administrator to cash-refund a non-cash sale', async () => {
      getDb()
        .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('is_auth_configured', 'true')")
        .run();
      await request(app).post('/api/cashiers').send({ name: 'Caissier Refund', pin: '4321', role: 'CASHIER' });
      const login = await unauthenticatedRequest(app).post('/api/auth/session').send({ pin: '4321' });
      expect(login.status).toBe(200);
      const token = login.body.token as string;

      // T5: the cashier refunds only their own sales, so both sales below are
      // made by the refunding cashier (the ADMIN_REQUIRED assertions stand).
      const makeCashierSale = (over: any = {}) =>
        unauthenticatedRequest(app).post('/api/sales').set('Authorization', `Bearer ${token}`).send({
          session_id: 'ses-refund-test',
          items: [{ sku_id: 'prod-bleach', quantity: 2, unit_price: 2 }],
          cash_paid: 4,
          ...over
        });
      const cardSale = await makeCashierSale({ cash_paid: 0, card_paid: 4 });
      const cardItems = cardSale.body.items.map((i: any) => ({ sale_item_id: i.id, quantity: i.quantity }));

      const denied = await unauthenticatedRequest(app)
        .post(`/api/sales/${cardSale.body.id}/refund`)
        .set('Authorization', `Bearer ${token}`)
        .send({ items: cardItems });
      expect(denied.status).toBe(403);
      expect(denied.body.code).toBe('ADMIN_REQUIRED');

      const count: any = getDb()
        .prepare('SELECT COUNT(*) AS c FROM refunds WHERE sale_id = ?')
        .get(cardSale.body.id);
      expect(count.c).toBe(0);

      const approved = await request(app)
        .post(`/api/sales/${cardSale.body.id}/refund`)
        .send({ items: cardItems });
      expect(approved.status).toBe(201);
      expect(approved.body.cash_refunded).toBe(4);

      const cashSale = await makeCashierSale({ cash_paid: 4 });
      const cashItems = cashSale.body.items.map((i: any) => ({ sale_item_id: i.id, quantity: i.quantity }));
      const cashierCash = await unauthenticatedRequest(app)
        .post(`/api/sales/${cashSale.body.id}/refund`)
        .set('Authorization', `Bearer ${token}`)
        .send({ items: cashItems });
      expect(cashierCash.status).toBe(201);
      expect(cashierCash.body.cash_refunded).toBe(4);
    });

    it('R-01 refunds card, virement and traite sales in cash', async () => {
      const card = await makeSale({ cash_paid: 0, card_paid: 4 });
      const cardRefund = await request(app).post(`/api/sales/${card.body.id}/refund`)
        .send({ items: card.body.items.map((i: any) => ({ sale_item_id: i.id, quantity: i.quantity })) });
      expect(cardRefund.status).toBe(201);
      expect(cardRefund.body.cash_refunded).toBe(4);

      const transfer = await makeSale({ cash_paid: 0, transfer_paid: 4, transfer_reference: 'VIR-R1', transfer_bank: 'BIAT' });
      const transferRefund = await request(app).post(`/api/sales/${transfer.body.id}/refund`)
        .send({ items: transfer.body.items.map((i: any) => ({ sale_item_id: i.id, quantity: i.quantity })) });
      expect(transferRefund.status).toBe(201);
      expect(transferRefund.body.cash_refunded).toBe(4);

      const traite = await makeSale({
        cash_paid: 0, customer_id: 'cust-refund-test', traite_paid: 4,
        traite_number: 'TRT-AUDIT-R1', traite_bank: 'BIAT', traite_due_date: '2026-12-01'
      });
      expect(traite.status).toBe(201);
      const traiteRefund = await request(app).post(`/api/sales/${traite.body.id}/refund`)
        .send({
          items: traite.body.items.map((i: any) => ({ sale_item_id: i.id, quantity: i.quantity })),
          credit_reduced: 4
        });
      expect(traiteRefund.status).toBe(201);
      expect(traiteRefund.body.cash_refunded).toBe(0);
      expect(traiteRefund.body.credit_reduced).toBe(4);

      const traitePaper: any = getDb().prepare("SELECT status FROM commercial_paper WHERE sale_id = ?").get(traite.body.id);
      expect(traitePaper.status).toBe('ANNULE');
    });

    it('R-01 refunds a mixed cash + uncleared cheque sale as cash plus debt reduction', async () => {
      const sale = await makeSale({
        customer_id: 'cust-refund-test',
        cash_paid: 2, cash_tendered: 2, check_paid: 2, check_number: 'CHQ-AUDIT-R2', check_bank: 'BIAT'
      });
      expect(sale.status).toBe(201);

      const refund = await request(app).post(`/api/sales/${sale.body.id}/refund`)
        .send({
          items: sale.body.items.map((i: any) => ({ sale_item_id: i.id, quantity: i.quantity })),
          cash_refunded: 2,
          credit_reduced: 2
        });
      expect(refund.status).toBe(201);
      expect(refund.body.cash_refunded).toBe(2);
      expect(refund.body.credit_reduced).toBe(2);
      expect(refund.body.total_refunded).toBe(4);
    });

    it('R-04 does not rewrite a cleared cheque when the sale is fully refunded', async () => {
      const sale = await makeSale({
        customer_id: 'cust-refund-test',
        cash_paid: 0, check_paid: 4, check_number: 'CHQ-AUDIT-R4', check_bank: 'BIAT'
      });
      const paperRow: any = getDb().prepare('SELECT id FROM commercial_paper WHERE sale_id = ?').get(sale.body.id);
      await request(app).put(`/api/commercial-paper/${paperRow.id}/status`).send({ status: 'DEPOSE', deposit_bank: 'BIAT' });
      const cleared = await request(app).put(`/api/commercial-paper/${paperRow.id}/status`).send({ status: 'ENCAISSE' });
      expect(cleared.status).toBe(200);

      const refund = await request(app).post(`/api/sales/${sale.body.id}/refund`)
        .send({ items: sale.body.items.map((i: any) => ({ sale_item_id: i.id, quantity: i.quantity })) });
      expect(refund.status).toBe(201);
      expect(refund.body.sale_status).toBe('FULLY_REFUNDED');

      const paper: any = getDb().prepare("SELECT status, notes FROM commercial_paper WHERE sale_id = ?").get(sale.body.id);
      expect(paper.status).toBe('ENCAISSE');
      expect(paper.notes).toContain('Remboursement total');
    });

    it('R-04 keeps a partially refunded cheque live and records the refund on it', async () => {
      const sale = await makeSale({
        customer_id: 'cust-refund-test',
        cash_paid: 0, check_paid: 4, check_number: 'CHQ-AUDIT-R3', check_bank: 'BIAT'
      });
      const firstItem = sale.body.items[0];

      const refund = await request(app).post(`/api/sales/${sale.body.id}/refund`)
        .send({ items: [{ sale_item_id: firstItem.id, quantity: 1 }] });
      expect(refund.status).toBe(201);
      expect(refund.body.total_refunded).toBe(2);

      const paper: any = getDb().prepare("SELECT status, notes FROM commercial_paper WHERE sale_id = ?").get(sale.body.id);
      expect(paper.status).toBe('EN_PORTEFEUILLE');
      expect(paper.notes).toContain('Remboursement partiel');
    });

    it('R-02 rejects invalid, future and pre-sale refund dates', async () => {
      const sale = await makeSale();
      const item = sale.body.items[0];
      const body = (date: string) => ({ items: [{ sale_item_id: item.id, quantity: 1 }], date });

      const invalid = await request(app).post(`/api/sales/${sale.body.id}/refund`).send(body('not-a-date'));
      expect(invalid.status).toBe(400);
      expect(invalid.body.error).toContain('Date de remboursement invalide');

      const future = await request(app).post(`/api/sales/${sale.body.id}/refund`).send(body('2099-12-31T23:00:00.000Z'));
      expect(future.status).toBe(400);
      expect(future.body.error).toContain('futur');

      const beforeSale = await request(app)
        .post(`/api/sales/${sale.body.id}/refund`)
        .send(body(new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString()));
      expect(beforeSale.status).toBe(400);
      expect(beforeSale.body.error).toContain('précède la date de la vente');

      const ok = await request(app).post(`/api/sales/${sale.body.id}/refund`).send(body(new Date().toISOString()));
      expect(ok.status).toBe(201);
    });

    it('R-03 derives refund_method in the response instead of trusting the client', async () => {
      const sale = await makeSale({ customer_id: 'cust-refund-test' });
      const refund = await request(app)
        .post(`/api/sales/${sale.body.id}/refund`)
        .send({
          items: sale.body.items.map((i: any) => ({ sale_item_id: i.id, quantity: i.quantity })),
          refund_method: 'WALLET',
          cash_refunded: 2,
          wallet_refunded: 2
        });
      expect(refund.status).toBe(201);
      expect(refund.body.refund_method).toBe('MIXED');
    });

    it('returns the wallet-paid portion to the wallet by default (R-05 behaviour)', async () => {
      await request(app).post('/api/customers/cust-refund-test/wallet/top-up').send({ amount: 20 });
      const sale = await makeSale({ customer_id: 'cust-refund-test', cash_paid: 2, wallet_paid: 2 });
      expect(sale.status).toBe(201);

      const preview = await request(app).get(`/api/sales/${sale.body.id}/refund/preview`);
      expect(preview.status).toBe(200);
      expect(preview.body.suggested_allocation.wallet_refunded).toBe(2);
      expect(preview.body.suggested_allocation.cash_refunded).toBe(2);
    });
  });

});




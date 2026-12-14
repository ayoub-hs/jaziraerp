import { describe, it, expect, beforeEach } from 'vitest';
import { resetTestDb, app, request, getDb, unauthenticatedRequest } from '../../tests/testApp.js';
import { round3 } from '../utils/money.js';
import { seedSku, skuStock } from '../../tests/fixtures/catalogV2.js';

describe('POS Sales & Checkout Module — Real HTTP Integration Tests', () => {
  function seedSevenPercentProfile() {
    const db = getDb();
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO tax_components (
        id, code, label, kind, calc_type, rate, fixed_amount, base,
        price_includes, in_vat_base, recoverable, applies_to,
        legal_reference, verification_status, verified_by, verified_at,
        effective_from, effective_to, active, notes, created_at, updated_at
      ) VALUES ('tax-comp-tva-7-test', 'TVA_7_TEST', 'TVA 7% test', 'VAT', 'PERCENT', 7,
        NULL, 'LINE_GROSS', 1, 0, 1, 'SALE', 'Test', 'DRAFT', NULL, NULL,
        NULL, NULL, 1, NULL, ?, ?)
    `).run(now, now);
    db.prepare(`
      INSERT INTO tax_profiles (id, code, label, applies_to, active, notes, created_at, updated_at)
      VALUES ('tax-profile-sale-7-test', 'SALE_7_TEST', 'Ventes 7% test', 'SALE', 1, NULL, ?, ?)
    `).run(now, now);
    db.prepare(`
      INSERT INTO tax_profile_components (profile_id, component_id, sort_order)
      VALUES ('tax-profile-sale-7-test', 'tax-comp-tva-7-test', 10)
    `).run();
    db.prepare(`
      UPDATE skus SET tax_profile_id = 'tax-profile-sale-7-test', retail_price = 1.070, wholesale_price = 1.070
      WHERE id = 'prod-clean-1l'
    `).run();
    db.prepare(`
      UPDATE skus SET retail_price = 1.190, wholesale_price = 1.190
      WHERE id = 'prod-vaisselle-bulk'
    `).run();
  }

  beforeEach(() => {
    const db = resetTestDb();

    // Seed customers: Retail, Wallet, Reseller
    db.prepare(`
      INSERT INTO customers (id, name, type, reseller_discount_percent, wallet_balance, created_at, updated_at)
      VALUES
        ('cust-retail', 'Walk-in Retail', 'RETAIL', 0, 0, '2026-09-07', '2026-09-07'),
        ('cust-wallet', 'Wallet Customer', 'RETAIL', 0, 20.000, '2026-09-07', '2026-09-07'),
        ('cust-reseller', 'Pro Reseller SARL', 'RESELLER', 10, 0, '2026-09-07', '2026-09-07')
    `).run();

    // Seed catalog items in the v2 product → SKU model.
    seedSku(db, {
      skuId: 'prod-clean-1l',
      productName: 'Floor Cleaner',
      variantLabel: '1L',
      retailPrice: 3.000,
      wholesalePrice: 2.500,
      stockQty: 100,
      stockCost: 1.000,
      barcodes: [{ barcode: '619000123456', isPrimary: true }],
      uoms: [{ id: 'pack-12-clean', uom: 'Box of 12', factorToBase: 12, retailOverride: 33.000 }]
    });

    // Open register session
    db.prepare(`
      INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
      VALUES ('ses-01', 'SES-01', 'Countertop', '2026-09-07 08:00:00', 100.000, 100.000, 'OPEN')
    `).run();

    // Seed container types and link to products
    db.prepare(`
      INSERT INTO container_types (id, name, capacity_liters, stock_quantity, created_at)
      VALUES
        ('ct-bidon-1l', 'Bidon 1L', 1.0, 50, '2026-09-07'),
        ('ct-bidon-10l', 'Bidon 10L Consigné', 10.0, 20, '2026-09-07')
    `).run();

    db.prepare(`
      UPDATE skus SET container_type_id = 'ct-bidon-1l' WHERE id = 'prod-clean-1l'
    `).run();

    seedSku(db, {
      skuId: 'prod-vaisselle-bulk',
      productName: 'Liquide Vaisselle Vrac',
      retailPrice: 1.800,
      wholesalePrice: 1.400,
      stockQty: 500,
      stockCost: 0.900,
      containerTypeId: 'ct-bidon-10l',
      barcodes: [{ barcode: '619000999888', isPrimary: true }]
    });
  });

  it('calculates reseller price automatically using negotiated discount off wholesale and completes sale', async () => {
    // Wholesale is 2.500 DT with 10% discount = 2.250 DT unit price
    const unitPrice = 2.250;
    const qty = 2;
    const totalTTC = 4.500;

    const res = await request(app)
      .post('/api/sales')
      .send({
        customer_id: 'cust-reseller',
        session_id: 'ses-01',
        items: [{ sku_id: 'prod-clean-1l', quantity: qty, unit_price: unitPrice }],
        cash_paid: totalTTC,
        cash_tendered: totalTTC
      });

    if (res.status !== 201) expect(res.status).toBe(201);
    expect(res.body.total_ttc).toBe(4.500);
    expect(res.body.receipt_number).toBeDefined();

    // Product stock decremented from 100 to 98
    const db = getDb();
    expect(skuStock(db, 'prod-clean-1l')).toBe(98);
  });

  it('rejects wallet payment when requested amount exceeds available balance without going negative', async () => {
    const res = await request(app)
      .post('/api/sales')
      .send({
        customer_id: 'cust-wallet',
        session_id: 'ses-01',
        items: [{ sku_id: 'prod-clean-1l', quantity: 10, unit_price: 3.000 }], // 30.000 DT
        wallet_paid: 25.000, // Exceeds wallet_balance of 20.000 DT
        cash_paid: 5.000
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Solde du portefeuille client insuffisant/i);

    // Wallet balance and stock remain completely untouched
    const db = getDb();
    const customer: any = db.prepare('SELECT wallet_balance FROM customers WHERE id = ?').get('cust-wallet');
    expect(customer.wallet_balance).toBe(20.000);

    expect(skuStock(db, 'prod-clean-1l')).toBe(100);
  });

  it('accepts wallet payment when within balance and deducts store credit cleanly', async () => {
    const res = await request(app)
      .post('/api/sales')
      .send({
        customer_id: 'cust-wallet',
        session_id: 'ses-01',
        items: [{ sku_id: 'prod-clean-1l', quantity: 5, unit_price: 3.000 }], // 15.000 DT
        wallet_paid: 15.000,
        cash_paid: 0
      });

    expect(res.status).toBe(201);
    expect(res.body.wallet_paid).toBe(15.000);

    // Customer balance updated from 20.000 to 5.000 DT
    const db = getDb();
    const customer: any = db.prepare('SELECT wallet_balance FROM customers WHERE id = ?').get('cust-wallet');
    expect(customer.wallet_balance).toBe(5.000);

    // Wallet transaction recorded
    const tx: any = db.prepare('SELECT * FROM customer_wallet_transactions WHERE customer_id = ?').get('cust-wallet');
    expect(tx).toBeDefined();
    expect(tx.type).toBe('SALE_PAYMENT');
    expect(tx.amount).toBe(15.000);
  });

  it('triggers cash drawer kick flag only when cash is part of the tender', async () => {
    // 1. Cash sale -> should_kick_drawer = true
    const cashRes = await request(app)
      .post('/api/sales')
      .send({
        customer_id: 'cust-retail',
        session_id: 'ses-01',
        items: [{ sku_id: 'prod-clean-1l', quantity: 1, unit_price: 3.000 }],
        cash_paid: 3.000,
        cash_tendered: 5.000
      });
    expect(cashRes.status).toBe(201);
    expect(cashRes.body.should_kick_drawer).toBe(true);

    // 2. Pure wallet sale -> should_kick_drawer = false
    const walletRes = await request(app)
      .post('/api/sales')
      .send({
        customer_id: 'cust-wallet',
        session_id: 'ses-01',
        items: [{ sku_id: 'prod-clean-1l', quantity: 1, unit_price: 3.000 }],
        wallet_paid: 3.000,
        cash_paid: 0
      });
    expect(walletRes.status).toBe(201);
    expect(walletRes.body.should_kick_drawer).toBe(false);

    // 3. Pure credit sale -> should_kick_drawer = false
    const creditRes = await request(app)
      .post('/api/sales')
      .send({
        customer_id: 'cust-reseller',
        session_id: 'ses-01',
        items: [{ sku_id: 'prod-clean-1l', quantity: 1, unit_price: 2.500 }],
        credit_amount: 2.500,
        cash_paid: 0
      });
    expect(creditRes.status).toBe(201);
    expect(creditRes.body.should_kick_drawer).toBe(false);
  });

  it('accepts over-tendered cash via buildPaymentPayload output and only counts applied cash in register', async () => {
    const { calculateSessionExpectedCash } = await import('../services/registerService.js');
    const db = getDb();
    const before = calculateSessionExpectedCash(db, 'ses-01');
    expect(before.expected_cash).toBe(100.0);

    // Exact output of buildPaymentPayload(30, 50, 0, 0): applied 30, tendered 50
    const res = await request(app)
      .post('/api/sales')
      .send({
        customer_id: 'cust-retail',
        session_id: 'ses-01',
        items: [{ sku_id: 'prod-clean-1l', quantity: 10, unit_price: 3.0 }],
        cash_paid: 30.0,
        cash_tendered: 50.0,
        wallet_paid: 0,
        credit_amount: 0
      });

    expect(res.status).toBe(201);
    expect(res.body.change_given).toBe(20.0);

    const after = calculateSessionExpectedCash(getDb(), 'ses-01');
    expect(after.expected_cash).toBe(130.0);
  });

  it('calculates change due correctly on cash tender', async () => {
    const saleTotal = 3.000;
    const cashTendered = 10.000;

    const res = await request(app)
      .post('/api/sales')
      .send({
        customer_id: 'cust-retail',
        session_id: 'ses-01',
        items: [{ sku_id: 'prod-clean-1l', quantity: 1, unit_price: saleTotal }],
        cash_paid: saleTotal,
        cash_tendered: cashTendered
      });

    expect(res.status).toBe(201);
    expect(res.body.change_given).toBe(7.000);
  });

  it('processes split payment (Cash + Wallet + Credit) and verifies exact reconciliation and debt ticket', async () => {
    // 20 units @ 3.000 = 60.000 DT total
    const totalTTC = 60.000;
    const cashPaid = 25.000;
    const walletPaid = 15.000;
    const creditAmount = 20.000;

    const res = await request(app)
      .post('/api/sales')
      .send({
        customer_id: 'cust-wallet',
        session_id: 'ses-01',
        items: [{ sku_id: 'prod-clean-1l', quantity: 20, unit_price: 3.000 }],
        cash_paid: cashPaid,
        wallet_paid: walletPaid,
        credit_amount: creditAmount,
        cash_tendered: cashPaid
      });

    expect(res.status).toBe(201);
    expect(res.body.total_ttc).toBe(60.000);
    expect(res.body.subtotal_ht).toBe(round3(60.000 / 1.19));
    expect(res.body.tva_amount).toBe(round3(60.000 - 60.000 / 1.19));

    // Credit component creates an open debt ticket linked to sale_id
    const db = getDb();
    const ticket: any = db.prepare('SELECT * FROM customer_debt_tickets WHERE sale_id = ?').get(res.body.id);
    expect(ticket).toBeDefined();
    expect(ticket.total_amount).toBe(20.000);
    expect(ticket.remaining_amount).toBe(20.000);
    expect(ticket.status).toBe('UNPAID');

    // Customer wallet deducted
    const customer: any = db.prepare('SELECT wallet_balance FROM customers WHERE id = ?').get('cust-wallet');
    expect(customer.wallet_balance).toBe(5.000); // 20 - 15 = 5 DT
  });

  it('supports uncataloged quick-add items without deducting product inventory stock', async () => {
    const res = await request(app)
      .post('/api/sales')
      .send({
        session_id: 'ses-01',
        items: [
          {
            is_quick_add: true,
            quick_add_name: 'Special Mop Handle',
            quantity: 1,
            unit_price: 12.000
          }
        ],
        cash_paid: 12.000,
        cash_tendered: 12.000
      });

    expect(res.status).toBe(201);

    // Floor cleaner stock remains untouched at 100
    const db = getDb();
    expect(skuStock(db, 'prod-clean-1l')).toBe(100);

    // Sale item has is_quick_add = 1 and base_stock_deducted = 0
    const item: any = db.prepare('SELECT * FROM sale_items WHERE sale_id = ?').get(res.body.id);
    expect(item.is_quick_add).toBe(1);
    expect(item.quick_add_name).toBe('Special Mop Handle');
    expect(item.base_stock_deducted).toBe(0);
  });

  it('deducts correct base piece stock when selling pack size multipliers', async () => {
    // Sell 2 boxes of 12 pcs -> deducts 24 pcs from base SKU stock (100 -> 76)
    const res = await request(app)
      .post('/api/sales')
      .send({
        session_id: 'ses-01',
        items: [
          {
            sku_id: 'prod-clean-1l',
            uom_id: 'pack-12-clean',
            quantity: 2,
            unit_price: 33.000
          }
        ],
        cash_paid: 66.000,
        cash_tendered: 70.000
      });

    expect(res.status).toBe(201);
    expect(res.body.change_given).toBe(4.000);

    const db = getDb();
    expect(skuStock(db, 'prod-clean-1l')).toBe(76); // 100 - 24 = 76
  });

  it('automatically loans container when loan_container is true and decrements shop stock and tracks customer loan', async () => {
    const res = await request(app)
      .post('/api/sales')
      .send({
        customer_id: 'cust-retail',
        session_id: 'ses-01',
        items: [
          {
            sku_id: 'prod-clean-1l',
            quantity: 3,
            unit_price: 3.000,
            loan_container: true
          }
        ],
        cash_paid: 9.000,
        cash_tendered: 10.000
      });

    expect(res.status).toBe(201);
    expect(res.body.container_loans).toBeDefined();
    expect(res.body.container_loans.length).toBe(1);
    expect(res.body.container_loans[0].quantity).toBe(3);

    const db = getDb();
    // Shop stock decremented from 50 to 47
    const ct: any = db.prepare('SELECT stock_quantity FROM container_types WHERE id = ?').get('ct-bidon-1l');
    expect(ct.stock_quantity).toBe(47);

    // Customer container loan recorded: 3 owed
    const loan: any = db.prepare('SELECT quantity_owed FROM customer_container_loans WHERE customer_id = ? AND container_type_id = ?')
      .get('cust-retail', 'ct-bidon-1l');
    expect(loan.quantity_owed).toBe(3);

    // Container transaction recorded with action GIVE
    const tx: any = db.prepare('SELECT * FROM container_transactions WHERE customer_id = ? AND action = ?')
      .get('cust-retail', 'GIVE');
    expect(tx).toBeDefined();
    expect(tx.quantity).toBe(3);
  });

  it('correctly tracks 1 container (not 10) when customer buys 10L of bulk liquid in a 10L container', async () => {
    const db = getDb();
    // Buy 10 Liters of vaisselle
    const res = await request(app)
      .post('/api/sales')
      .send({
        customer_id: 'cust-retail',
        session_id: 'ses-01',
        items: [
          {
            sku_id: 'prod-vaisselle-bulk',
            quantity: 10, // 10 Liters
            unit_price: 1.800,
            loan_container: true
          }
        ],
        cash_paid: 18.000,
        cash_tendered: 20.000
      });

    expect(res.status).toBe(201);
    expect(res.body.container_loans).toBeDefined();
    expect(res.body.container_loans.length).toBe(1);
    // MUST track 1 bidon, NOT 10 bidons!
    expect(res.body.container_loans[0].quantity).toBe(1);

    // Verify shop stock of Bidon 10L is decremented by 1 (20 - 1 = 19)
    const ct: any = db.prepare('SELECT stock_quantity FROM container_types WHERE id = ?').get('ct-bidon-10l');
    expect(ct.stock_quantity).toBe(19);

    // Verify customer owes exactly 1 bidon
    const loan: any = db.prepare('SELECT quantity_owed FROM customer_container_loans WHERE customer_id = ? AND container_type_id = ?')
      .get('cust-retail', 'ct-bidon-10l');
    expect(loan.quantity_owed).toBe(1);

    // Verify transaction logs GIVE quantity 1
    const tx: any = db.prepare('SELECT quantity FROM container_transactions WHERE customer_id = ? AND container_type_id = ? AND action = ?')
      .get('cust-retail', 'ct-bidon-10l', 'GIVE');
    expect(tx.quantity).toBe(1);
  });

  it('correctly tracks 1 container when buying 15L (between 10L and 20L) in a 10L container', async () => {
    const db = getDb();
    // 15 Liters bought with 10L capacity container -> floor(15/10) = 1 container
    const res = await request(app)
      .post('/api/sales')
      .send({
        customer_id: 'cust-retail',
        session_id: 'ses-01',
        items: [
          {
            sku_id: 'prod-vaisselle-bulk',
            quantity: 15,
            unit_price: 1.800,
            loan_container: true
          }
        ],
        cash_paid: 27.000,
        cash_tendered: 30.000
      });

    expect(res.status).toBe(201);
    expect(res.body.container_loans.length).toBe(1);
    expect(res.body.container_loans[0].quantity).toBe(1);
  });

  it('loans 0 containers when volume is less than capacity (5L in a 10L container)', async () => {
    const db = getDb();
    const ctBefore: any = db.prepare('SELECT stock_quantity FROM container_types WHERE id = ?').get('ct-bidon-10l');
    const loansBefore: any = db.prepare('SELECT quantity_owed FROM customer_container_loans WHERE customer_id = ? AND container_type_id = ?')
      .get('cust-retail', 'ct-bidon-10l');
    const initialOwed = loansBefore?.quantity_owed || 0;

    // Buy 5 Liters of bulk vaisselle with 10L bidon
    const res = await request(app)
      .post('/api/sales')
      .send({
        customer_id: 'cust-retail',
        session_id: 'ses-01',
        items: [
          {
            sku_id: 'prod-vaisselle-bulk',
            quantity: 5,
            unit_price: 1.800,
            loan_container: true
          }
        ],
        cash_paid: 9.000,
        cash_tendered: 10.000
      });

    expect(res.status).toBe(201);
    // container_loans array in response should be empty because cQty is 0
    expect(res.body.container_loans).toBeDefined();
    expect(res.body.container_loans.length).toBe(0);

    // Verify container stock was NOT decremented
    const ctAfter: any = db.prepare('SELECT stock_quantity FROM container_types WHERE id = ?').get('ct-bidon-10l');
    expect(ctAfter.stock_quantity).toBe(ctBefore.stock_quantity);

    // Verify customer owed quantity was NOT changed
    const loansAfter: any = db.prepare('SELECT quantity_owed FROM customer_container_loans WHERE customer_id = ? AND container_type_id = ?')
      .get('cust-retail', 'ct-bidon-10l');
    expect(loansAfter?.quantity_owed || 0).toBe(initialOwed);
  });

  it('correctly applies per-item discount and per-sale discount to calculate line totals and total TTC', async () => {
    // 2 items @ 3.000 = 6.000 DT, -1.000 DT item discount = 5.000 DT subtotal
    // -0.500 DT global sale discount = 4.500 DT total TTC
    const res = await request(app)
      .post('/api/sales')
      .send({
        customer_id: 'cust-retail',
        session_id: 'ses-01',
        total_discount: 0.500,
        items: [
          {
            sku_id: 'prod-clean-1l',
            quantity: 2,
            unit_price: 3.000,
            discount_amount: 1.000
          }
        ],
        cash_paid: 4.500,
        cash_tendered: 5.000
      });

    expect(res.status).toBe(201);
    expect(res.body.total_ttc).toBe(4.500);
    expect(res.body.items[0].discount_amount).toBe(1.000);
    expect(res.body.items[0].line_total).toBe(5.000);

    const db = getDb();
    const saleRow: any = db.prepare('SELECT total_discount, total_ttc FROM sales WHERE id = ?').get(res.body.id);
    expect(saleRow.total_discount).toBe(0.500);
    expect(saleRow.total_ttc).toBe(4.500);

    const saleItemRow: any = db.prepare('SELECT discount_amount, line_total FROM sale_items WHERE sale_id = ?').get(res.body.id);
    expect(saleItemRow.discount_amount).toBe(1.000);
    expect(saleItemRow.line_total).toBe(5.000);
  });

  it('supports register_session_id alias in checkout payload and links session properly', async () => {
    const res = await request(app)
      .post('/api/sales')
      .send({
        customer_id: 'cust-retail',
        register_session_id: 'ses-01',
        items: [{ sku_id: 'prod-clean-1l', quantity: 1, unit_price: 3.000 }],
        cash_paid: 3.000,
        cash_tendered: 3.000
      });

    expect(res.status).toBe(201);
    expect(res.body.session_id).toBe('ses-01');

    const db = getDb();
    const saleRow: any = db.prepare('SELECT session_id FROM sales WHERE id = ?').get(res.body.id);
    expect(saleRow.session_id).toBe('ses-01');
  });

  it('allows fetching sale and processing refund using receipt_number instead of UUID', async () => {
    const createRes = await request(app)
      .post('/api/sales')
      .send({
        customer_id: 'cust-retail',
        session_id: 'ses-01',
        items: [{ sku_id: 'prod-clean-1l', quantity: 2, unit_price: 3.000 }],
        cash_paid: 6.000,
        cash_tendered: 10.000
      });

    expect(createRes.status).toBe(201);
    const receiptNumber = createRes.body.receipt_number;
    expect(receiptNumber).toBeDefined();

    // Fetch by receipt number
    const getRes = await request(app).get(`/api/sales/${receiptNumber}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.id).toBe(createRes.body.id);
    expect(getRes.body.items.length).toBe(1);

    const saleItemId = getRes.body.items[0].id;

    // Refund by receipt number
    const refundRes = await request(app)
      .post(`/api/sales/${receiptNumber}/refund`)
      .send({
        items: [{ sale_item_id: saleItemId, quantity: 1 }],
        cash_refunded: 3.000,
        reason: 'Customer returned 1 item'
      });

    expect(refundRes.status).toBe(201);
    expect(refundRes.body.sale_id).toBe(createRes.body.id);
    expect(refundRes.body.total_refunded).toBe(3.000);

    // Check refunds list by receipt number
    const listRefundsRes = await request(app).get(`/api/sales/${receiptNumber}/refunds`);
    expect(listRefundsRes.status).toBe(200);
    expect(listRefundsRes.body.length).toBe(1);
    expect(listRefundsRes.body[0].total_refunded).toBe(3.000);
  });

  it('rejects checkout when the register session is closed', async () => {
    const db = getDb();
    // Close the register session
    db.prepare("UPDATE register_sessions SET status = 'CLOSED' WHERE id = 'ses-01'").run();

    const res = await request(app)
      .post('/api/sales')
      .send({
        session_id: 'ses-01',
        items: [{ is_quick_add: true, quick_add_name: 'Bag', quantity: 1, unit_price: 1.000 }],
        cash_paid: 1.000
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('caisse est fermée');
  });

  it('rejects checkout when no open register session exists in the system', async () => {
    const db = getDb();
    // Delete all register sessions
    db.prepare('DELETE FROM register_sessions').run();

    const res = await request(app)
      .post('/api/sales')
      .send({
        items: [{ is_quick_add: true, quick_add_name: 'Bag', quantity: 1, unit_price: 1.000 }],
        cash_paid: 1.000
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('caisse est fermée');
  });

  it('computes catalog_unit_price and flags overridden price when operator deviates from catalog price', async () => {
    // prod-clean-1l has retail_price: 3.000. Operator sells at 3.500 (overridden)
    const res = await request(app)
      .post('/api/sales')
      .send({
        session_id: 'ses-01',
        items: [
          {
            sku_id: 'prod-clean-1l',
            quantity: 1,
            unit_price: 3.500
          }
        ],
        cash_paid: 3.500
      });

    expect(res.status).toBe(201);
    const saleId = res.body.id;

    const detailRes = await request(app).get(`/api/sales/${saleId}`);
    expect(detailRes.status).toBe(200);
    const item = detailRes.body.items[0];
    expect(item.unit_price).toBe(3.500);
    expect(item.catalog_unit_price).toBe(3.000);
    expect(item.overridden).toBe(true);
  });

  it('computes catalog_unit_price and sets overridden: false when unit_price matches catalog price', async () => {
    // prod-clean-1l has retail_price: 3.000. Operator sells at 3.000 (standard)
    const res = await request(app)
      .post('/api/sales')
      .send({
        session_id: 'ses-01',
        items: [
          {
            sku_id: 'prod-clean-1l',
            quantity: 2,
            unit_price: 3.000
          }
        ],
        cash_paid: 6.000
      });

    expect(res.status).toBe(201);
    const saleId = res.body.id;

    const detailRes = await request(app).get(`/api/sales/${saleId}`);
    expect(detailRes.status).toBe(200);
    const item = detailRes.body.items[0];
    expect(item.unit_price).toBe(3.000);
    expect(item.catalog_unit_price).toBe(3.000);
    expect(item.overridden).toBe(false);
  });

  it('legacy sale_items with NULL catalog_unit_price display as overridden: false', async () => {
    const db = getDb();
    const legacySaleId = 'sale-legacy-test';
    const legacyItemId = 'item-legacy-test';

    db.prepare(`
      INSERT INTO sales (
        id, receipt_number, session_id, date, subtotal_ht, tva_rate, tva_amount,
        total_ttc, total_discount, cash_paid, wallet_paid, credit_amount, change_given,
        status, created_at
      ) VALUES (?, 'REC-LEGACY', 'ses-01', '2026-09-01', 2.521, 0.19, 0.479, 3.000, 0, 3.000, 0, 0, 0, 'COMPLETED', '2026-09-01')
    `).run(legacySaleId);

    db.prepare(`
      INSERT INTO sale_items (
        id, sale_id, sku_id, sku_code_snapshot, is_quick_add, pack_multiplier, quantity,
        quantity_refunded, base_stock_deducted, unit_price, catalog_unit_price, discount_amount, line_total
      ) VALUES (?, ?, 'prod-clean-1l', 'prod-clean-1l', 0, 1, 1, 0, 1, 4.000, NULL, 0, 4.000)
    `).run(legacyItemId, legacySaleId);

    const detailRes = await request(app).get(`/api/sales/${legacySaleId}`);
    expect(detailRes.status).toBe(200);
    const item = detailRes.body.items[0];
    expect(item.catalog_unit_price).toBeNull();
    expect(item.overridden).toBe(false);
  });

  it('rejects mismatched uom_id that belongs to another product', async () => {
    const res = await request(app)
      .post('/api/sales')
      .send({
        customer_id: 'cust-retail',
        session_id: 'ses-01',
        items: [{ sku_id: 'prod-vaisselle-bulk', uom_id: 'pack-12-clean', quantity: 1, unit_price: 1.8 }],
        cash_paid: 1.8,
        cash_tendered: 1.8
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/UoM introuvable/i);
  });

  it('rejects non-finite and negative payment amounts', async () => {
    const badFinite = await request(app)
      .post('/api/sales')
      .send({
        session_id: 'ses-01',
        items: [{ sku_id: 'prod-clean-1l', quantity: 1, unit_price: 3.0 }],
        cash_paid: 'not-a-number',
        cash_tendered: 3.0
      });
    expect(badFinite.status).toBe(400);
    expect(badFinite.body.error).toMatch(/nombre fini/i);

    const negative = await request(app)
      .post('/api/sales')
      .send({
        customer_id: 'cust-wallet',
        session_id: 'ses-01',
        items: [{ sku_id: 'prod-clean-1l', quantity: 1, unit_price: 3.0 }],
        cash_paid: 4.0,
        wallet_paid: -1.0,
        cash_tendered: 4.0
      });
    expect(negative.status).toBe(400);
    expect(negative.body.error).toMatch(/positif ou nul/i);
  });

  it('rejects payment sum mismatch and under-tendered cash', async () => {
    const mismatch = await request(app)
      .post('/api/sales')
      .send({
        session_id: 'ses-01',
        items: [{ sku_id: 'prod-clean-1l', quantity: 10, unit_price: 3.0 }],
        cash_paid: 5.0,
        cash_tendered: 5.0
      });
    expect(mismatch.status).toBe(400);
    expect(mismatch.body.error).toMatch(/ne correspond pas au total de la vente/i);

    const underTendered = await request(app)
      .post('/api/sales')
      .send({
        session_id: 'ses-01',
        items: [{ sku_id: 'prod-clean-1l', quantity: 10, unit_price: 3.0 }],
        cash_paid: 30.0,
        cash_tendered: 20.0
      });
    expect(underTendered.status).toBe(400);
    expect(underTendered.body.error).toMatch(/cash_tendered/i);
  });

  it('computes change server-side and ignores client-supplied change_given', async () => {
    const res = await request(app)
      .post('/api/sales')
      .send({
        session_id: 'ses-01',
        items: [{ sku_id: 'prod-clean-1l', quantity: 1, unit_price: 3.0 }],
        cash_paid: 3.0,
        cash_tendered: 10.0,
        change_given: 999
      });
    expect(res.status).toBe(201);
    expect(res.body.change_given).toBe(7.0);
  });

  it('rejects total_discount above the subtotal', async () => {
    const res = await request(app)
      .post('/api/sales')
      .send({
        session_id: 'ses-01',
        items: [{ sku_id: 'prod-clean-1l', quantity: 1, unit_price: 3.0 }],
        total_discount: 10.0,
        cash_paid: 0,
        cash_tendered: 0
      });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/total_discount/i);
  });

  it('filters by Tunis business day: 23:30 UTC belongs to the next day', async () => {
    // This fixture needs sales before the shared session's September opening.
    const db = getDb();
    db.prepare(`
      INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
      VALUES ('ses-business-day', 'SES-BD', 'Countertop', '2026-01-15 00:00:00', 100.000, 100.000, 'OPEN')
    `).run();

    const mkSale = (date: string) =>
      request(app).post('/api/sales').send({
        session_id: 'ses-business-day',
        date,
        items: [{ sku_id: 'prod-clean-1l', quantity: 1, unit_price: 3.0 }],
        cash_paid: 3.0,
        cash_tendered: 3.0
      });

    expect((await mkSale('2026-01-15T23:30:00.000Z')).status).toBe(201); // 00:30 Tunis 01-16
    expect((await mkSale('2026-01-15T22:30:00.000Z')).status).toBe(201); // 23:30 Tunis 01-15

    const nextDay = await request(app).get('/api/sales?date=2026-01-16');
    expect(nextDay.status).toBe(200);
    expect(nextDay.body).toHaveLength(1);
    expect(nextDay.body[0].date).toBe('2026-01-15T23:30:00.000Z');

    const sameDay = await request(app).get('/api/sales?date=2026-01-15');
    expect(sameDay.body).toHaveLength(1);
    expect(sameDay.body[0].date).toBe('2026-01-15T22:30:00.000Z');
  });

  it('supports listing sales with search, date range, status, limit, and offset filters', async () => {
    const db = getDb();

    // Create 3 sales on different dates and statuses
    db.prepare(`
      INSERT INTO sales (
        id, receipt_number, session_id, customer_id, date, subtotal_ht, tva_rate, tva_amount,
        total_ttc, total_discount, cash_paid, wallet_paid, credit_amount, change_given,
        status, created_at
      ) VALUES
        ('sale-filter-1', 'REC-ALPHA-01', 'ses-01', 'cust-retail', '2026-09-10 10:00:00', 10, 0.19, 1.9, 11.9, 0, 11.9, 0, 0, 0, 'COMPLETED', '2026-09-10 10:00:00'),
        ('sale-filter-2', 'REC-BETA-02', 'ses-01', 'cust-wallet', '2026-09-15 12:00:00', 20, 0.19, 3.8, 23.8, 0, 0, 20.0, 3.8, 0, 'PARTIALLY_REFUNDED', '2026-09-15 12:00:00'),
        ('sale-filter-3', 'REC-GAMMA-03', 'ses-01', 'cust-reseller', '2026-09-20 14:00:00', 30, 0.19, 5.7, 35.7, 0, 35.7, 0, 0, 0, 'FULLY_REFUNDED', '2026-09-20 14:00:00')
    `).run();

    // 1. Search by receipt number
    const resSearchRec = await request(app).get('/api/sales?search=ALPHA');
    expect(resSearchRec.status).toBe(200);
    expect(resSearchRec.body.length).toBe(1);
    expect(resSearchRec.body[0].receipt_number).toBe('REC-ALPHA-01');

    // 2. Search by customer name
    const resSearchCust = await request(app).get('/api/sales?search=Wallet Customer');
    expect(resSearchCust.status).toBe(200);
    expect(resSearchCust.body.length).toBe(1);
    expect(resSearchCust.body[0].receipt_number).toBe('REC-BETA-02');

    // 3. Date range filter
    const resDateRange = await request(app).get('/api/sales?from_date=2026-09-12&to_date=2026-09-18');
    expect(resDateRange.status).toBe(200);
    expect(resDateRange.body.length).toBe(1);
    expect(resDateRange.body[0].receipt_number).toBe('REC-BETA-02');

    // 4. Status filter
    const resStatus = await request(app).get('/api/sales?status=FULLY_REFUNDED');
    expect(resStatus.status).toBe(200);
    expect(resStatus.body.length).toBe(1);
    expect(resStatus.body[0].receipt_number).toBe('REC-GAMMA-03');

    // 5. Pagination: limit and offset
    const resPaginated = await request(app).get('/api/sales?limit=2&offset=1');
    expect(resPaginated.status).toBe(200);
    expect(resPaginated.body.length).toBe(2);

    // 6. Safe pagination default when limit is invalid string (no unbounded scan)
    const resSafeLimit = await request(app).get('/api/sales?limit=notanumber');
    expect(resSafeLimit.status).toBe(200);
    expect(resSafeLimit.body.length).toBeLessThanOrEqual(25);
  });

  it('rejects online sale items with NaN, non-finite, or negative quantity or prices', async () => {
    // 1. NaN quantity
    const resNanQty = await request(app)
      .post('/api/sales')
      .send({
        items: [{ sku_id: 'prod-clean-1l', quantity: 'not-a-number', unit_price: 3.000 }],
        cash_paid: 3.000
      });
    expect(resNanQty.status).toBe(400);
    expect(resNanQty.body.error).toMatch(/La quantité doit être supérieure à 0/i);

    // 2. NaN unit_price
    const resNanPrice = await request(app)
      .post('/api/sales')
      .send({
        items: [{ sku_id: 'prod-clean-1l', quantity: 1, unit_price: 'invalid' }],
        cash_paid: 3.000
      });
    expect(resNanPrice.status).toBe(400);
    expect(resNanPrice.body.error).toMatch(/unit_price doit être un nombre fini positif ou nul/i);

    // 3. Negative unit_price
    const resNegPrice = await request(app)
      .post('/api/sales')
      .send({
        items: [{ sku_id: 'prod-clean-1l', quantity: 1, unit_price: -5.000 }],
        cash_paid: 3.000
      });
    expect(resNegPrice.status).toBe(400);
    expect(resNegPrice.body.error).toMatch(/unit_price doit être un nombre fini positif ou nul/i);

    // 4. Negative or NaN discount
    const resNegDiscount = await request(app)
      .post('/api/sales')
      .send({
        items: [{ sku_id: 'prod-clean-1l', quantity: 1, unit_price: 3.000, discount_amount: -2.000 }],
        cash_paid: 3.000
      });
    expect(resNegDiscount.status).toBe(400);
    expect(resNegDiscount.body.error).toMatch(/discount_amount doit être un nombre fini positif ou nul/i);
  });

  it('attributes the sale to the bearer cashier session over a client-supplied cashier_id', async () => {
    const create = await request(app)
      .post('/api/cashiers')
      .send({ name: 'Session Cashier', pin: '4321', role: 'CASHIER' });
    expect(create.status).toBe(201);

    getDb()
      .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('is_auth_configured', 'true')")
      .run();

    const login = await unauthenticatedRequest(app)
      .post('/api/auth/session')
      .send({ pin: '4321', cashier_id: create.body.id });
    expect(login.status).toBe(200);
    expect(login.body.session.role).toBe('CASHIER');

    const res = await unauthenticatedRequest(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${login.body.token}`)
      .send({
        session_id: 'ses-01',
        items: [{ sku_id: 'prod-clean-1l', quantity: 1, unit_price: 3.000 }],
        cash_paid: 3.000,
        cash_tendered: 3.000,
        cashier_id: 'ignored-client-cashier'
      });

    expect(res.status).toBe(201);
    expect(res.body.cashier_id).toBe(create.body.id);
    expect(res.body.cashier_name).toBe('Session Cashier');
  });

  it('refuse l’encaissement sans profil de vente configuré au lieu de retomber sur 19%', async () => {
    const db = getDb();
    db.prepare("DELETE FROM settings WHERE key = 'default_sale_tax_profile_id'").run();

    const res = await request(app)
      .post('/api/sales')
      .send({
        session_id: 'ses-01',
        items: [{ sku_id: 'prod-clean-1l', quantity: 1, unit_price: 3.000 }],
        cash_paid: 3.000,
        cash_tendered: 3.000
      });

    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/Aucun profil fiscal de vente/i);
    const count: any = db.prepare('SELECT COUNT(*) as count FROM sales').get();
    expect(count.count).toBe(0);
  });

  it('accepte une vente FODEC + TVA et fige la ventilation', async () => {
    const db = getDb();
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO tax_components (
        id, code, label, kind, calc_type, rate, fixed_amount, base,
        price_includes, in_vat_base, recoverable, applies_to,
        legal_reference, verification_status, verified_by, verified_at,
        effective_from, effective_to, active, notes, created_at, updated_at
      ) VALUES ('tax-comp-fodec-sale-test', 'FODEC_SALE_TEST', 'FODEC vente test', 'FODEC', 'PERCENT', 1,
        NULL, 'LINE_NET', 1, 1, 0, 'SALE', 'Test', 'DRAFT', NULL, NULL,
        NULL, NULL, 1, NULL, ?, ?)
    `).run(now, now);
    db.prepare(`
      INSERT INTO tax_profiles (id, code, label, applies_to, active, notes, created_at, updated_at)
      VALUES ('tax-profile-fodec-sale-test', 'SALE_FODEC_TEST', 'Ventes FODEC test', 'SALE', 1, NULL, ?, ?)
    `).run(now, now);
    db.prepare(`
      INSERT INTO tax_profile_components (profile_id, component_id, sort_order)
      VALUES ('tax-profile-fodec-sale-test', 'tax-comp-fodec-sale-test', 10)
    `).run();
    db.prepare(`
      INSERT INTO tax_profile_components (profile_id, component_id, sort_order)
      VALUES ('tax-profile-fodec-sale-test', 'tax-component-tva-19', 20)
    `).run();
    db.prepare("UPDATE skus SET tax_profile_id = 'tax-profile-fodec-sale-test' WHERE id = 'prod-clean-1l'").run();

    // 3.000 TTC = 2.496 HT + 0.025 FODEC (1 % of HT) + 0.479 TVA (19 % of
    // HT + FODEC). The line and the sale must freeze this breakdown.
    const res = await request(app)
      .post('/api/sales')
      .send({
        session_id: 'ses-01',
        items: [{ sku_id: 'prod-clean-1l', quantity: 1, unit_price: 3.000 }],
        cash_paid: 3.000,
        cash_tendered: 3.000
      });

    expect(res.status).toBe(201);
    expect(res.body.fodec_amount).toBe(0.025);
    expect(res.body.tva_amount).toBe(0.479);
    expect(res.body.subtotal_ht).toBe(2.496);
    expect(res.body.total_ttc).toBe(3.000);
    expect(res.body.subtotal_ht + res.body.fodec_amount + res.body.tva_amount).toBe(3.000);
    const item: any = db.prepare('SELECT fodec_amount, tva_amount, tax_breakdown_json FROM sale_items WHERE sale_id = ?').get(res.body.id);
    expect(item.fodec_amount).toBe(0.025);
    expect(item.tva_amount).toBe(0.479);
    expect(JSON.parse(item.tax_breakdown_json).map((row: any) => row.kind)).toEqual(['FODEC', 'VAT']);
  });

  it('refuse une vente dont le profil contient une taxe hors TVA/FODEC', async () => {
    const db = getDb();
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO tax_components (
        id, code, label, kind, calc_type, rate, fixed_amount, base,
        price_includes, in_vat_base, recoverable, applies_to,
        legal_reference, verification_status, verified_by, verified_at,
        effective_from, effective_to, active, notes, created_at, updated_at
      ) VALUES ('tax-comp-excise-sale-test', 'EXCISE_SALE_TEST', 'Excise vente test', 'EXCISE', 'PERCENT', 1,
        NULL, 'LINE_NET', 1, 1, 0, 'SALE', 'Test', 'DRAFT', NULL, NULL,
        NULL, NULL, 1, NULL, ?, ?)
    `).run(now, now);
    db.prepare(`
      INSERT INTO tax_profiles (id, code, label, applies_to, active, notes, created_at, updated_at)
      VALUES ('tax-profile-excise-sale-test', 'SALE_EXCISE_TEST', 'Ventes excise test', 'SALE', 1, NULL, ?, ?)
    `).run(now, now);
    db.prepare(`
      INSERT INTO tax_profile_components (profile_id, component_id, sort_order)
      VALUES ('tax-profile-excise-sale-test', 'tax-comp-excise-sale-test', 10)
    `).run();
    db.prepare("UPDATE skus SET tax_profile_id = 'tax-profile-excise-sale-test' WHERE id = 'prod-clean-1l'").run();

    const res = await request(app)
      .post('/api/sales')
      .send({
        session_id: 'ses-01',
        items: [{ sku_id: 'prod-clean-1l', quantity: 1, unit_price: 3.000 }],
        cash_paid: 3.000,
        cash_tendered: 3.000
      });

    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/TVA et le FODEC/i);
    const count: any = db.prepare('SELECT COUNT(*) as count FROM sales').get();
    expect(count.count).toBe(0);
  });

  it('ventile une vente multi-taux et fige la ventilation sur la vente et les lignes', async () => {
    seedSevenPercentProfile();

    const res = await request(app)
      .post('/api/sales')
      .send({
        session_id: 'ses-01',
        items: [
          { sku_id: 'prod-clean-1l', quantity: 1, unit_price: 1.070 },
          { sku_id: 'prod-vaisselle-bulk', quantity: 1, unit_price: 1.190 }
        ],
        cash_paid: 2.260,
        cash_tendered: 2.260
      });

    expect(res.status).toBe(201);
    expect(res.body.total_ttc).toBe(2.260);
    expect(res.body.subtotal_ht).toBe(2.000);
    expect(res.body.tva_amount).toBe(0.260);
    expect(res.body.tva_rate).toBe(0);
    expect(res.body.tax_breakdown).toHaveLength(2);
    const byRate = Object.fromEntries(
      res.body.tax_breakdown.map((component: any) => [component.rate, component.amount])
    );
    expect(byRate[7]).toBe(0.070);
    expect(byRate[19]).toBe(0.190);

    const db = getDb();
    const sale: any = db.prepare('SELECT tax_breakdown_json FROM sales WHERE id = ?').get(res.body.id);
    expect(JSON.parse(sale.tax_breakdown_json)).toHaveLength(2);
    const items: any[] = db
      .prepare('SELECT tax_total, net_total, tax_breakdown_json FROM sale_items WHERE sale_id = ? ORDER BY unit_price ASC')
      .all(res.body.id);
    expect(items).toHaveLength(2);
    expect(items[0].tax_total).toBe(0.070);
    expect(items[0].net_total).toBe(1.070);
    expect(items[1].tax_total).toBe(0.190);
    expect(items[1].net_total).toBe(1.190);
    expect(JSON.parse(items[0].tax_breakdown_json)).toHaveLength(1);
  });

  it('répartit une remise globale au prorata et conserve la réconciliation au millime', async () => {
    seedSevenPercentProfile();

    const res = await request(app)
      .post('/api/sales')
      .send({
        session_id: 'ses-01',
        items: [
          { sku_id: 'prod-clean-1l', quantity: 1, unit_price: 1.070 },
          { sku_id: 'prod-vaisselle-bulk', quantity: 1, unit_price: 1.190 }
        ],
        total_discount: 0.100,
        cash_paid: 2.160,
        cash_tendered: 2.160
      });

    expect(res.status).toBe(201);
    expect(res.body.total_ttc).toBe(2.160);
    expect(round3(res.body.subtotal_ht + res.body.tva_amount)).toBe(2.160);

    const db = getDb();
    const items: any[] = db
      .prepare('SELECT net_total, tax_total, discount_allocated FROM sale_items WHERE sale_id = ?')
      .all(res.body.id);
    const allocated = round3(items.reduce((sum, item) => sum + item.discount_allocated, 0));
    const taxes = round3(items.reduce((sum, item) => sum + item.tax_total, 0));
    const nets = round3(items.reduce((sum, item) => sum + item.net_total, 0));
    expect(allocated).toBe(0.100);
    expect(taxes).toBe(res.body.tva_amount);
    expect(nets).toBe(2.160);
  });

  it('reverse la TVA exacte d’une vente multi-taux lors d’un remboursement total', async () => {
    seedSevenPercentProfile();

    const saleRes = await request(app)
      .post('/api/sales')
      .send({
        session_id: 'ses-01',
        items: [
          { sku_id: 'prod-clean-1l', quantity: 1, unit_price: 1.070 },
          { sku_id: 'prod-vaisselle-bulk', quantity: 1, unit_price: 1.190 }
        ],
        cash_paid: 2.260,
        cash_tendered: 2.260
      });
    expect(saleRes.status).toBe(201);

    const refundRes = await request(app)
      .post(`/api/sales/${saleRes.body.id}/refund`)
      .send({
        session_id: 'ses-01',
        items: saleRes.body.items.map((item: any) => ({
          sale_item_id: item.id,
          quantity: item.quantity
        })),
        cash_refunded: 2.260,
        reason: 'Test multi-taux'
      });

    expect(refundRes.status).toBe(201);
    expect(refundRes.body.total_refunded).toBe(2.260);
    expect(refundRes.body.refunded_ht).toBe(2.000);
    expect(refundRes.body.refunded_tva).toBe(0.260);
    expect(refundRes.body.tax_breakdown).toHaveLength(2);

    const db = getDb();
    const refund: any = db
      .prepare('SELECT refunded_ht, refunded_tva, tax_breakdown_json FROM refunds WHERE id = ?')
      .get(refundRes.body.id);
    expect(refund.refunded_ht).toBe(2.000);
    expect(refund.refunded_tva).toBe(0.260);
    expect(JSON.parse(refund.tax_breakdown_json)).toHaveLength(2);
  });

  it('issues one annual invoice number and reuses it on retry', async () => {
    const saleRes = await request(app)
      .post('/api/sales')
      .send({
        session_id: 'ses-01',
        document_type: 'FACTURE',
        items: [{ sku_id: 'prod-clean-1l', quantity: 1, unit_price: 3.000 }],
        // T10: the facture also collects the 1.000 DT timbre.
        cash_paid: 4.000,
        cash_tendered: 4.000
      });
    expect(saleRes.status).toBe(201);

    const first = await request(app).post(`/api/sales/${saleRes.body.id}/invoice`);
    expect(first.status).toBe(200);
    expect(first.body.invoice_number).toMatch(/^FAC-\d{4}-0001$/);
    expect(first.body.invoice_issued_at).toBeTruthy();

    const retry = await request(app).post(`/api/sales/${saleRes.body.receipt_number}/invoice`);
    expect(retry.status).toBe(200);
    expect(retry.body.invoice_number).toBe(first.body.invoice_number);

    const secondSale = await request(app)
      .post('/api/sales')
      .send({
        session_id: 'ses-01',
        document_type: 'FACTURE',
        items: [{ sku_id: 'prod-clean-1l', quantity: 1, unit_price: 3.000 }],
        // T10: the facture also collects the 1.000 DT timbre.
        cash_paid: 4.000,
        cash_tendered: 4.000
      });
    expect(secondSale.status).toBe(201);
    const second = await request(app).post(`/api/sales/${secondSale.body.id}/invoice`);
    expect(second.status).toBe(200);
    expect(second.body.invoice_number).toMatch(/^FAC-\d{4}-0002$/);
    expect(second.body.invoice_number).not.toBe(first.body.invoice_number);
  });
});


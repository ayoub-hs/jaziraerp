import crypto from 'crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { app, request, unauthenticatedRequest, resetTestDb } from '../../testApp.js';
import { seedSku } from '../../fixtures/catalogV2.js';
import { seedWorld, openSession } from '../invariants/harness.js';
import { snapshotDb, diffSnapshots } from '../helpers/snapshot.js';
import { allocateFifo, computeSale, refundTaxM, toM } from '../../oracle/money.js';

/**
 * Phase 3 — POS API journeys. Each expected money figure is written literally
 * (or comes from the independent oracle) before the request is made.
 */

const SEEDED_NOW = '2026-01-01T00:00:00.000Z';

function m(value: unknown): number {
  return toM(Number(value));
}

function addCashierSession(db: any): string {
  const token = 'scenario-cashier-token';
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  const now = new Date().toISOString();
  const expires = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  db.prepare(`
    INSERT INTO cashiers (id, name, pin, role, active, created_at)
    VALUES ('cashier-1', 'Caissier Test', '0000', 'CASHIER', 1, ?)
  `).run(now);
  db.prepare(`
    INSERT INTO auth_sessions (
      id, token_hash, cashier_id, cashier_name, role,
      created_at, last_seen_at, expires_at, revoked_at, user_agent, ip
    ) VALUES ('cashier-session', ?, 'cashier-1', 'Caissier Test', 'CASHIER', ?, ?, ?, NULL, NULL, NULL)
  `).run(hash, now, now, expires);
  return token;
}

async function sale(body: Record<string, unknown>) {
  return request(app).post('/api/sales').send(body);
}

describe('POS scenarios', () => {
  let db: any;
  let sessionId: string;

  beforeEach(async () => {
    db = resetTestDb();
    seedWorld(db);
    sessionId = await openSession();
  });

  it('P01 open register with float → cash sale with change → blind close → Z matches the oracle', async () => {
    // Sale 10.000 TTC at 19 % = 8.403 HT + 1.597 TVA; tendered 20, change 10.
    const created = await sale({
      session_id: sessionId,
      items: [{ sku_id: 'sku-a', quantity: 1, unit_price: 10 }],
      cash_paid: 10,
      cash_tendered: 20
    });
    expect(created.status).toBe(201);
    expect(created.body.total_ttc).toBe(10);
    expect(created.body.subtotal_ht).toBe(8.403);
    expect(created.body.tva_amount).toBe(1.597);
    expect(created.body.change_given).toBe(10);

    const open = await request(app)
      .get(`/api/register/sessions/${sessionId}`);
    expect(open.status).toBe(200);
    // Blind count: only the opening float is exposed while the session is open.
    expect(open.body.live_cash_breakdown).toEqual({ session_id: sessionId, opening_cash: 100 });
    expect(JSON.stringify(open.body)).not.toContain('expected_cash');

    // A 5.000 cash-out leaves 100 + 10 − 5 = 105.000 in the drawer.
    const movement = await request(app).post('/api/register/movement').send({
      session_id: sessionId,
      type: 'CASH_OUT',
      amount: 5,
      reason: 'P01 cash out'
    });
    expect(movement.status).toBe(201);

    // Opening 100 + cash applied 10 − cash out 5 = 105.000. Count 105 → variance 0.
    const closed = await request(app)
      .post('/api/register/close')
      .send({ session_id: sessionId, counted_cash: 105 });
    expect(closed.status).toBe(200);
    expect(closed.body.expected_cash).toBe(105);
    expect(closed.body.difference).toBe(0);
    expect(closed.body.audit_breakdown.opening_cash).toBe(100);
    expect(closed.body.audit_breakdown.cash_sales).toBe(10);
    expect(closed.body.audit_breakdown.cash_out).toBe(5);
    expect(closed.body.tax_summary.subtotal_ht).toBe(8.403);
    expect(closed.body.tax_summary.tva_amount).toBe(1.597);
    expect(closed.body.tax_summary.rates).toEqual([{ rate: 19, base: 8.403, amount: 1.597 }]);
  });

  it('P02 mixed 19/13/0 % sale with a global discount (allocation remainders)', async () => {
    // Lines 10.000 + 20.000 + 30.000, discount 7.000.
    // Exact shares 1166.667 / 2333.333 / 3500.000 -> floors [1166,2333,3500],
    // one remaining millime to the largest fraction (line 1).
    // Nets: 8.833 / 17.667 / 26.500 = 53.000.
    // HT: 7423 + 15635 + 26500 = 49558 ; VAT: 1410 + 2032 + 0 = 3442.
    const created = await sale({
      session_id: sessionId,
      items: [
        { sku_id: 'sku-a', quantity: 1, unit_price: 10 },
        { sku_id: 'sku-b', quantity: 1, unit_price: 20 },
        { sku_id: 'sku-zero', quantity: 1, unit_price: 30 }
      ],
      total_discount: 7,
      cash_paid: 53
    });
    expect(created.status).toBe(201);
    expect(created.body.total_ttc).toBe(53);
    expect(created.body.subtotal_ht).toBe(49.558);
    expect(created.body.tva_amount).toBe(3.442);
    expect(created.body.tax_breakdown).toEqual([
      expect.objectContaining({ rate: 19, amount: 1.41, base: 7.423 }),
      expect.objectContaining({ rate: 13, amount: 2.032, base: 15.635 })
    ]);
    // The 0 % line contributes its full 26.500 to HT/TTC but has no VAT
    // component to ventilate; the taxed buckets still sum to tva_amount.
    expect(created.body.tax_breakdown.reduce((sum: number, row: any) => sum + m(row.amount), 0))
      .toBe(m(created.body.tva_amount));

    const lines: any[] = db.prepare('SELECT discount_allocated, net_total, tax_total FROM sale_items WHERE sale_id = ? ORDER BY rowid').all(created.body.sale_id);
    expect(lines.map(line => [m(line.discount_allocated), m(line.net_total), m(line.tax_total)])).toEqual([
      [1167, 8833, 1410],
      [2333, 17667, 2032],
      [3500, 26500, 0]
    ]);

    const oracle = computeSale([
      { lineTotal: 10, ratePercent: 19 },
      { lineTotal: 20, ratePercent: 13 },
      { lineTotal: 30, ratePercent: 0 }
    ], 7);
    expect(m(created.body.total_ttc)).toBe(oracle.totalTtcM);
    expect(m(created.body.subtotal_ht)).toBe(oracle.subtotalHtM);
    expect(m(created.body.tva_amount)).toBe(oracle.vatM);
  });

  it('P03 every tender alone and a split; the totals reconcile exactly', async () => {
    const tenders: Array<Record<string, unknown>> = [
      { card_paid: 10, card_reference: 'CARD-1' },
      { transfer_paid: 10, transfer_reference: 'TRF-1', transfer_bank: 'BIAT' },
      { wallet_paid: 10 },
      { credit_amount: 10 },
      { check_paid: 10, check_number: 'CHQ-SC-1', check_bank: 'BIAT' },
      { traite_paid: 10, traite_number: 'TRT-SC-1', traite_bank: 'BIAT' },
      { cash_paid: 4, card_paid: 6 }
    ];
    for (const tender of tenders) {
      const res = await sale({
        session_id: sessionId,
        customer_id: 'cust-reseller',
        items: [{ sku_id: 'sku-a', quantity: 1, unit_price: 10 }],
        ...tender
      });
      expect(res.status).toBe(201);
      const total = m(res.body.cash_paid) + m(res.body.check_paid) + m(res.body.card_paid) +
        m(res.body.wallet_paid) + m(res.body.credit_amount) + m(res.body.traite_paid) + m(res.body.transfer_paid);
      expect(total).toBe(10000);
    }

    const sales: any[] = db.prepare('SELECT * FROM sales').all();
    expect(sales).toHaveLength(tenders.length);
    expect(sales.every(row => m(row.total_ttc) === 10000)).toBe(true);
    expect(Number(db.prepare("SELECT COUNT(*) AS c FROM commercial_paper WHERE direction = 'RECEIVED'").get().c)).toBe(2);
    expect(Number(db.prepare("SELECT COUNT(*) AS c FROM customer_debt_tickets").get().c)).toBe(3);
    expect(Number(db.prepare("SELECT COUNT(*) AS c FROM customer_wallet_transactions WHERE type = 'SALE_PAYMENT'").get().c)).toBe(1);
  });

  it('P04 wallet sale, POS cash top-up in the drawer, and an insufficient wallet is refused with no trace', async () => {
    const beforeTopUp = Number(db.prepare("SELECT COUNT(*) AS c FROM register_cash_movements").get().c);
    const topUp = await request(app)
      .post('/api/customers/cust-retail/wallet/top-up')
      .send({ amount: 20, payment_method: 'CASH', channel: 'POS', session_id: sessionId });
    expect(topUp.status).toBe(201);
    expect(topUp.body.new_wallet_balance).toBe(1020);
    const drawer: any = db.prepare(`
      SELECT * FROM register_cash_movements WHERE source_type = 'WALLET_TOP_UP' AND source_id = ?
    `).get(topUp.body.transaction_id);
    expect(drawer).toBeTruthy();
    expect(m(drawer.amount)).toBe(20000);
    expect(Number(db.prepare("SELECT COUNT(*) AS c FROM register_cash_movements").get().c)).toBe(beforeTopUp + 1);

    const walletSale = await sale({
      session_id: sessionId,
      customer_id: 'cust-retail',
      items: [{ sku_id: 'sku-a', quantity: 1, unit_price: 10 }],
      wallet_paid: 10
    });
    expect(walletSale.status).toBe(201);
    expect(walletSale.body.wallet_paid).toBe(10);

    // Back-office cash top-up is wallet credit only, never a drawer movement.
    const backoffice = await request(app)
      .post('/api/customers/cust-retail/wallet/top-up')
      .send({ amount: 5, payment_method: 'CASH', channel: 'BACKOFFICE' });
    expect(backoffice.status).toBe(201);
    expect(Number(db.prepare("SELECT COUNT(*) AS c FROM register_cash_movements").get().c)).toBe(beforeTopUp + 1);

    const snapshot = snapshotDb(db);
    const refused = await sale({
      session_id: sessionId,
      customer_id: 'cust-retail',
      items: [{ sku_id: 'sku-a', quantity: 1, unit_price: 5000 }],
      wallet_paid: 5000
    });
    expect(refused.status).toBe(400);
    expect(String(refused.body.error)).toMatch(/portefeuille|wallet/i);
    expect(diffSnapshots(snapshot, snapshotDb(db))).toEqual([]);
  });

  it('P05 credit sale → FIFO across three tickets → surplus to the wallet', async () => {
    db.prepare(`
      INSERT INTO customers (id, name, type, wallet_balance, created_at, updated_at)
      VALUES ('cust-fifo', 'Client FIFO', 'RETAIL', 0, ?, ?)
    `).run(SEEDED_NOW, SEEDED_NOW);

    for (const amount of [10, 20, 30]) {
      const res = await sale({
        session_id: sessionId,
        customer_id: 'cust-fifo',
        items: [{ sku_id: 'sku-a', quantity: 1, unit_price: amount }],
        credit_amount: amount
      });
      expect(res.status).toBe(201);
    }
    const tickets: any[] = db.prepare(
      "SELECT * FROM customer_debt_tickets WHERE customer_id = 'cust-fifo' ORDER BY date ASC, created_at ASC, rowid ASC"
    ).all();
    expect(tickets.map(ticket => m(ticket.total_amount))).toEqual([10000, 20000, 30000]);

    const pay50 = await request(app)
      .post('/api/customers/cust-fifo/payments')
      .send({ amount: 50, payment_method: 'Cash', channel: 'BACKOFFICE' });
    expect(pay50.status).toBe(200);
    const fifo = allocateFifo(50, [10, 20, 30]);
    expect(pay50.body.tickets_affected.map((row: any) => m(row.amount_allocated)))
      .toEqual(fifo.allocations.map(row => row.amountM));
    expect(pay50.body.overpayment_wallet_credit).toBe(0);
    const after50 = db.prepare(
      "SELECT remaining_amount, status FROM customer_debt_tickets WHERE customer_id = 'cust-fifo' ORDER BY date ASC, created_at ASC, rowid ASC"
    ).all() as any[];
    expect(after50.map(row => [m(row.remaining_amount), row.status])).toEqual([
      [0, 'PAID'],
      [0, 'PAID'],
      [10000, 'PARTIALLY_PAID']
    ]);

    // 20 pays the last 10 and puts 10 into the wallet.
    const pay20 = await request(app)
      .post('/api/customers/cust-fifo/payments')
      .send({ amount: 20, payment_method: 'Cash', channel: 'BACKOFFICE' });
    expect(pay20.status).toBe(200);
    expect(pay20.body.overpayment_wallet_credit).toBe(10);
    const customer: any = db.prepare("SELECT wallet_balance FROM customers WHERE id = 'cust-fifo'").get();
    expect(m(customer.wallet_balance)).toBe(10000);
    const ticketStatuses = db.prepare(
      "SELECT status FROM customer_debt_tickets WHERE customer_id = 'cust-fifo' ORDER BY date ASC, created_at ASC, rowid ASC"
    ).all() as any[];
    expect(ticketStatuses.map(row => row.status)).toEqual(['PAID', 'PAID', 'PAID']);
  });

  it('P06 cheque and traite are receivables until clearance; IMPAYE/ANNULE leave the debt open', async () => {
    const cheque = await sale({
      session_id: sessionId,
      customer_id: 'cust-reseller',
      items: [{ sku_id: 'sku-a', quantity: 1, unit_price: 10 }],
      check_paid: 10,
      check_number: 'CHQ-P06-1',
      check_bank: 'BIAT'
    });
    expect(cheque.status).toBe(201);
    expect(m(cheque.body.cash_paid)).toBe(0);
    const chequePaper: any = db.prepare("SELECT * FROM commercial_paper WHERE paper_number = 'CHQ-P06-1'").get();
    expect(chequePaper.status).toBe('EN_PORTEFEUILLE');
    expect(chequePaper.direction).toBe('RECEIVED');
    expect(chequePaper.debt_ticket_id).toBeTruthy();

    expect((await request(app)
      .put(`/api/commercial-paper/${chequePaper.id}/status`).send({ status: 'DEPOSE' })).status).toBe(200);
    const cleared = await request(app)
      .put(`/api/commercial-paper/${chequePaper.id}/status`).send({ status: 'ENCAISSE' });
    expect(cleared.status).toBe(200);
    const chequeTicket: any = db.prepare('SELECT * FROM customer_debt_tickets WHERE id = ?').get(chequePaper.debt_ticket_id);
    expect(chequeTicket.status).toBe('PAID');
    const instrumentPayment: any = db.prepare(`
      SELECT * FROM customer_payments WHERE channel = 'INSTRUMENT' AND notes LIKE '%CHQ-P06-1%'
    `).get();
    expect(m(instrumentPayment.amount)).toBe(10000);

    const traite = await sale({
      session_id: sessionId,
      customer_id: 'cust-reseller',
      items: [{ sku_id: 'sku-a', quantity: 1, unit_price: 10 }],
      traite_paid: 10,
      traite_number: 'TRT-P06-1',
      traite_bank: 'BIAT'
    });
    expect(traite.status).toBe(201);
    const traitePaper: any = db.prepare("SELECT * FROM commercial_paper WHERE paper_number = 'TRT-P06-1'").get();
    expect((await request(app)
      .put(`/api/commercial-paper/${traitePaper.id}/status`).send({ status: 'DEPOSE' })).status).toBe(200);
    expect((await request(app)
      .put(`/api/commercial-paper/${traitePaper.id}/status`).send({ status: 'IMPAYE' })).status).toBe(200);
    const traiteTicket: any = db.prepare('SELECT * FROM customer_debt_tickets WHERE id = ?').get(traitePaper.debt_ticket_id);
    expect(traiteTicket.status).toBe('UNPAID');
    expect(m(traiteTicket.remaining_amount)).toBe(10000);

    expect((await request(app)
      .put(`/api/commercial-paper/${traitePaper.id}/status`).send({ status: 'ANNULE' })).status).toBe(200);
    const afterCancel: any = db.prepare('SELECT * FROM customer_debt_tickets WHERE id = ?').get(traitePaper.debt_ticket_id);
    expect(afterMoney(afterCancel.remaining_amount)).toBe(10000);
  });

  it('P07 reseller/wholesale pricing, UoM pack barcode, price override approval and ADMIN re-auth', async () => {
    const reseller = await sale({
      session_id: sessionId,
      customer_id: 'cust-reseller',
      items: [{ sku_id: 'sku-a', quantity: 1, unit_price: 7.2 }],
      cash_paid: 7.2
    });
    expect(reseller.status).toBe(201);
    expect(reseller.body.items[0].unit_price).toBe(7.2);
    expect(reseller.body.items[0].catalog_unit_price).toBe(7.2);

    db.prepare(`
      INSERT INTO customers (id, name, type, wallet_balance, created_at, updated_at)
      VALUES ('cust-wholesale', 'Client gros', 'WHOLESALE', 0, ?, ?)
    `).run(SEEDED_NOW, SEEDED_NOW);
    const wholesale = await sale({
      session_id: sessionId,
      customer_id: 'cust-wholesale',
      items: [{ sku_id: 'sku-a', quantity: 1, unit_price: 8 }],
      cash_paid: 8
    });
    expect(wholesale.status).toBe(201);
    expect(wholesale.body.items[0].catalog_unit_price).toBe(8);

    const pack = await sale({
      session_id: sessionId,
      items: [{ sku_id: 'sku-pack', uom_id: 'sku-pack::carton', quantity: 1, unit_price: 30 }],
      cash_paid: 30
    });
    expect(pack.status).toBe(201);
    expect(pack.body.items[0].pack_multiplier).toBe(12);
    expect(pack.body.items[0].base_stock_deducted).toBe(12);

    db.prepare("INSERT INTO settings (key, value) VALUES ('pos_price_approval_enabled', '1') ON CONFLICT(key) DO UPDATE SET value = '1'").run();
    const adminOverride = await sale({
      session_id: sessionId,
      items: [{ sku_id: 'sku-a', quantity: 1, unit_price: 9 }],
      cash_paid: 9
    });
    expect(adminOverride.status).toBe(201);

    const cashierToken = addCashierSession(db);
    const snapshot = snapshotDb(db);
    const refused = await unauthenticatedRequest(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({
        session_id: sessionId,
        items: [{ sku_id: 'sku-a', quantity: 1, unit_price: 9 }],
        cash_paid: 9
      });
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe('APPROVAL_REQUIRED');
    expect(diffSnapshots(snapshot, snapshotDb(db))).toEqual([]);
  });

  it('P08 virtual bundle deducts components; SERVICE and quick-add do not move stock; container loan is recorded', async () => {
    const beforeA = m(db.prepare("SELECT qty FROM stock_levels WHERE sku_id = 'sku-a'").get().qty);
    const beforeB = m(db.prepare("SELECT qty FROM stock_levels WHERE sku_id = 'sku-b'").get().qty);
    const bundle = await sale({
      session_id: sessionId,
      items: [{ sku_id: 'bundle-1', quantity: 1, unit_price: 30 }],
      cash_paid: 30
    });
    expect(bundle.status).toBe(201);
    const componentMoves: any[] = db.prepare(`
      SELECT sku_id, qty_base, move_type FROM stock_moves
      WHERE source_type = 'SALE' AND source_id = ? AND move_type = 'SALE_BUNDLE_COMPONENT'
      ORDER BY sku_id
    `).all(bundle.body.sale_id);
    expect(componentMoves.map(row => [row.sku_id, m(row.qty_base)])).toEqual([
      ['sku-a', -2000],
      ['sku-b', -1000]
    ]);
    expect(m(db.prepare("SELECT qty FROM stock_levels WHERE sku_id = 'sku-a'").get().qty)).toBe(beforeA - 2000);
    expect(m(db.prepare("SELECT qty FROM stock_levels WHERE sku_id = 'sku-b'").get().qty)).toBe(beforeB - 1000);

    const movesBefore = Number(db.prepare('SELECT COUNT(*) AS c FROM stock_moves').get().c);
    const service = await sale({
      session_id: sessionId,
      items: [{ sku_id: 'sku-service', quantity: 1, unit_price: 5 }],
      cash_paid: 5
    });
    expect(service.status).toBe(201);
    const quick = await sale({
      session_id: sessionId,
      items: [{ is_quick_add: true, quick_add_name: 'Divers', quantity: 1, unit_price: 2 }],
      cash_paid: 2
    });
    expect(quick.status).toBe(201);
    expect(Number(db.prepare('SELECT COUNT(*) AS c FROM stock_moves').get().c)).toBe(movesBefore);

    seedSku(db, {
      skuId: 'sku-oil',
      productName: 'Huile vrac',
      variantLabel: '5L',
      retailPrice: 25,
      stockQty: 20,
      stockCost: 10,
      containerTypeId: 'ct-5l'
    });
    const loan = await sale({
      session_id: sessionId,
      customer_id: 'cust-retail',
      items: [{ sku_id: 'sku-oil', quantity: 2, unit_price: 25, loan_container: true, container_type_id: 'ct-5l' }],
      cash_paid: 50
    });
    expect(loan.status).toBe(201);
    const owed: any = db.prepare(`
      SELECT quantity_owed FROM customer_container_loans WHERE customer_id = 'cust-retail' AND container_type_id = 'ct-5l'
    `).get();
    expect(owed.quantity_owed).toBe(2);
  });

  it('P09 refunds: partial → second partial → remainder, one avoir each, exact stock restoration', async () => {
    const created = await sale({
      session_id: sessionId,
      items: [{ sku_id: 'sku-a', quantity: 3, unit_price: 10 }],
      cash_paid: 30
    });
    expect(created.status).toBe(201);
    const lineId = created.body.items[0].id;

    const first = await request(app)
      .post(`/api/sales/${created.body.sale_id}/refund`)
      .send({ session_id: sessionId, items: [{ sale_item_id: lineId, quantity: 1 }], reason: 'P09-1' });
    expect(first.status).toBe(201);
    expect(first.body.total_refunded).toBe(10);
    expect(first.body.refunded_ht).toBe(8.403);
    expect(first.body.refunded_tva).toBe(1.597);
    expect(first.body.credit_note.credit_note_number).toMatch(/^AV-\d{8}-\d{4}$/);

    const second = await request(app)
      .post(`/api/sales/${created.body.sale_id}/refund`)
      .send({ session_id: sessionId, items: [{ sale_item_id: lineId, quantity: 1 }], reason: 'P09-2' });
    expect(second.status).toBe(201);
    expect(second.body.sale_status).toBe('PARTIALLY_REFUNDED');

    const third = await request(app)
      .post(`/api/sales/${created.body.sale_id}/refund`)
      .send({ session_id: sessionId, items: [{ sale_item_id: lineId, quantity: 1 }], reason: 'P09-3' });
    expect(third.status).toBe(201);
    expect(third.body.sale_status).toBe('FULLY_REFUNDED');
    const refunds: any[] = db.prepare('SELECT total_refunded, refunded_ht, refunded_tva FROM refunds WHERE sale_id = ?').all(created.body.sale_id);
    expect(refunds.reduce((sum, row) => sum + m(row.total_refunded), 0)).toBe(30000);
    expect(db.prepare('SELECT COUNT(*) AS c FROM credit_notes WHERE sale_id = ?').get(created.body.sale_id).c).toBe(3);
    const stock: any = db.prepare("SELECT qty FROM stock_levels WHERE sku_id = 'sku-a'").get();
    expect(m(stock.qty)).toBe(500000); // 500 + 3 sold back
    // Refunded stock comes back at the cost it left at (4.000), not zero.
    const refundMoves: any[] = db.prepare(
      "SELECT qty_base, unit_cost FROM stock_moves WHERE move_type = 'REFUND' AND source_id IN (SELECT id FROM refunds WHERE sale_id = ?)"
    ).all(created.body.sale_id);
    expect(refundMoves).toHaveLength(3);
    expect(refundMoves.every(row => m(row.unit_cost) === 4000)).toBe(true);

    // A cashier cannot turn a card sale into drawer cash beyond cash tendered.
    // T5: the sale is the cashier's own (they may refund it, subject to the cap).
    const cashierToken = addCashierSession(db);
    const cardSale = await unauthenticatedRequest(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({
        session_id: sessionId,
        customer_id: 'cust-retail',
        items: [{ sku_id: 'sku-a', quantity: 1, unit_price: 10 }],
        card_paid: 10
      });
    expect(cardSale.status).toBe(201);
    const snapshot = snapshotDb(db);
    const refused = await unauthenticatedRequest(app)
      .post(`/api/sales/${cardSale.body.sale_id}/refund`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({
        session_id: sessionId,
        items: [{ sale_item_id: cardSale.body.items[0].id, quantity: 1 }],
        cash_refunded: 10,
        reason: 'P09 cap'
      });
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe('ADMIN_REQUIRED');
    expect(diffSnapshots(snapshot, snapshotDb(db))).toEqual([]);
  });

  it('P11 offline replay uses the frozen tax snapshot, is idempotent, and accepts a late locked-month sale', async () => {
    // The device captured 19 % before the shop changed the profile to 13 %.
    // The snapshot must win, not the current profile.
    db.prepare("UPDATE tax_components SET rate = 13 WHERE id = 'tax-component-tva-19'").run();
    const payload = {
      session_id: sessionId,
      items: [{ sku_id: 'sku-a', quantity: 1, unit_price: 10 }],
      cash_paid: 10,
      date: new Date().toISOString(),
      device_id: 'DEV9',
      receipt_number: `REC-DEV9-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-0001`,
      tax_snapshot: {
        subtotal_ht: 8.403,
        tva_amount: 1.597,
        total_ttc: 10,
        lines: [{
          net_total: 10,
          tax_total: 1.597,
          tax_profile_id: 'tax-profile-sale-standard',
          tax_profile_code: 'SALE_STANDARD',
          tax_breakdown: [{
            component_id: 'tax-component-tva-19', code: 'TVA_19', label: 'TVA 19 %',
            kind: 'VAT', rate: 19, amount: 1.597
          }]
        }]
      }
    };
    const flush = await request(app)
      .post('/api/sync/flush')
      .send({ operations: [{ temp_client_id: 'offline-p11', action_type: 'SALE', payload }] });
    expect(flush.status).toBe(200);
    expect(flush.body.reconciled[0].status).toBe('SYNCED');
    const saleId = flush.body.reconciled[0].server_id;

    // The synced sale keeps the frozen 19 % snapshot; it does not use the
    // 13 % profile currently configured in the database.
    const stored: any = db.prepare('SELECT subtotal_ht, tva_amount, total_ttc, tax_breakdown_json FROM sales WHERE id = ?').get(saleId);
    expect(m(stored.subtotal_ht)).toBe(8403);
    expect(m(stored.tva_amount)).toBe(1597);
    expect(JSON.parse(stored.tax_breakdown_json)[0].rate).toBe(19);

    const replay = await request(app)
      .post('/api/sync/flush')
      .send({ operations: [{ temp_client_id: 'offline-p11', action_type: 'SALE', payload }] });
    expect(replay.status).toBe(200);
    expect(replay.body.reconciled[0].server_id).toBe(saleId);
    expect(db.prepare("SELECT COUNT(*) AS c FROM sales WHERE synced_from_client_id = 'offline-p11'").get().c).toBe(1);

    // Completed offline sale in a month locked later: accepted and marked.
    const lateDate = '2026-02-10T10:00:00.000Z';
    db.prepare(`
      INSERT INTO fiscal_periods (period_key, status, locked_at, locked_by, updated_at)
      VALUES ('2026-02', 'LOCKED', ?, 'test', ?)
    `).run(new Date().toISOString(), new Date().toISOString());
    const late = await request(app)
      .post('/api/sync/flush')
      .send({
        operations: [{
          temp_client_id: 'offline-late-p11',
          action_type: 'SALE',
          payload: { ...payload, date: lateDate, receipt_number: undefined, tax_snapshot: undefined }
        }]
      });
    expect(late.status).toBe(200);
    expect(late.body.reconciled[0].status).toBe('SYNCED');
    const lateSale: any = db.prepare("SELECT late_offline FROM sales WHERE synced_from_client_id = 'offline-late-p11'").get();
    expect(lateSale.late_offline).toBe(1);
    const audit: any = db.prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action = 'SALE_SYNCED_LATE'").get();
    expect(audit.c).toBe(1);

    // An offline close queues the counted cash; the server produces the Z.
    const offlineSession = await request(app).post('/api/register/open').send({
      counter_name: 'Offline close', opening_cash: 50
    });
    expect(offlineSession.status).toBe(201);
    const close = await request(app).post('/api/sync/flush').send({
      operations: [{
        temp_client_id: 'offline-close-p11',
        action_type: 'REGISTER_CLOSE',
        payload: { session_id: offlineSession.body.id, counted_cash: 50, notes: 'P11 offline close' }
      }]
    });
    expect(close.status).toBe(200);
    expect(close.body.reconciled[0].status).toBe('SYNCED');
    const closedSession: any = db.prepare('SELECT status, expected_cash, difference, late_close FROM register_sessions WHERE id = ?')
      .get(offlineSession.body.id);
    expect([closedSession.status, m(closedSession.expected_cash), m(closedSession.difference), closedSession.late_close])
      .toEqual(['CLOSED', 50000, 0, 0]);
  });

  it('P10 device-token cashier sells as themselves but cannot reach admin surfaces', async () => {
    const now = new Date().toISOString();
    db.prepare("INSERT INTO cashiers (id, name, pin, role, active, created_at) VALUES ('cash-p10','Caissier P10','0000','CASHIER',1,?)").run(now);
    const token = 'device-p10-token';
    db.prepare(`
      INSERT INTO device_tokens (id, token_hash, cashier_id, device_id, created_at, last_seen_at, expires_at)
      VALUES ('dev-p10', ?, 'cash-p10', 'DEVP10', ?, ?, ?)
    `).run(
      crypto.createHash('sha256').update(token).digest('hex'),
      now,
      now,
      new Date(Date.now() + 86400000).toISOString()
    );
    const created = await unauthenticatedRequest(app)
      .post('/api/sales')
      .set('X-Device-Token', token)
      .send({
        session_id: sessionId,
        items: [{ sku_id: 'sku-a', quantity: 1, unit_price: 10 }],
        cash_paid: 10
      });
    expect(created.status).toBe(201);
    expect(created.body.cashier_id).toBe('cash-p10');
    expect(created.body.cashier_name).toBe('Caissier P10');

    const adminRead = await unauthenticatedRequest(app)
      .get('/api/reports/vat-return?from=2026-01-01&to=2026-01-31')
      .set('X-Device-Token', token);
    expect(adminRead.status).toBe(403);
  });

  it('P12 negative stock is allowed and flagged; a BLOCK policy rejects atomically', async () => {
    const oversell = await sale({
      session_id: sessionId,
      items: [{ sku_id: 'sku-zero', quantity: 101, unit_price: 3 }],
      cash_paid: 303
    });
    expect(oversell.status).toBe(201);
    expect(oversell.body.negative_stock_items).toHaveLength(1);
    expect(oversell.body.negative_stock_items[0].sku_id).toBe('sku-zero');
    const audit: any = db.prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action = 'STOCK_WENT_NEGATIVE'").get();
    expect(audit.c).toBe(1);

    const snapshot = snapshotDb(db);
    const blocked = await sale({
      session_id: sessionId,
      items: [{ sku_id: 'sku-block', quantity: 3, unit_price: 4 }],
      cash_paid: 12
    });
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('STOCK_BLOCKED');
    expect(diffSnapshots(snapshot, snapshotDb(db))).toEqual([]);
  });

  it('P13 invoice and BL issue once, keep their numbers and refuse cancellation in a locked period', async () => {
    const created = await sale({
      session_id: sessionId,
      document_type: 'FACTURE',
      items: [{ sku_id: 'sku-a', quantity: 1, unit_price: 10 }],
      // T10: +1.000 timbre collected with the facture.
      cash_paid: 11
    });
    expect(db.prepare('SELECT invoice_number FROM sales WHERE id = ?').get(created.body.sale_id).invoice_number).toBeNull();

    const invoice = await request(app)
      .post(`/api/sales/${created.body.sale_id}/invoice`).send({});
    expect(invoice.status).toBe(200);
    const invoiceNumber = invoice.body.invoice_number;
    expect(invoiceNumber).toMatch(/^FAC-\d{4}-\d{4}$/);
    const again = await request(app)
      .post(`/api/sales/${created.body.sale_id}/invoice`).send({});
    expect(again.body.invoice_number).toBe(invoiceNumber);

    const bl = await request(app)
      .post(`/api/sales/${created.body.sale_id}/delivery-note`).send({});
    expect(bl.status).toBe(201);
    expect(bl.body.number).toMatch(/^BL-\d{8}-\d{4}$/);
    const blAgain = await request(app)
      .post(`/api/sales/${created.body.sale_id}/delivery-note`).send({});
    expect(blAgain.body.number).toBe(bl.body.number);

    const month = new Date().toISOString().slice(0, 7);
    await request(app)
      .post(`/api/fiscal/periods/${month}/lock`).send({ notes: 'P13 lock' });
    const snapshot = snapshotDb(db);
    const cancelInvoice = await request(app)
      .post(`/api/sales/${created.body.sale_id}/invoice/cancel`).send({ reason: 'P13 locked' });
    expect(cancelInvoice.status).toBe(409);
    const cancelBl = await request(app)
      .post(`/api/sales/${created.body.sale_id}/delivery-note/cancel`).send({ reason: 'P13 locked' });
    expect(cancelBl.status).toBe(409);
    expect(diffSnapshots(snapshot, snapshotDb(db))).toEqual([]);
  });
});

function afterMoney(value: unknown): number {
  return Math.round(Number(value) * 1000);
}

import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, resetTestDb, getDb, unauthenticatedRequest } from '../../tests/testApp.js';
import { businessDateISO } from '../utils/businessDate.js';

/**
 * Phase 6 hardening (docs/audit-2026-11-15/60_SYNC.md):
 * Y-01 paper ordering, Y-02 credit limit, Y-03 cashier, Y-04 late session,
 * Y-05 container correction/idempotency, Y-06 stale price, Y-07 dates,
 * Y-08 ceilings/duplicates, Y-09 paper wording.
 */

const now = () => new Date().toISOString();

function seed(opts: { creditLimit?: number | null } = {}) {
  const db = getDb();
  const t = now();
  db.prepare(`INSERT INTO product_families (id,name,category,type,created_at,updated_at) VALUES ('f','F','C','RESALE',?,?)`).run(t, t);
  db.prepare(`INSERT INTO products (id,family_id,name,size_label,barcode,stock_quantity,retail_price,wholesale_price,is_service,created_at,updated_at)
    VALUES ('p','f','P','Piece','619000000071',100,10,8,0,?,?)`).run(t, t);
  db.prepare(`INSERT INTO customers (id,name,type,wallet_balance,credit_limit,created_at,updated_at)
    VALUES ('c','Client Test','RETAIL',0,?,?,?)`).run(opts.creditLimit === undefined ? null : opts.creditLimit, t, t);
  db.prepare(`INSERT INTO cashiers (id,name,pin,role,active,created_at) VALUES ('cash1','Ahmed','0000','CASHIER',1,?)`).run(t);
  db.prepare(`INSERT INTO container_types (id,name,capacity_liters,stock_quantity,created_at) VALUES ('ct','Bidon',5,10,?)`).run(t);
  return db;
}

async function openSession() {
  const res = await request(app).post('/api/register/open').send({ counter_name: 'Countertop', opening_cash: 0 });
  return res.body.id as string;
}

const saleOp = (id: string, payload: any) => ({
  temp_client_id: id,
  action_type: 'SALE',
  payload: { temp_client_id: id, client_request_id: id, date: now(), ...payload }
});

const flush = (op: any) => request(app).post('/api/sync/flush').send({ operations: [op] });

describe('Offline sync parity hardening (Phase 6)', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('Y-01 syncs an offline cheque sale and writes the paper after the sale', async () => {
    seed();
    const sessionId = await openSession();

    const res = await flush(saleOp('off-cheque', {
      session_id: sessionId,
      customer_id: 'c',
      items: [{ product_id: 'p', quantity: 1, unit_price: 10 }],
      cash_paid: 0,
      check_paid: 10,
      check_number: 'CHQ-OFF-1',
      check_bank: 'BIAT'
    }));

    expect(res.status).toBe(200);
    expect(res.body.reconciled).toHaveLength(1);
    expect(res.body.failed).toHaveLength(0);

    const sale: any = getDb().prepare("SELECT id, check_paid FROM sales WHERE synced_from_client_id = 'off-cheque'").get();
    expect(sale).toBeDefined();
    expect(sale.check_paid).toBe(10);
    const paper: any = getDb().prepare("SELECT sale_id, direction, amount_words, drawer_name FROM commercial_paper WHERE paper_number = 'CHQ-OFF-1'").get();
    expect(paper.sale_id).toBe(sale.id);
    expect(paper.direction).toBe('RECEIVED');
    expect(paper.amount_words).toContain('dinars'); // Y-09: real French words, not a numeric placeholder
    expect(paper.amount_words).not.toMatch(/^\*\*\* \d/);
    expect(paper.drawer_name).toBe('Client Test');
  });

  it('accepts a completed offline sale and close into a locked month with audit', async () => {
    seed();
    const sessionId = await openSession();
    const periodKey = businessDateISO().slice(0, 7);
    getDb().prepare(
      "INSERT INTO fiscal_periods (period_key, status, locked_at, locked_by, updated_at) VALUES (?, 'LOCKED', ?, 'test', ?)"
    ).run(periodKey, now(), now());

    const saleRes = await flush(saleOp('off-late', {
      session_id: sessionId,
      items: [{ product_id: 'p', quantity: 1, unit_price: 10 }],
      cash_paid: 10,
      cash_tendered: 10
    }));
    expect(saleRes.status).toBe(200);
    expect(saleRes.body.failed).toHaveLength(0);
    expect(saleRes.body.reconciled).toHaveLength(1);

    const sale: any = getDb().prepare("SELECT id, late_offline FROM sales WHERE synced_from_client_id = 'off-late'").get();
    expect(sale.late_offline).toBe(1);
    const lateAudit: any = getDb().prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action = 'SALE_SYNCED_LATE' AND entity_id = ?").get(sale.id);
    expect(lateAudit.c).toBe(1);

    const closeRes = await flush({
      temp_client_id: 'close-late',
      action_type: 'REGISTER_CLOSE',
      payload: { temp_client_id: 'close-late', session_id: sessionId, counted_cash: 10, date: now() }
    });
    expect(closeRes.status).toBe(200);
    expect(closeRes.body.failed).toHaveLength(0);
    const closed: any = getDb().prepare("SELECT status, late_close FROM register_sessions WHERE id = ?").get(sessionId);
    expect(closed.status).toBe('CLOSED');
    expect(closed.late_close).toBe(1);
    const closeAudit: any = getDb().prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action = 'REGISTER_SESSION_CLOSED_LATE' AND entity_id = ?").get(sessionId);
    expect(closeAudit.c).toBe(1);

    const report = await request(app).get('/api/reports/late-offline');
    expect(report.status).toBe(200);
    expect(report.body.sales).toHaveLength(1);
    expect(report.body.register_closes).toHaveLength(1);
  });

  it('accepts the tender and credit policy the device enforced offline, with audit', async () => {
    seed({ creditLimit: 5 });
    const sessionId = await openSession();
    getDb().prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('enabled_payment_methods', ?)")
      .run(JSON.stringify(['CASH']));

    const creditRes = await flush(saleOp('off-credit-policy', {
      session_id: sessionId,
      customer_id: 'c',
      items: [{ product_id: 'p', quantity: 1, unit_price: 10 }],
      cash_paid: 0,
      credit_amount: 10
    }));
    expect(creditRes.status).toBe(200);
    expect(creditRes.body.failed).toHaveLength(0);
    expect(creditRes.body.reconciled).toHaveLength(1);
    const creditAudit: any = getDb().prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action = 'SYNC_CREDIT_LIMIT_ACCEPTED'").get();
    expect(creditAudit.c).toBe(1);

    const cardRes = await flush(saleOp('off-card-policy', {
      session_id: sessionId,
      items: [{ product_id: 'p', quantity: 1, unit_price: 10 }],
      cash_paid: 0,
      card_paid: 10,
      card_reference: 'CARD-OFF-1'
    }));
    expect(cardRes.status).toBe(200);
    expect(cardRes.body.failed).toHaveLength(0);
    expect(cardRes.body.reconciled).toHaveLength(1);
    const cardAudit: any = getDb().prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action = 'SYNC_DISABLED_TENDER_ACCEPTED'").get();
    expect(cardAudit.c).toBeGreaterThan(0);
  });

  it('freezes offline shop/customer/product snapshots supplied by the device', async () => {
    seed();
    const sessionId = await openSession();
    const res = await flush(saleOp('off-snapshot', {
      session_id: sessionId,
      customer_id: 'c',
      items: [{
        product_id: 'p',
        quantity: 1,
        unit_price: 10,
        product_name_snapshot: 'Produit Figé',
        size_label_snapshot: '1L',
        pack_label_snapshot: 'Pack 6',
        barcode_snapshot: '619000000071'
      }],
      cash_paid: 10,
      cash_tendered: 10,
      customer_snapshot: { name: 'Client Figé', tax_id: 'MF-FIGE', address: 'Rue Figée', phone: '123' },
      shop_snapshot: { shop_name: 'Boutique Figée', shop_address: 'Avenue Figée' }
    }));
    expect(res.body.failed).toHaveLength(0);
    const sale: any = getDb().prepare("SELECT * FROM sales WHERE synced_from_client_id = 'off-snapshot'").get();
    expect(sale.customer_name_snapshot).toBe('Client Figé');
    expect(sale.customer_tax_id_snapshot).toBe('MF-FIGE');
    expect(sale.shop_name_snapshot).toBe('Boutique Figée');
    expect(sale.snapshot_source).toBe('SYNC_SNAPSHOT');
    const item: any = getDb().prepare("SELECT * FROM sale_items WHERE sale_id = ?").get(sale.id);
    expect(item.product_name_snapshot).toBe('Produit Figé');
    expect(item.size_label_snapshot).toBe('1L');
    expect(item.pack_label_snapshot).toBe('Pack 6');
  });

  it('voids a review item only with an ADMIN session and audits it', async () => {
    const res = await request(app).post('/api/sync/review/void').send({
      temp_client_id: 'temp-review-1',
      action_type: 'SALE',
      reason: 'Vente annulée par le gérant'
    });
    expect(res.status).toBe(200);
    const audit: any = getDb().prepare("SELECT action, entity_id FROM audit_log WHERE action = 'SYNC_REVIEW_VOIDED'").get();
    expect(audit.entity_id).toBe('temp-review-1');

    const anonymous = await unauthenticatedRequest(app).post('/api/sync/review/void').send({
      temp_client_id: 'temp-review-2',
      reason: 'Non autorisé'
    });
    expect(anonymous.status).toBe(401);
  });

  it('Y-01 syncs an offline traite sale', async () => {
    seed();
    const sessionId = await openSession();
    const res = await flush(saleOp('off-traite', {
      session_id: sessionId,
      customer_id: 'c',
      items: [{ product_id: 'p', quantity: 1, unit_price: 10 }],
      cash_paid: 0,
      traite_paid: 10,
      traite_number: 'TRT-OFF-1',
      traite_bank: 'BIAT',
      traite_due_date: '2026-12-01'
    }));
    expect(res.body.failed).toHaveLength(0);
    const paper: any = getDb().prepare("SELECT type, sale_id FROM commercial_paper WHERE paper_number = 'TRT-OFF-1'").get();
    expect(paper.type).toBe('TRAITE');
    expect(paper.sale_id).toBeTruthy();
  });

  it('Y-02 accepts an over-limit completed offline sale with an audit trail', async () => {
    seed({ creditLimit: 100 });
    const sessionId = await openSession();
    const res = await flush(saleOp('off-over-limit', {
      session_id: sessionId,
      customer_id: 'c',
      items: [{ product_id: 'p', quantity: 15, unit_price: 10 }],
      cash_paid: 0,
      credit_amount: 150
    }));
    expect(res.body.reconciled).toHaveLength(1);
    expect(res.body.failed).toHaveLength(0);
    const tickets: any = getDb().prepare('SELECT COUNT(*) c FROM customer_debt_tickets').get();
    expect(tickets.c).toBe(1);
    const audit: any = getDb().prepare("SELECT COUNT(*) c FROM audit_log WHERE action = 'SYNC_CREDIT_LIMIT_ACCEPTED'").get();
    expect(audit.c).toBe(1);
  });

  it('Y-03 keeps the cashier attribution from the queued payload', async () => {
    seed();
    const sessionId = await openSession();
    await flush(saleOp('off-cashier', {
      session_id: sessionId,
      cashier_id: 'cash1',
      cashier_name: 'Nom Usurpé',
      items: [{ product_id: 'p', quantity: 1, unit_price: 10 }],
      cash_paid: 10
    }));
    const sale: any = getDb().prepare("SELECT cashier_id, cashier_name FROM sales WHERE synced_from_client_id = 'off-cashier'").get();
    expect(sale.cashier_id).toBe('cash1');
    expect(sale.cashier_name).toBe('Ahmed');
  });

  it('Y-03b accepts an offline sale whose cashier was deactivated later', async () => {
    seed();
    getDb().prepare("UPDATE cashiers SET active = 0 WHERE id = 'cash1'").run();
    const sessionId = await openSession();
    const res = await flush(saleOp('off-inactive-cashier', {
      session_id: sessionId,
      cashier_id: 'cash1',
      items: [{ product_id: 'p', quantity: 1, unit_price: 10 }],
      cash_paid: 10
    }));
    expect(res.body.reconciled).toHaveLength(1);
    expect(res.body.failed).toHaveLength(0);
    const sale: any = getDb().prepare("SELECT cashier_id, cashier_name FROM sales WHERE synced_from_client_id = 'off-inactive-cashier'").get();
    expect(sale.cashier_id).toBe('cash1');
    expect(sale.cashier_name).toBe('Ahmed');
  });

  it('uses the frozen offline tax snapshot instead of the current profile', async () => {
    seed();
    const sessionId = await openSession();
    const res = await flush(saleOp('off-tax-snapshot', {
      session_id: sessionId,
      items: [{ product_id: 'p', quantity: 1, unit_price: 10 }],
      cash_paid: 10,
      tax_snapshot: {
        subtotal_ht: 8.700,
        tva_amount: 1.300,
        total_ttc: 10.000,
        tax_breakdown: [
          { component_id: 'legacy', code: 'TVA_13', label: 'TVA 13%', kind: 'VAT', rate: 13, amount: 1.300 }
        ],
        lines: [{
          net_total: 10.000,
          tax_total: 1.300,
          tax_profile_id: 'legacy-deleted-profile',
          tax_profile_code: 'LEGACY_13',
          tax_breakdown: [
            { component_id: 'legacy', code: 'TVA_13', label: 'TVA 13%', kind: 'VAT', rate: 13, amount: 1.300 }
          ]
        }]
      }
    }));

    expect(res.body.failed).toHaveLength(0);
    expect(res.body.reconciled).toHaveLength(1);
    const sale: any = getDb().prepare(
      "SELECT subtotal_ht, tva_amount, total_ttc, tva_rate FROM sales WHERE synced_from_client_id = 'off-tax-snapshot'"
    ).get();
    expect(sale).toMatchObject({ subtotal_ht: 8.700, tva_amount: 1.300, total_ttc: 10.000, tva_rate: 0.13 });
    const item: any = getDb().prepare(`
      SELECT si.tax_total, si.tax_breakdown_json
      FROM sale_items si JOIN sales s ON s.id = si.sale_id
      WHERE s.synced_from_client_id = 'off-tax-snapshot'
    `).get();
    expect(item.tax_total).toBe(1.300);
    expect(JSON.parse(item.tax_breakdown_json)[0].rate).toBe(13);
  });

  it('Y-04b closes a register from an offline close operation', async () => {
    seed();
    const sessionId = await openSession();
    const close = await flush({
      temp_client_id: 'off-close',
      action_type: 'REGISTER_CLOSE',
      payload: {
        session_id: sessionId,
        counted_cash: 10,
        notes: 'Clôture hors-ligne',
        date: now()
      }
    });
    expect(close.body.failed).toHaveLength(0);
    expect(close.body.reconciled).toHaveLength(1);
    expect(close.body.reconciled[0].status).toBe('SYNCED');
    expect(close.body.reconciled[0].expected_cash).toBe(0);
    expect(close.body.reconciled[0].difference).toBe(10);

    const session: any = getDb().prepare('SELECT status, counted_cash, expected_cash, difference FROM register_sessions WHERE id = ?').get(sessionId);
    expect(session).toMatchObject({ status: 'CLOSED', counted_cash: 10, expected_cash: 0, difference: 10 });

    const audit: any = getDb()
      .prepare("SELECT actor_name, entity_id FROM audit_log WHERE action = 'REGISTER_SESSION_CLOSED'")
      .get();
    expect(audit).toMatchObject({ actor_name: 'Test Admin', entity_id: sessionId });

    const duplicate = await flush({
      temp_client_id: 'off-close',
      action_type: 'REGISTER_CLOSE',
      payload: { session_id: sessionId, counted_cash: 10, date: now() }
    });
    expect(duplicate.body.failed).toHaveLength(0);
    expect(duplicate.body.reconciled[0].already_closed).toBe(true);
  });

  it('Y-04 attributes a late sale to its closed session and reconciles the Z', async () => {
    seed();
    const sessionId = await openSession();
    const close = await request(app).post('/api/register/close').send({ session_id: sessionId, counted_cash: 10 });
    expect(close.status).toBe(200);
    expect(close.body.expected_cash).toBe(0);

    const res = await flush(saleOp('off-late', {
      session_id: sessionId,
      items: [{ product_id: 'p', quantity: 1, unit_price: 10 }],
      cash_paid: 10
    }));
    expect(res.body.failed).toHaveLength(0);

    const sale: any = getDb().prepare("SELECT session_id FROM sales WHERE synced_from_client_id = 'off-late'").get();
    expect(sale.session_id).toBe(sessionId);

    const session: any = getDb().prepare('SELECT expected_cash, counted_cash, difference, notes FROM register_sessions WHERE id = ?').get(sessionId);
    expect(session.expected_cash).toBe(10);
    expect(session.counted_cash).toBe(10);
    expect(session.difference).toBe(0);
    expect(session.notes).toContain('Vente');

    const adjustment: any = getDb()
      .prepare('SELECT sale_id, amount, reason FROM register_session_adjustments WHERE session_id = ?')
      .get(sessionId);
    expect(adjustment.amount).toBe(10);
    expect(adjustment.reason).toBe('LATE_SYNC_SALE');
  });

  it('Y-05 requires a reason for a container correction and marks it', async () => {
    seed();
    const online = await request(app).post('/api/containers/transactions').send({
      customer_id: 'c', container_type_id: 'ct', action: 'GIVE', quantity: 2
    });
    expect(online.status).toBe(201);

    const rejected = await request(app).post('/api/containers/transactions').send({
      customer_id: 'c', container_type_id: 'ct', action: 'RETURN', quantity: 5, correction: true
    });
    expect(rejected.status).toBe(400);
    expect(rejected.body.error).toContain('reason');

    const accepted = await request(app).post('/api/containers/transactions').send({
      customer_id: 'c', container_type_id: 'ct', action: 'RETURN', quantity: 5, correction: true,
      notes: 'Retours non enregistrés', client_request_id: 'cont-corr-1'
    });
    expect(accepted.status).toBe(201);
    const row: any = getDb().prepare("SELECT notes FROM container_transactions WHERE action='RETURN'").get();
    expect(row.notes).toContain('[CORRECTION]');

    // Same key replays instead of applying twice.
    const replay = await request(app).post('/api/containers/transactions').send({
      customer_id: 'c', container_type_id: 'ct', action: 'RETURN', quantity: 5, correction: true,
      notes: 'Retours non enregistrés', client_request_id: 'cont-corr-1'
    });
    expect(replay.status).toBe(201);
    expect(replay.body.transaction_id).toBe(accepted.body.transaction_id);
    const rows: any = getDb().prepare("SELECT COUNT(*) c FROM container_transactions WHERE action='RETURN'").get();
    expect(rows.c).toBe(1);
  });

  it('Y-06 rejects a stale offline price edit', async () => {
    seed();
    const db = getDb();
    db.prepare("UPDATE products SET retail_price = 12 WHERE id='p'").run();

    const stale = await flush({
      temp_client_id: 'price-stale',
      action_type: 'PRICE_STOCK_EDIT',
      payload: { product_id: 'p', retail_price: 10, base_retail_price: 10, stock_delta: 1, date: now() }
    });
    expect(stale.body.failed).toHaveLength(1);
    expect(stale.body.failed[0].reason).toContain('Édition obsolète');
    expect((db.prepare("SELECT retail_price FROM products WHERE id='p'").get() as any).retail_price).toBe(12);

    const fresh = await flush({
      temp_client_id: 'price-fresh',
      action_type: 'PRICE_STOCK_EDIT',
      payload: { product_id: 'p', retail_price: 11, base_retail_price: 12, stock_delta: 0, date: now() }
    });
    expect(fresh.body.failed).toHaveLength(0);
    expect((db.prepare("SELECT retail_price FROM products WHERE id='p'").get() as any).retail_price).toBe(11);
  });

  it('rejects offline price/stock edits from a cashier session', async () => {
    seed();
    await request(app)
      .post('/api/auth/setup')
      .send({ pin: '9999', password: 'masterPass123' });
    const login = await unauthenticatedRequest(app)
      .post('/api/auth/session')
      .send({ pin: '0000', cashier_id: 'cash1' });
    expect(login.status).toBe(200);
    const token = login.body.token as string;

    const res = await unauthenticatedRequest(app)
      .post('/api/sync/flush')
      .set('Authorization', `Bearer ${token}`)
      .send({
        operations: [{
          temp_client_id: 'price-cashier',
          action_type: 'PRICE_STOCK_EDIT',
          payload: { product_id: 'p', retail_price: 1, base_retail_price: 10, stock_delta: 0, date: now() }
        }]
      });
    expect(res.status).toBe(200);
    expect(res.body.failed).toHaveLength(1);
    expect(res.body.failed[0].reason).toContain('réservée à l’administrateur');
    expect((getDb().prepare("SELECT retail_price FROM products WHERE id='p'").get() as any).retail_price).toBe(10);
  });

  it('Y-07 rejects future movement and container dates', async () => {
    seed();
    const sessionId = await openSession();
    const movement = await flush({
      temp_client_id: 'mov-future',
      action_type: 'CASH_MOVEMENT',
      payload: { session_id: sessionId, type: 'CASH_IN', amount: 5, reason: 'x', date: '2099-01-01T00:00:00.000Z' }
    });
    expect(movement.body.failed).toHaveLength(1);
    expect(movement.body.failed[0].reason).toContain('futur');

    const container = await flush({
      temp_client_id: 'cont-future',
      action_type: 'CONTAINER_TRANSACTION',
      payload: { customer_id: 'c', container_type_id: 'ct', action: 'GIVE', quantity: 1, date: '2099-01-01T00:00:00.000Z' }
    });
    expect(container.body.failed).toHaveLength(1);
    expect(container.body.failed[0].reason).toContain('futur');
  });

  it('Y-08 rejects absurd quantities and duplicate paper numbers', async () => {
    seed();
    const sessionId = await openSession();

    const huge = await flush(saleOp('off-huge', {
      session_id: sessionId,
      items: [{ product_id: 'p', quantity: 2_000_000, unit_price: 0 }],
      cash_paid: 0
    }));
    expect(huge.body.failed).toHaveLength(1);
    expect((getDb().prepare("SELECT stock_quantity FROM products WHERE id='p'").get() as any).stock_quantity).toBe(100);

    await request(app).post('/api/sales').send({
      session_id: sessionId,
      customer_id: 'c',
      items: [{ product_id: 'p', quantity: 1, unit_price: 10 }],
      cash_paid: 0,
      check_paid: 10,
      check_number: 'CHQ-DUP-1',
      check_bank: 'BIAT'
    });
    const dup = await flush(saleOp('off-dup', {
      session_id: sessionId,
      customer_id: 'c',
      items: [{ product_id: 'p', quantity: 1, unit_price: 10 }],
      cash_paid: 0,
      check_paid: 10,
      check_number: 'CHQ-DUP-1',
      check_bank: 'BIAT'
    }));
    expect(dup.body.failed).toHaveLength(1);
    expect(dup.body.failed[0].reason).toContain('déjà enregistré');
  });

  it('Y-10 keeps the device receipt number and the cheque receivable on sync', async () => {
    seed();
    const sessionId = await openSession();
    const day = businessDateISO().replace(/-/g, '');
    const receipt = `REC-QW12ER-${day}-0003`;

    const res = await flush(saleOp('off-device-receipt', {
      session_id: sessionId,
      customer_id: 'c',
      items: [{ product_id: 'p', quantity: 1, unit_price: 10 }],
      cash_paid: 0,
      check_paid: 10,
      check_number: 'CHQ-DEV-1',
      check_bank: 'BIAT',
      device_id: 'QW12ER',
      receipt_number: receipt
    }));
    expect(res.body.failed).toHaveLength(0);
    expect(res.body.reconciled[0].receipt_number).toBe(receipt);

    const sale: any = getDb().prepare('SELECT id, receipt_number FROM sales WHERE receipt_number = ?').get(receipt);
    expect(sale).toBeTruthy();
    const ticket: any = getDb().prepare('SELECT total_amount, remaining_amount FROM customer_debt_tickets WHERE sale_id = ?').get(sale.id);
    expect(ticket).toMatchObject({ total_amount: 10, remaining_amount: 10 });
    const paper: any = getDb().prepare('SELECT debt_ticket_id FROM commercial_paper WHERE sale_id = ?').get(sale.id);
    expect(paper.debt_ticket_id).toBeTruthy();
  });

  it('golden matrix: the same cart has identical totals, tax and stock online and offline', async () => {
    seed();
    const sessionId = await openSession();
    const cart = [{ product_id: 'p', quantity: 2, unit_price: 10 }];

    const online = await request(app).post('/api/sales').send({
      session_id: sessionId,
      items: cart,
      cash_paid: 20,
      client_request_id: 'golden-online'
    });
    expect(online.status).toBe(201);
    expect(online.body.total_ttc).toBe(20);

    const offline = await flush(saleOp('golden-offline', {
      session_id: sessionId,
      items: cart,
      cash_paid: 20
    }));
    expect(offline.body.failed).toHaveLength(0);

    const onlineRow: any = getDb().prepare('SELECT * FROM sales WHERE id = ?').get(online.body.sale_id);
    const offlineRow: any = getDb().prepare("SELECT * FROM sales WHERE synced_from_client_id = 'golden-offline'").get();
    expect(offlineRow.total_ttc).toBe(onlineRow.total_ttc);
    expect(offlineRow.subtotal_ht).toBe(onlineRow.subtotal_ht);
    expect(offlineRow.tva_amount).toBe(onlineRow.tva_amount);
    expect(offlineRow.tax_breakdown_json).toBe(onlineRow.tax_breakdown_json);
    expect((getDb().prepare("SELECT stock_quantity FROM products WHERE id='p'").get() as any).stock_quantity).toBe(96);
  });
});

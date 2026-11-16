import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, resetTestDb, getDb } from '../../tests/testApp.js';

/**
 * Phase 4 hardening (docs/audit-2026-11-15/40_DEBT_WALLET.md):
 * D-01 wallet top-up idempotency, D-02 payment dates, D-03/D-04 supplier
 * instrument atomicity and duplicate numbers.
 */

function seed() {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO customers (id, name, type, wallet_balance, created_at, updated_at)
    VALUES ('c1', 'Client', 'RETAIL', 0, ?, ?)
  `).run(now, now);
  db.prepare(`INSERT INTO suppliers (id, name, created_at, updated_at) VALUES ('s1', 'Fournisseur', ?, ?)`).run(now, now);
  db.prepare(`
    INSERT INTO supplier_debt_tickets (id, ticket_number, supplier_id, purchase_id, date, total_amount, remaining_amount, status, created_at, updated_at)
    VALUES ('st1', 'ST-1', 's1', NULL, '2026-08-01T10:00:00.000Z', 10, 10, 'UNPAID', ?, ?),
           ('st2', 'ST-2', 's1', NULL, '2026-08-02T10:00:00.000Z', 10, 10, 'UNPAID', ?, ?)
  `).run(now, now, now, now);
  return db;
}

describe('Debt and wallet hardening (Phase 4)', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('D-01 replays a wallet top-up with the same client_request_id', async () => {
    const db = seed();
    const body = { amount: 10, client_request_id: 'topup-key-1' };

    const first = await request(app).post('/api/customers/c1/wallet/top-up').send(body);
    const second = await request(app).post('/api/customers/c1/wallet/top-up').send(body);

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body.transaction_id).toBe(first.body.transaction_id);
    expect(second.body.new_wallet_balance).toBe(10);

    const wallet: any = db.prepare("SELECT wallet_balance FROM customers WHERE id='c1'").get();
    expect(wallet.wallet_balance).toBe(10);
    const rows: any = db.prepare("SELECT COUNT(*) c FROM customer_wallet_transactions WHERE type='TOP_UP'").get();
    expect(rows.c).toBe(1);
  });

  it('D-01 still credits two distinct top-ups', async () => {
    const db = seed();
    await request(app).post('/api/customers/c1/wallet/top-up').send({ amount: 10, client_request_id: 'topup-key-a' });
    await request(app).post('/api/customers/c1/wallet/top-up').send({ amount: 10, client_request_id: 'topup-key-b' });
    const wallet: any = db.prepare("SELECT wallet_balance FROM customers WHERE id='c1'").get();
    expect(wallet.wallet_balance).toBe(20);
  });

  it('D-02 rejects future and invalid dates on payments and top-ups', async () => {
    seed();
    const future = await request(app).post('/api/customers/c1/payments')
      .send({ amount: 1, payment_method: 'Cash', date: '2099-05-05T10:00:00.000Z' });
    expect(future.status).toBe(400);
    expect(future.body.error).toContain('futur');

    const invalid = await request(app).post('/api/customers/c1/wallet/top-up')
      .send({ amount: 1, date: 'not-a-date' });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error).toContain('date valide');

    const supplierFuture = await request(app).post('/api/suppliers/s1/payments')
      .send({ amount: 1, payment_method: 'Cash', date: '2099-01-01T00:00:00.000Z' });
    expect(supplierFuture.status).toBe(400);
    expect(supplierFuture.body.error).toContain('futur');

    const backdated = await request(app).post('/api/customers/c1/payments')
      .send({ amount: 1, payment_method: 'Cash', date: '2026-08-01T10:00:00.000Z' });
    expect(backdated.status).toBe(200);
    const stored: any = getDb().prepare("SELECT date FROM customer_payments WHERE amount=1").get();
    expect(stored.date).toBe('2026-08-01T10:00:00.000Z');
  });

  it('D-03/D-04 record the supplier instrument atomically and reject duplicates', async () => {
    const db = seed();

    const first = await request(app).post('/api/suppliers/s1/payments').send({
      amount: 10,
      payment_method: 'Cheque',
      paper_number: 'CHQ-SUP-1',
      bank_name: 'BIAT',
      due_date: '2026-12-01T00:00:00.000Z'
    });
    expect(first.status).toBe(200);

    const paper: any = db.prepare("SELECT * FROM commercial_paper WHERE paper_number='CHQ-SUP-1'").get();
    expect(paper).toBeDefined();
    expect(paper.direction).toBe('ISSUED');
    expect(paper.type).toBe('CHEQUE');
    expect(paper.amount).toBe(10);

    // Reusing the number on a second payment must fail and roll the payment back.
    const duplicate = await request(app).post('/api/suppliers/s1/payments').send({
      amount: 10,
      payment_method: 'Cheque',
      paper_number: 'CHQ-SUP-1',
      bank_name: 'BIAT',
      due_date: '2026-12-01T00:00:00.000Z'
    });
    expect(duplicate.status).toBe(400);
    expect(duplicate.body.error).toContain('déjà enregistré');

    const payments: any = db.prepare('SELECT COUNT(*) c FROM supplier_payments').get();
    expect(payments.c).toBe(1);
    const ticket2: any = db.prepare("SELECT remaining_amount, status FROM supplier_debt_tickets WHERE id='st2'").get();
    expect(ticket2.remaining_amount).toBe(10);
    expect(ticket2.status).toBe('UNPAID');
    const papers: any = db.prepare("SELECT COUNT(*) c FROM commercial_paper WHERE paper_number='CHQ-SUP-1'").get();
    expect(papers.c).toBe(1);
  });

  it('D-04 rejects a duplicate traite number on the supplier path too', async () => {
    const db = seed();
    await request(app).post('/api/suppliers/s1/payments').send({
      amount: 10, payment_method: 'Traite', paper_number: 'TRT-SUP-1', bank_name: 'BIAT', due_date: '2026-12-01T00:00:00.000Z'
    });
    const dup = await request(app).post('/api/suppliers/s1/payments').send({
      amount: 10, payment_method: 'Traite', paper_number: 'TRT-SUP-1', bank_name: 'BIAT', due_date: '2026-12-01T00:00:00.000Z'
    });
    expect(dup.status).toBe(400);
    const papers: any = db.prepare("SELECT COUNT(*) c FROM commercial_paper WHERE paper_number='TRT-SUP-1'").get();
    expect(papers.c).toBe(1);
  });
});

import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, resetTestDb, getDb, unauthenticatedRequest } from '../../tests/testApp.js';

/**
 * Phase 3 hardening (docs/audit-2026-11-15/30_REGISTER.md):
 * G-01 blind count, G-02 drawer-expense history, G-03 date bounds,
 * G-04 transactional close.
 */

async function openSession(counter = 'Countertop', opening = 100) {
  const res = await request(app).post('/api/register/open').send({ counter_name: counter, opening_cash: opening });
  expect(res.status).toBe(201);
  return res.body.id as string;
}

describe('Register cash hardening (Phase 3)', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('G-01 hides expected cash and its components from every open-session payload', async () => {
    const sessionId = await openSession();

    const current = await request(app).get('/api/register/current');
    expect(current.status).toBe(200);
    expect(current.body.expected_cash).toBeUndefined();
    expect(current.body.active_session.expected_cash).toBeUndefined();
    expect(current.body.active_session.cash_sales).toBeUndefined();
    expect(current.body.active_session.cash_in).toBeUndefined();
    expect(current.body.active_session.opening_cash).toBe(100);

    const active = await request(app).get('/api/register/active');
    expect(active.body.expected_cash).toBeUndefined();
    expect(active.body.cash_sales).toBeUndefined();

    const openSessions = await request(app).get('/api/register/open-sessions');
    expect(openSessions.body[0].expected_cash).toBeUndefined();
    expect(openSessions.body[0].cash_sales).toBeUndefined();

    const detail = await request(app).get(`/api/register/sessions/${sessionId}`);
    expect(detail.body.expected_cash).toBeUndefined();
    expect(detail.body.live_cash_breakdown.expected_cash).toBeUndefined();
    expect(detail.body.live_cash_breakdown.cash_sales).toBeUndefined();
    expect(detail.body.live_cash_breakdown.cash_refunds).toBeUndefined();
    expect(detail.body.live_cash_breakdown.cash_in).toBeUndefined();
    expect(detail.body.live_cash_breakdown.cash_out).toBeUndefined();
    expect(detail.body.session.expected_cash).toBeUndefined();
    // The opening float is known to the cashier; everything else is hidden.
    expect(detail.body.live_cash_breakdown.opening_cash).toBe(100);
    expect(detail.body.movements).toEqual([]);
    expect(detail.body.sales.every((sale: any) => sale.cash_paid === undefined)).toBe(true);

    // The interim X is available to the cashier before the count. It must not
    // expose cash sales, per-tender cash or per-cashier cash totals.
    const sale = await request(app).post('/api/sales').send({
      session_id: sessionId,
      items: [{ is_quick_add: 1, quick_add_name: 'Article test', quantity: 1, unit_price: 100 }],
      cash_paid: 100,
      cash_tendered: 100
    });
    expect(sale.status).toBe(201);

    // Interim X stays available but hides every cash component (any role).
    const blindX = await request(app).get(`/api/register/sessions/${sessionId}/report-x`);
    expect(blindX.status).toBe(200);
    expect(blindX.body.blind).toBe(true);
    expect(blindX.body.cash_breakdown.expected_cash).toBeUndefined();
    expect(blindX.body.cash_breakdown.cash_sales).toBeUndefined();
    expect(blindX.body.payments.cash_paid).toBeUndefined();
    expect(blindX.body.cashiers.every((c: any) => c.cash_paid === undefined)).toBe(true);
    expect(blindX.body.movements).toEqual([]);

    const reportX = await request(app).get(`/api/register/sessions/${sessionId}/report-x`);
    expect(reportX.status).toBe(200);
    expect(reportX.body.cash_breakdown.opening_cash).toBe(100);
    expect(reportX.body.cash_breakdown.expected_cash).toBeUndefined();

    const list = await request(app).get('/api/register/sessions');
    const row = list.body.find((s: any) => s.id === sessionId);
    expect(row.expected_cash).toBeUndefined();

    const movement = await request(app).post('/api/register/movement').send({
      session_id: sessionId, type: 'CASH_IN', amount: 5, reason: 'Float'
    });
    expect(movement.status).toBe(201);
    expect(movement.body.live_cash_status.expected_cash).toBeUndefined();
    expect(movement.body.live_cash_status.cash_in).toBeUndefined();
  });

  it('G-01 reveals expected cash and the variance only at close', async () => {
    const sessionId = await openSession('Countertop', 100);
    await request(app).post('/api/register/movement').send({
      session_id: sessionId, type: 'CASH_IN', amount: 20, reason: 'Float'
    });

    const close = await request(app).post('/api/register/close').send({
      session_id: sessionId, counted_cash: 115
    });
    expect(close.status).toBe(200);
    expect(close.body.expected_cash).toBe(120);
    expect(close.body.difference).toBe(-5);
    expect(close.body.audit_breakdown.expected_cash).toBe(120);

    const detail = await request(app).get(`/api/register/sessions/${sessionId}`);
    expect(detail.body.expected_cash).toBe(120);
    expect(detail.body.live_cash_breakdown.expected_cash).toBe(120);
  });

  it('returns the frozen VAT rate breakdown in the Z close', async () => {
    const sessionId = await openSession('Countertop', 0);
    const sale = await request(app).post('/api/sales').send({
      session_id: sessionId,
      items: [{ is_quick_add: 1, quick_add_name: 'Article test', quantity: 1, unit_price: 100 }],
      cash_paid: 100,
      cash_tendered: 100
    });
    expect(sale.status).toBe(201);

    const close = await request(app).post('/api/register/close').send({
      session_id: sessionId,
      counted_cash: 100
    });
    expect(close.status).toBe(200);
    expect(close.body.tax_summary.rates).toHaveLength(1);
    expect(close.body.tax_summary.rates[0].rate).toBe(19);
    expect(close.body.tax_summary.subtotal_ht).toBe(84.034);
    expect(close.body.tax_summary.tva_amount).toBe(15.966);
    expect(close.body.tax_summary.total_ttc).toBe(100);
  });

  it('G-02 refuses to delete a drawer expense whose session is closed', async () => {
    const sessionId = await openSession();

    const expense = await request(app).post('/api/accounting/expenses').send({
      category: 'Fuel', amount: 15, payment_source: 'REGISTER_CASH', session_id: sessionId
    });
    expect(expense.status).toBe(201);

    // While the session is open the correction is allowed and removes the movement.
    const openDelete = await request(app).delete(`/api/accounting/expenses/${expense.body.id}`);
    expect(openDelete.status).toBe(200);
    expect(getDb().prepare('SELECT COUNT(*) c FROM register_cash_movements WHERE expense_id = ?').get(expense.body.id)).toEqual({ c: 0 });

    const expense2 = await request(app).post('/api/accounting/expenses').send({
      category: 'Fuel', amount: 15, payment_source: 'REGISTER_CASH', session_id: sessionId
    });
    expect(expense2.status).toBe(201);

    const close = await request(app).post('/api/register/close').send({ session_id: sessionId, counted_cash: 80 });
    expect(close.status).toBe(200);

    const closedDelete = await request(app).delete(`/api/accounting/expenses/${expense2.body.id}`);
    expect(closedDelete.status).toBe(400);
    expect(closedDelete.body.error).toContain('session clôturée');
    // The movement and the expense remain part of the closed record.
    expect(getDb().prepare('SELECT COUNT(*) c FROM register_cash_movements WHERE expense_id = ?').get(expense2.body.id)).toEqual({ c: 1 });
  });

  it('G-03 rejects future and pre-session expense dates', async () => {
    const sessionId = await openSession();

    const future = await request(app).post('/api/accounting/expenses').send({
      category: 'Rent', amount: 50, payment_source: 'REGISTER_CASH', session_id: sessionId,
      date: '2099-06-01T10:00:00.000Z'
    });
    expect(future.status).toBe(400);
    expect(future.body.error).toContain('futur');

    const beforeSession = await request(app).post('/api/accounting/expenses').send({
      category: 'Rent', amount: 50, payment_source: 'REGISTER_CASH', session_id: sessionId,
      date: '2000-01-01T10:00:00.000Z'
    });
    expect(beforeSession.status).toBe(400);
    expect(beforeSession.body.error).toContain('ouverture de la session');

    const invalid = await request(app).post('/api/accounting/expenses').send({
      category: 'Rent', amount: 50, payment_source: 'REGISTER_CASH', session_id: sessionId,
      date: 'not-a-date'
    });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error).toContain('invalide');
  });

  it('G-03 rejects future, pre-session and invalid movement dates', async () => {
    const sessionId = await openSession();

    const future = await request(app).post('/api/register/movement').send({
      session_id: sessionId, type: 'CASH_IN', amount: 5, reason: 'x', date: '2099-01-01T00:00:00.000Z'
    });
    expect(future.status).toBe(400);
    expect(future.body.error).toContain('futur');

    const before = await request(app).post('/api/register/movement').send({
      session_id: sessionId, type: 'CASH_IN', amount: 5, reason: 'x', date: '2000-01-01T00:00:00.000Z'
    });
    expect(before.status).toBe(400);
    expect(before.body.error).toContain('ouverture de la session');

    const invalid = await request(app).post('/api/register/movement').send({
      session_id: sessionId, type: 'CASH_IN', amount: 5, reason: 'x', date: 'not-a-date'
    });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error).toContain('invalide');

    const ok = await request(app).post('/api/register/movement').send({
      session_id: sessionId, type: 'CASH_IN', amount: 5, reason: 'x', date: new Date().toISOString()
    });
    expect(ok.status).toBe(201);
  });

  it('G-04 keeps close one-shot and consistent with the final state', async () => {
    const sessionId = await openSession('Countertop', 50);
    await request(app).post('/api/register/movement').send({
      session_id: sessionId, type: 'CASH_OUT', amount: 10, reason: 'Supplies'
    });

    const first = await request(app).post('/api/register/close').send({ session_id: sessionId, counted_cash: 40 });
    expect(first.status).toBe(200);
    expect(first.body.expected_cash).toBe(40);
    expect(first.body.status).toBe('CLOSED');

    const second = await request(app).post('/api/register/close').send({ session_id: sessionId, counted_cash: 40 });
    expect(second.status).toBe(400);

    const stored: any = getDb().prepare('SELECT expected_cash, counted_cash, difference FROM register_sessions WHERE id = ?').get(sessionId);
    expect(stored.expected_cash).toBe(40);
    expect(stored.counted_cash).toBe(40);
    expect(stored.difference).toBe(0);
  });
});

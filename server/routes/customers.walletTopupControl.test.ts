import { beforeEach, describe, expect, it } from 'vitest';
import { app, request, resetTestDb, getDb, unauthenticatedRequest } from '../../tests/testApp.js';

/**
 * T6 (audit fix 2026-12, owner decision D4): a cashier top-up by card/transfer
 * is proof-less store credit, so it is off unless wallet_topup_card_enabled
 * is on, and then needs a reference plus a single-use manager grant
 * (WALLET_TOPUP) bound to customer/amount/method/reference/request.
 * Cash top-ups keep their existing behaviour (POS cash reaches the drawer).
 */

let setupDone = false;
async function loginCashier(name: string, pin: string, role = 'CASHIER') {
  if (!setupDone) {
    const setup = await unauthenticatedRequest(app).post('/api/auth/setup')
      .send({ pin: '9999', password: 'masterPass123' });
    expect(setup.status).toBe(200);
    setupDone = true;
  }
  const created = await request(app).post('/api/cashiers').send({ name, pin, role });
  expect(created.status).toBe(201);
  const login = await unauthenticatedRequest(app).post('/api/auth/session')
    .send({ pin, cashier_id: created.body.id });
  expect(login.status).toBe(200);
  return { id: created.body.id as string, token: login.body.token as string };
}

async function openSession() {
  const res = await request(app).post('/api/register/open')
    .send({ counter_name: 'Countertop', opening_cash: 100 });
  expect(res.status).toBe(201);
  return res.body.id as string;
}

const topUpAs = (token: string, customerId: string, body: any) =>
  unauthenticatedRequest(app).post(`/api/customers/${customerId}/wallet/top-up`)
    .set('Authorization', `Bearer ${token}`).send(body);

const approveAs = (token: string, secret: string, entityHash: string) =>
  unauthenticatedRequest(app).post('/api/auth/approve').set('Authorization', `Bearer ${token}`)
    .send({ secret, scope: 'WALLET_TOPUP', entity_hash: entityHash });

function walletBalance(customerId: string): number {
  const row: any = getDb().prepare('SELECT wallet_balance FROM customers WHERE id = ?').get(customerId);
  return Number(row.wallet_balance);
}

async function seedWorld() {
  const customer = await request(app).post('/api/customers').send({ name: 'Client Recharge' });
  expect(customer.status).toBe(201);
  const cashier = await loginCashier('Caissier', '4321');
  const manager = await loginCashier('Manager', '7777', 'MANAGER');
  const sessionId = await openSession();
  return { customerId: customer.body.id as string, cashier, manager, sessionId };
}

const cardTopUp = (sessionId: string, extra: any = {}) => ({
  amount: 500,
  payment_method: 'CARD',
  channel: 'POS',
  session_id: sessionId,
  reference: 'CB-2026-001',
  client_request_id: 'topup-card-1',
  ...extra
});

describe('wallet top-up non-cash control (T6)', () => {
  beforeEach(() => {
    resetTestDb();
    setupDone = false;
  });

  it('rejects a cashier card top-up while the setting is off (default)', async () => {
    const w = await seedWorld();
    const res = await topUpAs(w.cashier.token, w.customerId, cardTopUp(w.sessionId));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('WALLET_TOPUP_NONCASH_DISABLED');
    expect(walletBalance(w.customerId)).toBe(0);
  });

  it('requires a reference, then a manager grant, when the setting is on', async () => {
    const w = await seedWorld();
    await request(app).put('/api/settings').send({ wallet_topup_card_enabled: '1' });

    const noRef = await topUpAs(w.cashier.token, w.customerId, cardTopUp(w.sessionId, { reference: '' }));
    expect(noRef.status).toBe(400);
    expect(noRef.body.code).toBe('REFERENCE_REQUIRED');

    const noGrant = await topUpAs(w.cashier.token, w.customerId, cardTopUp(w.sessionId));
    expect(noGrant.status).toBe(403);
    expect(noGrant.body.code).toBe('APPROVAL_REQUIRED');
    expect(noGrant.body.entity_hash).toBeTruthy();
    expect(walletBalance(w.customerId)).toBe(0);

    const grant = await approveAs(w.cashier.token, '7777', noGrant.body.entity_hash);
    expect(grant.status).toBe(200);

    const accepted = await topUpAs(w.cashier.token, w.customerId, cardTopUp(w.sessionId, {
      approval_token: grant.body.approval_token
    }));
    expect(accepted.status).toBe(201);
    expect(accepted.body.payment_method).toBe('CARD');
    expect(accepted.body.reference).toBe('CB-2026-001');
    expect(walletBalance(w.customerId)).toBe(500);

    const tx: any = getDb().prepare(
      'SELECT payment_method, reference FROM customer_wallet_transactions WHERE id = ?'
    ).get(accepted.body.transaction_id);
    expect(tx).toMatchObject({ payment_method: 'CARD', reference: 'CB-2026-001' });

    // Replay: same stored response, no second credit, grant not reconsumed.
    const replay = await topUpAs(w.cashier.token, w.customerId, cardTopUp(w.sessionId, {
      approval_token: grant.body.approval_token
    }));
    expect(replay.status).toBe(201);
    expect(replay.body.transaction_id).toBe(accepted.body.transaction_id);
    expect(walletBalance(w.customerId)).toBe(500);
  });

  it('binds the grant to amount/method/reference and conflicts on a reused request id with a changed payload', async () => {
    const w = await seedWorld();
    await request(app).put('/api/settings').send({ wallet_topup_card_enabled: '1' });

    const denied = await topUpAs(w.cashier.token, w.customerId, cardTopUp(w.sessionId));
    expect(denied.status).toBe(403);
    const grant = await approveAs(w.cashier.token, '7777', denied.body.entity_hash);
    expect(grant.status).toBe(200);

    const wrongAmount = await topUpAs(w.cashier.token, w.customerId, cardTopUp(w.sessionId, {
      amount: 501,
      approval_token: grant.body.approval_token
    }));
    expect(wrongAmount.status).toBe(403);
    expect(walletBalance(w.customerId)).toBe(0);

    const accepted = await topUpAs(w.cashier.token, w.customerId, cardTopUp(w.sessionId, {
      approval_token: grant.body.approval_token
    }));
    expect(accepted.status).toBe(201);

    const conflict = await topUpAs(w.cashier.token, w.customerId, cardTopUp(w.sessionId, {
      amount: 600,
      approval_token: grant.body.approval_token
    }));
    expect(conflict.status).toBe(409);
    expect(walletBalance(w.customerId)).toBe(500);
  });

  it('keeps POS cash top-ups unchanged and in the drawer', async () => {
    const w = await seedWorld();
    const res = await topUpAs(w.cashier.token, w.customerId, {
      amount: 50, payment_method: 'CASH', channel: 'POS', session_id: w.sessionId,
      client_request_id: 'topup-cash-1'
    });
    expect(res.status).toBe(201);
    expect(res.body.cash_movement_id).toBeTruthy();
    expect(walletBalance(w.customerId)).toBe(50);
    const movement: any = getDb().prepare(`
      SELECT type, amount FROM register_cash_movements WHERE source_type = 'WALLET_TOP_UP' AND source_id = ?
    `).get(res.body.transaction_id);
    expect(movement).toMatchObject({ type: 'CASH_IN', amount: 50 });
  });

  it('lets an admin record a POS card top-up with a reference when enabled, but not when disabled', async () => {
    const w = await seedWorld();
    const disabled = await request(app).post(`/api/customers/${w.customerId}/wallet/top-up`)
      .send(cardTopUp(w.sessionId, { client_request_id: 'topup-admin-off' }));
    expect(disabled.status).toBe(403);
    expect(disabled.body.code).toBe('WALLET_TOPUP_NONCASH_DISABLED');

    await request(app).put('/api/settings').send({ wallet_topup_card_enabled: '1' });
    const enabled = await request(app).post(`/api/customers/${w.customerId}/wallet/top-up`)
      .send(cardTopUp(w.sessionId, { client_request_id: 'topup-admin-on' }));
    expect(enabled.status).toBe(201);
    expect(walletBalance(w.customerId)).toBe(500);
  });

  it('requires a reference for back-office non-cash top-ups by a manager, with no grant and no setting needed', async () => {
    const w = await seedWorld();
    const noRef = await topUpAs(w.manager.token, w.customerId, {
      amount: 25, payment_method: 'TRANSFER', channel: 'BACKOFFICE', reference: ''
    });
    expect(noRef.status).toBe(400);
    expect(noRef.body.code).toBe('REFERENCE_REQUIRED');

    const ok = await topUpAs(w.manager.token, w.customerId, {
      amount: 25, payment_method: 'TRANSFER', channel: 'BACKOFFICE', reference: 'VIR-2026-9',
      client_request_id: 'topup-manager-bo'
    });
    expect(ok.status).toBe(201);
    expect(walletBalance(w.customerId)).toBe(25);
  });

  it('gates cashier back-office non-cash top-ups behind the setting and grant too', async () => {
    const w = await seedWorld();
    const body = {
      amount: 25, payment_method: 'CARD', channel: 'BACKOFFICE', reference: 'CB-BO-1',
      client_request_id: 'topup-cashier-bo'
    };
    const off = await topUpAs(w.cashier.token, w.customerId, body);
    expect(off.status).toBe(403);
    expect(off.body.code).toBe('WALLET_TOPUP_NONCASH_DISABLED');

    await request(app).put('/api/settings').send({ wallet_topup_card_enabled: '1' });
    const denied = await topUpAs(w.cashier.token, w.customerId, body);
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('APPROVAL_REQUIRED');
    expect(walletBalance(w.customerId)).toBe(0);
  });
});

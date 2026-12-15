import { beforeEach, describe, expect, it } from 'vitest';
import { app, request, resetTestDb, getDb, unauthenticatedRequest } from '../../tests/testApp.js';

/**
 * T4 (audit fix 2026-12, owner decision D3): a cashier cash-out needs a
 * single-use manager grant (scope CASH_OUT) when it plus their earlier
 * unapproved cash-outs in the session exceeds cash_out_approval_threshold
 * (default 100.000 DT). The drawer content never changes the answer — an
 * overdrawn expected cash is flagged for managers, never revealed to cashiers.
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

async function openSession(openingCash = 1000) {
  const res = await request(app).post('/api/register/open')
    .send({ counter_name: 'Countertop', opening_cash: openingCash });
  expect(res.status).toBe(201);
  return res.body.id as string;
}

const moveAs = (token: string, body: any) =>
  unauthenticatedRequest(app).post('/api/register/movement').set('Authorization', `Bearer ${token}`).send(body);

const approveAs = (token: string, secret: string, entityHash: string) =>
  unauthenticatedRequest(app).post('/api/auth/approve').set('Authorization', `Bearer ${token}`)
    .send({ secret, scope: 'CASH_OUT', entity_hash: entityHash });

function movements(sessionId: string): any[] {
  return getDb().prepare('SELECT * FROM register_cash_movements WHERE session_id = ? ORDER BY created_at, rowid').all(sessionId) as any[];
}

describe('cash-out approval threshold (T4)', () => {
  beforeEach(() => {
    resetTestDb();
    setupDone = false;
  });

  it('allows a cashier cash-out below the threshold without a grant', async () => {
    const cashier = await loginCashier('Caissier', '4321');
    const sessionId = await openSession();
    const res = await moveAs(cashier.token, {
      session_id: sessionId, type: 'CASH_OUT', amount: 50, reason: 'Fournitures',
      client_request_id: 'cashout-below-1'
    });
    expect(res.status).toBe(201);
    expect(res.body.movement.cashier_id).toBe(cashier.id);
    expect(res.body.movement.approval_grant_id).toBeFalsy();
  });

  it('rejects above the threshold without a grant, then accepts with a manager grant bound to the entity hash', async () => {
    const cashier = await loginCashier('Caissier', '4321');
    await loginCashier('Manager', '7777', 'MANAGER');
    const sessionId = await openSession();
    const body = {
      session_id: sessionId, type: 'CASH_OUT', amount: 150, reason: 'Sortie importante',
      client_request_id: 'cashout-above-1'
    };

    const denied = await moveAs(cashier.token, body);
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('APPROVAL_REQUIRED');
    expect(denied.body.threshold).toBe(100);
    expect(denied.body.cumulative_unapproved).toBe(0);
    expect(denied.body.entity_hash).toBeTruthy();
    expect(movements(sessionId)).toHaveLength(0);

    const grant = await approveAs(cashier.token, '7777', denied.body.entity_hash);
    expect(grant.status).toBe(200);

    const accepted = await moveAs(cashier.token, { ...body, approval_token: grant.body.approval_token });
    expect(accepted.status).toBe(201);
    expect(accepted.body.movement.approval_grant_id).toBeTruthy();
    expect(movements(sessionId)).toHaveLength(1);

    // Replaying the approved request returns the same movement and does not
    // consume anything twice or create a second movement.
    const replay = await moveAs(cashier.token, { ...body, approval_token: grant.body.approval_token });
    expect(replay.status).toBe(201);
    expect(replay.body.movement.id).toBe(accepted.body.movement.id);
    expect(movements(sessionId)).toHaveLength(1);
  });

  it('counts earlier unapproved cash-outs so splitting cannot avoid the threshold', async () => {
    const cashier = await loginCashier('Caissier', '4321');
    await loginCashier('Manager', '7777', 'MANAGER');
    const sessionId = await openSession();

    const first = await moveAs(cashier.token, {
      session_id: sessionId, type: 'CASH_OUT', amount: 60, reason: 'Achat 1', client_request_id: 'cashout-split-1'
    });
    expect(first.status).toBe(201);

    const denied = await moveAs(cashier.token, {
      session_id: sessionId, type: 'CASH_OUT', amount: 50, reason: 'Achat 2', client_request_id: 'cashout-split-2'
    });
    expect(denied.status).toBe(403);
    expect(denied.body.cumulative_unapproved).toBe(60);

    const grant = await approveAs(cashier.token, '7777', denied.body.entity_hash);
    expect(grant.status).toBe(200);
    const approved = await moveAs(cashier.token, {
      session_id: sessionId, type: 'CASH_OUT', amount: 50, reason: 'Achat 2',
      client_request_id: 'cashout-split-2', approval_token: grant.body.approval_token
    });
    expect(approved.status).toBe(201);

    // The approved 50 no longer counts: 60 unapproved + 10 = 70 <= 100.
    const after = await moveAs(cashier.token, {
      session_id: sessionId, type: 'CASH_OUT', amount: 10, reason: 'Petit achat', client_request_id: 'cashout-split-3'
    });
    expect(after.status).toBe(201);
    expect(movements(sessionId)).toHaveLength(3);
  });

  it('rejects a grant minted for a different amount and leaves it unused', async () => {
    const cashier = await loginCashier('Caissier', '4321');
    await loginCashier('Manager', '7777', 'MANAGER');
    const sessionId = await openSession();

    const denied = await moveAs(cashier.token, {
      session_id: sessionId, type: 'CASH_OUT', amount: 150, reason: 'Montant A', client_request_id: 'cashout-entity-1'
    });
    expect(denied.status).toBe(403);
    const grant = await approveAs(cashier.token, '7777', denied.body.entity_hash);
    expect(grant.status).toBe(200);

    const wrong = await moveAs(cashier.token, {
      session_id: sessionId, type: 'CASH_OUT', amount: 160, reason: 'Montant A',
      client_request_id: 'cashout-entity-1', approval_token: grant.body.approval_token
    });
    expect(wrong.status).toBe(403);
    expect(movements(sessionId)).toHaveLength(0);
    const row: any = getDb().prepare('SELECT used_at FROM approval_grants WHERE id = ?').get(grant.body.approver_id && acceptedGrantId(grant));
    expect(row?.used_at).toBeFalsy();

    const right = await moveAs(cashier.token, {
      session_id: sessionId, type: 'CASH_OUT', amount: 150, reason: 'Montant A',
      client_request_id: 'cashout-entity-1', approval_token: grant.body.approval_token
    });
    expect(right.status).toBe(201);
  });

  function acceptedGrantId(grant: any): string {
    // /api/auth/approve returns approver_id, not the grant id; look it up by hash time window instead.
    const row: any = getDb().prepare(
      "SELECT id FROM approval_grants WHERE scope = 'CASH_OUT' ORDER BY created_at DESC LIMIT 1"
    ).get();
    return row.id;
  }

  it('lets concurrent cash-outs not bypass the cumulative threshold', async () => {
    const cashier = await loginCashier('Caissier', '4321');
    const sessionId = await openSession();
    const attempt = (n: number) => moveAs(cashier.token, {
      session_id: sessionId, type: 'CASH_OUT', amount: 60, reason: `Concurrent ${n}`, client_request_id: `cashout-conc-${n}`
    });
    const [a, b] = await Promise.all([attempt(1), attempt(2)]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([201, 403]);
    expect(movements(sessionId)).toHaveLength(1);
  });

  it('never rejects or warns a cashier because the drawer lacks the amount (blind count)', async () => {
    const cashier = await loginCashier('Caissier', '4321');
    const sessionId = await openSession(10);
    const res = await moveAs(cashier.token, {
      session_id: sessionId, type: 'CASH_OUT', amount: 80, reason: 'Sortie', client_request_id: 'cashout-blind-1'
    });
    expect(res.status).toBe(201);
    // No expected-cash figure leaks into the cashier response.
    expect(JSON.stringify(res.body)).not.toContain('"expected_cash":-70');
    expect(res.body.live_cash_status?.expected_cash ?? null).toBeNull();

    // The overdraw is flagged CRITICAL for manager/admin eyes only.
    const movement = movements(sessionId)[0];
    const flag: any = getDb().prepare(`
      SELECT severity, exception_type FROM audit_log
      WHERE entity_type = 'REGISTER_CASH_MOVEMENT' AND entity_id = ? AND exception_type = 'CASH_OUT_EXCEEDS_EXPECTED'
    `).get(movement.id);
    expect(flag.severity).toBe('CRITICAL');

    const cashierView = await unauthenticatedRequest(app).get('/api/security/exceptions')
      .set('Authorization', `Bearer ${cashier.token}`);
    expect(cashierView.status).toBe(403);
  });

  it('does not gate admins, managers or cash-ins', async () => {
    const cashier = await loginCashier('Caissier', '4321');
    const manager = await loginCashier('Manager', '7777', 'MANAGER');
    const sessionId = await openSession();

    const adminOut = await request(app).post('/api/register/movement').send({
      session_id: sessionId, type: 'CASH_OUT', amount: 500, reason: 'Admin', client_request_id: 'cashout-admin-1'
    });
    expect(adminOut.status).toBe(201);

    const managerOut = await moveAs(manager.token, {
      session_id: sessionId, type: 'CASH_OUT', amount: 500, reason: 'Manager', client_request_id: 'cashout-manager-1'
    });
    expect(managerOut.status).toBe(201);

    const cashIn = await moveAs(cashier.token, {
      session_id: sessionId, type: 'CASH_IN', amount: 500, reason: 'Entrée', client_request_id: 'cashin-big-1'
    });
    expect(cashIn.status).toBe(201);
  });

  it('honours an edited threshold from settings', async () => {
    const invalid = await request(app).put('/api/settings').send({ cash_out_approval_threshold: '-5' });
    expect(invalid.status).toBe(400);
    const put = await request(app).put('/api/settings').send({ cash_out_approval_threshold: '30' });
    expect(put.status).toBe(200);

    const cashier = await loginCashier('Caissier', '4321');
    const sessionId = await openSession();
    const res = await moveAs(cashier.token, {
      session_id: sessionId, type: 'CASH_OUT', amount: 40, reason: 'Seuil bas', client_request_id: 'cashout-threshold-1'
    });
    expect(res.status).toBe(403);
    expect(res.body.threshold).toBe(30);
  });

  it('accepts an offline cash-out above the threshold and flags it', async () => {
    const cashier = await loginCashier('Caissier', '4321');
    const sessionId = await openSession();
    const res = await unauthenticatedRequest(app).post('/api/sync/flush')
      .set('Authorization', `Bearer ${cashier.token}`)
      .send({
        operations: [{
          temp_client_id: 'off-cashout-big',
          action_type: 'CASH_MOVEMENT',
          payload: {
            session_id: sessionId, type: 'CASH_OUT', amount: 150, reason: 'Hors-ligne',
            cashier_id: cashier.id, date: new Date().toISOString()
          }
        }]
      });
    expect(res.status).toBe(200);
    expect(res.body.failed).toHaveLength(0);
    expect(res.body.reconciled).toHaveLength(1);
    const movement = movements(sessionId)[0];
    expect(movement).toBeTruthy();
    expect(movement.cashier_id).toBe(cashier.id);
    const flag: any = getDb().prepare(`
      SELECT exception_type FROM audit_log
      WHERE entity_type = 'REGISTER_CASH_MOVEMENT' AND entity_id = ? AND exception_type = 'SYNC_CASH_OUT_OVER_THRESHOLD'
    `).get(movement.id);
    expect(flag).toBeTruthy();
  });
});

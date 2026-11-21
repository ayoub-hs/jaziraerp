import { beforeEach, describe, expect, it } from 'vitest';
import { app, resetTestDb, unauthenticatedRequest } from '../../tests/testApp.js';
import { createSession } from '../services/sessionService.js';

function cashierToken(): string {
  return createSession({
    cashier_id: 'cashier-test',
    cashier_name: 'Caissier Test',
    role: 'CASHIER'
  }).token;
}

describe('online ordering authorization', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('requires a session for order reads and allows a cashier to prepare them', async () => {
    const token = cashierToken();
    const auth = { Authorization: `Bearer ${token}` };

    expect((await unauthenticatedRequest(app).get('/api/orders')).status).toBe(401);

    const list = await unauthenticatedRequest(app).get('/api/orders').set(auth);
    expect(list.status).toBe(200);

    const pending = await unauthenticatedRequest(app).get('/api/orders/pending-count').set(auth);
    expect(pending.status).toBe(200);

    // Missing order proves the cashier passed authorization (404, not 403).
    const patch = await unauthenticatedRequest(app)
      .patch('/api/orders/ord-1/status')
      .set(auth)
      .send({ status: 'CONFIRMED' });
    expect(patch.status).toBe(404);

    const edit = await unauthenticatedRequest(app)
      .put('/api/orders/ord-1')
      .set(auth)
      .send({ notes: 'x' });
    expect(edit.status).toBe(404);
  });

  it('keeps cancellation and delivery-zone writes ADMIN-only', async () => {
    const token = cashierToken();
    const auth = { Authorization: `Bearer ${token}` };

    const cancel = await unauthenticatedRequest(app)
      .post('/api/orders/ord-1/cancel')
      .set(auth)
      .send({ reason: 'test' });
    expect(cancel.status).toBe(403);
    expect(cancel.body.code).toBe('ADMIN_REQUIRED');

    const patchCancel = await unauthenticatedRequest(app)
      .patch('/api/orders/ord-1/status')
      .set(auth)
      .send({ status: 'CANCELLED', cancellation_reason: 'test' });
    expect(patchCancel.status).toBe(403);

    const zoneWrite = await unauthenticatedRequest(app)
      .post('/api/delivery-zones')
      .set(auth)
      .send({ name: 'Z' });
    expect(zoneWrite.status).toBe(403);
  });

  it('keeps public order creation and delivery-zone reads available', async () => {
    const zones = await unauthenticatedRequest(app).get('/api/delivery-zones');
    expect(zones.status).toBe(200);

    const create = await unauthenticatedRequest(app).post('/api/orders').send({});
    expect(create.status).toBe(400);
  });
});

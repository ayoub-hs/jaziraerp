import { beforeEach, describe, expect, it } from 'vitest';
import { app, resetTestDb, unauthenticatedRequest } from '../../tests/testApp.js';

describe('online ordering authorization', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('requires an ADMIN session for order management and delivery-zone writes', async () => {
    const cases = [
      unauthenticatedRequest(app).get('/api/orders'),
      unauthenticatedRequest(app).get('/api/orders/pending-count'),
      unauthenticatedRequest(app).get('/api/orders/ord-1'),
      unauthenticatedRequest(app).patch('/api/orders/ord-1/status').send({ status: 'CONFIRMED' }),
      unauthenticatedRequest(app).post('/api/orders/ord-1/cancel').send({ reason: 'test' }),
      unauthenticatedRequest(app).put('/api/orders/ord-1').send({ notes: 'x' }),
      unauthenticatedRequest(app).post('/api/orders/ord-1/convert').send({ client_request_id: 'x' }),
      unauthenticatedRequest(app).post('/api/delivery-zones').send({ name: 'Z' }),
      unauthenticatedRequest(app).put('/api/delivery-zones/z').send({ name: 'Z2' }),
      unauthenticatedRequest(app).delete('/api/delivery-zones/z')
    ];

    for (const response of await Promise.all(cases)) {
      expect(response.status).toBe(401);
    }
  });

  it('keeps public order creation and delivery-zone reads available', async () => {
    const zones = await unauthenticatedRequest(app).get('/api/delivery-zones');
    expect(zones.status).toBe(200);

    // Public order creation is intentionally unauthenticated; validation still
    // rejects a missing idempotency key before any database write.
    const create = await unauthenticatedRequest(app).post('/api/orders').send({});
    expect(create.status).toBe(400);
  });
});

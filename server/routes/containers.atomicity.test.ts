import { beforeEach, describe, expect, it } from 'vitest';
import { app, request, resetTestDb, getDb } from '../../tests/testApp.js';

/**
 * T32 (audit fix 2026-12): a container transaction, the shop-stock and
 * customer-balance updates, the audit entry and the idempotency completion
 * commit in ONE transaction. A failure at the audit write leaves nothing
 * behind, and the retry creates exactly one movement.
 */

function seed() {
  const db = getDb();
  const t = new Date().toISOString();
  db.prepare(`INSERT INTO customers (id, name, type, wallet_balance, created_at, updated_at)
    VALUES ('cust-cont', 'Client Consignes', 'RETAIL', 0, ?, ?)`).run(t, t);
  db.prepare(`INSERT INTO container_types (id, name, capacity_liters, stock_quantity, created_at)
    VALUES ('ct-cont', 'Bidon 5L', 5, 10, ?)`).run(t);
  return db;
}

function state() {
  const db = getDb();
  const rows: any[] = db.prepare('SELECT * FROM container_transactions ORDER BY rowid').all();
  const shop: any = db.prepare("SELECT stock_quantity FROM container_types WHERE id = 'ct-cont'").get();
  const loan: any = db.prepare(
    "SELECT quantity_owed FROM customer_container_loans WHERE customer_id = 'cust-cont' AND container_type_id = 'ct-cont'"
  ).get();
  return { rows, shopStock: Number(shop.stock_quantity), owed: loan ? Number(loan.quantity_owed) : 0 };
}

const giveBody = (clientRequestId: string) => ({
  customer_id: 'cust-cont',
  container_type_id: 'ct-cont',
  action: 'GIVE',
  quantity: 2,
  client_request_id: clientRequestId
});

describe('container transaction atomicity (T32)', () => {
  beforeEach(() => {
    resetTestDb();
    seed();
  });

  it('rolls back movement, stock and balance when the audit write fails, then retries exactly once', async () => {
    const db = getDb();
    db.prepare('ALTER TABLE audit_log RENAME TO audit_log_hidden').run();
    let failed: any;
    try {
      failed = await request(app).post('/api/containers/transactions').send(giveBody('cont-atomic-1'));
    } finally {
      db.prepare('ALTER TABLE audit_log_hidden RENAME TO audit_log').run();
    }
    expect(failed.status).not.toBe(201);
    expect(state()).toMatchObject({ rows: [], shopStock: 10, owed: 0 });

    const retry = await request(app).post('/api/containers/transactions').send(giveBody('cont-atomic-1'));
    expect(retry.status).toBe(201);
    const after = state();
    expect(after.rows).toHaveLength(1);
    expect(after.rows[0].id).toBe(retry.body.transaction_id);
    expect(after.shopStock).toBe(8);
    expect(after.owed).toBe(2);
  });

  it('replays an identical retry without a second movement', async () => {
    const first = await request(app).post('/api/containers/transactions').send(giveBody('cont-replay-1'));
    expect(first.status).toBe(201);
    const second = await request(app).post('/api/containers/transactions').send(giveBody('cont-replay-1'));
    expect(second.status).toBe(201);
    expect(second.body.transaction_id).toBe(first.body.transaction_id);
    expect(state()).toMatchObject({ shopStock: 8, owed: 2 });
    expect(state().rows).toHaveLength(1);
  });

  it('leaves nothing behind when validation rejects the movement inside the transaction', async () => {
    const res = await request(app).post('/api/containers/transactions').send({
      customer_id: 'cust-cont',
      container_type_id: 'ct-cont',
      action: 'RETURN',
      quantity: 5,
      client_request_id: 'cont-invalid-1'
    });
    expect(res.status).toBe(400);
    expect(state()).toMatchObject({ rows: [], shopStock: 10, owed: 0 });
  });
});

import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, unauthenticatedRequest, resetTestDb, getDb } from '../../tests/testApp.js';

async function openRegister(): Promise<string> {
  const res = await request(app).post('/api/register/open').send({
    counter_name: 'Countertop',
    opening_cash: 0
  });
  expect(res.status).toBe(201);
  return res.body.id as string;
}

async function createCustomer(name = 'Client Canal'): Promise<string> {
  const res = await request(app).post('/api/customers').send({ name });
  expect(res.status).toBe(201);
  return res.body.id as string;
}

async function createCreditSale(sessionId: string, customerId: string, amount = 10): Promise<void> {
  const res = await request(app).post('/api/sales').send({
    session_id: sessionId,
    customer_id: customerId,
    items: [{ is_quick_add: 1, quick_add_name: 'Article Crédit', quantity: 1, unit_price: amount }],
    credit_amount: amount
  });
  expect(res.status).toBe(201);
}

describe('wallet/debt cash channel', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('records a POS cash debt payment in the register and links the payment', async () => {
    const sessionId = await openRegister();
    const customerId = await createCustomer();
    await createCreditSale(sessionId, customerId, 10);

    const res = await request(app).post(`/api/customers/${customerId}/payments`).send({
      amount: 10,
      channel: 'POS',
      payment_method: 'CASH',
      session_id: sessionId,
      client_request_id: 'pos-debt-cash'
    });
    expect(res.status).toBe(200);
    expect(res.body.channel).toBe('POS');
    expect(res.body.register_session_id).toBe(sessionId);
    expect(res.body.cash_movement_id).toBeTruthy();

    const payment: any = getDb().prepare(
      'SELECT channel, register_session_id, cash_movement_id FROM customer_payments WHERE id = ?'
    ).get(res.body.payment_id);
    expect(payment).toMatchObject({
      channel: 'POS',
      register_session_id: sessionId,
      cash_movement_id: res.body.cash_movement_id
    });

    const movement: any = getDb().prepare(
      "SELECT type, amount, source_type, source_id FROM register_cash_movements WHERE id = ?"
    ).get(res.body.cash_movement_id);
    expect(movement).toMatchObject({
      type: 'CASH_IN',
      amount: 10,
      source_type: 'CUSTOMER_PAYMENT',
      source_id: res.body.payment_id
    });

    const close = await request(app).post('/api/register/close').send({
      session_id: sessionId,
      counted_cash: 10
    });
    expect(close.status).toBe(200);
    expect(close.body.expected_cash).toBe(10);
    expect(close.body.difference).toBe(0);
  });

  it('records a POS cash wallet top-up in the register', async () => {
    const sessionId = await openRegister();
    const customerId = await createCustomer('Client Recharge');

    const res = await request(app).post(`/api/customers/${customerId}/wallet/top-up`).send({
      amount: 15,
      channel: 'POS',
      payment_method: 'CASH',
      session_id: sessionId,
      client_request_id: 'pos-wallet-cash'
    });
    expect(res.status).toBe(201);
    expect(res.body.channel).toBe('POS');
    expect(res.body.cash_movement_id).toBeTruthy();

    const movement: any = getDb().prepare(
      "SELECT type, amount, source_type, source_id FROM register_cash_movements WHERE id = ?"
    ).get(res.body.cash_movement_id);
    expect(movement).toMatchObject({
      type: 'CASH_IN',
      amount: 15,
      source_type: 'WALLET_TOP_UP',
      source_id: res.body.transaction_id
    });
  });

  it('does not add back-office cash or POS non-cash to the drawer', async () => {
    const sessionId = await openRegister();
    const customerId = await createCustomer();
    await createCreditSale(sessionId, customerId, 20);

    const backoffice = await request(app).post(`/api/customers/${customerId}/payments`).send({
      amount: 5,
      channel: 'BACKOFFICE',
      payment_method: 'CASH',
      client_request_id: 'backoffice-cash'
    });
    expect(backoffice.status).toBe(200);
    expect(backoffice.body.cash_movement_id).toBeNull();

    const card = await request(app).post(`/api/customers/${customerId}/payments`).send({
      amount: 5,
      channel: 'POS',
      payment_method: 'CARD',
      session_id: sessionId,
      client_request_id: 'pos-card'
    });
    expect(card.status).toBe(200);
    expect(card.body.cash_movement_id).toBeNull();

    const count: any = getDb().prepare("SELECT COUNT(*) AS c FROM register_cash_movements WHERE source_type = 'CUSTOMER_PAYMENT'").get();
    expect(count.c).toBe(0);
  });

  it('rejects POS cash without an open session', async () => {
    const customerId = await createCustomer('Client Sans Session');
    const res = await request(app).post(`/api/customers/${customerId}/payments`).send({
      amount: 5,
      channel: 'POS',
      payment_method: 'CASH'
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/session de caisse/i);
  });

  it('blocks a cashier from recording back-office cash', async () => {
    getDb().prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('is_auth_configured', 'true')").run();
    await request(app).post('/api/cashiers').send({ name: 'Caissier Canal', pin: '4321', role: 'CASHIER' });
    const login = await unauthenticatedRequest(app).post('/api/auth/session').send({ pin: '4321' });
    expect(login.status).toBe(200);
    const customerId = await createCustomer('Client Back-office');

    const payment = await unauthenticatedRequest(app)
      .post(`/api/customers/${customerId}/payments`)
      .set('Authorization', `Bearer ${login.body.token}`)
      .send({ amount: 5, channel: 'BACKOFFICE', payment_method: 'CASH' });
    expect(payment.status).toBe(403);
    expect(payment.body.code).toBe('ADMIN_REQUIRED');

    const topUp = await unauthenticatedRequest(app)
      .post(`/api/customers/${customerId}/wallet/top-up`)
      .set('Authorization', `Bearer ${login.body.token}`)
      .send({ amount: 5, channel: 'BACKOFFICE', payment_method: 'CASH' });
    expect(topUp.status).toBe(403);

    const count: any = getDb().prepare('SELECT COUNT(*) AS c FROM customer_payments').get();
    expect(count.c).toBe(0);
  });

  it('links one register movement when the POS cash payment is retried', async () => {
    const sessionId = await openRegister();
    const customerId = await createCustomer();
    await createCreditSale(sessionId, customerId, 10);

    const payload = {
      amount: 10,
      channel: 'POS',
      payment_method: 'CASH',
      session_id: sessionId,
      client_request_id: 'pos-debt-retry'
    };
    const first = await request(app).post(`/api/customers/${customerId}/payments`).send(payload);
    expect(first.status).toBe(200);
    const second = await request(app).post(`/api/customers/${customerId}/payments`).send(payload);
    expect(second.status).toBe(200);
    expect(second.body.payment_id).toBe(first.body.payment_id);

    const count: any = getDb().prepare(
      "SELECT COUNT(*) AS c FROM register_cash_movements WHERE source_type = 'CUSTOMER_PAYMENT' AND source_id = ?"
    ).get(first.body.payment_id);
    expect(count.c).toBe(1);
  });
});

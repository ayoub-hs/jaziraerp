import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { createSale } from '../services/saleService.js';

const CUSTOMER = 'cust-loyalty';

function seed(): void {
  seedSku(getDb(), {
    skuId: 'sku-loyalty',
    productName: 'Article fidélité',
    retailPrice: 119,
    costReference: 50,
    stockQty: 50,
    taxProfileId: 'tax-profile-sale-standard'
  });
  getDb().prepare(`
    INSERT INTO customers (id, name, type, wallet_balance, created_at, updated_at)
    VALUES (?, 'Cliente Fidèle', 'RETAIL', 0, '2026-12-11', '2026-12-11')
  `).run(CUSTOMER);
}

function enableLoyalty(overrides: Record<string, string> = {}): void {
  const settings = {
    loyalty_enabled: '1',
    loyalty_earn_rate: '1',
    loyalty_point_value: '0.010',
    loyalty_min_redeem_points: '100',
    loyalty_max_redeem_percent: '50',
    ...overrides
  };
  const stmt = getDb().prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);
  for (const [key, value] of Object.entries(settings)) stmt.run(key, value);
}

async function openRegister(): Promise<string> {
  const res = await request(app).post('/api/register/open').send({
    counter_name: 'Comptoir fidélité',
    opening_cash: 0
  });
  expect(res.status).toBe(201);
  return res.body.id as string;
}

async function grant(points: number) {
  const res = await request(app).post('/api/loyalty/adjust').send({
    customer_id: CUSTOMER,
    points,
    reason: 'Solde de test'
  });
  expect(res.status).toBe(200);
  return res.body;
}

async function sell(points: number, cash: number, sessionId: string) {
  return request(app).post('/api/sales').send({
    session_id: sessionId,
    customer_id: CUSTOMER,
    loyalty_points_redeemed: points,
    items: [{ sku_id: 'sku-loyalty', quantity: 1, unit_price: 119 }],
    cash_paid: cash,
    cash_tendered: cash
  });
}

describe('loyalty points', () => {
  beforeEach(() => {
    resetTestDb();
    seed();
  });

  it('rejects redemption when the programme is disabled', async () => {
    await grant(1000);
    const quote = await request(app).post('/api/loyalty/quote').send({
      customer_id: CUSTOMER,
      subtotal: 119,
      points: 500
    });
    expect(quote.status).toBe(409);
    expect(quote.body.code).toBe('LOYALTY_DISABLED');
  });

  it('quotes the capped value and exposes the account ledger', async () => {
    enableLoyalty();
    await grant(1000);
    const quote = await request(app).post('/api/loyalty/quote').send({
      customer_id: CUSTOMER,
      subtotal: 119,
      points: 500
    });
    expect(quote.status).toBe(200);
    expect(quote.body).toMatchObject({
      points: 500,
      value: 5,
      balance: 1000,
      max_points: 1000
    });

    const tooMany = await request(app).post('/api/loyalty/quote').send({
      customer_id: CUSTOMER,
      subtotal: 10,
      points: 600
    });
    expect(tooMany.status).toBe(409);
    expect(tooMany.body.code).toBe('LOYALTY_LIMIT_EXCEEDED');

    const belowMin = await request(app).post('/api/loyalty/quote').send({
      customer_id: CUSTOMER,
      subtotal: 119,
      points: 50
    });
    expect(belowMin.status).toBe(409);
    expect(belowMin.body.code).toBe('LOYALTY_MIN_POINTS');

    const account = await request(app).get(`/api/loyalty/accounts/${CUSTOMER}`);
    expect(account.status).toBe(200);
    expect(account.body.points_balance).toBe(1000);
    expect(account.body.transactions[0]).toMatchObject({ type: 'ADJUST', points: 1000 });
  });

  it('redeems points as a commercial discount and earns on the net total', async () => {
    enableLoyalty();
    await grant(1000);
    const sessionId = await openRegister();
    const sale = await sell(500, 114, sessionId);
    expect(sale.status).toBe(201);
    expect(sale.body).toMatchObject({
      loyalty_points_redeemed: 500,
      loyalty_discount: 5,
      total_discount: 5,
      total_ttc: 114,
      loyalty_points_earned: 114,
      loyalty_balance: 614
    });
    expect(sale.body.subtotal_ht).toBe(95.798);
    expect(sale.body.tva_amount).toBe(18.202);
    const stored: any = getDb().prepare(`
      SELECT loyalty_points_redeemed, loyalty_discount, loyalty_points_earned FROM sales WHERE id = ?
    `).get(sale.body.id);
    expect(stored).toMatchObject({
      loyalty_points_redeemed: 500,
      loyalty_discount: 5,
      loyalty_points_earned: 114
    });

    const refund = await request(app)
      .post(`/api/sales/${sale.body.id}/refund`)
      .send({ items: [{ sale_item_id: sale.body.items[0].id, quantity: 1 }], cash_refunded: 114 });
    expect(refund.status).toBe(201);
    const refundRow: any = getDb().prepare(
      'SELECT loyalty_points_reversed FROM refunds WHERE id = ?'
    ).get(refund.body.id);
    expect(refundRow.loyalty_points_reversed).toBe(114);
    const account = await request(app).get(`/api/loyalty/accounts/${CUSTOMER}`);
    expect(account.body.points_balance).toBe(500);
  });

  it('refuses points on a SYNC replay', async () => {
    enableLoyalty();
    await grant(1000);
    const sessionId = await openRegister();
    expect(() => createSale(getDb(), {
      session_id: sessionId,
      customer_id: CUSTOMER,
      loyalty_points_redeemed: 500,
      items: [{ sku_id: 'sku-loyalty', quantity: 1, unit_price: 119 }],
      cash_paid: 114,
      cash_tendered: 114
    }, { mode: 'SYNC', allowMissingSession: true })).toThrowError(/uniquement en ligne/);
  });

  it('reports the outstanding loyalty liability', async () => {
    enableLoyalty();
    await grant(1500);
    const report = await request(app).get('/api/loyalty/report');
    expect(report.status).toBe(200);
    expect(report.body).toMatchObject({
      outstanding_points: 1500,
      outstanding_value: 15,
      lifetime_earned: 0,
      lifetime_redeemed: 0
    });
    expect(report.body.accounts[0]).toMatchObject({
      customer_id: CUSTOMER,
      points_balance: 1500
    });
  });
});

import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { calculateSessionExpectedCash } from '../services/registerService.js';

function seed(): void {
  const db = getDb();
  seedSku(db, {
    skuId: 'sku-rounding',
    productName: 'Article arrondi',
    retailPrice: 12.537,
    wholesalePrice: 12.537,
    stockQty: 50,
    stockCost: 8
  });
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('cash_rounding_mode', 'NEAREST_50')").run();
}

async function openSession(): Promise<void> {
  const res = await request(app).post('/api/register/open').send({
    counter_name: 'Comptoir arrondi',
    opening_cash: 100
  });
  expect(res.status).toBe(201);
}

function saleBody(overrides: Record<string, unknown> = {}) {
  return {
    items: [{ sku_id: 'sku-rounding', quantity: 1, unit_price: 12.537 }],
    cash_paid: 12.537,
    cash_tendered: 12.6,
    ...overrides
  };
}

describe('cash rounding on sales and refunds', () => {
  beforeEach(async () => {
    resetTestDb();
    seed();
    await openSession();
  });

  it('rounds only the cash change and stores the internal amount', async () => {
    const sale = await request(app).post('/api/sales').send(saleBody({ cash_rounding_mode: 'UP_100' }));
    expect(sale.status).toBe(201);
    expect(sale.body.total_ttc).toBe(12.537);
    expect(sale.body.cash_paid).toBe(12.537);
    expect(sale.body.change_given).toBe(0.05);
    expect(sale.body.cash_rounding_amount).toBe(-0.013);
    expect(sale.body.cash_rounding_mode).toBe('NEAREST_50');

    const row: any = getDb()
      .prepare('SELECT cash_rounding_amount, cash_rounding_mode FROM sales WHERE id = ?')
      .get(sale.body.id);
    expect(row).toMatchObject({ cash_rounding_amount: -0.013, cash_rounding_mode: 'NEAREST_50' });

    const session: any = getDb()
      .prepare("SELECT id FROM register_sessions WHERE status = 'OPEN' LIMIT 1")
      .get();
    const breakdown = calculateSessionExpectedCash(getDb(), session.id);
    expect(breakdown.cash_sales).toBe(12.55);
    expect(breakdown.expected_cash).toBe(112.55);

    const closed = await request(app)
      .post('/api/register/close')
      .send({ session_id: session.id, counted_cash: 112.55 });
    expect(closed.status).toBe(200);
    expect(closed.body.difference).toBe(0);
    expect(closed.body.payments.cash_paid).toBe(12.55);
  });

  it('reverses the original rounding on a full refund', async () => {
    const sale = await request(app).post('/api/sales').send(saleBody());
    expect(sale.status).toBe(201);
    const items = sale.body.items.map((item: any) => ({
      sale_item_id: item.id,
      quantity: item.quantity
    }));

    const refund = await request(app)
      .post(`/api/sales/${sale.body.id}/refund`)
      .send({ items });
    expect(refund.status).toBe(201);
    expect(refund.body.total_refunded).toBe(12.537);
    expect(refund.body.cash_refunded).toBe(12.55);
    expect(refund.body.cash_rounding_amount).toBe(-0.013);

    const row: any = getDb()
      .prepare('SELECT cash_refunded, cash_rounding_amount FROM refunds WHERE id = ?')
      .get(refund.body.id);
    expect(row).toMatchObject({ cash_refunded: 12.55, cash_rounding_amount: -0.013 });
  });

  it('reverses a positive rounding loss on a full refund', async () => {
    const sale = await request(app)
      .post('/api/sales')
      .send(saleBody({ cash_tendered: 12.564 }));
    expect(sale.status).toBe(201);
    expect(sale.body.change_given).toBe(0.05);
    expect(sale.body.cash_rounding_amount).toBe(0.023);

    const items = sale.body.items.map((item: any) => ({
      sale_item_id: item.id,
      quantity: item.quantity
    }));
    const refund = await request(app)
      .post(`/api/sales/${sale.body.id}/refund`)
      .send({ items });
    expect(refund.status).toBe(201);
    expect(refund.body.cash_refunded).toBe(12.514);
    expect(refund.body.cash_rounding_amount).toBe(0.023);
  });

  it('freezes the device rounding mode on sync and audits a settings mismatch', async () => {
    const flush = await request(app)
      .post('/api/sync/flush')
      .send({
        operations: [{
          temp_client_id: 'temp-rounding-sync',
          action_type: 'SALE',
          payload: {
            items: [{ sku_id: 'sku-rounding', quantity: 1, unit_price: 12.537 }],
            cash_paid: 12.537,
            cash_tendered: 12.6,
            cash_rounding_mode: 'NONE',
            date: new Date().toISOString()
          }
        }]
      });
    expect(flush.status).toBe(200);
    expect(flush.body.failed).toEqual([]);

    const sale: any = getDb()
      .prepare("SELECT change_given, cash_rounding_amount, cash_rounding_mode FROM sales WHERE synced_from_client_id = 'temp-rounding-sync'")
      .get();
    expect(sale).toMatchObject({
      change_given: 0.063,
      cash_rounding_amount: 0,
      cash_rounding_mode: 'NONE'
    });
    const audit: any = getDb()
      .prepare("SELECT severity, exception_type FROM audit_log WHERE action = 'SYNC_CASH_ROUNDING_MODE_MISMATCH'")
      .get();
    expect(audit).toMatchObject({ severity: 'WARNING', exception_type: 'CASH_ROUNDING_MODE_MISMATCH' });
  });

  it('keeps the exact change when the mode is NONE', async () => {
    getDb().prepare("UPDATE settings SET value = 'NONE' WHERE key = 'cash_rounding_mode'").run();
    const sale = await request(app).post('/api/sales').send(saleBody());
    expect(sale.status).toBe(201);
    expect(sale.body.change_given).toBe(0.063);
    expect(sale.body.cash_rounding_amount).toBe(0);
    expect(sale.body.cash_rounding_mode).toBe('NONE');
  });
});

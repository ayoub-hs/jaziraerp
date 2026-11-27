import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, getDb, resetTestDb } from '../../tests/testApp.js';

function seedSales() {
  const db = getDb();
  const insert = db.prepare(`
    INSERT INTO sales (
      id, receipt_number, date, subtotal_ht, tva_amount, total_ttc,
      cash_paid, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const now = new Date().toISOString();
  for (let index = 1; index <= 50; index += 1) {
    const number = String(index).padStart(4, '0');
    insert.run(
      `sale-refundable-${number}`,
      `REC-TEST-${number}`,
      now,
      10,
      1.9,
      11.9,
      11.9,
      'COMPLETED',
      now
    );
  }
  insert.run(
    'sale-refundable-gone',
    'REC-TEST-GONE',
    now,
    10,
    1.9,
    11.9,
    11.9,
    'FULLY_REFUNDED',
    now
  );
}

describe('GET /api/sales/refundable', () => {
  beforeEach(() => {
    resetTestDb();
    seedSales();
  });

  it('paginates 20 rows, hides fully refunded sales and finds sale 41', async () => {
    const first = await request(app).get('/api/sales/refundable?limit=20&offset=0');
    expect(first.status).toBe(200);
    expect(first.body.rows).toHaveLength(20);
    expect(first.body.has_more).toBe(true);
    expect(first.body.rows.some((row: any) => row.status === 'FULLY_REFUNDED')).toBe(false);

    const search = await request(app).get('/api/sales/refundable?search=REC-TEST-0041');
    expect(search.status).toBe(200);
    expect(search.body.rows).toHaveLength(1);
    expect(search.body.rows[0].receipt_number).toBe('REC-TEST-0041');

    const customer = await request(app).get('/api/sales/refundable?search=REC-TEST-0001');
    expect(customer.body.rows).toHaveLength(1);

    const lastPage = await request(app).get('/api/sales/refundable?limit=20&offset=40');
    expect(lastPage.status).toBe(200);
    expect(lastPage.body.rows).toHaveLength(10);
    expect(lastPage.body.has_more).toBe(false);
  });
});

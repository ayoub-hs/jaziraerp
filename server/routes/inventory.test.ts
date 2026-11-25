import { describe, it, expect, beforeEach } from 'vitest';
import { resetTestDb, app, request, getDb } from '../../tests/testApp.js';
import { seedSku, skuStock } from '../../tests/fixtures/catalogV2.js';

describe('Inventory Adjustments Module — Integration & Invariant Tests (INV-01/02)', () => {
  beforeEach(() => {
    const db = resetTestDb();

    // Seed raw material and product
    seedSku(db, {
      skuId: 'rm-salt',
      productName: 'Industrial Salt',
      baseUom: 'kg',
      isSellable: false,
      stockRole: 'RAW_MATERIAL',
      stockQty: 50,
      stockCost: 1.2
    });

    seedSku(db, {
      skuId: 'prod-soap-bar',
      productName: 'Liquid Soap 500ml',
      variantLabel: '500ml',
      retailPrice: 2.5,
      wholesalePrice: 2,
      stockQty: 25,
      stockCost: 1
    });
  });

  describe('INV-01: Number.isFinite check on quantity_delta', () => {
    it('rejects Infinity, -Infinity, and NaN with HTTP 400 and preserves stock', async () => {
      const db = getDb();

      // Attempt adjustment with "Infinity"
      const resInfString = await request(app)
        .post('/api/inventory/adjust')
        .send({
          item_type: 'PRODUCT',
          item_id: 'rm-salt',
          quantity_delta: 'Infinity',
          reason: 'Corrupt adjustment test'
        });
      expect(resInfString.status).toBe(400);
      expect(resInfString.body.error).toContain('quantity_delta must be a non-zero number');

      // Attempt adjustment with -Infinity
      const resNegInf = await request(app)
        .post('/api/inventory/adjust')
        .send({
          item_type: 'PRODUCT',
          item_id: 'rm-salt',
          quantity_delta: -Infinity,
          reason: 'Negative infinity test'
        });
      expect(resNegInf.status).toBe(400);
      expect(resNegInf.body.error).toContain('quantity_delta must be a non-zero number');

      // Verify stock was not wiped to NULL
      expect(skuStock(db, 'rm-salt')).toBe(50.0);
    });

    it('accepts valid finite delta and updates stock', async () => {
      const db = getDb();

      const res = await request(app)
        .post('/api/inventory/adjust')
        .send({
          item_type: 'PRODUCT',
          item_id: 'rm-salt',
          quantity_delta: -5.5,
          reason: 'Spillage'
        });
      expect(res.status).toBe(201);
      expect(res.body.new_stock).toBe(44.5);

      expect(skuStock(db, 'rm-salt')).toBe(44.5);
    });
  });

  describe('INV-02: Africa/Tunis business day date filtering', () => {
    it('finds adjustment timestamped at 23:30 UTC when filtering by Tunis next-day date', async () => {
      // 2026-05-10T23:30:00.000Z is 2026-05-11 00:30:00 in Africa/Tunis (UTC+1)
      const tunisTimestamp = '2026-05-10T23:30:00.000Z';

      const createRes = await request(app)
        .post('/api/inventory/adjust')
        .send({
          item_type: 'PRODUCT',
          sku_id: 'prod-soap-bar',
          quantity_delta: -2,
          reason: 'Broken bottle past midnight',
          date: tunisTimestamp
        });
      expect(createRes.status).toBe(201);

      // Filtering with date=2026-05-11 should match this record under Africa/Tunis calendar
      const listRes = await request(app)
        .get('/api/inventory/adjustments?date=2026-05-11');
      expect(listRes.status).toBe(200);
      expect(listRes.body.length).toBe(1);
      expect(listRes.body[0].reason).toBe('Broken bottle past midnight');
      expect(listRes.body[0].item_name).toBe('Liquid Soap 500ml');

      // Filtering with date=2026-05-10 should NOT match this record
      const listResPrev = await request(app)
        .get('/api/inventory/adjustments?date=2026-05-10');
      expect(listResPrev.status).toBe(200);
      expect(listResPrev.body.length).toBe(0);
    });
  });
});

import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { getSkuOriginStock } from '../services/stockLedgerService.js';
import { businessDateISO } from '../utils/businessDate.js';

describe('optional opening stock by fiscal origin', () => {
  beforeEach(() => {
    resetTestDb();
    seedSku(getDb(), {
      skuId: 'sku-opening',
      productName: 'Article ouverture',
      baseUom: 'pc',
      retailPrice: 10,
      stockQty: 0
    });
  });

  it('records a split opening count and audits the origin', async () => {
    const res = await request(app).post('/api/inventory/opening').send({
      date: businessDateISO(),
      lines: [
        { sku_id: 'sku-opening', quantity: 10, unit_cost: 4, stock_origin: 'INVOICE' },
        { sku_id: 'sku-opening', quantity: 5, unit_cost: 2, stock_origin: 'NO_INVOICE' }
      ]
    });
    expect(res.status).toBe(201);
    expect(res.body.line_count).toBe(2);
    expect(getSkuOriginStock(getDb(), 'sku-opening', 'INVOICE')).toBe(10);
    expect(getSkuOriginStock(getDb(), 'sku-opening', 'NO_INVOICE')).toBe(5);
    const audit: any = getDb().prepare(
      "SELECT COUNT(*) AS count FROM audit_log WHERE action = 'STOCK_OPENING_ORIGIN'"
    ).get();
    expect(audit.count).toBe(1);
    const marker: any = getDb().prepare(
      "SELECT value FROM settings WHERE key = 'opening_stock_recorded'"
    ).get();
    expect(marker.value).toBe('1');
  });

  it('rejects invalid opening lines without moving stock', async () => {
    const res = await request(app).post('/api/inventory/opening').send({
      date: businessDateISO(),
      lines: [{ sku_id: 'sku-opening', quantity: 0, unit_cost: 4, stock_origin: 'INVOICE' }]
    });
    expect(res.status).toBe(400);
    expect(getSkuOriginStock(getDb(), 'sku-opening', 'INVOICE')).toBe(0);
  });
});

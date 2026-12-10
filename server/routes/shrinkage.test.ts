import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { businessDateISO } from '../utils/businessDate.js';

function seed(): void {
  seedSku(getDb(), {
    skuId: 'sku-shrink',
    productName: 'Yaourt fraise',
    retailPrice: 5,
    costReference: 2,
    stockQty: 20,
    stockCost: 2
  });
}

async function adjust(delta: number, reasonCode: string, reason = 'Test perte') {
  return request(app).post('/api/inventory/adjust').send({
    sku_id: 'sku-shrink',
    quantity_delta: delta,
    reason_code: reasonCode,
    reason
  });
}

describe('shrinkage reasons and report', () => {
  beforeEach(() => {
    resetTestDb();
    seed();
  });

  it('stores a structured reason and rejects an unknown code', async () => {
    const created = await adjust(-3, 'DAMAGED', 'Carton écrasé');
    expect(created.status).toBe(201);

    const row: any = getDb().prepare(
      "SELECT reason_code, reason FROM inventory_adjustments WHERE sku_id = 'sku-shrink'"
    ).get();
    expect(row).toMatchObject({ reason_code: 'DAMAGED', reason: 'Carton écrasé' });

    const audit: any = getDb().prepare(
      "SELECT after_json FROM audit_log WHERE action = 'INVENTORY_ADJUSTMENT_CREATED' ORDER BY rowid DESC LIMIT 1"
    ).get();
    expect(JSON.parse(audit.after_json).reason_code).toBe('DAMAGED');

    const invalid = await adjust(-1, 'MOON');
    expect(invalid.status).toBe(400);
    expect(invalid.body.code).toBe('INVALID_REASON_CODE');
  });

  it('reports negative, non-reversed adjustments by reason with their value', async () => {
    await adjust(-3, 'DAMAGED');
    await adjust(-2, 'THEFT');
    await adjust(-1, 'DAMAGED');
    await adjust(1, 'COUNT_ERROR', 'Surplus inventaire');
    const today = businessDateISO();

    const res = await request(app).get(`/api/reports/shrinkage?from=${today}&to=${today}`);
    expect(res.status).toBe(200);
    expect(res.body.summary).toMatchObject({
      count: 3,
      quantity: 6,
      value: 12
    });
    expect(res.body.rows).toHaveLength(3);
    const damaged = res.body.summary.by_code.find((row: any) => row.reason_code === 'DAMAGED');
    expect(damaged).toMatchObject({ label: 'Casse / endommagé', quantity: 4, value: 8, count: 2 });
    const theft = res.body.summary.by_code.find((row: any) => row.reason_code === 'THEFT');
    expect(theft).toMatchObject({ quantity: 2, value: 4, count: 1 });
  });

  it('excludes a reversed adjustment from the loss report', async () => {
    const created = await adjust(-2, 'OTHER', 'Erreur à annuler');
    expect(created.status).toBe(201);
    const today = businessDateISO();
    const before = await request(app).get(`/api/reports/shrinkage?from=${today}&to=${today}`);
    expect(before.body.summary.count).toBe(1);

    const adjustments = await request(app).get('/api/inventory/adjustments');
    const adjustment = adjustments.body.find((row: any) => row.quantity_delta === -2);
    expect(adjustment).toBeTruthy();
    const reversed = await request(app)
      .delete(`/api/inventory/adjustments/${adjustment.id}`)
      .send({ reason: 'Erreur de saisie' });
    expect(reversed.status).toBe(200);

    const after = await request(app).get(`/api/reports/shrinkage?from=${today}&to=${today}`);
    expect(after.status).toBe(200);
    expect(after.body.summary.count).toBe(0);
    expect(after.body.rows).toEqual([]);
  });
});

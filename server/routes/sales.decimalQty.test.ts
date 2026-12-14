import { beforeEach, describe, expect, it } from 'vitest';
import { app, request, resetTestDb, getDb } from '../../tests/testApp.js';
import { getSkuStock, recordStockMove } from '../services/stockLedgerService.js';

/**
 * T7 (audit fix 2026-12): fractional entered quantities are allowed only where
 * they make sense. Precedence: UoM override → SKU allow_decimal_qty → default
 * derived from the unit (kg/g/L/mL/m/m²/m³ allow; pieces/packs do not).
 * Enforced online; offline replays are accepted and flagged.
 */

let sessionId = '';

async function createProduct(skuOverrides: Record<string, any> = {}, name = 'Produit décimal') {
  const res = await request(app).post('/api/catalog-v2/products').send({
    name,
    item_type: 'SIMPLE',
    skus: [{
      code: `SKU-DEC-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
      base_uom: 'pc',
      retail_price: 10,
      wholesale_price: 8,
      ...skuOverrides
    }]
  });
  expect(res.status).toBe(201);
  return res.body.skus[0];
}

function sell(body: any) {
  return request(app).post('/api/sales').send({ session_id: sessionId, ...body });
}

describe('decimal quantity policy (T7)', () => {
  beforeEach(async () => {
    resetTestDb();
    const opened = await request(app).post('/api/register/open')
      .send({ counter_name: 'Countertop', opening_cash: 0 });
    sessionId = opened.body.id;
  });

  it('rejects half a piece online and accepts a third of a kilogram', async () => {
    const piece = await createProduct({ base_uom: 'pc' });
    recordStockMove(getDb(), { skuId: piece.id, qtyBase: 10, unitCost: 1, moveType: 'OPENING' });
    const half = await sell({ items: [{ sku_id: piece.id, quantity: 0.5, unit_price: 10 }], cash_paid: 5 });
    expect(half.status).toBe(400);
    expect(half.body.code).toBe('DECIMAL_QTY_NOT_ALLOWED');
    expect(getSkuStock(getDb(), piece.id)).toBe(10);

    const kg = await createProduct({ base_uom: 'kg' });
    recordStockMove(getDb(), { skuId: kg.id, qtyBase: 10, unitCost: 1, moveType: 'OPENING' });
    const third = await sell({ items: [{ sku_id: kg.id, quantity: 0.333, unit_price: 10 }], cash_paid: 3.33 });
    expect(third.status).toBe(201);
    expect(getSkuStock(getDb(), kg.id)).toBeCloseTo(9.667, 3);
  });

  it('still sells whole packs, and fractional packs only with a UoM override', async () => {
    const pack = await createProduct({
      base_uom: 'pc',
      uoms: [{ uom: 'carton', factor_to_base: 12, use_for_sale: true }]
    });
    recordStockMove(getDb(), { skuId: pack.id, qtyBase: 48, unitCost: 1, moveType: 'OPENING' });
    const carton = pack.uoms.find((u: any) => u.uom === 'carton');
    const whole = await sell({ items: [{ sku_id: pack.id, uom_id: carton.id, quantity: 1, unit_price: 120 }], cash_paid: 120 });
    expect(whole.status).toBe(201);
    expect(getSkuStock(getDb(), pack.id)).toBe(36);

    const halfPack = await sell({ items: [{ sku_id: pack.id, uom_id: carton.id, quantity: 0.5, unit_price: 120 }], cash_paid: 60 });
    expect(halfPack.status).toBe(400);
    expect(halfPack.body.code).toBe('DECIMAL_QTY_NOT_ALLOWED');

    const overridden = await createProduct({
      base_uom: 'pc',
      uoms: [{ uom: 'carton', factor_to_base: 12, use_for_sale: true, allow_decimal_qty: 1 }]
    });
    recordStockMove(getDb(), { skuId: overridden.id, qtyBase: 48, unitCost: 1, moveType: 'OPENING' });
    const halfCarton = overridden.uoms.find((u: any) => u.uom === 'carton');
    const half = await sell({ items: [{ sku_id: overridden.id, uom_id: halfCarton.id, quantity: 0.5, unit_price: 120 }], cash_paid: 60 });
    expect(half.status).toBe(201);
    expect(getSkuStock(getDb(), overridden.id)).toBe(42);
  });

  it('honours SKU-level override over the unit default, and UoM override over the SKU', async () => {
    const loosePieces = await createProduct({ base_uom: 'pc', allow_decimal_qty: 1 });
    recordStockMove(getDb(), { skuId: loosePieces.id, qtyBase: 10, unitCost: 1, moveType: 'OPENING' });
    const half = await sell({ items: [{ sku_id: loosePieces.id, quantity: 0.5, unit_price: 10 }], cash_paid: 5 });
    expect(half.status).toBe(201);

    const strictKg = await createProduct({ base_uom: 'kg', allow_decimal_qty: 0 });
    recordStockMove(getDb(), { skuId: strictKg.id, qtyBase: 10, unitCost: 1, moveType: 'OPENING' });
    const denied = await sell({ items: [{ sku_id: strictKg.id, quantity: 0.5, unit_price: 10 }], cash_paid: 5 });
    expect(denied.status).toBe(400);
    expect(denied.body.code).toBe('DECIMAL_QTY_NOT_ALLOWED');

    const overriddenKg = await createProduct({
      base_uom: 'kg',
      allow_decimal_qty: 0,
      uoms: [{ uom: 'kg', factor_to_base: 1, use_for_sale: true, allow_decimal_qty: 1 }]
    });
    recordStockMove(getDb(), { skuId: overriddenKg.id, qtyBase: 10, unitCost: 1, moveType: 'OPENING' });
    const kgUom = overriddenKg.uoms.find((u: any) => u.uom === 'kg');
    const allowed = await sell({ items: [{ sku_id: overriddenKg.id, uom_id: kgUom.id, quantity: 0.5, unit_price: 10 }], cash_paid: 5 });
    expect(allowed.status).toBe(201);
  });

  it('edits the SKU policy through the SKU endpoint (including clearing back to the unit default)', async () => {
    const kg = await createProduct({ base_uom: 'kg' });
    recordStockMove(getDb(), { skuId: kg.id, qtyBase: 10, unitCost: 1, moveType: 'OPENING' });

    const strict = await request(app).put(`/api/catalog-v2/skus/${kg.id}`).send({ allow_decimal_qty: 0 });
    expect(strict.status).toBe(200);
    expect(strict.body.allow_decimal_qty).toBe(0);
    const denied = await sell({ items: [{ sku_id: kg.id, quantity: 0.5, unit_price: 10 }], cash_paid: 5 });
    expect(denied.status).toBe(400);

    const cleared = await request(app).put(`/api/catalog-v2/skus/${kg.id}`).send({ allow_decimal_qty: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.allow_decimal_qty).toBeNull();
    const allowed = await sell({ items: [{ sku_id: kg.id, quantity: 0.5, unit_price: 10 }], cash_paid: 5 });
    expect(allowed.status).toBe(201);
  });

  it('accepts and flags a fractional piece sale replayed from offline sync', async () => {
    const piece = await createProduct({ base_uom: 'pc' });
    recordStockMove(getDb(), { skuId: piece.id, qtyBase: 10, unitCost: 1, moveType: 'OPENING' });
    const res = await request(app).post('/api/sync/flush').send({
      operations: [{
        temp_client_id: 'off-decimal-piece',
        action_type: 'SALE',
        payload: {
          temp_client_id: 'off-decimal-piece',
          client_request_id: 'off-decimal-piece',
          session_id: sessionId,
          date: new Date().toISOString(),
          items: [{ sku_id: piece.id, quantity: 0.5, unit_price: 10 }],
          cash_paid: 5
        }
      }]
    });
    expect(res.body.failed).toHaveLength(0);
    expect(res.body.reconciled).toHaveLength(1);
    const sale: any = getDb().prepare("SELECT id FROM sales WHERE synced_from_client_id = 'off-decimal-piece'").get();
    expect(sale).toBeTruthy();
    const flag: any = getDb().prepare(`
      SELECT exception_type FROM audit_log
      WHERE entity_type = 'SALE' AND entity_id = ? AND exception_type = 'SYNC_DECIMAL_QTY'
    `).get(sale.id);
    expect(flag).toBeTruthy();
  });

  it('imports allow_decimal_qty from CSV and rejects invalid values atomically', async () => {
    const csv = [
      'name,sku_code,base_uom,retail_price,allow_decimal_qty',
      'Pièces libres,SIMPLE-DEC-1,pc,10,1',
      'Kilos stricts,SIMPLE-DEC-2,kg,10,0'
    ].join('\n');
    const res = await request(app).post('/api/import/articles').send({ csv });
    expect(res.status).toBe(200);
    const db = getDb();
    const loose: any = db.prepare("SELECT * FROM skus WHERE code = 'SIMPLE-DEC-1'").get();
    const strict: any = db.prepare("SELECT * FROM skus WHERE code = 'SIMPLE-DEC-2'").get();
    expect(loose.allow_decimal_qty).toBe(1);
    expect(strict.allow_decimal_qty).toBe(0);
    recordStockMove(db, { skuId: loose.id, qtyBase: 10, unitCost: 1, moveType: 'OPENING' });
    const accepted = await sell({ items: [{ sku_id: loose.id, quantity: 0.5, unit_price: 10 }], cash_paid: 5 });
    expect(accepted.status).toBe(201);

    const badCsv = [
      'name,sku_code,base_uom,retail_price,allow_decimal_qty',
      'Bon,SIMPLE-DEC-3,pc,10,1',
      'Mauvais,SIMPLE-DEC-4,pc,10,peut-etre'
    ].join('\n');
    const bad = await request(app).post('/api/import/articles').send({ csv: badCsv });
    expect(bad.status).toBe(422);
    expect(bad.body.valid).toBe(false);
    expect(db.prepare("SELECT COUNT(*) AS c FROM skus WHERE code = 'SIMPLE-DEC-3'").get()).toMatchObject({ c: 0 });
  });
});

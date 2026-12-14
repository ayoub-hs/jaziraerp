import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { recordStockMove, getSkuStock } from './stockLedgerService.js';

/**
 * T31 (audit fix 2026-12): production reads cost and writes moves at the
 * chosen location (default main). Stock at other locations is untouched,
 * the location is persisted on the order, and lot selection follows it.
 */

async function product(name: string, code: string, skuOverrides: Record<string, any> = {}) {
  const res = await request(app).post('/api/catalog-v2/products').send({
    name,
    item_type: 'SIMPLE',
    skus: [{ code, base_uom: 'pc', retail_price: 10, wholesale_price: 8, cost_reference: 5, ...skuOverrides }]
  });
  expect(res.status).toBe(201);
  return res.body.skus[0];
}

function addLocation(id: string, name: string, active = 1) {
  const t = new Date().toISOString();
  getDb().prepare(`
    INSERT INTO stock_locations (id, name, type, parent_id, active, created_at)
    VALUES (?, ?, 'STORE', NULL, ?, ?)
    ON CONFLICT(id) DO UPDATE SET active = excluded.active
  `).run(id, name, active, t);
}

async function makeBom(outputId: string, componentId: string) {
  const bom = await request(app).post('/api/production/boms').send({
    output_sku_id: outputId,
    output_qty: 1,
    lines: [{ component_sku_id: componentId, qty_base: 2 }]
  });
  expect(bom.status).toBe(201);
  return bom.body.id as string;
}

const produceRoute = (body: any) => request(app).post('/api/production/batches').send(body);

describe('production location (T31)', () => {
  beforeEach(async () => {
    resetTestDb();
    addLocation('loc-b', 'Atelier B');
    // Materialize loc-main through a harmless move path check in each test below.
  });

  it('reads cost and consumes at the chosen location only, persisting it on the order', async () => {
    const component = await product('Composant lieu', 'SKU-T31-COMP');
    const output = await product('Sortie lieu', 'SKU-T31-OUT');
    recordStockMove(getDb(), { skuId: component.id, qtyBase: 10, unitCost: 3, moveType: 'OPENING', locationId: 'loc-b' });
    recordStockMove(getDb(), { skuId: component.id, qtyBase: 10, unitCost: 7, moveType: 'OPENING' }); // main @7
    const bomId = await makeBom(output.id, component.id);

    const order = await produceRoute({ bom_id: bomId, qty_planned: 2, location_id: 'loc-b' });
    expect(order.status).toBe(201);
    expect(order.body.input_cost).toBe(12); // 4 × B average 3.000, not main 7.000
    expect(order.body.location_id).toBe('loc-b');
    expect(getSkuStock(getDb(), component.id, 'loc-b')).toBe(6);
    expect(getSkuStock(getDb(), component.id)).toBe(10); // main untouched
    expect(getSkuStock(getDb(), output.id, 'loc-b')).toBe(2);
    expect(getSkuStock(getDb(), output.id)).toBe(0);

    const row: any = getDb().prepare('SELECT location_id FROM production_orders WHERE id = ?').get(order.body.id);
    expect(row.location_id).toBe('loc-b');
  });

  it('defaults to the main location when none is chosen', async () => {
    const component = await product('Composant défaut', 'SKU-T31-DEF');
    const output = await product('Sortie défaut', 'SKU-T31-OUT-D');
    recordStockMove(getDb(), { skuId: component.id, qtyBase: 10, unitCost: 3, moveType: 'OPENING', locationId: 'loc-b' });
    recordStockMove(getDb(), { skuId: component.id, qtyBase: 10, unitCost: 7, moveType: 'OPENING' });
    const bomId = await makeBom(output.id, component.id);

    const order = await produceRoute({ bom_id: bomId, qty_planned: 2 });
    expect(order.status).toBe(201);
    expect(order.body.input_cost).toBe(28); // main average 7.000
    expect(order.body.location_id).toBe('loc-main');
    expect(getSkuStock(getDb(), component.id)).toBe(6);
    expect(getSkuStock(getDb(), component.id, 'loc-b')).toBe(10);
  });

  it('rejects unknown or inactive locations with a 400 and no moves', async () => {
    const component = await product('Composant invalide', 'SKU-T31-INV');
    const output = await product('Sortie invalide', 'SKU-T31-OUT-I');
    recordStockMove(getDb(), { skuId: component.id, qtyBase: 10, unitCost: 2, moveType: 'OPENING', locationId: 'loc-b' });
    const bomId = await makeBom(output.id, component.id);

    const unknown = await produceRoute({ bom_id: bomId, qty_planned: 1, location_id: 'loc-ghost' });
    expect(unknown.status).toBe(400);
    expect(unknown.body.code).toBe('LOCATION_NOT_FOUND');

    addLocation('loc-off', 'Fermé', 0);
    const inactive = await produceRoute({ bom_id: bomId, qty_planned: 1, location_id: 'loc-off' });
    expect(inactive.status).toBe(400);

    expect(getSkuStock(getDb(), component.id, 'loc-b')).toBe(10);
    const orders: any = getDb().prepare('SELECT COUNT(*) AS c FROM production_orders').get();
    expect(orders.c).toBe(0);
  });

  it('scopes fiscal-origin consumption to the production location', async () => {
    getDb().prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('fiscal_origin_mode', 'ENABLED')").run();
    const component = await product('Composant origine lieu', 'SKU-T31-ORG');
    const output = await product('Sortie origine lieu', 'SKU-T31-OUT-O');
    recordStockMove(getDb(), { skuId: component.id, qtyBase: 10, unitCost: 3, moveType: 'OPENING', locationId: 'loc-b', stockOrigin: 'INVOICE' });
    recordStockMove(getDb(), { skuId: component.id, qtyBase: 10, unitCost: 2, moveType: 'OPENING', stockOrigin: 'NO_INVOICE' }); // main libre
    const bomId = await makeBom(output.id, component.id);

    const order = await produceRoute({ bom_id: bomId, qty_planned: 2, location_id: 'loc-b' });
    expect(order.status).toBe(201);
    expect(order.body.input_cost).toBe(12); // B invoiced @3
    expect(getSkuStock(getDb(), component.id, 'loc-b')).toBe(6);
    expect(getSkuStock(getDb(), component.id)).toBe(10); // main libre untouched
    const outInv: any = getDb().prepare(`
      SELECT COALESCE(SUM(qty),0) AS qty FROM stock_origin_levels
      WHERE sku_id = ? AND origin = 'INVOICE' AND location_id = 'loc-b'
    `).get(output.id);
    expect(Number(outInv.qty)).toBe(2);
  });

  it('finds lots only at the production location', async () => {
    const component = await product('Composant lot lieu', 'SKU-T31-LOT', { track_lots: true });
    const output = await product('Sortie lot lieu', 'SKU-T31-OUT-L', { track_lots: false });
    const t = new Date().toISOString();
    getDb().prepare(`
      INSERT INTO lots (id, sku_id, lot_code, is_default_lot, expiry_date, status, created_at, updated_at)
      VALUES ('lot-b', ?, 'LOT-B', 0, '2028-06-01', 'AVAILABLE', ?, ?)
    `).run(component.id, t, t);
    recordStockMove(getDb(), { skuId: component.id, qtyBase: 10, unitCost: 2, moveType: 'OPENING', locationId: 'loc-b', lotId: 'lot-b' });
    const bomId = await makeBom(output.id, component.id);

    const atMain = await produceRoute({ bom_id: bomId, qty_planned: 2 });
    expect(atMain.status).toBe(400);
    expect(atMain.body.code).toBe('LOT_INSUFFICIENT');

    const atB = await produceRoute({ bom_id: bomId, qty_planned: 2, location_id: 'loc-b' });
    expect(atB.status).toBe(201);
    expect(getSkuStock(getDb(), component.id, 'loc-b')).toBe(6);
  });

  it('previews cost at the chosen location', async () => {
    const component = await product('Composant aperçu', 'SKU-T31-PRE');
    const output = await product('Sortie aperçu', 'SKU-T31-OUT-P');
    recordStockMove(getDb(), { skuId: component.id, qtyBase: 10, unitCost: 3, moveType: 'OPENING', locationId: 'loc-b' });
    recordStockMove(getDb(), { skuId: component.id, qtyBase: 10, unitCost: 7, moveType: 'OPENING' });
    const bomId = await makeBom(output.id, component.id);

    const atB = await request(app).post('/api/production/cost-preview')
      .send({ bom_id: bomId, qty_planned: 1, location_id: 'loc-b' });
    expect(atB.status).toBe(200);
    expect(atB.body.lines[0].unit_cost).toBe(3);
    expect(atB.body.input_cost).toBe(6);

    const atMain = await request(app).post('/api/production/cost-preview')
      .send({ bom_id: bomId, qty_planned: 1 });
    expect(atMain.body.lines[0].unit_cost).toBe(7);
  });

  it('reversal restores quantities at the production location only', async () => {
    const component = await product('Composant retour', 'SKU-T31-REV');
    const output = await product('Sortie retour', 'SKU-T31-OUT-R');
    recordStockMove(getDb(), { skuId: component.id, qtyBase: 10, unitCost: 3, moveType: 'OPENING', locationId: 'loc-b' });
    recordStockMove(getDb(), { skuId: component.id, qtyBase: 10, unitCost: 7, moveType: 'OPENING' });
    const bomId = await makeBom(output.id, component.id);

    const order = await produceRoute({ bom_id: bomId, qty_planned: 2, location_id: 'loc-b' });
    expect(order.status).toBe(201);
    const reversed = await request(app).post(`/api/production/batches/${order.body.id}/reverse`).send({});
    expect(reversed.status).toBe(200);
    expect(getSkuStock(getDb(), component.id, 'loc-b')).toBe(10);
    expect(getSkuStock(getDb(), component.id)).toBe(10);
    expect(getSkuStock(getDb(), output.id, 'loc-b')).toBe(0);
  });
});

import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { recordStockMove } from './stockLedgerService.js';

/**
 * T30 (audit fix 2026-12): lot-tracked materials are consumed FEFO (manual
 * lot choices first), expired lots only with a reasoned override, short lots
 * refuse with a clear 4xx, and lot-tracked outputs get a recorded lot.
 * In ENABLED mode consumption is origin-first, FEFO within each pool.
 */

async function product(name: string, code: string, skuOverrides: Record<string, any> = {}) {
  const res = await request(app).post('/api/catalog-v2/products').send({
    name,
    item_type: 'SIMPLE',
    skus: [{
      code, base_uom: 'pc', retail_price: 10, wholesale_price: 8, cost_reference: 5,
      track_lots: true,
      ...skuOverrides
    }]
  });
  expect(res.status).toBe(201);
  return res.body.skus[0];
}

function makeLot(skuId: string, code: string, expiryDate: string | null): string {
  const id = `lot-${code.toLowerCase()}`;
  const t = new Date().toISOString();
  getDb().prepare(`
    INSERT INTO lots (id, sku_id, lot_code, is_default_lot, expiry_date, status, created_at, updated_at)
    VALUES (?, ?, ?, 0, ?, 'AVAILABLE', ?, ?)
  `).run(id, skuId, code, expiryDate, t, t);
  return id;
}

function seedLotStock(skuId: string, lotId: string, qty: number, unitCost: number, origin?: string) {
  recordStockMove(getDb(), {
    skuId, qtyBase: qty, unitCost, moveType: 'OPENING', lotId,
    ...(origin ? { stockOrigin: origin } : {})
  } as any);
}

function lotQty(skuId: string, lotId: string): number {
  const row: any = getDb().prepare(`
    SELECT COALESCE(SUM(qty),0) AS qty FROM stock_levels WHERE sku_id = ? AND lot_id = ?
  `).get(skuId, lotId);
  return Number(row.qty) || 0;
}

async function makeBom(outputId: string, componentId: string, qtyBase = 2) {
  const bom = await request(app).post('/api/production/boms').send({
    output_sku_id: outputId,
    output_qty: 1,
    lines: [{ component_sku_id: componentId, qty_base: qtyBase }]
  });
  expect(bom.status).toBe(201);
  return bom.body.id as string;
}

const produceRoute = (body: any) => request(app).post('/api/production/batches').send(body);

describe('production lot consumption (T30)', () => {
  beforeEach(() => resetTestDb());

  it('consumes a single lot instead of failing with a lot-required error', async () => {
    const component = await product('Composant lot', 'SKU-T30-COMP');
    const output = await product('Sortie lot', 'SKU-T30-OUT', { track_lots: false });
    const lot = makeLot(component.id, 'LOT-A', '2027-06-01');
    seedLotStock(component.id, lot, 10, 2);
    const bomId = await makeBom(output.id, component.id);

    const order = await produceRoute({ bom_id: bomId, qty_planned: 2 });
    expect(order.status).toBe(201);
    expect(lotQty(component.id, lot)).toBe(6);
    const move: any = getDb().prepare(`
      SELECT lot_id FROM stock_moves WHERE source_type = 'PRODUCTION_ORDER' AND move_type = 'PRODUCTION_CONSUME'
    `).get();
    expect(move.lot_id).toBe(lot);
  });

  it('consumes lots FEFO (earliest expiry first)', async () => {
    const component = await product('Composant FEFO', 'SKU-T30-FEFO');
    const output = await product('Sortie FEFO', 'SKU-T30-OUT-F', { track_lots: false });
    const early = makeLot(component.id, 'LOT-EARLY', '2027-06-01');
    const late = makeLot(component.id, 'LOT-LATE', '2028-06-01');
    seedLotStock(component.id, early, 3, 2);
    seedLotStock(component.id, late, 10, 2);
    const bomId = await makeBom(output.id, component.id);

    const order = await produceRoute({ bom_id: bomId, qty_planned: 3 }); // needs 6
    expect(order.status).toBe(201);
    expect(lotQty(component.id, early)).toBe(0);
    expect(lotQty(component.id, late)).toBe(7);
  });

  it('skips expired lots, and refuses clearly when only expired lots can cover', async () => {
    const component = await product('Composant exp', 'SKU-T30-EXP');
    const output = await product('Sortie exp', 'SKU-T30-OUT-E', { track_lots: false });
    const expired = makeLot(component.id, 'LOT-OLD', '2026-01-01');
    const fresh = makeLot(component.id, 'LOT-NEW', '2028-06-01');
    seedLotStock(component.id, expired, 10, 2);
    seedLotStock(component.id, fresh, 10, 2);
    const bomId = await makeBom(output.id, component.id);

    const order = await produceRoute({ bom_id: bomId, qty_planned: 2 });
    expect(order.status).toBe(201);
    expect(lotQty(component.id, expired)).toBe(10);
    expect(lotQty(component.id, fresh)).toBe(6);

    // Only the expired lot could cover now: clear 400, no partial consumption.
    const res = await produceRoute({ bom_id: bomId, qty_planned: 6 });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('LOT_INSUFFICIENT');
    expect(lotQty(component.id, expired)).toBe(10);
    expect(lotQty(component.id, fresh)).toBe(6);
  });

  it('consumes expired lots only with a reasoned override, audited', async () => {
    const component = await product('Composant override', 'SKU-T30-OVR');
    const output = await product('Sortie override', 'SKU-T30-OUT-O', { track_lots: false });
    const expired = makeLot(component.id, 'LOT-EXPIRED', '2026-01-01');
    const fresh = makeLot(component.id, 'LOT-FRESH', '2028-06-01');
    seedLotStock(component.id, expired, 10, 2);
    seedLotStock(component.id, fresh, 3, 2);
    const bomId = await makeBom(output.id, component.id);

    const noReason = await produceRoute({ bom_id: bomId, qty_planned: 3, allow_expired_lots: true });
    expect(noReason.status).toBe(400);
    expect(noReason.body.code).toBe('EXPIRED_LOT_OVERRIDE_REASON_REQUIRED');

    const order = await produceRoute({
      bom_id: bomId, qty_planned: 3, // needs 6: fresh 3 first, then expired 3
      allow_expired_lots: { reason: 'Inspection qualité fournisseur' }
    });
    expect(order.status).toBe(201);
    expect(lotQty(component.id, fresh)).toBe(0);
    expect(lotQty(component.id, expired)).toBe(7);
    const flag: any = getDb().prepare(`
      SELECT severity, metadata_json FROM audit_log
      WHERE entity_type = 'PRODUCTION_ORDER' AND entity_id = ? AND exception_type = 'PRODUCTION_EXPIRED_LOT_CONSUMED'
    `).get(order.body.id);
    expect(flag.severity).toBe('WARNING');
    expect(JSON.parse(flag.metadata_json).reason).toBe('Inspection qualité fournisseur');
  });

  it('honours manual lot choices before FEFO for the remainder', async () => {
    const component = await product('Composant manuel', 'SKU-T30-MAN');
    const output = await product('Sortie manuelle', 'SKU-T30-OUT-M', { track_lots: false });
    const first = makeLot(component.id, 'LOT-FIRST', '2027-06-01');
    const chosen = makeLot(component.id, 'LOT-CHOSEN', '2028-06-01');
    seedLotStock(component.id, first, 10, 2);
    seedLotStock(component.id, chosen, 2, 2);
    const bomId = await makeBom(output.id, component.id);

    const order = await produceRoute({
      bom_id: bomId, qty_planned: 2, // needs 4: chosen 2 first, then FEFO first 2
      lot_choices: { [component.id]: [chosen] }
    });
    expect(order.status).toBe(201);
    expect(lotQty(component.id, chosen)).toBe(0);
    expect(lotQty(component.id, first)).toBe(8);
  });

  it('generates and records an output lot for lot-tracked outputs, or uses the given code', async () => {
    const component = await product('Composant sortie', 'SKU-T30-COMP2', { track_lots: false });
    const output = await product('Sortie tracée', 'SKU-T30-OUTLOT');
    recordStockMove(getDb(), { skuId: component.id, qtyBase: 20, unitCost: 2, moveType: 'OPENING' });
    const bomId = await makeBom(output.id, component.id);

    const generated = await produceRoute({ bom_id: bomId, qty_planned: 2 });
    expect(generated.status).toBe(201);
    expect(generated.body.output_lot_id).toBeTruthy();
    const generatedLot: any = getDb().prepare('SELECT * FROM lots WHERE id = ?').get(generated.body.output_lot_id);
    expect(generatedLot.lot_code).toMatch(/^PROD-/);
    expect(lotQty(output.id, generated.body.output_lot_id)).toBe(2);

    const explicit = await produceRoute({
      bom_id: bomId, qty_planned: 1,
      output_lot_code: 'LOT-OUT-1', output_expiry_date: '2027-12-31'
    });
    expect(explicit.status).toBe(201);
    const explicitLot: any = getDb().prepare('SELECT * FROM lots WHERE id = ?').get(explicit.body.output_lot_id);
    expect(explicitLot).toMatchObject({ lot_code: 'LOT-OUT-1', expiry_date: '2027-12-31' });
    expect(lotQty(output.id, explicit.body.output_lot_id)).toBe(1);
  });

  it('in ENABLED mode consumes invoiced portions FEFO before any libre portion', async () => {
    getDb().prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('fiscal_origin_mode', 'ENABLED')").run();
    const component = await product('Composant origine', 'SKU-T30-ORG');
    const output = await product('Sortie origine', 'SKU-T30-OUT-O2', { track_lots: false });
    const lotA = makeLot(component.id, 'LOT-A', '2027-06-01');
    const lotB = makeLot(component.id, 'LOT-B', '2028-06-01');
    seedLotStock(component.id, lotA, 3, 3, 'INVOICE');
    seedLotStock(component.id, lotA, 3, 2, 'NO_INVOICE');
    seedLotStock(component.id, lotB, 10, 4, 'INVOICE');
    const bomId = await makeBom(output.id, component.id);

    const order = await produceRoute({ bom_id: bomId, qty_planned: 3 }); // needs 6
    expect(order.status).toBe(201);
    // Invoiced-first FEFO: LOT-A invoiced 3, then LOT-B invoiced 3; libre untouched.
    expect(lotQty(component.id, lotA)).toBe(3);
    expect(lotQty(component.id, lotB)).toBe(7);
    const libreA: any = getDb().prepare(`
      SELECT COALESCE(SUM(qty),0) AS qty FROM stock_origin_levels
      WHERE sku_id = ? AND lot_id = ? AND origin = 'NO_INVOICE'
    `).get(component.id, lotA);
    expect(Number(libreA.qty)).toBe(3);
    // All consumed value was invoiced → output is fully invoiced stock.
    const outInv: any = getDb().prepare(`
      SELECT COALESCE(SUM(qty),0) AS qty FROM stock_origin_levels WHERE sku_id = ? AND origin = 'INVOICE'
    `).get(output.id);
    expect(Number(outInv.qty)).toBe(3);
  });

  it('restores lot quantities exactly on reversal', async () => {
    const component = await product('Composant réversible', 'SKU-T30-REV');
    const output = await product('Sortie réversible', 'SKU-T30-OUT-R', { track_lots: false });
    const early = makeLot(component.id, 'LOT-R-EARLY', '2027-06-01');
    const late = makeLot(component.id, 'LOT-R-LATE', '2028-06-01');
    seedLotStock(component.id, early, 3, 2);
    seedLotStock(component.id, late, 10, 2);
    const bomId = await makeBom(output.id, component.id);

    const order = await produceRoute({ bom_id: bomId, qty_planned: 3 });
    expect(order.status).toBe(201);
    expect(lotQty(component.id, early)).toBe(0);
    expect(lotQty(component.id, late)).toBe(7);

    const reversed = await request(app).post(`/api/production/batches/${order.body.id}/reverse`).send({});
    expect(reversed.status).toBe(200);
    expect(lotQty(component.id, early)).toBe(3);
    expect(lotQty(component.id, late)).toBe(10);
  });
});

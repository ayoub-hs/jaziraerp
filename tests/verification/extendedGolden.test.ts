import fs from 'fs';
import path from 'path';
import { beforeEach, describe, expect, it } from 'vitest';
import { app, request, resetTestDb } from '../testApp.js';
import { seedWorld, openSession } from './invariants/harness.js';
import { computeSale, toM } from '../oracle/money.js';

const golden = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../golden/inventory-v2-extended.json'), 'utf8')
).scenarios;

function m(value: unknown): number {
  return toM(Number(value));
}

describe('extended v2 goldens', () => {
  let db: any;
  let sessionId: string;

  beforeEach(async () => {
    db = resetTestDb();
    seedWorld(db);
    sessionId = await openSession();
  });

  it('virtual bundle sale moves components and freezes the tax', async () => {
    const sale = await request(app).post('/api/sales').send({
      session_id: sessionId,
      items: [{ sku_id: 'bundle-1', quantity: 1, unit_price: 30 }],
      cash_paid: 30
    });
    expect(sale.status).toBe(201);
    expect(m(sale.body.total_ttc)).toBe(m(golden.virtual_bundle_sale.total_ttc));
    expect(m(sale.body.subtotal_ht)).toBe(m(golden.virtual_bundle_sale.subtotal_ht));
    expect(m(sale.body.tva_amount)).toBe(m(golden.virtual_bundle_sale.tva_amount));
    const moves = db.prepare(`
      SELECT sku_id, qty_base FROM stock_moves
      WHERE source_type = 'SALE' AND source_id = ? AND move_type = 'SALE_BUNDLE_COMPONENT'
      ORDER BY sku_id
    `).all(sale.body.sale_id);
    expect(moves.map((row: any) => ({ sku_id: row.sku_id, qty_base: m(row.qty_base) })))
      .toEqual(golden.virtual_bundle_sale.component_moves.map((row: any) => ({
        sku_id: row.sku_id,
        qty_base: Math.round(row.qty_base * 1000)
      })));
  });

  it('UoM pack sale keeps the entered pack price and deducts base units', async () => {
    const sale = await request(app).post('/api/sales').send({
      session_id: sessionId,
      items: [{ sku_id: 'sku-pack', uom_id: 'sku-pack::carton', quantity: 1, unit_price: 30 }],
      cash_paid: 30
    });
    expect(sale.status).toBe(201);
    const line = sale.body.items[0];
    expect(m(line.unit_price)).toBe(m(golden.uom_pack_sale.unit_price));
    expect(Number(line.pack_multiplier)).toBe(golden.uom_pack_sale.pack_multiplier);
    expect(m(line.base_stock_deducted)).toBe(m(golden.uom_pack_sale.base_stock_deducted));
    expect(m(sale.body.total_ttc)).toBe(m(golden.uom_pack_sale.total_ttc));
  });

  it('multi-rate global discount matches the hand-computed allocation', async () => {
    const sale = await request(app).post('/api/sales').send({
      session_id: sessionId,
      items: [
        { sku_id: 'sku-a', quantity: 1, unit_price: 10 },
        { sku_id: 'sku-b', quantity: 1, unit_price: 20 },
        { sku_id: 'sku-zero', quantity: 1, unit_price: 30 }
      ],
      total_discount: 7,
      cash_paid: 53
    });
    expect(sale.status).toBe(201);
    expect(m(sale.body.total_ttc)).toBe(m(golden.multi_rate_global_discount.total_ttc));
    expect(m(sale.body.subtotal_ht)).toBe(m(golden.multi_rate_global_discount.subtotal_ht));
    expect(m(sale.body.tva_amount)).toBe(m(golden.multi_rate_global_discount.tva_amount));
    const lines = db.prepare(
      'SELECT discount_allocated, net_total, tax_total FROM sale_items WHERE sale_id = ? ORDER BY rowid'
    ).all(sale.body.sale_id);
    expect(lines.map((line: any) => [
      m(line.discount_allocated), m(line.net_total), m(line.tax_total)
    ])).toEqual(golden.multi_rate_global_discount.lines.map((line: any) => [
      m(line.discount_allocated), m(line.net_total), m(line.tax_total)
    ]));
    const oracle = computeSale([
      { lineTotal: 10, ratePercent: 19 },
      { lineTotal: 20, ratePercent: 13 },
      { lineTotal: 30, ratePercent: 0 }
    ], 7);
    expect(m(sale.body.total_ttc)).toBe(oracle.totalTtcM);
  });

  it('landed-cost purchase matches the payable and stock gain golden', async () => {
    const purchase = await request(app).post('/api/purchases').send({
      supplier_id: 'sup-harness',
      payment_status: 'PAID',
      items: [{ sku_id: 'sku-a', quantity: 10, unit_cost: 2 }]
    });
    expect(purchase.status).toBe(201);
    expect(m(purchase.body.subtotal_ht)).toBe(m(golden.landed_cost_purchase.subtotal_ht));
    expect(m(purchase.body.tva_amount)).toBe(m(golden.landed_cost_purchase.tva_amount));
    expect(m(purchase.body.tax_amount)).toBe(m(golden.landed_cost_purchase.tax_amount));
    expect(m(purchase.body.total_amount)).toBe(m(golden.landed_cost_purchase.total_amount));
    const row: any = db.prepare('SELECT non_recoverable_tax_amount FROM purchases WHERE id = ?').get(purchase.body.id);
    expect(m(row.non_recoverable_tax_amount)).toBe(m(golden.landed_cost_purchase.non_recoverable_tax_amount));
    const move: any = db.prepare(
      "SELECT unit_cost, total_cost FROM stock_moves WHERE source_type = 'PURCHASE' AND source_id = ?"
    ).get(purchase.body.id);
    expect(m(move.total_cost)).toBe(m(golden.landed_cost_purchase.stock_gain));
    expect(m(move.unit_cost)).toBe(m(golden.landed_cost_purchase.unit_cost));
  });

  it('production costing matches the consumed-value golden', async () => {
    const bom = await request(app).post('/api/production/boms').send({
      output_sku_id: 'output-1',
      output_qty: 1,
      lines: [
        { component_sku_id: 'raw-1', qty_base: 2 },
        { component_sku_id: 'raw-2', qty_base: 1 }
      ]
    });
    expect(bom.status).toBe(201);
    const produced = await request(app).post('/api/production/batches').send({
      bom_id: bom.body.id,
      qty_planned: 1
    });
    expect(produced.status).toBe(201);
    expect(m(produced.body.input_cost)).toBe(m(golden.production_costing.input_cost));
    const move: any = db.prepare(
      "SELECT qty_base, unit_cost, total_cost FROM stock_moves WHERE move_type = 'PRODUCTION_OUTPUT' AND source_id = ?"
    ).get(produced.body.id);
    expect(m(move.qty_base)).toBe(m(golden.production_costing.output_qty));
    expect(m(move.total_cost)).toBe(m(golden.production_costing.output_value));
    expect(m(move.unit_cost)).toBe(m(golden.production_costing.unit_cost));
  });
});

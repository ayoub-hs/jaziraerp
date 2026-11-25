import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, resetTestDb, getDb } from '../../tests/testApp.js';
import { generateBarcode, isValidBarcode } from '../utils/barcode.js';
import { seedSku, skuStock } from '../../tests/fixtures/catalogV2.js';

async function createProduct(body: any) {
  return request(app).post('/api/catalog-v2/products').send(body);
}

function baseSku(overrides: Record<string, any> = {}) {
  return {
    code: `SKU-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
    base_uom: 'pc',
    retail_price: 2.5,
    wholesale_price: 2.1,
    ...overrides
  };
}

describe('Products → SKU catalogue module (v2 HTTP Routes)', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('generates valid Code-128 barcode strings', () => {
    const code = generateBarcode('SHSP');
    expect(code.startsWith('SHSP-')).toBe(true);
    expect(isValidBarcode(code)).toBe(true);
  });

  it('creates a manufactured product and a resale product', async () => {
    const mfg = await createProduct({
      name: 'Lavender Floor Cleaner',
      item_type: 'SIMPLE',
      stock_role: 'FINISHED',
      skus: [baseSku({ code: 'SKU-LAV-1L', variant_label: '1L', base_uom: 'L' })]
    });
    expect(mfg.status).toBe(201);
    expect(mfg.body.stock_role).toBe('FINISHED');
    expect(mfg.body.skus).toHaveLength(1);

    const resale = await createProduct({
      name: 'Microfiber Cloth Blue',
      item_type: 'SIMPLE',
      stock_role: 'GOODS',
      skus: [baseSku({ code: 'SKU-MICRO-1' })]
    });
    expect(resale.status).toBe(201);
    expect(resale.body.stock_role).toBe('GOODS');

    const list = await request(app).get('/api/catalog-v2/products');
    expect(list.status).toBe(200);
    expect(list.body.some((p: any) => p.id === mfg.body.id)).toBe(true);
    expect(list.body.some((p: any) => p.id === resale.body.id)).toBe(true);
  });

  it('handles liquid sizes as separate SKUs with independent stock counts', async () => {
    const db = getDb();
    const created = [];
    for (const [code, label, price] of [
      ['SKU-DISH-1L', '1L', 2.5],
      ['SKU-DISH-15L', '1.5L', 3.5],
      ['SKU-DISH-2L', '2L', 4.5]
    ] as const) {
      const product = await createProduct({
        name: `Dish Soap Lemon ${label}`,
        item_type: 'SIMPLE',
        stock_role: 'FINISHED',
        skus: [baseSku({ code, variant_label: label, base_uom: 'L', retail_price: price })]
      });
      expect(product.status).toBe(201);
      created.push(product.body.skus[0]);
    }
    const [oneL, oneFiveL, twoL] = created;
    for (const [sku, qty] of [[oneL, 50], [oneFiveL, 30], [twoL, 20]] as const) {
      const move = await request(app).post('/api/catalog-v2/stock/move').send({
        sku_id: sku.id,
        qty_base: qty,
        unit_cost: 1.5,
        move_type: 'OPENING'
      });
      expect(move.status).toBe(201);
    }

    const session = await request(app).post('/api/register/open').send({ counter_name: 'Countertop', opening_cash: 0 });
    const sale = await request(app).post('/api/sales').send({
      session_id: session.body.id,
      items: [{ sku_id: twoL.id, quantity: 5, unit_price: 4.5 }],
      cash_paid: 22.5
    });
    expect(sale.status).toBe(201);

    expect(skuStock(db, oneL.id)).toBe(50);
    expect(skuStock(db, oneFiveL.id)).toBe(30);
    expect(skuStock(db, twoL.id)).toBe(15);
  });

  it('rejects non-positive UoM factors and negative price overrides', async () => {
    const zeroFactor = await createProduct({
      name: 'Bad UoM',
      item_type: 'SIMPLE',
      skus: [baseSku({ uoms: [{ uom: 'Box', factor_to_base: 0 }] })]
    });
    expect(zeroFactor.status).toBe(400);

    const negativeOverride = await createProduct({
      name: 'Bad Override',
      item_type: 'SIMPLE',
      skus: [baseSku({ uoms: [{ uom: 'Box', factor_to_base: 12, retail_price_override: -1 }] })]
    });
    expect(negativeOverride.status).toBe(400);
  });

  it('shares piece stock across carton UoMs', async () => {
    const db = getDb();
    const product = await createProduct({
      name: 'Piece Product',
      item_type: 'SIMPLE',
      skus: [baseSku({
        code: 'SKU-PIECE-BOX',
        stock_policy: 'ALLOW_NEGATIVE',
        uoms: [
          { id: 'uom-piece-6', uom: 'Pack of 6', factor_to_base: 6 },
          { id: 'uom-piece-12', uom: 'Box of 12', factor_to_base: 12, retail_price_override: 27 }
        ]
      })]
    });
    expect(product.status).toBe(201);
    const sku = product.body.skus[0];
    const carton = sku.uoms.find((u: any) => u.uom === 'Box of 12');
    expect(carton).toBeDefined();
    const opening = await request(app).post('/api/catalog-v2/stock/move').send({
      sku_id: sku.id, qty_base: 50, unit_cost: 1, move_type: 'OPENING'
    });
    expect(opening.status).toBe(201);

    const session = await request(app).post('/api/register/open').send({ counter_name: 'Countertop', opening_cash: 0 });
    const sale = await request(app).post('/api/sales').send({
      session_id: session.body.id,
      items: [{ sku_id: sku.id, uom_id: carton.id, quantity: 2, unit_price: 27 }],
      cash_paid: 54
    });
    expect(sale.status).toBe(201);
    expect(skuStock(db, sku.id)).toBe(26);

    const item: any = getDb().prepare('SELECT qty_base, pack_multiplier FROM sale_items WHERE sale_id = ?').get(sale.body.id);
    expect(item.pack_multiplier).toBe(12);
    expect(item.qty_base).toBe(24);
  });

  it('triggers low-stock alert when stock crosses the SKU threshold', async () => {
    seedSku(getDb(), {
      skuId: 'sku-low-stock',
      productName: 'Low Stock Product',
      retailPrice: 5,
      stockQty: 3,
      stockCost: 2
    });
    getDb().prepare('UPDATE skus SET min_stock = 5 WHERE id = ?').run('sku-low-stock');

    const low = await request(app).get('/api/catalog-v2/products?low_stock=true');
    expect(low.status).toBe(200);
    const product = low.body.find((p: any) => p.skus?.some((s: any) => s.id === 'sku-low-stock'));
    expect(product).toBeDefined();
    expect(product.skus[0].is_low_stock).toBe(1);
  });

  it('enables barcode lookup for a SKU and its UoM', async () => {
    const product = await createProduct({
      name: 'Scanned Product',
      item_type: 'SIMPLE',
      skus: [baseSku({
        code: 'SKU-SCAN-1',
        stock_policy: 'ALLOW_NEGATIVE',
        barcodes: [
          { barcode: '6191234567890', is_primary: true },
          { barcode: '6191234567899', uom: 'Box of 12' }
        ],
        uoms: [{ id: 'uom-scan-12', uom: 'Box of 12', factor_to_base: 12 }]
      })]
    });
    expect(product.status).toBe(201);

    const base = await request(app).get('/api/catalog-v2/lookup/6191234567890');
    expect(base.status).toBe(200);
    expect(base.body.code).toBe('SKU-SCAN-1');
    expect(base.body.barcode).toBe('6191234567890');

    const pack = await request(app).get('/api/catalog-v2/lookup/6191234567899');
    expect(pack.status).toBe(200);
    expect(pack.body.matched_uom.factor_to_base).toBe(12);
  });

  it('saves and updates the manual cost on a SKU', async () => {
    const product = await createProduct({
      name: 'Cost Product',
      item_type: 'SIMPLE',
      skus: [baseSku({ code: 'SKU-COST-1', cost_reference: 3 })]
    });
    expect(product.status).toBe(201);
    expect(product.body.skus[0].cost_reference).toBe(3);

    const updated = await request(app)
      .put(`/api/catalog-v2/skus/${product.body.skus[0].id}`)
      .send({ cost_reference: 4.5 });
    expect(updated.status).toBe(200);
    expect(updated.body.cost_reference).toBe(4.5);
  });

  it('toggles product and SKU active flags with active filtering', async () => {
    const product = await createProduct({
      name: 'Toggle Product',
      item_type: 'SIMPLE',
      skus: [baseSku({ code: 'SKU-TOGGLE-A', variant_label: 'A' })]
    });
    expect(product.status).toBe(201);

    const off = await request(app).post(`/api/catalog-v2/products/${product.body.id}/deactivate`).send({});
    expect(off.status).toBe(200);
    const activeList = await request(app).get('/api/catalog-v2/products');
    expect(activeList.body.some((p: any) => p.id === product.body.id)).toBe(false);

    const on = await request(app).post(`/api/catalog-v2/products/${product.body.id}/activate`).send({});
    expect(on.status).toBe(200);
    const allList = await request(app).get('/api/catalog-v2/products?active=all');
    expect(allList.body.some((p: any) => p.id === product.body.id)).toBe(true);

    const skuOff = await request(app)
      .put(`/api/catalog-v2/skus/${product.body.skus[0].id}`)
      .send({ active: 0 });
    expect(skuOff.status).toBe(200);
    expect(skuOff.body.active).toBe(0);
  });

  it('derives the produced cost from BOM component costs instead of a manual zero', async () => {
    const db = getDb();
    seedSku(db, {
      skuId: 'sku-component',
      productName: 'Component',
      retailPrice: 5,
      stockQty: 100,
      stockCost: 5
    });
    const output = await createProduct({
      name: 'Manufactured Output',
      item_type: 'SIMPLE',
      stock_role: 'FINISHED',
      skus: [baseSku({ code: 'SKU-OUTPUT-1', base_uom: 'pc', retail_price: 20, cost_reference: 0 })]
    });
    expect(output.status).toBe(201);
    const bom = await request(app).post('/api/production/boms').send({
      output_sku_id: output.body.skus[0].id,
      output_qty: 1,
      lines: [{ component_sku_id: 'sku-component', qty_base: 2 }]
    });
    expect(bom.status).toBe(201);

    const produced = await request(app).post('/api/production/batches').send({
      bom_id: bom.body.id,
      qty_planned: 10
    });
    expect(produced.status).toBe(201);
    expect(produced.body.input_cost).toBe(100);

    const level: any = db.prepare(
      'SELECT qty, value FROM stock_levels WHERE sku_id = ?'
    ).get(output.body.skus[0].id);
    expect(level.qty).toBe(10);
    expect(level.value).toBe(100);
  });

  it('writes a ledger move when stock is adjusted through the stock API', async () => {
    seedSku(getDb(), {
      skuId: 'sku-adjust',
      productName: 'Adjust Product',
      retailPrice: 5,
      stockQty: 5,
      stockCost: 2
    });
    const before: any = getDb().prepare("SELECT COUNT(*) AS c FROM stock_moves WHERE sku_id = 'sku-adjust'").get();
    const move = await request(app).post('/api/catalog-v2/stock/move').send({
      sku_id: 'sku-adjust',
      qty_base: 7,
      unit_cost: 2,
      move_type: 'ADJUSTMENT'
    });
    expect(move.status).toBe(201);
    expect(skuStock(getDb(), 'sku-adjust')).toBe(12);
    const after: any = getDb().prepare("SELECT COUNT(*) AS c FROM stock_moves WHERE sku_id = 'sku-adjust'").get();
    expect(after.c).toBe(before.c + 1);
  });

  it('creates opening stock as exactly one ledger move', async () => {
    const product = await createProduct({
      name: 'Opening Product',
      item_type: 'SIMPLE',
      skus: [baseSku({ code: 'SKU-OPENING-1' })]
    });
    expect(product.status).toBe(201);
    const skuId = product.body.skus[0].id;

    const opening = await request(app).post('/api/catalog-v2/stock/move').send({
      sku_id: skuId, qty_base: 5, unit_cost: 1.5, move_type: 'OPENING'
    });
    expect(opening.status).toBe(201);
    const moves: any[] = getDb().prepare('SELECT * FROM stock_moves WHERE sku_id = ?').all(skuId);
    expect(moves).toHaveLength(1);
    expect(moves[0].move_type).toBe('OPENING');
    expect(moves[0].qty_base).toBe(5);
  });

  it('keeps stock untouched on a price-only SKU update', async () => {
    seedSku(getDb(), {
      skuId: 'sku-price-only',
      productName: 'Price Only',
      retailPrice: 5,
      stockQty: 9,
      stockCost: 2
    });
    const movesBefore: any = getDb().prepare("SELECT COUNT(*) AS c FROM stock_moves WHERE sku_id = 'sku-price-only'").get();
    const updated = await request(app)
      .put('/api/catalog-v2/skus/sku-price-only')
      .send({ retail_price: 6.5 });
    expect(updated.status).toBe(200);
    expect(updated.body.retail_price).toBe(6.5);
    expect(skuStock(getDb(), 'sku-price-only')).toBe(9);
    const movesAfter: any = getDb().prepare("SELECT COUNT(*) AS c FROM stock_moves WHERE sku_id = 'sku-price-only'").get();
    expect(movesAfter.c).toBe(movesBefore.c);
  });

  it('creates a standalone product and single SKU in one transaction', async () => {
    const created = await createProduct({
      name: 'Standalone Product',
      item_type: 'SIMPLE',
      skus: [baseSku({ code: 'SKU-STANDALONE-1', retail_price: 7, wholesale_price: 6 })]
    });
    expect(created.status).toBe(201);
    expect(created.body.item_type).toBe('SIMPLE');
    expect(created.body.skus).toHaveLength(1);

    const detail = await request(app).get(`/api/catalog-v2/skus/${created.body.skus[0].id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.code).toBe('SKU-STANDALONE-1');
  });

  it('rolls back product creation when a SKU barcode already exists', async () => {
    const first = await createProduct({
      name: 'First Product',
      item_type: 'SIMPLE',
      skus: [baseSku({ code: 'SKU-UNIQUE-1', barcodes: [{ barcode: 'DUP-BARCODE-1', is_primary: true }] })]
    });
    expect(first.status).toBe(201);

    const second = await createProduct({
      name: 'Duplicate Barcode Product',
      item_type: 'SIMPLE',
      skus: [baseSku({ code: 'SKU-UNIQUE-2', barcodes: [{ barcode: 'DUP-BARCODE-1', is_primary: true }] })]
    });
    expect(second.status).toBe(409);

    const list = await request(app).get('/api/catalog-v2/products?search=Duplicate Barcode Product&active=all');
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(0);
  });

  it('rejects a product without any SKU', async () => {
    const res = await createProduct({ name: 'Empty Product', item_type: 'SIMPLE', skus: [] });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/SKU/i);
  });

  it('resolves a standalone SKU through lookup and list', async () => {
    const created = await createProduct({
      name: 'Lookup Product',
      item_type: 'SIMPLE',
      skus: [baseSku({ code: 'SKU-LOOKUP-1', barcodes: [{ barcode: 'LOOKUP-CODE-1', is_primary: true }] })]
    });
    expect(created.status).toBe(201);

    const lookup = await request(app).get('/api/catalog-v2/lookup/LOOKUP-CODE-1');
    expect(lookup.status).toBe(200);
    expect(lookup.body.code).toBe('SKU-LOOKUP-1');

    const list = await request(app).get('/api/catalog-v2/products?search=Lookup Product');
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
  });
});

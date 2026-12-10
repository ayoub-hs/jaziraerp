import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { businessDateISO } from '../utils/businessDate.js';

function seed(): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO suppliers (id, name, phone, address, matricule_fiscal, active, created_at, updated_at)
    VALUES ('sup-lot', 'Fournisseur Lots', '+216 71 000 222', 'Sfax', '1234567B', 1, ?, ?)
  `).run(now, now);
  seedSku(db, {
    skuId: 'sku-lot',
    productName: 'Yaourt nature',
    trackLots: true,
    costReference: 2
  });
  seedSku(db, {
    skuId: 'sku-plain',
    productName: 'Cuillère',
    costReference: 1
  });
}

function purchaseItems(sku: string, quantity: number, extra: Record<string, unknown> = {}) {
  return [{ sku_id: sku, quantity, unit_cost: 2, ...extra }];
}

async function createPurchase(
  sku: string,
  quantity: number,
  options: { lot_code?: string; expiry_date?: string; hasInvoice?: number } = {}
) {
  return request(app).post('/api/purchases').send({
    supplier_id: 'sup-lot',
    date: businessDateISO(),
    has_invoice: options.hasInvoice ?? 0,
    payment_status: 'CREDIT',
    payment_method: 'CASH',
    items: purchaseItems(sku, quantity, {
      lot_code: options.lot_code,
      expiry_date: options.expiry_date
    })
  });
}

function lotStock(lotId: string): number {
  const row: any = getDb().prepare(
    'SELECT COALESCE(SUM(qty), 0) AS qty FROM stock_levels WHERE lot_id = ?'
  ).get(lotId);
  return Number(row?.qty) || 0;
}

describe('purchase lot entry', () => {
  beforeEach(() => {
    resetTestDb();
    seed();
  });

  it('creates the received lot and books the purchase into it', async () => {
    const res = await createPurchase('sku-lot', 20, {
      lot_code: 'LOT-A',
      expiry_date: '2027-06-30'
    });
    expect(res.status).toBe(201);

    const lot: any = getDb().prepare(
      "SELECT * FROM lots WHERE sku_id = 'sku-lot' AND lot_code = 'LOT-A'"
    ).get();
    expect(lot).toMatchObject({
      status: 'AVAILABLE',
      expiry_date: '2027-06-30',
      is_default_lot: 0
    });

    const item: any = getDb().prepare(
      'SELECT lot_id FROM purchase_items WHERE purchase_id = ?'
    ).get(res.body.id);
    expect(item.lot_id).toBe(lot.id);

    const move: any = getDb().prepare(
      "SELECT lot_id, qty_base FROM stock_moves WHERE source_id = ? AND move_type = 'PURCHASE'"
    ).get(res.body.id);
    expect(move).toMatchObject({ lot_id: lot.id, qty_base: 20 });
    expect(lotStock(lot.id)).toBe(20);

    const detail = await request(app).get(`/api/purchases/${res.body.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.items[0]).toMatchObject({
      lot_id: lot.id,
      lot_code: 'LOT-A',
      expiry_date: '2027-06-30'
    });
  });

  it('reuses an existing lot and fills a missing expiry without changing one', async () => {
    const first = await createPurchase('sku-lot', 5, { lot_code: 'LOT-B' });
    expect(first.status).toBe(201);
    const firstLot: any = getDb().prepare(
      "SELECT * FROM lots WHERE sku_id = 'sku-lot' AND lot_code = 'LOT-B'"
    ).get();
    expect(firstLot.expiry_date).toBeNull();

    const second = await createPurchase('sku-lot', 7, {
      lot_code: 'LOT-B',
      expiry_date: '2027-01-31'
    });
    expect(second.status).toBe(201);
    const lots = getDb().prepare(
      "SELECT * FROM lots WHERE sku_id = 'sku-lot' AND lot_code = 'LOT-B'"
    ).all() as any[];
    expect(lots).toHaveLength(1);
    expect(lots[0].id).toBe(firstLot.id);
    expect(lots[0].expiry_date).toBe('2027-01-31');
    expect(lotStock(firstLot.id)).toBe(12);

    const conflict = await createPurchase('sku-lot', 1, {
      lot_code: 'LOT-B',
      expiry_date: '2028-01-01'
    });
    expect(conflict.status).toBe(409);
    expect(String(conflict.body.error)).toContain('péremption');
    expect(lotStock(firstLot.id)).toBe(12);
  });

  it('rejects a missing lot, a lot on an untracked SKU and a bad expiry', async () => {
    const missing = await createPurchase('sku-lot', 1);
    expect(missing.status).toBe(400);
    expect(missing.body.code).toBe('LOT_REQUIRED');

    const untracked = await createPurchase('sku-plain', 1, { lot_code: 'LOT-X' });
    expect(untracked.status).toBe(400);
    expect(untracked.body.code).toBe('LOTS_NOT_TRACKED');

    const badDate = await createPurchase('sku-lot', 1, {
      lot_code: 'LOT-D',
      expiry_date: '30/06/2027'
    });
    expect(badDate.status).toBe(400);
    expect(badDate.body.code).toBe('INVALID_LOT_EXPIRY');

    const purchases = getDb().prepare('SELECT COUNT(*) AS count FROM purchases').get() as any;
    expect(purchases.count).toBe(0);
    const lots = getDb().prepare('SELECT COUNT(*) AS count FROM lots WHERE sku_id = ?').get('sku-lot') as any;
    expect(lots.count).toBe(0);
  });

  it('returns goods from the original lot and restores its stock', async () => {
    const purchase = await createPurchase('sku-lot', 10, { lot_code: 'LOT-C' });
    expect(purchase.status).toBe(201);
    const lot: any = getDb().prepare(
      "SELECT * FROM lots WHERE sku_id = 'sku-lot' AND lot_code = 'LOT-C'"
    ).get();
    const detail = await request(app).get(`/api/purchases/${purchase.body.id}`);
    const item = detail.body.items[0];

    const returned = await request(app)
      .post(`/api/purchases/${purchase.body.id}/returns`)
      .send({ reason: 'Produit avarié', items: [{ purchase_item_id: item.id, quantity: 4 }] });
    expect(returned.status).toBe(201);

    const move: any = getDb().prepare(
      "SELECT lot_id, qty_base FROM stock_moves WHERE source_id = ? AND move_type = 'PURCHASE_RETURN'"
    ).get(returned.body.return.id);
    expect(move).toMatchObject({ lot_id: lot.id, qty_base: -4 });
    expect(lotStock(lot.id)).toBe(6);
  });

  it('accepts the same lot entry through the catalog-v2 purchase service', async () => {
    const res = await request(app).post('/api/catalog-v2/purchases').send({
      supplier_id: 'sup-lot',
      date: businessDateISO(),
      has_invoice: 0,
      payment_status: 'CREDIT',
      items: [{ sku_id: 'sku-lot', quantity: 3, unit_cost: 2, lot_code: 'LOT-V2' }]
    });
    expect(res.status).toBe(201);
    const lot: any = getDb().prepare(
      "SELECT * FROM lots WHERE sku_id = 'sku-lot' AND lot_code = 'LOT-V2'"
    ).get();
    expect(lot).toBeTruthy();
    expect(lotStock(lot.id)).toBe(3);

    const missing = await request(app).post('/api/catalog-v2/purchases').send({
      supplier_id: 'sup-lot',
      date: businessDateISO(),
      has_invoice: 0,
      payment_status: 'CREDIT',
      items: [{ sku_id: 'sku-lot', quantity: 1, unit_cost: 2 }]
    });
    expect(missing.status).toBe(400);
    expect(missing.body.code).toBe('LOT_REQUIRED');
  });
});

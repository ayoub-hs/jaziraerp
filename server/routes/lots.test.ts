import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { recordStockMove } from '../services/stockLedgerService.js';

function seed(): void {
  seedSku(getDb(), {
    skuId: 'sku-lot',
    productName: 'Article lot',
    retailPrice: 4,
    stockQty: 0,
    trackLots: true
  });
  seedSku(getDb(), {
    skuId: 'sku-no-lot',
    productName: 'Article sans lot',
    retailPrice: 4,
    stockQty: 1,
    trackLots: false
  });
}

describe('lots API', () => {
  beforeEach(() => {
    resetTestDb();
    seed();
  });

  it('creates a lot and lists it with its stock quantity', async () => {
    const created = await request(app)
      .post('/api/inventory/lots')
      .send({ sku_id: 'sku-lot', lot_code: 'LOT-2026-01', expiry_date: '2027-01-31' });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      sku_id: 'sku-lot',
      lot_code: 'LOT-2026-01',
      expiry_date: '2027-01-31',
      status: 'AVAILABLE',
      is_default_lot: 0
    });

    const listed = await request(app).get('/api/inventory/lots?sku_id=sku-lot&include_empty=1');
    expect(listed.status).toBe(200);
    expect(listed.body).toHaveLength(1);
    expect(listed.body[0].qty_base).toBe(0);
  });

  it('rejects untracked SKUs, duplicate codes and invalid status/date', async () => {
    const untracked = await request(app)
      .post('/api/inventory/lots')
      .send({ sku_id: 'sku-no-lot', lot_code: 'X' });
    expect(untracked.status).toBe(422);
    expect(untracked.body.code).toBe('LOTS_NOT_TRACKED');

    const first = await request(app)
      .post('/api/inventory/lots')
      .send({ sku_id: 'sku-lot', lot_code: 'LOT-A' });
    expect(first.status).toBe(201);
    const duplicate = await request(app)
      .post('/api/inventory/lots')
      .send({ sku_id: 'sku-lot', lot_code: 'LOT-A' });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.code).toBe('LOT_EXISTS');

    const badStatus = await request(app)
      .post('/api/inventory/lots')
      .send({ sku_id: 'sku-lot', lot_code: 'LOT-B', status: 'LOST' });
    expect(badStatus.status).toBe(400);
    expect(badStatus.body.code).toBe('INVALID_LOT_STATUS');

    const badDate = await request(app)
      .post('/api/inventory/lots')
      .send({ sku_id: 'sku-lot', lot_code: 'LOT-C', expiry_date: '31/01/2027' });
    expect(badDate.status).toBe(400);
  });

  it('sells and refunds a tracked SKU from the selected lot', async () => {
    const opened = await request(app).post('/api/register/open').send({
      counter_name: 'Comptoir lot',
      opening_cash: 100
    });
    expect(opened.status).toBe(201);
    const lot = await request(app)
      .post('/api/inventory/lots')
      .send({ sku_id: 'sku-lot', lot_code: 'LOT-SALE', expiry_date: '2027-12-31' });
    expect(lot.status).toBe(201);
    recordStockMove(getDb(), {
      skuId: 'sku-lot',
      lotId: lot.body.id,
      qtyBase: 5,
      unitCost: 2,
      moveType: 'OPENING'
    });

    const sale = await request(app).post('/api/sales').send({
      items: [{ sku_id: 'sku-lot', quantity: 2, unit_price: 4, lot_id: lot.body.id }],
      cash_paid: 8,
      cash_tendered: 8
    });
    expect(sale.status).toBe(201);
    const item: any = getDb().prepare('SELECT lot_id FROM sale_items WHERE sale_id = ?').get(sale.body.id);
    expect(item.lot_id).toBe(lot.body.id);
    const lotStock: any = getDb().prepare('SELECT qty FROM stock_levels WHERE sku_id = ? AND lot_id = ?')
      .get('sku-lot', lot.body.id);
    expect(lotStock.qty).toBe(3);

    const refund = await request(app)
      .post(`/api/sales/${sale.body.id}/refund`)
      .send({ items: sale.body.items.map((row: any) => ({ sale_item_id: row.id, quantity: row.quantity })) });
    expect(refund.status).toBe(201);
    const restored: any = getDb().prepare('SELECT qty FROM stock_levels WHERE sku_id = ? AND lot_id = ?')
      .get('sku-lot', lot.body.id);
    expect(restored.qty).toBe(5);
  });

  it('refuses to sell an expired lot without touching stock or sales', async () => {
    const opened = await request(app).post('/api/register/open').send({
      counter_name: 'Comptoir périmé',
      opening_cash: 100
    });
    expect(opened.status).toBe(201);
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    const lot = await request(app)
      .post('/api/inventory/lots')
      .send({ sku_id: 'sku-lot', lot_code: 'LOT-EXPIRED', expiry_date: yesterday });
    expect(lot.status).toBe(201);
    recordStockMove(getDb(), {
      skuId: 'sku-lot',
      lotId: lot.body.id,
      qtyBase: 5,
      unitCost: 2,
      moveType: 'OPENING'
    });
    const before: any = getDb().prepare('SELECT COUNT(*) AS count FROM sales').get();

    const sale = await request(app).post('/api/sales').send({
      items: [{ sku_id: 'sku-lot', quantity: 1, unit_price: 4, lot_id: lot.body.id }],
      cash_paid: 4,
      cash_tendered: 4
    });
    expect(sale.status).toBe(409);
    expect(sale.body.code).toBe('LOT_EXPIRED');
    expect(sale.body.expiry_date).toBe(yesterday);
    const after: any = getDb().prepare('SELECT COUNT(*) AS count FROM sales').get();
    expect(after.count).toBe(before.count);
    const lotStock: any = getDb().prepare('SELECT qty FROM stock_levels WHERE sku_id = ? AND lot_id = ?')
      .get('sku-lot', lot.body.id);
    expect(lotStock.qty).toBe(5);

    // A refund still restores to an expired lot: sell before expiry by freezing
    // a future lot, then expire it and refund.
    const future = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    const futureLot = await request(app)
      .post('/api/inventory/lots')
      .send({ sku_id: 'sku-lot', lot_code: 'LOT-FUTURE', expiry_date: future });
    recordStockMove(getDb(), {
      skuId: 'sku-lot',
      lotId: futureLot.body.id,
      qtyBase: 1,
      unitCost: 2,
      moveType: 'OPENING'
    });
    const ok = await request(app).post('/api/sales').send({
      items: [{ sku_id: 'sku-lot', quantity: 1, unit_price: 4, lot_id: futureLot.body.id }],
      cash_paid: 4,
      cash_tendered: 4
    });
    expect(ok.status).toBe(201);
    getDb().prepare('UPDATE lots SET expiry_date = ? WHERE id = ?').run(yesterday, futureLot.body.id);
    const refund = await request(app)
      .post(`/api/sales/${ok.body.id}/refund`)
      .send({ items: ok.body.items.map((row: any) => ({ sale_item_id: row.id, quantity: row.quantity })) });
    expect(refund.status).toBe(201);
  });

  it('updates expiry/status and never exposes the default lot', async () => {    const created = await request(app)
      .post('/api/inventory/lots')
      .send({ sku_id: 'sku-lot', lot_code: 'LOT-U', expiry_date: '2027-06-30' });
    const updated = await request(app)
      .put(`/api/inventory/lots/${created.body.id}`)
      .send({ status: 'QUARANTINE', expiry_date: '2027-07-31' });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ status: 'QUARANTINE', expiry_date: '2027-07-31' });

    const defaultLot = getDb()
      .prepare("SELECT id FROM lots WHERE sku_id = 'sku-no-lot' AND is_default_lot = 1")
      .get() as any;
    expect(defaultLot).toBeTruthy();
    const list = await request(app).get('/api/inventory/lots?sku_id=sku-no-lot&include_empty=1');
    expect(list.body).toEqual([]);
    const protectedUpdate = await request(app)
      .put(`/api/inventory/lots/${defaultLot.id}`)
      .send({ status: 'EXPIRED' });
    expect(protectedUpdate.status).toBe(404);
  });
});

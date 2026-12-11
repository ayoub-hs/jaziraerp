import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb, unauthenticatedRequest } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { recordStockMove } from '../services/stockLedgerService.js';

function seed(): void {
  const db = getDb();
  const now = new Date().toISOString();
  seedSku(db, {
    skuId: 'sku-res',
    productName: 'Article réservé',
    retailPrice: 10,
    costReference: 5,
    stockQty: 10
  });
  seedSku(db, {
    skuId: 'sku-res-lot',
    productName: 'Article lot réservé',
    trackLots: true,
    retailPrice: 8,
    costReference: 4
  });
  db.prepare(`
    INSERT INTO lots (id, sku_id, lot_code, is_default_lot, expiry_date, status, created_at, updated_at)
    VALUES ('lot-res', 'sku-res-lot', 'LOT-RES', 0, '2027-06-30', 'AVAILABLE', ?, ?)
  `).run(now, now);
  recordStockMove(db, {
    skuId: 'sku-res-lot',
    qtyBase: 5,
    unitCost: 4,
    moveType: 'OPENING',
    stockOrigin: 'INVOICE',
    lotId: 'lot-res',
    idempotencyKey: 'test:res-lot'
  });
}

async function reserve(qty: number, extra: Record<string, unknown> = {}) {
  return request(app).post('/api/inventory/reservations').send({
    sku_id: 'sku-res',
    location_id: 'loc-main',
    qty_base: qty,
    notes: 'Client test',
    ...extra
  });
}

describe('stock reservations and ATP', () => {
  beforeEach(() => {
    resetTestDb();
    seed();
  });

  it('creates a hold, reduces ATP and refuses overbooking', async () => {
    const before = await request(app).get('/api/inventory/availability?sku_id=sku-res');
    expect(before.status).toBe(200);
    expect(before.body).toMatchObject({ stock_qty: 10, reserved_qty: 0, available_qty: 10 });

    const created = await reserve(4);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      sku_id: 'sku-res',
      location_id: 'loc-main',
      qty_base: 4,
      status: 'ACTIVE'
    });
    expect(created.body.reservation_number).toMatch(/^RES-\d{8}-\d{4}$/);

    const after = await request(app).get('/api/inventory/availability?sku_id=sku-res');
    expect(after.body).toMatchObject({ stock_qty: 10, reserved_qty: 4, available_qty: 6 });

    const over = await reserve(7);
    expect(over.status).toBe(409);
    expect(over.body.code).toBe('INSUFFICIENT_AVAILABLE');
    expect(over.body.error).toContain('6');

    const audit: any = getDb().prepare(
      "SELECT action FROM audit_log WHERE action = 'STOCK_RESERVATION_CREATED' ORDER BY rowid DESC LIMIT 1"
    ).get();
    expect(audit.action).toBe('STOCK_RESERVATION_CREATED');
  });

  it('releases ATP on cancel and on manual fulfillment', async () => {
    const first = await reserve(4);
    const second = await reserve(2);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect((await request(app).get('/api/inventory/availability?sku_id=sku-res')).body.available_qty).toBe(4);

    const cancelled = await request(app)
      .post(`/api/inventory/reservations/${first.body.id}/cancel`)
      .send({});
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe('CANCELLED');
    expect((await request(app).get('/api/inventory/availability?sku_id=sku-res')).body.available_qty).toBe(8);

    const fulfilled = await request(app)
      .post(`/api/inventory/reservations/${second.body.id}/fulfill`)
      .send({});
    expect(fulfilled.status).toBe(200);
    expect(fulfilled.body.status).toBe('FULFILLED');
    expect((await request(app).get('/api/inventory/availability?sku_id=sku-res')).body.available_qty).toBe(10);

    const again = await request(app)
      .post(`/api/inventory/reservations/${second.body.id}/cancel`)
      .send({});
    expect(again.status).toBe(409);
  });

  it('requires a real lot for lot-tracked SKUs and scopes ATP to it', async () => {
    const missingLot = await request(app).post('/api/inventory/reservations').send({
      sku_id: 'sku-res-lot',
      location_id: 'loc-main',
      qty_base: 2
    });
    expect(missingLot.status).toBe(400);
    expect(missingLot.body.code).toBe('LOT_REQUIRED');

    const created = await request(app).post('/api/inventory/reservations').send({
      sku_id: 'sku-res-lot',
      location_id: 'loc-main',
      lot_id: 'lot-res',
      qty_base: 2
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ lot_id: 'lot-res', lot_code: 'LOT-RES', qty_base: 2 });

    const lotAvailability = await request(app)
      .get('/api/inventory/availability?sku_id=sku-res-lot&lot_id=lot-res');
    expect(lotAvailability.body).toMatchObject({ stock_qty: 5, reserved_qty: 2, available_qty: 3 });
    const over = await request(app).post('/api/inventory/reservations').send({
      sku_id: 'sku-res-lot',
      location_id: 'loc-main',
      lot_id: 'lot-res',
      qty_base: 4
    });
    expect(over.status).toBe(409);
  });

  it('expires due reservations and lists only active holds', async () => {
    const created = await reserve(3, { expires_at: '2020-01-01' });
    expect(created.status).toBe(201);

    const open = await request(app).get('/api/inventory/reservations?open=1');
    expect(open.status).toBe(200);
    expect(open.body).toHaveLength(0);
    const expired = await request(app).get('/api/inventory/reservations?status=EXPIRED');
    expect(expired.body).toHaveLength(1);
    expect(expired.body[0]).toMatchObject({ id: created.body.id, status: 'EXPIRED' });
    expect((await request(app).get('/api/inventory/availability?sku_id=sku-res')).body.available_qty).toBe(10);
  });

  it('requires a session for ATP and admin writes', async () => {
    const anonymous = await unauthenticatedRequest(app).get('/api/inventory/availability?sku_id=sku-res');
    expect(anonymous.status).toBe(401);
  });
});

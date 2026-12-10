import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';

function seed(): void {
  seedSku(getDb(), {
    skuId: 'sku-serial',
    productName: 'Téléphone',
    retailPrice: 500,
    stockQty: 1
  });
  seedSku(getDb(), {
    skuId: 'sku-no-serial',
    productName: 'Accessoire',
    retailPrice: 10,
    stockQty: 1
  });
  getDb().prepare("UPDATE skus SET track_serials = 1 WHERE id = 'sku-serial'").run();
}

describe('serials API', () => {
  beforeEach(() => {
    resetTestDb();
    seed();
  });

  it('creates and lists an IMEI with a CREATED movement', async () => {
    const created = await request(app)
      .post('/api/inventory/serials')
      .send({
        sku_id: 'sku-serial',
        serial_number: '356789012345678',
        warranty_until: '2027-12-31',
        notes: 'Boîte scellée'
      });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      sku_id: 'sku-serial',
      serial_number: '356789012345678',
      status: 'IN_STOCK',
      warranty_until: '2027-12-31'
    });
    const movement: any = getDb().prepare(
      "SELECT action FROM serial_movements WHERE serial_id = ?"
    ).get(created.body.id);
    expect(movement.action).toBe('CREATED');

    const list = await request(app).get('/api/inventory/serials?sku_id=sku-serial');
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].sku_code).toBe('sku-serial');
  });

  it('rejects duplicates, untracked SKUs and invalid status/date', async () => {
    const untracked = await request(app)
      .post('/api/inventory/serials')
      .send({ sku_id: 'sku-no-serial', serial_number: 'X' });
    expect(untracked.status).toBe(422);
    expect(untracked.body.code).toBe('SERIALS_NOT_TRACKED');

    const first = await request(app)
      .post('/api/inventory/serials')
      .send({ sku_id: 'sku-serial', serial_number: 'SN-1' });
    expect(first.status).toBe(201);
    const duplicate = await request(app)
      .post('/api/inventory/serials')
      .send({ sku_id: 'sku-serial', serial_number: 'SN-1' });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.code).toBe('SERIAL_EXISTS');

    const badStatus = await request(app)
      .post('/api/inventory/serials')
      .send({ sku_id: 'sku-serial', serial_number: 'SN-2', status: 'LOST' });
    expect(badStatus.status).toBe(400);
    expect(badStatus.body.code).toBe('INVALID_SERIAL_STATUS');

    const badDate = await request(app)
      .post('/api/inventory/serials')
      .send({ sku_id: 'sku-serial', serial_number: 'SN-3', warranty_until: '31/12/2027' });
    expect(badDate.status).toBe(400);
  });

  it('records a STATUS_CHANGE movement and audits the update', async () => {
    const created = await request(app)
      .post('/api/inventory/serials')
      .send({ sku_id: 'sku-serial', serial_number: 'SN-4' });
    const updated = await request(app)
      .put(`/api/inventory/serials/${created.body.id}`)
      .send({ status: 'IN_REPAIR', notes: 'Écran fissuré' });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ status: 'IN_REPAIR', notes: 'Écran fissuré' });

    const movements = getDb().prepare(
      'SELECT action FROM serial_movements WHERE serial_id = ? ORDER BY at ASC'
    ).all(created.body.id) as any[];
    expect(movements.map(row => row.action)).toEqual(['CREATED', 'STATUS_CHANGE']);
    const audit: any = getDb().prepare(
      "SELECT action FROM audit_log WHERE action = 'SERIAL_UPDATED' ORDER BY rowid DESC LIMIT 1"
    ).get();
    expect(audit.action).toBe('SERIAL_UPDATED');
  });
});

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

  it('sells one serial and returns it on refund', async () => {
    const opened = await request(app).post('/api/register/open').send({
      counter_name: 'Comptoir série',
      opening_cash: 100
    });
    expect(opened.status).toBe(201);
    const serial = await request(app)
      .post('/api/inventory/serials')
      .send({ sku_id: 'sku-serial', serial_number: 'SN-SALE' });
    expect(serial.status).toBe(201);

    const missing = await request(app).post('/api/sales').send({
      items: [{ sku_id: 'sku-serial', quantity: 1, unit_price: 500 }],
      cash_paid: 500,
      cash_tendered: 500
    });
    expect(missing.status).toBe(400);
    expect(missing.body.code).toBe('SERIAL_REQUIRED');

    const sale = await request(app).post('/api/sales').send({
      items: [{ sku_id: 'sku-serial', quantity: 1, unit_price: 500, serial_id: serial.body.id }],
      cash_paid: 500,
      cash_tendered: 500
    });
    expect(sale.status).toBe(201);
    const sold: any = getDb().prepare('SELECT status, sold_sale_id FROM serials WHERE id = ?').get(serial.body.id);
    expect(sold).toMatchObject({ status: 'SOLD', sold_sale_id: sale.body.id });
    const item: any = getDb().prepare('SELECT serial_id FROM sale_items WHERE sale_id = ?').get(sale.body.id);
    expect(item.serial_id).toBe(serial.body.id);

    const refusedNoRestock = await request(app)
      .post(`/api/sales/${sale.body.id}/refund`)
      .send({
        items: [{
          sale_item_id: sale.body.items[0].id,
          quantity: 1,
          restock: false,
          restock_reason: 'DAMAGED'
        }]
      });
    expect(refusedNoRestock.status).toBe(400);
    expect(refusedNoRestock.body.code).toBe('SERIAL_RESTOCK_REQUIRED');
    const stillSold: any = getDb().prepare('SELECT status FROM serials WHERE id = ?').get(serial.body.id);
    expect(stillSold.status).toBe('SOLD');

    const refund = await request(app)
      .post(`/api/sales/${sale.body.id}/refund`)
      .send({ items: [{ sale_item_id: sale.body.items[0].id, quantity: 1 }] });
    expect(refund.status).toBe(201);
    const returned: any = getDb().prepare('SELECT status FROM serials WHERE id = ?').get(serial.body.id);
    expect(returned.status).toBe('RETURNED');
    const movements = getDb().prepare(
      'SELECT action FROM serial_movements WHERE serial_id = ? ORDER BY at ASC'
    ).all(serial.body.id) as any[];
    expect(movements.map(row => row.action)).toEqual(['CREATED', 'SOLD', 'RETURNED']);
  });

  it('records a STATUS_CHANGE movement and audits the update', async () => {    const created = await request(app)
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

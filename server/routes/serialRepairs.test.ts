import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';

function seed(): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO customers (id, name, phone, type, created_at, updated_at)
    VALUES ('cust-sav', 'Leila SAV', '+216 99 555 666', 'RETAIL', ?, ?)
  `).run(now, now);
  seedSku(db, {
    skuId: 'sku-sav',
    productName: 'Téléphone SAV',
    retailPrice: 500,
    costReference: 400
  });
  db.prepare("UPDATE skus SET track_serials = 1 WHERE id = 'sku-sav'").run();
}

async function sellSerial(serialNumber: string): Promise<{ serialId: string; saleId: string }> {
  const serial = await request(app)
    .post('/api/inventory/serials')
    .send({ sku_id: 'sku-sav', serial_number: serialNumber });
  expect(serial.status).toBe(201);
  const opened = await request(app).post('/api/register/open').send({
    counter_name: `Comptoir SAV ${serialNumber}`,
    opening_cash: 0
  });
  expect(opened.status).toBe(201);
  const sale = await request(app).post('/api/sales').send({
    customer_id: 'cust-sav',
    items: [{ sku_id: 'sku-sav', quantity: 1, unit_price: 500, serial_id: serial.body.id }],
    cash_paid: 500,
    cash_tendered: 500
  });
  expect(sale.status).toBe(201);
  return { serialId: serial.body.id, saleId: sale.body.id };
}

describe('serial repairs (SAV)', () => {
  beforeEach(() => {
    resetTestDb();
    seed();
  });

  it('opens a ticket, moves the serial to repair and walks the lifecycle', async () => {
    const { serialId, saleId } = await sellSerial('356789012345900');

    const created = await request(app)
      .post(`/api/inventory/serials/${serialId}/repairs`)
      .send({ fault: 'Écran fissuré', notes: 'Chute' });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      serial_id: serialId,
      sale_id: saleId,
      customer_name: 'Leila SAV',
      status: 'RECEIVED',
      fault: 'Écran fissuré'
    });
    expect(created.body.ticket_number).toMatch(/^SAV-\d{8}-\d{4}$/);
    const serialRow: any = getDb().prepare('SELECT status FROM serials WHERE id = ?').get(serialId);
    expect(serialRow.status).toBe('IN_REPAIR');
    const received: any = getDb().prepare(
      "SELECT action FROM serial_movements WHERE serial_id = ? AND action = 'REPAIR_RECEIVED'"
    ).get(serialId);
    expect(received.action).toBe('REPAIR_RECEIVED');

    const duplicate = await request(app)
      .post(`/api/inventory/serials/${serialId}/repairs`)
      .send({ fault: 'Autre panne' });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.code).toBe('REPAIR_OPEN');

    const openList = await request(app).get('/api/inventory/repairs?open=1');
    expect(openList.status).toBe(200);
    expect(openList.body).toHaveLength(1);

    const invalid = await request(app)
      .put(`/api/inventory/repairs/${created.body.id}/status`)
      .send({ status: 'RETURNED' });
    expect(invalid.status).toBe(409);
    expect(invalid.body.code).toBe('INVALID_REPAIR_TRANSITION');

    const started = await request(app)
      .put(`/api/inventory/repairs/${created.body.id}/status`)
      .send({ status: 'IN_REPAIR' });
    expect(started.status).toBe(200);
    expect(started.body.status).toBe('IN_REPAIR');
    const startedMovement: any = getDb().prepare(
      "SELECT action FROM serial_movements WHERE serial_id = ? AND action = 'REPAIR_STARTED'"
    ).get(serialId);
    expect(startedMovement.action).toBe('REPAIR_STARTED');

    const ready = await request(app)
      .put(`/api/inventory/repairs/${created.body.id}/status`)
      .send({ status: 'READY' });
    expect(ready.status).toBe(200);
    expect(ready.body.ready_at).toBeTruthy();
    const stillRepair: any = getDb().prepare('SELECT status FROM serials WHERE id = ?').get(serialId);
    expect(stillRepair.status).toBe('IN_REPAIR');

    const returned = await request(app)
      .put(`/api/inventory/repairs/${created.body.id}/status`)
      .send({ status: 'RETURNED' });
    expect(returned.status).toBe(200);
    expect(returned.body.returned_at).toBeTruthy();
    const soldAgain: any = getDb().prepare('SELECT status FROM serials WHERE id = ?').get(serialId);
    expect(soldAgain.status).toBe('SOLD');
    const returnedMovement: any = getDb().prepare(
      "SELECT action FROM serial_movements WHERE serial_id = ? AND action = 'REPAIR_RETURNED'"
    ).get(serialId);
    expect(returnedMovement.action).toBe('REPAIR_RETURNED');

    const audit: any = getDb().prepare(
      "SELECT action FROM audit_log WHERE action = 'SERIAL_REPAIR_STATUS' ORDER BY rowid DESC LIMIT 1"
    ).get();
    expect(audit.action).toBe('SERIAL_REPAIR_STATUS');
  });

  it('cancels a repair and restores the serial to sold', async () => {
    const { serialId } = await sellSerial('356789012345901');
    const created = await request(app)
      .post(`/api/inventory/serials/${serialId}/repairs`)
      .send({ fault: 'Diagnostic' });
    const cancelled = await request(app)
      .put(`/api/inventory/repairs/${created.body.id}/status`)
      .send({ status: 'CANCELLED' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.cancelled_at).toBeTruthy();
    const serial: any = getDb().prepare('SELECT status FROM serials WHERE id = ?').get(serialId);
    expect(serial.status).toBe('SOLD');
  });

  it('rejects a repair on an in-stock serial and a missing fault', async () => {
    const serial = await request(app)
      .post('/api/inventory/serials')
      .send({ sku_id: 'sku-sav', serial_number: '356789012345902' });
    expect(serial.status).toBe(201);
    const notSold = await request(app)
      .post(`/api/inventory/serials/${serial.body.id}/repairs`)
      .send({ fault: 'Test' });
    expect(notSold.status).toBe(409);
    expect(notSold.body.code).toBe('SERIAL_NOT_SOLD');

    const { serialId } = await sellSerial('356789012345903');
    const noFault = await request(app)
      .post(`/api/inventory/serials/${serialId}/repairs`)
      .send({ fault: '   ' });
    expect(noFault.status).toBe(400);
    expect(noFault.body.code).toBe('FAULT_REQUIRED');

    const unknown = await request(app)
      .post('/api/inventory/serials/nope/repairs')
      .send({ fault: 'Test' });
    expect(unknown.status).toBe(404);
  });
});

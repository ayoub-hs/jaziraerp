import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { recordStockMove } from '../services/stockLedgerService.js';

const CUSTOMER = 'cust-recall';

async function seed(): Promise<{ lotId: string; serialId: string }> {
  const db = getDb();
  const now = new Date().toISOString();
  seedSku(db, {
    skuId: 'sku-lot-recall',
    productName: 'Yaourt rappel',
    retailPrice: 4,
    costReference: 2,
    stockQty: 0,
    trackLots: true
  });
  seedSku(db, {
    skuId: 'sku-serial-recall',
    productName: 'Téléphone rappel',
    retailPrice: 500,
    costReference: 300,
    stockQty: 1
  });
  db.prepare("UPDATE skus SET track_serials = 1 WHERE id = 'sku-serial-recall'").run();
  db.prepare(`
    INSERT INTO customers (id, name, phone, type, wallet_balance, created_at, updated_at)
    VALUES (?, 'Cliente Rappel', '+216 20 111 222', 'RETAIL', 0, ?, ?)
  `).run(CUSTOMER, now, now);
  const lot = await request(app).post('/api/inventory/lots').send({
    sku_id: 'sku-lot-recall',
    lot_code: 'LOT-RECALL',
    expiry_date: '2027-01-01'
  });
  expect(lot.status).toBe(201);
  recordStockMove(db, {
    skuId: 'sku-lot-recall',
    lotId: lot.body.id,
    qtyBase: 10,
    unitCost: 2,
    moveType: 'OPENING'
  });
  const serial = await request(app).post('/api/inventory/serials').send({
    sku_id: 'sku-serial-recall',
    serial_number: 'SN-RECALL-1'
  });
  expect(serial.status).toBe(201);
  return { lotId: lot.body.id, serialId: serial.body.id };
}

async function sell(lotId: string, serialId: string, quantity = 2): Promise<string> {
  const opened = await request(app).post('/api/register/open').send({
    counter_name: 'Comptoir rappel',
    opening_cash: 0
  });
  expect(opened.status).toBe(201);
  const sale = await request(app).post('/api/sales').send({
    session_id: opened.body.id,
    customer_id: CUSTOMER,
    items: [
      { sku_id: 'sku-lot-recall', quantity, unit_price: 4, lot_id: lotId },
      { sku_id: 'sku-serial-recall', quantity: 1, unit_price: 500, serial_id: serialId }
    ],
    cash_paid: 4 * quantity + 500,
    cash_tendered: 4 * quantity + 500
  });
  expect(sale.status).toBe(201);
  return sale.body.id;
}

describe('recall campaigns', () => {
  let lotId = '';
  let serialId = '';

  beforeEach(async () => {
    resetTestDb();
    const seeded = await seed();
    lotId = seeded.lotId;
    serialId = seeded.serialId;
  });

  it('builds a lot campaign from sold units and tracks contacts', async () => {
    await sell(lotId, serialId);
    const created = await request(app).post('/api/inventory/recalls').send({
      target_type: 'LOT',
      target_code: 'LOT-RECALL',
      reason: 'Rupture de chaîne du froid'
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      target_type: 'LOT',
      status: 'ACTIVE',
      reason: 'Rupture de chaîne du froid'
    });
    expect(created.body.campaign_number).toMatch(/^RCL-\d{8}-\d{4}$/);
    expect(created.body.targets).toHaveLength(1);
    const target = created.body.targets[0];
    expect(target).toMatchObject({
      customer_name: 'Cliente Rappel',
      customer_phone: '+216 20 111 222',
      quantity: 2,
      contact_status: 'PENDING'
    });

    const duplicate = await request(app).post('/api/inventory/recalls').send({
      target_type: 'LOT',
      target_code: 'LOT-RECALL',
      reason: 'Deuxième'
    });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.code).toBe('RECALL_ALREADY_ACTIVE');

    const updated = await request(app)
      .put(`/api/inventory/recalls/${created.body.id}/targets/${target.id}`)
      .send({ contact_status: 'CONTACTED', notes: 'Appelée le matin' });
    expect(updated.status).toBe(200);
    expect(updated.body.targets[0]).toMatchObject({
      contact_status: 'CONTACTED',
      notes: 'Appelée le matin'
    });
    expect(updated.body.counts.CONTACTED).toBe(1);

    const exported = await request(app).get(`/api/inventory/recalls/${created.body.id}/export.csv`);
    expect(exported.status).toBe(200);
    expect(exported.headers['content-type']).toContain('text/csv');
    expect(exported.text).toContain('+216 20 111 222');
    expect(exported.text).toContain('CONTACTED');

    const closed = await request(app).post(`/api/inventory/recalls/${created.body.id}/close`).send({});
    expect(closed.status).toBe(200);
    expect(closed.body.status).toBe('CLOSED');
    const refused = await request(app)
      .put(`/api/inventory/recalls/${created.body.id}/targets/${target.id}`)
      .send({ contact_status: 'RETURNED' });
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('RECALL_CLOSED');
  });

  it('builds a serial campaign with its buyer and rejects unknown targets', async () => {
    await sell(lotId, serialId, 1);
    const created = await request(app).post('/api/inventory/recalls').send({
      target_type: 'SERIAL',
      target_code: 'SN-RECALL-1',
      reason: 'Défaut de batterie'
    });
    expect(created.status).toBe(201);
    expect(created.body.target_label).toContain('SN-RECALL-1');
    expect(created.body.targets).toHaveLength(1);
    expect(created.body.targets[0]).toMatchObject({
      customer_id: CUSTOMER,
      quantity: 1,
      contact_status: 'PENDING'
    });

    const missing = await request(app).post('/api/inventory/recalls').send({
      target_type: 'LOT',
      target_code: 'LOT-GHOST',
      reason: 'Test'
    });
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe('RECALL_LOT_NOT_FOUND');
    const missingReason = await request(app).post('/api/inventory/recalls').send({
      target_type: 'LOT',
      target_code: 'LOT-RECALL'
    });
    expect(missingReason.status).toBe(400);
    expect(missingReason.body.code).toBe('RECALL_REASON_REQUIRED');
  });

  it('lists campaigns with counts and validates the contact status', async () => {
    await sell(lotId, serialId, 1);
    const created = await request(app).post('/api/inventory/recalls').send({
      target_type: 'LOT',
      target_code: 'LOT-RECALL',
      reason: 'Test liste'
    });
    const list = await request(app).get('/api/inventory/recalls');
    expect(list.status).toBe(200);
    expect(list.body[0]).toMatchObject({
      campaign_number: created.body.campaign_number,
      target_count: 1,
      pending_count: 1
    });
    const target = created.body.targets[0];
    const invalid = await request(app)
      .put(`/api/inventory/recalls/${created.body.id}/targets/${target.id}`)
      .send({ contact_status: 'SOMETHING' });
    expect(invalid.status).toBe(400);
    expect(invalid.body.code).toBe('INVALID_RECALL_STATUS');
  });
});

import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { businessDateISO } from '../utils/businessDate.js';

function seed(): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO suppliers (id, name, phone, address, matricule_fiscal, active, created_at, updated_at)
    VALUES ('sup-serial', 'Fournisseur Séries', '+216 71 000 333', 'Sfax', '1234567C', 1, ?, ?)
  `).run(now, now);
  seedSku(db, {
    skuId: 'sku-phone',
    productName: 'Téléphone',
    costReference: 400,
    isSellable: true
  });
  seedSku(db, {
    skuId: 'sku-accessory',
    productName: 'Accessoire',
    costReference: 5
  });
  db.prepare("UPDATE skus SET track_serials = 1 WHERE id = 'sku-phone'").run();
}

async function purchase(sku: string, quantity: number, serialNumbers?: string[]) {
  return request(app).post('/api/purchases').send({
    supplier_id: 'sup-serial',
    date: businessDateISO(),
    has_invoice: 0,
    payment_status: 'CREDIT',
    payment_method: 'CASH',
    items: [{ sku_id: sku, quantity, unit_cost: 400, serial_numbers: serialNumbers }]
  });
}

describe('purchase serial receipt', () => {
  beforeEach(() => {
    resetTestDb();
    seed();
  });

  it('receives one serial row per unit and links it to the purchase line', async () => {
    const res = await purchase('sku-phone', 2, ['356789012345678', '356789012345679']);
    expect(res.status).toBe(201);

    const serials = getDb().prepare(
      "SELECT * FROM serials WHERE sku_id = 'sku-phone' ORDER BY serial_number ASC"
    ).all() as any[];
    expect(serials).toHaveLength(2);
    expect(serials.map(row => row.status)).toEqual(['IN_STOCK', 'IN_STOCK']);
    expect(serials.every(row => typeof row.purchase_item_id === 'string')).toBe(true);

    const movements = getDb().prepare(
      'SELECT action FROM serial_movements WHERE serial_id = ?'
    ).all(serials[0].id) as any[];
    expect(movements.map(row => row.action)).toEqual(['RECEIVED']);

    const detail = await request(app).get(`/api/purchases/${res.body.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.items[0].serial_numbers).toBe('356789012345678, 356789012345679');
  });

  it('rejects a count mismatch, duplicates and an already-registered serial', async () => {
    const mismatch = await purchase('sku-phone', 2, ['356789012345678']);
    expect(mismatch.status).toBe(400);
    expect(mismatch.body.code).toBe('SERIAL_COUNT_MISMATCH');

    const duplicateLine = await purchase('sku-phone', 2, ['SAME', 'SAME']);
    expect(duplicateLine.status).toBe(400);
    expect(duplicateLine.body.code).toBe('SERIAL_DUPLICATE_IN_LINE');

    const first = await purchase('sku-phone', 1, ['356789012345678']);
    expect(first.status).toBe(201);
    const existing = await purchase('sku-phone', 1, ['356789012345678']);
    expect(existing.status).toBe(409);
    expect(existing.body.code).toBe('SERIAL_EXISTS');

    const untracked = await purchase('sku-accessory', 1, ['ACC-1']);
    expect(untracked.status).toBe(400);
    expect(untracked.body.code).toBe('SERIALS_NOT_TRACKED');

    const fractional = await purchase('sku-phone', 1.5, ['A', 'B']);
    expect(fractional.status).toBe(400);
    expect(fractional.body.code).toBe('SERIAL_QUANTITY_NOT_INTEGER');

    const purchases = getDb().prepare('SELECT COUNT(*) AS count FROM purchases').get() as any;
    expect(purchases.count).toBe(1);
  });

  it('returns selected serials to the supplier and scraps their identity', async () => {
    const created = await purchase('sku-phone', 2, ['356789012345678', '356789012345679']);
    expect(created.status).toBe(201);
    const detail = await request(app).get(`/api/purchases/${created.body.id}`);
    const item = detail.body.items[0];
    const serials = detail.body.serials as any[];
    expect(serials).toHaveLength(2);
    expect(serials.map(row => row.status)).toEqual(['IN_STOCK', 'IN_STOCK']);

    const missing = await request(app)
      .post(`/api/purchases/${created.body.id}/returns`)
      .send({ reason: 'Retour fournisseur', items: [{ purchase_item_id: item.id, quantity: 1 }] });
    expect(missing.status).toBe(400);
    expect(missing.body.code).toBe('SERIAL_SELECTION_REQUIRED');

    const wrong = await request(app)
      .post(`/api/purchases/${created.body.id}/returns`)
      .send({
        reason: 'Retour fournisseur',
        items: [{ purchase_item_id: item.id, quantity: 1, serial_ids: ['nope'] }]
      });
    expect(wrong.status).toBe(400);
    expect(wrong.body.code).toBe('SERIAL_NOT_FOUND');

    const selected = serials.find(row => row.id);
    const returned = await request(app)
      .post(`/api/purchases/${created.body.id}/returns`)
      .send({
        reason: 'Retour fournisseur',
        items: [{ purchase_item_id: item.id, quantity: 1, serial_ids: [selected.id] }]
      });
    expect(returned.status).toBe(201);
    const scrapped: any = getDb().prepare('SELECT status FROM serials WHERE id = ?').get(selected.id);
    expect(scrapped.status).toBe('SCRAPPED');
    const movement: any = getDb().prepare(
      "SELECT action, metadata_json FROM serial_movements WHERE serial_id = ? AND action = 'RETURNED_TO_SUPPLIER'"
    ).get(selected.id);
    expect(movement.action).toBe('RETURNED_TO_SUPPLIER');
    expect(JSON.parse(movement.metadata_json).return_number).toBe(returned.body.return.return_number);

    const remaining: any = getDb().prepare(
      "SELECT COUNT(*) AS count FROM serials WHERE sku_id = 'sku-phone' AND status = 'IN_STOCK'"
    ).get();
    expect(remaining.count).toBe(1);
  });

  it('includes every in-stock serial when a purchase is voided', async () => {
    const created = await purchase('sku-phone', 1, ['356789012345681']);
    expect(created.status).toBe(201);

    const voided = await request(app)
      .post(`/api/purchases/${created.body.id}/void`)
      .send({ reason: 'Erreur de saisie' });
    expect(voided.status).toBe(201);
    const serial: any = getDb().prepare(
      "SELECT status FROM serials WHERE serial_number = '356789012345681'"
    ).get();
    expect(serial.status).toBe('SCRAPPED');
  });

  it('applies the same serial rules on the catalog-v2 purchase path', async () => {
    const ok = await request(app).post('/api/catalog-v2/purchases').send({
      supplier_id: 'sup-serial',
      date: businessDateISO(),
      has_invoice: 0,
      payment_status: 'CREDIT',
      items: [{
        sku_id: 'sku-phone',
        quantity: 1,
        unit_cost: 400,
        serial_numbers: ['356789012345680']
      }]
    });
    expect(ok.status).toBe(201);
    const serial: any = getDb().prepare('SELECT status FROM serials WHERE serial_number = ?')
      .get('356789012345680');
    expect(serial.status).toBe('IN_STOCK');

    const missing = await request(app).post('/api/catalog-v2/purchases').send({
      supplier_id: 'sup-serial',
      date: businessDateISO(),
      has_invoice: 0,
      payment_status: 'CREDIT',
      items: [{ sku_id: 'sku-phone', quantity: 1, unit_cost: 400 }]
    });
    expect(missing.status).toBe(400);
    expect(missing.body.code).toBe('SERIAL_COUNT_MISMATCH');
  });
});

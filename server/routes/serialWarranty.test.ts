import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { businessDateISO } from '../utils/businessDate.js';
import { addWarrantyMonths } from '../services/saleService.js';

function seed(): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO customers (id, name, phone, type, created_at, updated_at)
    VALUES ('cust-warranty', 'Sana Cliente', '+216 97 333 444', 'RETAIL', ?, ?)
  `).run(now, now);
  seedSku(db, {
    skuId: 'sku-phone-warranty',
    productName: 'Téléphone garanti',
    retailPrice: 500,
    costReference: 400
  });
  db.prepare("UPDATE skus SET track_serials = 1 WHERE id = 'sku-phone-warranty'").run();
}

async function createSerial(serialNumber: string): Promise<any> {
  const res = await request(app)
    .post('/api/inventory/serials')
    .send({ sku_id: 'sku-phone-warranty', serial_number: serialNumber });
  expect(res.status).toBe(201);
  return res.body;
}

describe('serial warranty', () => {
  beforeEach(() => {
    resetTestDb();
    seed();
  });

  it('adds months to a date and clamps to the target month end', () => {
    expect(addWarrantyMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addWarrantyMonths('2026-12-15', 2)).toBe('2027-02-15');
    expect(addWarrantyMonths('2026-06-10', 12)).toBe('2027-06-10');
  });

  it('activates the SKU warranty on sale and keeps it in the serial lookup', async () => {
    const serial = await createSerial('356789012345700');
    const skuUpdated = await request(app)
      .put('/api/catalog-v2/skus/sku-phone-warranty')
      .send({ warranty_months: 12 });
    expect(skuUpdated.status).toBe(200);
    expect(skuUpdated.body.warranty_months).toBe(12);

    const opened = await request(app).post('/api/register/open').send({
      counter_name: 'Comptoir garantie',
      opening_cash: 100
    });
    expect(opened.status).toBe(201);

    const sale = await request(app).post('/api/sales').send({
      customer_id: 'cust-warranty',
      items: [{ sku_id: 'sku-phone-warranty', quantity: 1, unit_price: 500, serial_id: serial.id }],
      cash_paid: 500,
      cash_tendered: 500
    });
    expect(sale.status).toBe(201);

    const expected = addWarrantyMonths(businessDateISO(), 12);
    const sold: any = getDb().prepare('SELECT status, warranty_until FROM serials WHERE id = ?').get(serial.id);
    expect(sold.status).toBe('SOLD');
    expect(sold.warranty_until).toBe(expected);

    const lookup = await request(app)
      .get('/api/inventory/serials/lookup?serial_number=356789012345700');
    expect(lookup.status).toBe(200);
    expect(lookup.body.matches).toHaveLength(1);
    expect(lookup.body.matches[0]).toMatchObject({
      id: serial.id,
      status: 'SOLD',
      warranty_until: expected,
      warranty_status: 'IN_WARRANTY',
      product_name: 'Téléphone garanti',
      customer_name: 'Sana Cliente',
      customer_phone: '+216 97 333 444',
      receipt_number: sale.body.receipt_number
    });

    const unknown = await request(app)
      .get('/api/inventory/serials/lookup?serial_number=000');
    expect(unknown.status).toBe(200);
    expect(unknown.body.matches).toEqual([]);

    const missing = await request(app).get('/api/inventory/serials/lookup');
    expect(missing.status).toBe(400);
  });

  it('leaves the warranty empty when the SKU has no warranty months', async () => {
    const serial = await createSerial('356789012345701');
    await request(app).post('/api/register/open').send({ counter_name: 'Comptoir sans garantie', opening_cash: 0 });
    const sale = await request(app).post('/api/sales').send({
      customer_id: 'cust-warranty',
      items: [{ sku_id: 'sku-phone-warranty', quantity: 1, unit_price: 500, serial_id: serial.id }],
      cash_paid: 500,
      cash_tendered: 500
    });
    expect(sale.status).toBe(201);
    const sold: any = getDb().prepare('SELECT warranty_until FROM serials WHERE id = ?').get(serial.id);
    expect(sold.warranty_until).toBeNull();
    const lookup = await request(app)
      .get('/api/inventory/serials/lookup?serial_number=356789012345701');
    expect(lookup.body.matches[0].warranty_status).toBe('NONE');
  });

  it('clamps warranty_months to 0..120', async () => {
    const high = await request(app)
      .put('/api/catalog-v2/skus/sku-phone-warranty')
      .send({ warranty_months: 500 });
    expect(high.status).toBe(200);
    expect(high.body.warranty_months).toBe(120);

    const low = await request(app)
      .put('/api/catalog-v2/skus/sku-phone-warranty')
      .send({ warranty_months: -5 });
    expect(low.status).toBe(200);
    expect(low.body.warranty_months).toBe(0);
  });
});

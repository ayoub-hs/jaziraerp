import { beforeEach, describe, expect, it } from 'vitest';
import { app, request, resetTestDb, getDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';

describe('e-invoice prerequisites (MF, structured address, RIB)', () => {
  let db: any;
  let sessionId: string;

  beforeEach(async () => {
    db = resetTestDb();
    seedSku(db, { skuId: 'sku-prereq', productName: 'Article', retailPrice: 10, stockQty: 10, stockCost: 4 });
    const opened = await request(app).post('/api/register/open').send({ counter_name: 'Prereq', opening_cash: 0 });
    sessionId = opened.body.id;
  });

  it('rejects a customer MF with the wrong control letter and accepts the correct one', async () => {
    const bad = await request(app).post('/api/customers').send({
      name: 'Client MF faux', type: 'RETAIL', matricule_fiscal: '1234567A'
    });
    expect(bad.status).toBe(400);
    expect(String(bad.body.error)).toMatch(/attendu: R/);

    const good = await request(app).post('/api/customers').send({
      name: 'Client MF juste', type: 'RETAIL', matricule_fiscal: '1234567R'
    });
    expect(good.status).toBe(201);
    expect(good.body.matricule_fiscal).toBe('1234567R');
  });

  it('rejects a supplier MF with the wrong control letter', async () => {
    const bad = await request(app).post('/api/suppliers').send({
      name: 'Fournisseur MF faux', matricule_fiscal: '9876543B'
    });
    expect(bad.status).toBe(400);
    expect(String(bad.body.error)).toMatch(/attendu: N/);
  });

  it('stores the structured customer address and public-entity flag', async () => {
    const created = await request(app).post('/api/customers').send({
      name: 'Commune de Test',
      type: 'RETAIL',
      address: 'Avenue Habib Bourguiba',
      city: 'Tunis',
      postal_code: '1000',
      country: 'TN',
      public_entity: 1,
      matricule_fiscal: '1234567R'
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      city: 'Tunis',
      postal_code: '1000',
      country: 'TN',
      public_entity: 1
    });
    const updated = await request(app).put(`/api/customers/${created.body.id}`).send({
      city: 'Sfax', postal_code: '3000', public_entity: 0
    });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ city: 'Sfax', postal_code: '3000', public_entity: 0 });
    const invalidPostal = await request(app).put(`/api/customers/${created.body.id}`).send({ postal_code: '30' });
    expect(invalidPostal.status).toBe(400);
  });

  it('validates the shop RIB and freezes shop/customer address snapshots on the sale', async () => {
    const badRib = await request(app).put('/api/settings/shop').send({ shop_rib: '123' });
    expect(badRib.status).toBe(400);
    const settings = await request(app).put('/api/settings/shop').send({
      shop_city: 'Tunis',
      shop_postal_code: '1000',
      shop_country: 'TN',
      shop_rib: '07000000000000000001',
      sale_timbre_mode: 'STANDARD'
    });
    expect(settings.status).toBe(200);
    expect(settings.body).toMatchObject({
      shop_city: 'Tunis',
      shop_postal_code: '1000',
      shop_country: 'TN',
      shop_rib: '07000000000000000001',
      sale_timbre_mode: 'STANDARD'
    });

    const customer = await request(app).post('/api/customers').send({
      name: 'Client structuré',
      type: 'RETAIL',
      address: 'Rue du Lac',
      city: 'Tunis',
      postal_code: '1053',
      country: 'TN',
      public_entity: 1,
      matricule_fiscal: '1234567R'
    });
    expect(customer.status).toBe(201);

    const sale = await request(app).post('/api/sales').send({
      session_id: sessionId,
      customer_id: customer.body.id,
      document_type: 'FACTURE',
      items: [{ sku_id: 'sku-prereq', quantity: 1, unit_price: 10 }],
      cash_paid: 11
    });
    expect(sale.status).toBe(201);
    const row: any = db.prepare('SELECT * FROM sales WHERE id = ?').get(sale.body.sale_id);
    expect(row.customer_city_snapshot).toBe('Tunis');
    expect(row.customer_postal_code_snapshot).toBe('1053');
    expect(row.customer_country_snapshot).toBe('TN');
    expect(row.customer_public_entity_snapshot).toBe(1);
    expect(row.shop_city_snapshot).toBe('Tunis');
    expect(row.shop_postal_code_snapshot).toBe('1000');
    expect(row.shop_country_snapshot).toBe('TN');
    expect(row.shop_rib_snapshot).toBe('07000000000000000001');
    expect(row.timbre_amount).toBe(1);
  });
});

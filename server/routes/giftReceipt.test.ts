import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb, unauthenticatedRequest } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';

async function seedSale(): Promise<any> {
  seedSku(getDb(), {
    skuId: 'sku-gift',
    productName: 'Coffret cadeau',
    retailPrice: 12.5,
    stockQty: 10,
    stockCost: 8
  });
  const opened = await request(app).post('/api/register/open').send({
    counter_name: 'Comptoir cadeau',
    opening_cash: 20
  });
  expect(opened.status).toBe(201);
  const sale = await request(app).post('/api/sales').send({
    items: [{ sku_id: 'sku-gift', quantity: 2, unit_price: 12.5 }],
    cash_paid: 25,
    cash_tendered: 25
  });
  expect(sale.status).toBe(201);
  return sale.body;
}

describe('gift receipt', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('returns items and quantities without prices, tax, timbre or legal text', async () => {
    const sale = await seedSale();
    const res = await request(app).get(`/api/sales/${sale.id}/gift-receipt`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      sale_id: sale.id,
      receipt_number: sale.receipt_number,
      not_invoice_note: expect.stringContaining('pas une facture')
    });
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0]).toMatchObject({ name: 'Coffret cadeau', quantity: 2 });
    expect(res.body.terms).toContain('7 jours');
    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toContain('unit_price');
    expect(serialized).not.toContain('total_ttc');
    expect(serialized).not.toContain('tva');
    expect(serialized).not.toContain('timbre');
    expect(serialized).not.toContain('matricule');
  });

  it('uses the configured gift receipt terms', async () => {
    const sale = await seedSale();
    const saved = await request(app)
      .put('/api/settings/shop')
      .send({ gift_receipt_terms: 'Échange sous 15 jours, emballage d’origine requis.' });
    expect(saved.status).toBe(200);

    const res = await request(app).get(`/api/sales/${sale.id}/gift-receipt`);
    expect(res.status).toBe(200);
    expect(res.body.terms).toBe('Échange sous 15 jours, emballage d’origine requis.');
  });

  it('rejects an unknown sale and an anonymous caller', async () => {
    const missing = await request(app).get('/api/sales/nope/gift-receipt');
    expect(missing.status).toBe(404);

    const anonymous = await unauthenticatedRequest(app).get('/api/sales/anything/gift-receipt');
    expect(anonymous.status).toBe(401);
  });
});

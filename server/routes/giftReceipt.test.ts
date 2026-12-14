import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb, unauthenticatedRequest } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';

async function seedSale(quantity = 2): Promise<any> {
  seedSku(getDb(), {
    skuId: 'sku-gift',
    productName: 'Coffret cadeau',
    retailPrice: 12.5,
    stockQty: 20,
    stockCost: 8
  });
  const opened = await request(app).post('/api/register/open').send({
    counter_name: 'Comptoir cadeau',
    opening_cash: 50
  });
  expect(opened.status).toBe(201);
  const sale = await request(app).post('/api/sales').send({
    items: [{ sku_id: 'sku-gift', quantity, unit_price: 12.5 }],
    cash_paid: 12.5 * quantity,
    cash_tendered: 12.5 * quantity
  });
  expect(sale.status).toBe(201);
  return sale.body;
}

async function refund(sale: any, quantity: number) {
  const res = await request(app)
    .post(`/api/sales/${sale.id}/refund`)
    .send({ items: [{ sale_item_id: sale.items[0].id, quantity }] });
  expect(res.status).toBe(201);
  return res.body;
}

describe('gift receipt hardening', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('issues a recorded, price-free gift receipt and reuses the active code', async () => {
    const sale = await seedSale();
    const issued = await request(app).post(`/api/sales/${sale.id}/gift-receipt`).send({});
    expect(issued.status).toBe(201);
    expect(issued.body).toMatchObject({
      sale_id: sale.id,
      receipt_number: sale.receipt_number,
      status: 'ISSUED',
      not_invoice_note: expect.stringContaining('pas une facture')
    });
    expect(issued.body.gift_code).toMatch(/^BC-[A-Z0-9]{8}$/);
    expect(issued.body.valid_until).toBeTruthy();
    expect(issued.body.items).toHaveLength(1);
    expect(issued.body.items[0]).toMatchObject({ name: 'Coffret cadeau', remaining_quantity: 2 });

    const serialized = JSON.stringify(issued.body);
    expect(serialized).not.toContain('unit_price');
    expect(serialized).not.toContain('total_ttc');
    expect(serialized).not.toContain('tva');
    expect(serialized).not.toContain('timbre');
    expect(serialized).not.toContain('matricule');

    const stored: any = getDb().prepare(
      "SELECT * FROM gift_receipts WHERE sale_id = ? AND status = 'ISSUED'"
    ).get(sale.id);
    expect(stored.code).toBe(issued.body.gift_code);
    const audit: any = getDb().prepare(
      "SELECT action, entity_id FROM audit_log WHERE action = 'GIFT_RECEIPT_ISSUED' ORDER BY rowid DESC LIMIT 1"
    ).get();
    expect(audit).toMatchObject({ action: 'GIFT_RECEIPT_ISSUED', entity_id: stored.id });

    const again = await request(app).post(`/api/sales/${sale.id}/gift-receipt`).send({});
    expect(again.status).toBe(200);
    expect(again.body.gift_code).toBe(issued.body.gift_code);
    expect(getDb().prepare('SELECT COUNT(*) AS count FROM gift_receipts').get()).toMatchObject({ count: 1 });
  });

  it('anchors validity to the sale date and validates the setting', async () => {
    const sale = await seedSale();
    const saved = await request(app).put('/api/settings/shop').send({
      gift_receipt_terms: 'Échange sous 15 jours, emballage d’origine.',
      gift_receipt_validity_days: '10'
    });
    expect(saved.status).toBe(200);

    const issued = await request(app).post(`/api/sales/${sale.id}/gift-receipt`).send({});
    expect(issued.status).toBe(201);
    expect(issued.body.terms).toBe('Échange sous 15 jours, emballage d’origine.');
    const expected = new Date(`${String(sale.date).slice(0, 10)}T12:00:00Z`);
    expected.setUTCDate(expected.getUTCDate() + 10);
    expect(issued.body.valid_until).toBe(expected.toISOString().slice(0, 10));

    const invalidLow = await request(app).put('/api/settings/shop').send({ gift_receipt_validity_days: '0' });
    expect(invalidLow.status).toBe(400);
    const invalidHigh = await request(app).put('/api/settings/shop').send({ gift_receipt_validity_days: '400' });
    expect(invalidHigh.status).toBe(400);
  });

  it('T12: default terms are built from gift_receipt_validity_days and agree with valid_until', async () => {
    const sale7 = await seedSale();
    const saved7 = await request(app).put('/api/settings/shop').send({ gift_receipt_validity_days: '7' });
    expect(saved7.status).toBe(200);
    const issued7 = await request(app).post(`/api/sales/${sale7.id}/gift-receipt`).send({});
    expect(issued7.status).toBe(201);
    expect(issued7.body.terms).toContain('7 jours');
    const expected7 = new Date(`${String(sale7.date).slice(0, 10)}T12:00:00Z`);
    expected7.setUTCDate(expected7.getUTCDate() + 7);
    expect(issued7.body.valid_until).toBe(expected7.toISOString().slice(0, 10));
  });

  it('T12: default terms use the 30-day default and singular for 1 day', async () => {
    const sale30 = await seedSale();
    const issued30 = await request(app).post(`/api/sales/${sale30.id}/gift-receipt`).send({});
    expect(issued30.status).toBe(201);
    expect(issued30.body.terms).toContain('30 jours');

    resetTestDb();
    const sale1 = await seedSale();
    const saved1 = await request(app).put('/api/settings/shop').send({ gift_receipt_validity_days: '1' });
    expect(saved1.status).toBe(200);
    const issued1 = await request(app).post(`/api/sales/${sale1.id}/gift-receipt`).send({});
    expect(issued1.status).toBe(201);
    expect(issued1.body.terms).toContain('1 jour ');
    expect(issued1.body.terms).not.toContain('1 jours');
  });

  it('refuses a fully refunded sale and trims a partially refunded one', async () => {
    const sale = await seedSale(2);
    await refund(sale, 1);

    const partial = await request(app).post(`/api/sales/${sale.id}/gift-receipt`).send({});
    expect(partial.status).toBe(201);
    expect(partial.body.items[0]).toMatchObject({ quantity_refunded: 1, remaining_quantity: 1 });

    await refund(sale, 1);
    const full = await request(app).post(`/api/sales/${sale.id}/gift-receipt`).send({});
    expect(full.status).toBe(409);
    expect(full.body.code).toBe('GIFT_RECEIPT_REFUNDED');
    const refused: any = getDb().prepare(
      "SELECT COUNT(*) AS count FROM audit_log WHERE action = 'GIFT_RECEIPT_ISSUE_REFUSED'"
    ).get();
    expect(refused.count).toBe(1);
  });

  it('verifies a genuine code and audits the check', async () => {
    const sale = await seedSale();
    const issued = await request(app).post(`/api/sales/${sale.id}/gift-receipt`).send({});
    const verified = await request(app).get(`/api/sales/gift-receipts/${issued.body.gift_code.toLowerCase()}`);
    expect(verified.status).toBe(200);
    expect(verified.body).toMatchObject({ valid: true, status: 'ISSUED', reason: null });
    expect(verified.body.gift.gift_code).toBe(issued.body.gift_code);
    expect(verified.body.gift.items[0].remaining_quantity).toBe(2);

    const audit: any = getDb().prepare(
      "SELECT metadata_json FROM audit_log WHERE action = 'GIFT_RECEIPT_VERIFIED' ORDER BY rowid DESC LIMIT 1"
    ).get();
    expect(JSON.parse(audit.metadata_json)).toMatchObject({ valid: true, status: 'ISSUED' });

    const unknown = await request(app).get('/api/sales/gift-receipts/BC-ZZZZZZZZ');
    expect(unknown.status).toBe(404);
    const malformed = await request(app).get('/api/sales/gift-receipts/abc');
    expect(malformed.status).toBe(400);
    expect(malformed.body.code).toBe('INVALID_GIFT_CODE');
    const failed: any = getDb().prepare(
      "SELECT COUNT(*) AS count FROM audit_log WHERE action = 'GIFT_RECEIPT_VERIFY_FAILED'"
    ).get();
    expect(failed.count).toBe(2);
  });

  it('refuses issuance outside the window and reports expired or used codes', async () => {
    const sale = await seedSale();
    const originalDate = sale.date;
    const issued = await request(app).post(`/api/sales/${sale.id}/gift-receipt`).send({});
    expect(issued.status).toBe(201);

    getDb().prepare('UPDATE gift_receipts SET valid_until = ? WHERE code = ?')
      .run('2000-01-01', issued.body.gift_code);
    getDb().prepare('UPDATE sales SET date = ? WHERE id = ?')
      .run('2020-01-01T10:00:00.000Z', sale.id);
    const expired = await request(app).get(`/api/sales/gift-receipts/${issued.body.gift_code}`);
    expect(expired.status).toBe(200);
    expect(expired.body).toMatchObject({ valid: false, status: 'EXPIRED' });
    expect(expired.body.reason).toContain('dépassée');

    const outside = await request(app).post(`/api/sales/${sale.id}/gift-receipt`).send({});
    expect(outside.status).toBe(409);
    expect(outside.body.code).toBe('GIFT_RECEIPT_WINDOW_CLOSED');

    getDb().prepare('UPDATE sales SET date = ? WHERE id = ?').run(originalDate, sale.id);
    getDb().prepare('UPDATE gift_receipts SET status = ? WHERE code = ?')
      .run('USED', issued.body.gift_code);
    const used = await request(app).get(`/api/sales/gift-receipts/${issued.body.gift_code}`);
    expect(used.body).toMatchObject({ valid: false, status: 'USED' });
    const reissue = await request(app).post(`/api/sales/${sale.id}/gift-receipt`).send({});
    expect(reissue.status).toBe(409);
    expect(reissue.body.code).toBe('GIFT_RECEIPT_ALREADY_USED');
  });

  it('rejects an unknown sale and an anonymous caller', async () => {
    const missing = await request(app).post('/api/sales/nope/gift-receipt').send({});
    expect(missing.status).toBe(404);

    const anonymousIssue = await unauthenticatedRequest(app)
      .post('/api/sales/anything/gift-receipt')
      .send({});
    expect(anonymousIssue.status).toBe(401);
    const anonymousVerify = await unauthenticatedRequest(app)
      .get('/api/sales/gift-receipts/BC-ABCD2345');
    expect(anonymousVerify.status).toBe(401);
  });
});

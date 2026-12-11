import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb, unauthenticatedRequest } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { createSale } from '../services/saleService.js';

function seed(): void {
  seedSku(getDb(), {
    skuId: 'sku-promo',
    productName: 'Article promo',
    retailPrice: 100,
    costReference: 50,
    stockQty: 20
  });
}

async function openRegister(): Promise<string> {
  const res = await request(app).post('/api/register/open').send({
    counter_name: 'Comptoir promo',
    opening_cash: 0
  });
  expect(res.status).toBe(201);
  return res.body.id as string;
}

async function createPromotion(input: Record<string, unknown>) {
  return request(app).post('/api/promotions').send({
    code: 'SAVE10',
    name: 'Dix pour cent',
    type: 'PERCENT',
    value: 10,
    min_subtotal: 0,
    ...input
  });
}

async function sell(code: string | null, options: { quantity?: number; price?: number; cash?: number; requestId?: string } = {}) {
  const quantity = options.quantity ?? 1;
  const price = options.price ?? 100;
  const cash = options.cash ?? price * quantity;
  return request(app).post('/api/sales').send({
    items: [{ sku_id: 'sku-promo', quantity, unit_price: price }],
    cash_paid: cash,
    cash_tendered: cash,
    promotion_code: code,
    client_request_id: options.requestId
  });
}

describe('promotions and coupons', () => {
  beforeEach(() => {
    resetTestDb();
    seed();
  });

  it('creates, validates and deactivates a coupon', async () => {
    const created = await createPromotion({});
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      code: 'SAVE10',
      type: 'PERCENT',
      value: 10,
      active: 1,
      used_count: 0
    });

    const list = await request(app).get('/api/promotions');
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);

    const valid = await request(app)
      .post('/api/promotions/validate')
      .send({ code: 'save10', subtotal: 100 });
    expect(valid.status).toBe(200);
    expect(valid.body).toMatchObject({ valid: true, code: 'SAVE10', discount: 10 });

    const minimum = await createPromotion({ code: 'MIN50', min_subtotal: 50 });
    expect(minimum.status).toBe(201);
    const belowMin = await request(app)
      .post('/api/promotions/validate')
      .send({ code: 'MIN50', subtotal: 20 });
    expect(belowMin.status).toBe(409);
    expect(belowMin.body.code).toBe('PROMOTION_MIN_SUBTOTAL');

    const duplicate = await createPromotion({ code: 'SAVE10' });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.code).toBe('PROMOTION_CODE_EXISTS');
    const invalidCode = await createPromotion({ code: 'a b' });
    expect(invalidCode.status).toBe(400);
    const invalidType = await createPromotion({ code: 'BADTYPE', type: 'BOGUS' });
    expect(invalidType.status).toBe(400);

    const deactivated = await request(app).delete(`/api/promotions/${created.body.id}`);
    expect(deactivated.status).toBe(200);
    expect(deactivated.body.active).toBe(0);
    const refused = await request(app)
      .post('/api/promotions/validate')
      .send({ code: 'SAVE10', subtotal: 100 });
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('PROMOTION_INACTIVE');
  });

  it('applies the coupon to the sale total, freezes it and enforces max uses', async () => {
    const promo = await createPromotion({ max_uses: 1 });
    expect(promo.status).toBe(201);
    await openRegister();

    const sale = await sell('SAVE10', { cash: 90 });
    expect(sale.status).toBe(201);
    expect(sale.body).toMatchObject({
      total_ttc: 90,
      total_discount: 10,
      promotion_code: 'SAVE10',
      promotion_discount: 10
    });
    expect(sale.body.promotion_snapshot).toMatchObject({ code: 'SAVE10', discount: 10 });

    const stored: any = getDb().prepare(
      'SELECT promotion_code, promotion_discount, total_discount, total_ttc FROM sales WHERE id = ?'
    ).get(sale.body.id);
    expect(stored).toMatchObject({
      promotion_code: 'SAVE10',
      promotion_discount: 10,
      total_discount: 10,
      total_ttc: 90
    });
    const promoRow: any = getDb().prepare('SELECT used_count FROM promotions WHERE id = ?').get(promo.body.id);
    expect(promoRow.used_count).toBe(1);
    const redemption: any = getDb().prepare(
      'SELECT code, discount_amount FROM promotion_redemptions WHERE sale_id = ?'
    ).get(sale.body.id);
    expect(redemption).toMatchObject({ code: 'SAVE10', discount_amount: 10 });

    const second = await sell('SAVE10');
    expect(second.status).toBe(409);
    expect(second.body.code).toBe('PROMOTION_EXHAUSTED');
  });

  it('supports fixed coupons and replayed requests without double redemption', async () => {
    const promo = await createPromotion({ code: 'FIX15', type: 'FIXED', value: 15, max_uses: 1 });
    expect(promo.status).toBe(201);
    await openRegister();

    const first = await sell('FIX15', { requestId: 'promo-replay-1', cash: 85 });
    expect(first.status).toBe(201);
    expect(first.body.total_ttc).toBe(85);
    const replay = await sell('FIX15', { requestId: 'promo-replay-1', cash: 85 });
    expect(replay.status).toBe(201);
    expect(replay.body.id).toBe(first.body.id);
    const promoRow: any = getDb().prepare('SELECT used_count FROM promotions WHERE id = ?').get(promo.body.id);
    expect(promoRow.used_count).toBe(1);
  });

  it('prices the coupon into the frozen VAT breakdown (golden)', async () => {
    seedSku(getDb(), {
      skuId: 'sku-promo-tax',
      productName: 'Article promo TVA',
      retailPrice: 119,
      costReference: 50,
      stockQty: 10,
      taxProfileId: 'tax-profile-sale-standard'
    });
    const promo = await createPromotion({ code: 'TEN', type: 'PERCENT', value: 10 });
    expect(promo.status).toBe(201);
    await openRegister();

    const sale = await sell('TEN', { quantity: 2, price: 119, cash: 214.2 });
    expect(sale.status).toBe(201);
    expect(sale.body).toMatchObject({
      subtotal_ht: 180,
      tva_amount: 34.2,
      total_ttc: 214.2,
      total_discount: 23.8,
      promotion_discount: 23.8
    });
    const vat = sale.body.tax_breakdown.find((component: any) => component.kind === 'VAT');
    expect(vat).toMatchObject({ rate: 19, amount: 34.2, base: 180 });

    const stored: any = getDb()
      .prepare('SELECT tax_breakdown_json FROM sales WHERE id = ?')
      .get(sale.body.id);
    const frozen = JSON.parse(stored.tax_breakdown_json);
    expect(frozen.find((component: any) => component.kind === 'VAT'))
      .toMatchObject({ amount: 34.2, base: 180 });
  });

  it('rejects a coupon on a SYNC replay', async () => {
    const promo = await createPromotion({});
    expect(promo.status).toBe(201);
    const sessionId = await openRegister();
    expect(() => createSale(
      getDb(),
      {
        session_id: sessionId,
        items: [{ sku_id: 'sku-promo', quantity: 1, unit_price: 100 }],
        promotion_code: 'SAVE10',
        cash_paid: 90,
        cash_tendered: 90
      },
      { mode: 'SYNC' }
    )).toThrowError(/uniquement en ligne/);
  });

  it('protects coupon management and validation with sessions', async () => {
    const anonymousList = await unauthenticatedRequest(app).get('/api/promotions');
    expect(anonymousList.status).toBe(401);
    const anonymousCreate = await unauthenticatedRequest(app).post('/api/promotions').send({});
    expect(anonymousCreate.status).toBe(401);
    const anonymousValidate = await unauthenticatedRequest(app)
      .post('/api/promotions/validate')
      .send({ code: 'X', subtotal: 1 });
    expect(anonymousValidate.status).toBe(401);
  });
});

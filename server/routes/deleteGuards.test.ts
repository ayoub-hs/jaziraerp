import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, resetTestDb, getDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';

describe('Delete guards on v2 catalogue references', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('rejects category deletion when a product references it', async () => {
    const category = await request(app).post('/api/categories').send({ name: 'Guarded Category' });
    expect(category.status).toBe(201);
    seedSku(getDb(), {
      skuId: 'sku-cat-guard',
      productName: 'Guarded Product',
      stockQty: 1,
      stockCost: 1,
      categoryId: category.body.id
    });

    const res = await request(app).delete('/api/categories/Guarded%20Category');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Impossible de supprimer la catégorie/i);
  });

  it('rejects category deletion when a raw material references it', async () => {
    const cat = await request(app).post('/api/categories').send({ name: 'Guard Material', type: 'MATERIAL' });
    seedSku(getDb(), {
      skuId: 'mat-cat-guard',
      productName: 'Guarded Material',
      baseUom: 'kg',
      isSellable: false,
      stockRole: 'RAW_MATERIAL',
      stockQty: 1,
      stockCost: 2,
      categoryId: cat.body.id
    });
    const res = await request(app).delete('/api/categories/Guard%20Material');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Impossible de supprimer la catégorie/i);
  });

  it('allows deleting an unused category', async () => {
    await request(app).post('/api/categories').send({ name: 'Empty Category' });
    const res = await request(app).delete('/api/categories/Empty%20Category');
    expect(res.status).toBe(200);
  });

  it('rejects deleting a tax profile assigned to a SKU', async () => {
    const component = await request(app).post('/api/tax/components').send({
      code: 'TVA_GUARD', label: 'TVA guard', kind: 'VAT', calc_type: 'PERCENT', rate: 19, applies_to: 'SALE'
    });
    expect(component.status).toBe(201);
    const profile = await request(app).post('/api/tax/profiles').send({
      code: 'SALE_GUARD', label: 'Sale guard', applies_to: 'SALE', component_ids: [component.body.id]
    });
    expect(profile.status).toBe(201);

    seedSku(getDb(), {
      skuId: 'sku-tax-guard',
      productName: 'Tax Guard',
      stockQty: 1,
      stockCost: 1
    });
    const assign = await request(app)
      .put('/api/tax/skus/sku-tax-guard')
      .send({ tax_profile_id: profile.body.id });
    expect(assign.status).toBe(200);

    const res = await request(app).delete(`/api/tax/profiles/${profile.body.id}`);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/assigné/i);
  });

  it('allows deleting a tax profile after clearing it from the SKU', async () => {
    const component = await request(app).post('/api/tax/components').send({
      code: 'TVA_FREE', label: 'TVA free', kind: 'VAT', calc_type: 'PERCENT', rate: 7, applies_to: 'SALE'
    });
    const profile = await request(app).post('/api/tax/profiles').send({
      code: 'SALE_FREE', label: 'Sale free', applies_to: 'SALE', component_ids: [component.body.id]
    });
    seedSku(getDb(), { skuId: 'sku-tax-free', productName: 'Tax Free', stockQty: 1, stockCost: 1 });
    await request(app).put('/api/tax/skus/sku-tax-free').send({ tax_profile_id: profile.body.id });
    const clear = await request(app).put('/api/tax/skus/sku-tax-free').send({ tax_profile_id: null });
    expect(clear.status).toBe(200);

    const res = await request(app).delete(`/api/tax/profiles/${profile.body.id}`);
    expect(res.status).toBe(200);
  });
});

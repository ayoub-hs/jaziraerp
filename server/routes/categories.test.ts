import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, resetTestDb, getDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';

describe('Central Category Management API', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('lists categories with correct product and material usage counts', async () => {
    const db = getDb();
    const existingDetergents: any = db.prepare("SELECT id FROM categories WHERE LOWER(name) = 'detergents'").get();
    if (!existingDetergents) {
      db.prepare("INSERT INTO categories (id, name, type, created_at) VALUES ('cat-detergents', 'Detergents', 'BOTH', '2026-01-01')").run();
    }
    const detergentsCat = { body: { id: existingDetergents?.id || 'cat-detergents' } };
    seedSku(db, {
      skuId: 'sku-dish-lemon',
      productName: 'Dishwashing Liquid Lemon',
      retailPrice: 5,
      stockQty: 10,
      stockCost: 2,
      categoryId: detergentsCat.body.id
    });

    db.prepare("INSERT OR IGNORE INTO categories (id, name, type, created_at) VALUES ('cat-fragrance', 'Fragrance', 'MATERIAL', '2026-01-01')").run();
    seedSku(db, {
      skuId: 'mat-labsa', productName: 'LABSA Surfactant', baseUom: 'kg',
      isSellable: false, stockRole: 'RAW_MATERIAL', stockQty: 100, stockCost: 3.5, categoryId: detergentsCat.body.id
    });
    seedSku(db, {
      skuId: 'mat-lemon', productName: 'Lemon Perfume Essence', baseUom: 'L',
      isSellable: false, stockRole: 'RAW_MATERIAL', stockQty: 5, stockCost: 25, categoryId: 'cat-fragrance'
    });

    const res = await request(app).get('/api/categories');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);

    const detergents = res.body.find((c: any) => c.name.toLowerCase() === 'detergents');
    expect(detergents).toBeDefined();
    expect(detergents.product_count).toBe(1);
    expect(detergents.material_count).toBe(1);
    expect(detergents.total_count).toBe(2);
    expect(detergents.type).toBe('BOTH');

    const fragrance = res.body.find((c: any) => c.name.toLowerCase() === 'fragrance');
    expect(fragrance).toBeDefined();
    expect(fragrance.product_count).toBe(0);
    expect(fragrance.material_count).toBe(1);
    expect(fragrance.type).toBe('MATERIAL');
  });

  it('creates new category via POST /api/categories', async () => {
    const res = await request(app)
      .post('/api/categories')
      .send({
        name: 'Eco Cleaners',
        type: 'PRODUCT'
      });
    expect(res.status).toBe(201);
    expect(res.body.name).toBe('Eco Cleaners');

    // Duplicate check
    const dup = await request(app)
      .post('/api/categories')
      .send({ name: 'Eco Cleaners' });
    expect(dup.status).toBe(400);
  });

  it('cascades category rename across product families and raw materials via PUT /api/categories/rename', async () => {
    const db = getDb();
    const cat = await request(app).post('/api/categories').send({ name: 'Industrial Cleaners', type: 'PRODUCT' });
    expect(cat.status).toBe(201);
    seedSku(db, {
      skuId: 'sku-degreaser',
      productName: 'Surface Degreaser',
      retailPrice: 10,
      stockQty: 5,
      stockCost: 5,
      categoryId: cat.body.id
    });
    seedSku(db, {
      skuId: 'mat-caustic', productName: 'Caustic Soda Flakes', baseUom: 'kg',
      isSellable: false, stockRole: 'RAW_MATERIAL', stockQty: 50, stockCost: 1.8, categoryId: cat.body.id
    });

    // 3. Rename 'Industrial Cleaners' -> 'Heavy Duty Cleaners'
    const renameRes = await request(app)
      .put('/api/categories/rename')
      .send({
        old_name: 'Industrial Cleaners',
        new_name: 'Heavy Duty Cleaners'
      });
    expect(renameRes.status).toBe(200);
    expect(renameRes.body.success).toBe(true);
    expect(renameRes.body.updated_products).toBe(2);
    expect(renameRes.body.updated_materials).toBe(1);

    // 4. Verify the category row was renamed and the product still links to it
    const cats = await request(app).get('/api/categories');
    const renamed = cats.body.find((c: any) => c.name === 'Heavy Duty Cleaners');
    expect(renamed).toBeDefined();
    expect(renamed.product_count).toBe(1);

    // 5. Verify the material category still counts under the renamed category
    const refreshed = await request(app).get('/api/categories');
    const renamedRow = refreshed.body.find((c: any) => c.name === 'Heavy Duty Cleaners');
    expect(renamedRow.material_count).toBe(1);
  });

  it('prevents deletion of category if items reference it, and allows deletion when empty', async () => {
    // Pre-create unused category
    await request(app)
      .post('/api/categories')
      .send({ name: 'Temporary Category' });

    // Delete unused -> success
    const delRes = await request(app).delete('/api/categories/Temporary%20Category');
    expect(delRes.status).toBe(200);

    // Create item in 'Permanent Category'
    const permanent = await request(app).post('/api/categories').send({ name: 'Permanent Category' });
    seedSku(getDb(), {
      skuId: 'sku-bleach-extra',
      productName: 'Bleach Extra',
      retailPrice: 5,
      stockQty: 1,
      stockCost: 2,
      categoryId: permanent.body.id
    });

    // Attempt delete -> fails with 400
    const failDel = await request(app).delete('/api/categories/Permanent%20Category');
    expect(failDel.status).toBe(400);
    expect(failDel.body.error).toContain('Impossible de supprimer la catégorie');
  });
});

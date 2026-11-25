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

    db.prepare(`
      INSERT INTO raw_materials (id, name, category, unit, stock_quantity, low_stock_threshold, latest_purchase_cost, created_at, updated_at)
      VALUES ('mat-labsa', 'LABSA Surfactant', 'Detergents', 'kg', 100, 10, 3.500, '2026-01-01', '2026-01-01'),
             ('mat-lemon', 'Lemon Perfume Essence', 'Fragrance', 'L', 5, 1, 25.000, '2026-01-01', '2026-01-01')
    `).run();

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
    db.prepare(`
      INSERT INTO raw_materials (id, name, category, unit, stock_quantity, low_stock_threshold, latest_purchase_cost, created_at, updated_at)
      VALUES ('mat-caustic', 'Caustic Soda Flakes', 'Industrial Cleaners', 'kg', 50, 5, 1.800, '2026-01-01', '2026-01-01')
    `).run();

    // 3. Rename 'Industrial Cleaners' -> 'Heavy Duty Cleaners'
    const renameRes = await request(app)
      .put('/api/categories/rename')
      .send({
        old_name: 'Industrial Cleaners',
        new_name: 'Heavy Duty Cleaners'
      });
    expect(renameRes.status).toBe(200);
    expect(renameRes.body.success).toBe(true);
    expect(renameRes.body.updated_products).toBe(1);
    expect(renameRes.body.updated_materials).toBe(1);

    // 4. Verify the category row was renamed and the product still links to it
    const cats = await request(app).get('/api/categories');
    const renamed = cats.body.find((c: any) => c.name === 'Heavy Duty Cleaners');
    expect(renamed).toBeDefined();
    expect(renamed.product_count).toBe(1);

    // 5. Verify material has new category
    const matCheck: any = db.prepare('SELECT category FROM raw_materials WHERE id = ?').get('mat-caustic');
    expect(matCheck.category).toBe('Heavy Duty Cleaners');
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
    expect(failDel.body.error).toContain('Cannot delete category');
  });
});

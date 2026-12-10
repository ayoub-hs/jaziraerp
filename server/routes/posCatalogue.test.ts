import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb, unauthenticatedRequest } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';

function seedCatalogue(): void {
  const db = getDb();
  db.prepare(`
    INSERT INTO categories (id, name, type, created_at)
    VALUES ('cat-boissons', 'Boissons', 'PRODUCT', '2026-01-01T00:00:00.000Z')
  `).run();

  const rows = [
    ['sku-cafe-1', 'Café 01', '619000010001', 'cat-boissons'],
    ['sku-cafe-2', 'Café 02', '619000010002', 'cat-boissons'],
    ['sku-cafe-3', 'Café 03', '619000010003', 'cat-boissons'],
    ['sku-the-1', 'Thé 01', '619000010004', null],
    ['sku-the-2', 'Thé 02', '619000010005', null]
  ] as const;

  for (const [skuId, name, barcode, categoryId] of rows) {
    seedSku(db, {
      productId: `prod-${skuId}`,
      skuId,
      productName: name,
      code: skuId.toUpperCase(),
      categoryId,
      retailPrice: 2,
      stockQty: 10,
      barcodes: [{ barcode, isPrimary: true }]
    });
  }
}

describe('GET /api/pos/catalogue', () => {
  beforeEach(() => {
    resetTestDb();
    seedCatalogue();
  });

  it('requires a session', async () => {
    const res = await unauthenticatedRequest(app).get('/api/pos/catalogue');
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('AUTH_REQUIRED');
  });

  it('keyset-paginates products and returns only the public projection', async () => {
    const first = await request(app).get('/api/pos/catalogue?limit=2');
    expect(first.status).toBe(200);
    expect(first.body.version).toBe(1);
    expect(first.body.products).toHaveLength(2);
    expect(first.body.products.map((product: any) => product.id)).toEqual([
      'prod-sku-cafe-1',
      'prod-sku-cafe-2'
    ]);
    expect(first.body.next_cursor).toBeTruthy();
    expect(first.body.limit).toBe(2);
    expect(JSON.stringify(first.body)).not.toContain('cost_reference');

    const second = await request(app).get(
      `/api/pos/catalogue?limit=2&cursor=${encodeURIComponent(first.body.next_cursor)}`
    );
    expect(second.status).toBe(200);
    expect(second.body.products.map((product: any) => product.id)).toEqual([
      'prod-sku-cafe-3',
      'prod-sku-the-1'
    ]);

    const third = await request(app).get(
      `/api/pos/catalogue?limit=2&cursor=${encodeURIComponent(second.body.next_cursor)}`
    );
    expect(third.body.products.map((product: any) => product.id)).toEqual(['prod-sku-the-2']);
    expect(third.body.next_cursor).toBeNull();
  });

  it('carries the optional SKU image in the public projection', async () => {
    getDb().prepare(
      "UPDATE skus SET image_url = 'https://cdn.example.test/cafe.jpg' WHERE id = 'sku-cafe-1'"
    ).run();
    const res = await request(app).get('/api/pos/catalogue?search=Caf%C3%A9%2001');
    expect(res.status).toBe(200);
    expect(res.body.products[0].skus[0].image_url).toBe('https://cdn.example.test/cafe.jpg');
  });

  it('searches by product name, SKU code and barcode', async () => {
    const byName = await request(app).get('/api/pos/catalogue?search=th%C3%A9');
    expect(byName.body.products.map((product: any) => product.id).sort()).toEqual([
      'prod-sku-the-1',
      'prod-sku-the-2'
    ]);

    const byCode = await request(app).get('/api/pos/catalogue?search=SKU-CAFE-3');
    expect(byCode.body.products.map((product: any) => product.id)).toEqual(['prod-sku-cafe-3']);

    const byBarcode = await request(app).get('/api/pos/catalogue?search=619000010004');
    expect(byBarcode.body.products.map((product: any) => product.id)).toEqual(['prod-sku-the-1']);
  });

  it('exposes variant options and SKU option values for the matrix picker', async () => {
    const created = await request(app).post('/api/catalog-v2/products').send({
      name: 'Tee Matrice',
      item_type: 'VARIABLE',
      stock_role: 'GOODS',
      options: [
        { code: 'SIZE', name: 'Taille', values: [{ code: 'S', value: 'S' }, { code: 'M', value: 'M' }] },
        { code: 'COLOR', name: 'Couleur', values: [{ code: 'ROUGE', value: 'Rouge' }] }
      ],
      skus: [
        { code: 'TEE-S', base_uom: 'pc', retail_price: 10, option_values: { SIZE: 'S', COLOR: 'ROUGE' } },
        { code: 'TEE-M', base_uom: 'pc', retail_price: 12, option_values: { SIZE: 'M', COLOR: 'ROUGE' } }
      ]
    });
    expect(created.status).toBe(201);

    const res = await request(app).get('/api/pos/catalogue?search=Tee%20Matrice');
    expect(res.status).toBe(200);
    expect(res.body.products).toHaveLength(1);
    expect(res.body.products[0].options).toEqual([
      { code: 'SIZE', name: 'Taille', values: [{ code: 'S', value: 'S' }, { code: 'M', value: 'M' }] },
      { code: 'COLOR', name: 'Couleur', values: [{ code: 'ROUGE', value: 'Rouge' }] }
    ]);
    const optionValuesByCode = Object.fromEntries(
      res.body.products[0].skus.map((sku: any) => [sku.code, sku.option_values])
    );
    expect(optionValuesByCode['TEE-S']).toEqual([
      { option_code: 'SIZE', value_code: 'S', value_label: 'S' },
      { option_code: 'COLOR', value_code: 'ROUGE', value_label: 'Rouge' }
    ]);
    expect(optionValuesByCode['TEE-M']).toEqual([
      { option_code: 'SIZE', value_code: 'M', value_label: 'M' },
      { option_code: 'COLOR', value_code: 'ROUGE', value_label: 'Rouge' }
    ]);
  });

  it('filters by category and rejects an invalid cursor', async () => {    const category = await request(app).get('/api/pos/catalogue?category=Boissons');
    expect(category.status).toBe(200);
    expect(category.body.products).toHaveLength(3);

    const invalid = await request(app).get('/api/pos/catalogue?cursor=not-a-cursor');
    expect(invalid.status).toBe(400);
    expect(invalid.body.code).toBe('INVALID_CURSOR');

    const clamped = await request(app).get('/api/pos/catalogue?limit=9999');
    expect(clamped.status).toBe(200);
    expect(clamped.body.limit).toBe(200);
  });
});

import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, resetTestDb, getDb } from '../../tests/testApp.js';

describe('School Supply Bundles & Library Products API', () => {
  beforeEach(() => {
    resetTestDb();
  });

  async function createTestProducts() {
    // Create stationery family
    const famRes = await request(app)
      .post('/api/products/families')
      .send({
        name: 'Fournitures Scolaires',
        category: 'Fournitures Scolaires',
        type: 'RESALE'
      });
    const familyId = famRes.body.id;

    // Create Product 1: Cahier 24x32
    const p1Res = await request(app)
      .post('/api/products')
      .send({
        family_id: familyId,
        name: 'Cahier 24x32 96p Séyès',
        barcode: '6191234567890',
        isbn: '9789973123456',
        author: 'Éditions Atlas',
        publisher: 'Atlas Tunisie',
        retail_price: 3.500,
        wholesale_price: 2.800,
        stock_quantity: 50,
        low_stock_threshold: 5,
        is_service: 0
      });

    // Create Product 2: Stylos Bleus (boite de 10)
    const p2Res = await request(app)
      .post('/api/products')
      .send({
        family_id: familyId,
        name: 'Stylo Bille Bleu 1.0mm',
        barcode: '6199876543210',
        retail_price: 0.600,
        wholesale_price: 0.450,
        stock_quantity: 100,
        low_stock_threshold: 10,
        is_service: 0
      });

    // Create Service Product: Photocopie A4 N&B
    const p3Res = await request(app)
      .post('/api/products')
      .send({
        family_id: familyId,
        name: 'Photocopie A4 N&B',
        barcode: 'SRV-PHOTOCOPY-A4',
        retail_price: 0.100,
        wholesale_price: 0.080,
        stock_quantity: 0,
        low_stock_threshold: 0,
        is_service: 1
      });

    return {
      familyId,
      p1: p1Res.body,
      p2: p2Res.body,
      p3: p3Res.body
    };
  }

  it('allows searching and looking up products by ISBN', async () => {
    const { p1 } = await createTestProducts();

    // Direct lookup by ISBN endpoint
    const isbnRes = await request(app).get('/api/products/isbn/9789973123456');
    expect(isbnRes.status).toBe(200);
    expect(isbnRes.body.product.id).toBe(p1.id);
    expect(isbnRes.body.product.isbn).toBe('9789973123456');

    // POS barcode scanner lookup endpoint matches ISBN too
    const scanRes = await request(app).get('/api/products/lookup/9789973123456');
    expect(scanRes.status).toBe(200);
    expect(scanRes.body.product.id).toBe(p1.id);

    // Search query matches ISBN or Author
    const searchRes = await request(app).get('/api/products?search=Atlas');
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.length).toBeGreaterThanOrEqual(1);
    expect(searchRes.body[0].id).toBe(p1.id);
  });

  it('creates and lists school supply bundles with auto-calculated or custom price', async () => {
    const { p1, p2 } = await createTestProducts();

    // 1. Create Pack 6ème Année with explicit price
    const res = await request(app)
      .post('/api/bundles')
      .send({
        name: 'Pack Rentrée 6ème Année',
        description: '4 cahiers + 3 stylos',
        price: 15.000,
        items: [
          { product_id: p1.id, quantity: 4 }, // 4 * 3.500 = 14.000
          { product_id: p2.id, quantity: 3 }  // 3 * 0.600 = 1.800 (sum = 15.800)
        ]
      });

    expect(res.status).toBe(201);
    expect(res.body.name).toBe('Pack Rentrée 6ème Année');
    expect(res.body.price).toBe(15.000);
    expect(res.body.items).toHaveLength(2);

    const bundleId = res.body.id;

    // 2. Fetch single bundle
    const singleRes = await request(app).get(`/api/bundles/${bundleId}`);
    expect(singleRes.status).toBe(200);
    expect(singleRes.body.calculated_total).toBe(15.800);
    expect(singleRes.body.price).toBe(15.000);

    // 3. Create bundle with default (auto-calculated) price
    const autoRes = await request(app)
      .post('/api/bundles')
      .send({
        name: 'Pack Écriture Simple',
        items: [
          { product_id: p2.id, quantity: 5 } // 5 * 0.600 = 3.000
        ]
      });
    expect(autoRes.status).toBe(201);
    expect(autoRes.body.price).toBe(3.000);

    // 4. List bundles
    const listRes = await request(app).get('/api/bundles');
    expect(listRes.status).toBe(200);
    expect(listRes.body.length).toBe(2);
  });

  it('validates bundle creation input', async () => {
    const { p1 } = await createTestProducts();

    // Missing name
    const r1 = await request(app).post('/api/bundles').send({
      name: '',
      items: [{ product_id: p1.id, quantity: 1 }]
    });
    expect(r1.status).toBe(400);

    // Empty items
    const r2 = await request(app).post('/api/bundles').send({
      name: 'Pack Vide',
      items: []
    });
    expect(r2.status).toBe(400);

    // Non-existent product
    const r3 = await request(app).post('/api/bundles').send({
      name: 'Pack Invalide',
      items: [{ product_id: 'non-existent-id', quantity: 2 }]
    });
    expect(r3.status).toBe(400);

    // Non-positive quantity
    const r4 = await request(app).post('/api/bundles').send({
      name: 'Pack Negative Qty',
      items: [{ product_id: p1.id, quantity: 0 }]
    });
    expect(r4.status).toBe(400);
  });

  it('updates and deactivates a bundle', async () => {
    const { p1, p2 } = await createTestProducts();

    const createRes = await request(app)
      .post('/api/bundles')
      .send({
        name: 'Pack Initial',
        price: 10.000,
        items: [{ product_id: p1.id, quantity: 2 }]
      });
    const bundleId = createRes.body.id;

    // Update name, price, and items
    const updateRes = await request(app)
      .put(`/api/bundles/${bundleId}`)
      .send({
        name: 'Pack Modifié',
        price: 12.000,
        items: [
          { product_id: p1.id, quantity: 3 },
          { product_id: p2.id, quantity: 2 }
        ]
      });
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.name).toBe('Pack Modifié');
    expect(updateRes.body.price).toBe(12.000);
    expect(updateRes.body.items).toHaveLength(2);

    // Soft delete (archive)
    const delRes = await request(app).delete(`/api/bundles/${bundleId}`);
    expect(delRes.status).toBe(200);

    // Active list no longer contains it
    const activeList = await request(app).get('/api/bundles?active=1');
    expect(activeList.body.find((b: any) => b.id === bundleId)).toBeUndefined();

    // Inactive list contains it
    const inactiveList = await request(app).get('/api/bundles?active=0');
    expect(inactiveList.body.find((b: any) => b.id === bundleId)).toBeDefined();
  });

  it('service products are exempt from stock deductions in sales and refunds', async () => {
    const { p3 } = await createTestProducts();

    // Open register session
    const openRes = await request(app).post('/api/register/open').send({
      opening_cash: 100.000,
      notes: 'Morning shift'
    });
    const sessionId = openRes.body.id;

    // Sell 25 photocopies (service product with 0 stock)
    const saleRes = await request(app).post('/api/sales').send({
      session_id: sessionId,
      items: [
        {
          product_id: p3.id,
          quantity: 25,
          unit_price: 0.100
        }
      ],
      cash_paid: 2.500
    });

    expect(saleRes.status).toBe(201);
    const saleId = saleRes.body.id;

    // Product stock should remain 0 (not negative or deducted)
    const checkProd = await request(app).get('/api/products');
    const serviceProd = checkProd.body.find((p: any) => p.id === p3.id);
    expect(serviceProd.stock_quantity).toBe(0);

    // Service product should NOT appear in low stock list even though stock is 0
    const lowStockRes = await request(app).get('/api/products?low_stock=true');
    const inLowStock = lowStockRes.body.find((p: any) => p.id === p3.id);
    expect(inLowStock).toBeUndefined();

    // Refund the sale - stock should still remain 0, not inflated
    const db = getDb();
    const serviceSaleItem: any = db.prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(saleId);

    const refundRes = await request(app).post(`/api/sales/${saleId}/refund`).send({
      items: [{ sale_item_id: serviceSaleItem.id, quantity: 25 }],
      cash_refunded: 2.500,
      reason: 'Mauvaise impression'
    });
    expect(refundRes.status).toBe(201);

    const checkAfterRefund = await request(app).get('/api/products');
    const serviceProdAfter = checkAfterRefund.body.find((p: any) => p.id === p3.id);
    expect(serviceProdAfter.stock_quantity).toBe(0);
  });

  it('allows clearing nullable fields like description on bundles and isbn/author on products', async () => {
    const { p1 } = await createTestProducts();

    // 1. Create bundle with description
    const bundleRes = await request(app).post('/api/bundles').send({
      name: 'Pack Avec Description',
      description: 'Description initiale à supprimer',
      price: 10.000,
      items: [{ product_id: p1.id, quantity: 2 }]
    });
    expect(bundleRes.status).toBe(201);
    const bundleId = bundleRes.body.id;
    expect(bundleRes.body.description).toBe('Description initiale à supprimer');

    // Update bundle with empty description -> should clear it to null
    const updateBundleRes = await request(app).put(`/api/bundles/${bundleId}`).send({
      description: ''
    });
    expect(updateBundleRes.status).toBe(200);
    expect(updateBundleRes.body.description).toBeNull();

    // 2. Clear ISBN and Author on product
    expect(p1.isbn).toBe('9789973123456');
    const updateProdRes = await request(app).put(`/api/products/${p1.id}`).send({
      isbn: '',
      author: ''
    });
    expect(updateProdRes.status).toBe(200);
    expect(updateProdRes.body.isbn).toBeNull();
    expect(updateProdRes.body.author).toBeNull();
  });

  it('resolves product lookup by ISBN even when scanned with hyphens or spaces', async () => {
    const { p1 } = await createTestProducts();
    // p1 has stored isbn: '9789973123456'

    // Lookup with standard ISBN barcode formatted with hyphens
    const lookupRes = await request(app).get('/api/products/lookup/978-9973-12-345-6');
    expect(lookupRes.status).toBe(200);
    expect(lookupRes.body.product.id).toBe(p1.id);
    expect(lookupRes.body.match_type).toBe('SKU');

    // Direct ISBN endpoint lookup with hyphens
    const isbnRes = await request(app).get('/api/products/isbn/978-9973-12345-6');
    expect(isbnRes.status).toBe(200);
    expect(isbnRes.body.product.id).toBe(p1.id);
  });
});


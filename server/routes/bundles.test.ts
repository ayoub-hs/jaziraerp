import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, resetTestDb, getDb } from '../../tests/testApp.js';
import { skuStock } from '../../tests/fixtures/catalogV2.js';

async function createCatalogue() {
  const notebook = await request(app).post('/api/catalog-v2/products').send({
    name: 'Cahier 24x32 96p Séyès',
    item_type: 'SIMPLE',
    stock_role: 'GOODS',
    skus: [{
      code: 'SKU-CAHIER',
      base_uom: 'pc',
      retail_price: 3.5,
      wholesale_price: 2.8,
      barcodes: [
        { barcode: '6191234567890', is_primary: true },
        { barcode: '9789973123456', type: 'ISBN' }
      ],
      identifiers: [{ type: 'ISBN', value: '9789973123456', is_primary: true }]
    }]
  });
  expect(notebook.status).toBe(201);
  const notebookSku = notebook.body.skus[0];
  await request(app).post('/api/catalog-v2/stock/move').send({
    sku_id: notebookSku.id, qty_base: 50, unit_cost: 1, move_type: 'OPENING'
  });

  const pen = await request(app).post('/api/catalog-v2/products').send({
    name: 'Stylo Bille Bleu 1.0mm',
    item_type: 'SIMPLE',
    stock_role: 'GOODS',
    skus: [{
      code: 'SKU-STYLO',
      base_uom: 'pc',
      retail_price: 0.6,
      wholesale_price: 0.45,
      barcodes: [{ barcode: '6199876543210', is_primary: true }]
    }]
  });
  expect(pen.status).toBe(201);
  await request(app).post('/api/catalog-v2/stock/move').send({
    sku_id: pen.body.skus[0].id, qty_base: 100, unit_cost: 0.3, move_type: 'OPENING'
  });

  const copy = await request(app).post('/api/catalog-v2/products').send({
    name: 'Photocopie A4 N&B',
    item_type: 'SERVICE',
    skus: [{
      code: 'SKU-PHOTOCOPY',
      base_uom: 'pc',
      retail_price: 0.1,
      wholesale_price: 0.08
    }]
  });
  expect(copy.status).toBe(201);

  return {
    notebook: notebookSku,
    pen: pen.body.skus[0],
    copy: copy.body.skus[0]
  };
}

describe('School supply bundles on SKU components', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('allows searching and looking up SKUs by ISBN', async () => {
    const { notebook } = await createCatalogue();

    const lookup = await request(app).get('/api/catalog-v2/lookup/9789973123456');
    expect(lookup.status).toBe(200);
    expect(lookup.body.id).toBe(notebook.id);
    expect(lookup.body.identifiers[0].value).toBe('9789973123456');

    const search = await request(app).get('/api/catalog-v2/products?search=9789973123456');
    expect(search.status).toBe(200);
    expect(search.body.some((p: any) => p.skus?.some((s: any) => s.id === notebook.id))).toBe(true);
  });

  it('creates and lists bundles with auto-calculated or custom price', async () => {
    const { notebook, pen } = await createCatalogue();

    const custom = await request(app).post('/api/bundles').send({
      name: 'Pack 6ème Année',
      description: 'Pack complet',
      price: 3.9,
      items: [
        { sku_id: notebook.id, quantity: 1 },
        { sku_id: pen.id, quantity: 1 }
      ]
    });
    expect(custom.status).toBe(201);

    const auto = await request(app).post('/api/bundles').send({
      name: 'Pack Calculé',
      items: [{ sku_id: notebook.id, quantity: 2 }]
    });
    expect(auto.status).toBe(201);
    expect(auto.body.price).toBe(7);

    const list = await request(app).get('/api/bundles');
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(2);
    const pack = list.body.find((b: any) => b.id === custom.body.id);
    expect(pack.items).toHaveLength(2);
    expect(pack.calculated_total).toBe(4.1);
    expect(pack.price).toBe(3.9);
  });

  it('validates bundle creation input', async () => {
    const { notebook } = await createCatalogue();

    expect((await request(app).post('/api/bundles').send({ items: [{ sku_id: notebook.id, quantity: 1 }] })).status).toBe(400);
    expect((await request(app).post('/api/bundles').send({ name: 'Vide', items: [] })).status).toBe(400);
    expect((await request(app).post('/api/bundles').send({
      name: 'Inconnu', items: [{ sku_id: 'ghost-sku', quantity: 1 }]
    })).status).toBe(400);
    expect((await request(app).post('/api/bundles').send({
      name: 'Quantité', items: [{ sku_id: notebook.id, quantity: 0 }]
    })).status).toBe(400);
  });

  it('updates and deactivates a bundle', async () => {
    const { notebook, pen } = await createCatalogue();
    const created = await request(app).post('/api/bundles').send({
      name: 'Pack à modifier',
      description: 'Ancienne description',
      items: [{ sku_id: notebook.id, quantity: 1 }]
    });
    expect(created.status).toBe(201);

    const updated = await request(app).put(`/api/bundles/${created.body.id}`).send({
      name: 'Pack modifié',
      description: null,
      items: [{ sku_id: pen.id, quantity: 2 }]
    });
    expect(updated.status).toBe(200);
    expect(updated.body.name).toBe('Pack modifié');
    expect(updated.body.description ?? null).toBeNull();
    expect(updated.body.items).toHaveLength(1);
    expect(updated.body.items[0].sku_id).toBe(pen.id);

    const off = await request(app).put(`/api/bundles/${created.body.id}`).send({ active: 0 });
    expect(off.status).toBe(200);
    const active = await request(app).get('/api/bundles');
    expect(active.body.some((b: any) => b.id === created.body.id)).toBe(false);
    const all = await request(app).get('/api/bundles?active=all');
    expect(all.body.some((b: any) => b.id === created.body.id)).toBe(true);
  });

  it('service SKUs are exempt from stock deductions in sales and refunds', async () => {
    const { copy } = await createCatalogue();
    const db = getDb();
    const session = await request(app).post('/api/register/open').send({ counter_name: 'Countertop', opening_cash: 0 });
    const sale = await request(app).post('/api/sales').send({
      session_id: session.body.id,
      items: [{ sku_id: copy.id, quantity: 5, unit_price: 0.1 }],
      cash_paid: 0.5
    });
    expect(sale.status).toBe(201);
    expect(skuStock(db, copy.id)).toBe(0);
    const moves: any[] = db.prepare('SELECT * FROM stock_moves WHERE sku_id = ?').all(copy.id);
    expect(moves).toHaveLength(0);

    const item: any = db.prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(sale.body.id);
    const refund = await request(app).post(`/api/sales/${sale.body.id}/refund`).send({
      items: [{ sale_item_id: item.id, quantity: 5 }],
      cash_refunded: 0.5
    });
    expect(refund.status).toBe(201);
    expect(skuStock(db, copy.id)).toBe(0);
    const movesAfter: any[] = db.prepare('SELECT * FROM stock_moves WHERE sku_id = ?').all(copy.id);
    expect(movesAfter).toHaveLength(0);
  });

  it('allows clearing bundle description and SKU identifiers', async () => {
    const { notebook } = await createCatalogue();
    const created = await request(app).post('/api/bundles').send({
      name: 'Pack nettoyage',
      description: 'À effacer',
      items: [{ sku_id: notebook.id, quantity: 1 }]
    });
    expect(created.status).toBe(201);

    const clearedBundle = await request(app).put(`/api/bundles/${created.body.id}`).send({ description: null });
    expect(clearedBundle.status).toBe(200);
    expect(clearedBundle.body.description ?? null).toBeNull();

    const clearedSku = await request(app)
      .put(`/api/catalog-v2/skus/${notebook.id}`)
      .send({ identifiers: [] });
    expect(clearedSku.status).toBe(200);
    expect(clearedSku.body.identifiers).toHaveLength(0);
  });

  it('resolves an ISBN lookup even when typed with hyphens or spaces', async () => {
    const { notebook } = await createCatalogue();
    const lookup = await request(app).get('/api/catalog-v2/lookup/978-9973-12-345-6');
    expect(lookup.status).toBe(200);
    expect(lookup.body.id).toBe(notebook.id);
    expect(lookup.body.match_type).toBe('IDENTIFIER');
  });
});

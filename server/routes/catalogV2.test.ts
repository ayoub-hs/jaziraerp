import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { pruneCatalogChanges } from '../services/catalogChangeService.js';

const simplePayload = {
  name: 'Savon test',
  category_id: 'cat-detergents',
  item_type: 'SIMPLE',
  stock_role: 'GOODS',
  skus: [{
    code: 'SKU-SAVON-1',
    name: 'Savon test 1pc',
    base_uom: 'pc',
    retail_price: 2.5,
    wholesale_price: 2,
    barcodes: [{ barcode: '619000000001', type: 'EAN', is_primary: true }]
  }]
};

describe('catalogue v2 — product model and SKU', () => {
  beforeEach(() => resetTestDb());

  it('creates a simple product with one SKU, UoM and barcode', async () => {
    const res = await request(app).post('/api/catalog-v2/products').send(simplePayload);
    expect(res.status).toBe(201);
    expect(res.body.item_type).toBe('SIMPLE');
    expect(res.body.skus).toHaveLength(1);
    expect(res.body.skus[0].code).toBe('SKU-SAVON-1');
    expect(res.body.skus[0].uoms).toHaveLength(1);
    expect(res.body.skus[0].uoms[0]).toMatchObject({ uom: 'pc', factor_to_base: 1 });
    expect(res.body.skus[0].barcodes[0]).toMatchObject({ barcode: '619000000001', is_primary: 1 });
  });

  it('blocks raw material creation when manufacturing is off', async () => {
    const db = getDb();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('enabled_modules', '[]')").run();

    const payload = {
      name: 'Matière test',
      item_type: 'SIMPLE',
      stock_role: 'RAW_MATERIAL',
      skus: [{ code: 'SKU-RAW-1', base_uom: 'kg', retail_price: 1 }]
    };
    const blocked = await request(app).post('/api/catalog-v2/products').send(payload);
    expect(blocked.status).toBe(422);
    expect(blocked.body.code).toBe('MANUFACTURING_DISABLED');

    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('enabled_modules', '[\"manufacturing\"]')").run();
    const allowed = await request(app).post('/api/catalog-v2/products').send(payload);
    expect(allowed.status).toBe(201);

    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('enabled_modules', '[]')").run();
    const duplicate = await request(app)
      .post(`/api/catalog-v2/products/${allowed.body.id}/duplicate`)
      .send({});
    expect(duplicate.status).toBe(422);
    expect(duplicate.body.code).toBe('MANUFACTURING_DISABLED');
  });

  it('creates a variable product with only the requested option combinations', async () => {
    const res = await request(app).post('/api/catalog-v2/products').send({
      name: 'Lessive test',
      item_type: 'VARIABLE',
      stock_role: 'GOODS',
      options: [{
        code: 'SIZE',
        name: 'Format',
        values: [
          { code: '1L', value: '1 L' },
          { code: '5L', value: '5 L' }
        ]
      }],
      skus: [
        { code: 'SKU-LES-1L', base_uom: 'L', retail_price: 5, option_values: { SIZE: '1L' } },
        { code: 'SKU-LES-5L', base_uom: 'L', retail_price: 20, option_values: { SIZE: '5L' } }
      ]
    });
    expect(res.status).toBe(201);
    expect(res.body.skus).toHaveLength(2);
    expect(res.body.skus.map((s: any) => s.variant_label).sort()).toEqual(['1 L', '5 L']);
    expect(res.body.skus[0].option_values[0].option_code).toBe('SIZE');
  });

  it('rejects a SKU with a missing or unknown option value', async () => {
    const missing = await request(app).post('/api/catalog-v2/products').send({
      name: 'Bad variable',
      item_type: 'VARIABLE',
      options: [{ code: 'SIZE', name: 'Format', values: [{ code: '1L', value: '1 L' }] }],
      skus: [{ code: 'SKU-BAD-1', base_uom: 'L', retail_price: 1 }]
    });
    expect(missing.status).toBe(400);
    expect(missing.body.error).toMatch(/chaque option/i);

    const unknown = await request(app).post('/api/catalog-v2/products').send({
      name: 'Bad option',
      item_type: 'VARIABLE',
      options: [{ code: 'SIZE', name: 'Format', values: [{ code: '1L', value: '1 L' }] }],
      skus: [{ code: 'SKU-BAD-2', base_uom: 'L', retail_price: 1, option_values: { SIZE: '9L' } }]
    });
    expect(unknown.status).toBe(400);
  });

  it('duplicates a product with new SKU codes and barcodes, inactive', async () => {
    const created = await request(app).post('/api/catalog-v2/products').send(simplePayload);
    const duplicate = await request(app).post(`/api/catalog-v2/products/${created.body.id}/duplicate`).send({ name: 'Savon copie' });
    expect(duplicate.status).toBe(201);
    expect(duplicate.body.id).not.toBe(created.body.id);
    expect(duplicate.body.active).toBe(0);
    expect(duplicate.body.skus[0].code).not.toBe(created.body.skus[0].code);
    expect(duplicate.body.skus[0].barcodes[0].barcode).not.toBe(created.body.skus[0].barcodes[0].barcode);
  });

  it('duplicates a SKU inside the same product', async () => {
    const created = await request(app).post('/api/catalog-v2/products').send(simplePayload);
    const duplicate = await request(app).post(`/api/catalog-v2/skus/${created.body.skus[0].id}/duplicate`).send({});
    expect(duplicate.status).toBe(201);
    expect(duplicate.body.product_id).toBe(created.body.id);
    expect(duplicate.body.code).not.toBe(created.body.skus[0].code);
  });

  it('records a stock move and rebuilds the ledger through the API', async () => {
    const created = await request(app).post('/api/catalog-v2/products').send(simplePayload);
    const skuId = created.body.skus[0].id;
    const move = await request(app).post('/api/catalog-v2/stock/move').send({
      sku_id: skuId,
      qty_base: 12,
      unit_cost: 1.5,
      move_type: 'OPENING',
      idempotency_key: 'api-stock-1'
    });
    expect(move.status).toBe(201);
    const stock = await request(app).get(`/api/catalog-v2/stock/${skuId}`);
    expect(stock.body.qty).toBe(12);
    const rebuilt = await request(app).post('/api/catalog-v2/stock/rebuild').send({ apply: true });
    expect(rebuilt.status).toBe(200);
    expect(rebuilt.body.differences).toEqual([]);
  });

  it('serves bootstrap and incremental change feed with tombstones', async () => {
    const created = await request(app).post('/api/catalog-v2/products').send(simplePayload);
    const bootstrap = await request(app).get('/api/catalog-v2/bootstrap');
    expect(bootstrap.status).toBe(200);
    expect(bootstrap.body.rev).toBeGreaterThan(0);
    expect(bootstrap.body.products.some((p: any) => p.id === created.body.id)).toBe(true);

    const before = await request(app).get('/api/catalog-v2/changes?since=0');
    expect(before.body.changes[0].op).toBe('UPSERT');
    const rev = before.body.rev;

    await request(app).post('/api/catalog-v2/bulk-price/apply').send({
      sku_ids: [created.body.skus[0].id],
      retail_price: 4,
      reason: 'Feed test'
    });
    const afterPrice = await request(app).get(`/api/catalog-v2/changes?since=${rev}`);
    expect(afterPrice.body.changes).toHaveLength(1);
    expect(afterPrice.body.changes[0].entity_type).toBe('PRODUCT_MODEL');

    const deactivated = await request(app).post(`/api/catalog-v2/products/${created.body.id}/deactivate`).send({});
    expect(deactivated.status).toBe(200);
    const afterDelete = await request(app).get(`/api/catalog-v2/changes?since=${afterPrice.body.rev}`);
    expect(afterDelete.body.changes[0].op).toBe('DELETE');
  });

  it('previews and applies a bulk price update with history', async () => {
    const created = await request(app).post('/api/catalog-v2/products').send(simplePayload);
    const skuId = created.body.skus[0].id;
    const preview = await request(app).post('/api/catalog-v2/bulk-price/preview').send({
      sku_ids: [skuId],
      retail_price: 3.25
    });
    expect(preview.status).toBe(200);
    expect(preview.body.count).toBe(1);
    expect(preview.body.rows[0].retail_price).toBe(2.5);

    const applied = await request(app).post('/api/catalog-v2/bulk-price/apply').send({
      sku_ids: [skuId],
      retail_price: 3.25,
      reason: 'Test'
    });
    expect(applied.status).toBe(200);
    expect(applied.body.count).toBe(1);
    const sku: any = getDb().prepare('SELECT retail_price FROM skus WHERE id = ?').get(skuId);
    expect(sku.retail_price).toBe(3.25);
    const history: any = getDb().prepare('SELECT COUNT(*) AS c FROM sku_price_history WHERE sku_id = ? AND batch_id = ?').get(skuId, applied.body.batch_id);
    expect(history.c).toBe(1);
  });

  it('manages VIRTUAL bundle components and rejects invalid ones', async () => {
    const simple = await request(app).post('/api/catalog-v2/products').send(simplePayload);
    expect(simple.status).toBe(201);
    const componentSkuId = simple.body.skus[0].id;

    const bundle = await request(app).post('/api/catalog-v2/products').send({
      name: 'Pack test',
      item_type: 'BUNDLE',
      bundle_mode: 'VIRTUAL',
      skus: [{ code: 'SKU-PACK-1', name: 'Pack test', base_uom: 'pc', retail_price: 10 }]
    });
    expect(bundle.status).toBe(201);
    const bundleSkuId = bundle.body.skus[0].id;

    const added = await request(app)
      .post(`/api/catalog-v2/bundles/${bundleSkuId}/items`)
      .send({ component_sku_id: componentSkuId, qty_base: 2 });
    expect(added.status).toBe(201);
    expect(added.body).toMatchObject({ bundle_sku_id: bundleSkuId, component_sku_id: componentSkuId, qty_base: 2 });

    const updated = await request(app)
      .post(`/api/catalog-v2/bundles/${bundleSkuId}/items`)
      .send({ component_sku_id: componentSkuId, qty_base: 3 });
    expect(updated.status).toBe(201);

    const list = await request(app).get(`/api/catalog-v2/bundles/${bundleSkuId}/items`);
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({
      component_sku_id: componentSkuId,
      code: 'SKU-SAVON-1',
      qty_base: 3,
      stock_quantity: 0
    });

    const self = await request(app)
      .post(`/api/catalog-v2/bundles/${bundleSkuId}/items`)
      .send({ component_sku_id: bundleSkuId, qty_base: 1 });
    expect(self.status).toBe(400);

    const notBundle = await request(app).get(`/api/catalog-v2/bundles/${componentSkuId}/items`);
    expect(notBundle.status).toBe(400);

    const assembled = await request(app).post('/api/catalog-v2/products').send({
      name: 'Pack assemblé',
      item_type: 'BUNDLE',
      bundle_mode: 'ASSEMBLED',
      skus: [{ code: 'SKU-PACK-2', name: 'Pack assemblé', base_uom: 'pc', retail_price: 10 }]
    });
    expect(assembled.status).toBe(201);
    const refused = await request(app)
      .post(`/api/catalog-v2/bundles/${assembled.body.skus[0].id}/items`)
      .send({ component_sku_id: componentSkuId, qty_base: 1 });
    expect(refused.status).toBe(400);

    const removed = await request(app)
      .delete(`/api/catalog-v2/bundles/${bundleSkuId}/items/${componentSkuId}`);
    expect(removed.status).toBe(200);
    const empty = await request(app).get(`/api/catalog-v2/bundles/${bundleSkuId}/items`);
    expect(empty.body).toHaveLength(0);
    const again = await request(app)
      .delete(`/api/catalog-v2/bundles/${bundleSkuId}/items/${componentSkuId}`);
    expect(again.status).toBe(404);
  });

  it('edits a two-option variant matrix atomically with price history', async () => {
    const created = await request(app).post('/api/catalog-v2/products').send({
      name: 'T-shirt test',
      item_type: 'VARIABLE',
      stock_role: 'GOODS',
      options: [
        { code: 'SIZE', name: 'Taille', values: [{ code: 'S', value: 'S' }, { code: 'M', value: 'M' }] },
        { code: 'COLOR', name: 'Couleur', values: [{ code: 'RED', value: 'Rouge' }, { code: 'BLUE', value: 'Bleu' }] }
      ],
      skus: [
        { code: 'SKU-TS-S-RED', base_uom: 'pc', retail_price: 10, wholesale_price: 8, option_values: { SIZE: 'S', COLOR: 'RED' } },
        { code: 'SKU-TS-S-BLUE', base_uom: 'pc', retail_price: 10, wholesale_price: 8, option_values: { SIZE: 'S', COLOR: 'BLUE' } },
        { code: 'SKU-TS-M-RED', base_uom: 'pc', retail_price: 11, wholesale_price: 9, option_values: { SIZE: 'M', COLOR: 'RED' } },
        { code: 'SKU-TS-M-BLUE', base_uom: 'pc', retail_price: 11, wholesale_price: 9, option_values: { SIZE: 'M', COLOR: 'BLUE' } }
      ]
    });
    expect(created.status).toBe(201);
    expect(created.body.options).toHaveLength(2);
    const byCode = new Map(created.body.skus.map((sku: any) => [sku.code, sku]));

    const updated = await request(app)
      .post(`/api/catalog-v2/products/${created.body.id}/variant-matrix`)
      .send({
        updates: [
          { sku_id: (byCode.get('SKU-TS-S-RED') as any).id, retail_price: 12.5, barcode: '619000099001' },
          { sku_id: (byCode.get('SKU-TS-M-BLUE') as any).id, retail_price: 13, wholesale_price: 10 }
        ]
      });
    expect(updated.status).toBe(200);
    expect(updated.body.count).toBe(2);
    expect(updated.body.barcodes).toEqual([
      { sku_id: (byCode.get('SKU-TS-S-RED') as any).id, barcode: '619000099001' }
    ]);
    const barcodeRow: any = getDb().prepare(
      "SELECT barcode, is_primary FROM barcodes WHERE sku_id = ?"
    ).get((byCode.get('SKU-TS-S-RED') as any).id);
    expect(barcodeRow).toMatchObject({ barcode: '619000099001', is_primary: 1 });

    const imageUpdated = await request(app)
      .post(`/api/catalog-v2/products/${created.body.id}/variant-matrix`)
      .send({
        updates: [{
          sku_id: (byCode.get('SKU-TS-S-BLUE') as any).id,
          image_url: 'https://cdn.example.test/ts-s-blue.jpg'
        }]
      });
    expect(imageUpdated.status).toBe(200);
    expect(imageUpdated.body.images).toEqual([
      { sku_id: (byCode.get('SKU-TS-S-BLUE') as any).id, image_url: 'https://cdn.example.test/ts-s-blue.jpg' }
    ]);
    const imageRow: any = getDb().prepare(
      'SELECT image_url FROM skus WHERE code = ?'
    ).get('SKU-TS-S-BLUE');
    expect(imageRow.image_url).toBe('https://cdn.example.test/ts-s-blue.jpg');

    const unsafeImage = await request(app)
      .post(`/api/catalog-v2/products/${created.body.id}/variant-matrix`)
      .send({
        updates: [{
          sku_id: (byCode.get('SKU-TS-S-BLUE') as any).id,
          image_url: 'javascript:alert(1)'
        }]
      });
    expect(unsafeImage.status).toBe(400);
    expect(unsafeImage.body.code).toBe('INVALID_IMAGE_URL');
    const mixedContent = await request(app)
      .post(`/api/catalog-v2/products/${created.body.id}/variant-matrix`)
      .send({
        updates: [{
          sku_id: (byCode.get('SKU-TS-S-BLUE') as any).id,
          image_url: 'http://cdn.example.test/img.jpg'
        }]
      });
    expect(mixedContent.status).toBe(400);

    const imageCleared = await request(app)
      .post(`/api/catalog-v2/products/${created.body.id}/variant-matrix`)
      .send({
        updates: [{ sku_id: (byCode.get('SKU-TS-S-BLUE') as any).id, image_url: null }]
      });
    expect(imageCleared.status).toBe(200);
    const clearedImage: any = getDb().prepare(
      'SELECT image_url FROM skus WHERE code = ?'
    ).get('SKU-TS-S-BLUE');
    expect(clearedImage.image_url).toBeNull();

    const sizeOption = created.body.options.find((option: any) => option.code === 'SIZE');
    const sValue = sizeOption.values.find((value: any) => value.code === 'S');
    const mValue = sizeOption.values.find((value: any) => value.code === 'M');
    const renamed = await request(app)
      .put(`/api/catalog-v2/products/${created.body.id}/options/values`)
      .send({ values: [{ value_id: sValue.id, value: 'Small' }] });
    expect(renamed.status).toBe(200);
    expect(renamed.body.count).toBe(1);
    const redLabel: any = getDb().prepare(
      "SELECT variant_label FROM skus WHERE code = 'SKU-TS-S-RED'"
    ).get();
    expect(redLabel.variant_label).toBe('Small / Rouge');
    const blueLabel: any = getDb().prepare(
      "SELECT variant_label FROM skus WHERE code = 'SKU-TS-S-BLUE'"
    ).get();
    expect(blueLabel.variant_label).toBe('Small / Bleu');

    const duplicateLabel = await request(app)
      .put(`/api/catalog-v2/products/${created.body.id}/options/values`)
      .send({ values: [{ value_id: sValue.id, value: 'M' }] });
    expect(duplicateLabel.status).toBe(409);
    expect(duplicateLabel.body.code).toBe('DUPLICATE_OPTION_VALUE');
    const emptyLabel = await request(app)
      .put(`/api/catalog-v2/products/${created.body.id}/options/values`)
      .send({ values: [{ value_id: mValue.id, value: '  ' }] });
    expect(emptyLabel.status).toBe(400);
    const foreignValue = await request(app)
      .put(`/api/catalog-v2/products/${created.body.id}/options/values`)
      .send({ values: [{ value_id: 'nope', value: 'X' }] });
    expect(foreignValue.status).toBe(404);
    const renameAudit: any = getDb().prepare(
      "SELECT action FROM audit_log WHERE action = 'CATALOG_OPTION_VALUES_RENAMED' ORDER BY rowid DESC LIMIT 1"
    ).get();
    expect(renameAudit.action).toBe('CATALOG_OPTION_VALUES_RENAMED');

    const duplicateBarcode = await request(app)
      .post(`/api/catalog-v2/products/${created.body.id}/variant-matrix`)
      .send({ updates: [{ sku_id: (byCode.get('SKU-TS-S-BLUE') as any).id, barcode: '619000099001' }] });
    expect(duplicateBarcode.status).toBe(409);
    expect(duplicateBarcode.body.code).toBe('BARCODE_IN_USE');

    const invalidBarcode = await request(app)
      .post(`/api/catalog-v2/products/${created.body.id}/variant-matrix`)
      .send({ updates: [{ sku_id: (byCode.get('SKU-TS-S-BLUE') as any).id, barcode: 'abc' }] });
    expect(invalidBarcode.status).toBe(400);
    expect(invalidBarcode.body.code).toBe('INVALID_BARCODE');

    const replaced = await request(app)
      .post(`/api/catalog-v2/products/${created.body.id}/variant-matrix`)
      .send({ updates: [{ sku_id: (byCode.get('SKU-TS-S-RED') as any).id, barcode: '619000099003' }] });
    expect(replaced.status).toBe(200);
    const replacedRow: any = getDb().prepare(
      "SELECT id, barcode FROM barcodes WHERE sku_id = ?"
    ).get((byCode.get('SKU-TS-S-RED') as any).id);
    expect(replacedRow.barcode).toBe('619000099003');

    const cleared = await request(app)
      .post(`/api/catalog-v2/products/${created.body.id}/variant-matrix`)
      .send({ updates: [{ sku_id: (byCode.get('SKU-TS-S-RED') as any).id, barcode: null }] });
    expect(cleared.status).toBe(200);
    const clearedCount: any = getDb().prepare(
      'SELECT COUNT(*) AS count FROM barcodes WHERE sku_id = ?'
    ).get((byCode.get('SKU-TS-S-RED') as any).id);
    expect(clearedCount.count).toBe(0);
    const red: any = getDb().prepare("SELECT retail_price, wholesale_price FROM skus WHERE code = 'SKU-TS-S-RED'").get();
    expect(red).toMatchObject({ retail_price: 12.5, wholesale_price: 8 });
    const blue: any = getDb().prepare("SELECT retail_price, wholesale_price FROM skus WHERE code = 'SKU-TS-M-BLUE'").get();
    expect(blue).toMatchObject({ retail_price: 13, wholesale_price: 10 });

    const history: any = getDb().prepare(
      'SELECT COUNT(*) AS count FROM sku_price_history WHERE batch_id = ?'
    ).get(updated.body.batch_id);
    expect(history.count).toBe(3);
    const audit: any = getDb().prepare(
      "SELECT action FROM audit_log WHERE action = 'CATALOG_MATRIX_UPDATED' ORDER BY rowid DESC LIMIT 1"
    ).get();
    expect(audit.action).toBe('CATALOG_MATRIX_UPDATED');

    const badSku = await request(app)
      .post(`/api/catalog-v2/products/${created.body.id}/variant-matrix`)
      .send({ updates: [{ sku_id: 'nope', retail_price: 1 }] });
    expect(badSku.status).toBe(404);
    const noPrice = await request(app)
      .post(`/api/catalog-v2/products/${created.body.id}/variant-matrix`)
      .send({ updates: [{ sku_id: (byCode.get('SKU-TS-S-RED') as any).id }] });
    expect(noPrice.status).toBe(400);
    const negative = await request(app)
      .post(`/api/catalog-v2/products/${created.body.id}/variant-matrix`)
      .send({ updates: [{ sku_id: (byCode.get('SKU-TS-S-RED') as any).id, retail_price: -1 }] });
    expect(negative.status).toBe(400);

    const simple = await request(app).post('/api/catalog-v2/products').send(simplePayload);
    const notVariable = await request(app)
      .post(`/api/catalog-v2/products/${simple.body.id}/variant-matrix`)
      .send({ updates: [{ sku_id: simple.body.skus[0].id, retail_price: 3 }] });
    expect(notVariable.status).toBe(400);
    expect(notVariable.body.code).toBe('MATRIX_NOT_VARIABLE');

    const oneOption = await request(app).post('/api/catalog-v2/products').send({
      name: 'One option',
      item_type: 'VARIABLE',
      options: [{ code: 'SIZE', name: 'Taille', values: [{ code: 'S', value: 'S' }] }],
      skus: [{ code: 'SKU-ONE-S', base_uom: 'pc', retail_price: 5, option_values: { SIZE: 'S' } }]
    });
    const oneOptionUpdate = await request(app)
      .post(`/api/catalog-v2/products/${oneOption.body.id}/variant-matrix`)
      .send({ updates: [{ sku_id: oneOption.body.skus[0].id, retail_price: 6 }] });
    expect(oneOptionUpdate.status).toBe(200);

    const threeOptions = await request(app).post('/api/catalog-v2/products').send({
      name: 'Trois options',
      item_type: 'VARIABLE',
      options: [
        { code: 'SIZE', name: 'Taille', values: [{ code: 'S', value: 'S' }] },
        { code: 'COLOR', name: 'Couleur', values: [{ code: 'RED', value: 'Rouge' }] },
        { code: 'FINISH', name: 'Finition', values: [{ code: 'MAT', value: 'Mat' }] }
      ],
      skus: [{
        code: 'SKU-THREE',
        base_uom: 'pc',
        retail_price: 20,
        option_values: { SIZE: 'S', COLOR: 'RED', FINISH: 'MAT' }
      }]
    });
    expect(threeOptions.status).toBe(201);
    const threeUpdate = await request(app)
      .post(`/api/catalog-v2/products/${threeOptions.body.id}/variant-matrix`)
      .send({ updates: [{ sku_id: threeOptions.body.skus[0].id, retail_price: 22 }] });
    expect(threeUpdate.status).toBe(200);
    const threeSku: any = getDb().prepare('SELECT retail_price FROM skus WHERE code = ?').get('SKU-THREE');
    expect(threeSku.retail_price).toBe(22);

  });

  it('bulk-updates tracking and availability flags on selected SKUs', async () => {
    const first = await request(app).post('/api/catalog-v2/products').send(simplePayload);
    const second = await request(app).post('/api/catalog-v2/products').send({
      name: 'Savon bulk 2',
      item_type: 'SIMPLE',
      stock_role: 'GOODS',
      skus: [{ code: 'SKU-SAVON-2', name: 'Savon bulk 2', base_uom: 'pc', retail_price: 3 }]
    });
    const ids = [first.body.skus[0].id, second.body.skus[0].id];

    const updated = await request(app).post('/api/catalog-v2/skus/bulk-update').send({
      sku_ids: ids,
      track_lots: 1,
      track_serials: 1,
      stock_policy: 'BLOCK',
      active: 0
    });
    expect(updated.status).toBe(200);
    expect(updated.body.count).toBe(2);
    expect(updated.body.fields).toMatchObject({ track_lots: 1, track_serials: 1, stock_policy: 'BLOCK', active: 0 });
    for (const id of ids) {
      const sku: any = getDb().prepare(
        'SELECT track_lots, track_serials, stock_policy, active FROM skus WHERE id = ?'
      ).get(id);
      expect(sku).toMatchObject({ track_lots: 1, track_serials: 1, stock_policy: 'BLOCK', active: 0 });
    }
    const audit: any = getDb().prepare(
      "SELECT action FROM audit_log WHERE action = 'CATALOG_BULK_SKU_UPDATED' ORDER BY rowid DESC LIMIT 1"
    ).get();
    expect(audit.action).toBe('CATALOG_BULK_SKU_UPDATED');

    const empty = await request(app).post('/api/catalog-v2/skus/bulk-update').send({ sku_ids: [] });
    expect(empty.status).toBe(400);
    expect(empty.body.code).toBe('SKU_IDS_REQUIRED');
    const unknown = await request(app)
      .post('/api/catalog-v2/skus/bulk-update')
      .send({ sku_ids: ['nope'], active: 1 });
    expect(unknown.status).toBe(404);
    const noFields = await request(app)
      .post('/api/catalog-v2/skus/bulk-update')
      .send({ sku_ids: ids });
    expect(noFields.status).toBe(400);
    expect(noFields.body.code).toBe('NO_FIELDS');
    const badPolicy = await request(app)
      .post('/api/catalog-v2/skus/bulk-update')
      .send({ sku_ids: ids, stock_policy: 'WHATEVER' });
    expect(badPolicy.status).toBe(400);

    const service = await request(app).post('/api/catalog-v2/products').send({
      name: 'Service bulk',
      item_type: 'SERVICE',
      skus: [{ code: 'SKU-SERVICE-1', name: 'Service bulk', base_uom: 'pc', retail_price: 10 }]
    });
    expect(service.status).toBe(201);
    const refused = await request(app).post('/api/catalog-v2/skus/bulk-update').send({
      sku_ids: [service.body.skus[0].id],
      track_lots: 1
    });
    expect(refused.status).toBe(422);
    expect(refused.body.code).toBe('TRACKING_REQUIRES_STOCK');
  });

  it('updates tracking flags and clears them when stock tracking is off', async () => {
    const created = await request(app).post('/api/catalog-v2/products').send(simplePayload);
    expect(created.status).toBe(201);
    const skuId = created.body.skus[0].id;

    const updated = await request(app).put(`/api/catalog-v2/skus/${skuId}`).send({
      track_lots: 1,
      track_serials: 1,
      min_stock: 3,
      stock_policy: 'BLOCK',
      retail_price: 3.25
    });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({
      track_stock: 1,
      track_lots: 1,
      track_serials: 1,
      stock_policy: 'BLOCK',
      min_stock: 3,
      retail_price: 3.25
    });
    const stored: any = getDb().prepare(
      'SELECT track_lots, track_serials FROM skus WHERE id = ?'
    ).get(skuId);
    expect(stored).toMatchObject({ track_lots: 1, track_serials: 1 });

    const off = await request(app).put(`/api/catalog-v2/skus/${skuId}`).send({ track_stock: 0 });
    expect(off.status).toBe(200);
    expect(off.body).toMatchObject({ track_stock: 0, track_lots: 0, track_serials: 0 });
  });
});


describe('catalogue change feed pruning', () => {
  it('asks for a full resync when the client is behind the retained rev', async () => {
    resetTestDb();
    const created = await request(app).post('/api/catalog-v2/products').send(simplePayload);
    expect(created.status).toBe(201);
    await request(app).post(`/api/catalog-v2/products/${created.body.id}/duplicate`).send({ name: 'Copie feed' });
    pruneCatalogChanges(getDb(), 1);
    const res = await request(app).get('/api/catalog-v2/changes?since=0');
    expect(res.status).toBe(200);
    expect(res.body.full_resync).toBe(true);
  });
});

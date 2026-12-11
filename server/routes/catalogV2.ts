import { Router, type Request, type Response } from 'express';
import { getDb } from '../db/index.js';
import { requireAdmin, requireSession } from '../middleware/adminGuard.js';
import { actorFromContext, writeAudit } from '../services/auditLog.js';
import { CatalogV2SaleError, createCatalogV2Sale } from '../services/catalogV2SaleService.js';
import { CatalogV2PurchaseError, createCatalogV2Purchase } from '../services/catalogV2PurchaseService.js';
import { getSkuStock, getStockChanges, recordStockMove, rebuildStockLevels, StockError } from '../services/stockLedgerService.js';
import { getCatalogChanges, recordCatalogChange } from '../services/catalogChangeService.js';
import {
  CatalogV2Error,
  applyBulkPrices,
  createProductModel,
  updateSku,
  duplicateProductModel,
  duplicateSku,
  getProductModel,
  getSku,
  addBundleItem,
  listBundleItems,
  listBundleSubstitutes,
  addBundleSubstitute,
  removeBundleSubstitute,
  bulkUpdateSkus,
  updateVariantMatrix,
  renameOptionValues,
  removeBundleItem,
  listProductModels,
  previewBulkPrices
} from '../services/catalogV2Service.js';

export const catalogV2Router = Router();

/** Costs are management data: admin-only even on an otherwise readable catalogue. */
function stripCostsForNonAdmin(payload: any, auth: any): any {
  if (auth?.role === 'ADMIN') return payload;
  if (Array.isArray(payload)) return payload.map(item => stripCostsForNonAdmin(item, auth));
  if (!payload || typeof payload !== 'object') return payload;
  const clone: any = { ...payload };
  delete clone.cost_reference;
  delete clone.purchase_cost;
  delete clone.latest_purchase_cost;
  if (Array.isArray(clone.skus)) clone.skus = clone.skus.map((sku: any) => stripCostsForNonAdmin(sku, auth));
  return clone;
}
catalogV2Router.use(requireSession);

function fail(res: Response, err: any): void {
  if (err instanceof CatalogV2Error) {
    res.status(err.status).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
    return;
  }
  res.status(400).json({ error: err?.message || 'Erreur catalogue.' });
}

catalogV2Router.get('/bootstrap', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const rev: any = db.prepare('SELECT COALESCE(MAX(rev), 0) AS rev FROM catalog_changes').get();
    res.json({
      rev: Number(rev?.rev || 0),
      products: stripCostsForNonAdmin(listProductModels(db, { active: '1', limit: 10000 }), req.auth)
    });
  } catch (err) {
    fail(res, err);
  }
});

catalogV2Router.get('/stock/changes', (req: Request, res: Response) => {
  try {
    res.json(getStockChanges(getDb(), Number(req.query.since) || 0));
  } catch (err) {
    fail(res, err);
  }
});

catalogV2Router.get('/changes', (req: Request, res: Response) => {
  try {
    res.json(getCatalogChanges(getDb(), Number(req.query.since) || 0));
  } catch (err) {
    fail(res, err);
  }
});

catalogV2Router.get('/products', (req: Request, res: Response) => {
  try {
    res.json(stripCostsForNonAdmin(listProductModels(getDb(), {
      search: req.query.search ? String(req.query.search) : undefined,
      active: req.query.active ? String(req.query.active) : undefined,
      low_stock: req.query.low_stock === '1' || req.query.low_stock === 'true',
      limit: req.query.limit ? Number(req.query.limit) : undefined,
      offset: req.query.offset ? Number(req.query.offset) : undefined
    }), req.auth));
  } catch (err) {
    fail(res, err);
  }
});

catalogV2Router.get('/lookup/:barcode', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const rawCode = String(req.params.barcode || '');
    const barcodeEndpoint: any = db.prepare(`
      SELECT b.barcode, b.sku_id, b.sku_uom_id
      FROM barcodes b WHERE b.barcode = ?
    `).get(rawCode);
    if (barcodeEndpoint) {
      const sku = getSku(db, barcodeEndpoint.sku_id);
      const uom = db.prepare('SELECT * FROM sku_uoms WHERE id = ?').get(barcodeEndpoint.sku_uom_id);
      res.json(stripCostsForNonAdmin({
        ...sku,
        barcode: barcodeEndpoint.barcode,
        matched_uom: uom || null,
        match_type: 'SKU'
      }, req.auth));
      return;
    }

    const normalize = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const wanted = normalize(rawCode);
    const identifiers: any[] = db.prepare('SELECT * FROM product_identifiers ORDER BY is_primary DESC').all();
    const identifier = identifiers.find(row => normalize(String(row.value)) === wanted);
    if (!identifier) {
      res.status(404).json({ error: 'Code-barres introuvable.' });
      return;
    }
    const sku = getSku(db, identifier.sku_id);
    res.json(stripCostsForNonAdmin({
      ...sku,
      barcode: rawCode,
      matched_identifier: identifier,
      match_type: 'IDENTIFIER'
    }, req.auth));
  } catch (err) {
    fail(res, err);
  }
});

catalogV2Router.get('/products/:id', (req: Request, res: Response) => {
  try {
    res.json(stripCostsForNonAdmin(getProductModel(getDb(), req.params.id), req.auth));
  } catch (err) {
    fail(res, err);
  }
});

catalogV2Router.get('/skus/:id', (req: Request, res: Response) => {
  try {
    res.json(stripCostsForNonAdmin(getSku(getDb(), req.params.id), req.auth));
  } catch (err) {
    fail(res, err);
  }
});

catalogV2Router.get('/stock/:skuId', (req: Request, res: Response) => {
  try {
    res.json({
      sku_id: req.params.skuId,
      location_id: req.query.location_id ? String(req.query.location_id) : undefined,
      qty: getSkuStock(getDb(), req.params.skuId, req.query.location_id ? String(req.query.location_id) : undefined)
    });
  } catch (err) {
    fail(res, err);
  }
});

catalogV2Router.post('/stock/move', requireAdmin, (req: Request, res: Response) => {
  try {
    const move = recordStockMove(getDb(), {
      skuId: String(req.body?.sku_id || ''),
      qtyBase: Number(req.body?.qty_base),
      unitCost: Number(req.body?.unit_cost) || 0,
      moveType: String(req.body?.move_type || 'ADJUSTMENT'),
      locationId: req.body?.location_id ? String(req.body.location_id) : undefined,
      lotId: req.body?.lot_id ? String(req.body.lot_id) : null,
      skuUomId: req.body?.uom_id ? String(req.body.uom_id) : null,
      qtyEntered: req.body?.qty_entered !== undefined ? Number(req.body.qty_entered) : null,
      sourceType: req.body?.source_type ? String(req.body.source_type) : 'MANUAL',
      sourceId: req.body?.source_id ? String(req.body.source_id) : null,
      idempotencyKey: req.body?.idempotency_key ? String(req.body.idempotency_key) : null,
      actor: req.auth?.cashier_name || undefined
    });
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'STOCK_MOVE_CREATED',
      entity_type: 'SKU',
      entity_id: move.sku_id,
      metadata: move
    });
    res.status(201).json(move);
  } catch (err) {
    if (err instanceof StockError) {
      res.status(err.status).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
      return;
    }
    fail(res, err);
  }
});

catalogV2Router.post('/stock/rebuild', requireAdmin, (req: Request, res: Response) => {
  try {
    const result = rebuildStockLevels(getDb(), req.body?.apply !== false);
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'STOCK_LEVELS_REBUILT',
      entity_type: 'STOCK',
      metadata: { rows: result.rows, differences: result.differences.length }
    });
    res.json(result);
  } catch (err) {
    fail(res, err);
  }
});

catalogV2Router.post('/bundles/:bundleSkuId/items', requireAdmin, (req: Request, res: Response) => {
  try {
    const item = addBundleItem(
      getDb(),
      req.params.bundleSkuId,
      String(req.body?.component_sku_id || ''),
      Number(req.body?.qty_base)
    );
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'BUNDLE_ITEM_ADDED',
      entity_type: 'SKU',
      entity_id: req.params.bundleSkuId,
      metadata: item
    });
    res.status(201).json(item);
  } catch (err) {
    fail(res, err);
  }
});

catalogV2Router.get('/bundles/:bundleSkuId/items', requireAdmin, (req: Request, res: Response) => {
  try {
    res.json(listBundleItems(getDb(), req.params.bundleSkuId));
  } catch (err) {
    fail(res, err);
  }
});

catalogV2Router.delete('/bundles/:bundleSkuId/items/:componentSkuId', requireAdmin, (req: Request, res: Response) => {
  try {
    const removed = removeBundleItem(getDb(), req.params.bundleSkuId, req.params.componentSkuId);
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'BUNDLE_ITEM_REMOVED',
      entity_type: 'SKU',
      entity_id: req.params.bundleSkuId,
      metadata: removed
    });
    res.json(removed);
  } catch (err) {
    fail(res, err);
  }
});

catalogV2Router.get('/bundles/:bundleSkuId/substitutes', requireAdmin, (req: Request, res: Response) => {
  try {
    res.json(listBundleSubstitutes(getDb(), req.params.bundleSkuId));
  } catch (err) {
    fail(res, err);
  }
});

catalogV2Router.post('/bundles/:bundleSkuId/substitutes', requireAdmin, (req: Request, res: Response) => {
  try {
    const substitute = addBundleSubstitute(
      getDb(),
      req.params.bundleSkuId,
      String(req.body?.component_sku_id || ''),
      String(req.body?.substitute_sku_id || ''),
      Number(req.body?.priority) || 1
    );
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'BUNDLE_SUBSTITUTE_ADDED',
      entity_type: 'SKU',
      entity_id: req.params.bundleSkuId,
      metadata: substitute
    });
    res.status(201).json(substitute);
  } catch (err) {
    fail(res, err);
  }
});

catalogV2Router.delete('/bundles/:bundleSkuId/substitutes/:id', requireAdmin, (req: Request, res: Response) => {
  try {
    const removed = removeBundleSubstitute(getDb(), req.params.bundleSkuId, req.params.id);
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'BUNDLE_SUBSTITUTE_REMOVED',
      entity_type: 'SKU',
      entity_id: req.params.bundleSkuId,
      metadata: removed
    });
    res.json(removed);
  } catch (err) {
    fail(res, err);
  }
});

catalogV2Router.post('/purchases', requireAdmin, (req: Request, res: Response) => {
  try {
    const purchase = createCatalogV2Purchase(getDb(), req.body || {});
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'CATALOG_V2_PURCHASE_CREATED',
      entity_type: 'PURCHASE',
      entity_id: purchase.id,
      metadata: { purchase_number: purchase.purchase_number, total_amount: purchase.total_amount }
    });
    res.status(201).json(purchase);
  } catch (err) {
    if (err instanceof CatalogV2PurchaseError) {
      res.status(err.status).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
      return;
    }
    fail(res, err);
  }
});

catalogV2Router.post('/sales', (req: Request, res: Response) => {
  try {
    // Never trust a role/approver identity from the payload: the session is the
    // only authority. The fields are stripped before the service runs.
    const { actor_role: _ignoredActorRole, ...payload } = req.body || {};
    const sale = createCatalogV2Sale(getDb(), {
      ...payload,
      actor_role: req.auth?.role ?? 'CASHIER',
      cashier_name: req.auth?.cashier_name
    });
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'CATALOG_V2_SALE_CREATED',
      entity_type: 'SALE',
      entity_id: sale.id,
      metadata: { receipt_number: sale.receipt_number, sku_id: sale.sku_id, qty_base: sale.qty_base }
    });
    res.status(sale.duplicate ? 200 : 201).json(sale);
  } catch (err) {
    if (err instanceof CatalogV2SaleError) {
      res.status(err.status).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
      return;
    }
    fail(res, err);
  }
});

catalogV2Router.post('/products', requireAdmin, (req: Request, res: Response) => {
  try {
    const created = createProductModel(getDb(), req.body);
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'CATALOG_PRODUCT_CREATED',
      entity_type: 'PRODUCT_MODEL',
      entity_id: created.id,
      after: created
    });
    res.status(201).json(created);
  } catch (err) {
    fail(res, err);
  }
});

catalogV2Router.post('/products/:id/deactivate', requireAdmin, (req: Request, res: Response) => {
  try {
    const db = getDb();
    const model: any = db.prepare('SELECT id, name FROM products WHERE id = ?').get(req.params.id);
    if (!model) {
      res.status(404).json({ error: 'Produit introuvable.' });
      return;
    }
    db.prepare('UPDATE products SET active = 0, updated_at = ? WHERE id = ?')
      .run(new Date().toISOString(), model.id);
    recordCatalogChange(db, 'PRODUCT_MODEL', model.id, 'DELETE', { id: model.id, name: model.name });
    writeAudit(db, actorFromContext(req.auth), {
      action: 'CATALOG_PRODUCT_DEACTIVATED',
      entity_type: 'PRODUCT_MODEL',
      entity_id: model.id
    });
    res.json({ success: true, id: model.id, active: 0 });
  } catch (err) {
    fail(res, err);
  }
});

catalogV2Router.post('/products/:id/activate', requireAdmin, (req: Request, res: Response) => {
  try {
    const db = getDb();
    const model: any = db.prepare('SELECT id FROM products WHERE id = ?').get(req.params.id);
    if (!model) {
      res.status(404).json({ error: 'Produit introuvable.' });
      return;
    }
    db.prepare('UPDATE products SET active = 1, updated_at = ? WHERE id = ?')
      .run(new Date().toISOString(), model.id);
    const product = getProductModel(db, model.id);
    recordCatalogChange(db, 'PRODUCT_MODEL', model.id, 'UPSERT', product);
    writeAudit(db, actorFromContext(req.auth), {
      action: 'CATALOG_PRODUCT_ACTIVATED',
      entity_type: 'PRODUCT_MODEL',
      entity_id: model.id
    });
    res.json(product);
  } catch (err) {
    fail(res, err);
  }
});

catalogV2Router.post('/products/:id/duplicate', requireAdmin, (req: Request, res: Response) => {
  try {
    const created = duplicateProductModel(getDb(), req.params.id, req.body || {});
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'CATALOG_PRODUCT_DUPLICATED',
      entity_type: 'PRODUCT_MODEL',
      entity_id: created.id,
      metadata: { source_id: req.params.id }
    });
    res.status(201).json(created);
  } catch (err) {
    fail(res, err);
  }
});

catalogV2Router.put('/skus/:id', requireAdmin, (req: Request, res: Response) => {
  try {
    const sku = updateSku(getDb(), req.params.id, req.body);
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'CATALOG_V2_SKU_UPDATED',
      entity_type: 'SKU',
      entity_id: req.params.id,
      metadata: { code: sku.code, stock_policy: sku.stock_policy }
    });
    res.json(sku);
  } catch (err) {
    if (err instanceof CatalogV2Error) {
      res.status(err.status).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
      return;
    }
    fail(res, err);
  }
});

catalogV2Router.put('/products/:id/options/values', requireAdmin, (req: Request, res: Response) => {
  try {
    const result = renameOptionValues(getDb(), req.params.id, req.body || {});
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'CATALOG_OPTION_VALUES_RENAMED',
      entity_type: 'PRODUCT_MODEL',
      entity_id: req.params.id,
      metadata: result
    });
    res.json(result);
  } catch (err) {
    fail(res, err);
  }
});

catalogV2Router.post('/products/:id/variant-matrix', requireAdmin, (req: Request, res: Response) => {
  try {
    const result = updateVariantMatrix(getDb(), req.params.id, {
      ...(req.body || {}),
      actor: req.auth?.cashier_name || req.auth?.role || null
    });
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'CATALOG_MATRIX_UPDATED',
      entity_type: 'PRODUCT_MODEL',
      entity_id: req.params.id,
      metadata: result
    });
    res.json(result);
  } catch (err) {
    fail(res, err);
  }
});

catalogV2Router.post('/skus/bulk-update', requireAdmin, (req: Request, res: Response) => {
  try {
    const result = bulkUpdateSkus(getDb(), req.body || {});
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'CATALOG_BULK_SKU_UPDATED',
      entity_type: 'SKU',
      metadata: result
    });
    res.json(result);
  } catch (err) {
    fail(res, err);
  }
});

catalogV2Router.post('/skus/:id/duplicate', requireAdmin, (req: Request, res: Response) => {
  try {
    const created = duplicateSku(getDb(), req.params.id, req.body || {});
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'CATALOG_SKU_DUPLICATED',
      entity_type: 'SKU',
      entity_id: created.id,
      metadata: { source_id: req.params.id }
    });
    res.status(201).json(created);
  } catch (err) {
    fail(res, err);
  }
});

catalogV2Router.post('/bulk-price/preview', requireAdmin, (req: Request, res: Response) => {
  try {
    res.json(previewBulkPrices(getDb(), req.body || {}));
  } catch (err) {
    fail(res, err);
  }
});

catalogV2Router.post('/bulk-price/apply', requireAdmin, (req: Request, res: Response) => {
  try {
    const result = applyBulkPrices(getDb(), req.body || {}, req.auth?.cashier_name || 'Administrateur');
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'CATALOG_BULK_PRICE_UPDATED',
      entity_type: 'SKU_PRICE_BATCH',
      entity_id: result.batch_id,
      metadata: result
    });
    res.json(result);
  } catch (err) {
    fail(res, err);
  }
});

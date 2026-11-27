import { recordStockMove, getSkuStock } from '../../server/services/stockLedgerService.js';

const NOW = '2026-09-07T00:00:00.000Z';

export interface SeedUom {
  id?: string;
  uom: string;
  factorToBase: number;
  useForSale?: boolean;
  retailOverride?: number | null;
  wholesaleOverride?: number | null;
}

export interface SeedSkuInput {
  /** Product (grouping) id. Defaults to skuId. */
  productId?: string;
  skuId: string;
  productName?: string;
  skuName?: string;
  variantLabel?: string | null;
  variantKey?: string;
  code?: string;
  baseUom?: string;
  retailPrice?: number;
  wholesalePrice?: number;
  costReference?: number;
  stockQty?: number;
  stockCost?: number;
  stockOrigin?: 'INVOICE' | 'NO_INVOICE';
  containerTypeId?: string | null;
  taxProfileId?: string | null;
  purchaseTaxProfileId?: string | null;
  isSellable?: boolean;
  trackStock?: boolean;
  trackLots?: boolean;
  stockPolicy?: 'ALLOW_NEGATIVE' | 'BLOCK';
  itemType?: 'SIMPLE' | 'VARIABLE' | 'SERVICE' | 'BUNDLE';
  stockRole?: 'GOODS' | 'RAW_MATERIAL' | 'SEMI_FINISHED' | 'FINISHED';
  categoryId?: string | null;
  uoms?: SeedUom[];
  barcodes?: Array<{ barcode: string; uom?: string; type?: string; isPrimary?: boolean }>;
}

/**
 * Seeds the v2 product → SKU model for tests. Stock is always written through
 * the append-only ledger so stock_levels stays consistent with stock_moves.
 */
export function seedSku(db: any, input: SeedSkuInput) {
  const productId = input.productId || input.skuId;
  const skuId = input.skuId;
  const baseUom = input.baseUom || 'pc';
  const name = input.productName || input.skuName || skuId;

  db.prepare(`
    INSERT INTO products (id, name, category_id, item_type, stock_role, active, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 1, ?, ?)
    ON CONFLICT(id) DO NOTHING
  `).run(productId, name, input.categoryId || null, input.itemType || 'SIMPLE', input.stockRole || 'GOODS', NOW, NOW);

  db.prepare(`
    INSERT INTO skus (
      id, product_id, code, name, variant_label, variant_key, base_uom,
      quantity_precision, tax_profile_id, purchase_tax_profile_id, container_type_id,
      track_stock, is_sellable, stock_policy, track_lots, min_stock,
      retail_price, wholesale_price, cost_reference, active, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 3, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 1, ?, ?)
    ON CONFLICT(id) DO NOTHING
  `).run(
    skuId,
    productId,
    input.code || skuId,
    input.skuName || name,
    input.variantLabel ?? null,
    input.variantKey || 'default',
    baseUom,
    input.taxProfileId || null,
    input.purchaseTaxProfileId || null,
    input.containerTypeId || null,
    input.trackStock === false ? 0 : 1,
    input.isSellable === false ? 0 : 1,
    input.stockPolicy || 'ALLOW_NEGATIVE',
    input.trackLots ? 1 : 0,
    Number(input.retailPrice) || 0,
    Number(input.wholesalePrice) || 0,
    Number(input.costReference) || 0,
    NOW,
    NOW
  );

  const baseUomId = `${skuId}::${baseUom}`;
  const insertUom = db.prepare(`
    INSERT INTO sku_uoms (
      id, sku_id, uom, factor_to_base, use_for_purchase, use_for_sale,
      retail_price_override, wholesale_price_override, created_at
    ) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?)
    ON CONFLICT(id) DO NOTHING
  `);
  insertUom.run(baseUomId, skuId, baseUom, 1, 1, null, null, NOW);

  for (const uom of input.uoms || []) {
    insertUom.run(
      uom.id || `${skuId}::${uom.uom}`,
      skuId,
      uom.uom,
      uom.factorToBase,
      uom.useForSale === false ? 0 : 1,
      uom.retailOverride ?? null,
      uom.wholesaleOverride ?? null,
      NOW
    );
  }

  const uomIdForLabel = (label?: string) => {
    if (!label || label === baseUom) return baseUomId;
    const found = (input.uoms || []).find(uom => uom.uom === label);
    return found ? (found.id || `${skuId}::${found.uom}`) : baseUomId;
  };

  for (const barcode of input.barcodes || []) {
    db.prepare(`
      INSERT INTO barcodes (id, sku_id, sku_uom_id, barcode, barcode_type, is_primary, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(barcode) DO NOTHING
    `).run(
      `${skuId}::barcode::${barcode.barcode}`,
      skuId,
      uomIdForLabel(barcode.uom),
      barcode.barcode,
      barcode.type || 'EAN',
      barcode.isPrimary ? 1 : 0,
      NOW
    );
  }

  if (input.stockQty !== undefined && input.stockQty !== null && Number(input.stockQty) !== 0) {
    recordStockMove(db, {
      skuId,
      qtyBase: input.stockQty,
      unitCost: input.stockCost ?? input.costReference ?? 0,
      moveType: 'OPENING',
      stockOrigin: input.stockOrigin || 'INVOICE',
      idempotencyKey: `fixture:${skuId}:opening:${input.stockOrigin || 'INVOICE'}`
    });
  }

  return { productId, skuId, baseUomId };
}

export function skuStock(db: any, skuId: string): number {
  return getSkuStock(db, skuId);
}

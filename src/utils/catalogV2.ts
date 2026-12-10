import type { SkuCatalogItem } from '../types/index.js';

/** Flattens the v2 product → SKU payload into the flat list POS screens consume. */
export function mapCatalogSkus(models: any[]): SkuCatalogItem[] {
  const rows: SkuCatalogItem[] = [];
  for (const model of Array.isArray(models) ? models : []) {
    for (const sku of Array.isArray(model?.skus) ? model.skus : []) {
      const primary = (sku.barcodes || []).find((barcode: any) => barcode.is_primary)
        || (sku.barcodes || [])[0];
      rows.push({
        id: sku.id,
        product_model_id: model.id,
        product_name: model.name,
        code: sku.code,
        variant_label: sku.variant_label ?? null,
        base_uom: sku.base_uom || 'pc',
        barcode: primary?.barcode || null,
        retail_price: Number(sku.retail_price) || 0,
        wholesale_price: Number(sku.wholesale_price) || 0,
        cost_reference: Number(sku.cost_reference) || 0,
        stock_quantity: Number(sku.stock_quantity) || 0,
        min_stock: Number(sku.min_stock) || 0,
        stock_policy: sku.stock_policy ?? null,
        is_sellable: Number(sku.is_sellable) || 0,
        track_stock: Number(sku.track_stock) || 0,
        track_lots: Number(sku.track_lots) === 1 ? 1 : 0,
        track_serials: Number(sku.track_serials) === 1 ? 1 : 0,
        image_url: sku.image_url ?? null,
        tax_profile_id: sku.tax_profile_id ?? null,
        purchase_tax_profile_id: sku.purchase_tax_profile_id ?? null,
        container_type_id: sku.container_type_id ?? null,
        item_type: model.item_type || 'SIMPLE',
        stock_role: model.stock_role ?? null,
        packaging_role: sku.packaging_role ?? null,
        active: Number(sku.active) ?? 1,
        is_low_stock: Number(sku.is_low_stock) || 0
      });
    }
  }
  return rows;
}

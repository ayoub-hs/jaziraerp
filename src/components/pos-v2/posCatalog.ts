import type { LocalSku } from '../../db/clientDb.js';
import {
  baseUom,
  cachedSkuToPos,
  isSellableSku,
  type PosProductGroup,
  type PosSku,
  type PosUom
} from './posTypes.js';

function text(value: unknown): string {
  return value === undefined || value === null ? '' : String(value);
}

function num(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function normalizeUoms(rawSku: any, barcodes: Array<{ barcode: string; sku_uom_id?: string | null; is_primary?: number }>): PosUom[] {
  const rows = Array.isArray(rawSku?.uoms) ? rawSku.uoms : [];
  const uoms: PosUom[] = rows
    .filter((uom: any) => uom && uom.uom)
    .map((uom: any) => ({
      id: text(uom.id) || `uom-${text(rawSku.id)}-${text(uom.uom)}`,
      uom: text(uom.uom),
      factor_to_base: Math.max(0.000001, num(uom.factor_to_base, 1)),
      use_for_sale: uom.use_for_sale === undefined ? 1 : Number(uom.use_for_sale) === 0 ? 0 : 1,
      retail_price_override: uom.retail_price_override === null || uom.retail_price_override === undefined
        ? null
        : num(uom.retail_price_override),
      wholesale_price_override: uom.wholesale_price_override === null || uom.wholesale_price_override === undefined
        ? null
        : num(uom.wholesale_price_override),
      allow_decimal_qty: uom.allow_decimal_qty === null || uom.allow_decimal_qty === undefined
        ? null
        : Number(uom.allow_decimal_qty),
      barcodes: barcodes
        .filter(row => row.sku_uom_id && text(row.sku_uom_id) === text(uom.id))
        .map(row => row.barcode)
    }));

  if (uoms.length === 0) {
    const base = text(rawSku?.base_uom) || 'pc';
    uoms.push({
      id: `base-${text(rawSku?.id)}`,
      uom: base,
      factor_to_base: 1,
      use_for_sale: 1,
      retail_price_override: null,
      wholesale_price_override: null,
      barcodes: barcodes.map(row => row.barcode)
    });
  }

  const base = uoms.reduce((lowest, current) =>
    current.factor_to_base < lowest.factor_to_base ? current : lowest, uoms[0]);
  for (const row of barcodes) {
    if (!uoms.some(uom => uom.barcodes.includes(row.barcode))) {
      base.barcodes.push(row.barcode);
    }
  }
  return uoms;
}

export function mapModelSku(rawSku: any, model: any): PosSku | null {
  if (!rawSku || typeof rawSku !== 'object' || !rawSku.id) return null;
  const barcodes = (Array.isArray(rawSku.barcodes) ? rawSku.barcodes : [])
    .filter((row: any) => row && row.barcode)
    .map((row: any) => ({
      barcode: text(row.barcode),
      sku_uom_id: row.sku_uom_id ?? null,
      is_primary: Number(row.is_primary) === 1 ? 1 : 0
    }));
  const uoms = normalizeUoms(rawSku, barcodes);
  return {
    id: text(rawSku.id),
    product_model_id: text(model?.id),
    product_name: text(model?.name ?? rawSku.product_name),
    category_name: text(model?.category_name ?? model?.category),
    code: text(rawSku.code),
    name: text(rawSku.name || model?.name),
    variant_label: rawSku.variant_label ?? null,
    base_uom: text(rawSku.base_uom) || baseUomRow(uoms),
    retail_price: num(rawSku.retail_price),
    wholesale_price: num(rawSku.wholesale_price),
    cost_reference: num(rawSku.cost_reference),
    stock_quantity: num(rawSku.stock_quantity),
    stock_invoice_quantity: num(rawSku.stock_invoice_quantity),
    stock_libre_quantity: num(rawSku.stock_libre_quantity),
    min_stock: num(rawSku.min_stock),
    stock_policy: rawSku.stock_policy === 'BLOCK' ? 'BLOCK' : 'ALLOW_NEGATIVE',
    is_sellable: Number(rawSku.is_sellable) === 0 ? 0 : 1,
    track_stock: Number(rawSku.track_stock) === 0 ? 0 : 1,
    track_lots: Number(rawSku.track_lots) === 1 ? 1 : 0,
    track_serials: Number(rawSku.track_serials) === 1 ? 1 : 0,
    image_url: rawSku.image_url ?? null,
    tax_profile_id: rawSku.tax_profile_id ?? null,
    allow_decimal_qty: rawSku.allow_decimal_qty ?? null,
    container_type_id: rawSku.container_type_id ?? null,
    item_type: text(model?.item_type || rawSku.item_type || 'SIMPLE'),
    active: Number(rawSku.active ?? model?.active) === 0 ? 0 : 1,
    uoms,
    barcodes,
    option_values: (Array.isArray(rawSku.option_values) ? rawSku.option_values : []).map((row: any) => ({
      option_code: text(row.option_code),
      value_code: text(row.value_code),
      value_label: text(row.value_label)
    }))
  };
}

function baseUomRow(uoms: PosUom[]): string {
  return uoms.reduce((lowest, current) =>
    current.factor_to_base < lowest.factor_to_base ? current : lowest, uoms[0]).uom;
}

/**
 * Normalises `/api/catalog-v2/bootstrap` or `/api/sync/pull` product models.
 * Malformed rows are ignored instead of crashing the POS; a pre-v2 flat product
 * shape produces no groups and is handled by the caller.
 */
export function normalizePosCatalogue(models: unknown): PosProductGroup[] {
  const rows = Array.isArray(models) ? models : [];
  const groups: PosProductGroup[] = [];
  for (const model of rows) {
    if (!model || typeof model !== 'object' || !(model as any).id || !(model as any).name) continue;
    const source = model as any;
    const skus = (Array.isArray(source.skus) ? source.skus : [])
      .map((sku: any) => mapModelSku(sku, source))
      .filter((sku: PosSku | null): sku is PosSku => Boolean(sku));
    groups.push({
      id: text(source.id),
      name: text(source.name),
      category: text(source.category_name ?? source.category),
      item_type: text(source.item_type || 'SIMPLE'),
      active: Number(source.active) === 0 ? 0 : 1,
      options: (Array.isArray(source.options) ? source.options : []).map((option: any) => ({
        code: text(option.code),
        name: text(option.name),
        values: (Array.isArray(option.values) ? option.values : []).map((value: any) => ({
          code: text(value.code),
          value: text(value.value)
        }))
      })),
      skus
    });
  }
  return groups;
}

export function groupCachedSkus(skus: LocalSku[]): PosProductGroup[] {
  const groups = new Map<string, PosProductGroup>();
  for (const row of Array.isArray(skus) ? skus : []) {
    if (!row || row.active === 0) continue;
    let group = groups.get(row.model_id);
    if (!group) {
      group = {
        id: row.model_id,
        name: row.product_name,
        category: (row as any).category_name || '',
        item_type: row.item_type || 'SIMPLE',
        active: 1,
        options: Array.isArray((row as any).options) ? (row as any).options : [],
        skus: []
      };
      groups.set(row.model_id, group);
    }
    group.skus.push(cachedSkuToPos(row));
  }
  return [...groups.values()];
}

export function sellableSkus(group: PosProductGroup): PosSku[] {
  return (Array.isArray(group.skus) ? group.skus : []).filter(isSellableSku);
}

export const POS_FAVORITES_CATEGORY = '__favorites__';

export function hasSellableSkus(group: PosProductGroup): boolean {
  return group.active !== 0 && sellableSkus(group).length > 0;
}

export function categoriesOf(groups: PosProductGroup[]): string[] {
  const values = new Set<string>();
  for (const group of groups) {
    if (group.category) values.add(group.category);
  }
  return [...values].sort((a, b) => a.localeCompare(b, 'fr'));
}

/**
 * Search matches product, SKU code/name, variant and every UoM barcode.
 * A raw exact barcode is always prioritised by `findBarcodeMatch`.
 */
export function filterPosGroups(
  groups: PosProductGroup[],
  search: string,
  category: string = 'ALL',
  favoriteIds?: ReadonlySet<string>
): PosProductGroup[] {
  const term = search.trim().toLowerCase();
  // The search box is a global escape hatch: a cashier who types a product
  // name expects it to be found even when another tab/category is selected.
  const globalSearch = term.length > 0;
  return groups.filter(group => {
    if (!hasSellableSkus(group)) return false;
    if (!globalSearch) {
      if (category === POS_FAVORITES_CATEGORY) return Boolean(favoriteIds?.has(group.id));
      return category === 'ALL' || group.category === category;
    }
    return group.name.toLowerCase().includes(term)
      || group.category.toLowerCase().includes(term)
      || sellableSkus(group).some(sku =>
        sku.name.toLowerCase().includes(term)
        || sku.code.toLowerCase().includes(term)
        || sku.product_name.toLowerCase().includes(term)
        || (sku.variant_label || '').toLowerCase().includes(term)
        || sku.barcodes.some(row => row.barcode.toLowerCase().includes(term))
      );
  });
}

export interface PosBarcodeMatch {
  group: PosProductGroup;
  sku: PosSku;
  uom: PosUom;
  barcode: string;
}

function normalizeCode(value: unknown): string {
  return String(value || '').replace(/[-\s]/g, '').toLowerCase();
}

export interface PosSearchIndex {
  byBarcode: Map<string, PosBarcodeMatch>;
  bySkuCode: Map<string, PosBarcodeMatch>;
}

export function normalizePosCode(value: unknown): string {
  return normalizeCode(value);
}

/** Exact barcode/SKU-code lookup built once per catalogue load. */
export function buildPosSearchIndex(groups: PosProductGroup[]): PosSearchIndex {
  const byBarcode = new Map<string, PosBarcodeMatch>();
  const bySkuCode = new Map<string, PosBarcodeMatch>();
  for (const group of Array.isArray(groups) ? groups : []) {
    for (const sku of sellableSkus(group)) {
      for (const row of sku.barcodes) {
        const barcode = row.barcode.trim();
        if (!barcode) continue;
        const uom = sku.uoms.find(candidate => candidate.id === row.sku_uom_id) || baseUom(sku);
        byBarcode.set(normalizeCode(barcode), { group, sku, uom, barcode });
      }
      const code = sku.code?.trim();
      if (code) bySkuCode.set(normalizeCode(code), { group, sku, uom: baseUom(sku), barcode: code });
    }
  }
  return { byBarcode, bySkuCode };
}

/**
 * Resolves a scanned code to exactly one SKU + UoM. The barcode -> UoM link is
 * the v2 replacement for v1 pack sizes, so scanning a carton code adds a carton
 * line, not loose units.
 */
export function findBarcodeMatch(groups: PosProductGroup[], rawCode: string): PosBarcodeMatch | null {
  const code = String(rawCode || '').trim();
  if (!code) return null;
  const exact = code.toLowerCase();
  const normalized = normalizeCode(code);

  for (const group of groups) {
    for (const sku of sellableSkus(group)) {
      for (const row of sku.barcodes) {
        const barcode = row.barcode.trim();
        if (barcode.toLowerCase() !== exact && normalizeCode(barcode) !== normalized) continue;
        const uom = sku.uoms.find(candidate => candidate.id === row.sku_uom_id)
          || baseUom(sku);
        return { group, sku, uom, barcode };
      }
      if (sku.code.toLowerCase() === exact) {
        return { group, sku, uom: baseUom(sku), barcode: sku.code };
      }
    }
  }
  return null;
}

/** Search results ordered so an exact SKU code or barcode is first. */
export function findSearchMatch(groups: PosProductGroup[], rawTerm: string): PosBarcodeMatch | null {
  const term = String(rawTerm || '').trim();
  if (!term) return null;
  const barcode = findBarcodeMatch(groups, term);
  if (barcode) return barcode;
  const filtered = filterPosGroups(groups, term);
  const candidates = filtered.flatMap(group =>
    sellableSkus(group).map(sku => ({ group, sku, uom: baseUom(sku), barcode: sku.code }))
  );
  return candidates.length === 1 ? candidates[0] : null;
}

export function lowStockLabel(sku: PosSku): string | null {
  if (sku.track_stock !== 1) return null;
  if (sku.stock_quantity <= 0) return 'Rupture';
  if (sku.min_stock > 0 && sku.stock_quantity <= sku.min_stock) return 'Stock bas';
  return null;
}

/**
 * Applies a completed sale response to the in-memory catalogue without a full
 * re-fetch. The server response carries the invoice/libre split per line.
 */
export function applySaleStockToGroups(groups: PosProductGroup[], items: any[]): PosProductGroup[] {
  const deductions = new Map<string, { invoice: number; libre: number }>();
  for (const item of Array.isArray(items) ? items : []) {
    if (!item?.sku_id) continue;
    const invoice = Number(item.invoice_qty_base) || 0;
    const libre = Number(item.libre_qty_base) || 0;
    if (invoice <= 0 && libre <= 0) continue;
    const current = deductions.get(item.sku_id) || { invoice: 0, libre: 0 };
    current.invoice += invoice;
    current.libre += libre;
    deductions.set(item.sku_id, current);
  }
  if (deductions.size === 0) return groups;
  return groups.map(group => ({
    ...group,
    skus: group.skus.map(sku => {
      const delta = deductions.get(sku.id);
      if (!delta) return sku;
      return {
        ...sku,
        stock_quantity: Math.round(((Number(sku.stock_quantity) || 0) - delta.invoice - delta.libre) * 1_000_000) / 1_000_000,
        stock_invoice_quantity: Math.round(((Number(sku.stock_invoice_quantity ?? 0) || 0) - delta.invoice) * 1_000_000) / 1_000_000,
        stock_libre_quantity: Math.round(((Number(sku.stock_libre_quantity ?? 0) || 0) - delta.libre) * 1_000_000) / 1_000_000
      };
    })
  }));
}

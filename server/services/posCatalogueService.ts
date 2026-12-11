import { round3 } from '../utils/money.js';

type Row = Record<string, any>;

/**
 * Set-based POS catalogue reader.
 *
 * The historical `listProductModels` path resolved every product and SKU with
 * `getProductModel`/`getSku` (N+1: ~10 queries per SKU) and returned costs,
 * purchase fields, options and identifiers the POS never reads. This module
 * keeps the public POS projection but reads it with a bounded set of joined
 * queries (products, SKUs, UoMs, barcodes, total stock, origin stock).
 *
 * Server authority is unchanged: this is a read-only projection. Costs,
 * supplier data, purchase tax profiles and internal identifiers never leave.
 */

export function projectPublicSku(sku: Row): Row {
  return {
    id: sku.id,
    code: sku.code,
    name: sku.name,
    variant_label: sku.variant_label ?? null,
    base_uom: sku.base_uom,
    retail_price: Number(sku.retail_price) || 0,
    wholesale_price: Number(sku.wholesale_price) || 0,
    stock_quantity: Number(sku.stock_quantity) || 0,
    stock_invoice_quantity: Number(sku.stock_invoice_quantity) || 0,
    stock_libre_quantity: Number(sku.stock_libre_quantity) || 0,
    min_stock: Number(sku.min_stock) || 0,
    stock_policy: sku.stock_policy === 'BLOCK' ? 'BLOCK' : 'ALLOW_NEGATIVE',
    track_stock: Number(sku.track_stock) === 0 ? 0 : 1,
    track_lots: Number(sku.track_lots) === 1 ? 1 : 0,
    track_serials: Number(sku.track_serials) === 1 ? 1 : 0,
    is_sellable: Number(sku.is_sellable) === 0 ? 0 : 1,
    image_url: sku.image_url ?? null,
    tax_profile_id: sku.tax_profile_id ?? null,
    container_type_id: sku.container_type_id ?? null,
    active: Number(sku.active) === 0 ? 0 : 1,
    uoms: (Array.isArray(sku.uoms) ? sku.uoms : []).map((uom: Row) => ({
      id: uom.id,
      uom: uom.uom,
      factor_to_base: Number(uom.factor_to_base) || 1,
      use_for_sale: uom.use_for_sale === undefined ? 1 : Number(uom.use_for_sale),
      retail_price_override: uom.retail_price_override ?? null,
      wholesale_price_override: uom.wholesale_price_override ?? null
    })),
    barcodes: (Array.isArray(sku.barcodes) ? sku.barcodes : []).map((barcode: Row) => ({
      barcode: barcode.barcode,
      sku_uom_id: barcode.sku_uom_id ?? null,
      is_primary: Number(barcode.is_primary) === 1 ? 1 : 0
    })),
    option_values: (Array.isArray(sku.option_values) ? sku.option_values : []).map((row: Row) => ({
      option_code: row.option_code,
      value_code: row.value_code,
      value_label: row.value_label
    }))
  };
}

export function projectPublicProduct(model: Row): Row {
  return {
    id: model.id,
    name: model.name,
    category: model.category_name ?? null,
    category_name: model.category_name ?? null,
    item_type: model.item_type || 'SIMPLE',
    active: Number(model.active) === 0 ? 0 : 1,
    options: (Array.isArray(model.options) ? model.options : []).map((option: Row) => ({
      code: option.code,
      name: option.name,
      values: (Array.isArray(option.values) ? option.values : []).map((value: Row) => ({
        code: value.code,
        value: value.value
      }))
    })),
    skus: (Array.isArray(model.skus) ? model.skus : []).map(projectPublicSku)
  };
}

function toMap<T>(rows: T[], key: (row: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const id = key(row);
    const list = map.get(id);
    if (list) list.push(row);
    else map.set(id, [row]);
  }
  return map;
}

/** Assembles already-ordered flat rows into the public product/SKU projection. */
function assembleCatalogue(
  productRows: Row[],
  skuRows: Row[],
  uomRows: Row[],
  barcodeRows: Row[],
  stockRows: Row[],
  originRows: Row[],
  optionRows: Row[] = [],
  optionValueRows: Row[] = [],
  skuOptionRows: Row[] = []
): Row[] {
  const uomsBySku = toMap(uomRows, row => String(row.sku_id));
  const barcodesBySku = toMap(barcodeRows, row => String(row.sku_id));
  const skuOptionsBySku = toMap(skuOptionRows, row => String(row.sku_id));
  const valuesByOption = toMap(optionValueRows, row => String(row.option_id));
  const optionsByProduct = new Map<string, Row[]>();
  for (const option of optionRows) {
    const shaped = {
      code: option.code,
      name: option.name,
      position: Number(option.position) || 0,
      values: (valuesByOption.get(String(option.id)) || [])
        .sort((a, b) => (Number(a.position) || 0) - (Number(b.position) || 0))
        .map(value => ({ code: value.code, value: value.value }))
    };
    const productId = String(option.product_id);
    const list = optionsByProduct.get(productId);
    if (list) list.push(shaped);
    else optionsByProduct.set(productId, [shaped]);
  }
  const stockBySku = new Map(stockRows.map(row => [String(row.sku_id), round3(Number(row.qty) || 0)]));
  const originsBySku = new Map<string, { invoice: number; libre: number }>();
  for (const row of originRows) {
    const skuId = String(row.sku_id);
    const current = originsBySku.get(skuId) || { invoice: 0, libre: 0 };
    const qty = round3(Number(row.qty) || 0);
    if (String(row.origin) === 'INVOICE') current.invoice += qty;
    else if (String(row.origin) === 'NO_INVOICE') current.libre += qty;
    originsBySku.set(skuId, current);
  }

  const skusByProduct = new Map<string, Row[]>();
  for (const sku of skuRows) {
    const productId = String(sku.product_id);
    const stock = stockBySku.get(String(sku.id)) || 0;
    const origins = originsBySku.get(String(sku.id)) || { invoice: 0, libre: 0 };
    const shaped = {
      ...sku,
      stock_quantity: stock,
      stock_invoice_quantity: round3(origins.invoice),
      stock_libre_quantity: round3(origins.libre),
      option_values: skuOptionsBySku.get(String(sku.id)) || [],
      uoms: uomsBySku.get(String(sku.id)) || [],
      barcodes: barcodesBySku.get(String(sku.id)) || []
    };
    const list = skusByProduct.get(productId);
    if (list) list.push(shaped);
    else skusByProduct.set(productId, [shaped]);
  }

  return productRows
    .map(product => ({
      ...product,
      options: optionsByProduct.get(String(product.id)) || [],
      skus: skusByProduct.get(String(product.id)) || []
    }))
    .filter(product => product.skus.length > 0)
    .map(projectPublicProduct);
}

const ACTIVE_PRODUCT_SKU_FILTER = 'pm.active = 1 AND s.active = 1 AND s.is_sellable = 1';
const PRODUCT_SET_FILTER = `${ACTIVE_PRODUCT_SKU_FILTER} AND s.product_id IN (SELECT value FROM json_each(?))`;

function loadScopedRows(db: any, filter: string, params: any[], productIdsJson?: string, locationId?: string | null) {
  const skus = db.prepare(`
    SELECT s.id, s.product_id, s.code, s.name, s.variant_label, s.base_uom,
           s.retail_price, s.wholesale_price, s.min_stock, s.stock_policy,
           s.track_stock, s.track_lots, s.track_serials, s.is_sellable, s.image_url,
           s.tax_profile_id, s.container_type_id, s.active
    FROM skus s
    JOIN products pm ON pm.id = s.product_id
    WHERE ${filter}
    ORDER BY s.product_id ASC, s.variant_label ASC, s.code ASC
  `).all(...params);
  const uoms = db.prepare(`
    SELECT u.id, u.sku_id, u.uom, u.factor_to_base, u.use_for_sale,
           u.retail_price_override, u.wholesale_price_override
    FROM sku_uoms u
    JOIN skus s ON s.id = u.sku_id
    JOIN products pm ON pm.id = s.product_id
    WHERE ${filter}
    ORDER BY u.sku_id ASC, u.factor_to_base ASC
  `).all(...params);

  const barcodes = db.prepare(`
    SELECT b.barcode, b.sku_id, b.sku_uom_id, b.is_primary
    FROM barcodes b
    JOIN skus s ON s.id = b.sku_id
    JOIN products pm ON pm.id = s.product_id
    WHERE ${filter}
    ORDER BY b.sku_id ASC, b.is_primary DESC, b.barcode ASC
  `).all(...params);

  const locationClause = locationId ? ' AND sl.location_id = ?' : '';
  const locationParams = locationId ? [locationId] : [];
  const stock = db.prepare(`
    SELECT sl.sku_id, COALESCE(SUM(sl.qty), 0) AS qty
    FROM stock_levels sl
    JOIN skus s ON s.id = sl.sku_id
    JOIN products pm ON pm.id = s.product_id
    WHERE ${filter}${locationClause}
    GROUP BY sl.sku_id
  `).all(...params, ...locationParams);

  const originLocationClause = locationId ? ' AND sol.location_id = ?' : '';
  const origins = db.prepare(`
    SELECT sol.sku_id, sol.origin, COALESCE(SUM(sol.qty), 0) AS qty
    FROM stock_origin_levels sol
    JOIN skus s ON s.id = sol.sku_id
    JOIN products pm ON pm.id = s.product_id
    WHERE ${filter}${originLocationClause}
    GROUP BY sol.sku_id, sol.origin
  `).all(...params, ...locationParams);

  const optionScope = productIdsJson
    ? 'pm.id IN (SELECT value FROM json_each(?))'
    : `pm.active = 1 AND EXISTS (
        SELECT 1 FROM skus sx
        WHERE sx.product_id = pm.id AND sx.active = 1 AND sx.is_sellable = 1
      )`;
  const optionParams = productIdsJson ? [productIdsJson] : [];
  const options = db.prepare(`
    SELECT po.id, po.product_id, po.code, po.name, po.position
    FROM product_options po
    JOIN products pm ON pm.id = po.product_id
    WHERE ${optionScope}
    ORDER BY po.product_id ASC, po.position ASC, po.code ASC
  `).all(...optionParams);

  const optionValues = db.prepare(`
    SELECT ov.id, ov.option_id, ov.code, ov.value, ov.position
    FROM option_values ov
    JOIN product_options po ON po.id = ov.option_id
    JOIN products pm ON pm.id = po.product_id
    WHERE ${optionScope}
    ORDER BY ov.option_id ASC, ov.position ASC, ov.code ASC
  `).all(...optionParams);

  const skuOptions = db.prepare(`
    SELECT sov.sku_id, po.code AS option_code, po.name AS option_name,
           po.position AS option_position, ov.code AS value_code,
           ov.value AS value_label, ov.position AS value_position
    FROM sku_option_values sov
    JOIN product_options po ON po.id = sov.option_id
    JOIN option_values ov ON ov.id = sov.value_id
    JOIN skus s ON s.id = sov.sku_id
    JOIN products pm ON pm.id = s.product_id
    WHERE ${filter}
    ORDER BY sov.sku_id ASC, po.position ASC, ov.position ASC
  `).all(...params);

  return { skus, uoms, barcodes, stock, origins, options, optionValues, skuOptions };
}

/**
 * Full catalogue snapshot used by `/api/pos/bootstrap`, `/api/sync/pull` and
 * the unfiltered `/api/sync/delta`. Nine bounded queries, no per-row reader.
 */
export function listPosCatalogueSnapshot(db: any, locationId?: string | null): Row[] {
  const products = db.prepare(`
    SELECT pm.id, pm.name, c.name AS category_name, pm.item_type, pm.active
    FROM products pm
    LEFT JOIN categories c ON c.id = pm.category_id
    WHERE pm.active = 1
      AND EXISTS (
        SELECT 1 FROM skus sx
        WHERE sx.product_id = pm.id AND sx.active = 1 AND sx.is_sellable = 1
      )
    ORDER BY pm.name ASC, pm.id ASC
  `).all() as Row[];
  if (products.length === 0) return [];

  const { skus, uoms, barcodes, stock, origins, options, optionValues, skuOptions } =
    loadScopedRows(db, ACTIVE_PRODUCT_SKU_FILTER, [], undefined, locationId);
  return assembleCatalogue(products, skus, uoms, barcodes, stock, origins, options, optionValues, skuOptions);
}

/**
 * Catalogue rows for a bounded set of changed product ids (delta sync).
 * One JSON parameter keeps a large `since` window free of 5k placeholders.
 */
export function listPosCatalogueProducts(db: any, productIds: string[], locationId?: string | null): Row[] {
  const ids = [...new Set((productIds || []).filter(Boolean).map(String))];
  if (ids.length === 0) return [];
  const idsJson = JSON.stringify(ids);
  const products = db.prepare(`
    SELECT pm.id, pm.name, c.name AS category_name, pm.item_type, pm.active
    FROM products pm
    LEFT JOIN categories c ON c.id = pm.category_id
    WHERE pm.active = 1
      AND pm.id IN (SELECT value FROM json_each(?))
      AND EXISTS (
        SELECT 1 FROM skus sx
        WHERE sx.product_id = pm.id AND sx.active = 1 AND sx.is_sellable = 1
      )
    ORDER BY pm.name ASC, pm.id ASC
  `).all(idsJson) as Row[];
  if (products.length === 0) return [];

  const { skus, uoms, barcodes, stock, origins, options, optionValues, skuOptions } =
    loadScopedRows(db, PRODUCT_SET_FILTER, [idsJson], idsJson, locationId);
  return assembleCatalogue(products, skus, uoms, barcodes, stock, origins, options, optionValues, skuOptions);
}

export interface PosCataloguePageOptions {
  cursor?: string | null;
  limit?: number;
  search?: string;
  /** Category display name, matching the POS category chips. */
  category?: string;
  /** Sale location whose stock the page projects (default all locations). */
  locationId?: string | null;
}

function encodeCursor(row: Row): string {
  return Buffer.from(JSON.stringify([String(row.name), String(row.id)]), 'utf8').toString('base64url');
}

function decodeCursor(cursor: string | null | undefined): { name: string; id: string } | null {
  if (!cursor) return null;
  try {
    const parsed = JSON.parse(Buffer.from(String(cursor), 'base64url').toString('utf8'));
    if (!Array.isArray(parsed) || parsed.length !== 2) return null;
    return { name: String(parsed[0]), id: String(parsed[1]) };
  } catch {
    return null;
  }
}

/**
 * Keyset-paginated catalogue page (name, id), for lazy POS/back-office
 * consumption. Product ids are resolved first, then the same five set-based
 * child queries load only that page.
 */
export function listPosCataloguePage(
  db: any,
  options: PosCataloguePageOptions = {}
): { products: Row[]; next_cursor: string | null } {
  const limit = Math.max(1, Math.min(500, Number(options.limit) || 100));
  const where: string[] = [
    'pm.active = 1',
    `EXISTS (
      SELECT 1 FROM skus sx
      WHERE sx.product_id = pm.id AND sx.active = 1 AND sx.is_sellable = 1
    )`
  ];
  const params: any[] = [];

  if (options.category) {
    where.push('c.name = ?');
    params.push(String(options.category));
  }
  if (options.search) {
    const term = `%${options.search}%`;
    where.push(`(
      LOWER(pm.name) LIKE LOWER(?)
      OR EXISTS (
        SELECT 1 FROM skus s
        WHERE s.product_id = pm.id AND s.active = 1 AND s.is_sellable = 1
          AND (
            LOWER(s.code) LIKE LOWER(?)
            OR LOWER(s.name) LIKE LOWER(?)
            OR LOWER(s.variant_label) LIKE LOWER(?)
            OR EXISTS (SELECT 1 FROM barcodes b WHERE b.sku_id = s.id AND LOWER(b.barcode) LIKE LOWER(?))
          )
      )
    )`);
    params.push(term, term, term, term, term);
  }

  const cursor = decodeCursor(options.cursor);
  if (options.cursor && !cursor) {
    throw new Error('Curseur de pagination invalide.');
  }
  if (cursor) {
    where.push('(pm.name > ? OR (pm.name = ? AND pm.id > ?))');
    params.push(cursor.name, cursor.name, cursor.id);
  }

  const rows = db.prepare(`
    SELECT pm.id, pm.name, c.name AS category_name, pm.item_type, pm.active
    FROM products pm
    LEFT JOIN categories c ON c.id = pm.category_id
    WHERE ${where.join(' AND ')}
    ORDER BY pm.name ASC, pm.id ASC
    LIMIT ?
  `).all(...params, limit + 1) as Row[];

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  if (pageRows.length === 0) return { products: [], next_cursor: null };

  const idsJson = JSON.stringify(pageRows.map(row => String(row.id)));
  const {
    skus, uoms, barcodes, stock, origins,
    options: optionRows, optionValues, skuOptions
  } = loadScopedRows(db, PRODUCT_SET_FILTER, [idsJson], idsJson);
  return {
    products: assembleCatalogue(pageRows, skus, uoms, barcodes, stock, origins, optionRows, optionValues, skuOptions),
    next_cursor: hasMore ? encodeCursor(pageRows[pageRows.length - 1]) : null
  };
}

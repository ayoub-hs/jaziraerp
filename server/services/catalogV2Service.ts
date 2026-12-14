import crypto from 'crypto';
import { getDb } from '../db/index.js';
import { generateBarcode } from '../utils/barcode.js';
import { round3 } from '../utils/money.js';
import { recordCatalogChange } from './catalogChangeService.js';
import { getSkuOriginStock } from './stockLedgerService.js';
import { isModuleEnabledInDb } from '../middleware/moduleGuard.js';

export class CatalogV2Error extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

type Row = Record<string, any>;

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function nonNegative(value: unknown, label: string): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) {
    throw new CatalogV2Error(400, `${label} doit être un nombre positif ou nul.`);
  }
  return round3(n);
}

function positive(value: unknown, label: string): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) {
    throw new CatalogV2Error(400, `${label} doit être strictement positif.`);
  }
  return round3(n);
}

function ensureTaxProfile(db: any, id: unknown, label: string): string | null {
  if (id === null || id === undefined || id === '') return null;
  const row = db.prepare('SELECT id FROM tax_profiles WHERE id = ?').get(String(id));
  if (!row) throw new CatalogV2Error(400, `${label} introuvable.`);
  return String(id);
}

function skuCode(db: any, requested?: unknown): string {
  const code = text(requested);
  if (code) {
    if (db.prepare('SELECT id FROM skus WHERE code = ?').get(code)) {
      throw new CatalogV2Error(409, `Le code SKU ${code} existe déjà.`, 'SKU_CODE_EXISTS');
    }
    return code;
  }
  for (let i = 0; i < 10; i += 1) {
    const candidate = `SKU-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    if (!db.prepare('SELECT id FROM skus WHERE code = ?').get(candidate)) return candidate;
  }
  throw new CatalogV2Error(500, 'Impossible de générer un code SKU unique.');
}

function normalizeItemType(value: unknown): string {
  const type = String(value || 'SIMPLE').toUpperCase();
  if (!['SIMPLE', 'VARIABLE', 'SERVICE', 'BUNDLE'].includes(type)) {
    throw new CatalogV2Error(400, 'item_type doit être SIMPLE, VARIABLE, SERVICE ou BUNDLE.');
  }
  return type;
}

function normalizeStockRole(value: unknown, itemType: string): string | null {
  if (itemType === 'SERVICE') return null;
  const role = value === undefined || value === null || value === ''
    ? 'GOODS'
    : String(value).toUpperCase();
  if (!['GOODS', 'RAW_MATERIAL', 'SEMI_FINISHED', 'FINISHED'].includes(role)) {
    throw new CatalogV2Error(400, 'stock_role invalide.');
  }
  return role;
}

function normalizeOptions(raw: unknown): Array<{ id: string; code: string; name: string; position: number; values: Array<{ id: string; code: string; value: string; position: number }> }> {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new CatalogV2Error(400, 'options doit être un tableau.');
  const seen = new Set<string>();
  return raw.map((option: any, index: number) => {
    const code = text(option?.code).toUpperCase();
    const name = text(option?.name) || code;
    if (!code) throw new CatalogV2Error(400, 'Chaque option doit avoir un code.');
    if (seen.has(code)) throw new CatalogV2Error(409, `Option dupliquée : ${code}.`);
    seen.add(code);
    const valuesRaw = Array.isArray(option?.values) ? option.values : [];
    if (valuesRaw.length === 0) throw new CatalogV2Error(400, `L’option ${code} doit avoir au moins une valeur.`);
    const valueSeen = new Set<string>();
    const values = valuesRaw.map((value: any, valueIndex: number) => {
      const valueCode = text(value?.code).toUpperCase();
      const label = text(value?.value) || text(value?.label) || valueCode;
      if (!valueCode) throw new CatalogV2Error(400, `Chaque valeur de ${code} doit avoir un code.`);
      if (valueSeen.has(valueCode)) throw new CatalogV2Error(409, `Valeur dupliquée pour ${code} : ${valueCode}.`);
      valueSeen.add(valueCode);
      return {
        id: crypto.randomUUID(),
        code: valueCode,
        value: label,
        position: Number.isInteger(value?.position) ? value.position : valueIndex
      };
    });
    return {
      id: crypto.randomUUID(),
      code,
      name,
      position: Number.isInteger(option?.position) ? option.position : index,
      values
    };
  });
}

interface CreateSkuInput {
  code?: string;
  name?: string;
  variant_label?: string;
  variant_key?: string;
  base_uom?: string;
  quantity_precision?: number;
  tax_profile_id?: string | null;
  purchase_tax_profile_id?: string | null;
  container_type_id?: string | null;
  track_stock?: boolean | number;
  track_lots?: boolean | number;
  is_sellable?: boolean | number;
  stock_policy?: 'ALLOW_NEGATIVE' | 'BLOCK';
  allow_decimal_qty?: boolean | number | string | null;
  min_stock?: number;
  retail_price?: number;
  wholesale_price?: number;
  cost_reference?: number;
  active?: boolean | number;
  option_values?: Record<string, string>;
  uoms?: Array<{
    uom: string;
    factor_to_base: number;
    use_for_purchase?: boolean | number;
    use_for_sale?: boolean | number;
    retail_price_override?: number | null;
    wholesale_price_override?: number | null;
    allow_decimal_qty?: boolean | number | string | null;
  }>;
  barcodes?: Array<{ barcode?: string; type?: string; is_primary?: boolean | number; uom?: string }>;
  identifiers?: Array<{ type: string; value: string; is_primary?: boolean | number }>;
}

export function normalizeAllowDecimalQty(value: unknown): 0 | 1 | null {
  if (value === undefined || value === null || value === '') return null;
  if (value === true || value === 1 || value === '1' || value === 'true') return 1;
  if (value === false || value === 0 || value === '0' || value === 'false') return 0;
  throw new CatalogV2Error(400, 'allow_decimal_qty doit valoir 0, 1 ou être vide (auto).', 'INVALID_ALLOW_DECIMAL_QTY');
}

function validateSkuTaxProfile(db: any, profileId: any, expected: 'SALE' | 'PURCHASE') {
  if (profileId === undefined || profileId === null || profileId === '') return null;
  const id = String(profileId);
  const profile: any = db.prepare('SELECT id, applies_to, active FROM tax_profiles WHERE id = ?').get(id);
  if (!profile) throw new CatalogV2Error(404, 'Profil fiscal introuvable.');
  if (profile.active !== 1) throw new CatalogV2Error(409, 'Ce profil fiscal est inactif.');
  if (profile.applies_to !== expected) {
    throw new CatalogV2Error(422, `Un profil ${expected} est requis pour ce SKU.`, 'TAX_PROFILE_SCOPE');
  }
  return id;
}

function createSku(
  db: any,
  model: Row,
  options: ReturnType<typeof normalizeOptions>,
  input: CreateSkuInput,
  now: string
): Row {
  const optionMap = new Map(options.map(option => [option.code, option]));
  const selected = input.option_values && typeof input.option_values === 'object' ? input.option_values : {};
  const selectedCodes: Array<{ option: string; value: string; label: string; optionPosition: number; valuePosition: number }> = [];
  for (const [rawOption, rawValue] of Object.entries(selected)) {
    const optionCode = String(rawOption).toUpperCase();
    const valueCode = String(rawValue).toUpperCase();
    const option = optionMap.get(optionCode);
    if (!option) throw new CatalogV2Error(400, `Option inconnue pour ce produit : ${rawOption}.`);
    const value = option.values.find(v => v.code === valueCode);
    if (!value) throw new CatalogV2Error(400, `Valeur inconnue pour ${option.code} : ${rawValue}.`);
    selectedCodes.push({
      option: option.code,
      value: value.code,
      label: value.value,
      optionPosition: option.position,
      valuePosition: value.position
    });
  }
  selectedCodes.sort((a, b) => a.optionPosition - b.optionPosition || a.valuePosition - b.valuePosition);

  if (options.length > 0 && selectedCodes.length !== options.length) {
    throw new CatalogV2Error(400, 'Chaque SKU variable doit avoir une valeur pour chaque option.');
  }
  if (options.length === 0 && selectedCodes.length > 0) {
    throw new CatalogV2Error(400, 'Un produit simple ne peut pas avoir de valeurs d’options.');
  }

  const variantLabel = text(input.variant_label)
    || selectedCodes.map(item => item.label).join(' / ')
    || null;
  const derivedKey = selectedCodes.length > 0
    ? selectedCodes.map(item => `${item.option}=${item.value}`).join('|')
    : 'default';
  const variantKey = text(input.variant_key) || derivedKey;
  if (!variantKey) throw new CatalogV2Error(400, 'variant_key est obligatoire.');

  const itemType = String(model.item_type);
  const trackStock = itemType === 'SERVICE' || (itemType === 'BUNDLE' && model.bundle_mode === 'VIRTUAL')
    ? 0
    : (input.track_stock === false || input.track_stock === 0 ? 0 : 1);
  const trackLots = trackStock && (input.track_lots === true || input.track_lots === 1) ? 1 : 0;
  const isSellable = input.is_sellable === false || input.is_sellable === 0 ? 0 : 1;
  const requestedPolicy = input.stock_policy ? String(input.stock_policy).toUpperCase() : '';
  if (requestedPolicy && requestedPolicy !== 'ALLOW_NEGATIVE' && requestedPolicy !== 'BLOCK') {
    throw new CatalogV2Error(400, 'stock_policy doit être ALLOW_NEGATIVE ou BLOCK.', 'INVALID_STOCK_POLICY');
  }
  const stockPolicy = requestedPolicy === 'BLOCK' ? 'BLOCK' : 'ALLOW_NEGATIVE';
  const saleTaxProfileId = validateSkuTaxProfile(db, input.tax_profile_id, 'SALE');
  const purchaseTaxProfileId = validateSkuTaxProfile(db, input.purchase_tax_profile_id, 'PURCHASE');
  const baseUom = text(input.base_uom) || 'pc';
  const quantityPrecision = Number.isInteger(Number(input.quantity_precision))
    ? Math.max(0, Math.min(6, Number(input.quantity_precision)))
    : (baseUom === 'pc' ? 0 : 3);
  const allowDecimalQty = normalizeAllowDecimalQty(input.allow_decimal_qty);
  const skuId = crypto.randomUUID();

  const code = skuCode(db, input.code);
  const name = text(input.name) || (variantLabel ? `${model.name} — ${variantLabel}` : String(model.name));
  const retail = nonNegative(input.retail_price ?? 0, 'retail_price');
  const wholesale = nonNegative(input.wholesale_price ?? 0, 'wholesale_price');
  const cost = nonNegative(input.cost_reference ?? 0, 'cost_reference');
  const minStock = nonNegative(input.min_stock ?? 0, 'min_stock');
  const taxProfile = ensureTaxProfile(db, input.tax_profile_id ?? model.default_sale_tax_profile_id, 'Profil de taxe de vente');
  const purchaseTaxProfile = ensureTaxProfile(
    db,
    input.purchase_tax_profile_id ?? model.default_purchase_tax_profile_id,
    'Profil de taxe d’achat'
  );

  db.prepare(`
    INSERT INTO skus (
      id, product_id, code, name, variant_label, variant_key,
      base_uom, quantity_precision, allow_decimal_qty, tax_profile_id, purchase_tax_profile_id, container_type_id,
      track_stock, track_lots, is_sellable, stock_policy, min_stock,
      retail_price, wholesale_price, cost_reference,
      active, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    skuId,
    model.id,
    code,
    name,
    variantLabel,
    variantKey,
    baseUom,
    quantityPrecision,
    allowDecimalQty,
    saleTaxProfileId,
    purchaseTaxProfileId,
    input.container_type_id || null,
    trackStock,
    trackLots,
    isSellable,
    stockPolicy,
    minStock,
    retail,
    wholesale,
    cost,
    input.active === false || input.active === 0 ? 0 : 1,
    now,
    now
  );

  for (const item of selectedCodes) {
    const option = optionMap.get(item.option)!;
    const value = option.values.find(v => v.code === item.value)!;
    db.prepare(`
      INSERT INTO sku_option_values (sku_id, product_id, option_id, value_id)
      VALUES (?, ?, ?, ?)
    `).run(skuId, model.id, option.id, value.id);
  }

  const uoms = Array.isArray(input.uoms) ? input.uoms : [];
  const baseRow = uoms.find(u => text(u.uom) === baseUom);
  if (baseRow && Number(baseRow.factor_to_base) !== 1) {
    throw new CatalogV2Error(400, `L’unité de base ${baseUom} doit avoir un facteur 1.`);
  }
  const insertUom = db.prepare(`
    INSERT INTO sku_uoms (
      id, sku_id, uom, factor_to_base, use_for_purchase, use_for_sale,
      retail_price_override, wholesale_price_override, allow_decimal_qty, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const uomIds = new Map<string, string>();
  const createUom = (uom: string, factor: number, purchase: number, sale: number, retailOverride: any, wholesaleOverride: any, allowDecimal: any = undefined) => {
    const id = crypto.randomUUID();
    insertUom.run(
      id,
      skuId,
      uom,
      factor,
      purchase,
      sale,
      retailOverride === null || retailOverride === undefined ? null : nonNegative(retailOverride, 'retail_price_override'),
      wholesaleOverride === null || wholesaleOverride === undefined ? null : nonNegative(wholesaleOverride, 'wholesale_price_override'),
      normalizeAllowDecimalQty(allowDecimal),
      now
    );
    uomIds.set(uom, id);
  };

  createUom(baseUom, 1, 0, 1, null, null, baseRow?.allow_decimal_qty);
  for (const uom of uoms) {
    const label = text(uom.uom);
    if (!label) throw new CatalogV2Error(400, 'Chaque UoM doit avoir un nom.');
    if (label === baseUom) continue;
    if (uomIds.has(label)) throw new CatalogV2Error(409, `UoM dupliquée : ${label}.`);
    createUom(
      label,
      positive(uom.factor_to_base, `facteur ${label}`),
      uom.use_for_purchase ? 1 : 0,
      uom.use_for_sale === false || uom.use_for_sale === 0 ? 0 : 1,
      uom.retail_price_override,
      uom.wholesale_price_override,
      uom.allow_decimal_qty
    );
  }

  const barcodes = Array.isArray(input.barcodes) ? input.barcodes : [];
  const insertBarcode = db.prepare(`
    INSERT INTO barcodes (id, sku_id, sku_uom_id, barcode, barcode_type, is_primary, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  let primaryAssigned = false;
  for (const barcode of barcodes) {
    const value = text(barcode.barcode) || generateBarcode('SKU');
    const uom = text(barcode.uom) || baseUom;
    const uomId = uomIds.get(uom);
    if (!uomId) throw new CatalogV2Error(400, `UoM du code-barres introuvable : ${uom}.`);
    const type = text(barcode.type).toUpperCase() || 'EAN';
    if (!['EAN', 'ISBN', 'INTERNAL', 'SUPPLIER', 'SCALE'].includes(type)) {
      throw new CatalogV2Error(400, `Type de code-barres invalide : ${type}.`);
    }
    const primary = barcode.is_primary === true || barcode.is_primary === 1
      ? 1
      : (!primaryAssigned && barcodes.length === 1 ? 1 : 0);
    if (primary) primaryAssigned = true;
    try {
      insertBarcode.run(crypto.randomUUID(), skuId, uomId, value, type, primary, now);
    } catch (err: any) {
      if (String(err?.message || '').includes('UNIQUE constraint failed: barcodes.barcode')) {
        throw new CatalogV2Error(409, `Le code-barres ${value} existe déjà.`, 'BARCODE_EXISTS');
      }
      throw err;
    }
  }

  for (const identifier of Array.isArray(input.identifiers) ? input.identifiers : []) {
    const type = text(identifier.type).toUpperCase();
    const value = text(identifier.value);
    if (!type || !value) throw new CatalogV2Error(400, 'Chaque identifiant doit avoir un type et une valeur.');
    try {
      db.prepare(`
        INSERT INTO product_identifiers (id, product_id, sku_id, type, value, is_primary, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(crypto.randomUUID(), model.id, skuId, type, value, identifier.is_primary ? 1 : 0, now);
    } catch (err: any) {
      if (String(err?.message || '').includes('UNIQUE constraint failed: product_identifiers.type, product_identifiers.value')) {
        throw new CatalogV2Error(409, `L’identifiant ${value} existe déjà.`, 'IDENTIFIER_EXISTS');
      }
      throw err;
    }
  }

  return getSku(db, skuId);
}

export function getSku(db: any, id: string): Row {
  const sku: any = db.prepare(`
    SELECT s.*, pm.name as product_name, pm.item_type, pm.stock_role, pm.bundle_mode
    FROM skus s JOIN products pm ON pm.id = s.product_id
    WHERE s.id = ?
  `).get(id);
  if (!sku) throw new CatalogV2Error(404, 'SKU introuvable.');
  const uoms = db.prepare('SELECT * FROM sku_uoms WHERE sku_id = ? ORDER BY factor_to_base ASC').all(id);
  const barcodes = db.prepare('SELECT * FROM barcodes WHERE sku_id = ? ORDER BY is_primary DESC, barcode ASC').all(id);
  const options = db.prepare(`
    SELECT sov.option_id, sov.value_id, po.code as option_code, po.name as option_name,
           ov.code as value_code, ov.value as value_label
    FROM sku_option_values sov
    JOIN product_options po ON po.id = sov.option_id
    JOIN option_values ov ON ov.id = sov.value_id
    WHERE sov.sku_id = ?
    ORDER BY po.position ASC, ov.position ASC
  `).all(id);
  const identifiers = db.prepare('SELECT * FROM product_identifiers WHERE sku_id = ? ORDER BY is_primary DESC, type ASC').all(id);
  const stock: any = db.prepare('SELECT COALESCE(SUM(qty), 0) AS qty FROM stock_levels WHERE sku_id = ?').get(id);
  const stockQuantity = round3(Number(stock?.qty) || 0);
  return {
    ...sku,
    stock_quantity: stockQuantity,
    stock_invoice_quantity: getSkuOriginStock(db, id, 'INVOICE'),
    stock_libre_quantity: getSkuOriginStock(db, id, 'NO_INVOICE'),
    is_low_stock: Number(sku.track_stock) === 1 && stockQuantity <= Number(sku.min_stock || 0) ? 1 : 0,
    uoms,
    barcodes,
    identifiers,
    option_values: options
  };
}

export function getProductModel(db: any, id: string): Row {
  const model: any = db.prepare(`
    SELECT pm.*, c.name as category_name
    FROM products pm
    LEFT JOIN categories c ON c.id = pm.category_id
    WHERE pm.id = ?
  `).get(id);
  if (!model) throw new CatalogV2Error(404, 'Produit introuvable.');
  const skus = db.prepare('SELECT id FROM skus WHERE product_id = ? ORDER BY variant_label ASC, code ASC').all(id)
    .map((row: any) => getSku(db, row.id));
  const options = db.prepare('SELECT * FROM product_options WHERE product_id = ? ORDER BY position ASC, code ASC').all(id)
    .map((option: any) => ({
      ...option,
      values: db.prepare('SELECT * FROM option_values WHERE option_id = ? ORDER BY position ASC, code ASC').all(option.id)
    }));
  return { ...model, skus, options };
}

export function listProductModels(db: any, filters: { search?: string; active?: string; limit?: number; offset?: number; low_stock?: boolean } = {}) {
  const where: string[] = [];
  const params: any[] = [];
  if (filters.search) {
    where.push(`(LOWER(pm.name) LIKE LOWER(?) OR EXISTS (
      SELECT 1 FROM skus s WHERE s.product_id = pm.id AND (
        LOWER(s.code) LIKE LOWER(?) OR LOWER(s.variant_label) LIKE LOWER(?)
        OR EXISTS (SELECT 1 FROM product_identifiers pi WHERE pi.sku_id = s.id AND LOWER(pi.value) LIKE LOWER(?))
      )
    ))`);
    const term = `%${filters.search}%`;
    params.push(term, term, term, term);
  }
  if (filters.active !== 'all') {
    where.push('pm.active = 1');
  }
  if (filters.low_stock) {
    where.push(`EXISTS (
      SELECT 1 FROM skus s
      LEFT JOIN stock_levels sl ON sl.sku_id = s.id
      WHERE s.product_id = pm.id AND s.active = 1 AND s.track_stock = 1
      GROUP BY s.id
      HAVING COALESCE(SUM(sl.qty), 0) <= s.min_stock
    )`);
  }
  const limit = Math.max(1, Math.min(10000, Number(filters.limit) || 100));
  const offset = Math.max(0, Number(filters.offset) || 0);
  const rows = db.prepare(`
    SELECT pm.id FROM products pm
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY pm.name ASC
    LIMIT ? OFFSET ?
  `).all(...params, limit, offset) as Array<{ id: string }>;
  return rows.map(row => getProductModel(db, row.id));
}

export function createProductModel(db: any, input: any): Row {
  const itemType = normalizeItemType(input.item_type ?? input.itemType);
  const stockRole = normalizeStockRole(input.stock_role ?? input.stockRole, itemType);
  if (stockRole === 'RAW_MATERIAL' && !isModuleEnabledInDb('manufacturing', db)) {
    throw new CatalogV2Error(
      422,
      'La création de matières premières est réservée au module Fabrication. Activez-le dans Activité & fonctionnalités.',
      'MANUFACTURING_DISABLED'
    );
  }
  const bundleMode = itemType === 'BUNDLE'
    ? String(input.bundle_mode || input.bundleMode || 'VIRTUAL').toUpperCase()
    : null;
  if (itemType === 'BUNDLE' && !['VIRTUAL', 'ASSEMBLED'].includes(String(bundleMode))) {
    throw new CatalogV2Error(400, 'bundle_mode doit être VIRTUAL ou ASSEMBLED.');
  }
  const name = text(input.name);
  if (!name) throw new CatalogV2Error(400, 'Le nom du produit est obligatoire.');
  const categoryId = text(input.category_id ?? input.categoryId) || null;
  if (categoryId && !db.prepare('SELECT id FROM categories WHERE id = ?').get(categoryId)) {
    throw new CatalogV2Error(400, 'Catégorie introuvable.');
  }
  const options = normalizeOptions(input.options);
  const skusInput: CreateSkuInput[] = Array.isArray(input.skus) ? input.skus : [];
  if (skusInput.length === 0) throw new CatalogV2Error(400, 'Au moins un SKU est obligatoire.');
  if (itemType !== 'VARIABLE' && skusInput.length !== 1) {
    throw new CatalogV2Error(400, 'Un produit SIMPLE, SERVICE ou BUNDLE doit avoir exactement un SKU.');
  }
  if (itemType === 'VARIABLE' && options.length === 0) {
    throw new CatalogV2Error(400, 'Un produit VARIABLE doit avoir au moins une option.');
  }
  const now = new Date().toISOString();
  const modelId = crypto.randomUUID();
  const model: Row = {
    id: modelId,
    name,
    category_id: categoryId,
    brand: text(input.brand) || null,
    item_type: itemType,
    stock_role: stockRole,
    bundle_mode: bundleMode,
    default_sale_tax_profile_id: ensureTaxProfile(db, input.default_sale_tax_profile_id ?? input.defaultSaleTaxProfileId, 'Profil de taxe de vente'),
    default_purchase_tax_profile_id: ensureTaxProfile(db, input.default_purchase_tax_profile_id ?? input.defaultPurchaseTaxProfileId, 'Profil de taxe d’achat'),
    attributes_json: input.attributes_json || input.attributes ? JSON.stringify(input.attributes_json ?? input.attributes) : null,
    image_url: text(input.image_url ?? input.image) || null,
    active: input.active === false || input.active === 0 ? 0 : 1,
    created_at: now,
    updated_at: now
  };

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO products (
        id, name, category_id, brand, item_type, stock_role, bundle_mode,
        default_sale_tax_profile_id, default_purchase_tax_profile_id,
        attributes_json, image_url, active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      model.id, model.name, model.category_id, model.brand, model.item_type, model.stock_role,
      model.bundle_mode, model.default_sale_tax_profile_id, model.default_purchase_tax_profile_id,
      model.attributes_json, model.image_url, model.active, model.created_at, model.updated_at
    );
    for (const option of options) {
      db.prepare('INSERT INTO product_options (id, product_id, code, name, position) VALUES (?, ?, ?, ?, ?)')
        .run(option.id, model.id, option.code, option.name, option.position);
      for (const value of option.values) {
        db.prepare('INSERT INTO option_values (id, option_id, code, value, position) VALUES (?, ?, ?, ?, ?)')
          .run(value.id, option.id, value.code, value.value, value.position);
      }
    }
    for (const sku of skusInput) {
      createSku(db, model, options, sku, now);
    }
  });
  tx();
  const created = getProductModel(db, model.id);
  recordCatalogChange(db, 'PRODUCT_MODEL', model.id, 'UPSERT', created);
  return created;
}

export function duplicateProductModel(db: any, id: string, input: any = {}): Row {
  const source = getProductModel(db, id);
  if (source.stock_role === 'RAW_MATERIAL' && !isModuleEnabledInDb('manufacturing', db)) {
    throw new CatalogV2Error(
      422,
      'La duplication de matières premières est réservée au module Fabrication.',
      'MANUFACTURING_DISABLED'
    );
  }
  const suffix = text(input.name_suffix ?? input.nameSuffix) || ' (copie)';
  const name = text(input.name) || `${source.name}${suffix}`;
  const now = new Date().toISOString();
  const newId = crypto.randomUUID();
  const optionIdMap = new Map<string, string>();
  const valueIdMap = new Map<string, string>();
  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO products (
        id, name, category_id, brand, item_type, stock_role, bundle_mode,
        default_sale_tax_profile_id, default_purchase_tax_profile_id,
        attributes_json, image_url, active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
    `).run(
      newId, name, source.category_id, source.brand, source.item_type, source.stock_role,
      source.bundle_mode, source.default_sale_tax_profile_id, source.default_purchase_tax_profile_id,
      source.attributes_json, source.image_url, now, now
    );
    for (const option of source.options) {
      const newOptionId = crypto.randomUUID();
      optionIdMap.set(option.id, newOptionId);
      db.prepare('INSERT INTO product_options (id, product_id, code, name, position) VALUES (?, ?, ?, ?, ?)')
        .run(newOptionId, newId, option.code, option.name, option.position);
      for (const value of option.values) {
        const newValueId = crypto.randomUUID();
        valueIdMap.set(value.id, newValueId);
        db.prepare('INSERT INTO option_values (id, option_id, code, value, position) VALUES (?, ?, ?, ?, ?)')
          .run(newValueId, newOptionId, value.code, value.value, value.position);
      }
    }
    for (const sku of source.skus) {
      const newSkuId = crypto.randomUUID();
      const newCode = skuCode(db);
      db.prepare(`
        INSERT INTO skus (
          id, product_id, code, name, variant_label, variant_key,
          base_uom, quantity_precision, tax_profile_id, purchase_tax_profile_id, container_type_id,
          track_stock, track_lots, is_sellable, stock_policy, min_stock, retail_price, wholesale_price,
          cost_reference, image_url, active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
      `).run(
        newSkuId, newId, newCode, sku.name, sku.variant_label, sku.variant_key,
        sku.base_uom, sku.quantity_precision, sku.tax_profile_id, sku.purchase_tax_profile_id, sku.container_type_id,
        sku.track_stock, sku.track_lots, sku.is_sellable, sku.stock_policy, sku.min_stock, sku.retail_price, sku.wholesale_price,
        sku.cost_reference, sku.image_url, now, now
      );
      for (const optionValue of sku.option_values || []) {
        const optionId = optionIdMap.get(optionValue.option_id);
        const valueId = valueIdMap.get(optionValue.value_id);
        if (optionId && valueId) {
          db.prepare('INSERT INTO sku_option_values (sku_id, product_id, option_id, value_id) VALUES (?, ?, ?, ?)')
            .run(newSkuId, newId, optionId, valueId);
        }
      }
      const uomMap = new Map<string, string>();
      for (const uom of sku.uoms || []) {
        const uomId = crypto.randomUUID();
        uomMap.set(uom.uom, uomId);
        db.prepare(`
          INSERT INTO sku_uoms (
            id, sku_id, uom, factor_to_base, use_for_purchase, use_for_sale,
            retail_price_override, wholesale_price_override, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          uomId, newSkuId, uom.uom, uom.factor_to_base, uom.use_for_purchase, uom.use_for_sale,
          uom.retail_price_override, uom.wholesale_price_override, now
        );
      }
      for (const barcode of sku.barcodes || []) {
        const uomId = uomMap.get((sku.uoms || []).find((u: any) => u.id === barcode.sku_uom_id)?.uom || sku.base_uom);
        if (!uomId) continue;
        db.prepare('INSERT INTO barcodes (id, sku_id, sku_uom_id, barcode, barcode_type, is_primary, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(crypto.randomUUID(), newSkuId, uomId, generateBarcode('DUP'), barcode.barcode_type, barcode.is_primary, now);
      }
    }
  });
  tx();
  const created = getProductModel(db, newId);
  recordCatalogChange(db, 'PRODUCT_MODEL', newId, 'UPSERT', created);
  return created;
}

export function duplicateSku(db: any, id: string, input: any = {}): Row {
  const source = getSku(db, id);
  const now = new Date().toISOString();
  const newId = crypto.randomUUID();
  const newCode = text(input.code) || skuCode(db);
  const variantKey = text(input.variant_key) || `${source.variant_key}-COPY-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const variantLabel = text(input.variant_label) || (source.variant_label ? `${source.variant_label} (copie)` : null);
  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO skus (
        id, product_id, code, name, variant_label, variant_key,
        base_uom, quantity_precision, allow_decimal_qty, tax_profile_id, purchase_tax_profile_id, container_type_id,
        track_stock, track_lots, is_sellable, stock_policy, min_stock, retail_price, wholesale_price,
        cost_reference, image_url, active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
    `).run(
      newId, source.product_id, newCode, text(input.name) || `${source.name} (copie)`,
      variantLabel, variantKey, source.base_uom, source.quantity_precision, source.allow_decimal_qty ?? null,
      source.tax_profile_id, source.purchase_tax_profile_id, source.container_type_id, source.track_stock, source.track_lots,
      source.is_sellable, source.stock_policy, source.min_stock, source.retail_price, source.wholesale_price, source.cost_reference,
      source.image_url, now, now
    );
    for (const optionValue of source.option_values || []) {
      db.prepare('INSERT INTO sku_option_values (sku_id, product_id, option_id, value_id) VALUES (?, ?, ?, ?)')
        .run(newId, source.product_id, optionValue.option_id, optionValue.value_id);
    }
    const uomMap = new Map<string, string>();
    for (const uom of source.uoms || []) {
      const uomId = crypto.randomUUID();
      uomMap.set(uom.uom, uomId);
      db.prepare(`
        INSERT INTO sku_uoms (
          id, sku_id, uom, factor_to_base, use_for_purchase, use_for_sale,
          retail_price_override, wholesale_price_override, allow_decimal_qty, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        uomId, newId, uom.uom, uom.factor_to_base, uom.use_for_purchase, uom.use_for_sale,
        uom.retail_price_override, uom.wholesale_price_override, uom.allow_decimal_qty ?? null, now
      );
    }
    for (const barcode of source.barcodes || []) {
      const sourceUom = (source.uoms || []).find((u: any) => u.id === barcode.sku_uom_id);
      const uomId = uomMap.get(sourceUom?.uom || source.base_uom);
      if (!uomId) continue;
      db.prepare('INSERT INTO barcodes (id, sku_id, sku_uom_id, barcode, barcode_type, is_primary, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(crypto.randomUUID(), newId, uomId, generateBarcode('DUP'), barcode.barcode_type, barcode.is_primary, now);
    }
  });
  tx();
  return getSku(db, newId);
}

export function previewBulkPrices(db: any, input: any) {
  const ids: string[] = Array.isArray(input.sku_ids) ? input.sku_ids.map(String) : [];
  if (ids.length === 0) throw new CatalogV2Error(400, 'sku_ids est obligatoire.');
  const rows = ids.map(id => {
    const sku = db.prepare('SELECT id, code, name, retail_price, wholesale_price FROM skus WHERE id = ?').get(id);
    if (!sku) throw new CatalogV2Error(404, `SKU introuvable : ${id}.`);
    return sku;
  });
  return {
    count: rows.length,
    retail_price: input.retail_price !== undefined ? nonNegative(input.retail_price, 'retail_price') : null,
    wholesale_price: input.wholesale_price !== undefined ? nonNegative(input.wholesale_price, 'wholesale_price') : null,
    rows
  };
}

export function applyBulkPrices(db: any, input: any, actor: string) {
  const ids: string[] = Array.isArray(input.sku_ids) ? input.sku_ids.map(String) : [];
  if (ids.length === 0) throw new CatalogV2Error(400, 'sku_ids est obligatoire.');
  const retail = input.retail_price !== undefined ? nonNegative(input.retail_price, 'retail_price') : undefined;
  const wholesale = input.wholesale_price !== undefined ? nonNegative(input.wholesale_price, 'wholesale_price') : undefined;
  if (retail === undefined && wholesale === undefined) {
    throw new CatalogV2Error(400, 'Aucun prix à modifier.');
  }
  const batchId = crypto.randomUUID();
  const now = new Date().toISOString();
  const changed: any[] = [];
  const modelIds = new Set<string>();
  const tx = db.transaction(() => {
    db.prepare('INSERT INTO price_update_batches (id, reason, actor, created_at) VALUES (?, ?, ?, ?)')
      .run(batchId, text(input.reason) || null, actor, now);
    for (const id of ids) {
      const sku: any = db.prepare('SELECT id, code, retail_price, wholesale_price, product_id FROM skus WHERE id = ?').get(id);
      if (!sku) throw new CatalogV2Error(404, `SKU introuvable : ${id}.`);
      modelIds.add(sku.product_id);
      if (retail !== undefined && retail !== sku.retail_price) {
        db.prepare('INSERT INTO sku_price_history (id, sku_id, field, old_value, new_value, batch_id, reason, changed_by, changed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(crypto.randomUUID(), id, 'RETAIL', sku.retail_price, retail, batchId, text(input.reason) || null, actor, now);
      }
      if (wholesale !== undefined && wholesale !== sku.wholesale_price) {
        db.prepare('INSERT INTO sku_price_history (id, sku_id, field, old_value, new_value, batch_id, reason, changed_by, changed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(crypto.randomUUID(), id, 'WHOLESALE', sku.wholesale_price, wholesale, batchId, text(input.reason) || null, actor, now);
      }
      db.prepare(`
        UPDATE skus SET
          retail_price = COALESCE(?, retail_price),
          wholesale_price = COALESCE(?, wholesale_price),
          updated_at = ?
        WHERE id = ?
      `).run(retail ?? null, wholesale ?? null, now, id);
      changed.push({ id, code: sku.code });
    }
  });
  tx();
  for (const modelId of modelIds) {
    recordCatalogChange(db, 'PRODUCT_MODEL', modelId, 'UPSERT', getProductModel(db, modelId));
  }
  return { batch_id: batchId, count: changed.length, skus: changed };
}

export function addBundleItem(db: any, bundleSkuId: string, componentSkuId: string, qtyBase: number) {
  const bundle = getSku(db, bundleSkuId);
  if (bundle.item_type !== 'BUNDLE' || bundle.bundle_mode !== 'VIRTUAL') {
    throw new CatalogV2Error(400, 'Les composants ne s’appliquent qu’à un bundle VIRTUAL.');
  }
  const component = getSku(db, componentSkuId);
  if (component.id === bundle.id) throw new CatalogV2Error(400, 'Un bundle ne peut pas se contenir lui-même.');
  const qty = nonNegative(qtyBase, 'qty_base');
  if (qty <= 0) throw new CatalogV2Error(400, 'qty_base doit être strictement positif.');
  db.prepare(`
    INSERT INTO bundle_items (bundle_sku_id, component_sku_id, qty_base)
    VALUES (?, ?, ?)
    ON CONFLICT(bundle_sku_id, component_sku_id)
    DO UPDATE SET qty_base = excluded.qty_base
  `).run(bundle.id, component.id, qty);
  return { bundle_sku_id: bundle.id, component_sku_id: component.id, qty_base: qty };
}

export function listBundleItems(db: any, bundleSkuId: string) {
  const bundle = getSku(db, bundleSkuId);
  if (bundle.item_type !== 'BUNDLE') {
    throw new CatalogV2Error(400, 'Ce SKU n’est pas un bundle.');
  }
  return db.prepare(`
    SELECT
      bi.component_sku_id,
      bi.qty_base,
      s.code,
      s.name,
      s.variant_label,
      s.base_uom,
      s.track_stock,
      COALESCE((SELECT SUM(sl.qty) FROM stock_levels sl WHERE sl.sku_id = s.id), 0) AS stock_quantity
    FROM bundle_items bi
    JOIN skus s ON s.id = bi.component_sku_id
    WHERE bi.bundle_sku_id = ?
    ORDER BY s.name ASC, s.code ASC
  `).all(bundleSkuId);
}

export function listBundleSubstitutes(db: any, bundleSkuId: string) {
  const bundle = getSku(db, bundleSkuId);
  if (bundle.item_type !== 'BUNDLE') {
    throw new CatalogV2Error(400, 'Ce SKU n’est pas un bundle.', 'NOT_BUNDLE');
  }
  return db.prepare(`
    SELECT
      bis.id, bis.bundle_sku_id, bis.component_sku_id, bis.substitute_sku_id, bis.priority,
      comp.code AS component_code, comp.name AS component_name,
      sub.code AS substitute_code, sub.name AS substitute_name,
      sub.variant_label AS substitute_variant,
      COALESCE((SELECT SUM(qty) FROM stock_levels WHERE sku_id = sub.id), 0) AS substitute_stock
    FROM bundle_item_substitutes bis
    JOIN skus comp ON comp.id = bis.component_sku_id
    JOIN skus sub ON sub.id = bis.substitute_sku_id
    WHERE bis.bundle_sku_id = ?
    ORDER BY comp.name ASC, bis.priority ASC, sub.name ASC
  `).all(bundleSkuId);
}

export function addBundleSubstitute(
  db: any,
  bundleSkuId: string,
  componentSkuId: string,
  substituteSkuId: string,
  priority = 1
) {
  const bundle = getSku(db, bundleSkuId);
  if (bundle.item_type !== 'BUNDLE' || bundle.bundle_mode !== 'VIRTUAL') {
    throw new CatalogV2Error(400, 'Les substituts ne concernent qu’un bundle VIRTUAL.', 'SUBSTITUTES_VIRTUAL_ONLY');
  }
  const component: any = db.prepare(
    'SELECT 1 FROM bundle_items WHERE bundle_sku_id = ? AND component_sku_id = ?'
  ).get(bundle.id, componentSkuId);
  if (!component) {
    throw new CatalogV2Error(404, 'Ce composant n’appartient pas au bundle.', 'COMPONENT_NOT_IN_BUNDLE');
  }
  if (!substituteSkuId || substituteSkuId === componentSkuId) {
    throw new CatalogV2Error(400, 'Le substitut doit être différent du composant.', 'INVALID_SUBSTITUTE');
  }
  if (substituteSkuId === bundle.id) {
    throw new CatalogV2Error(400, 'Un bundle ne peut pas être son propre substitut.', 'INVALID_SUBSTITUTE');
  }
  const substitute: any = db.prepare('SELECT id, track_stock FROM skus WHERE id = ?').get(substituteSkuId);
  if (!substitute) {
    throw new CatalogV2Error(404, 'SKU substitut introuvable.', 'SUBSTITUTE_NOT_FOUND');
  }
  if (Number(substitute.track_stock) !== 1) {
    throw new CatalogV2Error(400, 'Le substitut doit suivre le stock.', 'SUBSTITUTE_NOT_STOCKED');
  }
  const prio = Math.max(1, Math.min(99, Math.round(Number(priority) || 1)));
  const now = new Date().toISOString();
  const existing: any = db.prepare(`
    SELECT id FROM bundle_item_substitutes
    WHERE bundle_sku_id = ? AND component_sku_id = ? AND substitute_sku_id = ?
  `).get(bundle.id, componentSkuId, substituteSkuId);
  if (existing) {
    db.prepare('UPDATE bundle_item_substitutes SET priority = ? WHERE id = ?').run(prio, existing.id);
    return { id: existing.id, bundle_sku_id: bundle.id, component_sku_id: componentSkuId, substitute_sku_id: substituteSkuId, priority: prio };
  }
  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO bundle_item_substitutes (
      id, bundle_sku_id, component_sku_id, substitute_sku_id, priority, created_at
    ) VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, bundle.id, componentSkuId, substituteSkuId, prio, now);
  return { id, bundle_sku_id: bundle.id, component_sku_id: componentSkuId, substitute_sku_id: substituteSkuId, priority: prio };
}

export function removeBundleSubstitute(db: any, bundleSkuId: string, id: string) {
  const result = db.prepare(
    'DELETE FROM bundle_item_substitutes WHERE id = ? AND bundle_sku_id = ?'
  ).run(id, bundleSkuId);
  if (Number(result.changes) === 0) {
    throw new CatalogV2Error(404, 'Substitut introuvable.', 'SUBSTITUTE_NOT_FOUND');
  }
  return { id, deleted: true };
}

export function removeBundleItem(db: any, bundleSkuId: string, componentSkuId: string) {
  getSku(db, bundleSkuId);
  const result = db.prepare(
    'DELETE FROM bundle_items WHERE bundle_sku_id = ? AND component_sku_id = ?'
  ).run(bundleSkuId, componentSkuId);
  if (Number(result.changes) === 0) {
    throw new CatalogV2Error(404, 'Composant introuvable dans ce bundle.');
  }
  return { bundle_sku_id: bundleSkuId, component_sku_id: componentSkuId };
}

/**
 * Bulk edit of non-price SKU fields (tracking flags, stock policy, active,
 * sellable). Costs/prices stay in the dedicated bulk-price batch so history
 * and rollback keep one owner.
 */
/**
 * 2-D variant matrix price editor. One atomic batch with price history, so a
 * matrix edit is as auditable/revertible as a bulk price batch.
 */
/**
 * Renames option value labels (codes stay stable). Every SKU variant label is
 * recomputed from its option values so the matrix/POS labels never go stale.
 */
export function renameOptionValues(db: any, productId: string, input: any = {}) {
  const model = getProductModel(db, productId);
  if (model.item_type !== 'VARIABLE') {
    throw new CatalogV2Error(400, 'Les options ne concernent que les produits variables.', 'MATRIX_NOT_VARIABLE');
  }
  const updates = Array.isArray(input.values) ? input.values : [];
  if (updates.length === 0) {
    throw new CatalogV2Error(400, 'Aucun libellé à renommer.', 'OPTION_VALUES_EMPTY');
  }
  const options: any[] = model.options || [];
  const valueById = new Map<string, any>();
  for (const option of options) {
    for (const value of option.values || []) valueById.set(value.id, { option, value });
  }
  const clean: Array<{ option: any; value: any; label: string }> = updates.map((update: any) => {
    const entry = valueById.get(String(update?.value_id || ''));
    if (!entry) {
      throw new CatalogV2Error(404, 'Valeur d’option hors de ce produit.', 'OPTION_VALUE_NOT_FOUND');
    }
    const label = String(update.value ?? '').trim();
    if (!label) {
      throw new CatalogV2Error(400, 'Un libellé de valeur est obligatoire.', 'EMPTY_OPTION_VALUE');
    }
    if (label.length > 60) {
      throw new CatalogV2Error(400, 'Un libellé de valeur ne peut dépasser 60 caractères.', 'OPTION_VALUE_TOO_LONG');
    }
    return { option: entry.option, value: entry.value, label };
  });

  for (const update of clean) {
    const finalLabels = new Set(
      (update.option.values || []).map((other: any) =>
        other.id === update.value.id ? update.label.toLowerCase() : String(other.value).toLowerCase()
      )
    );
    if (finalLabels.size !== (update.option.values || []).length) {
      throw new CatalogV2Error(
        409,
        `Le libellé « ${update.label} » existe déjà dans l’option ${update.option.name}.`,
        'DUPLICATE_OPTION_VALUE'
      );
    }
  }

  const now = new Date().toISOString();
  const tx = db.transaction(() => {
    for (const update of clean) {
      db.prepare('UPDATE option_values SET value = ? WHERE id = ? AND option_id = ?')
        .run(update.label, update.value.id, update.option.id);
    }
    const skus = db.prepare('SELECT id FROM skus WHERE product_id = ?').all(productId) as Array<{ id: string }>;
    for (const sku of skus) {
      const values = db.prepare(`
        SELECT ov.value
        FROM sku_option_values sov
        JOIN product_options po ON po.id = sov.option_id
        JOIN option_values ov ON ov.id = sov.value_id
        WHERE sov.sku_id = ?
        ORDER BY po.position ASC, ov.position ASC
      `).all(sku.id) as Array<{ value: string }>;
      if (values.length === 0) continue;
      const label = values.map(row => row.value).join(' / ');
      db.prepare('UPDATE skus SET variant_label = ?, updated_at = ? WHERE id = ?')
        .run(label, now, sku.id);
    }
  });
  tx();
  recordCatalogChange(db, 'PRODUCT_MODEL', model.id, 'UPSERT', getProductModel(db, model.id));
  return {
    count: clean.length,
    values: clean.map(update => ({ value_id: update.value.id, value: update.label }))
  };
}

export function updateVariantMatrix(db: any, productId: string, input: any = {}) {
  const model = getProductModel(db, productId);
  if (model.item_type !== 'VARIABLE') {
    throw new CatalogV2Error(400, 'La matrice ne s’applique qu’aux produits variables.', 'MATRIX_NOT_VARIABLE');
  }
  if (!Array.isArray(model.options) || model.options.length < 1) {
    throw new CatalogV2Error(400, 'La matrice exige au moins une option.', 'MATRIX_NO_OPTIONS');
  }
  const skuById = new Map(model.skus.map((sku: any) => [sku.id, sku]));
  const updates = Array.isArray(input.updates) ? input.updates : [];
  if (updates.length === 0) {
    throw new CatalogV2Error(400, 'Aucune modification de matrice.', 'MATRIX_EMPTY');
  }
  const clean: Array<{
    sku: any;
    retail?: number;
    wholesale?: number;
    barcode?: string | null;
    image_url?: string | null;
  }> = updates.map((update: any) => {
    const sku: any = skuById.get(String(update?.sku_id || ''));
    if (!sku) {
      throw new CatalogV2Error(404, `SKU hors de ce produit : ${update?.sku_id}.`, 'SKU_NOT_IN_PRODUCT');
    }
    const retail = update.retail_price !== undefined && update.retail_price !== null
      ? nonNegative(update.retail_price, 'retail_price')
      : undefined;
    const wholesale = update.wholesale_price !== undefined && update.wholesale_price !== null
      ? nonNegative(update.wholesale_price, 'wholesale_price')
      : undefined;
    const barcodeProvided = Object.prototype.hasOwnProperty.call(update, 'barcode');
    let barcode: string | null | undefined;
    if (barcodeProvided) {
      if (update.barcode === null) {
        barcode = null;
      } else {
        barcode = String(update.barcode ?? '').trim();
        if (!/^[A-Za-z0-9._-]{4,64}$/.test(barcode)) {
          throw new CatalogV2Error(
            400,
            `Code-barres invalide pour ${sku.code} (4 à 64 caractères alphanumériques).`,
            'INVALID_BARCODE'
          );
        }
      }
    }
    const imageProvided = Object.prototype.hasOwnProperty.call(update, 'image_url');
    let imageUrl: string | null | undefined;
    if (imageProvided) {
      if (update.image_url === null || String(update.image_url ?? '').trim() === '') {
        imageUrl = null;
      } else {
        imageUrl = String(update.image_url).trim();
        const safe = (imageUrl.startsWith('/') && !imageUrl.startsWith('//'))
          || /^https:\/\//i.test(imageUrl);
        if (!safe || imageUrl.length > 500) {
          throw new CatalogV2Error(
            400,
            `Image invalide pour ${sku.code} : URL https ou chemin / autorisé.`,
            'INVALID_IMAGE_URL'
          );
        }
      }
    }
    if (
      retail === undefined && wholesale === undefined && !barcodeProvided && !imageProvided
    ) {
      throw new CatalogV2Error(
        400,
        'Chaque ligne de matrice doit porter un prix, un code-barres ou une image.',
        'MATRIX_NO_PRICE'
      );
    }
    return { sku, retail, wholesale, barcode, image_url: imageUrl };
  });

  const batchId = crypto.randomUUID();
  const now = new Date().toISOString();
  const tx = db.transaction(() => {
    db.prepare('INSERT INTO price_update_batches (id, reason, actor, created_at) VALUES (?, ?, ?, ?)')
      .run(batchId, 'Matrice variantes', input.actor || null, now);
    for (const line of clean) {
      if (line.retail !== undefined && line.retail !== line.sku.retail_price) {
        db.prepare(`
          INSERT INTO sku_price_history (id, sku_id, field, old_value, new_value, batch_id, reason, changed_by, changed_at)
          VALUES (?, ?, 'RETAIL', ?, ?, ?, ?, ?, ?)
        `).run(
          crypto.randomUUID(), line.sku.id, line.sku.retail_price, line.retail,
          batchId, 'Matrice variantes', input.actor || null, now
        );
      }
      if (line.wholesale !== undefined && line.wholesale !== line.sku.wholesale_price) {
        db.prepare(`
          INSERT INTO sku_price_history (id, sku_id, field, old_value, new_value, batch_id, reason, changed_by, changed_at)
          VALUES (?, ?, 'WHOLESALE', ?, ?, ?, ?, ?, ?)
        `).run(
          crypto.randomUUID(), line.sku.id, line.sku.wholesale_price, line.wholesale,
          batchId, 'Matrice variantes', input.actor || null, now
        );
      }
      db.prepare(`
        UPDATE skus SET
          retail_price = COALESCE(?, retail_price),
          wholesale_price = COALESCE(?, wholesale_price),
          image_url = CASE WHEN ? = 1 THEN ? ELSE image_url END,
          updated_at = ?
        WHERE id = ?
      `).run(
        line.retail ?? null,
        line.wholesale ?? null,
        line.image_url !== undefined ? 1 : 0,
        line.image_url ?? null,
        now,
        line.sku.id
      );

      if (line.barcode !== undefined) {
        const primary: any = db.prepare(`
          SELECT id, barcode FROM barcodes
          WHERE sku_id = ? AND is_primary = 1
          ORDER BY barcode ASC LIMIT 1
        `).get(line.sku.id);
        if (line.barcode === null) {
          if (primary) db.prepare('DELETE FROM barcodes WHERE id = ?').run(primary.id);
        } else if (!primary || primary.barcode !== line.barcode) {
          const conflict: any = db.prepare(
            'SELECT sku_id FROM barcodes WHERE barcode = ? AND sku_id != ? LIMIT 1'
          ).get(line.barcode, line.sku.id);
          if (conflict) {
            throw new CatalogV2Error(
              409,
              `Le code-barres ${line.barcode} est déjà utilisé par un autre SKU.`,
              'BARCODE_IN_USE'
            );
          }
          if (primary) {
            db.prepare(`
              UPDATE barcodes SET barcode = ?, barcode_type = 'EAN', is_primary = 1 WHERE id = ?
            `).run(line.barcode, primary.id);
          } else {
            const uom: any = db.prepare(
              'SELECT id FROM sku_uoms WHERE sku_id = ? ORDER BY factor_to_base ASC LIMIT 1'
            ).get(line.sku.id);
            if (!uom) {
              throw new CatalogV2Error(400, `UoM de base manquante pour ${line.sku.code}.`, 'SKU_UOM_MISSING');
            }
            db.prepare(`
              INSERT INTO barcodes (id, sku_id, sku_uom_id, barcode, barcode_type, is_primary, created_at)
              VALUES (?, ?, ?, ?, 'EAN', 1, ?)
            `).run(crypto.randomUUID(), line.sku.id, uom.id, line.barcode, now);
          }
        }
      }
    }
  });
  tx();
  recordCatalogChange(db, 'PRODUCT_MODEL', model.id, 'UPSERT', getProductModel(db, model.id));
  return {
    batch_id: batchId,
    count: clean.length,
    sku_ids: clean.map(line => line.sku.id),
    barcodes: clean
      .filter(line => line.barcode !== undefined && line.barcode !== null)
      .map(line => ({ sku_id: line.sku.id, barcode: line.barcode })),
    images: clean
      .filter(line => line.image_url !== undefined && line.image_url !== null)
      .map(line => ({ sku_id: line.sku.id, image_url: line.image_url }))
  };
}

export function bulkUpdateSkus(db: any, input: any = {}) {
  const ids = [...new Set(
    (Array.isArray(input.sku_ids) ? input.sku_ids : []).map((value: any) => String(value).trim()).filter(Boolean)
  )];
  if (ids.length === 0) throw new CatalogV2Error(400, 'sku_ids est obligatoire.', 'SKU_IDS_REQUIRED');
  if (ids.length > 500) throw new CatalogV2Error(400, 'Maximum 500 SKU par modification groupée.', 'TOO_MANY_SKUS');

  const has = (key: string) => Object.prototype.hasOwnProperty.call(input, key);
  const bit = (key: string): number | undefined => {
    if (!has(key)) return undefined;
    const value = input[key];
    return value === true || value === 1 || value === '1' ? 1 : 0;
  };
  const trackLots = bit('track_lots');
  const trackSerials = bit('track_serials');
  const active = bit('active');
  const isSellable = bit('is_sellable');
  let stockPolicy: string | undefined;
  if (has('stock_policy')) {
    stockPolicy = String(input.stock_policy || '').toUpperCase();
    if (stockPolicy !== 'ALLOW_NEGATIVE' && stockPolicy !== 'BLOCK') {
      throw new CatalogV2Error(400, 'stock_policy doit être ALLOW_NEGATIVE ou BLOCK.', 'INVALID_STOCK_POLICY');
    }
  }
  if (
    trackLots === undefined && trackSerials === undefined && active === undefined
    && isSellable === undefined && stockPolicy === undefined
  ) {
    throw new CatalogV2Error(400, 'Aucun champ à modifier.', 'NO_FIELDS');
  }

  const placeholders = ids.map(() => '?').join(',');
  const skus = db.prepare(`
    SELECT id, code, product_id, track_stock, track_lots, track_serials, active, is_sellable, stock_policy
    FROM skus WHERE id IN (${placeholders})
  `).all(...ids) as any[];
  if (skus.length !== ids.length) {
    const found = new Set(skus.map(sku => sku.id));
    const missing = ids.filter(id => !found.has(id));
    throw new CatalogV2Error(404, `SKU introuvable : ${missing.join(', ')}.`, 'SKU_NOT_FOUND');
  }
  if ((trackLots === 1 || trackSerials === 1)) {
    const withoutStock = skus.filter(sku => Number(sku.track_stock) !== 1);
    if (withoutStock.length > 0) {
      throw new CatalogV2Error(
        422,
        `Le suivi lots/séries exige le suivi de stock : ${withoutStock.map(sku => sku.code).join(', ')}.`,
        'TRACKING_REQUIRES_STOCK'
      );
    }
  }

  const now = new Date().toISOString();
  const productIds = new Set<string>();
  const tx = db.transaction(() => {
    for (const sku of skus) {
      productIds.add(sku.product_id);
      db.prepare(`
        UPDATE skus SET
          track_lots = COALESCE(?, track_lots),
          track_serials = COALESCE(?, track_serials),
          stock_policy = COALESCE(?, stock_policy),
          active = COALESCE(?, active),
          is_sellable = COALESCE(?, is_sellable),
          updated_at = ?
        WHERE id = ?
      `).run(
        trackLots ?? null,
        trackSerials ?? null,
        stockPolicy ?? null,
        active ?? null,
        isSellable ?? null,
        now,
        sku.id
      );
    }
  });
  tx();
  for (const productId of productIds) {
    recordCatalogChange(db, 'PRODUCT_MODEL', productId, 'UPSERT', getProductModel(db, productId));
  }
  return {
    count: skus.length,
    sku_ids: skus.map(sku => sku.id),
    fields: {
      track_lots: trackLots ?? null,
      track_serials: trackSerials ?? null,
      stock_policy: stockPolicy ?? null,
      active: active ?? null,
      is_sellable: isSellable ?? null
    }
  };
}

export function updateSku(db: any, id: string, input: any = {}): Row {
  const sku: any = db.prepare('SELECT * FROM skus WHERE id = ?').get(id);
  if (!sku) throw new CatalogV2Error(404, 'SKU introuvable.');
  const now = new Date().toISOString();
  const nonNegativeOrCurrent = (value: any, current: any, label: string) => {
    if (value === undefined || value === null) return Number(current) || 0;
    return nonNegative(value, label);
  };
  const saleTaxProfileId = input.tax_profile_id !== undefined
    ? validateSkuTaxProfile(db, input.tax_profile_id, 'SALE')
    : sku.tax_profile_id;
  const purchaseTaxProfileId = input.purchase_tax_profile_id !== undefined
    ? validateSkuTaxProfile(db, input.purchase_tax_profile_id, 'PURCHASE')
    : sku.purchase_tax_profile_id;
  const requestedPolicy = input.stock_policy !== undefined && input.stock_policy !== null
    ? String(input.stock_policy).toUpperCase()
    : String(sku.stock_policy);
  if (requestedPolicy !== 'ALLOW_NEGATIVE' && requestedPolicy !== 'BLOCK') {
    throw new CatalogV2Error(400, 'stock_policy doit être ALLOW_NEGATIVE ou BLOCK.', 'INVALID_STOCK_POLICY');
  }
  const code = input.code !== undefined && input.code !== null ? text(input.code) : String(sku.code);
  if (!code) throw new CatalogV2Error(400, 'Le code SKU est obligatoire.');
  const trackStock = input.track_stock !== undefined
    ? (input.track_stock === false || input.track_stock === 0 ? 0 : 1)
    : Number(sku.track_stock);
  // A non-stock SKU cannot require a lot or a serial; the flags fall with it.
  const trackLots = trackStock === 1
    ? (input.track_lots !== undefined
      ? (input.track_lots === true || input.track_lots === 1 ? 1 : 0)
      : (Number(sku.track_lots) === 1 ? 1 : 0))
    : 0;
  const trackSerials = trackStock === 1
    ? (input.track_serials !== undefined
      ? (input.track_serials === true || input.track_serials === 1 ? 1 : 0)
      : (Number(sku.track_serials) === 1 ? 1 : 0))
    : 0;
  const warrantyMonths = input.warranty_months !== undefined
    ? Math.max(0, Math.min(120, Math.round(Number(input.warranty_months) || 0)))
    : (Number(sku.warranty_months) || 0);
  try {
    db.prepare(`
      UPDATE skus SET
        code = ?, name = ?, variant_label = ?, base_uom = ?, quantity_precision = ?, allow_decimal_qty = ?,
        tax_profile_id = ?, purchase_tax_profile_id = ?, container_type_id = ?,
        track_stock = ?, is_sellable = ?, stock_policy = ?, track_lots = ?,
        track_serials = ?, warranty_months = ?,
        min_stock = ?, retail_price = ?, wholesale_price = ?, cost_reference = ?,
        image_url = ?, active = ?, updated_at = ?
      WHERE id = ?
    `).run(
      code,
      input.name !== undefined && input.name !== null ? text(input.name) || sku.name : sku.name,
      input.variant_label !== undefined ? (input.variant_label === null ? null : text(input.variant_label) || null) : sku.variant_label,
      input.base_uom !== undefined && input.base_uom !== null ? text(input.base_uom) || sku.base_uom : sku.base_uom,
      input.quantity_precision !== undefined
        ? Math.max(0, Math.min(6, Number(input.quantity_precision) || 0))
        : sku.quantity_precision,
      input.allow_decimal_qty !== undefined
        ? normalizeAllowDecimalQty(input.allow_decimal_qty)
        : (sku.allow_decimal_qty ?? null),
      saleTaxProfileId,
      purchaseTaxProfileId,
      input.container_type_id !== undefined ? input.container_type_id : sku.container_type_id,
      trackStock,
      input.is_sellable !== undefined ? (input.is_sellable === false || input.is_sellable === 0 ? 0 : 1) : sku.is_sellable,
      requestedPolicy,
      trackLots,
      trackSerials,
      warrantyMonths,
      nonNegativeOrCurrent(input.min_stock, sku.min_stock, 'min_stock'),
      nonNegativeOrCurrent(input.retail_price, sku.retail_price, 'retail_price'),
      nonNegativeOrCurrent(input.wholesale_price, sku.wholesale_price, 'wholesale_price'),
      nonNegativeOrCurrent(input.cost_reference, sku.cost_reference, 'cost_reference'),
      input.image_url !== undefined ? input.image_url : sku.image_url,
      input.active !== undefined ? (input.active ? 1 : 0) : sku.active,
      now,
      id
    );
  } catch (err: any) {
    if (String(err?.message || '').includes('UNIQUE constraint failed: skus.code')) {
      throw new CatalogV2Error(409, `Le code SKU ${code} existe déjà.`, 'SKU_CODE_EXISTS');
    }
    throw err;
  }
  if (input.identifiers !== undefined) {
    db.prepare('DELETE FROM product_identifiers WHERE sku_id = ?').run(id);
    for (const identifier of Array.isArray(input.identifiers) ? input.identifiers : []) {
      const type = text(identifier.type).toUpperCase();
      const value = text(identifier.value);
      if (!type || !value) throw new CatalogV2Error(400, 'Chaque identifiant doit avoir un type et une valeur.');
      db.prepare(`
        INSERT INTO product_identifiers (id, product_id, sku_id, type, value, is_primary, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(crypto.randomUUID(), sku.product_id, id, type, value, identifier.is_primary ? 1 : 0, now);
    }
  }
  return getSku(db, id);
}

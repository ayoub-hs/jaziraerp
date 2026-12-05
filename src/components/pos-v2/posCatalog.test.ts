import { describe, expect, it } from 'vitest';
import {
  applySaleStockToGroups,
  buildPosSearchIndex,
  categoriesOf,
  filterPosGroups,
  findBarcodeMatch,
  findSearchMatch,
  groupCachedSkus,
  normalizePosCatalogue,
  normalizePosCode,
  POS_FAVORITES_CATEGORY
} from './posCatalog.js';
import type { LocalSku } from '../../db/clientDb.js';

const models = [
  {
    id: 'prod-1',
    name: 'Javel',
    category_name: 'Détergents',
    item_type: 'SIMPLE',
    active: 1,
    skus: [{
      id: 'sku-1',
      code: 'SKU-JAVEL',
      name: 'Javel 1L',
      variant_label: '1L',
      base_uom: 'pc',
      retail_price: 2.4,
      wholesale_price: 2,
      stock_quantity: 10,
      stock_invoice_quantity: 5,
      stock_libre_quantity: 3,
      is_sellable: 1,
      track_stock: 1,
      active: 1,
      uoms: [
        { id: 'uom-base', uom: 'pc', factor_to_base: 1, use_for_sale: 1 },
        { id: 'uom-12', uom: 'Carton de 12', factor_to_base: 12, use_for_sale: 1, retail_price_override: 26 }
      ],
      barcodes: [
        { barcode: '619100000001', sku_uom_id: 'uom-base', is_primary: 1 },
        { barcode: '619100000001-12', sku_uom_id: 'uom-12', is_primary: 0 }
      ]
    }]
  },
  {
    id: 'prod-2',
    name: 'Savon',
    category_name: 'Hygiène',
    item_type: 'SIMPLE',
    active: 1,
    skus: [{
      id: 'sku-2',
      code: 'SKU-SAVON',
      name: 'Savon 500ml',
      base_uom: 'pc',
      retail_price: 2.5,
      wholesale_price: 2.05,
      stock_quantity: 5,
      is_sellable: 1,
      track_stock: 1,
      active: 1,
      uoms: [{ id: 'uom-2', uom: 'pc', factor_to_base: 1, use_for_sale: 1 }],
      barcodes: [{ barcode: '619100000002', sku_uom_id: 'uom-2', is_primary: 1 }]
    }]
  }
];

describe('posCatalog', () => {
  it('normalises product models, category names and UoM barcodes', () => {
    const groups = normalizePosCatalogue(models);
    expect(groups).toHaveLength(2);
    expect(groups[0].category).toBe('Détergents');
    expect(groups[0].skus[0].uoms).toHaveLength(2);
    expect(groups[0].skus[0].uoms[1].barcodes).toEqual(['619100000001-12']);
    expect(groups[0].skus[0].stock_invoice_quantity).toBe(5);
    expect(groups[0].skus[0].stock_libre_quantity).toBe(3);
    expect(categoriesOf(groups)).toEqual(['Détergents', 'Hygiène']);
  });

  it('ignores malformed product models and flat pre-v2 products', () => {
    expect(normalizePosCatalogue([{ id: 'legacy', name: 'Legacy' }])[0].skus).toEqual([]);
    expect(normalizePosCatalogue([{ name: 'No id' }, null, 'x'])).toEqual([]);
  });

  it('resolves a pack barcode to the pack UoM, not the base UoM', () => {
    const groups = normalizePosCatalogue(models);
    const match = findBarcodeMatch(groups, '619100000001-12');
    expect(match?.sku.id).toBe('sku-1');
    expect(match?.uom.id).toBe('uom-12');
    expect(match?.uom.factor_to_base).toBe(12);
  });

  it('resolves a SKU code and searches by name/category', () => {
    const groups = normalizePosCatalogue(models);
    expect(findBarcodeMatch(groups, 'SKU-JAVEL')?.uom.id).toBe('uom-base');
    expect(filterPosGroups(groups, 'savon').map(group => group.id)).toEqual(['prod-2']);
    expect(filterPosGroups(groups, '', 'Hygiène').map(group => group.id)).toEqual(['prod-2']);
  });

  it('filters favorites by id and ignores the favorites tab during search', () => {
    const groups = normalizePosCatalogue(models);
    const favorites = new Set(['prod-2']);
    expect(filterPosGroups(groups, '', POS_FAVORITES_CATEGORY, favorites).map(group => group.id)).toEqual(['prod-2']);
    expect(filterPosGroups(groups, '', POS_FAVORITES_CATEGORY).map(group => group.id)).toEqual([]);
    expect(filterPosGroups(groups, 'javel', POS_FAVORITES_CATEGORY, favorites).map(group => group.id)).toEqual(['prod-1']);
  });

  it('searches globally even when a category is selected', () => {
    const groups = normalizePosCatalogue(models);
    expect(filterPosGroups(groups, 'javel', 'Hygiène').map(group => group.id)).toEqual(['prod-1']);
    expect(filterPosGroups(groups, 'savon', 'Détergents').map(group => group.id)).toEqual(['prod-2']);
    expect(filterPosGroups(groups, 'savon', 'Hygiène').map(group => group.id)).toEqual(['prod-2']);
  });

  it('adds the single filtered search result on Enter', () => {
    const groups = normalizePosCatalogue(models);
    expect(findSearchMatch(groups, 'savon')?.sku.id).toBe('sku-2');
    expect(findSearchMatch(groups, '619100000001-12')?.uom.id).toBe('uom-12');
    expect(findSearchMatch(groups, 'detergent')).toBeNull();
  });

  it('rebuilds groups from the offline SKU cache including UoMs', () => {
    const cached: LocalSku[] = [{
      id: 'sku-1',
      model_id: 'prod-1',
      product_name: 'Javel',
      category_name: 'Détergents',
      code: 'SKU-JAVEL',
      name: 'Javel 1L',
      variant_label: '1L',
      base_uom: 'pc',
      retail_price: 2.4,
      wholesale_price: 2,
      stock_quantity: 4,
      min_stock: 1,
      stock_policy: 'ALLOW_NEGATIVE',
      track_stock: 1,
      is_sellable: 1,
      active: 1,
      tax_profile_id: 'tp-19',
      uoms: [{ id: 'uom-base', uom: 'pc', factor_to_base: 1, use_for_sale: 1 }],
      barcodes: [{ barcode: '619100000001', sku_uom_id: 'uom-base', is_primary: 1 }]
    }];
    const groups = groupCachedSkus(cached);
    expect(groups[0].skus[0].uoms[0].barcodes).toEqual(['619100000001']);
    expect(findBarcodeMatch(groups, '619100000001')?.sku.id).toBe('sku-1');
  });

  it('builds an exact barcode and SKU-code index once per catalogue', () => {
    const groups = normalizePosCatalogue(models);
    const index = buildPosSearchIndex(groups);
    expect(index.byBarcode.get(normalizePosCode('619100000001-12'))?.uom.id).toBe('uom-12');
    expect(index.bySkuCode.get('skujavel')?.sku.id).toBe('sku-1');
  });

  it('patches the in-memory catalogue from a completed sale split', () => {
    const groups = normalizePosCatalogue([{
      ...models[0],
      skus: [{ ...models[0].skus[0], stock_quantity: 25, stock_invoice_quantity: 5, stock_libre_quantity: 20 }]
    }]);
    const patched = applySaleStockToGroups(groups, [{
      sku_id: 'sku-1',
      invoice_qty_base: 5,
      libre_qty_base: 20
    }]);
    expect(patched[0].skus[0].stock_quantity).toBe(0);
    expect(patched[0].skus[0].stock_invoice_quantity).toBe(0);
    expect(patched[0].skus[0].stock_libre_quantity).toBe(0);
  });
});

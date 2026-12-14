import { describe, expect, it } from 'vitest';
import {
  addQuickAddLine,
  addSkuToCart,
  calculateCartTotals,
  changeLineUom,
  createCartLine,
  findUomConflict,
  recalculateForCustomer,
  serializedUnitOnlyError,
  updateLineDiscount,
  updateLineQuantity,
  updateLineUnitPrice,
  validateSplitTender,
  lineAllowsDecimalQuantity,
  buildTenderPayload
} from './posCart.js';
import type { PosCustomer, PosSku, PosTaxCatalog } from './posTypes.js';

const taxCatalog: PosTaxCatalog = {
  default_sale_tax_profile_id: 'tp-19',
  profiles: [{
    id: 'tp-19',
    code: 'SALE_19',
    label: 'TVA 19%',
    applies_to: 'SALE',
    active: 1,
    components: [{
      id: 'vat-19',
      code: 'TVA_19',
      label: 'TVA 19%',
      kind: 'VAT',
      calc_type: 'PERCENT',
      rate: 19,
      fixed_amount: null,
      base: 'LINE_GROSS',
      price_includes: 1,
      active: 1
    }]
  }]
};

function sku(overrides: Partial<PosSku> = {}): PosSku {
  return {
    id: 'sku-1',
    product_model_id: 'prod-1',
    product_name: 'Javel',
    category_name: 'Détergents',
    code: 'SKU-1',
    name: 'Javel 1L',
    variant_label: '1L',
    base_uom: 'pc',
    retail_price: 2.4,
    wholesale_price: 2,
    stock_quantity: 20,
    min_stock: 2,
    stock_policy: 'ALLOW_NEGATIVE',
    is_sellable: 1,
    track_stock: 1,
    tax_profile_id: 'tp-19',
    container_type_id: 'ct-1',
    item_type: 'SIMPLE',
    active: 1,
    uoms: [
      {
        id: 'uom-base',
        uom: 'pc',
        factor_to_base: 1,
        use_for_sale: 1,
        retail_price_override: null,
        wholesale_price_override: null,
        barcodes: ['619100000001']
      },
      {
        id: 'uom-12',
        uom: 'Carton de 12',
        factor_to_base: 12,
        use_for_sale: 1,
        retail_price_override: 26,
        wholesale_price_override: null,
        barcodes: ['619100000001-12']
      }
    ],
    barcodes: [
      { barcode: '619100000001', sku_uom_id: 'uom-base', is_primary: 1 },
      { barcode: '619100000001-12', sku_uom_id: 'uom-12', is_primary: 0 }
    ],
    ...overrides
  };
}

const reseller: PosCustomer = {
  id: 'cust-1',
  name: 'Grossiste',
  type: 'RESELLER',
  reseller_discount_percent: 15,
  wallet_balance: 100,
  total_debt: 0,
  credit_limit: 1000
};

const retail: PosCustomer = {
  id: 'cust-2',
  name: 'Client',
  type: 'RETAIL',
  wallet_balance: 5,
  total_debt: 0,
  credit_limit: null
};

describe('posCart UoM and pricing', () => {
  it('prices base and pack UoM using shared pricing', () => {
    const product = sku();
    const baseLine = createCartLine(product, product.uoms[0], null);
    const packLine = createCartLine(product, product.uoms[1], null);
    expect(baseLine.unit_price).toBe(2.4);
    expect(baseLine.qty_base).toBe(1);
    expect(packLine.unit_price).toBe(26);
    expect(packLine.qty_base).toBe(12);
  });

  it('keeps different lots as separate lines and preserves the lot on re-add', () => {
    const product = { ...sku(), track_lots: 1 };
    let cart = addSkuToCart([], product, product.uoms[0], null, { lotId: 'lot-1', lotCode: 'A' });
    expect(cart).toHaveLength(1);
    expect(cart[0]).toMatchObject({ lot_id: 'lot-1', lot_code: 'A' });

    cart = addSkuToCart(cart, product, product.uoms[0], null, { lotId: 'lot-1', lotCode: 'A' });
    expect(cart).toHaveLength(1);
    expect(cart[0].quantity).toBe(2);

    cart = addSkuToCart(cart, product, product.uoms[0], null, { lotId: 'lot-2', lotCode: 'B' });
    expect(cart).toHaveLength(2);
    expect(cart[1]).toMatchObject({ lot_id: 'lot-2', lot_code: 'B' });
  });

  it('adds a scanned quantity to a new or existing line without losing the UoM', () => {
    const product = sku();
    let cart = addSkuToCart([], product, product.uoms[1], null, { quantity: 3 });
    expect(cart).toHaveLength(1);
    expect(cart[0].quantity).toBe(3);
    expect(cart[0].qty_base).toBe(36);
    expect(cart[0].uom.id).toBe('uom-12');

    cart = addSkuToCart(cart, product, product.uoms[1], null, { quantity: 2 });
    expect(cart).toHaveLength(1);
    expect(cart[0].quantity).toBe(5);
    expect(cart[0].qty_base).toBe(60);

    // The unit is a separate line, never silently mixed into the pack.
    cart = addSkuToCart(cart, product, product.uoms[0], null, { quantity: 1 });
    expect(cart).toHaveLength(2);
    expect(cart[1].uom.id).toBe('uom-base');
  });

  it('detects a pack/unit conflict without mixing the UoMs', () => {
    const product = sku();
    const cart = addSkuToCart([], product, product.uoms[0], null);
    expect(findUomConflict(cart, product.id, product.uoms[1].id)?.uom.id).toBe('uom-base');
    expect(findUomConflict(cart, product.id, product.uoms[0].id)).toBeNull();
    expect(findUomConflict([], product.id, product.uoms[1].id)).toBeNull();
  });

  it('applies reseller discount and reprices when the customer changes', () => {
    const product = sku();
    let cart = addSkuToCart([], product, product.uoms[0], reseller);
    expect(cart[0].unit_price).toBe(1.7);
    expect(cart[0].price_source).toBe('RESELLER');
    cart = recalculateForCustomer(cart, retail);
    expect(cart[0].unit_price).toBe(2.4);
    expect(cart[0].price_source).toBe('RETAIL');
  });

  it('falls back to wholesale for a reseller when the capability is off', () => {
    const product = sku();
    const cart = addSkuToCart([], product, product.uoms[0], reseller, { resellerEnabled: false });
    expect(cart[0].unit_price).toBe(2);
    expect(cart[0].price_source).toBe('WHOLESALE');

    const repriced = recalculateForCustomer(cart, reseller, false);
    expect(repriced[0].unit_price).toBe(2);
    expect(repriced[0].price_source).toBe('WHOLESALE');
  });

  it('switches a line between base and pack UoM, recalculating base stock', () => {
    const product = sku();
    let cart = addSkuToCart([], product, product.uoms[0], null);
    cart = updateLineQuantity(cart, cart[0].line_id, 2);
    cart = changeLineUom(cart, cart[0].line_id, product.uoms[1], null);
    expect(cart[0].quantity).toBe(2);
    expect(cart[0].qty_base).toBe(24);
    expect(cart[0].unit_price).toBe(26);
  });

  it('keeps a manual price override through a customer change', () => {
    const product = sku();
    let cart = addSkuToCart([], product, product.uoms[0], null);
    cart = updateLineUnitPrice(cart, cart[0].line_id, 1.5);
    cart = recalculateForCustomer(cart, reseller);
    expect(cart[0].unit_price).toBe(1.5);
    expect(cart[0].overridden).toBe(true);
    expect(cart[0].price_source).toBe('MANUAL');
  });

  it('clamps a line discount to the line gross and keeps the total consistent', () => {
    const product = sku();
    let cart = addSkuToCart([], product, product.uoms[1], null);
    cart = updateLineDiscount(cart, cart[0].line_id, 999);
    expect(cart[0].discount_amount).toBe(26);
    const totals = calculateCartTotals(cart, 0, taxCatalog);
    expect(totals.totalTTC).toBe(0);
  });
});

describe('posCart totals', () => {
  it('previews FODEC and VAT separately for a FODEC sale profile', () => {
    const fodecCatalog: PosTaxCatalog = {
      default_sale_tax_profile_id: 'tp-fodec',
      profiles: [{
        id: 'tp-fodec',
        code: 'SALE_FODEC',
        label: 'TVA 19% + FODEC 1%',
        applies_to: 'SALE',
        active: 1,
        components: [
          {
            id: 'fodec-1',
            code: 'FODEC_1',
            label: 'FODEC 1%',
            kind: 'FODEC',
            calc_type: 'PERCENT',
            rate: 1,
            fixed_amount: null,
            base: 'LINE_NET',
            price_includes: 1,
            active: 1
          },
          {
            id: 'vat-19',
            code: 'TVA_19',
            label: 'TVA 19%',
            kind: 'VAT',
            calc_type: 'PERCENT',
            rate: 19,
            fixed_amount: null,
            base: 'LINE_GROSS',
            price_includes: 1,
            active: 1
          }
        ]
      }]
    };
    const product = sku({ tax_profile_id: 'tp-fodec', retail_price: 10 });
    const cart = addSkuToCart([], product, product.uoms[0], null);
    const totals = calculateCartTotals(cart, 0, fodecCatalog);
    expect(totals.totalTTC).toBe(10);
    expect(totals.subtotalHT).toBe(8.320);
    expect(totals.fodecAmount).toBe(0.083);
    expect(totals.tvaAmount).toBe(1.597);
    expect(totals.subtotalHT + totals.fodecAmount + totals.tvaAmount).toBeCloseTo(10, 3);
    expect(totals.tvaRate).toBe(0.19);
  });

  it('extracts VAT from TTC prices and applies a global discount pro rata', () => {
    const product = sku();
    let cart = addSkuToCart([], product, product.uoms[0], null);
    cart = addSkuToCart(cart, product, product.uoms[1], null);
    const totals = calculateCartTotals(cart, 2.6, taxCatalog);
    expect(totals.rawTotalTTC).toBe(28.4);
    expect(totals.totalDiscount).toBe(2.6);
    expect(totals.totalTTC).toBe(25.8);
    expect(totals.subtotalHT + totals.tvaAmount).toBeCloseTo(25.8, 3);
    expect(totals.tvaRate).toBe(0.19);
    expect(totals.taxLines).toHaveLength(2);
  });

  it('taxes quick-add lines with the default sale profile', () => {
    let cart = addQuickAddLine([], 'Livraison', 7);
    cart = addQuickAddLine(cart, 'Article libre', 3);
    const totals = calculateCartTotals(cart, 0, taxCatalog);
    expect(totals.totalTTC).toBe(10);
    expect(totals.subtotalHT).toBe(8.403);
    expect(totals.tvaAmount).toBe(1.597);
  });

  it('returns zero VAT when the tax catalogue is unavailable', () => {
    const product = sku({ tax_profile_id: null });
    const cart = addSkuToCart([], product, product.uoms[0], null);
    const totals = calculateCartTotals(cart, 0, null);
    expect(totals.totalTTC).toBe(2.4);
    expect(totals.tvaAmount).toBe(0);
  });
});

describe('posCart tender validation', () => {
  it('validates exact cash and computes change', () => {
    const result = validateSplitTender(10, { cash: 20 }, null);
    expect(result.valid).toBe(true);
    expect(result.changeDue).toBe(10);
  });

  it('previews the rounded cash change when rounding is enabled', () => {
    const none = validateSplitTender(12.537, { cash: 12.6 }, null);
    expect(none.changeDue).toBe(0.063);
    const rounded = validateSplitTender(12.537, { cash: 12.6 }, null, { cashRoundingMode: 'NEAREST_50' });
    expect(rounded.valid).toBe(true);
    expect(rounded.changeDue).toBe(0.05);
  });

  it('rejects an underpayment and wallet without a customer', () => {
    expect(validateSplitTender(10, { cash: 5 }, null).valid).toBe(false);
    expect(validateSplitTender(10, { wallet: 10 }, null).valid).toBe(false);
  });

  it('rejects wallet above the balance, credit above the limit, and change on credit', () => {
    expect(validateSplitTender(10, { wallet: 10 }, { ...retail, wallet_balance: 2 }).valid).toBe(false);
    expect(validateSplitTender(10, { credit: 10 }, { ...retail, total_debt: 100, credit_limit: 50 }).valid).toBe(false);
    expect(validateSplitTender(10, { credit: 5, cash: 10 }, retail).valid).toBe(false);
  });

  it('splits cash, cheque and wallet without exceeding the total', () => {
    const result = validateSplitTender(100, { cash: 40, check: 30, wallet: 30 }, { ...retail, wallet_balance: 50 });
    expect(result.valid).toBe(true);
    expect(result.changeDue).toBe(0);
  });

  it('splits applied cash from tendered cash for the payload', () => {
    const tender = buildTenderPayload(100, { cash: 150, wallet: 30, check: 20 });
    expect(tender.cashPaid).toBe(50);
    expect(tender.cashTendered).toBe(150);
    expect(tender.wallet).toBe(30);
    expect(tender.check).toBe(20);
  });

  it('requires confirmation above 500 DT change', () => {
    const result = validateSplitTender(10, { cash: 600 }, null);
    expect(result.valid).toBe(false);
    expect(result.requiresHighChangeConfirmation).toBe(true);
    expect(validateSplitTender(10, { cash: 600 }, null, { highChangeConfirmed: true }).valid).toBe(true);
  });
});


describe('serializedUnitOnlyError', () => {
  it('allows one unit and refuses a quantity or UoM mix on a serialized line', () => {
    const phone = sku({ track_serials: 1 });
    expect(serializedUnitOnlyError(phone, 1)).toBeNull();
    expect(serializedUnitOnlyError(phone, 0)).toBeNull();
    expect(serializedUnitOnlyError(phone, 2)).toMatch(/à l’unité/);
    expect(serializedUnitOnlyError(phone, 0.5)).toMatch(/à l’unité/);
    expect(serializedUnitOnlyError(sku({ track_serials: 0 }), 3)).toBeNull();
  });
});

describe('posCart decimal quantity policy (T7)', () => {
  it('refuses fractional updates and adds on piece lines, allows them on kg lines', () => {
    const pcSku = sku();
    const pcLine = createCartLine(pcSku, pcSku.uoms[0], retail);
    const cart = [pcLine];
    expect(lineAllowsDecimalQuantity(pcLine)).toBe(false);
    expect(updateLineQuantity(cart, pcLine.line_id, 0.5)).toEqual(cart);
    expect(updateLineQuantity(cart, pcLine.line_id, 3)[0].quantity).toBe(3);
    expect(addSkuToCart([], pcSku, pcSku.uoms[0], retail, { quantity: 0.5 })).toHaveLength(0);

    const kgUom = { ...pcSku.uoms[0], id: 'uom-kg', uom: 'kg' };
    const kgSku = sku({ base_uom: 'kg', uoms: [kgUom] });
    const kgLine = createCartLine(kgSku, kgUom, retail);
    expect(lineAllowsDecimalQuantity(kgLine)).toBe(true);
    expect(updateLineQuantity([kgLine], kgLine.line_id, 0.333)[0].quantity).toBe(0.333);
  });

  it('honours SKU and UoM overrides in precedence order', () => {
    const loose = sku({ allow_decimal_qty: 1 });
    expect(lineAllowsDecimalQuantity(createCartLine(loose, loose.uoms[0], retail))).toBe(true);

    const strictKg = sku({ base_uom: 'kg', allow_decimal_qty: 0, uoms: [{ ...sku().uoms[0], id: 'uom-kg', uom: 'kg' }] });
    expect(lineAllowsDecimalQuantity(createCartLine(strictKg, strictKg.uoms[0], retail))).toBe(false);

    const overriddenUom = { ...strictKg.uoms[0], allow_decimal_qty: 1 };
    const overriddenLine = createCartLine(strictKg, overriddenUom, retail);
    expect(lineAllowsDecimalQuantity(overriddenLine)).toBe(true);
    expect(updateLineQuantity([overriddenLine], overriddenLine.line_id, 0.5)[0].quantity).toBe(0.5);
  });
});

import { round3 } from './tax.js';

export type PriceTier = 'RETAIL' | 'WHOLESALE' | 'RESELLER';

export interface PricingSku {
  retail_price: number;
  wholesale_price: number;
}

export interface PricingUom {
  factor_to_base: number;
  retail_price_override?: number | null;
  wholesale_price_override?: number | null;
}

export interface ResolvePriceInput {
  sku: PricingSku;
  uom?: PricingUom | null;
  customerType?: PriceTier | null;
  resellerDiscountPercent?: number | null;
  /**
   * When false, a RESELLER customer is priced at the plain WHOLESALE tier and
   * the negotiated discount is ignored. The value is supplied by the caller
   * (server settings or the POS capability snapshot); this module stays pure.
   */
  resellerEnabled?: boolean;
  quantity?: number;
}

export interface ResolvedPrice {
  unitPrice: number;
  source: 'RETAIL' | 'WHOLESALE' | 'RESELLER' | 'RETAIL_UOM_OVERRIDE' | 'WHOLESALE_UOM_OVERRIDE';
}

/**
 * Single pricing rule used by the POS cart, checkout, server sale creation,
 * refunds, orders and the offline cache. Keep this pure and dependency-free so
 * the browser and server cannot drift.
 *
 * Prices are TTC. The selected UoM factor applies before any customer discount.
 * A UoM price override replaces the multiplied base for that tier; a reseller
 * discount still applies to the resulting wholesale pack price.
 */
export function resolvePrice({
  sku,
  uom,
  customerType = 'RETAIL',
  resellerDiscountPercent = 0,
  resellerEnabled = true
}: ResolvePriceInput): ResolvedPrice {
  const tier: PriceTier = customerType || 'RETAIL';
  const factor = Math.max(0.000001, Number(uom?.factor_to_base) || 1);
  const retailBase = Number(sku.retail_price) || 0;
  const wholesaleBase = Number(sku.wholesale_price) || 0;

  if (tier === 'RETAIL') {
    if (uom?.retail_price_override !== null && uom?.retail_price_override !== undefined) {
      return { unitPrice: round3(Number(uom.retail_price_override)), source: 'RETAIL_UOM_OVERRIDE' };
    }
    return { unitPrice: round3(retailBase * factor), source: 'RETAIL' };
  }

  const wholesalePack = uom?.wholesale_price_override !== null && uom?.wholesale_price_override !== undefined
    ? Number(uom.wholesale_price_override)
    : wholesaleBase * factor;

  if (tier === 'RESELLER' && resellerEnabled) {
    const discount = Math.max(0, Math.min(100, Number(resellerDiscountPercent) || 0));
    return {
      unitPrice: round3(wholesalePack * ((100 - discount) / 100)),
      source: 'RESELLER'
    };
  }

  return {
    unitPrice: round3(wholesalePack),
    source: uom?.wholesale_price_override !== null && uom?.wholesale_price_override !== undefined
      ? 'WHOLESALE_UOM_OVERRIDE'
      : 'WHOLESALE'
  };
}

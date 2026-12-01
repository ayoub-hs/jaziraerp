import { describe, expect, it } from 'vitest';
import { resolvePrice } from '../shared/pricing.js';

const sku = { retail_price: 10, wholesale_price: 8 };

describe('resolvePrice', () => {
  it('uses retail and wholesale tiers', () => {
    expect(resolvePrice({ sku, customerType: 'RETAIL' })).toEqual({ unitPrice: 10, source: 'RETAIL' });
    expect(resolvePrice({ sku, customerType: 'WHOLESALE' })).toEqual({ unitPrice: 8, source: 'WHOLESALE' });
  });

  it('applies the reseller discount to the wholesale price', () => {
    expect(resolvePrice({ sku, customerType: 'RESELLER', resellerDiscountPercent: 25 }))
      .toEqual({ unitPrice: 6, source: 'RESELLER' });
  });

  it('multiplies by the UoM factor', () => {
    expect(resolvePrice({ sku, customerType: 'RETAIL', uom: { factor_to_base: 12 } }))
      .toEqual({ unitPrice: 120, source: 'RETAIL' });
    expect(resolvePrice({ sku, customerType: 'WHOLESALE', uom: { factor_to_base: 12 } }))
      .toEqual({ unitPrice: 96, source: 'WHOLESALE' });
  });

  it('uses a UoM override and still applies the reseller discount', () => {
    expect(resolvePrice({
      sku,
      customerType: 'RETAIL',
      uom: { factor_to_base: 12, retail_price_override: 100 }
    })).toEqual({ unitPrice: 100, source: 'RETAIL_UOM_OVERRIDE' });

    expect(resolvePrice({
      sku,
      customerType: 'RESELLER',
      resellerDiscountPercent: 10,
      uom: { factor_to_base: 12, wholesale_price_override: 90 }
    })).toEqual({ unitPrice: 81, source: 'RESELLER' });
  });

  it('falls back to wholesale when reseller is disabled', () => {
    expect(resolvePrice({
      sku,
      customerType: 'RESELLER',
      resellerDiscountPercent: 25,
      resellerEnabled: false
    })).toEqual({ unitPrice: 8, source: 'WHOLESALE' });

    expect(resolvePrice({
      sku,
      customerType: 'WHOLESALE',
      resellerEnabled: false
    })).toEqual({ unitPrice: 8, source: 'WHOLESALE' });
  });
});

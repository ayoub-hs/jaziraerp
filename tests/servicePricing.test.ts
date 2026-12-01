import { describe, expect, it } from 'vitest';
import {
  parseServiceTiers,
  resolveServiceTierPrice,
  serviceFallbackPrice,
  type ServiceTier
} from '../shared/servicePricing.js';

describe('service pricing tiers', () => {
  it('parses and sorts valid tiers', () => {
    const result = parseServiceTiers([
      { service: 'COPY_COLOR', min_qty: 1, max_qty: null, unit_price: 0.4 },
      { service: 'COPY_BW', min_qty: 10, max_qty: null, unit_price: 0.08 },
      { service: 'COPY_BW', min_qty: 1, max_qty: 9, unit_price: 0.1 }
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.tiers.map(tier => `${tier.service}:${tier.min_qty}`)).toEqual([
      'COPY_BW:1',
      'COPY_BW:10',
      'COPY_COLOR:1'
    ]);
  });

  it('rejects overlapping tiers', () => {
    const result = parseServiceTiers([
      { service: 'COPY_BW', min_qty: 1, max_qty: 10, unit_price: 0.1 },
      { service: 'COPY_BW', min_qty: 10, max_qty: null, unit_price: 0.08 }
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/chevauchent/i);
  });

  it('resolves the matching band and falls back to flat settings', () => {
    const tiers: ServiceTier[] = [
      { service: 'COPY_BW', min_qty: 1, max_qty: 9, unit_price: 0.1 },
      { service: 'COPY_BW', min_qty: 10, max_qty: null, unit_price: 0.08 }
    ];
    expect(resolveServiceTierPrice(tiers, 'COPY_BW', 1)).toBe(0.1);
    expect(resolveServiceTierPrice(tiers, 'COPY_BW', 10)).toBe(0.08);
    expect(resolveServiceTierPrice(tiers, 'COPY_COLOR', 1)).toBeNull();
    expect(serviceFallbackPrice({ service_price_copy_bw: '0.120' }, 'COPY_BW')).toBe(0.12);
    expect(serviceFallbackPrice({}, 'COPY_BW')).toBe(0.1);
  });
});

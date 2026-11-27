import { describe, it, expect } from 'vitest';
import { buildOfflineTaxSnapshot, type OfflineTaxProfile } from './offlineTax.js';

const vat = (rate: number, id = `vat-${rate}`): OfflineTaxProfile => ({
  id: `tp-${rate}`,
  code: `SALE_${rate}`,
  label: `TVA ${rate}%`,
  applies_to: 'SALE',
  active: 1,
  components: [{
    id,
    code: `TVA_${rate}`,
    label: `TVA ${rate}%`,
    kind: 'VAT',
    calc_type: 'PERCENT',
    rate,
    fixed_amount: null,
    base: 'LINE_GROSS',
    price_includes: 1,
    in_vat_base: 0,
    active: 1
  }]
});

describe('offline tax snapshot', () => {
  it('extracts HT/TVA from a TTC line and freezes the profile identity', () => {
    const result = buildOfflineTaxSnapshot({
      items: [{ tax_profile_id: 'tp-19', line_total: 10 }],
      profiles: [vat(19)],
      defaultSaleTaxProfileId: 'tp-19',
      date: '2026-11-26'
    });

    expect(result.subtotal_ht).toBe(8.403);
    expect(result.tva_amount).toBe(1.597);
    expect(result.total_ttc).toBe(10);
    expect(result.tva_rate).toBe(0.19);
    expect(result.snapshot.lines[0]).toMatchObject({
      net_total: 10,
      tax_total: 1.597,
      tax_profile_id: 'tp-19',
      tax_profile_code: 'SALE_19'
    });
    expect(result.snapshot.lines[0].tax_breakdown[0]).toMatchObject({
      component_id: 'vat-19',
      kind: 'VAT',
      rate: 19,
      amount: 1.597
    });
  });

  it('keeps the checkout snapshot after the cached profile rate changes', () => {
    const profiles = [vat(19)];
    const snapshot = buildOfflineTaxSnapshot({
      items: [{ line_total: 10 }],
      profiles,
      defaultSaleTaxProfileId: 'tp-19',
      date: '2026-11-26'
    }).snapshot;

    profiles[0] = vat(13);
    expect(snapshot.tva_amount).toBe(1.597);
    expect(snapshot.lines[0].tax_breakdown[0].rate).toBe(19);
  });

  it('prefers the SKU profile over the default profile', () => {
    const result = buildOfflineTaxSnapshot({
      items: [{ tax_profile_id: 'tp-13', line_total: 10 }],
      profiles: [vat(19), vat(13)],
      defaultSaleTaxProfileId: 'tp-19',
      date: '2026-11-26'
    });
    expect(result.tva_amount).toBe(1.150);
    expect(result.snapshot.lines[0].tax_profile_code).toBe('SALE_13');
  });

  it('freezes FODEC and VAT together from a TTC line', () => {
    const profile: OfflineTaxProfile = {
      id: 'tp-fodec',
      code: 'SALE_FODEC',
      label: 'TVA 19 + FODEC 1',
      applies_to: 'SALE',
      active: 1,
      components: [
        {
          id: 'fodec-1', code: 'FODEC_1', label: 'FODEC 1 %', kind: 'FODEC',
          calc_type: 'PERCENT', rate: 1, fixed_amount: null, base: 'LINE_NET',
          price_includes: 1, in_vat_base: 1, active: 1
        },
        {
          id: 'vat-19', code: 'TVA_19', label: 'TVA 19 %', kind: 'VAT',
          calc_type: 'PERCENT', rate: 19, fixed_amount: null, base: 'LINE_GROSS',
          price_includes: 1, in_vat_base: 0, active: 1
        }
      ]
    };
    const result = buildOfflineTaxSnapshot({
      items: [{ tax_profile_id: 'tp-fodec', line_total: 10 }],
      profiles: [profile],
      date: '2026-11-26'
    });
    expect(result.subtotal_ht).toBe(8.320);
    expect(result.fodec_amount).toBe(0.083);
    expect(result.tva_amount).toBe(1.597);
    expect(result.total_ttc).toBe(10);
    expect(result.snapshot.lines[0]).toMatchObject({
      net_total: 10, fodec_amount: 0.083, tva_amount: 1.597, tax_total: 1.680
    });
    expect(result.snapshot.lines[0].tax_breakdown.map(row => row.kind)).toEqual(['FODEC', 'VAT']);
  });
});

import { beforeEach, describe, expect, it } from 'vitest';
import { resetTestDb } from '../../tests/testApp.js';
import { computePurchaseTax } from './taxService.js';

function m(value: unknown): number {
  return Math.round(Number(value) * 1000);
}

describe('purchase FODEC in the VAT base', () => {
  let db: any;
  const day = '2026-11-27';

  beforeEach(() => {
    db = resetTestDb();
    const now = new Date().toISOString();
    const insertComponent = db.prepare(`
      INSERT INTO tax_components (id, code, label, kind, calc_type, rate, fixed_amount, base,
        price_includes, in_vat_base, recoverable, applies_to, verification_status, active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, NULL, ?, 0, ?, ?, 'PURCHASE', 'DRAFT', 1, ?, ?)
    `);
    // The FODEC row is deliberately stored with recoverable = 1 to prove the
    // engine forces every non-VAT purchase tax to remain a cost.
    insertComponent.run('fodec-p', 'FODEC_1', 'FODEC 1 %', 'FODEC', 'PERCENT', 1, 'LINE_NET', 1, 1, now, now);
    insertComponent.run('vat-p', 'TVA_P_19', 'TVA 19 % achat', 'VAT', 'PERCENT', 19, 'LINE_NET', 0, 1, now, now);
    db.prepare(`
      INSERT INTO tax_profiles (id, code, label, applies_to, active, created_at, updated_at)
      VALUES ('purchase-fodec', 'PURCHASE_FODEC', 'Achats FODEC', 'PURCHASE', 1, ?, ?)
    `).run(now, now);
    // Deliberately store VAT first: the engine must still compute VAT on HT + FODEC.
    db.prepare("INSERT INTO tax_profile_components (profile_id, component_id, sort_order) VALUES ('purchase-fodec','vat-p',10)").run();
    db.prepare("INSERT INTO tax_profile_components (profile_id, component_id, sort_order) VALUES ('purchase-fodec','fodec-p',20)").run();
  });

  it('computes VAT on HT + FODEC regardless of the stored component order', () => {
    const result = computePurchaseTax(
      db,
      [{ id: 'line-1', quantity: 1, unit_cost: 100, line_total: 100 }],
      day,
      'purchase-fodec'
    );

    expect(m(result.subtotal_ht)).toBe(100000);
    expect(m(result.tva_amount)).toBe(19190); // (100.000 + 1.000) × 19 %
    expect(m(result.other_tax_amount)).toBe(1000);
    expect(m(result.total_ttc)).toBe(120190);

    const fodec = result.tax_breakdown.find(component => component.kind === 'FODEC') as any;
    const vat = result.tax_breakdown.find(component => component.kind === 'VAT') as any;
    expect(m(fodec.base)).toBe(100000);
    expect(m(vat.base)).toBe(101000);

    // Only VAT is deductible. FODEC stays a cost even with the bad flag above.
    expect(m(result.recoverable_tax_amount)).toBe(19190);
    expect(m(result.non_recoverable_tax_amount)).toBe(1000);
  });
});

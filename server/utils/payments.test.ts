import { describe, it, expect } from 'vitest';
import { validateSalePayment } from './payments.js';

describe('validateSalePayment (shared online + sync validation)', () => {
  it('accepts exact tender and computes zero change', () => {
    const r = validateSalePayment({ total_ttc: 30, subtotal: 30, cash_paid: 30, cash_tendered: 30 });
    expect(r.ok).toBe(true);
    expect(r.change_given).toBe(0);
  });

  it('accepts the 25 % public-entity VAT retention as a non-cash tender', () => {
    const r = validateSalePayment({
      total_ttc: 1000,
      subtotal: 1000,
      cash_paid: 960.084,
      cash_tendered: 960.084,
      vat_retention_paid: 39.916
    });
    expect(r.ok).toBe(true);
    expect(r.vat_retention_paid).toBe(39.916);
    expect(r.change_given).toBe(0);
  });

  it('accepts over-tender and computes change server-side', () => {
    const r = validateSalePayment({ total_ttc: 30, subtotal: 30, cash_paid: 30, cash_tendered: 50 });
    expect(r.ok).toBe(true);
    expect(r.change_given).toBe(20);
    expect(r.cash_rounding_amount).toBe(0);
  });

  it('rounds only the cash change and records the internal difference', () => {
    const none = validateSalePayment({
      total_ttc: 12.537,
      subtotal: 12.537,
      cash_paid: 12.537,
      cash_tendered: 12.6
    });
    expect(none.change_given).toBe(0.063);
    expect(none.cash_rounding_amount).toBe(0);

    const nearest = validateSalePayment({
      total_ttc: 12.537,
      subtotal: 12.537,
      cash_paid: 12.537,
      cash_tendered: 12.6,
      cash_rounding_mode: 'NEAREST_50'
    });
    expect(nearest.change_given).toBe(0.05);
    expect(nearest.cash_rounding_amount).toBe(-0.013);

    const up = validateSalePayment({
      total_ttc: 10,
      subtotal: 10,
      cash_paid: 10,
      cash_tendered: 10.001,
      cash_rounding_mode: 'UP_100'
    });
    expect(up.change_given).toBe(0.1);
    expect(up.cash_rounding_amount).toBe(0.099);

    const exact = validateSalePayment({
      total_ttc: 10,
      subtotal: 10,
      cash_paid: 10,
      cash_tendered: 10,
      cash_rounding_mode: 'NEAREST_50'
    });
    expect(exact.change_given).toBe(0);
    expect(exact.cash_rounding_amount).toBe(0);
  });

  it('defaults absent cash_tendered to exact tender', () => {
    const r = validateSalePayment({ total_ttc: 10, subtotal: 10, cash_paid: 10 });
    expect(r.ok).toBe(true);
    expect(r.cash_tendered).toBe(10);
    expect(r.change_given).toBe(0);
  });

  it('rejects non-finite and negative amounts', () => {
    expect(validateSalePayment({ total_ttc: 10, subtotal: 10, cash_paid: NaN }).ok).toBe(false);
    expect(validateSalePayment({ total_ttc: 10, subtotal: 10, cash_paid: 11, wallet_paid: -1, cash_tendered: 11 }).ok).toBe(false);
  });

  it('rejects payment sum mismatch', () => {
    const r = validateSalePayment({ total_ttc: 30, subtotal: 30, cash_paid: 5, cash_tendered: 5 });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/ne correspond pas au total de la vente/);
  });

  it('rejects cash_tendered below cash_paid', () => {
    const r = validateSalePayment({ total_ttc: 30, subtotal: 30, cash_paid: 30, cash_tendered: 20 });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/cash_tendered/);
  });

  it('rejects total_discount outside 0..subtotal', () => {
    expect(validateSalePayment({ total_ttc: 0, subtotal: 10, total_discount: 50, cash_paid: 0 }).ok).toBe(false);
    expect(validateSalePayment({ total_ttc: 10, subtotal: 10, total_discount: -1, cash_paid: 10 }).ok).toBe(false);
  });

  it('accepts split payments with traite and virement (transfer)', () => {
    const r = validateSalePayment({
      total_ttc: 100,
      subtotal: 100,
      cash_paid: 20,
      cash_tendered: 20,
      traite_paid: 50,
      transfer_paid: 30
    });
    expect(r.ok).toBe(true);
    expect(r.traite_paid).toBe(50);
    expect(r.transfer_paid).toBe(30);
    expect(r.cash_paid).toBe(20);
    expect(r.change_given).toBe(0);
  });
});

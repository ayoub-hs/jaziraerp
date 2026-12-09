import { describe, expect, it } from 'vitest';
import { normalizeCashRoundingMode, roundCashChange } from '../shared/cashRounding.js';

describe('cash rounding', () => {
  it('keeps the exact change in NONE mode', () => {
    expect(roundCashChange(0.063, 'NONE')).toEqual({ rounded: 0.063, amount: 0 });
    expect(roundCashChange(0, 'NONE')).toEqual({ rounded: 0, amount: 0 });
  });

  it('rounds the change to the nearest 0.050 DT', () => {
    expect(roundCashChange(0.063, 'NEAREST_50')).toEqual({ rounded: 0.05, amount: -0.013 });
    expect(roundCashChange(0.027, 'NEAREST_50')).toEqual({ rounded: 0.05, amount: 0.023 });
    expect(roundCashChange(0.025, 'NEAREST_50')).toEqual({ rounded: 0.05, amount: 0.025 });
    expect(roundCashChange(0.024, 'NEAREST_50')).toEqual({ rounded: 0, amount: -0.024 });
  });

  it('rounds to the nearest 0.100 DT or always up', () => {
    expect(roundCashChange(0.063, 'NEAREST_100')).toEqual({ rounded: 0.1, amount: 0.037 });
    expect(roundCashChange(0.049, 'NEAREST_100')).toEqual({ rounded: 0, amount: -0.049 });
    expect(roundCashChange(0.001, 'UP_100')).toEqual({ rounded: 0.1, amount: 0.099 });
    expect(roundCashChange(0.1, 'UP_100')).toEqual({ rounded: 0.1, amount: 0 });
  });

  it('normalizes unknown modes to NONE', () => {
    expect(normalizeCashRoundingMode('nearest_50')).toBe('NEAREST_50');
    expect(normalizeCashRoundingMode('bogus')).toBe('NONE');
    expect(normalizeCashRoundingMode(null)).toBe('NONE');
  });
});

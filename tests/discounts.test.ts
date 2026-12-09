import { describe, expect, it } from 'vitest';
import { percentToTnd } from '../shared/discounts.js';

describe('percentToTnd', () => {
  it('converts a percentage to a 3-decimal TND amount', () => {
    expect(percentToTnd(12.5, 10)).toBe(1.25);
    expect(percentToTnd(12.5, 33.333)).toBe(4.167);
    expect(percentToTnd(4.4, 10)).toBe(0.44);
  });

  it('clamps the percent and the result to the base', () => {
    expect(percentToTnd(10, -5)).toBe(0);
    expect(percentToTnd(10, 150)).toBe(10);
    expect(percentToTnd(-4, 50)).toBe(0);
    expect(percentToTnd(0, 50)).toBe(0);
  });

  it('uses half-millime-stable rounding', () => {
    expect(percentToTnd(1801.944, 100)).toBe(1801.944);
    expect(percentToTnd(3.8835, 100)).toBe(3.884);
  });
});

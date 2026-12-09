import { round3 } from './tax.js';

/**
 * Converts a percentage discount to the TND amount stored on the sale.
 *
 * The stored truth is always TND; the percent is only an input helper. The
 * base is the line/cart TTC before the discount, and the result is clamped to
 * the base so a bad percent can never create a negative line.
 */
export function percentToTnd(base: number, percent: number): number {
  const safeBase = Math.max(0, round3(Number(base) || 0));
  const safePercent = Math.max(0, Math.min(100, Number(percent) || 0));
  return Math.min(safeBase, Math.max(0, round3(safeBase * safePercent / 100)));
}

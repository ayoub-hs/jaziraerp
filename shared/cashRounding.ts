import { round3 } from './tax.js';

export const CASH_ROUNDING_MODES = ['NONE', 'NEAREST_100', 'NEAREST_50', 'UP_100'] as const;
export type CashRoundingMode = (typeof CASH_ROUNDING_MODES)[number];

export function normalizeCashRoundingMode(value: unknown): CashRoundingMode {
  const normalized = String(value ?? '').trim().toUpperCase();
  return (CASH_ROUNDING_MODES as readonly string[]).includes(normalized)
    ? (normalized as CashRoundingMode)
    : 'NONE';
}

export interface CashRoundingResult {
  /** The cash change actually given/returned. */
  rounded: number;
  /** rounded - exact; positive means the customer received more change. */
  amount: number;
}

/**
 * Rounds only the cash change. The sale total, VAT, timbre and non-cash tenders
 * stay exact; `amount` is the internal drawer adjustment (never a price line).
 */
export function roundCashChange(change: number, mode: CashRoundingMode): CashRoundingResult {
  const exact = round3(Math.max(0, Number(change) || 0));
  let rounded = exact;
  if (mode === 'NEAREST_100') {
    rounded = round3(Math.round(exact * 10 + 1e-9) / 10);
  } else if (mode === 'NEAREST_50') {
    rounded = round3(Math.round(exact * 20 + 1e-9) / 20);
  } else if (mode === 'UP_100') {
    rounded = round3(Math.ceil(exact * 10 - 1e-9) / 10);
  }
  return { rounded, amount: round3(rounded - exact) };
}

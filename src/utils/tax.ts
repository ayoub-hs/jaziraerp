import { roundMoney } from './formatters.js';

export interface TaxBreakdown {
  subtotalHT: number;
  tvaRate: number;
  tvaAmount: number;
  totalTTC: number;
}

/**
 * Calculates tax breakdown from amount (default 19% TVA).
 * When tvaRate === 0: subtotalHT = totalTTC and tvaAmount = 0.
 */
export function calculateTaxBreakdown(totalTTC: number, tvaRate: number = 0.19): TaxBreakdown {
  const roundedTTC = roundMoney(totalTTC);
  if (tvaRate === 0) {
    return {
      subtotalHT: roundedTTC,
      tvaRate: 0,
      tvaAmount: 0,
      totalTTC: roundedTTC
    };
  }
  const subtotalHT = roundMoney(roundedTTC / (1 + tvaRate));
  const tvaAmount = roundMoney(roundedTTC - subtotalHT);

  return {
    subtotalHT,
    tvaRate,
    tvaAmount,
    totalTTC: roundedTTC
  };
}

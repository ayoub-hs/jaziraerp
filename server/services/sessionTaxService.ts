import { round3 } from '../utils/money.js';

export interface SessionTaxSummary {
  subtotal_ht: number;
  tva_amount: number;
  total_ttc: number;
  rates: Array<{ rate: number; base: number; amount: number }>;
}

function parseTaxComponents(raw: unknown): any[] {
  if (typeof raw !== 'string' || raw.trim() === '') return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Aggregates the frozen tax breakdown of a session's sales and refunds. Z/VAT
 * reports must never recompute tax from a hardcoded rate.
 */
export function calculateSessionTaxSummary(db: any, sessionId: string): SessionTaxSummary {
  const sales = db.prepare(`
    SELECT tax_breakdown_json FROM sales
    WHERE session_id = ? AND status != 'CANCELLED'
  `).all(sessionId) as any[];
  const refunds = db.prepare(`
    SELECT tax_breakdown_json FROM refunds
    WHERE session_id = ?
  `).all(sessionId) as any[];

  const rows = new Map<number, { base: number; amount: number }>();
  const add = (components: any[], sign: 1 | -1) => {
    for (const component of components) {
      if (String(component?.kind) !== 'VAT') continue;
      const rate = Number(component.rate);
      if (!Number.isFinite(rate)) continue;
      const row = rows.get(rate) || { base: 0, amount: 0 };
      row.base = round3(row.base + sign * (Number(component.base) || 0));
      row.amount = round3(row.amount + sign * (Number(component.amount) || 0));
      rows.set(rate, row);
    }
  };

  for (const sale of sales) add(parseTaxComponents(sale.tax_breakdown_json), 1);
  for (const refund of refunds) add(parseTaxComponents(refund.tax_breakdown_json), -1);

  const rates = [...rows.entries()]
    .filter(([, row]) => Math.abs(row.base) > 0.0005 || Math.abs(row.amount) > 0.0005)
    .sort(([a], [b]) => a - b)
    .map(([rate, row]) => ({
      rate,
      base: round3(row.base),
      amount: round3(row.amount)
    }));

  return {
    subtotal_ht: round3(rates.reduce((sum, row) => sum + row.base, 0)),
    tva_amount: round3(rates.reduce((sum, row) => sum + row.amount, 0)),
    total_ttc: round3(rates.reduce((sum, row) => sum + row.base + row.amount, 0)),
    rates
  };
}

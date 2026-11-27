import { round3 } from '../utils/money.js';

export interface SessionTaxSummary {
  subtotal_ht: number;
  fodec_amount: number;
  timbre_amount: number;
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
    SELECT subtotal_ht, fodec_amount, tva_amount, total_ttc, timbre_amount, tax_breakdown_json
    FROM sales WHERE session_id = ? AND status != 'CANCELLED'
  `).all(sessionId) as any[];
  const refunds = db.prepare(`
    SELECT refunded_ht, refunded_fodec, refunded_tva, total_refunded, tax_breakdown_json
    FROM refunds WHERE session_id = ?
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

  // HT/FODEC/VAT/TTC come from the frozen sale and refund columns, not from
  // the VAT rate rows: a VAT rate row's base is HT + FODEC, so deriving HT by
  // summing bases would double-count FODEC (and lose a FODEC-only line).
  const sum = (list: any[], key: string) =>
    round3(list.reduce((total, row) => total + (Number(row[key]) || 0), 0));
  const subtotalHt = round3(sum(sales, 'subtotal_ht') - sum(refunds, 'refunded_ht'));
  const fodecAmount = round3(sum(sales, 'fodec_amount') - sum(refunds, 'refunded_fodec'));
  const tvaAmount = round3(sum(sales, 'tva_amount') - sum(refunds, 'refunded_tva'));
  const totalTtc = round3(sum(sales, 'total_ttc') - sum(refunds, 'total_refunded'));
  const timbreAmount = round3(sum(sales, 'timbre_amount'));

  const rates = [...rows.entries()]
    .filter(([, row]) => Math.abs(row.base) > 0.0005 || Math.abs(row.amount) > 0.0005)
    .sort(([a], [b]) => a - b)
    .map(([rate, row]) => ({
      rate,
      base: round3(row.base),
      amount: round3(row.amount)
    }));

  return {
    subtotal_ht: subtotalHt,
    fodec_amount: fodecAmount,
    timbre_amount: timbreAmount,
    tva_amount: tvaAmount,
    total_ttc: totalTtc,
    rates
  };
}

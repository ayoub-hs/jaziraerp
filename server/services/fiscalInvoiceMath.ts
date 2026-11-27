import { round3 } from '../utils/money.js';

/**
 * Pure partial-invoice allocation.
 *
 * A sale line stores the full line TTC/HT/FODEC/VAT and the fiscal quantities:
 * `invoice_qty` (sale units on stock facturé) and `invoiced_qty` (already
 * invoiced). The denominator is the total sold quantity, because a vente
 * comptoir line may also carry stock libre that must never enter the invoice.
 *
 * Amounts are allocated cumulatively: the target at `already + qty` minus the
 * already-invoiced amount. A final partial invoice therefore lands exactly on
 * the full fiscal share with no cumulative millime drift.
 */
export interface FrozenFiscalSaleLine {
  quantity: number;
  invoice_qty: number;
  invoiced_qty: number;
  invoice_qty_returned?: number;
  invoiced_qty_returned?: number;
  invoice_qty_base: number;
  unit_price: number;
  discount_allocated: number;
  net_total: number;
  fodec_amount: number;
  tva_amount: number;
  tax_breakdown_json?: string | null;
}

export interface PriorInvoiceSlice {
  quantity: number;
  qty_base: number;
  discount_allocated: number;
  line_ttc: number;
  line_ht: number;
  fodec_amount: number;
  tva_amount: number;
}

export interface InvoiceLineSlice {
  quantity: number;
  qty_base: number;
  unit_price: number;
  discount_allocated: number;
  line_ttc: number;
  line_ht: number;
  fodec_amount: number;
  tva_amount: number;
  tax_rate: number | null;
  tax_breakdown_json: string;
}

export class FiscalInvoiceMathError extends Error {
  code: string;
  constructor(message: string, code = 'INVOICE_SPLIT_INVALID') {
    super(message);
    this.name = 'FiscalInvoiceMathError';
    this.code = code;
  }
}

function cumulative(target: number, previous: number): number {
  return Math.max(0, round3(target - previous));
}

function vatRateFromBreakdown(raw: string | null | undefined): number | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const vat = parsed.filter((component: any) => component?.kind === 'VAT');
    if (vat.length !== 1) return null;
    const rate = Number(vat[0].rate);
    return Number.isFinite(rate) ? rate : null;
  } catch {
    return null;
  }
}

export function remainingInvoiceableQty(line: FrozenFiscalSaleLine): number {
  const returnedUninvoiced = Math.max(
    0,
    (Number(line.invoice_qty_returned) || 0) - (Number(line.invoiced_qty_returned) || 0)
  );
  return Math.max(0, round3(Number(line.invoice_qty) - Number(line.invoiced_qty) - returnedUninvoiced));
}

export function splitLineForInvoice(
  line: FrozenFiscalSaleLine,
  quantity: number,
  prior: PriorInvoiceSlice | null = null
): InvoiceLineSlice {
  const totalQty = Number(line.quantity);
  const invoiceQty = Number(line.invoice_qty);
  const returnedUninvoiced = Math.max(
    0,
    (Number(line.invoice_qty_returned) || 0) - (Number(line.invoiced_qty_returned) || 0)
  );
  const alreadyInvoiced = prior ? Number(prior.quantity) || 0 : Number(line.invoiced_qty) || 0;
  const qty = round3(Number(quantity));
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new FiscalInvoiceMathError('La quantité à facturer doit être strictement positive.');
  }
  if (!(totalQty > 0) || !(invoiceQty > 0)) {
    throw new FiscalInvoiceMathError('Cette ligne ne porte aucune quantité facturable (stock facturé).', 'NO_INVOICE_QTY');
  }
  if (qty > invoiceQty - alreadyInvoiced - returnedUninvoiced + 0.0005) {
    throw new FiscalInvoiceMathError(
      `Quantité à facturer supérieure au restant (${round3(invoiceQty - alreadyInvoiced - returnedUninvoiced)}).`,
      'INVOICE_QTY_EXCEEDED'
    );
  }

  const previousQty = prior ? Number(prior.quantity) || 0 : Number(line.invoiced_qty) || 0;
  const previousBase = prior ? Number(prior.qty_base) || 0 : round3(
    invoiceQty > 0 ? (Number(line.invoice_qty_base) || 0) * (previousQty / invoiceQty) : 0
  );
  const previousDiscount = prior ? Number(prior.discount_allocated) || 0 : 0;
  const previousTtc = prior ? Number(prior.line_ttc) || 0 : 0;
  const previousFodec = prior ? Number(prior.fodec_amount) || 0 : 0;
  const previousTva = prior ? Number(prior.tva_amount) || 0 : 0;

  const ratioNow = (previousQty + qty) / totalQty;

  const targetTtc = round3((Number(line.net_total) || 0) * ratioNow);
  const targetBase = round3((Number(line.invoice_qty_base) || 0) * ((previousQty + qty) / invoiceQty));
  const targetDiscount = round3((Number(line.discount_allocated) || 0) * ratioNow);
  const targetFodec = round3((Number(line.fodec_amount) || 0) * ratioNow);
  const targetTva = round3((Number(line.tva_amount) || 0) * ratioNow);

  const lineTtc = cumulative(targetTtc, previousTtc);
  const qtyBase = cumulative(targetBase, previousBase);
  const discountAllocated = cumulative(targetDiscount, previousDiscount);
  const fodecAmount = cumulative(targetFodec, previousFodec);
  const tvaAmount = cumulative(targetTva, previousTva);
  // The rounded HT is the remainder so HT + FODEC + VAT stays exactly on TTC.
  const lineHt = round3(Math.max(0, lineTtc - fodecAmount - tvaAmount));

  const rate = vatRateFromBreakdown(line.tax_breakdown_json)
    ?? (tvaAmount > 0 && lineTtc - tvaAmount > 0
      ? round3((tvaAmount / (lineTtc - tvaAmount)) * 100)
      : null);

  const breakdown: Array<{ kind: string; amount: number; rate: number | null; base: number }> = [];
  if (fodecAmount > 0) breakdown.push({ kind: 'FODEC', amount: fodecAmount, rate: null, base: lineHt });
  if (tvaAmount > 0) {
    breakdown.push({
      kind: 'VAT',
      amount: tvaAmount,
      rate: rate ?? null,
      base: round3(lineHt + fodecAmount)
    });
  }

  return {
    quantity: qty,
    qty_base: qtyBase,
    unit_price: round3(Number(line.unit_price) || 0),
    discount_allocated: discountAllocated,
    line_ttc: lineTtc,
    line_ht: lineHt,
    fodec_amount: fodecAmount,
    tva_amount: tvaAmount,
    tax_rate: rate,
    tax_breakdown_json: JSON.stringify(breakdown)
  };
}

/** Rounding helper kept here so callers never re-implement the millime rule. */
export function sliceMillimes(value: number): number {
  return round3(Math.max(0, Number(value) || 0));
}

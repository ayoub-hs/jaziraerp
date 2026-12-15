/**
 * Independent money oracle — v2 verification campaign.
 *
 * This module deliberately does NOT import `server/utils/money.ts`,
 * `shared/tax.ts`, `shared/pricing.ts` or any service. It re-implements the
 * documented rules in integer millimes so a test that compares a document to
 * the oracle is comparing two independent implementations.
 *
 * All public helpers take/return integer millimes (`M`) unless the name ends
 * in `Money` (then a 3-decimal DT number). TND has exactly 1000 millimes.
 */

export const MILLIMES_PER_DINAR = 1000;

/** DT -> integer millimes, same half-away-from-zero rule as the application (T35). */
export function toM(amount: number): number {
  // Independent implementation of the documented symmetric rule. The nudge
  // is relative because Number.EPSILON alone is below one ulp at money
  // magnitudes (a computed 3.8835 can be stored as 3.8834999999999995).
  const scaled = Number(amount) * 1000;
  const nudge = Number.EPSILON * Math.max(1, Math.abs(scaled));
  const rounded = Math.sign(scaled) * Math.round(Math.abs(scaled) + nudge);
  return rounded === 0 ? 0 : rounded;
}

/** Integer millimes -> DT. */
export function fromM(millimes: number): number {
  return Math.round(millimes) / 1000;
}

export function round3(amount: number): number {
  return fromM(toM(amount));
}

/**
 * Round num/den to the nearest integer, halves away from zero (T35), for
 * integer num and positive den.
 */
export function roundDiv(num: number, den: number): number {
  if (den <= 0) throw new Error('roundDiv denominator must be positive');
  const magnitude = Math.floor((Math.abs(num) + den / 2) / den);
  return num < 0 ? -magnitude : magnitude;
}

// ---------------------------------------------------------------------------
// Sale side — prices are TTC, VAT is extracted per line after discount
// allocation.
// ---------------------------------------------------------------------------

/**
 * Splits a document discount across line totals pro rata in whole millimes.
 *
 * Documented rule (`shared/tax.ts` `allocateDiscount`): exact shares are
 * floored; the remaining millimes go one by one to the largest fractional
 * shares (ties resolved by line order); if capacity still blocks a millime it
 * is filled in line order without exceeding a line value. The target is
 * `min(discount, sum(lines))`.
 */
export function allocateDiscount(lineTotalsM: number[], discountM: number): number[] {
  const lines = lineTotalsM.map(value => Math.max(0, Math.round(value)));
  const total = lines.reduce((sum, value) => sum + value, 0);
  const target = Math.min(Math.max(0, Math.round(discountM)), total);

  if (total === 0 || target === 0) return lines.map(() => 0);

  const exact = lines.map(value => (target * value) / total);
  const allocated = exact.map(value => Math.floor(value));
  let remaining = target - allocated.reduce((sum, value) => sum + value, 0);

  const order = exact
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);

  for (const entry of order) {
    if (remaining === 0) break;
    if (allocated[entry.index] < lines[entry.index]) {
      allocated[entry.index] += 1;
      remaining -= 1;
    }
  }
  for (let index = 0; index < allocated.length && remaining > 0; index += 1) {
    const room = lines[index] - allocated[index];
    const take = Math.min(room, remaining);
    allocated[index] += take;
    remaining -= take;
  }

  return allocated;
}

export interface SaleLineInput {
  /** Line total TTC after the line discount (not after the global discount). */
  lineTotal: number;
  /** VAT percentage, e.g. 19, 13, 7, 0. */
  ratePercent: number;
}

export interface SaleLineResult {
  lineTotalM: number;
  discountM: number;
  netM: number;
  taxM: number;
  htM: number;
}

export interface SaleResult {
  lines: SaleLineResult[];
  subtotalHtM: number;
  vatM: number;
  totalTtcM: number;
  discountM: number;
  byRate: Array<{ rate: number; baseM: number; amountM: number }>;
}

/** Extracts one VAT-inclusive amount: HT = TTC / (1 + rate/100), VAT = TTC - HT. */
export function extractVat(grossM: number, ratePercent: number): { netM: number; taxM: number } {
  const rateBp = Math.round(Number(ratePercent) * 100);
  const netM = roundDiv(grossM * 10000, 10000 + rateBp);
  return { netM, taxM: grossM - netM };
}

/**
 * FODEC + VAT extraction from a TTC price:
 * HT = TTC / ((1 + FODEC%) × (1 + VAT%)), FODEC = HT × FODEC%,
 * VAT = TTC − HT − FODEC (the last line absorbs the millime).
 */
export function extractFodecVat(
  grossM: number,
  fodecRatePercent: number,
  vatRatePercent: number
): { netM: number; fodecM: number; taxM: number } {
  const fodecBp = Math.round(Number(fodecRatePercent) * 100);
  const vatBp = Math.round(Number(vatRatePercent) * 100);
  const denominator = (10000 + fodecBp) * (10000 + vatBp);
  const netM = roundDiv(grossM * 100000000, denominator);
  const fodecM = roundDiv(netM * fodecBp, 10000);
  return { netM, fodecM, taxM: grossM - netM - fodecM };
}

export type SaleTimbreMode = 'NONE' | 'STANDARD' | 'LARGE_SURFACE';

export function saleTimbre(grossM: number, mode: SaleTimbreMode | string): number {
  const normalized = String(mode || 'NONE').toUpperCase();
  if (normalized === 'NONE') return 0;
  if (normalized === 'LARGE_SURFACE') {
    if (grossM > 100000) return 2000;
    if (grossM >= 50000) return 1500;
    return 1000;
  }
  return 1000;
}

export function computeSale(lines: SaleLineInput[], globalDiscount = 0): SaleResult {
  const lineM = lines.map(line => toM(line.lineTotal));
  const discountM = toM(globalDiscount);
  const allocations = allocateDiscount(lineM, discountM);
  const rateMap = new Map<number, { baseM: number; amountM: number }>();

  const results = lines.map((line, index) => {
    const gross = lineM[index] - allocations[index];
    const { netM, taxM } = extractVat(gross, line.ratePercent);
    const htM = gross - taxM;
    const bucket = rateMap.get(line.ratePercent) || { baseM: 0, amountM: 0 };
    bucket.baseM += htM;
    bucket.amountM += taxM;
    rateMap.set(line.ratePercent, bucket);
    return {
      lineTotalM: lineM[index],
      discountM: allocations[index],
      netM: gross,
      taxM,
      htM
    };
  });

  const totalTtcM = results.reduce((sum, line) => sum + line.netM, 0);
  const vatM = results.reduce((sum, line) => sum + line.taxM, 0);
  const subtotalHtM = totalTtcM - vatM;

  return {
    lines: results,
    subtotalHtM,
    vatM,
    totalTtcM,
    discountM: allocations.reduce((sum, value) => sum + value, 0),
    // Insertion order mirrors the sale aggregator (first line occurrence).
    byRate: [...rateMap.entries()].map(([rate, bucket]) => ({ rate, ...bucket }))
  };
}

// ---------------------------------------------------------------------------
// Purchase side — costs are HT, VAT is added; non-recoverable tax is landed.
// ---------------------------------------------------------------------------

export interface PurchaseLineInput {
  lineTotalHt: number;
  ratePercent: number;
  recoverable: boolean;
}

export interface PurchaseResult {
  lines: Array<{
    htM: number;
    taxM: number;
    recoverableM: number;
    nonRecoverableM: number;
    landedCostM: number;
  }>;
  subtotalHtM: number;
  taxM: number;
  recoverableM: number;
  nonRecoverableM: number;
  timbreM: number;
  payableM: number;
  stockValueGainM: number;
}

/**
 * Payable = sum(HT + tax) + fixed document tax (timbre).
 * Stock value gained = HT + non-recoverable line tax; timbre is never landed.
 */
export function computePurchase(
  lines: PurchaseLineInput[],
  timbre = 0
): PurchaseResult {
  const results = lines.map(line => {
    const htM = toM(line.lineTotalHt);
    const taxM = roundDiv(htM * Math.round(line.ratePercent * 100), 10000);
    const nonRecoverableM = line.recoverable ? 0 : taxM;
    return {
      htM,
      taxM,
      recoverableM: taxM - nonRecoverableM,
      nonRecoverableM,
      landedCostM: htM + nonRecoverableM
    };
  });

  const subtotalHtM = results.reduce((sum, line) => sum + line.htM, 0);
  const taxM = results.reduce((sum, line) => sum + line.taxM, 0);
  const recoverableM = results.reduce((sum, line) => sum + line.recoverableM, 0);
  const nonRecoverableM = taxM - recoverableM;
  const timbreM = toM(timbre);

  return {
    lines: results,
    subtotalHtM,
    taxM,
    recoverableM,
    nonRecoverableM,
    timbreM,
    payableM: subtotalHtM + taxM + timbreM,
    stockValueGainM: subtotalHtM + nonRecoverableM
  };
}

// ---------------------------------------------------------------------------
// Weighted-average stock ledger.
// ---------------------------------------------------------------------------

export interface StockState {
  qtyM: number;
  valueM: number;
}

export function receiveStock(
  state: StockState,
  inQty: number,
  inUnitCost: number
): StockState & { moveValueM: number } {
  const qtyM = toM(inQty);
  const unitM = toM(inUnitCost);
  const moveValueM = roundDiv(qtyM * unitM, MILLIMES_PER_DINAR);
  return {
    qtyM: state.qtyM + qtyM,
    valueM: roundDiv(state.valueM + moveValueM, 1),
    moveValueM
  };
}

/** Outbound uses the current average when stock is positive, else the given cost. */
export function issueStock(
  state: StockState,
  outQty: number,
  fallbackUnitCost = 0
): StockState & { unitCostM: number; moveValueM: number } {
  const qtyM = toM(outQty);
  const unitCostM = state.qtyM > 0
    ? roundDiv(state.valueM * MILLIMES_PER_DINAR, state.qtyM)
    : toM(fallbackUnitCost);
  const moveValueM = roundDiv(qtyM * unitCostM, MILLIMES_PER_DINAR);
  const qtyAfter = state.qtyM - qtyM;
  const valueAfter = roundDiv(state.valueM - moveValueM, 1);
  return {
    qtyM: qtyAfter === 0 ? 0 : qtyAfter,
    valueM: qtyAfter === 0 ? 0 : valueAfter,
    unitCostM,
    moveValueM
  };
}

export function averageUnitCost(state: StockState): number {
  if (state.qtyM <= 0) return 0;
  return roundDiv(state.valueM * MILLIMES_PER_DINAR, state.qtyM);
}

// ---------------------------------------------------------------------------
// UoM and customer price resolution.
// ---------------------------------------------------------------------------

export function baseQuantity(qty: number, factorToBase: number): number {
  return round3(qty * factorToBase);
}

export interface PriceInput {
  retail: number;
  wholesale: number;
  factorToBase?: number;
  retailOverride?: number | null;
  wholesaleOverride?: number | null;
  customerType?: 'RETAIL' | 'WHOLESALE' | 'RESELLER';
  resellerDiscountPercent?: number;
}

export function resolvePriceM(input: PriceInput): number {
  const factor = Math.max(0.000001, Number(input.factorToBase) || 1);
  const tier = input.customerType || 'RETAIL';
  const retailM = toM(input.retail);
  const wholesaleM = toM(input.wholesale);

  if (tier === 'RETAIL') {
    if (input.retailOverride !== null && input.retailOverride !== undefined) {
      return toM(input.retailOverride);
    }
    return Math.round(retailM * factor);
  }

  const wholesalePackM =
    input.wholesaleOverride !== null && input.wholesaleOverride !== undefined
      ? toM(input.wholesaleOverride)
      : Math.round(wholesaleM * factor);

  if (tier === 'RESELLER') {
    const discount = Math.max(0, Math.min(100, Number(input.resellerDiscountPercent) || 0));
    return Math.round(wholesalePackM * ((100 - discount) / 100));
  }

  return wholesalePackM;
}

// ---------------------------------------------------------------------------
// Refund proportionality and cash cap.
// ---------------------------------------------------------------------------

/**
 * One refund line amount.
 * A final refund of the remaining quantity lands exactly on net - already.
 * Otherwise the amount is `net / soldQty * refundQty`, rounded to a millime and
 * capped at what is left.
 */
export function refundLineAmount(
  netTotalM: number,
  soldQty: number,
  alreadyRefundedM: number,
  refundQty: number,
  availableQty: number
): number {
  let amountM: number;
  if (toM(refundQty) === toM(availableQty)) {
    amountM = Math.max(0, netTotalM - alreadyRefundedM);
  } else {
    const effectiveUnitM = netTotalM / soldQty;
    amountM = Math.round(effectiveUnitM * refundQty);
    amountM = Math.min(amountM, Math.max(0, netTotalM - alreadyRefundedM));
  }
  if (alreadyRefundedM + amountM > netTotalM) {
    amountM = Math.max(0, netTotalM - alreadyRefundedM);
  }
  return amountM;
}

/**
 * Freezes a refund's tax the way `computeRefundTax` does: each frozen
 * component is multiplied by amount/net, rounded per component.
 */
export function refundTaxM(
  amountM: number,
  netTotalM: number,
  components: Array<{ ratePercent: number; amountM: number }>
): { htM: number; taxM: number; components: Array<{ ratePercent: number; amountM: number }> } {
  const ratio = netTotalM > 0 ? amountM / netTotalM : 0;
  const scaled = components.map(component => ({
    ratePercent: component.ratePercent,
    amountM: Math.round(component.amountM * ratio)
  }));
  const taxM = scaled.reduce((sum, component) => sum + component.amountM, 0);
  return { htM: amountM - taxM, taxM, components: scaled };
}

/** Cash refund capacity = cash actually tendered minus prior cash refunds. */
export function cashRefundCapM(cashPaid: number, priorCashRefunded: number): number {
  return Math.max(0, toM(cashPaid) - toM(priorCashRefunded));
}

// ---------------------------------------------------------------------------
// FIFO debt allocation / wallet surplus.
// ---------------------------------------------------------------------------

export interface FifoResult {
  allocations: Array<{ index: number; amountM: number }>;
  allocatedM: number;
  surplusM: number;
}

/** Oldest ticket first; surplus is the part that cannot be allocated. */
export function allocateFifo(amount: number, ticketRemaining: number[]): FifoResult {
  let remaining = toM(amount);
  const allocations: Array<{ index: number; amountM: number }> = [];
  for (let index = 0; index < ticketRemaining.length && remaining > 0; index += 1) {
    const open = Math.max(0, toM(ticketRemaining[index]));
    const take = Math.min(remaining, open);
    if (take > 0) {
      allocations.push({ index, amountM: take });
      remaining -= take;
    }
  }
  return {
    allocations,
    allocatedM: toM(amount) - remaining,
    surplusM: remaining
  };
}

// ---------------------------------------------------------------------------
// Register cash and Z.
// ---------------------------------------------------------------------------

export interface RegisterCashInput {
  openingCash: number;
  cashSales: number;
  cashRefunds: number;
  cashIn: number;
  cashOut: number;
}

export function expectedCashM(input: RegisterCashInput): number {
  return toM(input.openingCash) + toM(input.cashSales) - toM(input.cashRefunds) +
    toM(input.cashIn) - toM(input.cashOut);
}

export function varianceM(countedCash: number, expectedCash: number): number {
  return toM(countedCash) - toM(expectedCash);
}

export interface BreakdownComponent {
  kind: string;
  ratePercent: number | null;
  baseM: number;
  amountM: number;
}

/** Z/VAT aggregation from frozen sale/refund breakdowns. */
export function aggregateTaxBreakdowns(
  sales: BreakdownComponent[][],
  refunds: BreakdownComponent[][] = []
): { subtotalHtM: number; vatM: number; totalTtcM: number; byRate: Array<{ rate: number; baseM: number; amountM: number }> } {
  const rates = new Map<number, { baseM: number; amountM: number }>();
  const add = (rows: BreakdownComponent[], sign: 1 | -1) => {
    for (const row of rows) {
      if (row.kind !== 'VAT' || row.ratePercent === null) continue;
      const current = rates.get(row.ratePercent) || { baseM: 0, amountM: 0 };
      current.baseM += sign * row.baseM;
      current.amountM += sign * row.amountM;
      rates.set(row.ratePercent, current);
    }
  };
  for (const rows of sales) add(rows, 1);
  for (const rows of refunds) add(rows, -1);

  const byRate = [...rates.entries()]
    .sort(([a], [b]) => a - b)
    .map(([rate, row]) => ({ rate, ...row }));
  return {
    subtotalHtM: byRate.reduce((sum, row) => sum + row.baseM, 0),
    vatM: byRate.reduce((sum, row) => sum + row.amountM, 0),
    totalTtcM: byRate.reduce((sum, row) => sum + row.baseM + row.amountM, 0),
    byRate
  };
}

// ---------------------------------------------------------------------------
// Purchase returns (AVF) — cumulative proportional reversal.
// ---------------------------------------------------------------------------

/**
 * Reversal of one line component for a cumulative returned quantity.
 * `target = round(original * (prevQty + qty) / originalQty)`, then subtract
 * what earlier returns already took; this lands exactly on `original` after the
 * final unit and never exceeds it.
 */
export function purchaseReturnShare(
  originalM: number,
  previousM: number,
  previousQty: number,
  returnedQty: number,
  originalQty: number
): number {
  const targetM = Math.round(
    (originalM * (toM(previousQty) + toM(returnedQty))) / toM(originalQty)
  );
  return Math.max(0, targetM - previousM);
}

/** AVF credit is applied to the purchase's open debt first; excess becomes credit. */
export function returnDebtSplit(totalTtc: number, openDebt: number): {
  debtReducedM: number;
  creditAddedM: number;
} {
  const totalM = toM(totalTtc);
  const debtM = Math.min(totalM, Math.max(0, toM(openDebt)));
  return { debtReducedM: debtM, creditAddedM: totalM - debtM };
}

// ---------------------------------------------------------------------------
// Withholding / TEJ base and RS7 binding.
// ---------------------------------------------------------------------------

/** RS7 acquisitions ≥ 1,000 DT TTC are bound to these operation rates. */
export const RS7_RATES: Readonly<Record<string, number>> = {
  RS7_000001: 1.5,
  RS7_000002: 1,
  RS7_000003: 0.5,
  RS7_000006: 0
};

export function rs7RatePercent(code: string): number | null {
  return Object.prototype.hasOwnProperty.call(RS7_RATES, code) ? RS7_RATES[code] : null;
}

/** TEJ withholding base = TTC minus the fixed document timbre. */
export function withholdingBaseM(totalTtc: number, timbre: number): number {
  return toM(totalTtc) - toM(timbre);
}

export function withholdingAmountM(base: number, ratePercent: number): number {
  return roundDiv(toM(base) * Math.round(ratePercent * 100), 10000);
}

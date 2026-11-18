/**
 * Pure tax math shared by the server and the POS.
 *
 * It has no database, network or Node dependency so the browser can use it for
 * the cart preview and the server can use it for the authoritative sale. All
 * amounts are TND with 3 decimals (millimes).
 */

export type TaxKind =
  | 'VAT'
  | 'FODEC'
  | 'EXCISE'
  | 'TIMBRE'
  | 'WITHHOLDING'
  | 'VAT_RETENTION';

export type TaxCalcType = 'PERCENT' | 'FIXED';
export type TaxBase = 'LINE_NET' | 'LINE_GROSS' | 'DOCUMENT_NET';

export interface TaxComponentLike {
  id: string;
  code: string;
  label: string;
  kind: TaxKind;
  calc_type: TaxCalcType;
  rate: number | null;
  fixed_amount: number | null;
  base: TaxBase;
  price_includes: number;
  in_vat_base?: number;
  active?: number;
  effective_from?: string | null;
  effective_to?: string | null;
}

export interface TaxLineComponentResult {
  component_id: string;
  code: string;
  label: string;
  kind: TaxKind;
  rate: number | null;
  amount: number;
}

export interface TaxLineResult {
  net: number;
  total: number;
  tax_total: number;
  components: TaxLineComponentResult[];
}

export class TaxCalculationError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'TaxCalculationError';
    this.status = status;
  }
}

export function toMillimes(amount: number): number {
  return Math.round((Number(amount) + Number.EPSILON) * 1000);
}

export function round3(amount: number): number {
  return toMillimes(amount) / 1000;
}

function isEffective(component: TaxComponentLike, date: string): boolean {
  if (component.active === 0) return false;
  if (component.effective_from && date < component.effective_from) return false;
  if (component.effective_to && date > component.effective_to) return false;
  return true;
}

/**
 * Splits a document-level discount across lines pro rata, in whole millimes.
 * The returned allocations always sum to `min(discount, sum(lines))` and never
 * exceed a line's value.
 */
export function allocateDiscount(lineTotals: number[], discount: number): number[] {
  const lineM = lineTotals.map(value => Math.max(0, toMillimes(value)));
  const totalM = lineM.reduce((sum, value) => sum + value, 0);
  const requestedM = Math.max(0, toMillimes(discount));
  const targetM = Math.min(requestedM, totalM);

  if (totalM === 0 || targetM === 0) {
    return lineM.map(() => 0);
  }

  const exact = lineM.map(value => (targetM * value) / totalM);
  const allocated = exact.map(value => Math.floor(value));
  let remaining = targetM - allocated.reduce((sum, value) => sum + value, 0);

  const order = exact
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);

  if (remaining > 0) {
    for (const { index } of order) {
      if (remaining === 0) break;
      if (allocated[index] < lineM[index]) {
        allocated[index] += 1;
        remaining -= 1;
      }
    }
  }

  // A rounding edge can still leave a millime when many lines are full; walk
  // again until it is placed. The target never exceeds the total capacity.
  if (remaining > 0) {
    for (let index = 0; index < allocated.length && remaining > 0; index++) {
      const room = lineM[index] - allocated[index];
      const take = Math.min(room, remaining);
      allocated[index] += take;
      remaining -= take;
    }
  }

  return allocated.map(value => value / 1000);
}

/**
 * Computes one line's taxes from a set of components.
 *
 * Supported shapes (B3):
 *  - no component (exempt/zero-rated);
 *  - exactly one price-included percentage tax (the normal TTC sale);
 *  - percentage taxes added to the net (HT pricing), optionally cascading into
 *    the VAT base.
 *
 * Fixed document taxes (timbre), multiple included taxes and mixing included
 * with added taxes are rejected rather than guessed. Those belong to the
 * purchase/document engine after the legal base rules are signed off.
 */
export function computeLineTax(
  amount: number,
  components: TaxComponentLike[],
  date = new Date().toISOString().slice(0, 10)
): TaxLineResult {
  const gross = round3(amount);
  const active = components.filter(component => isEffective(component, date));

  if (active.length === 0) {
    return { net: gross, total: gross, tax_total: 0, components: [] };
  }

  if (active.some(component => component.calc_type === 'FIXED')) {
    throw new TaxCalculationError(
      422,
      'Les taxes fixes (timbre) se calculent au niveau du document, pas de la ligne.'
    );
  }

  const included = active.filter(component => component.price_includes === 1);
  const added = active.filter(component => component.price_includes === 0);

  if (included.length > 1) {
    throw new TaxCalculationError(
      422,
      'Plusieurs taxes incluses dans le prix ne sont pas encore prises en charge.'
    );
  }

  if (included.length === 1 && added.length > 0) {
    throw new TaxCalculationError(
      422,
      'Mélanger une taxe incluse et des taxes ajoutées n’est pas encore pris en charge.'
    );
  }

  let net: number;
  let taxTotal = 0;
  const results: TaxLineComponentResult[] = [];

  if (included.length === 1) {
    const component = included[0];
    if (component.base !== 'LINE_GROSS') {
      throw new TaxCalculationError(
        422,
        'Une taxe incluse dans le prix doit utiliser la base LINE_GROSS.'
      );
    }
    const rate = Number(component.rate) || 0;
    net = round3(gross / (1 + rate / 100));
    const amountTax = round3(gross - net);
    taxTotal = amountTax;
    results.push({
      component_id: component.id,
      code: component.code,
      label: component.label,
      kind: component.kind,
      rate,
      amount: amountTax
    });
  } else {
    net = gross;
    let runningBase = net;

    for (const component of added) {
      const rate = Number(component.rate) || 0;
      // For added taxes, LINE_NET means net + earlier taxes that explicitly
      // enter the VAT base; DOCUMENT_NET uses the same running base.
      const base = component.base === 'LINE_GROSS' ? gross : runningBase;
      const amountTax = round3((base * rate) / 100);
      taxTotal = round3(taxTotal + amountTax);
      results.push({
        component_id: component.id,
        code: component.code,
        label: component.label,
        kind: component.kind,
        rate,
        amount: amountTax
      });
      if (component.in_vat_base === 1) {
        runningBase = round3(runningBase + amountTax);
      }
    }
  }

  return {
    net,
    total: round3(net + taxTotal),
    tax_total: taxTotal,
    components: results
  };
}

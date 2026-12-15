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

export interface SaleLineTaxResult extends TaxLineResult {
  fodec_amount: number;
  tva_amount: number;
}

export class TaxCalculationError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'TaxCalculationError';
    this.status = status;
  }
}

/**
 * Round to the nearest integer, halves away from zero (T35) — symmetric for
 * negative amounts (refunds, negative stock values), unlike Math.round
 * which rounds halves towards +Infinity. The relative-epsilon nudge keeps
 * a true computed half (e.g. 1801.944 / 464 = 3.8835, stored one ulp low)
 * rounding away instead of down.
 */
export function roundHalfAwayFromZero(value: number): number {
  const scaled = Number(value);
  const nudge = Number.EPSILON * Math.max(1, Math.abs(scaled));
  const rounded = Math.sign(scaled) * Math.round(Math.abs(scaled) + nudge);
  return rounded === 0 ? 0 : rounded;
}

export function toMillimes(amount: number): number {
  return roundHalfAwayFromZero(Number(amount) * 1000);
}

export function round3(amount: number): number {
  return toMillimes(amount) / 1000;
}

export type SaleTimbreMode = 'NONE' | 'STANDARD' | 'LARGE_SURFACE';
export type SaleDocumentType = 'TICKET' | 'FACTURE';

export interface SaleTimbreOptions {
  /** The document actually issued to the customer. Defaults to FACTURE. */
  documentType?: SaleDocumentType;
  /** The shop is a large surface and the 0.100 DT ticket duty applies. */
  largeSurfaceTicket?: boolean;
  /** Export invoices are exempt (Code timbre art. 118-29). */
  isExport?: boolean;
}

/** Code des droits d'enregistrement et de timbre, art. 117-I-10°. */
export const LARGE_SURFACE_TICKET_TIMBRE = 0.1;

/**
 * Tunisian timbre fiscal. It is a document-level duty added after TTC and
 * never enters the VAT or withholding base.
 *
 * Owner-corrected default rule (T10, 2026-12-14): EVERY invoice carries
 * 1.000 DT — there is NO amount threshold and no customer exemption
 * (Client passager included). Modes NONE and STANDARD (and any legacy
 * stored NONE row) therefore both resolve to the flat 1.000 DT duty.
 *
 * - FACTURE, LARGE_SURFACE: the separate large-surface regime (LF 2026
 *   art. 20-6): 1.500 DT for a 50–100 DT invoice, 2.000 DT above 100 DT;
 *   1.000 DT remains under 50 DT.
 * - TICKET: no 1.000 DT duty; a large-surface ticket is 0.100 DT
 *   (Code timbre art. 117-I-10°).
 * - Export: exempt (Code timbre art. 118-29).
 *
 * The default document type is FACTURE so direct callers that predate the
 * ticket/facture split keep their historical result; the sale and POS pass
 * the real document type explicitly.
 */
export function computeSaleTimbre(
  totalTtc: number,
  mode: SaleTimbreMode | string | null | undefined,
  options: SaleTimbreOptions = {}
): number {
  if (options.isExport) return 0;
  const documentType = options.documentType ?? 'FACTURE';
  if (documentType === 'TICKET') {
    return options.largeSurfaceTicket ? LARGE_SURFACE_TICKET_TIMBRE : 0;
  }
  const normalized = String(mode || 'STANDARD').toUpperCase();
  const total = round3(Number(totalTtc) || 0);
  if (normalized === 'LARGE_SURFACE') {
    if (total > 100) return 2;
    if (total >= 50) return 1.5;
    return 1;
  }
  // Default and STANDARD (and legacy NONE rows): flat 1.000 DT, no threshold.
  return 1;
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
/**
 * Sale-line tax for a TTC price.
 *
 * A sale profile may carry one VAT component, or one VAT plus one FODEC
 * component. Prices stay TTC: for a FODEC line the customer price contains
 * HT + FODEC + VAT, with FODEC calculated on HT and VAT on HT + FODEC:
 *
 *   TTC = HT × (1 + fodec%) × (1 + VAT%)
 *   HT  = TTC / ((1 + fodec%) × (1 + VAT%))
 *
 * The last component (VAT) absorbs the millime rounding so
 * `net + fodec + tva === TTC` exactly. Any other tax kind (excise, fixed
 * timbre, withholding) is rejected here; those belong to the document engine.
 */
export function computeSaleLineTax(
  amount: number,
  components: TaxComponentLike[],
  date = new Date().toISOString().slice(0, 10)
): SaleLineTaxResult {
  const gross = round3(amount);
  const active = components.filter(component => isEffective(component, date));

  if (active.length === 0) {
    return { net: gross, total: gross, tax_total: 0, fodec_amount: 0, tva_amount: 0, components: [] };
  }

  if (active.some(component => component.calc_type === 'FIXED')) {
    throw new TaxCalculationError(
      422,
      'Les taxes fixes (timbre) se calculent au niveau du document, pas de la ligne.'
    );
  }

  const other = active.find(component => component.kind !== 'VAT' && component.kind !== 'FODEC');
  if (other) {
    throw new TaxCalculationError(
      422,
      `La taxe ${other.code} (${other.kind}) n’est pas prise en charge sur une ligne de vente.`
    );
  }

  const vatComponents = active.filter(component => component.kind === 'VAT');
  const fodecComponents = active.filter(component => component.kind === 'FODEC');
  if (vatComponents.length > 1) {
    throw new TaxCalculationError(422, 'Une ligne de vente ne peut avoir qu’un seul taux de TVA.');
  }
  if (fodecComponents.length > 1) {
    throw new TaxCalculationError(422, 'Une ligne de vente ne peut avoir qu’un seul taux de FODEC.');
  }

  const vat = vatComponents[0] || null;
  const fodec = fodecComponents[0] || null;

  if (!fodec) {
    // Preserve the existing VAT-only path (one included VAT).
    const line = computeLineTax(gross, vat ? [vat] : [], date);
    return { ...line, fodec_amount: 0, tva_amount: line.tax_total };
  }

  if (fodec.calc_type !== 'PERCENT') {
    throw new TaxCalculationError(422, 'Le FODEC doit être un pourcentage.');
  }
  if (fodec.base !== 'LINE_NET') {
    throw new TaxCalculationError(422, 'Le FODEC doit utiliser la base LINE_NET.');
  }
  if (fodec.price_includes !== 1) {
    throw new TaxCalculationError(
      422,
      'Le FODEC d’une vente TTC doit être marqué comme inclus dans le prix (price_includes = 1).'
    );
  }
  const fodecRate = Number(fodec.rate) || 0;
  const vatRate = vat ? Number(vat.rate) || 0 : 0;
  if (vat && vat.calc_type !== 'PERCENT') {
    throw new TaxCalculationError(422, 'La TVA doit être un pourcentage.');
  }
  if (vat && vat.price_includes !== 1) {
    throw new TaxCalculationError(422, 'La TVA d’une vente TTC doit être incluse dans le prix.');
  }

  const factor = (1 + fodecRate / 100) * (1 + vatRate / 100);
  if (!(factor > 0)) throw new TaxCalculationError(422, 'Taux de taxe invalide.');
  const net = round3(gross / factor);
  const fodecAmount = round3((net * fodecRate) / 100);
  let tvaAmount = round3(gross - net - fodecAmount);
  if (tvaAmount < 0) tvaAmount = 0;
  const taxTotal = round3(fodecAmount + tvaAmount);

  const results: TaxLineComponentResult[] = [{
    component_id: fodec.id,
    code: fodec.code,
    label: fodec.label,
    kind: 'FODEC',
    rate: fodecRate,
    amount: fodecAmount
  }];
  if (vat) {
    results.push({
      component_id: vat.id,
      code: vat.code,
      label: vat.label,
      kind: 'VAT',
      rate: vatRate,
      amount: tvaAmount
    });
  }

  return {
    net,
    total: gross,
    tax_total: taxTotal,
    fodec_amount: fodecAmount,
    tva_amount: tvaAmount,
    components: results
  };
}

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

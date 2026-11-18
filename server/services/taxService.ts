import type { Database as DatabaseType } from 'better-sqlite3';
import { getDb } from '../db/index.js';
import { round3 } from '../utils/money.js';
import {
  allocateDiscount,
  computeLineTax,
  TaxCalculationError,
  type TaxComponentLike,
  type TaxLineComponentResult
} from '../../shared/tax.js';

export type TaxKind =
  | 'VAT'
  | 'FODEC'
  | 'EXCISE'
  | 'TIMBRE'
  | 'WITHHOLDING'
  | 'VAT_RETENTION';

export type TaxCalcType = 'PERCENT' | 'FIXED';
export type TaxBase = 'LINE_NET' | 'LINE_GROSS' | 'DOCUMENT_NET';
export type TaxAppliesTo = 'SALE' | 'PURCHASE' | 'BOTH';
export type TaxVerificationStatus = 'DRAFT' | 'VERIFIED';

export interface TaxComponent {
  id: string;
  code: string;
  label: string;
  kind: TaxKind;
  calc_type: TaxCalcType;
  rate: number | null;
  fixed_amount: number | null;
  base: TaxBase;
  price_includes: number;
  in_vat_base: number;
  recoverable: number;
  applies_to: TaxAppliesTo;
  legal_reference: string | null;
  verification_status: TaxVerificationStatus;
  verified_by: string | null;
  verified_at: string | null;
  effective_from: string | null;
  effective_to: string | null;
  active: number;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface TaxProfileComponent extends TaxComponent {
  sort_order: number;
}

export interface TaxProfile {
  id: string;
  code: string;
  label: string;
  applies_to: 'SALE' | 'PURCHASE';
  active: number;
  notes: string | null;
  created_at: string;
  updated_at: string;
  components: TaxProfileComponent[];
}

export interface EffectiveTaxProfile {
  profile: TaxProfile | null;
  source: 'PRODUCT' | 'DEFAULT' | 'NONE';
  legacy_fallback: boolean;
}

export interface TaxLineResult {
  net: number;
  total: number;
  tax_total: number;
  components: Array<{
    component_id: string;
    code: string;
    label: string;
    kind: TaxKind;
    rate: number | null;
    amount: number;
  }>;
}

export { TaxCalculationError, TaxCalculationError as TaxConfigurationError };

function parseComponentRows(rows: any[]): TaxComponent[] {
  return rows.map(row => ({ ...row })) as TaxComponent[];
}

export function listTaxComponents(
  db: DatabaseType = getDb(),
  options: { activeOnly?: boolean; appliesTo?: 'SALE' | 'PURCHASE' } = {}
): TaxComponent[] {
  let sql = 'SELECT * FROM tax_components';
  const clauses: string[] = [];
  const params: any[] = [];

  if (options.activeOnly) clauses.push('active = 1');
  if (options.appliesTo) {
    clauses.push("applies_to IN (?, 'BOTH')");
    params.push(options.appliesTo);
  }
  if (clauses.length > 0) sql += ` WHERE ${clauses.join(' AND ')}`;
  sql += ' ORDER BY kind ASC, code ASC';

  return parseComponentRows(db.prepare(sql).all(...params));
}

export function getTaxComponent(
  db: DatabaseType,
  id: string
): TaxComponent | undefined {
  return db.prepare('SELECT * FROM tax_components WHERE id = ?').get(id) as
    | TaxComponent
    | undefined;
}

function attachComponents(db: DatabaseType, profile: any): TaxProfile {
  const rows: any[] = db.prepare(`
    SELECT c.*, pc.sort_order
    FROM tax_profile_components pc
    JOIN tax_components c ON c.id = pc.component_id
    WHERE pc.profile_id = ?
    ORDER BY pc.sort_order ASC, c.code ASC
  `).all(profile.id);

  return {
    ...profile,
    components: rows as TaxProfileComponent[]
  };
}

export function listTaxProfiles(
  db: DatabaseType = getDb(),
  options: { appliesTo?: 'SALE' | 'PURCHASE'; activeOnly?: boolean } = {}
): TaxProfile[] {
  let sql = 'SELECT * FROM tax_profiles';
  const clauses: string[] = [];
  const params: any[] = [];

  if (options.appliesTo) {
    clauses.push('applies_to = ?');
    params.push(options.appliesTo);
  }
  if (options.activeOnly) clauses.push('active = 1');
  if (clauses.length > 0) sql += ` WHERE ${clauses.join(' AND ')}`;
  sql += ' ORDER BY applies_to ASC, label ASC';

  const rows: any[] = db.prepare(sql).all(...params);
  return rows.map(row => attachComponents(db, row));
}

export function getTaxProfile(
  db: DatabaseType,
  id: string
): TaxProfile | undefined {
  const row: any = db.prepare('SELECT * FROM tax_profiles WHERE id = ?').get(id);
  return row ? attachComponents(db, row) : undefined;
}

export function getDefaultTaxProfileId(
  db: DatabaseType,
  appliesTo: 'SALE' | 'PURCHASE'
): string | null {
  const key =
    appliesTo === 'SALE'
      ? 'default_sale_tax_profile_id'
      : 'default_purchase_tax_profile_id';
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    | { value?: string }
    | undefined;
  return row?.value ? row.value : null;
}

/**
 * Resolves the profile that should price a sale line.
 *
 * Precedence: the SKU's own active profile, then the install's default sale
 * profile. `legacy_fallback` is true only when neither exists; the caller keeps
 * the historical 19% behaviour until an admin configures tax (B3 replaces it).
 */
export function resolveSaleTaxProfile(
  db: DatabaseType = getDb(),
  productId?: string | null
): EffectiveTaxProfile {
  if (productId) {
    const row: any = db.prepare(`
      SELECT tp.*
      FROM products p
      JOIN tax_profiles tp ON tp.id = p.tax_profile_id
      WHERE p.id = ? AND tp.active = 1
    `).get(productId);

    if (row) {
      return {
        profile: attachComponents(db, row),
        source: 'PRODUCT',
        legacy_fallback: false
      };
    }
  }

  const defaultId = getDefaultTaxProfileId(db, 'SALE');
  if (defaultId) {
    const row: any = db.prepare(
      'SELECT * FROM tax_profiles WHERE id = ? AND applies_to = ? AND active = 1'
    ).get(defaultId, 'SALE');
    if (row) {
      return {
        profile: attachComponents(db, row),
        source: 'DEFAULT',
        legacy_fallback: false
      };
    }
  }

  return { profile: null, source: 'NONE', legacy_fallback: true };
}

function isEffectiveOn(component: TaxComponentLike, date: string): boolean {
  if (component.active === 0) return false;
  if (component.effective_from && date < component.effective_from) return false;
  if (component.effective_to && date > component.effective_to) return false;
  return true;
}

/** The historical 19% assumption, used only when no sale profile is configured. */
const LEGACY_19: TaxComponentLike = {
  id: 'tax-component-legacy-19',
  code: 'TVA_LEGACY_19',
  label: 'TVA 19% (repli historique)',
  kind: 'VAT',
  calc_type: 'PERCENT',
  rate: 19,
  fixed_amount: null,
  base: 'LINE_GROSS',
  price_includes: 1,
  in_vat_base: 0,
  active: 1,
  effective_from: null,
  effective_to: null
};

export interface SaleTaxLineInput {
  id: string;
  product_id?: string | null;
  line_total: number;
  tax_profile_id?: string | null;
}

export interface SaleTaxLineResult extends SaleTaxLineInput {
  tax_profile_id: string | null;
  tax_profile_code: string | null;
  discount_allocated: number;
  net_total: number;
  tax_total: number;
  tax_breakdown_json: string;
}

export interface SaleTaxSummary {
  lines: SaleTaxLineResult[];
  subtotal_ht: number;
  tva_amount: number;
  total_ttc: number;
  tva_rate: number;
  tax_breakdown: Array<TaxLineComponentResult & { base: number }>;
  tax_breakdown_json: string;
}

/**
 * Delegates one-line math to the shared browser/server module. Kept as a named
 * export because the tax configuration routes and tests use it directly.
 */
export function calculateLineTax(
  amount: number,
  profile: TaxProfile | null,
  date = new Date().toISOString().slice(0, 10)
): TaxLineResult {
  return computeLineTax(amount, profile?.components ?? [], date);
}

function saleComponentsForProfile(
  profile: TaxProfile | null,
  date: string
): { components: TaxComponentLike[]; profileCode: string | null } {
  if (!profile) {
    return { components: [LEGACY_19], profileCode: 'LEGACY_19' };
  }

  const active = profile.components.filter(component => isEffectiveOn(component, date));
  const nonVat = active.filter(component => component.kind !== 'VAT');
  if (nonVat.length > 0) {
    throw new TaxCalculationError(
      422,
      `Les taxes autres que la TVA ne sont pas encore activées à la caisse (${nonVat
        .map(component => component.code)
        .join(', ')}). Configurez uniquement des composants TVA pour les profils de vente.`
    );
  }

  const vat = active.filter(component => component.kind === 'VAT');
  if (vat.length > 1) {
    throw new TaxCalculationError(
      422,
      'Un profil de vente ne peut contenir qu’un seul taux de TVA par ligne pour le moment.'
    );
  }

  if (vat.length === 1) {
    const component = vat[0];
    if (component.calc_type !== 'PERCENT') {
      throw new TaxCalculationError(
        422,
        `La TVA ${component.code} doit être un pourcentage, pas un montant fixe.`
      );
    }
    if (component.price_includes !== 1 || component.base !== 'LINE_GROSS') {
      throw new TaxCalculationError(
        422,
        `La TVA ${component.code} doit être incluse dans le prix TTC (base LINE_GROSS).`
      );
    }
  }

  return { components: vat, profileCode: profile.code };
}

/**
 * Authoritative sale tax computation.
 *
 * The line totals are TTC and already include line discounts. A document-level
 * discount is allocated pro rata in whole millimes, then each line's VAT is
 * extracted from its discounted TTC. Prices are never increased by tax here.
 */
export function computeSaleTax(
  db: DatabaseType,
  items: SaleTaxLineInput[],
  globalDiscount: number,
  date = new Date().toISOString().slice(0, 10)
): SaleTaxSummary {
  const totals = items.map(item => round3(item.line_total));
  const discounts = allocateDiscount(totals, globalDiscount);
  const lines: SaleTaxLineResult[] = [];
  const aggregate = new Map<
    string,
    TaxLineComponentResult & { base: number }
  >();

  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    const discountedTotal = round3(totals[index] - discounts[index]);
    const resolved = resolveSaleTaxProfile(db, item.product_id || null);
    const { components, profileCode } = saleComponentsForProfile(resolved.profile, date);
    const line = computeLineTax(discountedTotal, components, date);

    for (const component of line.components) {
      const key = `${component.kind}|${component.rate ?? 'fixed'}`;
      const existing = aggregate.get(key);
      if (existing) {
        existing.amount = round3(existing.amount + component.amount);
        existing.base = round3(existing.base + (line.net));
      } else {
        aggregate.set(key, {
          ...component,
          amount: round3(component.amount),
          base: round3(line.net)
        });
      }
    }

    lines.push({
      ...item,
      tax_profile_id: resolved.profile?.id ?? null,
      tax_profile_code: profileCode,
      discount_allocated: discounts[index],
      net_total: discountedTotal,
      tax_total: line.tax_total,
      tax_breakdown_json: JSON.stringify(line.components)
    });
  }

  const taxBreakdown = [...aggregate.values()].map(component => ({
    ...component,
    amount: round3(component.amount),
    base: round3(component.base)
  }));
  const subtotalHt = round3(
    lines.reduce((sum, line) => sum + (line.net_total - line.tax_total), 0)
  );
  const tvaAmount = round3(lines.reduce((sum, line) => sum + line.tax_total, 0));
  const totalTtc = round3(lines.reduce((sum, line) => sum + line.net_total, 0));

  const expectedTotal = Math.max(
    0,
    round3(totals.reduce((sum, value) => sum + value, 0) - Number(globalDiscount))
  );
  if (Math.abs(totalTtc - expectedTotal) > 0.001) {
    throw new Error(
      `Incohérence de ventilation TVA: total ${totalTtc.toFixed(3)} DT, attendu ${expectedTotal.toFixed(3)} DT.`
    );
  }

  const rates = [...new Set(taxBreakdown.map(component => component.rate))];
  const tvaRate =
    rates.length === 1 && rates[0] !== null ? Number(rates[0]) / 100 : 0;

  return {
    lines,
    subtotal_ht: subtotalHt,
    tva_amount: tvaAmount,
    total_ttc: totalTtc,
    tva_rate: tvaRate,
    tax_breakdown: taxBreakdown,
    tax_breakdown_json: JSON.stringify(taxBreakdown)
  };
}

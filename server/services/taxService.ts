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

/**
 * Validates a manually assigned purchase tax profile (supplier default, SKU or
 * raw material override) and returns the normalized id. An empty value clears
 * the assignment; there is no implicit profile.
 */
export function normalizePurchaseTaxProfileId(
  db: DatabaseType,
  value: unknown,
  label = 'profil fiscal d’achat'
): string | null {
  const id =
    value === undefined || value === null ? null : String(value).trim() || null;
  if (!id) return null;

  const profile = getTaxProfile(db, id);
  if (!profile) {
    throw new TaxCalculationError(422, `Le ${label} est introuvable.`);
  }
  if (profile.applies_to !== 'PURCHASE') {
    throw new TaxCalculationError(422, `Le ${label} doit être un profil d’achat.`);
  }
  if (profile.active !== 1) {
    throw new TaxCalculationError(422, `Le ${label} est inactif.`);
  }
  return id;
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
 * profile. There is no implicit 19% fallback: a fresh install seeds a draft
 * SALE_STANDARD profile, and if an admin removes every profile the sale is
 * refused until tax is configured.
 */
export function resolveSaleTaxProfile(
  db: DatabaseType = getDb(),
  productId?: string | null,
  taxProfileId?: string | null
): EffectiveTaxProfile {
  if (taxProfileId) {
    const override: any = db.prepare(
      'SELECT * FROM tax_profiles WHERE id = ? AND applies_to = ? AND active = 1'
    ).get(taxProfileId, 'SALE');
    if (override) {
      return { profile: attachComponents(db, override), source: 'PRODUCT' };
    }
  }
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
        source: 'PRODUCT'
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
        source: 'DEFAULT'
      };
    }
  }

  return { profile: null, source: 'NONE' };
}

function isEffectiveOn(component: TaxComponentLike, date: string): boolean {
  if (component.active === 0) return false;
  if (component.effective_from && date < component.effective_from) return false;
  if (component.effective_to && date > component.effective_to) return false;
  return true;
}

/** A sale cannot be priced without a configured sale tax profile. */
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
    throw new TaxCalculationError(
      422,
      'Aucun profil fiscal de vente n’est configuré. Configurez un profil TVA dans Paramètres → Fiscalité avant d’encaisser.'
    );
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
    const resolved = resolveSaleTaxProfile(db, item.product_id || null, item.tax_profile_id || null);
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

export interface PurchaseTaxLineInput {
  id: string;
  quantity: number;
  unit_cost: number;
  line_total: number;
  tax_profile_id?: string | null;
}

export interface PurchaseTaxLineResult extends PurchaseTaxLineInput {
  subtotal_ht: number;
  tva_amount: number;
  other_tax_amount: number;
  tax_total: number;
  non_recoverable_tax_total: number;
  line_total_ttc: number;
  tax_breakdown_json: string;
}

export interface PurchaseTaxSummary {
  lines: PurchaseTaxLineResult[];
  subtotal_ht: number;
  tva_amount: number;
  other_tax_amount: number;
  tax_amount: number;
  recoverable_tax_amount: number;
  non_recoverable_tax_amount: number;
  total_ttc: number;
  tax_profile_id: string | null;
  tax_breakdown: Array<TaxLineComponentResult & { base: number; recoverable: number }>;
  tax_breakdown_json: string;
}

function emptyPurchaseTax(items: PurchaseTaxLineInput[]): PurchaseTaxSummary {
  return {
    lines: items.map(item => ({
      ...item,
      subtotal_ht: round3(item.line_total),
      tva_amount: 0,
      other_tax_amount: 0,
      tax_total: 0,
      non_recoverable_tax_total: 0,
      line_total_ttc: round3(item.line_total),
      tax_breakdown_json: '[]'
    })),
    subtotal_ht: round3(items.reduce((sum, item) => sum + item.line_total, 0)),
    tva_amount: 0,
    other_tax_amount: 0,
    tax_amount: 0,
    recoverable_tax_amount: 0,
    non_recoverable_tax_amount: 0,
    total_ttc: round3(items.reduce((sum, item) => sum + item.line_total, 0)),
    tax_profile_id: null,
    tax_breakdown: [],
    tax_breakdown_json: '[]'
  };
}

/**
 * Purchase-side tax.
 *
 * Supplier costs are HT. Percentage taxes are added; VAT may be recoverable or
 * not. Non-recoverable line taxes are capitalised into the landed stock cost by
 * the caller. Fixed document taxes (timbre) are added once to the payable total
 * and are not capitalised into stock.
 *
 * No default purchase profile means "no purchase tax" (a valid state for small
 * suppliers); a configured but missing/inactive profile is a configuration
 * error rather than a silent zero.
 */
export function computePurchaseTax(
  db: DatabaseType,
  items: PurchaseTaxLineInput[],
  date = new Date().toISOString().slice(0, 10),
  profileIdOverride?: string | null
): PurchaseTaxSummary {
  const documentProfileId =
    profileIdOverride === undefined
      ? getDefaultTaxProfileId(db, 'PURCHASE')
      : profileIdOverride;
  const hasLineProfiles = items.some(item =>
    item.tax_profile_id !== undefined &&
    item.tax_profile_id !== null &&
    String(item.tax_profile_id).trim() !== ''
  );
  if (!documentProfileId && !hasLineProfiles) return emptyPurchaseTax(items);

  const profileCache = new Map<
    string,
    { percent: TaxProfileComponent[]; fixed: TaxProfileComponent[] }
  >();

  const loadProfile = (id: string) => {
    const cached = profileCache.get(id);
    if (cached) return cached;

    const profile = getTaxProfile(db, id);
    if (!profile || profile.active !== 1 || profile.applies_to !== 'PURCHASE') {
      throw new TaxCalculationError(
        422,
        'Un profil fiscal d’achat est introuvable ou inactif. Corrigez Paramètres → Fiscalité.'
      );
    }

    const active = profile.components.filter(component => isEffectiveOn(component, date));
    const fixed = active.filter(component => component.calc_type === 'FIXED');
    const percent = active.filter(component => component.calc_type !== 'FIXED');

    if (percent.some(component => component.price_includes === 1)) {
      throw new TaxCalculationError(
        422,
        'Les prix d’achat sont saisis HT. Les composants d’achat doivent être ajoutés au net, pas inclus dans le prix.'
      );
    }

    const vatComponents = percent.filter(component => component.kind === 'VAT');
    if (vatComponents.length > 1) {
      throw new TaxCalculationError(
        422,
        'Un profil d’achat ne peut contenir qu’un seul taux de TVA par ligne pour le moment.'
      );
    }

    for (const component of fixed) {
      if (component.base !== 'DOCUMENT_NET') {
        throw new TaxCalculationError(
          422,
          `La taxe fixe ${component.code} doit utiliser la base DOCUMENT_NET.`
        );
      }
    }

    const result = { percent, fixed };
    profileCache.set(id, result);
    return result;
  };

  const documentProfile = documentProfileId ? loadProfile(documentProfileId) : null;
  const documentFixed = documentProfile?.fixed || [];
  const lines: PurchaseTaxLineResult[] = [];
  const aggregate = new Map<
    string,
    TaxLineComponentResult & { base: number; recoverable: number }
  >();

  for (const item of items) {
    const requestedLineProfile =
      item.tax_profile_id === undefined || item.tax_profile_id === null
        ? ''
        : String(item.tax_profile_id).trim();
    const lineProfileId = requestedLineProfile || documentProfileId || null;
    const lineProfile = lineProfileId ? loadProfile(lineProfileId) : null;

    if (
      lineProfile &&
      lineProfile.fixed.length > 0 &&
      lineProfileId !== documentProfileId
    ) {
      throw new TaxCalculationError(
        422,
        'Un profil fiscal par article ne peut pas contenir de taxe fixe. Placez la taxe fixe sur le profil global de l’achat.'
      );
    }

    const percent = lineProfile?.percent || [];
    const componentById = new Map(percent.map(component => [component.id, component]));
    const line = computeLineTax(item.line_total, percent, date);
    let tvaAmount = 0;
    let nonRecoverable = 0;

    for (const component of line.components) {
      const source = componentById.get(component.component_id);
      const recoverable = source?.recoverable === 0 ? 0 : 1;
      if (component.kind === 'VAT') tvaAmount = round3(tvaAmount + component.amount);
      if (recoverable === 0) {
        nonRecoverable = round3(nonRecoverable + component.amount);
      }

      const key = `${component.kind}|${component.code}|${component.rate ?? 'fixed'}|${recoverable}`;
      const existing = aggregate.get(key);
      if (existing) {
        existing.amount = round3(existing.amount + component.amount);
        existing.base = round3(existing.base + line.net);
      } else {
        aggregate.set(key, {
          ...component,
          amount: round3(component.amount),
          base: round3(line.net),
          recoverable
        });
      }
    }

    const taxTotal = line.tax_total;
    lines.push({
      ...item,
      tax_profile_id: lineProfileId,
      subtotal_ht: line.net,
      tva_amount: tvaAmount,
      other_tax_amount: round3(taxTotal - tvaAmount),
      tax_total: taxTotal,
      non_recoverable_tax_total: nonRecoverable,
      line_total_ttc: round3(line.net + taxTotal),
      tax_breakdown_json: JSON.stringify(
        line.components.map(component => ({
          ...component,
          base: round3(line.net)
        }))
      )
    });
  }

  const subtotalHt = round3(
    lines.reduce((sum, line) => sum + line.subtotal_ht, 0)
  );

  // Fixed document taxes are added once from the purchase-level profile.
  for (const component of documentFixed) {
    const amount = round3(Number(component.fixed_amount) || 0);
    const key = `${component.kind}|fixed|${component.id}`;
    aggregate.set(key, {
      component_id: component.id,
      code: component.code,
      label: component.label,
      kind: component.kind,
      rate: null,
      amount,
      base: subtotalHt,
      recoverable: component.recoverable === 0 ? 0 : 1
    });
  }

  const taxBreakdown = [...aggregate.values()].map(component => ({
    ...component,
    amount: round3(component.amount),
    base: round3(component.base)
  }));
  const tvaAmount = round3(
    taxBreakdown
      .filter(component => component.kind === 'VAT')
      .reduce((sum, component) => sum + component.amount, 0)
  );
  const taxAmount = round3(
    taxBreakdown.reduce((sum, component) => sum + component.amount, 0)
  );
  const recoverableTax = round3(
    taxBreakdown
      .filter(component => component.recoverable === 1)
      .reduce((sum, component) => sum + component.amount, 0)
  );
  const nonRecoverableTax = round3(taxAmount - recoverableTax);
  const totalTtc = round3(subtotalHt + taxAmount);

  return {
    lines,
    subtotal_ht: subtotalHt,
    tva_amount: tvaAmount,
    other_tax_amount: round3(taxAmount - tvaAmount),
    tax_amount: taxAmount,
    recoverable_tax_amount: recoverableTax,
    non_recoverable_tax_amount: nonRecoverableTax,
    total_ttc: totalTtc,
    tax_profile_id: documentProfileId || null,
    tax_breakdown: taxBreakdown,
    tax_breakdown_json: JSON.stringify(taxBreakdown)
  };
}

import type { Database as DatabaseType } from 'better-sqlite3';
import { getDb } from '../db/index.js';
import { round3 } from '../utils/money.js';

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

export class TaxConfigurationError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'TaxConfigurationError';
    this.status = status;
  }
}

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

function isEffectiveOn(
  component: TaxComponent,
  date: string
): boolean {
  if (component.active !== 1) return false;
  if (component.effective_from && date < component.effective_from) return false;
  if (component.effective_to && date > component.effective_to) return false;
  return true;
}

/**
 * Computes one line whose entered amount follows the profile's inclusion
 * convention.
 *
 * Supported shapes (B2 scope):
 *  - no component;
 *  - one price-included percentage VAT;
 *  - percentage components added on the net, optionally with `in_vat_base`.
 *
 * Fixed/discount/cascading combinations are rejected rather than guessed; B3
 * widens this after the legal base rules are signed off.
 */
export function calculateLineTax(
  amount: number,
  profile: TaxProfile | null,
  date = new Date().toISOString().slice(0, 10)
): TaxLineResult {
  const gross = round3(amount);
  if (!profile || profile.components.length === 0) {
    return {
      net: gross,
      total: gross,
      tax_total: 0,
      components: []
    };
  }

  const components = profile.components.filter(c => isEffectiveOn(c, date));
  if (components.length === 0) {
    return { net: gross, total: gross, tax_total: 0, components: [] };
  }

  if (components.some(c => c.calc_type === 'FIXED')) {
    throw new TaxConfigurationError(
      422,
      'Les taxes fixes (timbre) se calculent au niveau du document, pas de la ligne.'
    );
  }

  const included = components.filter(c => c.price_includes === 1);
  const added = components.filter(c => c.price_includes === 0);

  if (included.length > 1) {
    throw new TaxConfigurationError(
      422,
      'Plusieurs taxes incluses dans le prix ne sont pas encore prises en charge.'
    );
  }

  if (included.length === 1 && added.length > 0) {
    throw new TaxConfigurationError(
      422,
      'Mélanger une taxe incluse et des taxes ajoutées n’est pas encore pris en charge.'
    );
  }

  let net: number;
  let includedComponent: TaxComponent | null = null;

  if (included.length === 1) {
    includedComponent = included[0];
    if (includedComponent.base !== 'LINE_GROSS') {
      throw new TaxConfigurationError(
        422,
        'Une taxe incluse dans le prix doit utiliser la base LINE_GROSS.'
      );
    }
    const rate = Number(includedComponent.rate) || 0;
    net = round3(gross / (1 + rate / 100));
    // Absorb the rounding of the extraction on the tax line, never on the net.
  } else {
    net = gross;
  }

  let runningBase = net;
  let taxTotal = 0;
  const results: TaxLineResult['components'] = [];

  if (includedComponent) {
    const rate = Number(includedComponent.rate) || 0;
    const amount = round3(gross - net);
    taxTotal = amount;
    results.push({
      component_id: includedComponent.id,
      code: includedComponent.code,
      label: includedComponent.label,
      kind: includedComponent.kind,
      rate,
      amount
    });
  }

  for (const component of added) {
    const rate = Number(component.rate) || 0;
    const base =
      component.base === 'LINE_GROSS'
        ? gross
        : component.base === 'LINE_NET'
        ? net
        : runningBase;
    const amount = round3((base * rate) / 100);
    taxTotal = round3(taxTotal + amount);
    results.push({
      component_id: component.id,
      code: component.code,
      label: component.label,
      kind: component.kind,
      rate,
      amount
    });
    if (component.in_vat_base === 1) {
      runningBase = round3(runningBase + amount);
    }
  }

  return {
    net,
    total: round3(net + taxTotal),
    tax_total: taxTotal,
    components: results
  };
}

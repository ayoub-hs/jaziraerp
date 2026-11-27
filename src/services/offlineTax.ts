import {
  allocateDiscount,
  computeSaleLineTax,
  round3,
  type TaxComponentLike,
  type TaxLineComponentResult
} from '../../shared/tax.js';

export interface OfflineTaxProfile {
  id: string;
  code: string;
  label: string;
  applies_to: 'SALE' | 'PURCHASE';
  active: number;
  components: Array<TaxComponentLike & { active?: number; effective_from?: string | null; effective_to?: string | null }>;
}

export interface OfflineTaxLineInput {
  tax_profile_id?: string | null;
  line_total: number;
}

export interface OfflineTaxSnapshotLine {
  net_total: number;
  tax_total: number;
  fodec_amount: number;
  tva_amount: number;
  tax_profile_id: string;
  tax_profile_code: string;
  tax_breakdown: TaxLineComponentResult[];
}

export interface OfflineTaxSnapshot {
  subtotal_ht: number;
  fodec_amount: number;
  tva_amount: number;
  total_ttc: number;
  tax_breakdown: Array<TaxLineComponentResult & { base: number }>;
  lines: OfflineTaxSnapshotLine[];
}

export interface OfflineTaxBuildResult {
  snapshot: OfflineTaxSnapshot;
  subtotal_ht: number;
  fodec_amount: number;
  tva_amount: number;
  total_ttc: number;
  tva_rate: number;
  tax_breakdown: Array<TaxLineComponentResult & { base: number }>;
}

function isEffectiveOn(component: TaxComponentLike, date: string): boolean {
  if (component.active === 0) return false;
  if (component.effective_from && date < component.effective_from) return false;
  if (component.effective_to && date > component.effective_to) return false;
  return true;
}

/**
 * Builds the same per-line TTC tax breakdown the server would compute at
 * checkout, using the cached sale tax catalogue. The result is frozen into the
 * offline sale payload so a later rate/profile edit cannot change it.
 */
export function buildOfflineTaxSnapshot(input: {
  items: OfflineTaxLineInput[];
  profiles: OfflineTaxProfile[];
  defaultSaleTaxProfileId?: string | null;
  globalDiscount?: number;
  date?: string;
}): OfflineTaxBuildResult {
  const { items, profiles, defaultSaleTaxProfileId = null, globalDiscount = 0 } = input;
  const date = (input.date || new Date().toISOString()).slice(0, 10);
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('Aucune ligne à ventiler fiscalement.');
  }

  const saleProfiles = new Map(
    (profiles || [])
      .filter(profile => profile.active !== 0 && profile.applies_to === 'SALE')
      .map(profile => [profile.id, profile])
  );
  const totals = items.map(item => round3(Number(item.line_total) || 0));
  const discounts = allocateDiscount(totals, Number(globalDiscount) || 0);
  const aggregate = new Map<string, TaxLineComponentResult & { base: number }>();

  const lines: OfflineTaxSnapshotLine[] = items.map((item, index) => {
    const profile = (item.tax_profile_id ? saleProfiles.get(item.tax_profile_id) : undefined)
      || (defaultSaleTaxProfileId ? saleProfiles.get(defaultSaleTaxProfileId) : undefined);
    if (!profile) {
      throw new Error(
        'Aucun profil fiscal de vente n’est disponible hors-ligne. Synchronisez la fiscalité avant d’encaisser.'
      );
    }

    const active = (profile.components || []).filter(component => isEffectiveOn(component, date));
    const other = active.find(component => component.kind !== 'VAT' && component.kind !== 'FODEC');
    if (other) {
      throw new Error(
        `La taxe ${other.code} (${other.kind}) n’est pas prise en charge à la caisse.`
      );
    }
    const vat = active.filter(component => component.kind === 'VAT');
    const fodec = active.filter(component => component.kind === 'FODEC');
    if (vat.length > 1) {
      throw new Error('Un profil de vente ne peut contenir qu’un seul taux de TVA par ligne.');
    }
    if (fodec.length > 1) {
      throw new Error('Un profil de vente ne peut contenir qu’un seul FODEC par ligne.');
    }
    if (vat.length === 1) {
      const component = vat[0];
      if (component.calc_type !== 'PERCENT') {
        throw new Error(`La TVA ${component.code} doit être un pourcentage.`);
      }
      if (component.price_includes !== 1 || component.base !== 'LINE_GROSS') {
        throw new Error(`La TVA ${component.code} doit être incluse dans le prix TTC.`);
      }
    }
    if (fodec.length === 1) {
      const component = fodec[0];
      if (component.calc_type !== 'PERCENT' || component.price_includes !== 1 || component.base !== 'LINE_NET') {
        throw new Error(`Le FODEC ${component.code} doit être inclus dans le prix TTC avec la base LINE_NET.`);
      }
    }

    const netTotal = round3(totals[index] - discounts[index]);
    const line = computeSaleLineTax(netTotal, active, date);
    for (const component of line.components) {
      const key = `${component.kind}|${component.rate ?? 'fixed'}`;
      const existing = aggregate.get(key);
      if (existing) {
        existing.amount = round3(existing.amount + component.amount);
        existing.base = round3(existing.base + line.net);
      } else {
        aggregate.set(key, {
          ...component,
          amount: round3(component.amount),
          base: round3(line.net)
        });
      }
    }

    return {
      net_total: netTotal,
      tax_total: line.tax_total,
      fodec_amount: line.fodec_amount,
      tva_amount: line.tva_amount,
      tax_profile_id: profile.id,
      tax_profile_code: profile.code,
      tax_breakdown: line.components
    };
  });

  const taxBreakdown = [...aggregate.values()];
  const subtotalHt = round3(lines.reduce((sum, line) => sum + (line.net_total - line.fodec_amount - line.tva_amount), 0));
  const fodecAmount = round3(lines.reduce((sum, line) => sum + line.fodec_amount, 0));
  const tvaAmount = round3(lines.reduce((sum, line) => sum + line.tva_amount, 0));
  const totalTtc = round3(lines.reduce((sum, line) => sum + line.net_total, 0));
  const rates = [...new Set(taxBreakdown.filter(component => component.kind === 'VAT').map(component => component.rate))];
  const tvaRate = rates.length === 1 && rates[0] !== null ? Number(rates[0]) / 100 : 0;

  return {
    snapshot: {
      subtotal_ht: subtotalHt,
      fodec_amount: fodecAmount,
      tva_amount: tvaAmount,
      total_ttc: totalTtc,
      tax_breakdown: taxBreakdown,
      lines
    },
    subtotal_ht: subtotalHt,
    fodec_amount: fodecAmount,
    tva_amount: tvaAmount,
    total_ttc: totalTtc,
    tva_rate: tvaRate,
    tax_breakdown: taxBreakdown
  };
}

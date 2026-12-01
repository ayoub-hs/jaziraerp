import type { ERPModule } from './modules.js';

/**
 * Coarse capabilities consumed by the API and the UI. A capability is either
 * backed by a legacy module id (until the full registry migration) or by a
 * settings key such as `pos_delivery_enabled`.
 *
 * This file stays pure: the server resolves the source values; the client only
 * renders the returned snapshot.
 */
export type CapabilityKey =
  | 'manufacturing'
  | 'containers'
  | 'reseller'
  | 'instruments'
  | 'finance'
  | 'tej_withholding'
  | 'online_ordering'
  | 'services.copy_tiers'
  | 'pos.delivery'
  | 'pos.price_approval';

export type CapabilityKind = 'feature' | 'config';

export interface CapabilityDefinition {
  key: CapabilityKey;
  label: string;
  description: string;
  kind: CapabilityKind;
  /** Legacy module id that currently enables this capability. */
  legacyModule?: ERPModule;
  /** General settings key used instead of a module id. */
  settingKey?: string;
  defaultEnabled: boolean;
}

export const CAPABILITY_DEFINITIONS: readonly CapabilityDefinition[] = [
  {
    key: 'manufacturing',
    label: 'Fabrication & matières premières',
    description: 'BOMs, ordres de fabrication et création de matières premières.',
    kind: 'feature',
    legacyModule: 'manufacturing',
    defaultEnabled: false
  },
  {
    key: 'containers',
    label: 'Consignes & emballages',
    description: 'Types de contenants, prêts, retours et mouvements.',
    kind: 'feature',
    legacyModule: 'containers',
    defaultEnabled: false
  },
  {
    key: 'reseller',
    label: 'Revendeurs',
    description: 'Type client RESELLER et remise négociée sur le prix de gros.',
    kind: 'feature',
    legacyModule: 'reseller',
    defaultEnabled: false
  },
  {
    key: 'instruments',
    label: 'Chèques, traites et virements',
    description: 'Portefeuille et encaissement des instruments de paiement.',
    kind: 'feature',
    legacyModule: 'commercial_paper',
    defaultEnabled: false
  },
  {
    key: 'finance',
    label: 'Trésorerie & comptabilité',
    description: 'Dépenses, flux de trésorerie, valorisation et Grand Livre.',
    kind: 'feature',
    legacyModule: 'management_reporting',
    defaultEnabled: false
  },
  {
    key: 'tej_withholding',
    label: 'TEJ & retenues',
    description: 'Certificats de retenue, déclarations et XML TEJ.',
    kind: 'feature',
    legacyModule: 'tej_withholding',
    defaultEnabled: false
  },
  {
    key: 'online_ordering',
    label: 'Commandes en ligne',
    description: 'Commandes, zones de livraison et portail.',
    kind: 'feature',
    legacyModule: 'online_ordering',
    defaultEnabled: false
  },
  {
    key: 'services.copy_tiers',
    label: 'Services de copie & impression',
    description: 'Tarifs de services copie/impression et ventes de services.',
    kind: 'feature',
    legacyModule: 'bookshop',
    defaultEnabled: false
  },
  {
    key: 'pos.delivery',
    label: 'Livraison au comptoir',
    description: 'Ligne de frais de livraison saisie au POS.',
    kind: 'feature',
    settingKey: 'pos_delivery_enabled',
    defaultEnabled: false
  },
  {
    key: 'pos.price_approval',
    label: 'Approbation des prix et remises',
    description: 'Une remise ou un prix modifié par un caissier exige un administrateur.',
    kind: 'config',
    settingKey: 'pos_price_approval_enabled',
    defaultEnabled: false
  }
];

export type CapabilitySnapshot = Readonly<Record<CapabilityKey, boolean>>;

export const CAPABILITY_KEYS: readonly CapabilityKey[] = CAPABILITY_DEFINITIONS.map(
  definition => definition.key
);

function isEnabledValue(value: unknown): boolean {
  return value === '1' || value === 'true' || value === true || value === 1;
}

/**
 * Resolves a snapshot from the canonical module selection and general settings.
 * Unknown/missing values fall back to the definition default (false for the
 * optional capabilities).
 */
export function resolveCapabilities(
  enabledModules: readonly ERPModule[],
  settings: Readonly<Record<string, unknown>> = {}
): CapabilitySnapshot {
  const modules = new Set(enabledModules);
  const snapshot = {} as Record<CapabilityKey, boolean>;
  for (const definition of CAPABILITY_DEFINITIONS) {
    if (definition.settingKey) {
      const raw = settings[definition.settingKey];
      snapshot[definition.key] = raw === undefined
        ? definition.defaultEnabled
        : isEnabledValue(raw);
      continue;
    }
    snapshot[definition.key] = definition.legacyModule
      ? modules.has(definition.legacyModule)
      : definition.defaultEnabled;
  }
  return snapshot;
}

export function capabilityLabel(key: CapabilityKey): string {
  return CAPABILITY_DEFINITIONS.find(definition => definition.key === key)?.label || key;
}

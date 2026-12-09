/**
 * POS profile and feature-flag registry (Phase 0 skeleton).
 *
 * Contract:
 * - Server-authoritative: `GET /api/capabilities` returns the resolved profile.
 * - Existing installs default to the current behaviour and every optional flag
 *   is OFF until an explicit pack/onboarding enables it.
 * - A flag is a feature switch, not an authorization boundary. Hiding a field
 *   never replaces a server-side check.
 * - The registry is pure and shared; it must not read the database.
 */
export const POS_PROFILES = ['SIMPLE', 'STANDARD', 'ADVANCED'] as const;
export type PosProfile = (typeof POS_PROFILES)[number];

export const CATALOGUE_MODES = ['TEXT', 'CARDS', 'IMAGES', 'MATRIX'] as const;
export type CatalogueMode = (typeof CATALOGUE_MODES)[number];

export const PRICING_MODES = ['RETAIL', 'TIERS', 'PRICE_LISTS'] as const;
export type PricingMode = (typeof PRICING_MODES)[number];

export const STOCK_MODES = ['SIMPLE', 'ORIGIN', 'LOCATIONS'] as const;
export type StockMode = (typeof STOCK_MODES)[number];

export const RECEIPT_MODES = ['THERMAL', 'A4', 'BOTH', 'DIGITAL'] as const;
export type ReceiptMode = (typeof RECEIPT_MODES)[number];

export type PosFlagKey =
  | 'pos.images'
  | 'pos.variant_matrix'
  | 'pos.serials'
  | 'pos.lots_expiry'
  | 'pos.scale'
  | 'pos.price_lists'
  | 'pos.delivery'
  | 'pos.loyalty'
  | 'pos.quotes'
  | 'pos.repairs'
  | 'pos.routes'
  | 'pos.table_service'
  | 'pos.multi_lane'
  | 'pos.bopis';

export type PosFlagPhase = 'P1' | 'P2' | 'P3' | 'P4' | 'P5';
export type PosFlagOwner = 'E1' | 'E2' | 'E3' | 'E4' | 'E7' | 'E8' | 'E9' | 'E13';

export interface PosFlagDefinition {
  key: PosFlagKey;
  label: string;
  description: string;
  /** General settings key. Defaults to `pos_flag_<slug>`. */
  settingKey: string;
  defaultEnabled: false;
  phase: PosFlagPhase;
  owner: PosFlagOwner;
  dependsOn: readonly PosFlagKey[];
  conflictsWith: readonly PosFlagKey[];
}

function flagSettingKey(key: PosFlagKey): string {
  return `pos_flag_${key.replace(/^pos\./, '').replace(/\./g, '_')}`;
}

export const POS_FLAG_DEFINITIONS: readonly PosFlagDefinition[] = [
  {
    key: 'pos.images',
    label: 'Images produits',
    description: 'Affiche les photos dans la grille du catalogue.',
    settingKey: flagSettingKey('pos.images'),
    defaultEnabled: false,
    phase: 'P1',
    owner: 'E2',
    dependsOn: [],
    conflictsWith: []
  },
  {
    key: 'pos.variant_matrix',
    label: 'Matrice de variantes',
    description: 'Sélecteur taille / couleur et stock par variante.',
    settingKey: flagSettingKey('pos.variant_matrix'),
    defaultEnabled: false,
    phase: 'P2',
    owner: 'E3',
    dependsOn: [],
    conflictsWith: []
  },
  {
    key: 'pos.serials',
    label: 'Numéros de série / IMEI',
    description: 'Capture et cycle de vie des numéros de série.',
    settingKey: flagSettingKey('pos.serials'),
    defaultEnabled: false,
    phase: 'P2',
    owner: 'E3',
    dependsOn: [],
    conflictsWith: []
  },
  {
    key: 'pos.lots_expiry',
    label: 'Lots et péremption',
    description: 'Sélection de lot, FEFO et alertes de péremption.',
    settingKey: flagSettingKey('pos.lots_expiry'),
    defaultEnabled: false,
    phase: 'P2',
    owner: 'E3',
    dependsOn: [],
    conflictsWith: []
  },
  {
    key: 'pos.scale',
    label: 'Balance / PLU',
    description: 'Articles pesés et codes PLU.',
    settingKey: flagSettingKey('pos.scale'),
    defaultEnabled: false,
    phase: 'P2',
    owner: 'E3',
    dependsOn: [],
    conflictsWith: []
  },
  {
    key: 'pos.price_lists',
    label: 'Listes de prix',
    description: 'Prix par client, canal, lieu ou période.',
    settingKey: flagSettingKey('pos.price_lists'),
    defaultEnabled: false,
    phase: 'P2',
    owner: 'E4',
    dependsOn: [],
    conflictsWith: []
  },
  {
    key: 'pos.delivery',
    label: 'Livraison au comptoir',
    description: 'Ligne de frais de livraison saisie au POS.',
    settingKey: 'pos_delivery_enabled',
    defaultEnabled: false,
    phase: 'P1',
    owner: 'E1',
    dependsOn: [],
    conflictsWith: []
  },
  {
    key: 'pos.loyalty',
    label: 'Fidélité et cartes cadeaux',
    description: 'Points, cartes cadeaux et passifs associés.',
    settingKey: flagSettingKey('pos.loyalty'),
    defaultEnabled: false,
    phase: 'P3',
    owner: 'E7',
    dependsOn: [],
    conflictsWith: []
  },
  {
    key: 'pos.quotes',
    label: 'Devis et acomptes',
    description: 'Devis, acomptes, commandes et layaway.',
    settingKey: flagSettingKey('pos.quotes'),
    defaultEnabled: false,
    phase: 'P3',
    owner: 'E8',
    dependsOn: [],
    conflictsWith: []
  },
  {
    key: 'pos.repairs',
    label: 'Réparations / RMA',
    description: 'Prise en charge, réparation et retour SAV.',
    settingKey: flagSettingKey('pos.repairs'),
    defaultEnabled: false,
    phase: 'P3',
    owner: 'E3',
    dependsOn: [],
    conflictsWith: []
  },
  {
    key: 'pos.routes',
    label: 'Tournées et visites',
    description: 'Tournées de vente, stock camion et preuve de livraison.',
    settingKey: flagSettingKey('pos.routes'),
    defaultEnabled: false,
    phase: 'P3',
    owner: 'E13',
    dependsOn: [],
    conflictsWith: ['pos.table_service']
  },
  {
    key: 'pos.table_service',
    label: 'Service à table',
    description: 'Tables, couverts et service sur place.',
    settingKey: flagSettingKey('pos.table_service'),
    defaultEnabled: false,
    phase: 'P3',
    owner: 'E1',
    dependsOn: [],
    conflictsWith: ['pos.routes']
  },
  {
    key: 'pos.multi_lane',
    label: 'Multi-lignes / superviseur',
    description: 'Postes caisses multiples et station superviseur.',
    settingKey: flagSettingKey('pos.multi_lane'),
    defaultEnabled: false,
    phase: 'P4',
    owner: 'E9',
    dependsOn: [],
    conflictsWith: []
  },
  {
    key: 'pos.bopis',
    label: 'BOPIS / retrait en magasin',
    description: 'Préparation, substitution et retrait de commande.',
    settingKey: flagSettingKey('pos.bopis'),
    defaultEnabled: false,
    phase: 'P3',
    owner: 'E8',
    dependsOn: ['pos.quotes'],
    conflictsWith: []
  }
];

export const POS_FLAG_KEYS: readonly PosFlagKey[] =
  POS_FLAG_DEFINITIONS.map(definition => definition.key);

export const POS_PROFILE_DEFAULTS = {
  pos_profile: 'STANDARD' as PosProfile,
  catalogue_mode: 'CARDS' as CatalogueMode,
  pricing_mode: 'RETAIL' as PricingMode,
  stock_mode: 'ORIGIN' as StockMode,
  receipt_mode: 'THERMAL' as ReceiptMode
};

/** All general-settings keys the registry reads, including every flag. */
export const POS_PROFILE_SETTING_KEYS: readonly string[] = [
  'pos_profile',
  'catalogue_mode',
  'pricing_mode',
  'stock_mode',
  'receipt_mode',
  ...POS_FLAG_DEFINITIONS.map(definition => definition.settingKey)
];

/** String defaults written/read through the general settings table. */
export const POS_PROFILE_SETTING_DEFAULTS: Readonly<Record<string, string>> = {
  pos_profile: POS_PROFILE_DEFAULTS.pos_profile,
  catalogue_mode: POS_PROFILE_DEFAULTS.catalogue_mode,
  pricing_mode: POS_PROFILE_DEFAULTS.pricing_mode,
  stock_mode: POS_PROFILE_DEFAULTS.stock_mode,
  receipt_mode: POS_PROFILE_DEFAULTS.receipt_mode,
  ...Object.fromEntries(
    POS_FLAG_DEFINITIONS.map(definition => [definition.settingKey, '0'])
  )
};

function isEnabledValue(value: unknown): boolean {
  return value === '1' || value === 'true' || value === true || value === 1;
}

function pickMode<T extends readonly string[]>(
  value: unknown,
  allowed: T,
  fallback: T[number]
): T[number] {
  const normalized = String(value ?? '').trim().toUpperCase();
  return (allowed as readonly string[]).includes(normalized)
    ? (normalized as T[number])
    : fallback;
}

export interface PosProfileWarning {
  key: PosFlagKey;
  type: 'DEPENDENCY' | 'CONFLICT';
  message: string;
}

export interface ResolvedPosProfile {
  pos_profile: PosProfile;
  catalogue_mode: CatalogueMode;
  pricing_mode: PricingMode;
  stock_mode: StockMode;
  receipt_mode: ReceiptMode;
  flags: Readonly<Record<PosFlagKey, boolean>>;
  activeFlags: readonly PosFlagKey[];
  warnings: readonly PosProfileWarning[];
}

/**
 * Resolves the server-authoritative profile. Unknown values fall back to the
 * current behaviour. A flag whose dependency is off, or that conflicts with an
 * enabled flag, is not effective and produces a warning instead of a crash.
 */
export function resolvePosProfile(
  settings: Readonly<Record<string, unknown>> = {}
): ResolvedPosProfile {
  const requested = {} as Record<PosFlagKey, boolean>;
  for (const definition of POS_FLAG_DEFINITIONS) {
    requested[definition.key] = isEnabledValue(settings[definition.settingKey]);
  }

  // Conflicts are resolved against the requested set, with the registry order
  // as the deterministic winner. Later conflicting flags are disabled.
  const disabledByConflict = new Map<PosFlagKey, PosFlagKey>();
  for (let index = 0; index < POS_FLAG_DEFINITIONS.length; index += 1) {
    const definition = POS_FLAG_DEFINITIONS[index];
    if (!requested[definition.key]) continue;
    for (const conflictKey of definition.conflictsWith) {
      if (!requested[conflictKey]) continue;
      const conflictIndex = POS_FLAG_DEFINITIONS.findIndex(row => row.key === conflictKey);
      if (conflictIndex === -1) continue;
      const loser = conflictIndex < index ? definition.key : conflictKey;
      const winner = loser === definition.key ? conflictKey : definition.key;
      if (!disabledByConflict.has(loser)) disabledByConflict.set(loser, winner);
    }
  }

  const warnings: PosProfileWarning[] = [];
  const flags = {} as Record<PosFlagKey, boolean>;
  for (const definition of POS_FLAG_DEFINITIONS) {
    flags[definition.key] = requested[definition.key] && !disabledByConflict.has(definition.key);
    if (!flags[definition.key] && disabledByConflict.has(definition.key)) {
      warnings.push({
        key: definition.key,
        type: 'CONFLICT',
        message: `${definition.label} est incompatible avec ${disabledByConflict.get(definition.key)}.`
      });
    }
  }

  // Dependencies are applied to the effective set; a dependent flag whose
  // dependency is off (for any reason) is not effective.
  for (const definition of POS_FLAG_DEFINITIONS) {
    if (!flags[definition.key]) continue;
    const missingDependency = definition.dependsOn.find(key => !flags[key]);
    if (missingDependency) {
      flags[definition.key] = false;
      warnings.push({
        key: definition.key,
        type: 'DEPENDENCY',
        message: `${definition.label} nécessite ${missingDependency}.`
      });
    }
  }

  const activeFlags = POS_FLAG_DEFINITIONS
    .map(definition => definition.key)
    .filter(key => flags[key]);

  return {
    pos_profile: pickMode(settings.pos_profile, POS_PROFILES, POS_PROFILE_DEFAULTS.pos_profile),
    catalogue_mode: pickMode(
      settings.catalogue_mode,
      CATALOGUE_MODES,
      POS_PROFILE_DEFAULTS.catalogue_mode
    ),
    pricing_mode: pickMode(settings.pricing_mode, PRICING_MODES, POS_PROFILE_DEFAULTS.pricing_mode),
    stock_mode: pickMode(settings.stock_mode, STOCK_MODES, POS_PROFILE_DEFAULTS.stock_mode),
    receipt_mode: pickMode(settings.receipt_mode, RECEIPT_MODES, POS_PROFILE_DEFAULTS.receipt_mode),
    flags,
    activeFlags,
    warnings
  };
}

export function posFlagLabel(key: PosFlagKey): string {
  return POS_FLAG_DEFINITIONS.find(definition => definition.key === key)?.label || key;
}

export function isPosFlagKey(value: unknown): value is PosFlagKey {
  return POS_FLAG_KEYS.includes(String(value || '').toLowerCase() as PosFlagKey);
}

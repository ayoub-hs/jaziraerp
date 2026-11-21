/**
 * Single source of truth for ERP modules, presets and route gates.
 *
 * Contract:
 * - Core is implicit. `enabled_modules` stores optional modules only.
 * - An empty array is a valid configuration and means "core only".
 * - Planned modules are reserved ids: they are never accepted until shipped.
 * - A module gates features, never a legal obligation.
 */

export type ERPModule =
  | 'manufacturing'
  | 'bookshop'
  | 'reseller'
  | 'commercial_paper'
  | 'management_reporting'
  | 'tej_withholding'
  | 'online_ordering';

export type PlannedModule =
  | 'restaurant'
  | 'grocery'
  | 'large_surface'
  | 'payroll'
  | 'einvoicing';

export type BusinessPreset = 'STORE' | 'BOOKSHOP' | 'MANUFACTURING' | 'RESELLER' | 'ALL';

export type ModuleGateMethods = 'WRITES' | 'ALL';

export interface ModuleDefinition {
  id: ERPModule;
  title: string;
  description: string;
  /** Cannot be disabled while the legal profile requires it (TEJ). */
  complianceLocked?: boolean;
}

export interface PlannedModuleDefinition {
  id: PlannedModule;
  title: string;
  description: string;
}

export interface ModuleGateDefinition {
  paths: readonly string[];
  methods: ModuleGateMethods;
}

/** Shipped modules that only change UI surfaces and own no API route. */
export const UI_ONLY_MODULES: readonly ERPModule[] = ['bookshop', 'reseller'];

export const SHIPPED_MODULES: readonly ERPModule[] = [
  'manufacturing',
  'bookshop',
  'reseller',
  'commercial_paper',
  'management_reporting',
  'tej_withholding',
  'online_ordering'
];

export const PLANNED_MODULES: readonly PlannedModule[] = [
  'restaurant',
  'grocery',
  'large_surface',
  'payroll',
  'einvoicing'
];

export const MODULE_DEFINITIONS: Readonly<Record<ERPModule, ModuleDefinition>> = {
  manufacturing: {
    id: 'manufacturing',
    title: 'Fabrication & Matières Premières',
    description: 'Matières premières, formulations, ordres de fabrication, emballages et consignes'
  },
  bookshop: {
    id: 'bookshop',
    title: 'Librairie & Services de Copie',
    description: 'Photocopie, impression, reliure, ISBN, fournitures scolaires et packs'
  },
  reseller: {
    id: 'reseller',
    title: 'Grossiste & Revendeur',
    description: 'Prix de gros, remises revendeur, commandes B2B et bons de livraison'
  },
  commercial_paper: {
    id: 'commercial_paper',
    title: 'Effets & Chèques',
    description: 'Portefeuille chèques et traites, encaissement, statuts et impression'
  },
  management_reporting: {
    id: 'management_reporting',
    title: 'Trésorerie & Pilotage',
    description: 'Dépenses, flux de trésorerie, valorisation du stock et Grand Livre'
  },
  tej_withholding: {
    id: 'tej_withholding',
    title: 'TEJ & Retenues à la Source',
    description: 'Certificats de retenue, dépôt TEJ, XML officiel et suivi des déclarations',
    complianceLocked: true
  },
  online_ordering: {
    id: 'online_ordering',
    title: 'Commandes en Ligne & Livraison',
    description: 'Commandes, zones de livraison, fiches de préparation et conversion en vente'
  }
};

export const PLANNED_MODULE_DEFINITIONS: Readonly<Record<PlannedModule, PlannedModuleDefinition>> = {
  restaurant: {
    id: 'restaurant',
    title: 'Restauration & Café',
    description: 'Tables, additions, modificateurs, cuisine et service en salle'
  },
  grocery: {
    id: 'grocery',
    title: 'Épicerie & Vente au Poids',
    description: 'Unités, pesée, PLU, étiquettes poids, lots et dates de péremption'
  },
  large_surface: {
    id: 'large_surface',
    title: 'Grande Surface & Retail',
    description: 'Promotions, fidélité, emplacements, démarque et étiquetage de masse'
  },
  payroll: {
    id: 'payroll',
    title: 'Paie & Ressources Humaines',
    description: 'Contrats, CNSS, IRPP, TFP, FOPROLOS et bulletins de paie'
  },
  einvoicing: {
    id: 'einvoicing',
    title: 'Facturation Électronique',
    description: 'Intégration TTN / El Fatoora et format TEIF'
  }
};

export const PRESET_IDS: readonly BusinessPreset[] = [
  'STORE',
  'BOOKSHOP',
  'MANUFACTURING',
  'RESELLER',
  'ALL'
];

export const PRESET_LABELS: Readonly<Record<BusinessPreset, string>> = {
  STORE: 'Boutique & Détail',
  BOOKSHOP: 'Librairie & Copie',
  MANUFACTURING: 'Fabrication & Chimie',
  RESELLER: 'Grossiste & B2B',
  ALL: 'Tous les Modules'
};

export const MODULE_PRESETS: Readonly<Record<BusinessPreset, readonly ERPModule[]>> = {
  STORE: ['management_reporting', 'commercial_paper', 'tej_withholding'],
  BOOKSHOP: ['bookshop', 'management_reporting', 'commercial_paper', 'tej_withholding'],
  MANUFACTURING: [
    'manufacturing',
    'management_reporting',
    'commercial_paper',
    'online_ordering',
    'tej_withholding'
  ],
  RESELLER: [
    'reseller',
    'management_reporting',
    'commercial_paper',
    'online_ordering',
    'tej_withholding'
  ],
  ALL: SHIPPED_MODULES
};

/**
 * Route groups each module owns. Modules without a gate are UI-only:
 * `bookshop` and `reseller` change surfaces, never API access.
 */
export const MODULE_GATES: Readonly<Partial<Record<ERPModule, ModuleGateDefinition>>> = {
  manufacturing: {
    paths: ['/api/materials', '/api/formulations', '/api/production', '/api/containers'],
    methods: 'WRITES'
  },
  commercial_paper: {
    paths: ['/api/commercial-paper'],
    methods: 'WRITES'
  },
  management_reporting: {
    paths: ['/api/accounting'],
    methods: 'WRITES'
  },
  tej_withholding: {
    paths: ['/api/withholding'],
    methods: 'WRITES'
  },
  online_ordering: {
    paths: ['/api/orders', '/api/delivery-zones', '/api/portal'],
    methods: 'WRITES'
  }
};

const SHIPPED_MODULE_SET: ReadonlySet<string> = new Set(SHIPPED_MODULES);
const PLANNED_MODULE_SET: ReadonlySet<string> = new Set(PLANNED_MODULES);

export function isShippedModule(value: unknown): value is ERPModule {
  return typeof value === 'string' && SHIPPED_MODULE_SET.has(value);
}

export function isPlannedModule(value: unknown): value is PlannedModule {
  return typeof value === 'string' && PLANNED_MODULE_SET.has(value);
}

export function isPreset(value: unknown): value is BusinessPreset {
  return typeof value === 'string' && (PRESET_IDS as readonly string[]).includes(value);
}

function toArray(input: unknown): unknown[] {
  if (Array.isArray(input)) return input;
  if (typeof input !== 'string') return [];
  const trimmed = input.trim();
  if (!trimmed) return [];
  try {
    const parsed = JSON.parse(trimmed);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Canonicalizes a stored module selection.
 * Unknown ids, retired ids and planned ids are dropped. Duplicates are removed.
 * Invalid input returns `[]` (core only), never "all modules".
 */
export function normalizeModules(input: unknown): ERPModule[] {
  const selected = new Set(toArray(input).filter(isShippedModule));
  return SHIPPED_MODULES.filter(module => selected.has(module));
}

export function presetModules(preset: BusinessPreset): ERPModule[] {
  return [...MODULE_PRESETS[preset]];
}

/** Returns the matching preset, or null when the selection is custom/core-only. */
export function presetForModules(input: unknown): BusinessPreset | null {
  const modules = normalizeModules(input);
  for (const preset of PRESET_IDS) {
    const expected = MODULE_PRESETS[preset];
    if (modules.length !== expected.length) continue;
    if (modules.every(module => expected.includes(module))) return preset;
  }
  return null;
}

export function isComplianceLocked(module: ERPModule): boolean {
  return MODULE_DEFINITIONS[module].complianceLocked === true;
}

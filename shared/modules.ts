/**
 * Single source of truth for ERP modules, presets and route gates.
 *
 * Contract:
 * - Core is implicit. `enabled_modules` stores optional modules only.
 * - An empty array is a valid configuration and means "core only".
 * - Planned modules are reserved ids: they are never accepted until shipped.
 * - A module gates features, never a legal obligation.
 * - Every optional surface must be declared here: server routes, history
 *   sources and non-tab UI actions. Back-office tab ownership lives in
 *   `shared/backofficeTabs.ts`.
 *
 * Adding a module-owned feature:
 * 1. Add its route group to `MODULE_DEFINITIONS[module].routes`.
 * 2. Add its UI surface to `surfaces` (or declare its tab in
 *    `shared/backofficeTabs.ts`).
 * 3. Add a history source if disabling the module would hide records.
 * 4. Run `moduleGateAudit.test.ts` and `Backoffice.moduleGating.test.tsx`.
 */

export type ERPModule =
  | 'manufacturing'
  | 'containers'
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

/** How complete the module's advertised surface is in this codebase. */
export type ModuleCoverage = 'COMPLETE' | 'PARTIAL';

/** How a declared UI surface behaves when its module is disabled. */
export type ModuleSurfaceBehavior = 'HIDE' | 'READ_ONLY' | 'PRESERVE';

export interface ModuleSurfaceDefinition {
  /** Stable id used by `isModuleSurfaceActive()`, e.g. `tej_withholding.purchase-certificate`. */
  id: string;
  title: string;
  /** Component or screen that owns the surface. */
  location: string;
  whenDisabled: ModuleSurfaceBehavior;
  note?: string;
}

export interface ModuleHistorySource {
  url: string;
  /** `array` counts rows; `count` reads a `{ count }` payload. */
  shape?: 'array' | 'count';
  /** Count only catalogue models with this `stock_role`. */
  filterStockRole?: string;
}

export interface ModuleHistoryDefinition {
  /** Singular label for the disable warning, e.g. "commande(s) en attente". */
  label: string;
  sources: readonly ModuleHistorySource[];
}

export interface ModuleDefinition {
  id: ERPModule;
  title: string;
  description: string;
  /** Cannot be disabled while the legal profile requires it (TEJ). */
  complianceLocked?: boolean;
  /** `COMPLETE` means the advertised surface is implemented; `PARTIAL` is a known gap. */
  coverage: ModuleCoverage;
  /** Server route prefixes owned by the module. Empty for UI-only modules. */
  routes: readonly string[];
  /** `WRITES` keeps historical reads available; `ALL` gates reads too. Ignored when `routes` is empty. */
  gate: ModuleGateMethods;
  /** Non-tab UI surfaces that still need an explicit module check. */
  surfaces: readonly ModuleSurfaceDefinition[];
  /** Endpoints counted before disabling a module that owns history. */
  history?: ModuleHistoryDefinition;
  /** Known limitation, shown in Settings → Modules when coverage is PARTIAL. */
  note?: string;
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

export const SHIPPED_MODULES: readonly ERPModule[] = [
  'manufacturing',
  'containers',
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
    description: 'Matières premières, formulations, ordres de fabrication et emballages',
    coverage: 'COMPLETE',
    routes: ['/api/production'],
    gate: 'WRITES',
    surfaces: [],
    history: {
      label: 'élément(s) de fabrication',
      sources: [
        {
          url: '/api/catalog-v2/products?active=all&limit=10000',
          filterStockRole: 'RAW_MATERIAL'
        },
        { url: '/api/production/batches' }
      ]
    }
  },
  containers: {
    id: 'containers',
    title: 'Consignes & Emballages',
    description: 'Types de contenants, prêts aux clients, retours et mouvements de stock',
    coverage: 'COMPLETE',
    routes: ['/api/containers'],
    gate: 'WRITES',
    surfaces: [],
    history: {
      label: 'contenant(s) / mouvement(s)',
      sources: [
        { url: '/api/containers' },
        { url: '/api/containers/loans' },
        { url: '/api/containers/transactions' }
      ]
    }
  },
  bookshop: {
    id: 'bookshop',
    title: 'Librairie & Services de Copie',
    description: 'Tarifs et vente de services copie, impression, plastification et reliure',
    coverage: 'COMPLETE',
    routes: [],
    gate: 'WRITES',
    surfaces: [
      {
        id: 'bookshop.service-prices',
        title: 'Tarifs copie / impression',
        location: 'Paramètres → Ventes & tarifs',
        whenDisabled: 'HIDE'
      },
      {
        id: 'bookshop.pos-services',
        title: 'Vente de services au comptoir',
        location: 'Caisse → Services',
        whenDisabled: 'HIDE'
      }
    ]
  },
  reseller: {
    id: 'reseller',
    title: 'Grossiste & Revendeur',
    description: 'Prix de gros, remises revendeur et création de clients revendeurs',
    coverage: 'COMPLETE',
    routes: [],
    gate: 'WRITES',
    surfaces: [
      {
        id: 'reseller.customer-enrollment',
        title: 'Création d’un client revendeur',
        location: 'Clients → Nouveau client',
        whenDisabled: 'HIDE'
      },
      {
        id: 'reseller.existing-pricing',
        title: 'Tarification des clients revendeurs existants',
        location: 'Caisse',
        whenDisabled: 'PRESERVE',
        note: 'Les fiches et la remise stockée restent en base ; les nouvelles ventes passent au tarif de gros jusqu’à réactivation.'
      }
    ],
    history: {
      label: 'client(s) revendeur',
      sources: [{ url: '/api/customers?type=RESELLER&active=all' }]
    }
  },
  commercial_paper: {
    id: 'commercial_paper',
    title: 'Effets & Chèques',
    description: 'Portefeuille chèques et traites, encaissement, statuts et impression',
    coverage: 'COMPLETE',
    routes: ['/api/commercial-paper'],
    gate: 'WRITES',
    surfaces: [
      {
        id: 'commercial_paper.sale-tender',
        title: 'Paiement chèque / traite à la caisse',
        location: 'Caisse → Encaissement',
        whenDisabled: 'PRESERVE',
        note: 'Le mode de paiement fait partie de la vente ; le portefeuille reste consultable et le tender reste accepté.'
      }
    ],
    history: {
      label: 'effet(s) de commerce',
      sources: [{ url: '/api/commercial-paper' }]
    }
  },
  management_reporting: {
    id: 'management_reporting',
    title: 'Trésorerie & Pilotage',
    description: 'Dépenses, flux de trésorerie, valorisation du stock et Grand Livre',
    coverage: 'COMPLETE',
    routes: ['/api/accounting'],
    gate: 'WRITES',
    surfaces: [],
    history: {
      label: 'dépense(s) / écriture(s)',
      sources: [{ url: '/api/accounting/expenses' }]
    }
  },
  tej_withholding: {
    id: 'tej_withholding',
    title: 'TEJ & Retenues à la Source',
    description: 'Certificats de retenue, dépôt TEJ, XML officiel et suivi des déclarations',
    complianceLocked: true,
    coverage: 'COMPLETE',
    routes: ['/api/withholding'],
    gate: 'WRITES',
    surfaces: [
      {
        id: 'tej_withholding.purchase-certificate',
        title: 'Certificat RS depuis un achat',
        location: 'Achats → Détail / création',
        whenDisabled: 'HIDE'
      }
    ],
    history: {
      label: 'certificat(s) de retenue',
      sources: [{ url: '/api/withholding' }]
    }
  },
  online_ordering: {
    id: 'online_ordering',
    title: 'Commandes en Ligne & Livraison',
    description: 'Commandes, zones de livraison, fiches de préparation et conversion en vente',
    coverage: 'COMPLETE',
    routes: ['/api/orders', '/api/delivery-zones', '/api/portal'],
    gate: 'WRITES',
    surfaces: [
      {
        id: 'online_ordering.delivery-zones',
        title: 'Zones de livraison',
        location: 'Paramètres → Livraison',
        whenDisabled: 'READ_ONLY',
        note: 'Le panneau reste visible et propose d’activer le module.'
      }
    ],
    history: {
      label: 'commande(s) en attente',
      sources: [{ url: '/api/orders/pending-count', shape: 'count' }]
    }
  }
};

/**
 * Modules that only change UI surfaces and own no API route. Derived from the
 * registry so a module cannot silently have a gate without declaring it.
 */
export const UI_ONLY_MODULES: readonly ERPModule[] = SHIPPED_MODULES.filter(
  module => MODULE_DEFINITIONS[module].routes.length === 0
);

/** Modules with a server-side write gate. */
export const GATED_MODULES: readonly ERPModule[] = SHIPPED_MODULES.filter(
  module => MODULE_DEFINITIONS[module].routes.length > 0
);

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
    'containers',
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
 * Route groups each module owns. Derived from `MODULE_DEFINITIONS` so the
 * server gate, the docs and the audit test cannot drift apart.
 */
export const MODULE_GATES: Readonly<Partial<Record<ERPModule, ModuleGateDefinition>>> =
  GATED_MODULES.reduce<Partial<Record<ERPModule, ModuleGateDefinition>>>((gates, module) => {
    const definition = MODULE_DEFINITIONS[module];
    gates[module] = { paths: definition.routes, methods: definition.gate };
    return gates;
  }, {});

export interface RegisteredModuleSurface extends ModuleSurfaceDefinition {
  module: ERPModule;
}

function buildModuleSurfaces(): Readonly<Record<string, RegisteredModuleSurface>> {
  const index: Record<string, RegisteredModuleSurface> = {};
  for (const module of SHIPPED_MODULES) {
    for (const surface of MODULE_DEFINITIONS[module].surfaces) {
      if (index[surface.id]) {
        throw new Error(`Duplicate module surface id: ${surface.id}`);
      }
      index[surface.id] = { ...surface, module };
    }
  }
  return index;
}

/** Index of every non-tab surface, keyed by its stable id. */
export const MODULE_SURFACES: Readonly<Record<string, RegisteredModuleSurface>> =
  buildModuleSurfaces();

export function getModuleSurface(id: string): RegisteredModuleSurface | undefined {
  return MODULE_SURFACES[id];
}

export function getModuleHistory(module: ERPModule): ModuleHistoryDefinition | null {
  return MODULE_DEFINITIONS[module].history ?? null;
}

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

import type { ERPModule } from './modules.js';

/**
 * Canonical back-office tab registry.
 *
 * This is the single source of truth for:
 * - the tab list and URL slug.
 * - which optional module owns a tab.
 * - what happens to the tab when that module is disabled.
 * - the role/session/capability gate that protects it.
 *
 * Every tab must be declared here. `BackofficeNav` and `Backoffice` derive
 * visibility from this table instead of checking modules ad hoc, and
 * `Backoffice.moduleGating.test.ts` fails when a tab is added without a
 * declaration.
 */

export const BACKOFFICE_TABS = [
  'DASHBOARD',
  'SALES',
  'ORDERS',
  'CATALOG',
  'MATERIALS',
  'PRODUCTION',
  'CUSTOMERS',
  'SUPPLIERS',
  'CONTAINERS',
  'COMMERCIAL_PAPER',
  'WITHHOLDING',
  'CASHIERS',
  'SESSIONS',
  'SECURITY',
  'EXCEPTIONS',
  'ACCOUNTING',
  'REPORTS',
  'BACKUPS',
  'ARCHIVES',
  'SETTINGS'
] as const;

export type BackofficeTab = (typeof BACKOFFICE_TABS)[number];

/** How a tab behaves when its owning module is disabled. */
export type ModuleTabBehavior = 'HIDE' | 'READ_ONLY';

export type BackofficeCapability =
  | 'manage_purchases'
  | 'view_reports'
  | 'manage_cashiers'
  | 'restore_backup'
  | 'manage_settings';

export interface BackofficeTabDefinition {
  /** Optional module that owns the tab. `null` means the tab is core. */
  module: ERPModule | null;
  /** Hidden or kept as a read-only history surface when the module is off. */
  whenModuleDisabled: ModuleTabBehavior;
  /** Must be an ADMIN session. */
  adminOnly?: boolean;
  /** Requires any valid session (cashier or admin). */
  requiresSession?: boolean;
  /** Additional capability required by the back-office permission model. */
  capability?: BackofficeCapability;
  /** Only useful when at least one of these modules is disabled (Archives). */
  requiresDisabledAny?: readonly ERPModule[];
}

export const BACKOFFICE_TAB_DEFINITIONS: Readonly<
  Record<BackofficeTab, BackofficeTabDefinition>
> = {
  DASHBOARD: { module: null, whenModuleDisabled: 'HIDE', adminOnly: true },
  SALES: { module: null, whenModuleDisabled: 'HIDE' },
  ORDERS: {
    module: 'online_ordering',
    whenModuleDisabled: 'READ_ONLY',
    requiresSession: true
  },
  CATALOG: { module: null, whenModuleDisabled: 'HIDE' },
  MATERIALS: {
    module: 'manufacturing',
    whenModuleDisabled: 'HIDE',
    adminOnly: true
  },
  PRODUCTION: {
    module: 'manufacturing',
    whenModuleDisabled: 'HIDE',
    adminOnly: true
  },
  CUSTOMERS: { module: null, whenModuleDisabled: 'HIDE' },
  SUPPLIERS: {
    module: null,
    whenModuleDisabled: 'HIDE',
    adminOnly: true,
    capability: 'manage_purchases'
  },
  CONTAINERS: {
    module: 'containers',
    whenModuleDisabled: 'READ_ONLY',
    adminOnly: true
  },
  COMMERCIAL_PAPER: {
    module: 'commercial_paper',
    whenModuleDisabled: 'READ_ONLY',
    adminOnly: true
  },
  WITHHOLDING: {
    module: 'tej_withholding',
    whenModuleDisabled: 'READ_ONLY',
    adminOnly: true
  },
  CASHIERS: {
    module: null,
    whenModuleDisabled: 'HIDE',
    adminOnly: true,
    capability: 'manage_cashiers'
  },
  SESSIONS: { module: null, whenModuleDisabled: 'HIDE', adminOnly: true },
  SECURITY: { module: null, whenModuleDisabled: 'HIDE', adminOnly: true },
  EXCEPTIONS: {
    module: null,
    whenModuleDisabled: 'HIDE',
    requiresSession: true,
    capability: 'view_reports'
  },
  ACCOUNTING: {
    module: 'management_reporting',
    whenModuleDisabled: 'HIDE',
    adminOnly: true
  },
  REPORTS: {
    module: null,
    whenModuleDisabled: 'HIDE',
    adminOnly: true,
    capability: 'view_reports'
  },
  BACKUPS: {
    module: null,
    whenModuleDisabled: 'HIDE',
    adminOnly: true,
    capability: 'restore_backup'
  },
  ARCHIVES: {
    module: null,
    whenModuleDisabled: 'READ_ONLY',
    adminOnly: true,
    requiresDisabledAny: ['manufacturing', 'management_reporting']
  },
  SETTINGS: {
    module: null,
    whenModuleDisabled: 'HIDE',
    adminOnly: true,
    capability: 'manage_settings'
  }
};

export interface BackofficeTabAccessContext {
  enabledModules: readonly ERPModule[];
  isAdmin: boolean;
  hasSession: boolean;
  capabilities: Partial<Record<BackofficeCapability, boolean>>;
}

/** Canonical deep link for a back-office tab, e.g. COMMERCIAL_PAPER -> /backoffice/commercial-paper. */
export function backofficeTabPath(tab: BackofficeTab): string {
  return `/backoffice/${tab.toLowerCase().replace(/_/g, '-')}`;
}

export function isBackofficeTab(value: string): value is BackofficeTab {
  return (BACKOFFICE_TABS as readonly string[]).includes(value);
}

export function readBackofficeTabFromPath(pathname: string): BackofficeTab | null {
  const match = /^\/backoffice\/([a-z0-9-]+)\/?$/i.exec(String(pathname || ''));
  if (!match) return null;
  const tab = match[1].toUpperCase().replace(/-/g, '_');
  return isBackofficeTab(tab) ? tab : null;
}

export function isBackofficePath(pathname: string): boolean {
  const value = String(pathname || '');
  return value === '/backoffice' || value.startsWith('/backoffice/');
}

/**
 * Module visibility only. Role/capability checks are in
 * `canAccessBackofficeTab`; this function answers whether the surface exists
 * at all for the current module selection.
 */
export function isBackofficeTabVisible(
  tab: BackofficeTab,
  enabledModules: readonly ERPModule[]
): boolean {
  const definition = BACKOFFICE_TAB_DEFINITIONS[tab];

  if (definition.requiresDisabledAny?.length) {
    if (!definition.requiresDisabledAny.some(module => !enabledModules.includes(module))) {
      return false;
    }
  }

  if (!definition.module) return true;
  if (definition.whenModuleDisabled === 'READ_ONLY') return true;
  return enabledModules.includes(definition.module);
}

/** True when the tab stays reachable but must render in consultation-only mode. */
export function isBackofficeTabReadOnly(
  tab: BackofficeTab,
  enabledModules: readonly ERPModule[]
): boolean {
  const definition = BACKOFFICE_TAB_DEFINITIONS[tab];
  return Boolean(
    definition.module &&
      definition.whenModuleDisabled === 'READ_ONLY' &&
      !enabledModules.includes(definition.module)
  );
}

/**
 * Full gate for navigation and shell access. A hidden module tab is never
 * accessible; a disabled-but-readable tab stays accessible in read-only mode.
 */
export function canAccessBackofficeTab(
  tab: BackofficeTab,
  context: BackofficeTabAccessContext
): boolean {
  if (!isBackofficeTabVisible(tab, context.enabledModules)) return false;

  const definition = BACKOFFICE_TAB_DEFINITIONS[tab];
  if (definition.adminOnly && !context.isAdmin) return false;
  if (definition.requiresSession && !context.hasSession) return false;
  if (definition.capability && !context.capabilities[definition.capability]) return false;
  return true;
}

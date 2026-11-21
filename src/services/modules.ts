import { getShopInfo, setCachedShopInfo } from './shopInfo.js';
import {
  MODULE_DEFINITIONS,
  MODULE_PRESETS,
  PRESET_IDS,
  PRESET_LABELS,
  SHIPPED_MODULES,
  isComplianceLocked,
  isPlannedModule,
  isPreset,
  isShippedModule,
  normalizeModules,
  presetForModules,
  presetModules,
  type BusinessPreset,
  type ERPModule
} from '../../shared/modules.js';

export type { BusinessPreset, ERPModule, PlannedModule } from '../../shared/modules.js';
export {
  MODULE_DEFINITIONS,
  MODULE_PRESETS,
  PRESET_IDS,
  PRESET_LABELS,
  SHIPPED_MODULES,
  isComplianceLocked,
  isPlannedModule,
  isPreset,
  isShippedModule,
  normalizeModules,
  presetForModules,
  presetModules
};

/** UI-facing labels kept in the legacy shape used by the settings panel. */
export const MODULE_LABELS: Record<ERPModule, { title: string; desc: string }> = Object.fromEntries(
  (Object.keys(MODULE_DEFINITIONS) as ERPModule[]).map(module => [
    module,
    {
      title: MODULE_DEFINITIONS[module].title,
      desc: MODULE_DEFINITIONS[module].description
    }
  ])
) as Record<ERPModule, { title: string; desc: string }>;

/**
 * Optional modules only. Core capabilities (sales, stock, cashiers, register,
 * purchases, documents, tax) are implicit and never listed here.
 */
export const ALL_MODULES: readonly ERPModule[] = SHIPPED_MODULES;

/**
 * Reads the enabled optional modules from the shop-info cache.
 *
 * - `''` / missing means "not configured yet": keep the shipped set visible
 *   until the first-run wizard writes an explicit selection.
 * - `'[]'` is a real configuration: core only.
 * - Invalid JSON is treated as core only, never as "all modules".
 * - The legacy `aljazira_enabled_modules` localStorage key is no longer read.
 */
export function getEnabledModules(): ERPModule[] {
  const shop = getShopInfo();
  const raw = shop.enabled_modules;
  const configured = shop.modules_configured === '1';

  // The shipped set is only an onboarding preview. After an explicit
  // configuration, a missing/empty/corrupt value fails closed to core-only.
  if (!configured && (raw === undefined || raw === null || raw === '')) {
    return [...SHIPPED_MODULES];
  }

  const modules = normalizeModules(raw);
  if (shop.withholding_agent === '1' && !modules.includes('tej_withholding')) {
    return normalizeModules([...modules, 'tej_withholding']);
  }
  return modules;
}

export function isModuleEnabled(module: ERPModule): boolean {
  return getEnabledModules().includes(module);
}

/**
 * Serializes module writes. Two overlapping toggles must not race their
 * optimistic cache writes/rollbacks: the last server state and the cache have
 * to agree even if the first request fails.
 */
let moduleSaveQueue: Promise<void> = Promise.resolve();

async function persistEnabledModules(
  modules: readonly ERPModule[],
  preset?: BusinessPreset | ''
): Promise<boolean> {
  const canonical = normalizeModules(modules);
  const jsonStr = JSON.stringify(canonical);
  const previous = getShopInfo();

  setCachedShopInfo({
    enabled_modules: jsonStr,
    modules_configured: '1',
    ...(preset !== undefined ? { business_preset: preset } : {})
  });

  const payload: Record<string, string> = {
    enabled_modules: jsonStr,
    modules_configured: '1'
  };
  if (preset !== undefined) payload.business_preset = preset;

  try {
    const res = await fetch('/api/settings/shop', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      setCachedShopInfo(previous);
      return false;
    }

    const saved = await res.json().catch(() => null);
    if (saved) setCachedShopInfo(saved);
    return true;
  } catch (err) {
    setCachedShopInfo(previous);
    console.warn('[Modules] Failed to persist module settings to server:', err);
    return false;
  }
}

/**
 * Persists the optional module selection to the server and refreshes the cache.
 * The server is the source of truth; localStorage is only a read-through cache.
 */
export function saveEnabledModules(
  modules: readonly ERPModule[],
  preset?: BusinessPreset | ''
): Promise<boolean> {
  const task = moduleSaveQueue.then(() => persistEnabledModules(modules, preset));
  moduleSaveQueue = task.then(() => undefined, () => undefined);
  return task;
}

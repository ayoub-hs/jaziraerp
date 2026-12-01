import { describe, expect, it } from 'vitest';
import {
  GATED_MODULES,
  MODULE_DEFINITIONS,
  MODULE_GATES,
  MODULE_PRESETS,
  MODULE_SURFACES,
  PLANNED_MODULES,
  PLANNED_MODULE_DEFINITIONS,
  PRESET_IDS,
  SHIPPED_MODULES,
  UI_ONLY_MODULES,
  getModuleHistory,
  isComplianceLocked,
  isPlannedModule,
  isPreset,
  isShippedModule,
  normalizeModules,
  presetForModules,
  presetModules
} from '../shared/modules.js';
import {
  BACKOFFICE_TABS,
  BACKOFFICE_TAB_DEFINITIONS,
  canAccessBackofficeTab,
  isBackofficeTabReadOnly,
  isBackofficeTabVisible
} from '../shared/backofficeTabs.js';

describe('shared module registry', () => {
  it('defines the shipped modules exactly, with no retired ids', () => {
    expect(SHIPPED_MODULES).toEqual([
      'manufacturing',
      'containers',
      'bookshop',
      'reseller',
      'commercial_paper',
      'management_reporting',
      'tej_withholding',
      'online_ordering'
    ]);
    expect(SHIPPED_MODULES).not.toContain('inventory');
    expect(SHIPPED_MODULES).not.toContain('treasury');
    expect(SHIPPED_MODULES).not.toContain('restaurant');
  });

  it('reserves planned modules and never treats them as shipped', () => {
    expect(PLANNED_MODULES).toEqual([
      'restaurant',
      'grocery',
      'large_surface',
      'payroll',
      'einvoicing'
    ]);
    for (const module of PLANNED_MODULES) {
      expect(isPlannedModule(module)).toBe(true);
      expect(isShippedModule(module)).toBe(false);
    }
  });

  it('has complete metadata for shipped and planned modules', () => {
    for (const module of SHIPPED_MODULES) {
      const definition = MODULE_DEFINITIONS[module];
      expect(definition.id).toBe(module);
      expect(definition.title.trim().length).toBeGreaterThan(0);
      expect(definition.description.trim().length).toBeGreaterThan(0);
    }
    for (const module of PLANNED_MODULES) {
      const definition = PLANNED_MODULE_DEFINITIONS[module];
      expect(definition.id).toBe(module);
      expect(definition.title.trim().length).toBeGreaterThan(0);
    }
    expect(Object.keys(MODULE_DEFINITIONS).sort()).toEqual([...SHIPPED_MODULES].sort());
    expect(Object.keys(PLANNED_MODULE_DEFINITIONS).sort()).toEqual([...PLANNED_MODULES].sort());
  });

  it('builds presets only from shipped modules, without duplicates', () => {
    for (const preset of PRESET_IDS) {
      const modules = MODULE_PRESETS[preset];
      expect(modules.length).toBeGreaterThan(0);
      expect(new Set(modules).size).toBe(modules.length);
      for (const module of modules) {
        expect(isShippedModule(module)).toBe(true);
      }
    }
    expect(MODULE_PRESETS.ALL).toEqual(SHIPPED_MODULES);
  });

  it('keeps TEJ in STORE and BOOKSHOP and online ordering in B2B presets', () => {
    expect(MODULE_PRESETS.STORE).toContain('tej_withholding');
    expect(MODULE_PRESETS.BOOKSHOP).toContain('tej_withholding');
    expect(MODULE_PRESETS.MANUFACTURING).toContain('online_ordering');
    expect(MODULE_PRESETS.RESELLER).toContain('online_ordering');
    expect(MODULE_PRESETS.STORE).not.toContain('online_ordering');
    expect(MODULE_PRESETS.BOOKSHOP).not.toContain('online_ordering');
  });

  it('accepts an empty selection as core-only', () => {
    expect(normalizeModules([])).toEqual([]);
    expect(normalizeModules('[]')).toEqual([]);
    expect(normalizeModules('')).toEqual([]);
    expect(normalizeModules(null)).toEqual([]);
    expect(normalizeModules(undefined)).toEqual([]);
    expect(normalizeModules({})).toEqual([]);
    expect(presetForModules([])).toBeNull();
  });

  it('normalizes arrays and JSON strings to canonical order', () => {
    expect(normalizeModules(['bookshop', 'manufacturing'])).toEqual(['manufacturing', 'bookshop']);
    expect(normalizeModules('["bookshop","manufacturing"]')).toEqual(['manufacturing', 'bookshop']);
    expect(normalizeModules(['bookshop', 'bookshop'])).toEqual(['bookshop']);
    expect(normalizeModules(['online_ordering', 'management_reporting'])).toEqual([
      'management_reporting',
      'online_ordering'
    ]);
  });

  it('drops unknown, retired and planned ids instead of failing open', () => {
    expect(
      normalizeModules(['inventory', 'treasury', 'restaurant', 'bookshop', 'not-a-module'])
    ).toEqual(['bookshop']);
    expect(normalizeModules(['inventory', 'treasury'])).toEqual([]);
    expect(normalizeModules('not json')).toEqual([]);
    expect(normalizeModules('{"module":"bookshop"}')).toEqual([]);
  });

  it('matches presets regardless of input order and reports custom selections', () => {
    for (const preset of PRESET_IDS) {
      expect(presetForModules(presetModules(preset))).toBe(preset);
      expect(presetForModules([...presetModules(preset)].reverse())).toBe(preset);
      expect(presetForModules(JSON.stringify(presetModules(preset)))).toBe(preset);
    }
    expect(presetForModules(['manufacturing'])).toBeNull();
    expect(presetForModules(['management_reporting', 'commercial_paper'])).toBeNull();
    expect(isPreset('STORE')).toBe(true);
    expect(isPreset('RESTAURANT')).toBe(false);
  });

  it('declares route gates with the right scope', () => {
    expect(MODULE_GATES.manufacturing?.methods).toBe('WRITES');
    expect(MODULE_GATES.manufacturing?.paths).toEqual(['/api/production']);
    expect(MODULE_GATES.containers).toEqual({
      paths: ['/api/containers'],
      methods: 'WRITES'
    });
    expect(MODULE_GATES.online_ordering).toEqual({
      paths: ['/api/orders', '/api/delivery-zones', '/api/portal'],
      methods: 'WRITES'
    });
    expect(MODULE_GATES.management_reporting?.paths).toEqual(['/api/accounting']);
    expect(MODULE_GATES.tej_withholding?.paths).toEqual(['/api/withholding']);
    expect(MODULE_GATES.bookshop).toBeUndefined();
    expect(MODULE_GATES.reseller).toBeUndefined();
  });

  it('marks TEJ as the only compliance-locked module', () => {
    expect(isComplianceLocked('tej_withholding')).toBe(true);
    for (const module of SHIPPED_MODULES.filter(module => module !== 'tej_withholding')) {
      expect(isComplianceLocked(module)).toBe(false);
    }
  });

  it('derives UI-only and gated modules from declared route ownership', () => {
    expect([...UI_ONLY_MODULES].sort()).toEqual(['bookshop', 'reseller']);
    expect([...GATED_MODULES].sort()).toEqual(
      [...SHIPPED_MODULES].filter(module => !UI_ONLY_MODULES.includes(module)).sort()
    );

    for (const module of SHIPPED_MODULES) {
      const definition = MODULE_DEFINITIONS[module];
      expect(definition.coverage, module).toMatch(/^(COMPLETE|PARTIAL)$/);
      if (definition.routes.length > 0) {
        expect(GATED_MODULES, module).toContain(module);
        expect(definition.gate, module).toBe('WRITES');
        expect(MODULE_GATES[module]?.paths, module).toEqual(definition.routes);
        expect(MODULE_GATES[module]?.methods, module).toBe(definition.gate);
      } else {
        expect(UI_ONLY_MODULES, module).toContain(module);
        expect(MODULE_GATES[module], module).toBeUndefined();
      }
    }
  });

  it('indexes every module surface once and keeps partial modules honest', () => {
    const ids = Object.keys(MODULE_SURFACES);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);

    for (const id of ids) {
      const surface = MODULE_SURFACES[id];
      expect(surface.id, id).toBe(id);
      expect(SHIPPED_MODULES, id).toContain(surface.module);
      expect(surface.id.startsWith(`${surface.module}.`), id).toBe(true);
      expect(surface.title.trim().length, id).toBeGreaterThan(0);
      expect(surface.location.trim().length, id).toBeGreaterThan(0);
    }

    const gatePaths = Object.values(MODULE_GATES).flatMap(gate => gate!.paths);
    expect(new Set(gatePaths).size, 'module route paths must not overlap').toBe(gatePaths.length);

    expect(MODULE_DEFINITIONS.bookshop.coverage).toBe('COMPLETE');
    expect(MODULE_SURFACES['bookshop.service-prices']).toBeTruthy();
    expect(MODULE_SURFACES['bookshop.pos-services']).toBeTruthy();
    expect(MODULE_DEFINITIONS.bookshop.note).toBeUndefined();
  });

  it('declares history sources only for modules that own persisted history', () => {
    expect(getModuleHistory('manufacturing')?.label).toMatch(/fabrication/i);
    expect(getModuleHistory('manufacturing')?.sources.length).toBeGreaterThan(0);
    expect(getModuleHistory('commercial_paper')?.sources).toEqual([
      { url: '/api/commercial-paper' }
    ]);
    expect(getModuleHistory('management_reporting')?.sources).toEqual([
      { url: '/api/accounting/expenses' }
    ]);
    expect(getModuleHistory('tej_withholding')?.sources).toEqual([
      { url: '/api/withholding' }
    ]);
    expect(getModuleHistory('online_ordering')?.sources).toEqual([
      { url: '/api/orders/pending-count', shape: 'count' }
    ]);
    expect(getModuleHistory('bookshop')).toBeNull();
    expect(getModuleHistory('reseller')?.label).toMatch(/revendeur/i);
    expect(getModuleHistory('reseller')?.sources).toEqual([
      { url: '/api/customers?type=RESELLER&active=all' }
    ]);
  });

  it('classifies every back-office tab and derives its module behavior', () => {
    for (const tab of BACKOFFICE_TABS) {
      const definition = BACKOFFICE_TAB_DEFINITIONS[tab];
      expect(definition, tab).toBeTruthy();
      if (definition.module) expect(SHIPPED_MODULES, tab).toContain(definition.module);
    }

    expect(isBackofficeTabVisible('PRODUCTION', [])).toBe(false);
    expect(isBackofficeTabVisible('PRODUCTION', ['manufacturing'])).toBe(true);
    expect(isBackofficeTabReadOnly('PRODUCTION', [])).toBe(false);
    expect(isBackofficeTabVisible('CONTAINERS', [])).toBe(true);
    expect(isBackofficeTabReadOnly('CONTAINERS', [])).toBe(true);
    expect(isBackofficeTabVisible('CONTAINERS', ['containers'])).toBe(true);
    expect(isBackofficeTabReadOnly('CONTAINERS', ['containers'])).toBe(false);
    expect(isBackofficeTabVisible('COMMERCIAL_PAPER', [])).toBe(true);
    expect(isBackofficeTabReadOnly('COMMERCIAL_PAPER', [])).toBe(true);
    expect(isBackofficeTabVisible('ORDERS', [])).toBe(true);
    expect(isBackofficeTabReadOnly('ORDERS', [])).toBe(true);
    expect(isBackofficeTabVisible('ACCOUNTING', [])).toBe(false);
    expect(isBackofficeTabVisible('ARCHIVES', [])).toBe(true);
    expect(isBackofficeTabVisible('ARCHIVES', ['manufacturing', 'management_reporting'])).toBe(false);
  });

  it('keeps tab access aligned with role, session and capability gates', () => {
    const base = {
      enabledModules: [],
      isAdmin: false,
      hasSession: false,
      capabilities: {}
    };

    expect(canAccessBackofficeTab('CATALOG', base)).toBe(true);
    expect(canAccessBackofficeTab('DASHBOARD', base)).toBe(false);
    expect(canAccessBackofficeTab('ORDERS', base)).toBe(false);
    expect(canAccessBackofficeTab('ORDERS', { ...base, hasSession: true })).toBe(true);
    expect(
      canAccessBackofficeTab('SETTINGS', {
        ...base,
        isAdmin: true,
        capabilities: { manage_settings: true }
      })
    ).toBe(true);
    expect(
      canAccessBackofficeTab('SETTINGS', {
        ...base,
        isAdmin: true,
        capabilities: { manage_settings: false }
      })
    ).toBe(false);
  });
});

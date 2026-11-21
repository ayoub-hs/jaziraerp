import { describe, expect, it } from 'vitest';
import {
  MODULE_DEFINITIONS,
  MODULE_GATES,
  MODULE_PRESETS,
  PLANNED_MODULES,
  PLANNED_MODULE_DEFINITIONS,
  PRESET_IDS,
  SHIPPED_MODULES,
  isComplianceLocked,
  isPlannedModule,
  isPreset,
  isShippedModule,
  normalizeModules,
  presetForModules,
  presetModules
} from '../shared/modules.js';

describe('shared module registry', () => {
  it('defines the shipped modules exactly, with no retired ids', () => {
    expect(SHIPPED_MODULES).toEqual([
      'manufacturing',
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
    expect(MODULE_GATES.manufacturing?.paths).toEqual([
      '/api/materials',
      '/api/formulations',
      '/api/production',
      '/api/containers'
    ]);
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
});

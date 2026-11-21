import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  MODULE_GATES,
  MODULE_PRESETS,
  PRESET_IDS,
  SHIPPED_MODULES,
  UI_ONLY_MODULES,
  presetForModules,
  presetModules,
  type ERPModule
} from '../../shared/modules.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const UI_ONLY = new Set<ERPModule>(UI_ONLY_MODULES);

describe('module model invariants', () => {
  it('keeps every preset canonical and limited to shipped modules', () => {
    for (const preset of PRESET_IDS) {
      const modules = presetModules(preset);
      expect(modules.every(module => SHIPPED_MODULES.includes(module))).toBe(true);
      expect(presetForModules(modules)).toBe(preset);
    }
    expect([...MODULE_PRESETS.ALL].sort()).toEqual([...SHIPPED_MODULES].sort());
  });

  it('gives every shipped non-UI module a route gate and every UI-only module none', () => {
    for (const module of SHIPPED_MODULES) {
      if (UI_ONLY.has(module)) {
        expect(MODULE_GATES[module]).toBeUndefined();
      } else {
        expect(MODULE_GATES[module], `missing gate for ${module}`).toBeDefined();
        expect(MODULE_GATES[module]!.paths.length).toBeGreaterThan(0);
      }
    }
  });

  it('mounts every declared gate path with its requireModule guard', () => {
    const source = fs.readFileSync(path.join(__dirname, '../index.ts'), 'utf8');
    for (const [module, gate] of Object.entries(MODULE_GATES)) {
      for (const routePath of gate!.paths) {
        expect(source, `${module} ${routePath}`).toContain(
          `app.use('${routePath}', requireModule('${module}')`
        );
      }
    }
  });

  it('never mounts an optional router without its guard', () => {
    const source = fs.readFileSync(path.join(__dirname, '../index.ts'), 'utf8');
    const optionalRouters: Record<string, ERPModule> = {
      materialsRouter: 'manufacturing',
      formulationsRouter: 'manufacturing',
      productionRouter: 'manufacturing',
      containersRouter: 'manufacturing',
      commercialPaperRouter: 'commercial_paper',
      accountingRouter: 'management_reporting',
      withholdingRouter: 'tej_withholding',
      clientOrdersRouter: 'online_ordering',
      deliveryZonesRouter: 'online_ordering',
      portalIngestRouter: 'online_ordering'
    };

    for (const [router, module] of Object.entries(optionalRouters)) {
      const mounts = source
        .split('\n')
        .filter(line => line.includes(`app.use(`) && line.includes(router));
      expect(mounts.length, `no mount found for ${router}`).toBeGreaterThan(0);
      for (const mount of mounts) {
        expect(mount, `${router} must be gated by ${module}`).toContain(
          `requireModule('${module}')`
        );
      }
    }
  });
});

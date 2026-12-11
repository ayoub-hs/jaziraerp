import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  MODULE_DEFINITIONS,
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

/**
 * Every `/api` mount must be classified here or owned by a module gate. A new
 * router that is neither fails the audit instead of silently bypassing the
 * module contract.
 */
const CORE_API_MOUNTS = new Set([
  '/api',
  '/api/backups/restore',
  '/api/auth',
  '/api/security',
  '/api/backups',
  '/api/customers',
  '/api/suppliers',
  '/api/purchases',
  '/api/register',
  '/api/sales',
  '/api/refunds',
  '/api/inventory',
  '/api/sync',
  '/api/pos',
  '/api/hardware',
  '/api/categories',
  '/api/reports',
  '/api/settings',
  '/api/version',
  '/api/support',
  '/api/catalog-v2',
  '/api/bundles',
  '/api/cashiers',
  '/api/tax',
  '/api/promotions',
  '/api/loyalty',
  '/api/credit-notes',
  '/api/purchase-returns',
  '/api/exports',
  '/api/fiscal',
  '/api/fiscal-invoices',
  '/api/capabilities',
  '/api/import'
]);

function modulePaths(): Map<string, ERPModule> {
  const paths = new Map<string, ERPModule>();
  for (const [module, gate] of Object.entries(MODULE_GATES)) {
    for (const routePath of gate!.paths) paths.set(routePath, module as ERPModule);
  }
  return paths;
}

function mountedApiLines(): Array<{ line: string; path: string }> {
  const source = fs.readFileSync(path.join(__dirname, '../index.ts'), 'utf8');
  return source
    .split('\n')
    .filter(line => line.includes('app.use(') && /app\.use\('\/api(?:\/|')/.test(line))
    .map(line => ({ line, path: /app\.use\('([^']+)'/.exec(line)?.[1] || '' }))
    .filter(entry => entry.path === '/api' || entry.path.startsWith('/api/'));
}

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
      productionV2Router: 'manufacturing',
      containersRouter: 'containers',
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

  it('classifies every mounted /api router as core or module-owned', () => {
    const owned = modulePaths();
    const mounts = mountedApiLines();
    expect(mounts.length).toBeGreaterThan(20);

    for (const { line, path: routePath } of mounts) {
      const module = owned.get(routePath);
      if (module) {
        expect(line, `${routePath} must be gated by ${module}`).toContain(
          `requireModule('${module}')`
        );
      } else {
        expect(CORE_API_MOUNTS.has(routePath), `classify ${routePath} as core or module`).toBe(true);
      }
    }
  });

  it('mounts the endpoint behind every module history source', () => {
    const mounted = new Set([...CORE_API_MOUNTS, ...modulePaths().keys()]);
    for (const module of SHIPPED_MODULES) {
      const history = MODULE_DEFINITIONS[module].history;
      for (const source of history?.sources ?? []) {
        const pathname = new URL(source.url, 'http://localhost').pathname;
        const prefix = pathname.split('/').slice(0, 3).join('/');
        expect(
          mounted.has(prefix) || mounted.has(pathname),
          `${module} history source ${source.url} is not mounted`
        ).toBe(true);
      }
    }
  });

  it('keeps UI-only modules out of the server gate registry', () => {
    for (const module of UI_ONLY_MODULES) {
      expect(MODULE_DEFINITIONS[module].routes, module).toEqual([]);
      expect(MODULE_GATES[module], module).toBeUndefined();
    }
  });
});

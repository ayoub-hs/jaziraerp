import { NextFunction, Request, Response } from 'express';
import { getDb } from '../db/index.js';
import {
  MODULE_DEFINITIONS,
  MODULE_GATES,
  normalizeModules,
  type ERPModule
} from '../../shared/modules.js';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Server-side module state. Missing, empty or invalid settings mean core-only:
 * the first-run wizard must write an explicit selection before module routes
 * are reachable.
 */
export function getEnabledModulesFromDb(db = getDb()): ERPModule[] {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'enabled_modules'").get() as
    | { value?: string }
    | undefined;
  return normalizeModules(row?.value ?? '');
}

export function isModuleEnabledInDb(module: ERPModule, db = getDb()): boolean {
  return getEnabledModulesFromDb(db).includes(module);
}

/**
 * Guards a module's route group according to `MODULE_GATES`.
 *
 * - `WRITES` modules keep reads, exports and historical printing available.
 * - `ALL` modules (online ordering) gate reads too, because the module is the
 *   surface itself.
 * - OPTIONS always passes so CORS preflight is never blocked.
 */
export function requireModule(module: ERPModule) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.method === 'OPTIONS') {
      next();
      return;
    }

    const gate = MODULE_GATES[module];
    if (!gate) {
      // UI-only module: no route ownership to enforce.
      next();
      return;
    }

    if (gate.methods === 'WRITES' && !MUTATING_METHODS.has(req.method)) {
      next();
      return;
    }

    if (isModuleEnabledInDb(module)) {
      next();
      return;
    }

    res.status(403).json({
      error: `Module ${MODULE_DEFINITIONS[module].title} désactivé.`,
      code: 'MODULE_DISABLED',
      module
    });
  };
}

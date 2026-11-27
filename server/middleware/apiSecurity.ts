import { Request, Response, NextFunction } from 'express';
import { getDb } from '../db/index.js';
import { isValidPinHash } from '../routes/auth.js';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Paths that must stay reachable while the register is locked:
 * - auth: status/unlock/setup/change (setup only works before configuration)
 * - backups/restore: disaster recovery, guarded by its own master-password check
 * - health: liveness probe used by the launcher
 * - portal/orders: a separate-node machine ingest that only creates a NEW order;
 *   it touches no stock, cash or register state, and the owner processes it
 *   after unlocking. It has its own rotating token.
 */
const LOCK_ALLOWLIST = new Set([
  '/api/health',
  '/api/auth/status',
  '/api/auth/unlock',
  '/api/auth/setup',
  '/api/backups/restore',
  '/api/portal/orders'
]);

function fullPath(req: Request): string {
  return (req.originalUrl || req.url).split('?')[0];
}

/** True for 127.0.0.1 / ::1 / localhost, with or without a port. */
function isLoopbackHost(host: string | undefined): boolean {
  if (!host) return false;
  const hostname = host.split(':')[0].replace(/^\[|\]$/g, '').toLowerCase();
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
}

/**
 * API responses carry sales, customers and settings; none of it may be cached
 * by the browser or an intermediary. The public catalogue pulls are the only
 * exception: they are products-only and may be privately revalidated with ETag.
 */
const PRIVATE_CATALOG_PATHS = new Set([
  '/api/catalog-v2/bootstrap',
  '/api/sync/pull'
]);

export function apiHeaders(req: Request, res: Response, next: NextFunction): void {
  const path = (req.originalUrl || req.url).split('?')[0];
  if (req.method === 'GET' && PRIVATE_CATALOG_PATHS.has(path)) {
    res.setHeader('Cache-Control', 'private, no-cache');
  } else {
    res.setHeader('Cache-Control', 'no-store');
  }
  next();
}

/**
 * Rejects cross-site state-changing requests.
 *
 * CORS only stops cross-origin *reads*; a bodyless POST such as
 * `/api/auth/lock` is a "simple request" that any page can submit without a
 * preflight. Browsers attach `Origin` (or `Sec-Fetch-Site`) to those requests,
 * so a request is accepted only when it is same-origin or on the allowlist.
 * Requests with no Origin at all (curl, native clients, server-side sync) are
 * allowed — they are not subject to browser CSRF.
 */
export function originGuard(allowedOrigins: string[]) {
  const allowed = new Set(allowedOrigins);
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!MUTATING_METHODS.has(req.method)) {
      next();
      return;
    }

    const origin = req.get('origin');
    const fetchSite = req.get('sec-fetch-site');

    if (fetchSite === 'cross-site') {
      res.status(403).json({ error: 'Requête intersite refusée.' });
      return;
    }

    if (!origin) {
      next();
      return;
    }

    if (allowed.has(origin)) {
      next();
      return;
    }

    try {
      // Same-origin requests must pass even behind `tailscale serve`, where
      // req.protocol is http but the browser's origin is https.
      const originHost = new URL(origin).host;
      if (originHost && originHost === req.get('host')) {
        next();
        return;
      }
      // Vite dev server proxies to 127.0.0.1:3000 with changeOrigin, so the
      // browser origin (localhost:5174) and Host header differ by port.
      if (isLoopbackHost(originHost) && isLoopbackHost(req.get('host'))) {
        next();
        return;
      }
    } catch {
      // fall through to rejection
    }

    res.status(403).json({ error: 'Origine non autorisée.' });
  };
}

/**
 * Enforces the register lock server-side.
 *
 * `is_locked` used to be written by /api/auth/lock and read only by
 * /api/auth/status, so the lock screen was cosmetic: every write endpoint
 * stayed usable from another tab, the phone or a tailnet peer. Writes are now
 * rejected with 423 until the register is unlocked. Deployments that never
 * configured auth are unaffected.
 */
export function lockGuard(req: Request, res: Response, next: NextFunction): void {
  if (!MUTATING_METHODS.has(req.method)) {
    next();
    return;
  }
  if (LOCK_ALLOWLIST.has(fullPath(req))) {
    next();
    return;
  }

  const db = getDb();
  const pinHashRow = db.prepare("SELECT value FROM settings WHERE key = 'pin_hash'").get() as
    | { value: string }
    | undefined;
  const configuredRow = db.prepare("SELECT value FROM settings WHERE key = 'is_auth_configured'").get() as
    | { value: string }
    | undefined;
  const configured =
    configuredRow?.value === 'true' || isValidPinHash(pinHashRow?.value);
  if (!configured) {
    next();
    return;
  }

  const lockRow = db.prepare("SELECT value FROM settings WHERE key = 'is_locked'").get() as
    | { value: string }
    | undefined;
  if (lockRow?.value === 'true') {
    res.status(423).json({
      error: 'Session verrouillée. Déverrouillez la caisse pour continuer.',
      locked: true
    });
    return;
  }

  next();
}

/**
 * Router-level guard for admin surfaces (backup management) that must also be
 * unreadable while the register is locked. The restore endpoint mounts before
 * this guard because it authenticates with the master password.
 */
export function requireUnlocked(req: Request, res: Response, next: NextFunction): void {
  const db = getDb();
  const pinHashRow = db.prepare("SELECT value FROM settings WHERE key = 'pin_hash'").get() as
    | { value: string }
    | undefined;
  const configuredRow = db.prepare("SELECT value FROM settings WHERE key = 'is_auth_configured'").get() as
    | { value: string }
    | undefined;
  const configured = configuredRow?.value === 'true' || isValidPinHash(pinHashRow?.value);
  if (!configured) {
    next();
    return;
  }
  const lockRow = db.prepare("SELECT value FROM settings WHERE key = 'is_locked'").get() as
    | { value: string }
    | undefined;
  if (lockRow?.value === 'true') {
    res.status(423).json({
      error: 'Session verrouillée. Déverrouillez la caisse pour continuer.',
      locked: true
    });
    return;
  }
  next();
}

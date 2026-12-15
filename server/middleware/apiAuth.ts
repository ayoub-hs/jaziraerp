import { NextFunction, Request, Response } from 'express';
import { requireSession } from './adminGuard.js';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Writes that authenticate themselves instead of using a bearer session:
 * - auth setup/unlock/login/change (the route verifies the current secret)
 * - portal ingest (separate rotating token)
 * - backup restore (master password, must work while locked)
 * - cashier PIN verification (read-only credential check with lockout)
 */
const SELF_AUTHENTICATED_WRITES = new Set([
  'POST /api/auth/setup',
  'POST /api/auth/unlock',
  'POST /api/auth/session',
  'POST /api/auth/change',
  'POST /api/portal/orders',
  'POST /api/orders',
  'POST /api/backups/restore',
  'POST /api/cashiers/verify-pin'
]);

function requestPath(req: Request): string {
  return (req.originalUrl || req.url).split('?')[0];
}

/**
 * App-wide write gate. Reads stay available for the POS/PWA bootstrap; every
 * state-changing request needs a bearer session unless it is one of the
 * self-authenticated endpoints above. There is deliberately no
 * REQUIRE_AUTH escape hatch (T33): a loopback bind can still be exposed by
 * Tailscale Serve or a reverse proxy, so writes always need a session.
 */
export function requireWriteSession(req: Request, res: Response, next: NextFunction): void {
  if (!MUTATING_METHODS.has(req.method)) {
    next();
    return;
  }
  const key = `${req.method.toUpperCase()} ${requestPath(req)}`;
  if (SELF_AUTHENTICATED_WRITES.has(key)) {
    next();
    return;
  }

  requireSession(req, res, next);
}

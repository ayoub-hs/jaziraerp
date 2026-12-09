import { NextFunction, Request, Response } from 'express';
import { findSessionByToken, findDeviceToken, type AuthContext } from '../services/sessionService.js';
import { roleHasCapability, type RoleCapabilities } from '../../shared/roles.js';

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export function bearerToken(req: Request): string | null {
  const header = req.get('authorization') || '';
  if (!header.toLowerCase().startsWith('bearer ')) return null;
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
}

/** Long-lived cashier device credential; never an ADMIN credential. */
export function deviceToken(req: Request): string | null {
  const token = String(req.get('x-device-token') || '').trim();
  return token.length > 0 ? token : null;
}

function resolveSession(req: Request): AuthContext | null {
  // Upstream middleware may already have resolved the session (tests, internal
  // mounts). Clients cannot set `req.auth` directly.
  if (req.auth) return req.auth;

  const token = bearerToken(req);
  if (token) {
    const session = findSessionByToken(token);
    if (session) {
      req.auth = {
        session_id: session.id,
        cashier_id: session.cashier_id,
        cashier_name: session.cashier_name,
        role: session.role
      };
      return req.auth;
    }
  }

  const device = deviceToken(req);
  if (device) {
    const deviceAuth = findDeviceToken(device);
    if (deviceAuth) {
      req.auth = deviceAuth;
      return req.auth;
    }
  }
  return null;
}

/**
 * Attaches req.auth when a valid bearer token is present, but never rejects.
 * Used app-wide so sales/refunds can attribute the actor when a cashier session
 * exists, while public routes keep working without one.
 */
export function optionalSession(req: Request, _res: Response, next: NextFunction): void {
  resolveSession(req);
  next();
}

/** Requires a valid session, regardless of role. */
export function requireSession(req: Request, res: Response, next: NextFunction): void {
  if (process.env.REQUIRE_AUTH === '0') {
    next();
    return;
  }
  if (resolveSession(req)) {
    next();
    return;
  }
  res.status(401).json({
    error: 'Session requise. Connectez-vous pour continuer.',
    code: 'AUTH_REQUIRED'
  });
}

/** Requires a valid ADMIN session. */
export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const auth = resolveSession(req);
  if (!auth) {
    res.status(401).json({
      error: 'Session administrateur requise. Connectez-vous pour continuer.',
      code: 'AUTH_REQUIRED'
    });
    return;
  }
  if (auth.role !== 'ADMIN') {
    res.status(403).json({
      error: 'Privilèges administrateur requis.',
      code: 'ADMIN_REQUIRED'
    });
    return;
  }
  next();
}

/** Requires an ADMIN or MANAGER session (operational supervision). */
export function requireManager(req: Request, res: Response, next: NextFunction): void {
  const auth = resolveSession(req);
  if (!auth) {
    res.status(401).json({
      error: 'Session responsable requise. Connectez-vous pour continuer.',
      code: 'AUTH_REQUIRED'
    });
    return;
  }
  if (auth.role !== 'ADMIN' && auth.role !== 'MANAGER') {
    res.status(403).json({
      error: 'Privilèges responsable requis.',
      code: 'MANAGER_REQUIRED'
    });
    return;
  }
  next();
}

/**
 * Requires an explicit operational capability. This is the route-level
 * replacement for scattered role comparisons; settings/security/master stay on
 * `requireAdmin`.
 */
export function requireCapability(capability: keyof RoleCapabilities) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const auth = resolveSession(req);
    if (!auth) {
      res.status(401).json({
        error: 'Session requise. Connectez-vous pour continuer.',
        code: 'AUTH_REQUIRED'
      });
      return;
    }
    if (!roleHasCapability(auth.role, capability)) {
      res.status(403).json({
        error: 'Cette action nécessite une autorisation supplémentaire.',
        code: 'CAPABILITY_REQUIRED',
        capability
      });
      return;
    }
    next();
  };
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Mount-level guard for a router that mixes public reads with privileged
 * writes. GET/HEAD/OPTIONS stay available (the POS catalogue reads them); a
 * mutating method requires an ADMIN session.
 */
export function requireAdminForWrites(req: Request, res: Response, next: NextFunction): void {
  if (!MUTATING_METHODS.has(req.method)) {
    next();
    return;
  }
  if (process.env.REQUIRE_AUTH === '0') {
    next();
    return;
  }
  requireAdmin(req, res, next);
}

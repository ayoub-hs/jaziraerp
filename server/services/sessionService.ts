import crypto from 'crypto';
import { getDb } from '../db/index.js';
import type { SessionRole } from '../../shared/roles.js';

export type { SessionRole } from '../../shared/roles.js';

export interface AuthSession {
  id: string;
  cashier_id: string | null;
  cashier_name: string;
  role: SessionRole;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  revoked_at: string | null;
}

export interface AuthContext {
  session_id: string;
  cashier_id: string | null;
  cashier_name: string;
  role: SessionRole;
  device_id?: string | null;
}

export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
/** A manager runs a shift; the session is privileged but not a master session. */
export const MANAGER_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
/**
 * A cashier device is often offline. A 7-day sliding session is the interim
 * device credential until the dedicated revocable device-token flow lands; the
 * ADMIN/master session stays at 12h.
 */
export const CASHIER_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Device credential survives a long offline stretch; revocable server-side. */
export const DEVICE_TOKEN_TTL_MS = 90 * 24 * 60 * 60 * 1000;
const SLIDING_REFRESH_MS = 5 * 60 * 1000;

function ttlForRole(role: SessionRole): number {
  if (role === 'CASHIER') return CASHIER_SESSION_TTL_MS;
  if (role === 'MANAGER') return MANAGER_SESSION_TTL_MS;
  return SESSION_TTL_MS;
}

/**
 * Privileged sessions idle out. ADMIN defaults to 15 minutes; a MANAGER needs
 * enough time to serve a queue, so the explicit default is 30 minutes.
 */
function privilegedIdleMs(role: SessionRole): number | null {
  if (role === 'ADMIN') {
    return Math.max(1, Number(process.env.ADMIN_IDLE_TIMEOUT_MINUTES || 15)) * 60 * 1000;
  }
  if (role === 'MANAGER') {
    return Math.max(1, Number(process.env.MANAGER_IDLE_TIMEOUT_MINUTES || 30)) * 60 * 1000;
  }
  return null;
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function createSession(
  input: {
    cashier_id?: string | null;
    cashier_name: string;
    role: SessionRole;
    user_agent?: string | null;
    ip?: string | null;
    ttl_ms?: number;
  },
  db = getDb()
): { token: string; session: AuthSession } {
  const token = crypto.randomBytes(32).toString('hex');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + (input.ttl_ms ?? ttlForRole(input.role))).toISOString();
  const id = crypto.randomUUID();

  db.prepare(`
    INSERT INTO auth_sessions (
      id, token_hash, cashier_id, cashier_name, role,
      created_at, last_seen_at, expires_at, revoked_at, user_agent, ip
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
  `).run(
    id,
    hashSessionToken(token),
    input.cashier_id ?? null,
    input.cashier_name,
    input.role,
    now.toISOString(),
    now.toISOString(),
    expiresAt,
    input.user_agent ?? null,
    input.ip ?? null
  );

  return {
    token,
    session: {
      id,
      cashier_id: input.cashier_id ?? null,
      cashier_name: input.cashier_name,
      role: input.role,
      created_at: now.toISOString(),
      last_seen_at: now.toISOString(),
      expires_at: expiresAt,
      revoked_at: null
    }
  };
}

export function findSessionByToken(token: string, db = getDb()): AuthSession | null {
  const row = db.prepare(`
    SELECT id, cashier_id, cashier_name, role, created_at, last_seen_at,
           expires_at, revoked_at
    FROM auth_sessions
    WHERE token_hash = ?
  `).get(hashSessionToken(token)) as AuthSession | undefined;

  if (!row || row.revoked_at) return null;

  const now = Date.now();
  const expiresAt = new Date(row.expires_at).getTime();
  if (!Number.isFinite(expiresAt) || expiresAt <= now) {
    db.prepare("UPDATE auth_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL")
      .run(new Date(now).toISOString(), row.id);
    return null;
  }

  // Sliding expiry, but only write when the session has been idle for a while.
  const lastSeen = new Date(row.last_seen_at).getTime();
  // An ADMIN or MANAGER session on a shared shop PC must not stay open forever.
  // Cashier sessions keep their long offline TTL.
  const idleMs = privilegedIdleMs(row.role);
  if (idleMs !== null && Number.isFinite(lastSeen) && now - lastSeen > idleMs) {
    db.prepare("UPDATE auth_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL")
      .run(`${new Date(now).toISOString()}:idle`, row.id);
    return null;
  }
  if (!Number.isFinite(lastSeen) || now - lastSeen > SLIDING_REFRESH_MS) {
    const nextExpiry = new Date(now + ttlForRole(row.role)).toISOString();
    db.prepare("UPDATE auth_sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?")
      .run(new Date(now).toISOString(), nextExpiry, row.id);
    return { ...row, last_seen_at: new Date(now).toISOString(), expires_at: nextExpiry };
  }

  return row;
}

export function revokeSession(token: string, db = getDb()): boolean {
  const result = db.prepare(
    "UPDATE auth_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL"
  ).run(new Date().toISOString(), hashSessionToken(token));
  return result.changes > 0;
}

export function revokeAllSessions(db = getDb(), reason = 'revoked'): number {
  const result = db.prepare(
    "UPDATE auth_sessions SET revoked_at = ? WHERE revoked_at IS NULL"
  ).run(`${new Date().toISOString()}:${reason}`);
  return result.changes;
}

export function cleanupExpiredSessions(db = getDb()): number {
  const now = new Date().toISOString();
  const sessions = db.prepare(
    "UPDATE auth_sessions SET revoked_at = ? WHERE revoked_at IS NULL AND expires_at <= ?"
  ).run(now, now);
  try {
    db.prepare(
      "UPDATE device_tokens SET revoked_at = ? WHERE revoked_at IS NULL AND expires_at <= ?"
    ).run(now, now);
  } catch {
    // Older databases may not have the device_tokens table yet.
  }
  return sessions.changes;
}


export interface DeviceTokenResult {
  token: string;
  expires_at: string;
  device_id: string;
  cashier_id: string;
}

/**
 * Issues (or rotates) a device-bound credential for a cashier profile. Only the
 * hash is stored. The token always resolves to CASHIER, even for an ADMIN
 * profile, so it can never satisfy requireAdmin.
 */
export function createDeviceToken(
  input: { cashier_id: string; cashier_name: string; device_id: string },
  db = getDb()
): DeviceTokenResult {
  const token = crypto.randomBytes(32).toString('hex');
  const id = crypto.randomUUID();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + DEVICE_TOKEN_TTL_MS).toISOString();
  db.prepare(`
    UPDATE device_tokens SET revoked_at = ?
    WHERE cashier_id = ? AND device_id = ? AND revoked_at IS NULL
  `).run(now.toISOString(), input.cashier_id, input.device_id);
  db.prepare(`
    INSERT INTO device_tokens (
      id, token_hash, cashier_id, device_id, created_at, last_seen_at, expires_at, revoked_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)
  `).run(
    id,
    hashSessionToken(token),
    input.cashier_id,
    input.device_id,
    now.toISOString(),
    now.toISOString(),
    expiresAt
  );
  return { token, expires_at: expiresAt, device_id: input.device_id, cashier_id: input.cashier_id };
}

/** Resolves a device token to a CASHIER AuthContext, sliding its expiry. */
export function findDeviceToken(token: string, db = getDb()): AuthContext | null {
  const row = db.prepare(`
    SELECT dt.id, dt.cashier_id, dt.device_id, dt.last_seen_at, dt.expires_at, dt.revoked_at,
           c.name AS cashier_name, c.role, c.active
    FROM device_tokens dt
    JOIN cashiers c ON c.id = dt.cashier_id
    WHERE dt.token_hash = ?
  `).get(hashSessionToken(token)) as any;

  if (!row || row.revoked_at || row.active !== 1) return null;
  const now = Date.now();
  const expiresAt = new Date(row.expires_at).getTime();
  if (!Number.isFinite(expiresAt) || expiresAt <= now) {
    db.prepare("UPDATE device_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL")
      .run(new Date(now).toISOString(), row.id);
    return null;
  }
  const lastSeen = new Date(row.last_seen_at).getTime();
  let nextExpiry = row.expires_at;
  if (!Number.isFinite(lastSeen) || now - lastSeen > SLIDING_REFRESH_MS) {
    nextExpiry = new Date(now + DEVICE_TOKEN_TTL_MS).toISOString();
    db.prepare("UPDATE device_tokens SET last_seen_at = ?, expires_at = ? WHERE id = ?")
      .run(new Date(now).toISOString(), nextExpiry, row.id);
  }
  return {
    session_id: `device:${row.id}`,
    cashier_id: row.cashier_id,
    cashier_name: row.cashier_name,
    role: 'CASHIER',
    device_id: row.device_id
  };
}

export function revokeDeviceToken(token: string, db = getDb()): boolean {
  const result = db.prepare(
    "UPDATE device_tokens SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL"
  ).run(new Date().toISOString(), hashSessionToken(token));
  return result.changes > 0;
}

export function revokeAllDeviceTokens(db = getDb(), reason = 'revoked'): number {
  const result = db.prepare(
    "UPDATE device_tokens SET revoked_at = ? WHERE revoked_at IS NULL"
  ).run(`${new Date().toISOString()}:${reason}`);
  return result.changes;
}

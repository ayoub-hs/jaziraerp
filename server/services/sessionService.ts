import crypto from 'crypto';
import { getDb } from '../db/index.js';

export type SessionRole = 'ADMIN' | 'CASHIER';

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
}

export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
/**
 * A cashier device is often offline. A 7-day sliding session is the interim
 * device credential until the dedicated revocable device-token flow lands; the
 * ADMIN/master session stays at 12h.
 */
export const CASHIER_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SLIDING_REFRESH_MS = 5 * 60 * 1000;

function ttlForRole(role: SessionRole): number {
  return role === 'CASHIER' ? CASHIER_SESSION_TTL_MS : SESSION_TTL_MS;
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
  const result = db.prepare(
    "UPDATE auth_sessions SET revoked_at = ? WHERE revoked_at IS NULL AND expires_at <= ?"
  ).run(new Date().toISOString(), new Date().toISOString());
  return result.changes;
}

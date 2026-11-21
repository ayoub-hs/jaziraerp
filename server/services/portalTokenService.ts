import crypto from 'crypto';
import { getDb } from '../db/index.js';

const TOKEN_HASH_KEY = 'portal_ingest_token_hash';
const TOKEN_ENABLED_KEY = 'portal_ingest_token_enabled';
const TOKEN_ROTATED_KEY = 'portal_ingest_token_rotated_at';

export interface PortalTokenStatus {
  configured: boolean;
  enabled: boolean;
  rotated_at: string | null;
}

export interface RotatedPortalToken extends PortalTokenStatus {
  token: string;
}

export function hashPortalToken(token: string): string {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function readSetting(db: any, key: string): string | null {
  const row: any = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row?.value ?? null;
}

function writeSetting(db: any, key: string, value: string): void {
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, value);
}

export function getPortalTokenStatus(db: any = getDb()): PortalTokenStatus {
  const hash = readSetting(db, TOKEN_HASH_KEY);
  const enabled = readSetting(db, TOKEN_ENABLED_KEY) === '1';
  return {
    configured: Boolean(hash),
    enabled: Boolean(hash) && enabled,
    rotated_at: readSetting(db, TOKEN_ROTATED_KEY)
  };
}

/**
 * Issues a new 256-bit token, stores only its SHA-256, and enables ingest.
 * The plaintext is returned exactly once; the portal node keeps it in its own
 * environment/file, never in this database.
 */
export function rotatePortalToken(db: any = getDb()): RotatedPortalToken {
  const token = `jaz_${crypto.randomBytes(32).toString('base64url')}`;
  const rotatedAt = new Date().toISOString();
  const tx = db.transaction(() => {
    writeSetting(db, TOKEN_HASH_KEY, hashPortalToken(token));
    writeSetting(db, TOKEN_ENABLED_KEY, '1');
    writeSetting(db, TOKEN_ROTATED_KEY, rotatedAt);
  });
  tx();
  return { token, configured: true, enabled: true, rotated_at: rotatedAt };
}

export function disablePortalToken(db: any = getDb()): PortalTokenStatus {
  writeSetting(db, TOKEN_ENABLED_KEY, '0');
  return getPortalTokenStatus(db);
}

export function verifyPortalToken(candidate: unknown, db: any = getDb()): boolean {
  const raw = typeof candidate === 'string' ? candidate.trim() : '';
  if (!raw) return false;
  const status = getPortalTokenStatus(db);
  if (!status.enabled) return false;

  const expected = readSetting(db, TOKEN_HASH_KEY);
  if (!expected) return false;
  const actual = hashPortalToken(raw);
  const expectedBuf = Buffer.from(expected, 'utf8');
  const actualBuf = Buffer.from(actual, 'utf8');
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

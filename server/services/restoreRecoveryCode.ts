import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

/**
 * Fresh-install restore recovery code (T34).
 *
 * Before first-run auth setup there is no master password to authorize a
 * database restore, and caller IP/loopback is not a trust boundary behind
 * Tailscale Serve or a reverse proxy. Instead the server provisions a
 * high-entropy, single-use, short-lived code into a file only the server
 * account can read (0600, next to the database file, overridable with
 * RESTORE_RECOVERY_CODE_FILE). The operator retrieves it out-of-band over
 * SSH/console — it is never logged and never written to any database.
 *
 * Lifecycle:
 * - provisioned at boot (and lazily on first use) while auth is unconfigured;
 * - expired codes (15 min) are rotated on the next provisioning check;
 * - 5 wrong attempts rotate the code;
 * - a correct code is claimed atomically (rename) exactly once; the caller
 *   provisions a fresh code if the restore itself then fails, so a consumed
 *   code is never reusable and the operator is never locked out;
 * - completing first-run setup deletes the file.
 */

export const RECOVERY_CODE_TTL_MS = 15 * 60_000;
const MAX_WRONG_ATTEMPTS = 5;

interface StoredRecoveryCode {
  code: string;
  created_at: string;
}

let wrongAttempts = 0;

export function recoveryCodeFilePath(): string {
  const override = process.env.RESTORE_RECOVERY_CODE_FILE?.trim();
  if (override) return override;
  const databasePath = process.env.DATABASE_PATH?.trim()
    || path.join(process.cwd(), 'data', 'erp.sqlite');
  return path.join(path.dirname(path.resolve(databasePath)), 'restore-recovery-code.txt');
}

function readStored(filePath: string): StoredRecoveryCode | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (typeof parsed?.code === 'string' && typeof parsed?.created_at === 'string') {
      return parsed as StoredRecoveryCode;
    }
    return null;
  } catch {
    return null;
  }
}

function writeStored(filePath: string, stored: StoredRecoveryCode): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp-${process.pid}`;
  fs.writeFileSync(tmpPath, JSON.stringify(stored), { mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
  try { fs.chmodSync(filePath, 0o600); } catch { /* best effort on exotic mounts */ }
}

export function provisionFreshRecoveryCode(now = new Date()): string {
  const filePath = recoveryCodeFilePath();
  const stored: StoredRecoveryCode = {
    code: crypto.randomBytes(32).toString('hex'),
    created_at: now.toISOString()
  };
  writeStored(filePath, stored);
  wrongAttempts = 0;
  return filePath;
}

/**
 * Ensures a live code exists: provisions when missing, rotates when expired.
 * Returns whether a new code was written. Never returns the code itself.
 */
export function ensureRecoveryCodeProvisioned(now = new Date()): { created: boolean; path: string } {
  const filePath = recoveryCodeFilePath();
  const stored = readStored(filePath);
  if (stored && now.getTime() - new Date(stored.created_at).getTime() <= RECOVERY_CODE_TTL_MS) {
    return { created: false, path: filePath };
  }
  provisionFreshRecoveryCode(now);
  return { created: true, path: filePath };
}

export function clearRecoveryCode(): void {
  try { fs.unlinkSync(recoveryCodeFilePath()); } catch { /* already gone */ }
  wrongAttempts = 0;
}

export type RecoveryCodeVerdict =
  | { ok: true }
  | { ok: false; reason: 'MISSING' | 'MISMATCH' | 'EXPIRED' };

function hashesEqual(a: string, b: string): boolean {
  const left = crypto.createHash('sha256').update(a).digest();
  const right = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(left, right);
}

function evaluateRecoveryCode(candidate: string, now = new Date()): RecoveryCodeVerdict {
  const filePath = recoveryCodeFilePath();
  const stored = readStored(filePath);
  if (!stored) {
    provisionFreshRecoveryCode(now);
    return { ok: false, reason: 'MISSING' };
  }
  if (now.getTime() - new Date(stored.created_at).getTime() > RECOVERY_CODE_TTL_MS) {
    provisionFreshRecoveryCode(now);
    return { ok: false, reason: 'EXPIRED' };
  }
  if (!hashesEqual(candidate, stored.code)) {
    wrongAttempts += 1;
    if (wrongAttempts >= MAX_WRONG_ATTEMPTS) {
      provisionFreshRecoveryCode(now);
    }
    return { ok: false, reason: 'MISMATCH' };
  }
  return { ok: true };
}

/** Non-consuming check used before the open-session guard. Counts failures. */
export function validateRecoveryCode(candidate: string): RecoveryCodeVerdict {
  return evaluateRecoveryCode(candidate);
}

/**
 * Validates and atomically claims the code exactly once: the file is renamed
 * away before the caller proceeds, so a concurrent or replayed attempt with
 * the same code cannot also pass.
 */
export function consumeRecoveryCode(candidate: string): RecoveryCodeVerdict {
  const verdict = evaluateRecoveryCode(candidate);
  if (!verdict.ok) return verdict;
  const filePath = recoveryCodeFilePath();
  const claimedPath = `${filePath}.consumed-${crypto.randomBytes(6).toString('hex')}`;
  try {
    fs.renameSync(filePath, claimedPath);
  } catch {
    return { ok: false, reason: 'MISMATCH' };
  }
  try { fs.unlinkSync(claimedPath); } catch { /* claimed copy cleanup is best-effort */ }
  wrongAttempts = 0;
  return { ok: true };
}

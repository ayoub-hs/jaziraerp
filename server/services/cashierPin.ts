import crypto from 'crypto';
import type { Database as DatabaseType } from 'better-sqlite3';

/**
 * Cashier PIN storage.
 *
 * PINs used to be stored and compared as plaintext 4-digit strings, so a
 * database copy (or the backup download endpoint) exposed every cashier
 * credential and `verify-pin` could be brute-forced with no trace. PINs are
 * now stored as `scrypt$<salt>$<hash>` and compared in constant time. Legacy
 * plaintext rows still verify and are upgraded on the next successful use.
 */

const HASH_PATTERN = /^scrypt\$([0-9a-f]{32})\$([0-9a-f]{128})$/;

const MAX_FAILED_ATTEMPTS = 5;

function keyFor(field: 'attempts' | 'locked_until', cashierId: string): string {
  return `cashier_pin_${field}:${cashierId}`;
}

export function isHashedPin(stored: string | null | undefined): boolean {
  return typeof stored === 'string' && HASH_PATTERN.test(stored);
}

export function hashPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pin).trim(), salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

/**
 * Verifies a candidate PIN against a stored value. `needsRehash` is true when
 * the stored value was legacy plaintext and should be upgraded.
 */
export function verifyPinHash(pin: string, stored: string | null | undefined): { ok: boolean; needsRehash: boolean } {
  if (!stored) return { ok: false, needsRehash: false };
  const match = HASH_PATTERN.exec(stored);
  if (!match) {
    // Legacy plaintext row.
    return { ok: stored === String(pin).trim(), needsRehash: true };
  }
  const [, salt, expectedHex] = match;
  try {
    const expected = Buffer.from(expectedHex, 'hex');
    const computed = crypto.scryptSync(String(pin).trim(), salt, expected.length);
    if (computed.length !== expected.length) return { ok: false, needsRehash: false };
    return { ok: crypto.timingSafeEqual(computed, expected), needsRehash: false };
  } catch {
    return { ok: false, needsRehash: false };
  }
}

export function checkCashierPinLockout(
  db: DatabaseType,
  cashierId: string
): { isLocked: boolean; retryAfterSeconds: number } {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(keyFor('locked_until', cashierId)) as
    | { value: string }
    | undefined;
  if (row?.value) {
    const lockedUntil = new Date(row.value).getTime();
    const remaining = Math.ceil((lockedUntil - Date.now()) / 1000);
    if (remaining > 0) {
      return { isLocked: true, retryAfterSeconds: remaining };
    }
  }
  return { isLocked: false, retryAfterSeconds: 0 };
}

export function recordCashierPinFailure(
  db: DatabaseType,
  cashierId: string
): { attempts: number; locked: boolean; retryAfterSeconds: number } {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(keyFor('attempts', cashierId)) as
    | { value: string }
    | undefined;
  const attempts = (parseInt(row?.value || '0', 10) || 0) + 1;
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
    keyFor('attempts', cashierId),
    String(attempts)
  );

  if (attempts >= MAX_FAILED_ATTEMPTS) {
    let lockSeconds = 30;
    if (attempts === 6) lockSeconds = 60;
    else if (attempts === 7) lockSeconds = 300;
    else if (attempts >= 8) lockSeconds = 900;
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
      keyFor('locked_until', cashierId),
      new Date(Date.now() + lockSeconds * 1000).toISOString()
    );
    return { attempts, locked: true, retryAfterSeconds: lockSeconds };
  }
  return { attempts, locked: false, retryAfterSeconds: 0 };
}

export function clearCashierPinFailures(db: DatabaseType, cashierId: string): void {
  db.prepare('DELETE FROM settings WHERE key IN (?, ?)').run(
    keyFor('attempts', cashierId),
    keyFor('locked_until', cashierId)
  );
}

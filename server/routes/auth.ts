import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { getDb } from '../db/index.js';
import { hashPin, verifyPinHash } from '../services/cashierPin.js';
import { createSession, createDeviceToken, revokeSession, revokeDeviceToken, revokeAllDeviceTokens } from '../services/sessionService.js';
import { actorFromContext, writeAudit } from '../services/auditLog.js';
import { auditContextFromRequest } from '../services/auditContext.js';
import { bearerToken, deviceToken, requireSession } from '../middleware/adminGuard.js';
import {
  canRoleApproveScope,
  createApprovalGrant,
  isApprovalScope,
  type ApprovalScope
} from '../services/approvalService.js';
import { isApprovalReason, type ApprovalReason } from '../../shared/approvalReasons.js';
import { capabilitiesForRole, isApproverRole, isSessionRole, type ApproverRole } from '../../shared/roles.js';
import { DEFAULT_SHOP_NAME } from '../../shared/branding.js';
import { clearRecoveryCode } from '../services/restoreRecoveryCode.js';

export const authRouter = Router();

export const MIN_MASTER_PASSWORD_LENGTH = 8;
const WEAK_MASTER_PASSWORDS = new Set([
  'password',
  'password1',
  'motdepasse',
  'admin123',
  'admin1234',
  '12345678',
  '123456789',
  '00000000',
  '11111111',
  'qwertyui',
  'azertyui'
]);

/**
 * A master password restores the database and opens every administrative
 * surface. Keep the minimum at 8 characters and reject the obvious values an
 * operator would guess on a shared shop PC.
 */
export function validateMasterPassword(value: unknown): string | null {
  const password = String(value ?? '').trim();
  if (password.length < MIN_MASTER_PASSWORD_LENGTH) {
    return `Le mot de passe maître doit comporter au moins ${MIN_MASTER_PASSWORD_LENGTH} caractères`;
  }
  if (WEAK_MASTER_PASSWORDS.has(password.toLowerCase())) {
    return 'Master password is too common. Choose a unique passphrase.';
  }
  return null;
}

/**
 * Retrieves the unique cryptographic salt for this installation from settings,
 * or generates and persists a new 16-byte random hex salt if not present.
 */
export function getInstallSalt(db = getDb()): string {
  db.prepare(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )
  `).run();
  const row = db.prepare(`SELECT value FROM settings WHERE key = 'install_salt'`).get() as { value: string } | undefined;
  if (row?.value) {
    return row.value;
  }
  const newSalt = crypto.randomBytes(16).toString('hex');
  db.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('install_salt', ?)`).run(newSalt);
  return newSalt;
}

/**
 * Derives a cryptographic hash of the secret using scrypt and the specified (or install) salt.
 */
export function hashSecret(secret: string, salt?: string): string {
  const effectiveSalt = salt || getInstallSalt();
  return crypto.scryptSync(secret.trim(), effectiveSalt, 64).toString('hex');
}

/**
 * Validates a plaintext secret against a stored hash using timing-safe comparison.
 */
export function verifySecret(secret: string, expectedHash: string, salt?: string): boolean {
  if (!secret || !expectedHash) return false;
  try {
    const effectiveSalt = salt || getInstallSalt();
    const computedBuffer = crypto.scryptSync(secret.trim(), effectiveSalt, 64);
    const expectedBuffer = Buffer.from(expectedHash, 'hex');
    if (computedBuffer.length !== expectedBuffer.length) {
      return false;
    }
    return crypto.timingSafeEqual(computedBuffer, expectedBuffer);
  } catch {
    return false;
  }
}

/**
 * Validates whether a stored pin_hash is a genuine 128-hex scrypt hash,
 * and not a legacy dummy placeholder or corrupted string.
 */
export function isValidPinHash(hash: string | undefined): boolean {
  if (!hash) return false;
  if (hash === 'configured_hash') return false;
  return /^[0-9a-f]{128}$/i.test(hash);
}

/**
 * GET /api/auth/status
 * Returns current lock and configuration status.
 * Requires initial setup on first run (no default 1234/admin123 credentials).
 */
authRouter.get('/status', (req: Request, res: Response) => {
  const db = getDb();

  const pinHashRow = db.prepare(`SELECT value FROM settings WHERE key = 'pin_hash'`).get() as { value: string } | undefined;
  const lockRow = db.prepare(`SELECT value FROM settings WHERE key = 'is_locked'`).get() as { value: string } | undefined;
  const shopNameRow = db.prepare(`SELECT value FROM settings WHERE key = 'shop_name'`).get() as { value: string } | undefined;

  const isConfigured = isValidPinHash(pinHashRow?.value);
  const isLocked = lockRow ? lockRow.value === 'true' : true;

  res.json({
    configured: isConfigured,
    locked: isConfigured ? isLocked : true,
    shop_name: shopNameRow?.value || DEFAULT_SHOP_NAME
  });
});

/**
 * POST /api/auth/setup
 * Initial setup of PIN (4 digits), Master Password, and shop metadata
 */
authRouter.post('/setup', (req: Request, res: Response) => {
  const { pin, password, masterPassword, master_password, shop_name, shop_address, shop_phone, tax_id } = req.body;
  const effectivePassword = password || masterPassword || master_password;

  if (!pin || !/^\d{4}$/.test(String(pin).trim())) {
    res.status(400).json({ error: 'Le PIN doit comporter exactement 4 chiffres' });
    return;
  }

  const masterPasswordError = validateMasterPassword(effectivePassword);
  if (masterPasswordError) {
    res.status(400).json({ error: masterPasswordError });
    return;
  }

  const db = getDb();
  const configuredRow: any = db.prepare("SELECT value FROM settings WHERE key = 'is_auth_configured'").get();
  const pinRow: any = db.prepare("SELECT value FROM settings WHERE key = 'pin_hash'").get();
  // A stale `is_auth_configured` flag with a missing/dummy hash must be
  // repairable through normal setup instead of locking the install out.
  if (configuredRow?.value === 'true' && isValidPinHash(pinRow?.value)) {
    res.status(400).json({ error: 'L’authentification est déjà configurée. Impossible d’écraser les identifiants.' });
    return;
  }

  const salt = getInstallSalt(db);
  const pinHash = hashSecret(String(pin), salt);
  const masterHash = hashSecret(String(effectivePassword), salt);

  const insert = db.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)`);
  let firstAdminId: string | null = null;
  const runTransaction = db.transaction(() => {
    insert.run('pin_hash', pinHash);
    insert.run('master_password_hash', masterHash);
    insert.run('is_locked', 'false');
    insert.run('is_auth_configured', 'true');

    if (shop_name) insert.run('shop_name', String(shop_name).trim());
    if (shop_address) insert.run('shop_address', String(shop_address).trim());
    if (shop_phone) insert.run('shop_phone', String(shop_phone).trim());
    if (tax_id) insert.run('tax_id', String(tax_id).trim());

    // First-run setup creates the first ADMIN cashier from the PIN the owner
    // chose. There are no default cashiers in a fresh database.
    const activeAdmin = db
      .prepare("SELECT id FROM cashiers WHERE role = 'ADMIN' AND active = 1 LIMIT 1")
      .get() as { id?: string } | undefined;
    if (!activeAdmin) {
      const idTaken = db.prepare('SELECT id FROM cashiers WHERE id = ?').get('cashier-admin');
      firstAdminId = idTaken ? `cashier-${crypto.randomUUID()}` : 'cashier-admin';
      db.prepare(`
        INSERT INTO cashiers (id, name, pin, role, active, created_at)
        VALUES (?, 'Administrateur', ?, 'ADMIN', 1, ?)
      `).run(firstAdminId, hashPin(String(pin)), new Date().toISOString());
    }
  });

  runTransaction();

  // T34: setup completion retires the fresh-install recovery code.
  clearRecoveryCode();

  // First-run setup also establishes an ADMIN session. This lets the module
  // wizard save from LAN/tablet clients without a loopback-only bypass.
  const created = createSession(
    {
      cashier_id: firstAdminId,
      cashier_name: 'Administrateur',
      role: 'ADMIN',
      user_agent: req.get('user-agent') ?? null,
      ip: req.ip ?? null
    },
    db
  );

  res.json({
    success: true,
    configured: true,
    message: 'Authentification configurée',
    token: created.token,
    expires_at: created.session.expires_at,
    session: {
      session_id: created.session.id,
      role: created.session.role,
      cashier_id: created.session.cashier_id,
      name: created.session.cashier_name,
      expires_at: created.session.expires_at
    }
  });
});

const MAX_FAILED_ATTEMPTS = 5;

/** T8: shop-wide PIN backstop — rotating device ids cannot walk past it. */
const SHOP_BACKSTOP_MAX_FAILED_ATTEMPTS = 20;

function lockSecondsForAttempts(attempts: number, threshold: number): number {
  const over = attempts - threshold;
  if (over < 0) return 0;
  if (over === 0) return 30;
  if (over === 1) return 60;
  if (over === 2) return 300;
  return 900;
}

function readLockState(db: any, attemptsKey: string, lockedUntilKey: string): { attempts: number; lockedUntilMs: number } {
  const countRow = db.prepare('SELECT value FROM settings WHERE key = ?').get(attemptsKey) as { value: string } | undefined;
  const lockRow = db.prepare('SELECT value FROM settings WHERE key = ?').get(lockedUntilKey) as { value: string } | undefined;
  return {
    attempts: parseInt(countRow?.value || '0', 10) || 0,
    lockedUntilMs: lockRow?.value ? new Date(lockRow.value).getTime() : 0
  };
}

function bumpCounter(db: any, attemptsKey: string, lockedUntilKey: string, threshold: number): { attempts: number; locked: boolean; retryAfterSeconds: number } {
  const current = readLockState(db, attemptsKey, lockedUntilKey).attempts;
  const attempts = current + 1;
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(attemptsKey, String(attempts));
  const lockSeconds = lockSecondsForAttempts(attempts, threshold);
  if (lockSeconds > 0) {
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
      lockedUntilKey,
      new Date(Date.now() + lockSeconds * 1000).toISOString()
    );
    return { attempts, locked: true, retryAfterSeconds: lockSeconds };
  }
  return { attempts, locked: false, retryAfterSeconds: 0 };
}

function lockStatusFor(db: any, lockedUntilKey: string): { isLocked: boolean; retryAfterSeconds: number } {
  const lockedUntilMs = readLockState(db, '', lockedUntilKey).lockedUntilMs;
  if (lockedUntilMs > Date.now()) {
    return { isLocked: true, retryAfterSeconds: Math.max(1, Math.ceil((lockedUntilMs - Date.now()) / 1000)) };
  }
  return { isLocked: false, retryAfterSeconds: 0 };
}

/**
 * Device identity for lockout buckets. The id is client-supplied, so it is
 * sanitized to a settings-key-safe token; a missing id falls back to the
 * shared legacy bucket instead of escaping counting altogether.
 */
export function normalizeLockoutDeviceId(value: unknown): string {
  const clean = String(value || '').trim().replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
  return clean || '__no_device__';
}

function deviceLockKeys(deviceId: unknown): { attemptsKey: string; lockedUntilKey: string } {
  const id = normalizeLockoutDeviceId(deviceId);
  return {
    attemptsKey: `auth_device_attempts:${id}`,
    lockedUntilKey: `auth_device_locked_until:${id}`
  };
}

export function checkDeviceLockout(db: any, deviceId: unknown): { isLocked: boolean; retryAfterSeconds: number } {
  return lockStatusFor(db, deviceLockKeys(deviceId).lockedUntilKey);
}

export function checkShopBackstop(db: any): { isLocked: boolean; retryAfterSeconds: number } {
  return lockStatusFor(db, 'auth_shop_locked_until');
}

/** Combined PIN gate: this device's bucket or the shop-wide backstop. */
export function checkPinLockout(db: any, deviceId: unknown): { isLocked: boolean; retryAfterSeconds: number } {
  const device = checkDeviceLockout(db, deviceId);
  const shop = checkShopBackstop(db);
  const retryAfterSeconds = Math.max(device.retryAfterSeconds, shop.retryAfterSeconds);
  return { isLocked: retryAfterSeconds > 0, retryAfterSeconds };
}

/** Records one PIN failure in both the device bucket and the shop backstop. */
export function recordPinFailure(db: any, deviceId: unknown): { attempts: number; locked: boolean; retryAfterSeconds: number } {
  const keys = deviceLockKeys(deviceId);
  const device = bumpCounter(db, keys.attemptsKey, keys.lockedUntilKey, MAX_FAILED_ATTEMPTS);
  const shop = bumpCounter(db, 'auth_shop_failed_attempts', 'auth_shop_locked_until', SHOP_BACKSTOP_MAX_FAILED_ATTEMPTS);
  return {
    attempts: device.attempts,
    locked: device.locked || shop.locked,
    retryAfterSeconds: Math.max(device.retryAfterSeconds, shop.retryAfterSeconds)
  };
}

export function clearPinFailures(db: any, deviceId: unknown): void {
  const keys = deviceLockKeys(deviceId);
  db.prepare('DELETE FROM settings WHERE key IN (?, ?)').run(keys.attemptsKey, keys.lockedUntilKey);
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('auth_shop_failed_attempts', '0')").run();
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('auth_shop_locked_until', '')").run();
}

export function checkAuthLockout(db: any): { isLocked: boolean; retryAfterSeconds: number } {
  const lockRow = db.prepare("SELECT value FROM settings WHERE key = 'auth_locked_until'").get() as { value: string } | undefined;
  if (lockRow?.value) {
    const lockedUntil = new Date(lockRow.value).getTime();
    const now = Date.now();
    if (now < lockedUntil) {
      const retryAfterSeconds = Math.max(1, Math.ceil((lockedUntil - now) / 1000));
      return { isLocked: true, retryAfterSeconds };
    }
  }
  return { isLocked: false, retryAfterSeconds: 0 };
}

export function recordAuthFailure(db: any): { attempts: number; locked: boolean; retryAfterSeconds: number } {
  return bumpCounter(db, 'auth_failed_attempts', 'auth_locked_until', MAX_FAILED_ATTEMPTS);
}

export function clearAuthFailure(db: any): void {
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('auth_failed_attempts', '0')").run();
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('auth_locked_until', '')").run();
}

/**
 * POST /api/auth/unlock
 * Verifies 4-digit PIN or master password to unlock register
 */
authRouter.post('/unlock', (req: Request, res: Response) => {
  const { pin, password, masterPassword, master_password, secret } = req.body;
  const effectivePin = pin || (/^\d{4}$/.test(String(secret || '').trim()) ? secret : undefined);
  const effectivePassword = password || masterPassword || master_password || (!effectivePin && secret ? secret : undefined);

  if (!effectivePin && !effectivePassword) {
    res.status(400).json({ error: 'PIN ou mot de passe requis' });
    return;
  }

  const db = getDb();
  const deviceId = String(req.body?.device_id || req.body?.deviceId || '');

  // T8: master-password attempts keep the shop-wide master limit; PIN
  // attempts are counted per device (plus the shop backstop).
  const lockChecks = [];
  if (effectivePassword) lockChecks.push(checkAuthLockout(db));
  if (effectivePin || !effectivePassword) lockChecks.push(checkPinLockout(db, deviceId));
  const retryAfterSeconds = Math.max(0, ...lockChecks.map(check => check.retryAfterSeconds));
  if (retryAfterSeconds > 0) {
    res.status(429).json({
      error: `Trop de tentatives échouées. Veuillez patienter ${retryAfterSeconds} secondes.`,
      retry_after_seconds: retryAfterSeconds
    });
    return;
  }

  const pinHashRow = db.prepare(`SELECT value FROM settings WHERE key = 'pin_hash'`).get() as { value: string } | undefined;
  const masterHashRow = db.prepare(`SELECT value FROM settings WHERE key = 'master_password_hash'`).get() as { value: string } | undefined;
  const shopNameRow = db.prepare(`SELECT value FROM settings WHERE key = 'shop_name'`).get() as { value: string } | undefined;

  if (!pinHashRow?.value) {
    res.status(400).json({ error: 'Authentification non configurée. Première configuration requise.' });
    return;
  }

  const salt = getInstallSalt(db);
  let pinValid = false;
  let masterValid = false;

  if (effectivePin && pinHashRow) {
    pinValid = verifySecret(String(effectivePin), pinHashRow.value, salt);
  }

  if (!pinValid && effectivePassword && masterHashRow) {
    masterValid = verifySecret(String(effectivePassword), masterHashRow.value, salt);
  }

  const isValid = pinValid || masterValid;

  if (!isValid) {
    const failure = effectivePassword
      ? recordAuthFailure(db)
      : recordPinFailure(db, deviceId);
    if (failure.locked) {
      res.status(429).json({
        error: `Trop de tentatives échouées. Verrouillé pour ${failure.retryAfterSeconds} secondes.`,
        retry_after_seconds: failure.retryAfterSeconds
      });
    } else {
      res.status(401).json({
        error: 'PIN ou mot de passe maître invalide',
        attempts_left: MAX_FAILED_ATTEMPTS - failure.attempts
      });
    }
    return;
  }

  if (pinValid) clearPinFailures(db, deviceId);
  if (masterValid) clearAuthFailure(db);

  // Update locked status
  db.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('is_locked', 'false')`).run();

  res.json({
    success: true,
    unlocked: true,
    locked: false,
    message: 'Caisse déverrouillée',
    shop_name: shopNameRow?.value || DEFAULT_SHOP_NAME
  });
});

/**
 * POST /api/auth/lock
 * Manually lock register session
 */
authRouter.post('/lock', (req: Request, res: Response) => {
  const db = getDb();
  const pinHashRow = db.prepare(`SELECT value FROM settings WHERE key = 'pin_hash'`).get() as { value: string } | undefined;
  if (!isValidPinHash(pinHashRow?.value)) {
    res.status(400).json({ error: 'Impossible de verrouiller la session : les identifiants ne sont pas encore configurés.' });
    return;
  }

  db.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('is_locked', 'true')`).run();
  res.json({ success: true, locked: true });
});

/**
 * POST /api/auth/change
 * Change PIN or Master Password
 */
authRouter.post('/change', (req: Request, res: Response) => {
  const { current_secret, new_pin, new_password } = req.body;
  const wantsMasterChange = typeof new_password === 'string' && new_password.trim().length > 0;
  const wantsPinChange = typeof new_pin === 'string' && new_pin.trim().length > 0;

  if (!current_secret) {
    res.status(400).json({ error: 'Le PIN actuel ou le mot de passe maître est requis' });
    return;
  }
  if (!wantsMasterChange && !wantsPinChange) {
    res.status(400).json({ error: 'Un nouveau PIN ou mot de passe maître est requis' });
    return;
  }

  const db = getDb();

  const { isLocked, retryAfterSeconds } = checkAuthLockout(db);
  if (isLocked) {
    res.status(429).json({
      error: `Trop de tentatives échouées. Veuillez patienter ${retryAfterSeconds} secondes.`,
      retry_after_seconds: retryAfterSeconds
    });
    return;
  }

  const salt = getInstallSalt(db);
  const pinHashRow = db.prepare(`SELECT value FROM settings WHERE key = 'pin_hash'`).get() as { value: string } | undefined;
  const masterHashRow = db.prepare(`SELECT value FROM settings WHERE key = 'master_password_hash'`).get() as { value: string } | undefined;

  // Changing the master password is a privilege operation: a PIN is the
  // lower-trust register credential and must never authorize it. Require an
  // ADMIN session and proof of the current master password.
  if (wantsMasterChange) {
    if (!req.auth) {
      res.status(401).json({
        error: 'Session administrateur requise pour changer le mot de passe maître.',
        code: 'AUTH_REQUIRED'
      });
      return;
    }
    if (req.auth.role !== 'ADMIN') {
      res.status(403).json({
        error: 'Privilèges administrateur requis pour changer le mot de passe maître.',
        code: 'ADMIN_REQUIRED'
      });
      return;
    }
  }

  const isAuthorized = wantsMasterChange
    ? Boolean(masterHashRow?.value && verifySecret(String(current_secret), masterHashRow.value, salt))
    : Boolean(
        (pinHashRow && verifySecret(String(current_secret), pinHashRow.value, salt)) ||
        (masterHashRow && verifySecret(String(current_secret), masterHashRow.value, salt))
      );

  if (!isAuthorized) {
    const failure = recordAuthFailure(db);
    if (failure.locked) {
      res.status(429).json({
        error: `Trop de tentatives échouées. Verrouillé pour ${failure.retryAfterSeconds} secondes.`,
        retry_after_seconds: failure.retryAfterSeconds
      });
    } else {
      res.status(401).json({
        error: wantsMasterChange
          ? 'Mot de passe maître actuel incorrect.'
          : 'Current credential is incorrect'
      });
    }
    return;
  }

  clearAuthFailure(db);

  if (wantsPinChange) {
    if (!/^\d{4}$/.test(String(new_pin).trim())) {
      res.status(400).json({ error: 'Le nouveau PIN doit comporter exactement 4 chiffres' });
      return;
    }
    const newPinHash = hashSecret(String(new_pin), salt);
    db.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('pin_hash', ?)`).run(newPinHash);
    // A register PIN rotation must invalidate long-lived device credentials.
    revokeAllDeviceTokens(db, 'pin_changed');
  }

  if (wantsMasterChange) {
    const masterPasswordError = validateMasterPassword(new_password);
    if (masterPasswordError) {
      res.status(400).json({ error: masterPasswordError });
      return;
    }
    const newMasterHash = hashSecret(String(new_password), salt);
    db.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('master_password_hash', ?)`).run(newMasterHash);
  }

  res.json({ success: true, message: 'Identifiants mis à jour' });
});

/**
 * POST /api/auth/session
 * Creates a bearer session from the master password (ADMIN) or a cashier PIN.
 */
authRouter.post('/session', (req: Request, res: Response) => {
  const db = getDb();
  const pin = String(req.body?.pin || '').trim();
  const requestedDeviceId = String(req.body?.device_id || req.body?.deviceId || '').trim();
  const requestedCashierId = String(req.body?.cashier_id || req.body?.cashierId || '').trim();
  const masterPassword = String(
    req.body?.master_password || req.body?.masterPassword || req.body?.password || ''
  ).trim();

  if (!pin && !masterPassword) {
    res.status(400).json({ error: 'PIN ou mot de passe administrateur requis.' });
    return;
  }

  const lock = masterPassword
    ? checkAuthLockout(db)
    : checkPinLockout(db, requestedDeviceId);
  if (lock.isLocked) {
    res.status(429).json({
      error: `Trop de tentatives échouées. Réessayez dans ${lock.retryAfterSeconds} secondes.`,
      retry_after_seconds: lock.retryAfterSeconds
    });
    return;
  }

  const configuredRow = db.prepare("SELECT value FROM settings WHERE key = 'is_auth_configured'").get() as
    | { value?: string }
    | undefined;
  const masterHashRow = db.prepare("SELECT value FROM settings WHERE key = 'master_password_hash'").get() as
    | { value?: string }
    | undefined;
  if (configuredRow?.value !== 'true' && !masterHashRow?.value) {
    res.status(400).json({ error: 'Authentification non configurée.' });
    return;
  }

  let created: ReturnType<typeof createSession>;

  if (masterPassword) {
    if (!masterHashRow?.value || !verifySecret(masterPassword, masterHashRow.value)) {
      const failure = recordAuthFailure(db);
      if (failure.locked) {
        res.status(429).json({
          error: `Trop de tentatives échouées. Réessayez dans ${failure.retryAfterSeconds} secondes.`,
          retry_after_seconds: failure.retryAfterSeconds
        });
      } else {
        res.status(401).json({ error: 'Mot de passe administrateur incorrect.' });
      }
      return;
    }

    clearAuthFailure(db);
    created = createSession(
      {
        cashier_id: null,
        cashier_name: 'Administrateur',
        role: 'ADMIN',
        user_agent: req.get('user-agent') ?? null,
        ip: req.ip ?? null
      },
      db
    );
  } else {
    const candidates = requestedCashierId
      ? db.prepare(
          "SELECT id, name, role, pin FROM cashiers WHERE id = ? AND active = 1 AND pin IS NOT NULL AND pin != ''"
        ).all(requestedCashierId) as Array<{ id: string; name: string; role: string; pin: string }>
      : db.prepare(
          "SELECT id, name, role, pin FROM cashiers WHERE active = 1 AND pin IS NOT NULL AND pin != ''"
        ).all() as Array<{ id: string; name: string; role: string; pin: string }>;

    let matched: { id: string; name: string; role: string; needsRehash: boolean } | null = null;
    for (const candidate of candidates) {
      const result = verifyPinHash(pin, candidate.pin);
      if (result.ok) {
        matched = {
          id: candidate.id,
          name: candidate.name,
          role: candidate.role,
          needsRehash: result.needsRehash
        };
        break;
      }
    }

    if (!matched) {
      const failure = recordPinFailure(db, requestedDeviceId);
      if (failure.locked) {
        res.status(429).json({
          error: `Trop de tentatives échouées. Réessayez dans ${failure.retryAfterSeconds} secondes.`,
          retry_after_seconds: failure.retryAfterSeconds
        });
      } else {
        res.status(401).json({ error: 'Code PIN incorrect.' });
      }
      return;
    }

    clearPinFailures(db, requestedDeviceId);
    if (matched.needsRehash) {
      db.prepare('UPDATE cashiers SET pin = ? WHERE id = ?').run(hashPin(pin), matched.id);
    }

    created = createSession(
      {
        cashier_id: matched.id,
        cashier_name: matched.name,
        role: isSessionRole(matched.role) ? matched.role : 'CASHIER',
        user_agent: req.get('user-agent') ?? null,
        ip: req.ip ?? null
      },
      db
    );
  }

  let deviceCredentials: { token: string; expires_at: string } | null = null;
  if (requestedDeviceId && created.session.cashier_id) {
    const issued = createDeviceToken(
      {
        cashier_id: created.session.cashier_id,
        cashier_name: created.session.cashier_name,
        device_id: requestedDeviceId
      },
      db
    );
    deviceCredentials = { token: issued.token, expires_at: issued.expires_at };
  }

  writeAudit(
    db,
    {
      session_id: created.session.id,
      cashier_id: created.session.cashier_id,
      cashier_name: created.session.cashier_name,
      role: created.session.role,
      device_id: requestedDeviceId || null
    },
    {
      action: 'SESSION_CREATED',
      entity_type: 'AUTH_SESSION',
      entity_id: created.session.id,
      metadata: { method: masterPassword ? 'MASTER_PASSWORD' : 'CASHIER_PIN' }
    }
  );

  res.json({
    token: created.token,
    expires_at: created.session.expires_at,
    ...(deviceCredentials ? {
      device_token: deviceCredentials.token,
      device_expires_at: deviceCredentials.expires_at
    } : {}),
    session: {
      session_id: created.session.id,
      role: created.session.role,
      cashier_id: created.session.cashier_id,
      name: created.session.cashier_name,
      expires_at: created.session.expires_at
    }
  });
});

/**
 * POST /api/auth/approve
 * Verifies a supervisor (ADMIN PIN or master password) and returns a scoped,
 * single-use approval token. It deliberately does not create or modify a
 * bearer session: the cashier keeps their identity and the sale/refund records
 * the approver separately.
 */
authRouter.post('/approve', requireSession, (req: Request, res: Response) => {
  const secret = String(req.body?.secret || '').trim();
  const rawScope = String(req.body?.scope || '').trim().toUpperCase();
  const entityHash = String(req.body?.entity_hash || '').trim();
  const rawReason = String(req.body?.reason_code || '').trim().toUpperCase();

  if (!secret) {
    res.status(400).json({ error: 'PIN responsable ou mot de passe maître requis.', code: 'SECRET_REQUIRED' });
    return;
  }
  if (!isApprovalScope(rawScope)) {
    res.status(400).json({ error: 'Périmètre d’approbation invalide.', code: 'INVALID_APPROVAL_SCOPE' });
    return;
  }
  if (rawReason && !isApprovalReason(rawReason)) {
    res.status(400).json({ error: 'Motif d’approbation invalide.', code: 'INVALID_APPROVAL_REASON' });
    return;
  }
  if (!entityHash || entityHash.length > 200) {
    res.status(400).json({ error: 'Référence de l’opération à approuver requise.', code: 'ENTITY_HASH_REQUIRED' });
    return;
  }

  const db = getDb();
  const approveDeviceId = String(req.body?.device_id || req.body?.deviceId || '');
  const masterLock = checkAuthLockout(db);
  const pinLock = checkPinLockout(db, approveDeviceId);
  const lockRetryAfter = Math.max(masterLock.retryAfterSeconds, pinLock.retryAfterSeconds);
  if (lockRetryAfter > 0) {
    res.status(429).json({
      error: `Trop de tentatives échouées. Réessayez dans ${lockRetryAfter} secondes.`,
      retry_after_seconds: lockRetryAfter
    });
    return;
  }

  const cashiers = db.prepare(
    "SELECT id, name, role, pin FROM cashiers WHERE active = 1 AND pin IS NOT NULL AND pin != ''"
  ).all() as Array<{ id: string; name: string; role: string; pin: string }>;

  let matched: { id: string; name: string; role: string; needsRehash: boolean } | null = null;
  for (const candidate of cashiers) {
    const result = verifyPinHash(secret, candidate.pin);
    if (result.ok) {
      matched = {
        id: candidate.id,
        name: candidate.name,
        role: candidate.role,
        needsRehash: result.needsRehash
      };
      break;
    }
  }

  let approver: { id: string; name: string; role: ApproverRole } | null = null;
  if (matched) {
    if (!isApproverRole(matched.role)) {
      res.status(403).json({
        error: 'Seul un responsable ou un administrateur peut approuver cette action.',
        code: 'NOT_AUTHORIZED'
      });
      return;
    }
    if (!canRoleApproveScope(matched.role, rawScope as ApprovalScope)) {
      res.status(403).json({
        error: 'Ce périmètre requiert un administrateur.',
        code: 'NOT_AUTHORIZED'
      });
      return;
    }
    if (matched.needsRehash) {
      db.prepare('UPDATE cashiers SET pin = ? WHERE id = ?').run(hashPin(secret), matched.id);
    }
    approver = { id: matched.id, name: matched.name, role: matched.role };
  } else {
    const masterRow = db.prepare("SELECT value FROM settings WHERE key = 'master_password_hash'").get() as
      | { value?: string }
      | undefined;
    if (masterRow?.value && verifySecret(secret, masterRow.value)) {
      approver = { id: 'master', name: 'Administrateur', role: 'ADMIN' };
    }
  }

  if (!approver) {
    const failure = recordPinFailure(db, approveDeviceId);
    if (failure.locked) {
      res.status(429).json({
        error: `Trop de tentatives échouées. Réessayez dans ${failure.retryAfterSeconds} secondes.`,
        retry_after_seconds: failure.retryAfterSeconds
      });
      return;
    }
    res.status(401).json({ error: 'PIN responsable ou administrateur invalide.', code: 'APPROVAL_DENIED' });
    return;
  }

  clearPinFailures(db, approveDeviceId);
  const grant = createApprovalGrant(db, {
    scope: rawScope as ApprovalScope,
    entityHash,
    sessionId: req.auth?.session_id ?? null,
    cashierId: req.auth?.cashier_id ?? null,
    approverId: approver.id,
    approverName: approver.name,
    approverRole: approver.role,
    reasonCode: rawReason ? rawReason as ApprovalReason : null
  });

  writeAudit(db, { ...actorFromContext(req.auth), ...auditContextFromRequest(req, db) }, {
    action: 'APPROVAL_GRANTED',
    entity_type: 'APPROVAL',
    entity_id: grant.approval_id,
    severity: 'INFO',
    exception_type: 'MANUAL_APPROVAL',
    metadata: {
      scope: rawScope,
      entity_hash: entityHash,
      approver_id: approver.id,
      approver_name: approver.name,
      approver_role: approver.role,
      reason_code: rawReason || null,
      expires_at: grant.expires_at
    }
  });

  res.json({
    approval_token: grant.approval_token,
    approver_id: approver.id,
    approver_name: grant.approver_name,
    approver_role: grant.approver_role,
    reason_code: grant.reason_code,
    expires_at: grant.expires_at
  });
});

/** Capabilities are UX hints; the API still enforces every role check. */
export { capabilitiesForRole };

/** GET /api/auth/me - session identity plus capability hints. */
authRouter.get('/me', requireSession, (req: Request, res: Response) => {
  const auth = req.auth!;
  res.json({
    authenticated: true,
    session: {
      session_id: auth.session_id,
      role: auth.role,
      cashier_id: auth.cashier_id,
      name: auth.cashier_name
    },
    capabilities: capabilitiesForRole(auth.role)
  });
});

/** GET /api/auth/session - current bearer session. */
authRouter.get('/session', requireSession, (req: Request, res: Response) => {
  const auth = req.auth!;
  res.json({
    authenticated: true,
    session: {
      session_id: auth.session_id,
      role: auth.role,
      cashier_id: auth.cashier_id,
      name: auth.cashier_name
    }
  });
});

/** DELETE /api/auth/session - revoke the current bearer session. */
authRouter.delete('/session', requireSession, (req: Request, res: Response) => {
  const token = bearerToken(req);
  if (token) revokeSession(token);
  const device = deviceToken(req);
  if (device) revokeDeviceToken(device);
  if (req.auth) {
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'SESSION_REVOKED',
      entity_type: 'AUTH_SESSION',
      entity_id: req.auth.session_id
    });
  }
  res.json({ success: true });
});

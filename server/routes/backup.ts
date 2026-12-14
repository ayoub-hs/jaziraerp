import { Router, Request, Response } from 'express';
import path from 'path';
import { backupService } from '../services/backupService.js';
import { getDb } from '../db/index.js';
import { requireUnlocked } from '../middleware/apiSecurity.js';
import { requireAdmin } from '../middleware/adminGuard.js';
import { actorFromContext, writeAudit } from '../services/auditLog.js';
import { revokeAllSessions, revokeAllDeviceTokens } from '../services/sessionService.js';
import { checkAuthLockout, clearAuthFailure, isValidPinHash, recordAuthFailure, verifySecret } from './auth.js';
import {
  validateRecoveryCode,
  consumeRecoveryCode,
  provisionFreshRecoveryCode
} from '../services/restoreRecoveryCode.js';

export const backupRouter = Router();

function auditBackup(
  req: Request,
  action: string,
  entityId: string | null,
  metadata?: unknown
): void {
  try {
    writeAudit(getDb(), actorFromContext(req.auth), {
      action,
      entity_type: 'BACKUP',
      entity_id: entityId,
      metadata
    });
  } catch (err) {
    // An audit failure must not turn a completed backup into a 500 response.
    console.error('[backups:audit]', err);
  }
}

type CredentialResult = { ok: true; recoveryCode?: string } | { ok: false; status: number; error: string; code?: string };

/**
 * Restoring replaces every row in the live database, so it requires the master
 * password even though the endpoint sits on the unauthenticated API surface.
 * A fresh install (auth never configured) has no master password yet: it
 * requires the single-use recovery code provisioned in a 0600 file beside
 * the database (T34) — peek-validated here, atomically consumed by the
 * handler only once the restore is actually proceeding.
 */
function verifyRestoreCredential(req: Request): CredentialResult {
  const db = getDb();
  const configuredRow = db.prepare("SELECT value FROM settings WHERE key = 'is_auth_configured'").get() as
    | { value: string }
    | undefined;
  const pinHashRow = db.prepare("SELECT value FROM settings WHERE key = 'pin_hash'").get() as
    | { value: string }
    | undefined;
  const configured = configuredRow?.value === 'true' || isValidPinHash(pinHashRow?.value);
  if (!configured) {
    // validateRecoveryCode provisions when missing and rotates when expired,
    // so expiry stays distinguishable from a plain mismatch here.
    const presented = String(req.body?.recovery_code || '').trim();
    if (!presented) {
      return {
        ok: false,
        status: 401,
        code: 'RECOVERY_CODE_REQUIRED',
        error: 'Code de récupération requis. Lisez le fichier de code sur le serveur (installations fraîches), puis réessayez.'
      };
    }
    const verdict = validateRecoveryCode(presented);
    if (!verdict.ok) {
      return verdict.reason === 'EXPIRED'
        ? {
            ok: false,
            status: 401,
            code: 'RECOVERY_CODE_EXPIRED',
            error: 'Code de récupération expiré. Un nouveau code a été généré dans le fichier sur le serveur.'
          }
        : {
            ok: false,
            status: 401,
            code: 'RECOVERY_CODE_INVALID',
            error: 'Code de récupération invalide.'
          };
    }
    return { ok: true, recoveryCode: presented };
  }

  const lock = checkAuthLockout(db);
  if (lock.isLocked) {
    return {
      ok: false,
      status: 429,
      error: `Trop de tentatives échouées. Veuillez patienter ${lock.retryAfterSeconds} secondes.`
    };
  }

  const secret = String(req.body?.master_password || req.body?.password || '').trim();
  if (!secret) {
    return { ok: false, status: 401, error: 'Mot de passe maître requis pour restaurer la base de données.' };
  }

  const masterHashRow = db.prepare("SELECT value FROM settings WHERE key = 'master_password_hash'").get() as
    | { value: string }
    | undefined;
  if (!masterHashRow?.value || !verifySecret(secret, masterHashRow.value)) {
    const failure = recordAuthFailure(db);
    return {
      ok: false,
      status: failure.locked ? 429 : 401,
      error: failure.locked
        ? `Trop de tentatives échouées. Verrouillé pour ${failure.retryAfterSeconds} secondes.`
        : 'Mot de passe maître incorrect.'
    };
  }

  clearAuthFailure(db);
  return { ok: true };
}

/**
 * POST /api/backups/restore
 * Restore database from an existing backup filename or base64 file data.
 *
 * Mounted before the unlock guard: recovery must work even when the register
 * is locked or the current database is unreadable.
 */
backupRouter.post('/restore', async (req: Request, res: Response) => {
  let recoveryConsumed = false;
  try {
    const { filename, file_data } = req.body;
    if (!filename && !file_data) {
      res.status(400).json({ error: 'Le nom de fichier ou les données du fichier (base64) sont requis.' });
      return;
    }

    const credential = verifyRestoreCredential(req);
    if (!credential.ok) {
      res.status(credential.status).json({
        error: credential.error,
        ...(credential.code ? { code: credential.code } : {})
      });
      return;
    }

    // A restore swaps the live database. In-flight POS requests, open register
    // sessions and their counted cash must not race the swap: require the shop
    // to close every register first. The check is best-effort because restore
    // is also the recovery path for a partially unreadable database.
    try {
      const openSessions = getDb()
        .prepare("SELECT COUNT(*) AS count FROM register_sessions WHERE status = 'OPEN'")
        .get() as { count?: number } | undefined;
      if (Number(openSessions?.count || 0) > 0) {
        res.status(409).json({
          error: 'Fermez toutes les sessions de caisse avant de restaurer la base de données.',
          code: 'OPEN_SESSIONS'
        });
        return;
      }
    } catch {
      // The register_sessions table may be unreadable on a damaged database;
      // recovery must still be possible.
    }

    if (credential.recoveryCode) {
      const consumed = consumeRecoveryCode(credential.recoveryCode);
      if (!consumed.ok) {
        res.status(401).json({
          error: consumed.reason === 'EXPIRED'
            ? 'Code de récupération expiré. Un nouveau code a été généré dans le fichier sur le serveur.'
            : 'Code de récupération invalide.',
          code: consumed.reason === 'EXPIRED' ? 'RECOVERY_CODE_EXPIRED' : 'RECOVERY_CODE_INVALID'
        });
        return;
      }
      recoveryConsumed = true;
    }

    const result = await backupService.restoreBackup({ filename, fileData: file_data });

    // Sessions belong to the previous database; never carry them across a restore.
    try {
      revokeAllSessions(getDb(), 'restore');
      revokeAllDeviceTokens(getDb(), 'restore');
    } catch (sessionErr) {
      console.error('[backups:restore] Failed to revoke sessions:', sessionErr);
    }
    try {
      writeAudit(getDb(), { cashier_name: 'Administrateur', role: 'ADMIN' }, {
        action: 'BACKUP_RESTORED',
        entity_type: 'BACKUP',
        entity_id: filename || 'uploaded-file',
        metadata: { session_revoked: true }
      });
    } catch (auditErr) {
      console.error('[backups:restore] Failed to write audit entry:', auditErr);
    }

    res.json(result);
  } catch (err: any) {
    // A failed restore after consumption must not strand the operator: the
    // used code stays dead and a fresh one is provisioned for the retry.
    if (recoveryConsumed) {
      try { provisionFreshRecoveryCode(); } catch { /* surfaced by the error below */ }
    }
    console.error('[BackupRoute] Restore error:', err);
    const msg = err.message || 'Échec de la restauration de la sauvegarde';
    // Rejected files (bad SQLite, integrity/FK failure, missing core tables)
    // are client errors; only snapshot/swap failures are server errors.
    const status = /^(Restore rejected|Either filename)/.test(msg) ? 400 : 500;
    res.status(status).json({ error: msg });
  }
});

// Everything below manages backup files and must not be reachable while the
// register is locked.
backupRouter.use(requireUnlocked, requireAdmin);

/**
 * GET /api/backups
 * List all available SQLite database backups
 */
backupRouter.get('/', (req: Request, res: Response) => {
  try {
    const backups = backupService.listBackups();
    res.json(backups);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Échec de la liste des sauvegardes' });
  }
});

/**
 * POST /api/backups
 * Trigger immediate database backup snapshot
 */
backupRouter.post('/', async (req: Request, res: Response) => {
  try {
    const backup = await backupService.createBackup();
    auditBackup(req, 'BACKUP_CREATED', (backup as any)?.filename ?? null, backup);
    res.status(201).json(backup);
  } catch (err: any) {
    console.error('[BackupRoute] Error creating backup:', err);
    res.status(500).json({ error: err.message || 'Échec de la création de la sauvegarde' });
  }
});

/**
 * GET /api/backups/download/:filename
 * Download a specific SQLite backup file
 */
backupRouter.get('/download/:filename', (req: Request, res: Response) => {
  const { filename } = req.params;
  const filePath = backupService.getBackupFilePath(filename);

  if (!filePath) {
    res.status(404).json({ error: 'Fichier de sauvegarde introuvable' });
    return;
  }

  auditBackup(req, 'BACKUP_DOWNLOADED', path.basename(filePath));
  res.download(filePath, path.basename(filePath));
});

/**
 * POST /api/backups/test-path
 * Tests external directory access and write permissions
 */
backupRouter.post('/test-path', (req: Request, res: Response) => {
  const { path: targetPath } = req.body;
  if (!targetPath || String(targetPath).trim().length === 0) {
    res.status(400).json({ error: 'Le chemin du dossier externe est obligatoire.' });
    return;
  }

  const result = backupService.testDirectoryAccess(String(targetPath).trim());
  if ((result as any)?.accessible) {
    // T25: remember the validated path so the first-run gate can tell a
    // tested path from a merely typed one.
    const db = getDb();
    const stmt = db.prepare(`
      INSERT INTO settings (key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `);
    stmt.run('external_backup_tested_path', String(targetPath).trim());
    stmt.run('external_backup_tested_at', new Date().toISOString());
  }
  auditBackup(req, 'BACKUP_PATH_TESTED', null, {
    path: String(targetPath).trim(),
    accessible: Boolean((result as any)?.accessible)
  });
  res.json(result);
});

/**
 * POST /api/backups/external
 * Create an immediate snapshot on the external disk
 */
backupRouter.post('/external', async (req: Request, res: Response) => {
  try {
    let targetPath = req.body.path || req.body.destination_dir;
    if (!targetPath || String(targetPath).trim().length === 0) {
      // Fallback to configured setting
      const db = getDb();
      const row: any = db.prepare("SELECT value FROM settings WHERE key = 'external_backup_path'").get();
      targetPath = row?.value;
    }

    if (!targetPath || String(targetPath).trim().length === 0) {
      res.status(400).json({ error: 'Aucun chemin de disque externe configuré ou spécifié.' });
      return;
    }

    const backup = await backupService.createExternalBackup(String(targetPath).trim());
    auditBackup(req, 'BACKUP_EXTERNAL_CREATED', (backup as any)?.filename ?? null, {
      target_dir: String(targetPath).trim()
    });
    res.status(201).json({
      ok: true,
      backup,
      target_dir: targetPath,
      message: `Sauvegarde externe réussie dans ${targetPath}`
    });
  } catch (err: any) {
    console.error('[BackupRoute] External backup error:', err);
    res.status(500).json({ error: err.message || 'Échec de la sauvegarde sur le disque externe' });
  }
});

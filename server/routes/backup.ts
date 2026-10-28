import { Router, Request, Response } from 'express';
import path from 'path';
import { backupService } from '../services/backupService.js';

export const backupRouter = Router();

/**
 * GET /api/backups
 * List all available SQLite database backups
 */
backupRouter.get('/', (req: Request, res: Response) => {
  try {
    const backups = backupService.listBackups();
    res.json(backups);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to list backups' });
  }
});

/**
 * POST /api/backups
 * Trigger immediate database backup snapshot
 */
backupRouter.post('/', async (req: Request, res: Response) => {
  try {
    const backup = await backupService.createBackup();
    res.status(201).json(backup);
  } catch (err: any) {
    console.error('[BackupRoute] Error creating backup:', err);
    res.status(500).json({ error: err.message || 'Failed to create backup' });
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
    res.status(404).json({ error: 'Backup file not found' });
    return;
  }

  res.download(filePath, path.basename(filePath));
});

/**
 * POST /api/backups/restore
 * Restore database from an existing backup filename or base64 file data
 */
backupRouter.post('/restore', async (req: Request, res: Response) => {
  try {
    const { filename, file_data } = req.body;
    if (!filename && !file_data) {
      res.status(400).json({ error: 'Either filename or file_data (base64) is required.' });
      return;
    }

    const result = await backupService.restoreBackup({ filename, fileData: file_data });
    res.json(result);
  } catch (err: any) {
    console.error('[BackupRoute] Restore error:', err);
    const msg = err.message || 'Failed to restore backup';
    // Rejected files (bad SQLite, integrity/FK failure, missing core tables)
    // are client errors; only snapshot/swap failures are server errors.
    const status = /^(Restore rejected|Either filename)/.test(msg) ? 400 : 500;
    res.status(status).json({ error: msg });
  }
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
  res.json(result);
});

/**
 * POST /api/backups/external
 * Create an immediate snapshot on the external disk
 */
backupRouter.post('/external', async (req: Request, res: Response) => {
  try {
    let targetPath = req.body.path;
    if (!targetPath || String(targetPath).trim().length === 0) {
      // Fallback to configured setting
      const db = (await import('../db/index.js')).getDb();
      const row: any = db.prepare("SELECT value FROM settings WHERE key = 'external_backup_path'").get();
      targetPath = row?.value;
    }

    if (!targetPath || String(targetPath).trim().length === 0) {
      res.status(400).json({ error: 'Aucun chemin de disque externe configuré ou spécifié.' });
      return;
    }

    const backup = await backupService.createExternalBackup(String(targetPath).trim());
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


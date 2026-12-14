import fs from 'fs';
import path from 'path';
import Database, { Database as DatabaseType } from 'better-sqlite3';
import { getDb, closeDb } from '../db/index.js';

export interface BackupMetadata {
  filename: string;
  size_bytes: number;
  created_at: string;
}

export class BackupService {
  private backupDir: string;
  private timer: NodeJS.Timeout | null = null;

  constructor(backupDir?: string) {
    this.backupDir = backupDir || process.env.BACKUP_DIR || path.join(process.cwd(), 'backups');
    this.ensureDir();
  }

  private ensureDir(): void {
    if (!fs.existsSync(this.backupDir)) {
      fs.mkdirSync(this.backupDir, { recursive: true });
    }
  }

  /**
   * Creates an online SQLite database snapshot using SQLite backup API.
   */
  public async createBackup(): Promise<BackupMetadata> {
    this.ensureDir();
    const db = getDb();

    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const timestamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
    const filename = `backup-${timestamp}.sqlite`;
    const destPath = path.join(this.backupDir, filename);

    // Use better-sqlite3 online backup API
    if (typeof (db as any).backup === 'function') {
      await (db as any).backup(destPath);
    } else {
      // Fallback to VACUUM INTO
      db.prepare(`VACUUM INTO ?`).run(destPath);
    }

    const stat = fs.statSync(destPath);

    // Prune backups older than 30 days
    this.pruneOldBackups(30);

    return {
      filename,
      size_bytes: stat.size,
      created_at: stat.mtime.toISOString()
    };
  }

  /**
   * Columns the app cannot run without, per core table. Table names alone are
   * not a sufficient gate: a file containing 7 empty tables with the right
   * names used to be accepted and then broke schema init after the swap.
   */
  public static readonly REQUIRED_RESTORE_COLUMNS: Record<string, string[]> = {
    settings: ['key', 'value'],
    products: ['id', 'name', 'item_type'],
    skus: ['id', 'product_id', 'code', 'retail_price'],
    stock_levels: ['sku_id', 'location_id', 'lot_id', 'qty'],
    customers: ['id', 'name'],
    register_sessions: ['id', 'status'],
    sales: ['id', 'total_ttc'],
    sale_items: ['id', 'sale_id']
  };

  /**
   * Tests whether an external directory path exists and is writable.
   *
   * The caller supplies the path, so the response must not echo the resolved
   * absolute path, raw `errno`/`syscall` details or free-disk figures: that
   * turns the endpoint into a filesystem oracle. The directory is no longer
   * created here either — testing a path must not write outside known targets.
   */
  public testDirectoryAccess(targetDir: string): { ok: boolean; accessible: boolean; writable: boolean; error?: string } {
    const cleanPath = path.resolve(String(targetDir).trim());
    try {
      const stat = fs.statSync(cleanPath);
      if (!stat.isDirectory()) {
        return { ok: false, accessible: false, writable: false, error: "Le chemin n'est pas un dossier." };
      }

      // Test write permission with temporary probe file
      const probeFile = path.join(cleanPath, `.probe-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.tmp`);
      fs.writeFileSync(probeFile, 'test-write-access');
      fs.unlinkSync(probeFile);

      return { ok: true, accessible: true, writable: true };
    } catch (err: any) {
      const code = err?.code;
      let message = 'Dossier inaccessible.';
      if (code === 'ENOENT') message = 'Dossier introuvable.';
      else if (code === 'EACCES' || code === 'EPERM') message = 'Accès refusé à ce dossier.';
      else if (code === 'ENOTDIR') message = "Le chemin n'est pas un dossier.";
      return { ok: false, accessible: false, writable: false, error: message };
    }
  }

  /**
   * Creates an online SQLite database snapshot directly into a specified external storage directory.
   */
  public async createExternalBackup(targetDir: string): Promise<BackupMetadata> {
    const test = this.testDirectoryAccess(targetDir);
    if (!test.ok || !test.writable) {
      throw new Error(`Le dossier externe est inaccessible ou protégé en écriture: ${test.error || 'Erreur d\'accès'}`);
    }

    const cleanPath = path.resolve(String(targetDir).trim());
    const db = getDb();

    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const timestamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
    const filename = `backup-external-${timestamp}.sqlite`;
    const destPath = path.join(cleanPath, filename);

    if (typeof (db as any).backup === 'function') {
      await (db as any).backup(destPath);
    } else {
      db.prepare(`VACUUM INTO ?`).run(destPath);
    }

    const stat = fs.statSync(destPath);
    return {
      filename,
      size_bytes: stat.size,
      created_at: stat.mtime.toISOString()
    };
  }

  /**
   * Read-only freshness check for the off-machine directory. Never returns the
   * path, so it is safe to expose through the readiness probe.
   */
  public getExternalBackupStatus(targetDir: string): {
    accessible: boolean;
    newest_age_hours: number | null;
    count: number;
    /** PRAGMA integrity_check result for the newest file (null when none). */
    integrity_ok: boolean | null;
    /** True when the target lives on the same device/filesystem as the live DB. */
    same_filesystem: boolean;
  } {
    const cleanPath = path.resolve(String(targetDir).trim());
    let sameFilesystem = false;
    try {
      const dbDir = path.dirname(process.env.DATABASE_PATH || path.join(process.cwd(), 'data/erp.sqlite'));
      sameFilesystem = fs.statSync(cleanPath).dev === fs.statSync(dbDir).dev;
    } catch {
      sameFilesystem = false;
    }
    try {
      const stat = fs.statSync(cleanPath);
      if (!stat.isDirectory()) {
        return { accessible: false, newest_age_hours: null, count: 0, integrity_ok: null, same_filesystem: sameFilesystem };
      }
      const files = fs.readdirSync(cleanPath)
        .filter(file => file.startsWith('backup-external-') && file.endsWith('.sqlite'));
      if (files.length === 0) {
        return { accessible: true, newest_age_hours: null, count: 0, integrity_ok: null, same_filesystem: sameFilesystem };
      }
      let newestMs = 0;
      let newestFile = '';
      for (const file of files) {
        const fileStat = fs.statSync(path.join(cleanPath, file));
        if (fileStat.mtimeMs > newestMs) {
          newestMs = fileStat.mtimeMs;
          newestFile = file;
        }
      }
      // T25: existence + mtime are not proof of a usable copy — verify the
      // newest snapshot actually opens and passes SQLite integrity checks.
      let integrityOk: boolean | null = null;
      if (newestFile) {
        let checkDb: DatabaseType | null = null;
        try {
          checkDb = new Database(path.join(cleanPath, newestFile), { readonly: true });
          const rows = checkDb.prepare('PRAGMA integrity_check').all() as any[];
          integrityOk = rows.length === 1 && String(rows[0]?.integrity_check ?? rows[0]).toLowerCase() === 'ok';
        } catch {
          integrityOk = false;
        } finally {
          try { checkDb?.close(); } catch { /* already closed */ }
        }
      }
      return {
        accessible: true,
        newest_age_hours: newestMs > 0 ? (Date.now() - newestMs) / 3_600_000 : null,
        count: files.length,
        integrity_ok: integrityOk,
        same_filesystem: sameFilesystem
      };
    } catch {
      return { accessible: false, newest_age_hours: null, count: 0, integrity_ok: null, same_filesystem: sameFilesystem };
    }
  }

  /**
   * Lists all existing backup files sorted by creation date (newest first).
   */
  public listBackups(): BackupMetadata[] {
    this.ensureDir();
    const files = fs.readdirSync(this.backupDir);
    const backups: BackupMetadata[] = [];

    for (const file of files) {
      if (!file.endsWith('.sqlite')) continue;
      try {
        const filePath = path.join(this.backupDir, file);
        const stat = fs.statSync(filePath);
        backups.push({
          filename: file,
          size_bytes: stat.size,
          created_at: stat.mtime.toISOString()
        });
      } catch {
        // Ignore unreadable or deleted files
      }
    }

    return backups.sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  /**
   * Deletes backups older than maxAgeDays (default 30 days).
   */
  public pruneOldBackups(maxAgeDays: number = 30): number {
    this.ensureDir();
    const cutoff = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;
    const files = fs.readdirSync(this.backupDir);
    let prunedCount = 0;

    for (const file of files) {
      if (!file.endsWith('.sqlite')) continue;
      const filePath = path.join(this.backupDir, file);
      try {
        const stat = fs.statSync(filePath);
        if (stat.mtimeMs < cutoff) {
          fs.unlinkSync(filePath);
          prunedCount++;
        }
      } catch {
        // Ignore
      }
    }

    return prunedCount;
  }

  /**
   * Gets absolute file path for a given backup filename (with directory traversal guard).
   */
  public getBackupFilePath(filename: string): string | null {
    const safeName = path.basename(filename);
    const filePath = path.join(this.backupDir, safeName);
    if (fs.existsSync(filePath) && safeName.endsWith('.sqlite')) {
      return filePath;
    }
    return null;
  }

  /**
   * Core business tables a restore file must contain. Deliberately NOT the full
   * schema: older backups missing newer tables/columns still restore — the app's
   * normal schema init (CREATE TABLE IF NOT EXISTS + column migrations in
   * server/db/index.ts, run on every getDb() incl. startup and post-restore
   * reopen) recreates whatever is missing.
   */
  public static readonly CORE_RESTORE_TABLES = [
    'settings',
    'products',
    'skus',
    'stock_levels',
    'customers',
    'register_sessions',
    'sales',
    'sale_items'
  ];

  /**
   * Table names the app expects, derived from server/db/schema.sql.
   * Informational: validation only enforces CORE_RESTORE_TABLES so that older
   * backups (missing newer tables/columns) still restore cleanly.
   */
  public getRequiredTables(): string[] {
    const schemaPath = path.join(process.cwd(), 'server/db/schema.sql');
    const sql = fs.readFileSync(schemaPath, 'utf8');
    const names: string[] = [];
    const re = /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+["']?(\w+)["']?/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(sql)) !== null) {
      names.push(m[1]);
    }
    return names;
  }

  /**
   * Validates an uploaded/SQLite file before it may replace the live DB:
   * (a) PRAGMA integrity_check + foreign_key_check,
   * (b) contains every table the app expects.
   * Throws with a clear message on any failure. Live DB untouched.
   */
  public validateRestoreFile(sourcePath: string): void {
    let checkDb: DatabaseType | null = null;
    try {
      checkDb = new Database(sourcePath, { readonly: true });
    } catch (err: any) {
      throw new Error(`Restore rejected: file is not a readable SQLite database (${err?.message || err})`);
    }
    try {
      let integrity: any[];
      try {
        integrity = checkDb.prepare('PRAGMA integrity_check').all() as any[];
      } catch (err: any) {
        throw new Error(`Restore rejected: integrity check could not run (${err?.message || err})`);
      }
      const bad = integrity.filter(r => String(r?.integrity_check ?? r).toLowerCase() !== 'ok');
      if (bad.length > 0) {
        throw new Error(`Restore rejected: PRAGMA integrity_check failed (${JSON.stringify(bad.slice(0, 3))})`);
      }

      const fkViolations = checkDb.prepare('PRAGMA foreign_key_check').all() as any[];
      if (fkViolations.length > 0) {
        throw new Error(`Restore rejected: PRAGMA foreign_key_check found ${fkViolations.length} violation(s)`);
      }

      const existing = new Set(
        (checkDb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as any[]).map(r => r.name)
      );
      const missing = BackupService.CORE_RESTORE_TABLES.filter(t => !existing.has(t));
      if (missing.length > 0) {
        throw new Error(`Restauration refusée : table(s) requise(s) manquante(s) : ${missing.join(', ')}`);
      }

      // Table names are not enough: a file with 7 stub tables would swap
      // cleanly and then fail schema init, leaving the live DB unusable.
      for (const [table, required] of Object.entries(BackupService.REQUIRED_RESTORE_COLUMNS)) {
        const cols = new Set(
          (checkDb.prepare(`PRAGMA table_info(${table})`).all() as any[]).map(c => c.name)
        );
        const missingCols = required.filter(c => !cols.has(c));
        if (missingCols.length > 0) {
          throw new Error(
            `Restauration refusée : la table ${table} ne contient pas les colonnes requises : ${missingCols.join(', ')}`
          );
        }
      }
    } finally {
      try { checkDb.close(); } catch {}
    }
  }

  /**
   * Restores database from a specified backup file in backups/ or base64 data.
   * Hardened: validate first, snapshot current DB to backups/pre-restore-<ts>.sqlite,
   * then swap atomically (temp file + rename). On any failure the live DB is kept.
   */
  public async restoreBackup(source: { filename?: string; fileData?: string }): Promise<{ success: boolean; message: string }> {
    const dbPath = process.env.DATABASE_PATH || path.join(process.cwd(), 'data/erp.sqlite');
    let sourcePath = '';
    let tempCreated = false;

    if (source.filename) {
      const found = this.getBackupFilePath(source.filename);
      if (!found) {
        throw new Error(`Fichier de sauvegarde « ${source.filename} » introuvable dans le dossier des sauvegardes.`);
      }
      sourcePath = found;
    } else if (source.fileData) {
      this.ensureDir();
      const tempPath = path.join(this.backupDir, `restore-temp-${Date.now()}.sqlite`);
      const buffer = Buffer.from(source.fileData, 'base64');
      fs.writeFileSync(tempPath, buffer);
      sourcePath = tempPath;
      tempCreated = true;
    } else {
      throw new Error('Le nom de fichier ou les données du fichier (base64) doivent être fournis');
    }

    try {
      // 1. Validate BEFORE touching the live DB (integrity, FK, required tables)
      this.validateRestoreFile(sourcePath);

      // 2. Safety snapshot of the current DB into backups/
      this.ensureDir();
      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
      const snapshotPath = path.join(this.backupDir, `pre-restore-${stamp}.sqlite`);
      try {
        const live = getDb();
        if (typeof (live as any).backup === 'function') {
          await (live as any).backup(snapshotPath);
        } else if (fs.existsSync(dbPath)) {
          fs.copyFileSync(dbPath, snapshotPath);
        }
      } catch (snapErr: any) {
        throw new Error(`Restore aborted: could not snapshot current database (${snapErr?.message || snapErr})`);
      }

      // Ensure data directory exists
      const dir = path.dirname(dbPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }

      // 3. Atomic swap: stage next to the live file, close, rename, clean WAL/SHM, reopen
      const stagePath = `${dbPath}.restore-${Date.now()}.tmp`;
      fs.copyFileSync(sourcePath, stagePath);
      closeDb();
      try {
        fs.renameSync(stagePath, dbPath);
      } catch (swapErr: any) {
        try { if (fs.existsSync(stagePath)) fs.unlinkSync(stagePath); } catch {}
        getDb();
        throw new Error(`Restore failed during swap, current database kept (${swapErr?.message || swapErr})`);
      }

      // Clean up wal and shm files if they exist
      if (fs.existsSync(`${dbPath}-wal`)) {
        try { fs.unlinkSync(`${dbPath}-wal`); } catch {}
      }
      if (fs.existsSync(`${dbPath}-shm`)) {
        try { fs.unlinkSync(`${dbPath}-shm`); } catch {}
      }

      // Re-open DB. getDb() runs the normal schema init (CREATE TABLE IF NOT
      // EXISTS + column migrations), so older backups missing newer tables or
      // columns (e.g. register_cash_movements.expense_id) are migrated here —
      // the same init also runs on every server startup.
      try {
        getDb();
      } catch (initErr: any) {
        // Validation passed but the app still cannot open the file (schema
        // init/immutable-table failure). Roll the previous database back
        // instead of reporting 500 while an unusable file sits in place.
        try { closeDb(); } catch {}
        try {
          fs.copyFileSync(snapshotPath, dbPath);
          for (const suffix of ['-wal', '-shm']) {
            try { if (fs.existsSync(dbPath + suffix)) fs.unlinkSync(dbPath + suffix); } catch {}
          }
          getDb();
        } catch (rollbackErr: any) {
          throw new Error(
            `Restore failed after swap and rollback failed: ${initErr?.message || initErr} / ${rollbackErr?.message || rollbackErr}`
          );
        }
        throw new Error(
          `Restore rejected: the file could not be opened by the app (${initErr?.message || initErr}). Previous database restored.`
        );
      }

      return { success: true, message: 'Base de données restaurée' };
    } finally {
      if (tempCreated && fs.existsSync(sourcePath)) {
        try { fs.unlinkSync(sourcePath); } catch {}
      }
    }
  }

  /**
   * Checks whether the newest backup is older than 24 hours (or none exists)
   * and runs an initial backup snapshot immediately if needed.
   */
  public async checkAndRunInitialBackup(): Promise<boolean> {
    try {
      const backups = this.listBackups();
      const newest = backups[0];
      const nowMs = Date.now();
      const oneDayMs = 24 * 60 * 60 * 1000;

      const isOlderThan24h = !newest || (nowMs - new Date(newest.created_at).getTime()) > oneDayMs;
      if (isOlderThan24h) {
        console.log('[BackupService] Newest backup is older than 24h (or none exists). Running startup backup...');
        const res = await this.createBackup();
        console.log(`[BackupService] Startup backup completed: ${res.filename} (${res.size_bytes} bytes)`);
        return true;
      }
      return false;
    } catch (err) {
      console.error('[BackupService] Startup backup check failed:', err);
      return false;
    }
  }

  /**
   * Starts daily automated backup schedule (runs startup check, then every 24 hours).
   */
  public startDailySchedule(): void {
    if (this.timer) return;
    this.checkAndRunInitialBackup().catch(() => {});

    const intervalMs = 24 * 60 * 60 * 1000; // 24 hours
    this.timer = setInterval(async () => {
      try {
        console.log('[BackupService] Running scheduled daily automated backup...');
        const res = await this.createBackup();
        console.log(`[BackupService] Daily backup completed: ${res.filename} (${res.size_bytes} bytes)`);
      } catch (err) {
        console.error('[BackupService] Daily automated backup failed:', err);
      }
    }, intervalMs);

    if (this.timer.unref) {
      this.timer.unref();
    }
  }

  public stopSchedule(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

export const backupService = new BackupService();

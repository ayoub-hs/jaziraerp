import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database, { Database as DatabaseType } from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { BackupService } from '../services/backupService.js';
import { resetTestDb, getDb, app, request } from '../../tests/testApp.js';
import { hashSecret } from './auth.js';

describe('Step 15: Backup Service & Snapshot Verification', () => {
  let tempBackupDir: string;
  let service: BackupService;

  beforeEach(() => {
    tempBackupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-test-backups-'));
    service = new BackupService(tempBackupDir);
  });

  afterEach(() => {
    if (fs.existsSync(tempBackupDir)) {
      fs.rmSync(tempBackupDir, { recursive: true, force: true });
    }
  });

  it('creates a valid, queryable SQLite snapshot file on demand', async () => {
    const backupMeta = await service.createBackup();
    expect(backupMeta.filename.startsWith('backup-')).toBe(true);
    expect(backupMeta.filename.endsWith('.sqlite')).toBe(true);
    expect(backupMeta.size_bytes).toBeGreaterThan(0);
    expect(backupMeta.created_at).toBeTruthy();

    const fullPath = path.join(tempBackupDir, backupMeta.filename);
    expect(fs.existsSync(fullPath)).toBe(true);

    // Verify the snapshot can be opened and queried as a valid SQLite DB
    const restoredDb: DatabaseType = new Database(fullPath, { readonly: true });
    const tables = restoredDb.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all() as Array<{ name: string }>;
    expect(tables.length).toBeGreaterThan(0);
    restoredDb.close();
  });

  it('writes an external snapshot to a mounted off-machine directory', async () => {
    const externalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-test-external-'));
    try {
      const meta = await service.createExternalBackup(externalDir);
      expect(meta.filename.startsWith('backup-external-')).toBe(true);
      expect(meta.filename.endsWith('.sqlite')).toBe(true);

      const fullPath = path.join(externalDir, meta.filename);
      expect(fs.existsSync(fullPath)).toBe(true);

      const externalDb: DatabaseType = new Database(fullPath, { readonly: true });
      const tables = externalDb
        .prepare("SELECT name FROM sqlite_master WHERE type='table'")
        .all() as Array<{ name: string }>;
      expect(tables.some(t => t.name === 'sales')).toBe(true);
      expect(externalDb.prepare('PRAGMA integrity_check').all()).toEqual([{ integrity_check: 'ok' }]);
      externalDb.close();

      // The off-machine copy is independent: it must not be pruned with the
      // local backup directory.
      expect(service.listBackups()).toHaveLength(0);
    } finally {
      fs.rmSync(externalDir, { recursive: true, force: true });
    }
  });

  it('refuses an external snapshot when the target mount is missing', async () => {
    await expect(service.createExternalBackup(path.join(tempBackupDir, 'not-mounted')))
      .rejects.toThrow(/inaccessible|introuvable/i);
  });

  it('lists existing backups in descending chronological order', async () => {
    // Create first backup
    const b1 = await service.createBackup();

    // Create a mock older backup
    const olderFile = 'backup-2026-08-01_10-00-00.sqlite';
    const olderPath = path.join(tempBackupDir, olderFile);
    fs.writeFileSync(olderPath, 'fake-sqlite-content');
    // Set older mtime
    const oldDate = new Date('2026-08-01T10:00:00Z');
    fs.utimesSync(olderPath, oldDate, oldDate);

    const list = service.listBackups();
    expect(list.length).toBe(2);
    expect(list[0].filename).toBe(b1.filename); // Newest first
    expect(list[1].filename).toBe(olderFile);
  });

  it('prunes backup snapshots older than 30 days while retaining recent ones', async () => {
    // 1. Fresh backup
    const recent = await service.createBackup();

    // 2. Old backup (45 days old)
    const oldFile = 'backup-2026-07-01_10-00-00.sqlite';
    const oldPath = path.join(tempBackupDir, oldFile);
    fs.writeFileSync(oldPath, 'fake-sqlite-data');
    const oldDate = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000);
    fs.utimesSync(oldPath, oldDate, oldDate);

    const prunedCount = service.pruneOldBackups(30);
    expect(prunedCount).toBe(1);

    expect(fs.existsSync(oldPath)).toBe(false);
    expect(fs.existsSync(path.join(tempBackupDir, recent.filename))).toBe(true);
  });

  it('guards against directory traversal in getBackupFilePath', () => {
    // Normal file
    const safeFile = 'backup-test.sqlite';
    fs.writeFileSync(path.join(tempBackupDir, safeFile), 'data');
    expect(service.getBackupFilePath(safeFile)).toBe(path.join(tempBackupDir, safeFile));

    // Traversal attempts
    expect(service.getBackupFilePath('../../../etc/passwd')).toBe(null);
    expect(service.getBackupFilePath('nonexistent.sqlite')).toBe(null);
    expect(service.getBackupFilePath('something.txt')).toBe(null);
  });

  it('restores a valid database snapshot from file and verifies content', async () => {
    // 1. Create a valid backup
    const backupMeta = await service.createBackup();
    expect(backupMeta.filename).toBeTruthy();

    // 2. Restore from the filename
    const res = await service.restoreBackup({ filename: backupMeta.filename });
    expect(res.success).toBe(true);
    expect(res.message).toContain('restaurée');
  });

  it('rejects invalid or corrupted files when attempting restore', async () => {
    // Invalid base64 file data
    const fakeData = Buffer.from('this is not a sqlite database').toString('base64');
    await expect(service.restoreBackup({ fileData: fakeData })).rejects.toThrow();
  });

  it('rejects a corrupt file and keeps the live DB untouched', async () => {
    resetTestDb();
    getDb().prepare(
      "INSERT INTO customers (id, name, type, created_at, updated_at) VALUES ('cust-live', 'Live Customer', 'RETAIL', '2026-09-07', '2026-09-07')"
    ).run();

    const corrupt = Buffer.from([0x00, 0x01, 0x02, 0x03, 0xff, 0xfe, 0x00, 0x53, 0x51, 0x4c, 0x69, 0x74, 0x65]).toString('base64');
    await expect(service.restoreBackup({ fileData: corrupt })).rejects.toThrow(/integrity|readable|SQLite/i);

    // Live DB still intact
    const row: any = getDb().prepare('SELECT name FROM customers WHERE id = ?').get('cust-live');
    expect(row?.name).toBe('Live Customer');
    resetTestDb();
  });

  it('rejects a foreign SQLite file with wrong tables and keeps the live DB', async () => {
    resetTestDb();
    const foreignPath = path.join(tempBackupDir, 'foreign.sqlite');
    const foreign = new Database(foreignPath);
    foreign.exec('CREATE TABLE unrelated (id INTEGER PRIMARY KEY, note TEXT)');
    foreign.exec("INSERT INTO unrelated (note) VALUES ('not our schema')");
    foreign.close();

    const fileData = fs.readFileSync(foreignPath).toString('base64');
    await expect(service.restoreBackup({ fileData })).rejects.toThrow(/table\(s\) requise\(s\) manquante\(s\)/i);

    // No snapshot swap happened: live DB still has full schema, no 'unrelated' table
    const tables = (getDb().prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as any[]).map(t => t.name);
    expect(tables).not.toContain('unrelated');
    expect(tables).toContain('sales');
    resetTestDb();
  });

  it('restores an older backup missing a later-added column and migrates it', async () => {
    resetTestDb();
    // Simulate an older backup predating the catalog_unit_price migration.
    getDb().exec('ALTER TABLE sale_items DROP COLUMN catalog_unit_price');
    const before = getDb().prepare('PRAGMA table_info(sale_items)').all() as any[];
    expect(before.some(c => c.name === 'catalog_unit_price')).toBe(false);

    const backupMeta = await service.createBackup();
    const res = await service.restoreBackup({ filename: backupMeta.filename });
    expect(res.success).toBe(true);

    // Post-restore reopen ran the normal schema init: column is back.
    const after = getDb().prepare('PRAGMA table_info(sale_items)').all() as any[];
    expect(after.some(c => c.name === 'catalog_unit_price')).toBe(true);
    resetTestDb();
  });

  it('restores a valid backup and leaves a pre-restore safety snapshot', async () => {
    resetTestDb();
    getDb().prepare(
      "INSERT INTO customers (id, name, type, created_at, updated_at) VALUES ('cust-marker', 'Marker', 'RETAIL', '2026-09-07', '2026-09-07')"
    ).run();
    const backupMeta = await service.createBackup();
    getDb().prepare('DELETE FROM customers WHERE id = ?').run('cust-marker');

    const res = await service.restoreBackup({ filename: backupMeta.filename });
    expect(res.success).toBe(true);

    const row: any = getDb().prepare('SELECT name FROM customers WHERE id = ?').get('cust-marker');
    expect(row?.name).toBe('Marker');

    const snapshots = fs.readdirSync(tempBackupDir).filter(f => f.startsWith('pre-restore-') && f.endsWith('.sqlite'));
    expect(snapshots.length).toBe(1);
    resetTestDb();
  });

  it('rejects a stub file whose tables exist but lack required columns', async () => {
    resetTestDb();
    const stubPath = path.join(tempBackupDir, 'stub.sqlite');
    const stub = new Database(stubPath);
    for (const t of BackupService.CORE_RESTORE_TABLES) {
      stub.exec(`CREATE TABLE ${t} (id TEXT PRIMARY KEY, key TEXT, value TEXT, name TEXT, created_at TEXT, updated_at TEXT)`);
    }
    stub.close();

    const fileData = fs.readFileSync(stubPath).toString('base64');
    await expect(service.restoreBackup({ fileData })).rejects.toThrow(/ne contient pas les colonnes requises/i);

    // Live schema untouched
    const productCols = (getDb().prepare('PRAGMA table_info(products)').all() as any[]).map(c => c.name);
    expect(productCols).toContain('item_type');
    const skuCols = (getDb().prepare('PRAGMA table_info(skus)').all() as any[]).map(c => c.name);
    expect(skuCols).toContain('code');
    resetTestDb();
  });

  it('testDirectoryAccess reports access without leaking paths, size or creating directories', () => {
    const missing = path.join(tempBackupDir, 'does-not-exist');
    const missingRes = service.testDirectoryAccess(missing);
    expect(missingRes.ok).toBe(false);
    expect(missingRes.error).toBe('Dossier introuvable.');
    expect(fs.existsSync(missing)).toBe(false);
    expect(JSON.stringify(missingRes)).not.toContain(tempBackupDir);
    expect((missingRes as any).free_bytes).toBeUndefined();

    const okRes = service.testDirectoryAccess(tempBackupDir);
    expect(okRes.ok).toBe(true);
    expect(okRes.accessible).toBe(true);
    expect(JSON.stringify(okRes)).not.toContain(tempBackupDir);
    expect((okRes as any).free_bytes).toBeUndefined();
  });

  it('runs initial backup at startup if no backup exists or newest is older than 24h', async () => {
    // 1. No backup exists -> runs initial backup
    expect(service.listBackups().length).toBe(0);
    const ranInitial = await service.checkAndRunInitialBackup();
    expect(ranInitial).toBe(true);
    expect(service.listBackups().length).toBe(1);

    // 2. Newest backup is fresh (< 24h) -> does not run backup
    const ranFresh = await service.checkAndRunInitialBackup();
    expect(ranFresh).toBe(false);
    expect(service.listBackups().length).toBe(1);

    // 3. Newest backup is older than 24h -> runs backup
    const current = service.listBackups()[0];
    const olderFile = 'backup-2026-10-01_10-00-00.sqlite';
    fs.renameSync(path.join(tempBackupDir, current.filename), path.join(tempBackupDir, olderFile));
    const olderDate = new Date(Date.now() - 25 * 60 * 60 * 1000);
    fs.utimesSync(path.join(tempBackupDir, olderFile), olderDate, olderDate);

    const ranStale = await service.checkAndRunInitialBackup();
    expect(ranStale).toBe(true);
    expect(service.listBackups().length).toBe(2);
  });
});


describe('Backup route guards (Phase 0 F-03/F-10)', () => {
  function configureAuth(locked: boolean) {
    const db = getDb();
    const salt = db.prepare("SELECT value FROM settings WHERE key = 'install_salt'").get() as any;
    const effectiveSalt = salt?.value;
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('master_password_hash', ?)")
      .run(hashSecret('correct-master-password', effectiveSalt));
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('pin_hash', ?)").run('a'.repeat(128));
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('is_auth_configured', 'true')").run();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('is_locked', ?)").run(locked ? 'true' : 'false');
  }

  beforeEach(() => {
    resetTestDb();
    configureAuth(false);
  });

  it('refuses to restore without the master password', async () => {
    const res = await request(app)
      .post('/api/backups/restore')
      .send({ filename: 'backup-2026-01-01_00-00-00.sqlite' });
    expect(res.status).toBe(401);
    expect(res.body.error).toContain('Mot de passe maître requis');
  });

  it('refuses to restore with a wrong master password', async () => {
    const res = await request(app)
      .post('/api/backups/restore')
      .send({ filename: 'backup-2026-01-01_00-00-00.sqlite', master_password: 'wrong' });
    expect(res.status).toBe(401);
    expect(res.body.error).toContain('incorrect');
  });

  it('refuses to restore while a register session is open', async () => {
    const opened = await request(app)
      .post('/api/register/open')
      .send({ counter_name: 'Countertop', opening_cash: 100 });
    expect(opened.status).toBe(201);

    const res = await request(app)
      .post('/api/backups/restore')
      .send({ file_data: Buffer.from('not a sqlite file').toString('base64'), master_password: 'correct-master-password' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('OPEN_SESSIONS');
  });

  it('accepts the master password and then rejects an invalid file', async () => {
    const file_data = Buffer.from('not a sqlite file').toString('base64');
    const res = await request(app)
      .post('/api/backups/restore')
      .send({ file_data, master_password: 'correct-master-password' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Restore rejected/i);
  });

  it('hides the backup list while the register is locked', async () => {
    configureAuth(true);
    const res = await request(app).get('/api/backups');
    expect(res.status).toBe(423);
  });

  it('lists backups once unlocked', async () => {
    const res = await request(app).get('/api/backups');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
  });

  it('POST /api/backups/external honors destination_dir when no path is configured (T25)', async () => {
    const externalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-test-external-alias-'));
    try {
      const res = await request(app).post('/api/backups/external').send({ destination_dir: externalDir });
      expect(res.status).toBe(201);
      const files = fs.readdirSync(externalDir).filter(name => name.startsWith('backup-external-') && name.endsWith('.sqlite'));
      expect(files).toHaveLength(1);
    } finally {
      fs.rmSync(externalDir, { recursive: true, force: true });
    }
  });
});

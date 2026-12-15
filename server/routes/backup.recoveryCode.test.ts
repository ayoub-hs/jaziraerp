import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { app, request, resetTestDb, getDb, unauthenticatedRequest } from '../../tests/testApp.js';
import { BackupService } from '../services/backupService.js';
import {
  ensureRecoveryCodeProvisioned,
  recoveryCodeFilePath
} from '../services/restoreRecoveryCode.js';

/**
 * T34 (audit fix 2026-12): on a fresh install (auth not configured) a restore
 * requires the single-use recovery code provisioned in a 0600 file next to
 * the database. Configured installs keep the master-password path unchanged.
 */

let tempDir = '';
let codeFile = '';

function storedCode(): string {
  const parsed = JSON.parse(fs.readFileSync(codeFile, 'utf8'));
  return parsed.code as string;
}

async function validBackupBase64(): Promise<string> {
  const service = new BackupService(path.join(tempDir, 'backups'));
  const meta = await service.createBackup();
  return fs.readFileSync(path.join(tempDir, 'backups', meta.filename)).toString('base64');
}

const restoreWith = (body: any) =>
  unauthenticatedRequest(app).post('/api/backups/restore').send(body);

describe('fresh-install restore recovery code (T34)', () => {
  beforeEach(async () => {
    resetTestDb();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jazira-recovery-'));
    codeFile = path.join(tempDir, 'restore-recovery-code.txt');
    process.env.RESTORE_RECOVERY_CODE_FILE = codeFile;
    ensureRecoveryCodeProvisioned();
  });

  afterEach(() => {
    delete process.env.RESTORE_RECOVERY_CODE_FILE;
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
    resetTestDb();
  });

  it('provisions a high-entropy code in a 0600 file and keeps it across calls', () => {
    expect(recoveryCodeFilePath()).toBe(codeFile);
    const code = storedCode();
    expect(code).toMatch(/^[a-f0-9]{64}$/);
    const mode = fs.statSync(codeFile).mode & 0o777;
    expect(mode).toBe(0o600);
    ensureRecoveryCodeProvisioned();
    expect(storedCode()).toBe(code);
  });

  it('rejects a restore without a code (401) and with a wrong code (401)', async () => {
    const fileData = await validBackupBase64();
    const missing = await restoreWith({ file_data: fileData });
    expect(missing.status).toBe(401);
    expect(missing.body.code).toBe('RECOVERY_CODE_REQUIRED');

    const wrong = await restoreWith({ file_data: fileData, recovery_code: '0'.repeat(64) });
    expect(wrong.status).toBe(401);
    expect(wrong.body.code).toBe('RECOVERY_CODE_INVALID');
  });

  it('restores once with the valid code, consumes it, and rejects replay', async () => {
    const db = getDb();
    const t = new Date().toISOString();
    db.prepare(`INSERT INTO customers (id, name, type, wallet_balance, created_at, updated_at)
      VALUES ('cust-marker', 'Marker', 'RETAIL', 0, ?, ?)`).run(t, t);
    const fileData = await validBackupBase64();
    db.prepare("DELETE FROM customers WHERE id = 'cust-marker'").run();

    const code = storedCode();
    const ok = await restoreWith({ file_data: fileData, recovery_code: code });
    expect(ok.status).toBe(200);
    expect(fs.existsSync(codeFile)).toBe(false);
    const marker: any = getDb().prepare("SELECT id FROM customers WHERE id = 'cust-marker'").get();
    expect(marker).toBeTruthy();

    const replay = await restoreWith({ file_data: fileData, recovery_code: code });
    expect(replay.status).toBe(401);
  });

  it('rejects an expired code and provisions a fresh one', async () => {
    const parsed = JSON.parse(fs.readFileSync(codeFile, 'utf8'));
    const expired = { ...parsed, created_at: new Date(Date.now() - 16 * 60_000).toISOString() };
    fs.writeFileSync(codeFile, JSON.stringify(expired), { mode: 0o600 });
    const oldCode = parsed.code as string;

    const res = await restoreWith({ file_data: await validBackupBase64(), recovery_code: oldCode });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('RECOVERY_CODE_EXPIRED');
    expect(storedCode()).not.toBe(oldCode);
  });

  it('rotates the code after repeated wrong attempts', async () => {
    const original = storedCode();
    const fileData = await validBackupBase64();
    for (let i = 0; i < 5; i += 1) {
      const res = await restoreWith({ file_data: fileData, recovery_code: 'f'.repeat(64) });
      expect(res.status).toBe(401);
    }
    expect(storedCode()).not.toBe(original);
    const res = await restoreWith({ file_data: fileData, recovery_code: original });
    expect(res.status).toBe(401);
  });

  it('provisions a fresh code when the restore itself fails after consumption', async () => {
    const code = storedCode();
    const badFile = Buffer.from('not a sqlite file').toString('base64');
    const failed = await restoreWith({ file_data: badFile, recovery_code: code });
    expect(failed.status).toBe(400);
    // Old code is gone for good; a new one was provisioned for the retry.
    expect(fs.existsSync(codeFile)).toBe(true);
    expect(storedCode()).not.toBe(code);

    const retry = await restoreWith({ file_data: await validBackupBase64(), recovery_code: storedCode() });
    expect(retry.status).toBe(200);
  });

  it('allows only one of two concurrent restores with the same code', async () => {
    const fileData = await validBackupBase64();
    const code = storedCode();
    const [a, b] = await Promise.all([
      restoreWith({ file_data: fileData, recovery_code: code }),
      restoreWith({ file_data: fileData, recovery_code: code })
    ]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([200, 401]);
  });

  it('deletes the recovery code when first-run setup completes', async () => {
    expect(fs.existsSync(codeFile)).toBe(true);
    const setup = await unauthenticatedRequest(app).post('/api/auth/setup')
      .send({ pin: '7788', password: 'secureMasterKey123' });
    expect(setup.status).toBe(200);
    expect(fs.existsSync(codeFile)).toBe(false);
  });
});

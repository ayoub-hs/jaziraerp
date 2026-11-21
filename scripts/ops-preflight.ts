/**
 * Production preflight / backup-and-migration drill.
 *
 * Usage:
 *   npx tsx scripts/ops-preflight.ts [--db <path>] [--backups <dir>] [--keep-drill]
 *
 * It never restores over the live database. It snapshots the live file with
 * SQLite's online backup API, validates the snapshot, migrates a throwaway
 * copy, and compares core row counts. Exit code 1 means do not deploy.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import Database from 'better-sqlite3';
import { BackupService } from '../server/services/backupService.js';
import { getDb } from '../server/db/index.js';

interface CheckResult {
  name: string;
  ok: boolean;
  detail: string;
  warning?: boolean;
}

function argValue(flag: string): string | null {
  const index = process.argv.indexOf(flag);
  if (index === -1) return null;
  return process.argv[index + 1] || null;
}

function timestamp(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
}

function tableCounts(db: Database.Database, tables: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  const existing = new Set(
    (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>)
      .map(row => row.name)
  );
  for (const table of tables) {
    if (!existing.has(table)) continue;
    counts[table] = Number((db.prepare(`SELECT COUNT(*) as c FROM "${table}"`).get() as any)?.c || 0);
  }
  return counts;
}

function check(checks: CheckResult[], name: string, ok: boolean, detail: string, warning = false): void {
  checks.push({ name, ok, detail, warning });
}

async function main(): Promise<void> {
  const dbPath = path.resolve(
    argValue('--db') || process.env.DATABASE_PATH || path.join(process.cwd(), 'data/erp.sqlite')
  );
  const backupDir = path.resolve(
    argValue('--backups') || process.env.BACKUP_DIR || path.join(process.cwd(), 'backups')
  );
  const keepDrill = process.argv.includes('--keep-drill');
  const checks: CheckResult[] = [];

  if (!fs.existsSync(dbPath)) {
    console.error(`[preflight] Database introuvable: ${dbPath}`);
    process.exit(1);
  }
  const stat = fs.statSync(dbPath);
  check(checks, 'Base de données', stat.isFile() && stat.size > 0, `${dbPath} (${stat.size} octets)`);
  check(
    checks,
    'Dossier de sauvegardes',
    (() => {
      try {
        fs.mkdirSync(backupDir, { recursive: true });
        const probe = path.join(backupDir, `.preflight-${Date.now()}.tmp`);
        fs.writeFileSync(probe, 'ok');
        fs.unlinkSync(probe);
        return true;
      } catch (err: any) {
        check(checks, 'Dossier de sauvegardes (détail)', false, err?.message || String(err));
        return false;
      }
    })(),
    backupDir
  );

  // 1. Read the live database without mutating it.
  let live: Database.Database | null = null;
  let liveCounts: Record<string, number> = {};
  try {
    live = new Database(dbPath, { readonly: true, fileMustExist: true });
    const integrity = live.prepare('PRAGMA integrity_check').all() as any[];
    const bad = integrity.filter(row => String((row as any).integrity_check ?? row).toLowerCase() !== 'ok');
    check(checks, 'Intégrité SQLite (live)', bad.length === 0, bad.length ? JSON.stringify(bad.slice(0, 3)) : 'ok');

    const fk = live.prepare('PRAGMA foreign_key_check').all() as any[];
    check(checks, 'Clés étrangères (live)', fk.length === 0, fk.length ? `${fk.length} violation(s)` : 'ok');

    liveCounts = tableCounts(live, [
      'products',
      'product_families',
      'customers',
      'suppliers',
      'purchases',
      'purchase_items',
      'sales',
      'sale_items',
      'withholding_certificates',
      'audit_log'
    ]);
  } catch (err: any) {
    check(checks, 'Lecture de la base live', false, err?.message || String(err));
  } finally {
    try { live?.close(); } catch {}
  }

  // 2. Online snapshot into the backups directory.
  const snapshotPath = path.join(backupDir, `preflight-${timestamp()}.sqlite`);
  let snapshotOk = false;
  try {
    const source = new Database(dbPath, { readonly: true, fileMustExist: true });
    try {
      await (source as any).backup(snapshotPath);
    } finally {
      source.close();
    }
    snapshotOk = fs.existsSync(snapshotPath) && fs.statSync(snapshotPath).size > 0;
    const hash = crypto.createHash('sha256').update(fs.readFileSync(snapshotPath)).digest('hex');
    check(checks, 'Instantané de sauvegarde', snapshotOk, `${snapshotPath} · sha256 ${hash.slice(0, 16)}…`);
  } catch (err: any) {
    check(checks, 'Instantané de sauvegarde', false, err?.message || String(err));
  }

  if (snapshotOk) {
    // 3. BackupService validation (integrity, FK, required tables/columns).
    try {
      new BackupService(backupDir).validateRestoreFile(snapshotPath);
      check(checks, 'Validation du fichier de restauration', true, 'intégrité, FK, tables/colonnes minimales OK');
    } catch (err: any) {
      check(checks, 'Validation du fichier de restauration', false, err?.message || String(err));
    }

    // 4. Migrate a throwaway copy and compare row counts.
    const drillPath = path.join(
      os.tmpdir(),
      `jazira-drill-${process.pid}-${Date.now()}.sqlite`
    );
    fs.copyFileSync(snapshotPath, drillPath);
    let drillDb: Database.Database | null = null;
    try {
      drillDb = getDb(drillPath);
      const integrity = drillDb.prepare('PRAGMA integrity_check').all() as any[];
      const bad = integrity.filter(row => String((row as any).integrity_check ?? row).toLowerCase() !== 'ok');
      check(checks, 'Intégrité après migration', bad.length === 0, bad.length ? JSON.stringify(bad.slice(0, 3)) : 'ok');

      const fk = drillDb.prepare('PRAGMA foreign_key_check').all() as any[];
      check(checks, 'Clés étrangères après migration', fk.length === 0, fk.length ? `${fk.length} violation(s)` : 'ok');

      const required = new BackupService(backupDir).getRequiredTables();
      const existing = new Set(
        (drillDb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>)
          .map(row => row.name)
      );
      const missing = required.filter(table => !existing.has(table));
      check(checks, 'Tables du schéma courant', missing.length === 0, missing.length ? `manquantes: ${missing.join(', ')}` : `${required.length} tables`);

      const requiredColumns: Array<[string, string]> = [
        ['suppliers', 'credit_balance'],
        ['products', 'tax_profile_id'],
        ['sales', 'tax_breakdown_json'],
        ['sales', 'invoice_status'],
        ['delivery_notes', 'status'],
        ['credit_notes', 'cancelled_at'],
        ['withholding_certificates', 'tej_action'],
        ['withholding_certificates', 'tej_declaration_id'],
        ['fiscal_periods', 'period_key'],
        ['document_sequences', 'last_number'],
        ['purchase_returns', 'return_number'],
        ['purchase_return_items', 'quantity_returned'],
        ['products', 'stock_policy'],
        ['supplier_credit_applications', 'amount'],
        ['supplier_credit_allocations', 'amount_allocated'],
        ['tej_declarations', 'file_hash']
      ];
      const missingColumns: string[] = [];
      for (const [table, column] of requiredColumns) {
        if (!existing.has(table)) {
          missingColumns.push(`${table}.${column}`);
          continue;
        }
        const cols = new Set(
          (drillDb.prepare(`PRAGMA table_info("${table}")`).all() as Array<{ name: string }>).map(col => col.name)
        );
        if (!cols.has(column)) missingColumns.push(`${table}.${column}`);
      }
      check(
        checks,
        'Colonnes critiques',
        missingColumns.length === 0,
        missingColumns.length ? `manquantes: ${missingColumns.join(', ')}` : `${requiredColumns.length} colonnes`
      );

      const drillCounts = tableCounts(drillDb, Object.keys(liveCounts));
      const countProblems = Object.entries(liveCounts)
        .filter(([table, count]) => (drillCounts[table] ?? 0) < count)
        .map(([table, count]) => `${table}: ${count} → ${drillCounts[table] ?? 0}`);
      check(
        checks,
        'Conservation des données',
        countProblems.length === 0,
        countProblems.length ? countProblems.join(' · ') : 'aucune perte de lignes détectée'
      );

      const authConfigured = drillDb
        .prepare("SELECT value FROM settings WHERE key = 'is_auth_configured'")
        .get() as { value?: string } | undefined;
      check(
        checks,
        'Authentification configurée',
        authConfigured?.value === 'true',
        authConfigured?.value === 'true' ? 'oui' : 'non — terminer l’installation avant la mise en production',
        authConfigured?.value !== 'true'
      );

      const modulesRow = drillDb
        .prepare("SELECT value FROM settings WHERE key = 'enabled_modules'")
        .get() as { value?: string } | undefined;
      let moduleCount = 0;
      let modulesValid = false;
      try {
        const parsed = modulesRow?.value ? JSON.parse(modulesRow.value) : null;
        modulesValid = Array.isArray(parsed);
        moduleCount = modulesValid ? parsed.length : 0;
      } catch {
        modulesValid = false;
        moduleCount = 0;
      }
      check(
        checks,
        'Modules configurés',
        modulesValid,
        modulesValid
          ? `${moduleCount} module(s)`
          : 'paramètre enabled_modules absent ou invalide — vérifier Paramètres',
        !modulesValid
      );
    } catch (err: any) {
      check(checks, 'Migration sur copie', false, err?.message || String(err));
    } finally {
      try { drillDb?.close(); } catch {}
      if (!keepDrill) {
        try { fs.unlinkSync(drillPath); } catch {}
      } else {
        console.log(`[preflight] Copie de drill conservée: ${drillPath}`);
      }
    }
  }

  const failures = checks.filter(item => !item.ok && !item.warning);
  const warnings = checks.filter(item => item.warning);
  console.log('\n=== Préflight production ERP & POS ===\n');
  for (const item of checks) {
    const marker = item.ok ? 'OK  ' : item.warning ? 'WARN' : 'FAIL';
    console.log(`${marker} ${item.name}: ${item.detail}`);
  }
  console.log(
    `\n${checks.length} contrôles · ${failures.length} échec(s) · ${warnings.length} avertissement(s)\n`
  );
  if (failures.length > 0) {
    process.exit(1);
  }
}

main().catch(err => {
  console.error('[preflight] Erreur inattendue:', err);
  process.exit(1);
});

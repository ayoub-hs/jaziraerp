import type { Database as DatabaseType } from 'better-sqlite3';
import { businessDateISO } from '../utils/businessDate.js';
import type { AuditActor } from './auditLog.js';

export class FiscalPeriodError extends Error {
  status = 409;
  code = 'PERIOD_LOCKED';
  periodKey: string;

  constructor(periodKey: string) {
    super(`La période fiscale ${periodKey} est clôturée. Aucune écriture ne peut y être ajoutée.`);
    this.name = 'FiscalPeriodError';
    this.periodKey = periodKey;
  }
}

export interface FiscalPeriod {
  period_key: string;
  status: 'OPEN' | 'LOCKED';
  locked_at: string | null;
  locked_by: string | null;
  unlocked_at: string | null;
  unlocked_by: string | null;
  notes: string | null;
  updated_at: string | null;
}

/** YYYY-MM in the shop timezone (Africa/Tunis). */
export function periodKeyForDate(value: string | number | Date): string {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
    return value.trim().slice(0, 7);
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Date invalide: ${String(value)}`);
  }
  return businessDateISO(date).slice(0, 7);
}

export function getFiscalPeriod(
  db: DatabaseType,
  periodKey: string
): FiscalPeriod | null {
  const row = db
    .prepare('SELECT * FROM fiscal_periods WHERE period_key = ?')
    .get(periodKey) as FiscalPeriod | undefined;
  return row || null;
}

export function isPeriodLocked(db: DatabaseType, value: string | number | Date): boolean {
  const key = periodKeyForDate(value);
  return getFiscalPeriod(db, key)?.status === 'LOCKED';
}

/** Throws FiscalPeriodError when the date belongs to a locked month. */
export function ensurePeriodOpen(db: DatabaseType, value: string | number | Date): void {
  const key = periodKeyForDate(value);
  if (getFiscalPeriod(db, key)?.status === 'LOCKED') {
    throw new FiscalPeriodError(key);
  }
}

function monthKeys(year: number, startMonth = 1): string[] {
  const keys: string[] = [];
  for (let offset = 0; offset < 12; offset++) {
    const monthIndex = ((startMonth - 1 + offset) % 12) + 1;
    const yearOffset = Math.floor((startMonth - 1 + offset) / 12);
    keys.push(`${year + yearOffset}-${String(monthIndex).padStart(2, '0')}`);
  }
  return keys;
}

export function listFiscalPeriods(
  db: DatabaseType,
  year: number,
  startMonth = 1
): FiscalPeriod[] {
  return monthKeys(year, startMonth).map(key => {
    const row = getFiscalPeriod(db, key);
    return row || {
      period_key: key,
      status: 'OPEN',
      locked_at: null,
      locked_by: null,
      unlocked_at: null,
      unlocked_by: null,
      notes: null,
      updated_at: null
    };
  });
}

export function lockFiscalPeriod(
  db: DatabaseType,
  periodKey: string,
  actor: AuditActor,
  notes: string | null = null
): FiscalPeriod {
  if (!/^\d{4}-\d{2}$/.test(periodKey)) {
    throw new Error('Période invalide: format AAAA-MM attendu.');
  }
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO fiscal_periods (
      period_key, status, locked_at, locked_by, notes, updated_at
    ) VALUES (?, 'LOCKED', ?, ?, ?, ?)
    ON CONFLICT(period_key) DO UPDATE SET
      status = 'LOCKED',
      locked_at = excluded.locked_at,
      locked_by = excluded.locked_by,
      notes = COALESCE(excluded.notes, fiscal_periods.notes),
      updated_at = excluded.updated_at
  `).run(periodKey, now, actor.cashier_name, notes, now);

  return getFiscalPeriod(db, periodKey) as FiscalPeriod;
}

export function unlockFiscalPeriod(
  db: DatabaseType,
  periodKey: string,
  actor: AuditActor,
  reason: string
): FiscalPeriod {
  if (!/^\d{4}-\d{2}$/.test(periodKey)) {
    throw new Error('Période invalide: format AAAA-MM attendu.');
  }
  if (!reason || !reason.trim()) {
    throw new Error('Un motif est obligatoire pour rouvrir une période.');
  }
  const existing = getFiscalPeriod(db, periodKey);
  if (!existing || existing.status !== 'LOCKED') {
    throw new Error('Cette période n’est pas clôturée.');
  }
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE fiscal_periods
    SET status = 'OPEN',
        unlocked_at = ?,
        unlocked_by = ?,
        notes = COALESCE(notes, '') || ?,
        updated_at = ?
    WHERE period_key = ?
  `).run(
    now,
    actor.cashier_name,
    `\n[${now}] Réouverture par ${actor.cashier_name}: ${reason.trim()}`,
    now,
    periodKey
  );
  return getFiscalPeriod(db, periodKey) as FiscalPeriod;
}

export function closeFiscalYear(
  db: DatabaseType,
  year: number,
  startMonth: number,
  actor: AuditActor,
  notes: string | null = null
): FiscalPeriod[] {
  const keys = monthKeys(year, startMonth);
  const tx = db.transaction(() => {
    for (const key of keys) {
      lockFiscalPeriod(db, key, actor, notes);
    }
  });
  tx();
  return keys.map(key => getFiscalPeriod(db, key) as FiscalPeriod);
}

import crypto from 'crypto';
import { getDb } from '../db/index.js';
import type { AuthContext, SessionRole } from './sessionService.js';

export interface AuditActor {
  session_id?: string | null;
  cashier_id?: string | null;
  cashier_name: string;
  role: SessionRole | 'SYSTEM';
  device_id?: string | null;
  counter_name?: string | null;
  register_session_id?: string | null;
}

export interface AuditEntry {
  action: string;
  entity_type: string;
  entity_id?: string | null;
  before?: unknown;
  after?: unknown;
  metadata?: unknown;
  severity?: 'INFO' | 'WARNING' | 'CRITICAL';
  exception_type?: string | null;
}

function canonical(value: unknown): string {
  return JSON.stringify(value ?? null);
}

/**
 * Appends one entry to the hash-chained audit log.
 *
 * The chain detects edits to individual rows; it is not tamper-proof against
 * someone with full filesystem access. The head hash should be anchored in
 * backups / Z reports for a stronger guarantee.
 */
export function writeAudit(db: ReturnType<typeof getDb>, actor: AuditActor, entry: AuditEntry): void {
  const last = db.prepare("SELECT entry_hash FROM audit_log ORDER BY rowid DESC LIMIT 1")
    .get() as { entry_hash: string } | undefined;
  const prevHash = last?.entry_hash ?? 'GENESIS';
  const at = new Date().toISOString();
  const beforeJson = entry.before === undefined ? null : canonical(entry.before);
  const afterJson = entry.after === undefined ? null : canonical(entry.after);
  const metadataJson = entry.metadata === undefined ? null : canonical(entry.metadata);
  const severity = entry.severity ?? 'INFO';
  const exceptionType = entry.exception_type ?? null;

  const payload = canonical({
    at,
    actor_session_id: actor.session_id ?? null,
    actor_cashier_id: actor.cashier_id ?? null,
    actor_name: actor.cashier_name,
    actor_role: actor.role,
    action: entry.action,
    entity_type: entry.entity_type,
    entity_id: entry.entity_id ?? null,
    before_json: beforeJson,
    after_json: afterJson,
    metadata_json: metadataJson,
    device_id: actor.device_id ?? null,
    counter_name: actor.counter_name ?? null,
    register_session_id: actor.register_session_id ?? null,
    severity,
    exception_type: exceptionType,
    prev_hash: prevHash
  });
  const entryHash = crypto.createHash('sha256').update(`${prevHash}|${payload}`).digest('hex');

  db.prepare(`
    INSERT INTO audit_log (
      id, at, actor_session_id, actor_cashier_id, actor_name, actor_role,
      action, entity_type, entity_id, before_json, after_json, metadata_json,
      device_id, counter_name, register_session_id, severity, exception_type,
      prev_hash, entry_hash
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    crypto.randomUUID(),
    at,
    actor.session_id ?? null,
    actor.cashier_id ?? null,
    actor.cashier_name,
    actor.role,
    entry.action,
    entry.entity_type,
    entry.entity_id ?? null,
    beforeJson,
    afterJson,
    metadataJson,
    actor.device_id ?? null,
    actor.counter_name ?? null,
    actor.register_session_id ?? null,
    severity,
    exceptionType,
    prevHash,
    entryHash
  );
}

export function actorFromContext(auth: AuthContext | undefined): AuditActor {
  if (!auth) {
    return { cashier_name: 'Système', role: 'SYSTEM' };
  }
  return {
    session_id: auth.session_id,
    cashier_id: auth.cashier_id,
    cashier_name: auth.cashier_name,
    role: auth.role,
    device_id: auth.device_id ?? null
  };
}

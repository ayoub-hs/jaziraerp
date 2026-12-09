import type { Request } from 'express';
import type { AuditActor } from './auditLog.js';

export type AuditRequestContext = Pick<
  AuditActor,
  'device_id' | 'counter_name' | 'register_session_id'
>;

function clean(value: unknown): string | null {
  const text = String(value ?? '').trim();
  return text.length > 0 ? text.slice(0, 120) : null;
}

/**
 * Best-effort request context for the audit trail.
 *
 * The actor is always resolved from the authenticated session; the device and
 * counter are operational context. When a register session id is present the
 * counter is read from the server row, never from the request body.
 */
export function auditContextFromRequest(req: Request, db?: any): AuditRequestContext {
  const body = (req.body || {}) as Record<string, unknown>;
  const deviceId = clean(req.get('x-device-id') || body.device_id);
  const registerSessionId = clean(body.register_session_id || body.session_id);
  let counterName: string | null = null;

  if (registerSessionId && db) {
    try {
      const row: any = db
        .prepare('SELECT counter_name FROM register_sessions WHERE id = ?')
        .get(registerSessionId);
      counterName = clean(row?.counter_name);
    } catch {
      counterName = null;
    }
  }

  return {
    device_id: deviceId,
    counter_name: counterName,
    register_session_id: registerSessionId
  };
}

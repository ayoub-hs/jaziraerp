import { Router, type Request, type Response } from 'express';
import { getDb } from '../db/index.js';
import { requireAdmin } from '../middleware/adminGuard.js';
import { actorFromContext, writeAudit } from '../services/auditLog.js';

export const securityRouter = Router();
securityRouter.use(requireAdmin);

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

function paging(req: Request): { limit: number; offset: number } {
  const rawLimit = Number(req.query.limit);
  const rawOffset = Number(req.query.offset);
  const limit = Number.isFinite(rawLimit) ? Math.min(MAX_LIMIT, Math.max(1, Math.trunc(rawLimit))) : DEFAULT_LIMIT;
  const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.trunc(rawOffset)) : 0;
  return { limit, offset };
}

function total(db: any, table: string, where = '', params: unknown[] = []): number {
  const row: any = db.prepare(`SELECT COUNT(*) AS c FROM ${table} ${where}`).get(...params);
  return Number(row?.c || 0);
}

/**
 * ADMIN-only enterprise controls: audit history, cashier device credentials and
 * login sessions. Token hashes are never selected or returned.
 */
securityRouter.get('/audit', (req: Request, res: Response) => {
  const db = getDb();
  const { limit, offset } = paging(req);
  const clauses: string[] = [];
  const params: unknown[] = [];

  const action = String(req.query.action || '').trim();
  if (action) {
    clauses.push('action = ?');
    params.push(action);
  }
  const entityType = String(req.query.entity_type || '').trim();
  if (entityType) {
    clauses.push('entity_type = ?');
    params.push(entityType);
  }
  const search = String(req.query.search || '').trim();
  if (search) {
    clauses.push('(LOWER(actor_name) LIKE LOWER(?) OR LOWER(action) LIKE LOWER(?) OR LOWER(entity_id) LIKE LOWER(?))');
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const rows = db.prepare(`
    SELECT id, at, actor_name, actor_role, action, entity_type, entity_id, metadata_json
    FROM audit_log
    ${where}
    ORDER BY at DESC, rowid DESC
    LIMIT ? OFFSET ?
  `).all(...params, limit, offset);

  const actions = (db.prepare(`
    SELECT action, COUNT(*) AS count
    FROM audit_log
    GROUP BY action
    ORDER BY count DESC, action ASC
    LIMIT 200
  `).all() as any[]).map(row => ({ action: row.action, count: Number(row.count) }));

  res.json({ rows, total: total(db, 'audit_log', where, params), limit, offset, actions });
});

securityRouter.get('/device-tokens', (req: Request, res: Response) => {
  const db = getDb();
  const { limit, offset } = paging(req);
  const rows = db.prepare(`
    SELECT dt.id, dt.cashier_id, COALESCE(c.name, dt.cashier_id) AS cashier_name,
           dt.device_id, dt.created_at, dt.last_seen_at, dt.expires_at, dt.revoked_at
    FROM device_tokens dt
    LEFT JOIN cashiers c ON c.id = dt.cashier_id
    ORDER BY dt.last_seen_at DESC
    LIMIT ? OFFSET ?
  `).all(limit, offset);
  res.json({ rows, total: total(db, 'device_tokens'), limit, offset });
});

securityRouter.post('/device-tokens/:id/revoke', (req: Request, res: Response) => {
  const db = getDb();
  const device: any = db.prepare(
    'SELECT id, cashier_id, device_id, revoked_at FROM device_tokens WHERE id = ?'
  ).get(req.params.id);
  if (!device) {
    res.status(404).json({ error: 'Appareil introuvable.', code: 'DEVICE_NOT_FOUND' });
    return;
  }

  if (!device.revoked_at) {
    db.prepare('UPDATE device_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
      .run(new Date().toISOString(), device.id);
    writeAudit(db, actorFromContext(req.auth), {
      action: 'DEVICE_TOKEN_REVOKED',
      entity_type: 'DEVICE_TOKEN',
      entity_id: device.id,
      metadata: { cashier_id: device.cashier_id, device_id: device.device_id }
    });
  }

  const updated: any = db.prepare(
    'SELECT id, cashier_id, device_id, created_at, last_seen_at, expires_at, revoked_at FROM device_tokens WHERE id = ?'
  ).get(device.id);
  res.json({ device: updated, already_revoked: Boolean(device.revoked_at) });
});

securityRouter.get('/sessions', (req: Request, res: Response) => {
  const db = getDb();
  const { limit, offset } = paging(req);
  const activeOnly = String(req.query.active || '') === '1';
  const where = activeOnly ? 'WHERE revoked_at IS NULL AND expires_at > ?' : '';
  const whereParams = activeOnly ? [new Date().toISOString()] : [];
  const rows = db.prepare(`
    SELECT id, cashier_id, cashier_name, role, created_at, last_seen_at,
           expires_at, revoked_at, user_agent, ip
    FROM auth_sessions
    ${where}
    ORDER BY created_at DESC
    LIMIT ? OFFSET ?
  `).all(...whereParams, limit, offset);
  res.json({ rows, total: total(db, 'auth_sessions', where, whereParams), limit, offset });
});

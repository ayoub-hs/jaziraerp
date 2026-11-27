import { Router, type Request, type Response } from 'express';
import { getDb } from '../db/index.js';
import { requireAdmin } from '../middleware/adminGuard.js';
import { getServerBuildId } from './version.js';

export const supportRouter = Router();
supportRouter.use(requireAdmin);

function count(db: any, table: string, where = ''): number {
  try {
    const row: any = db.prepare(`SELECT COUNT(*) AS c FROM ${table} ${where}`).get();
    return Number(row?.c || 0);
  } catch {
    return -1;
  }
}

/**
 * A support bundle with build identity, table counts, integrity and the audit
 * head. It intentionally contains no file paths, credentials, tokens, customer
 * names or document contents.
 */
supportRouter.get('/bundle', (_req: Request, res: Response) => {
  const db = getDb();
  let quickCheck = 'unknown';
  try {
    const row: any = db.prepare('PRAGMA quick_check').get();
    quickCheck = String(row?.quick_check || 'unknown');
  } catch {
    quickCheck = 'error';
  }

  let auditHead: any[] = [];
  try {
    auditHead = db.prepare(`
      SELECT action, entity_type, at AS created_at, entry_hash
      FROM audit_log
      ORDER BY created_at DESC
      LIMIT 5
    `).all();
  } catch {
    auditHead = [];
  }

  res.json({
    generated_at: new Date().toISOString(),
    build_id: getServerBuildId(),
    runtime: {
      node: process.version,
      platform: process.platform,
      arch: process.arch
    },
    db: {
      quick_check: quickCheck,
      counts: {
        products: count(db, 'products'),
        customers: count(db, 'customers'),
        sales: count(db, 'sales'),
        refunds: count(db, 'refunds'),
        credit_notes: count(db, 'credit_notes'),
        purchases: count(db, 'purchases'),
        suppliers: count(db, 'suppliers'),
        open_register_sessions: count(db, 'register_sessions', "WHERE status = 'OPEN'"),
        pending_auth_sessions: count(db, 'auth_sessions', 'WHERE revoked_at IS NULL')
      }
    },
    audit_head: auditHead
  });
});

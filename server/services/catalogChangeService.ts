import { getDb } from '../db/index.js';

export function recordCatalogChange(
  db: any = getDb(),
  entityType: string,
  entityId: string,
  op: 'UPSERT' | 'DELETE',
  payload: unknown = null
): number {
  const result = db.prepare(`
    INSERT INTO catalog_changes (entity_type, entity_id, op, payload_json, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(
    entityType,
    entityId,
    op,
    payload === null ? null : JSON.stringify(payload),
    new Date().toISOString()
  );
  const rev = Number(result.lastInsertRowid);
  try {
    db.prepare(`
      DELETE FROM catalog_changes
      WHERE rev <= (SELECT COALESCE(MAX(rev), 0) - 10000 FROM catalog_changes)
    `).run();
  } catch {
    // Change pruning is best-effort; the read API still exposes full_resync.
  }
  return rev;
}

export function getCatalogChanges(db: any = getDb(), since = 0): { rev: number; full_resync: boolean; changes: any[] } {
  const bounds: any = db.prepare('SELECT COALESCE(MIN(rev), 0) AS min_rev, COALESCE(MAX(rev), 0) AS rev FROM catalog_changes').get();
  const minRev = Number(bounds?.min_rev) || 0;
  const rev = Number(bounds?.rev) || 0;
  const requested = Math.max(0, Number(since) || 0);
  if (minRev > 0 && requested < minRev - 1) {
    return { rev, full_resync: true, changes: [] };
  }
  const changes = db.prepare(`
    SELECT rev, entity_type, entity_id, op, payload_json, created_at
    FROM catalog_changes
    WHERE rev > ?
    ORDER BY rev ASC
  `).all(requested) as any[];
  return {
    rev,
    full_resync: false,
    changes: changes.map(row => ({
      ...row,
      payload: row.payload_json ? JSON.parse(row.payload_json) : null,
      payload_json: undefined
    }))
  };
}

export function pruneCatalogChanges(db: any = getDb(), keep = 10000): number {
  const result = db.prepare(`
    DELETE FROM catalog_changes
    WHERE rev <= (SELECT COALESCE(MAX(rev), 0) - ? FROM catalog_changes)
  `).run(Math.max(1, Number(keep) || 10000));
  return result.changes;
}

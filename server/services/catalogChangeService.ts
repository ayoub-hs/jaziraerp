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
  return Number(result.lastInsertRowid);
}

export function getCatalogChanges(db: any = getDb(), since = 0): { rev: number; changes: any[] } {
  const current: any = db.prepare('SELECT COALESCE(MAX(rev), 0) AS rev FROM catalog_changes').get();
  const changes = db.prepare(`
    SELECT rev, entity_type, entity_id, op, payload_json, created_at
    FROM catalog_changes
    WHERE rev > ?
    ORDER BY rev ASC
  `).all(Math.max(0, Number(since) || 0)) as any[];
  return {
    rev: Number(current?.rev || 0),
    changes: changes.map(row => ({
      ...row,
      payload: row.payload_json ? JSON.parse(row.payload_json) : null,
      payload_json: undefined
    }))
  };
}

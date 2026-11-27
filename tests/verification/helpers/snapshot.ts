import type { Database as DatabaseType } from 'better-sqlite3';

/**
 * Full-table snapshot used by "the refusal must leave no trace" assertions and
 * by the atomicity fault-injection test. Rows are compared as JSON text; the
 * physical row order is stable inside one connection and is part of the
 * comparison, so a re-inserted row is detected as a change.
 */
export type DbSnapshot = Record<string, string[]>;

export function listTables(db: DatabaseType): string[] {
  return (db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
  ).all() as Array<{ name: string }>).map(row => row.name);
}

export function snapshotDb(db: DatabaseType): DbSnapshot {
  const snapshot: DbSnapshot = {};
  for (const table of listTables(db)) {
    const rows = db.prepare(`SELECT * FROM "${table}"`).all();
    snapshot[table] = rows.map(row => JSON.stringify(row));
  }
  return snapshot;
}

/** Returns `table: first differing row` for every changed table. */
export function diffSnapshots(before: DbSnapshot, after: DbSnapshot): string[] {
  const tables = new Set([...Object.keys(before), ...Object.keys(after)]);
  const differences: string[] = [];
  for (const table of tables) {
    const left = before[table] || [];
    const right = after[table] || [];
    if (left.length !== right.length || left.some((row, index) => row !== right[index])) {
      differences.push(`${table}: ${left.length} -> ${right.length}`);
    }
  }
  return differences;
}

export function expectNoTrace(
  expect: (actual: unknown) => { toEqual: (expected: unknown) => void },
  before: DbSnapshot,
  after: DbSnapshot
): void {
  expect(diffSnapshots(before, after)).toEqual([]);
}

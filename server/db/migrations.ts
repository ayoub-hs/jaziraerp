import type { Database as DatabaseType } from 'better-sqlite3';

/**
 * SQLite cannot change a CHECK constraint in place. The MANAGER role needs a
 * table rebuild for existing databases, exactly once, with the row counts and
 * foreign keys preserved.
 *
 * Contract:
 * - Fresh databases get the new CHECK from `schema.sql` and skip this path.
 * - Existing rows are copied by column name; unknown legacy columns are kept
 *   only when they exist in both definitions.
 * - The rebuild runs in one transaction with foreign keys disabled, then
 *   verifies `PRAGMA foreign_key_check` before committing.
 * - No business row is rewritten: only the role CHECK is widened.
 */
const ROLE_TABLES = ['cashiers', 'auth_sessions'] as const;

function tableSql(db: DatabaseType, table: string): string {
  const row: any = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(table);
  return String(row?.sql || '');
}

function canonicalDefinition(schemaSql: string, table: string): string | null {
  const match = schemaSql.match(
    new RegExp(`CREATE TABLE IF NOT EXISTS ${table} \\([\\s\\S]*?\\n\\);`)
  );
  return match ? match[0] : null;
}

function sharedColumns(db: DatabaseType, table: string, nextTable: string): string[] {
  const oldCols = new Set(
    (db.prepare(`PRAGMA table_info(${table})`).all() as any[]).map(column => column.name)
  );
  return (db.prepare(`PRAGMA table_info(${nextTable})`).all() as any[])
    .map(column => String(column.name))
    .filter(column => oldCols.has(column));
}

function rebuildRoleTable(db: DatabaseType, schemaSql: string, table: string): boolean {
  const currentSql = tableSql(db, table);
  if (!currentSql || /MANAGER/i.test(currentSql)) return false;

  const definition = canonicalDefinition(schemaSql, table);
  if (!definition || !/MANAGER/i.test(definition)) {
    throw new Error(`[db] schema.sql does not declare the MANAGER role for ${table}`);
  }

  const nextTable = `${table}_role_migration`;
  db.pragma('foreign_keys = OFF');
  try {
    const migrate = db.transaction(() => {
      db.exec(definition.replace(
        `CREATE TABLE IF NOT EXISTS ${table} (`,
        `CREATE TABLE ${nextTable} (`
      ));
      const columns = sharedColumns(db, table, nextTable);
      if (columns.length === 0) {
        throw new Error(`[db] no shared columns while migrating ${table}`);
      }
      const list = columns.map(column => `"${column}"`).join(', ');
      db.exec(`INSERT INTO ${nextTable} (${list}) SELECT ${list} FROM ${table}`);
      db.exec(`DROP TABLE ${table}`);
      db.exec(`ALTER TABLE ${nextTable} RENAME TO ${table}`);

      if (table === 'auth_sessions') {
        db.exec('CREATE INDEX IF NOT EXISTS idx_auth_sessions_token ON auth_sessions(token_hash)');
        db.exec('CREATE INDEX IF NOT EXISTS idx_auth_sessions_expiry ON auth_sessions(expires_at)');
      }

      const violations = db.prepare('PRAGMA foreign_key_check').all();
      if (violations.length > 0) {
        throw new Error(
          `[db] foreign key check failed after the ${table} role migration: ${JSON.stringify(violations)}`
        );
      }
    });
    migrate();
    return true;
  } finally {
    db.pragma('foreign_keys = ON');
  }
}

/**
 * Widens `cashiers.role` and `auth_sessions.role` to accept MANAGER. Safe to
 * call on every boot; a database that already has the new CHECK is untouched.
 */
export function migrateRoleConstraints(db: DatabaseType, schemaSql: string): {
  migrated: string[];
} {
  const migrated: string[] = [];
  for (const table of ROLE_TABLES) {
    try {
      if (rebuildRoleTable(db, schemaSql, table)) migrated.push(table);
    } catch (err) {
      console.error(`[db] Failed to migrate the ${table} role check:`, err);
      throw err;
    }
  }
  return { migrated };
}

/**
 * Widens `stock_locations.type` with VAN, POP_UP and MARKET. SQLite needs a
 * table rebuild; ids are preserved so stock_moves/stock_levels foreign keys and
 * the seeded `loc-main` remain valid.
 */
export function migrateStockLocationTypes(db: DatabaseType, schemaSql: string): boolean {
  const currentSql = tableSql(db, 'stock_locations');
  if (!currentSql || /VAN/i.test(currentSql)) return false;

  const definition = canonicalDefinition(schemaSql, 'stock_locations');
  if (!definition || !/VAN/i.test(definition)) {
    throw new Error('[db] schema.sql ne déclare pas le type d’emplacement VAN');
  }

  const nextTable = 'stock_locations_type_migration';
  db.pragma('foreign_keys = OFF');
  try {
    const migrate = db.transaction(() => {
      db.exec(definition.replace(
        'CREATE TABLE IF NOT EXISTS stock_locations (',
        `CREATE TABLE ${nextTable} (`
      ));
      const columns = sharedColumns(db, 'stock_locations', nextTable);
      if (columns.length === 0) {
        throw new Error('[db] no shared columns while migrating stock_locations');
      }
      const list = columns.map(column => `"${column}"`).join(', ');
      db.exec(`INSERT INTO ${nextTable} (${list}) SELECT ${list} FROM stock_locations`);
      db.exec('DROP TABLE stock_locations');
      db.exec(`ALTER TABLE ${nextTable} RENAME TO stock_locations`);

      const violations = db.prepare('PRAGMA foreign_key_check').all();
      if (violations.length > 0) {
        throw new Error(
          `[db] foreign key check failed after the stock_locations migration: ${JSON.stringify(violations)}`
        );
      }
    });
    migrate();
    return true;
  } finally {
    db.pragma('foreign_keys = ON');
  }
}


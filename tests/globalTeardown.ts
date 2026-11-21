import fs from 'fs';

/**
 * Removes the per-run Vitest database. The path is created in vite.config.ts
 * specifically so parallel runs cannot share a SQLite file.
 */
export default function globalTeardown(): void {
  const dbPath = process.env.ERP_TEST_DB_PATH;
  if (!dbPath) return;
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      fs.rmSync(`${dbPath}${suffix}`, { force: true });
    } catch {
      // Best effort: a Windows lock or a crashed worker must not fail the suite.
    }
  }
}

import { afterAll } from 'vitest';
import { closeDb } from '../server/db/index.js';

/**
 * Each test file imports the app and opens the shared SQLite database. Vitest
 * isolates modules per file but does not close native SQLite handles, so a
 * full 317-file run accumulated hundreds of 32 MB page caches until the host
 * swapped and hooks hit the 10 s SQLite busy timeout. Release the connection
 * at the end of every file; the next file reopens it lazily.
 */
afterAll(() => {
  closeDb();
});

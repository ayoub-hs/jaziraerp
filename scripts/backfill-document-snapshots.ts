import { getDb } from '../server/db/index.js';
import { backfillDocumentSnapshots } from '../server/services/documentSnapshotBackfill.js';

const apply = process.argv.includes('--apply');
if (apply && process.env.NODE_ENV === 'production' && process.env.ALLOW_PRODUCTION_BACKFILL !== '1') {
  console.error(
    'Refusing to write backfilled snapshots to a production database without ALLOW_PRODUCTION_BACKFILL=1.'
  );
  process.exit(1);
}

const db = getDb();
const result = backfillDocumentSnapshots(db, apply);

if (result.applied) {
  console.log(
    `Backfilled ${result.sales} sale(s) and ${result.items} sale item(s); marked snapshot_source=BACKFILL_CURRENT.`
  );
} else {
  console.log(
    `Dry run: ${result.sales} sale(s) and ${result.items} sale item(s) need a marked backfill. Re-run with --apply to write.`
  );
}

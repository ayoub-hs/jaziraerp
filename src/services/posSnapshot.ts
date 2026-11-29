import { hasBlockingCheckoutIntents } from './checkoutIntent.js';
import { withSyncFlushLock } from './syncManager.js';
import { getFlushGeneration, getLocalSaleSeq } from './syncMeta.js';

/**
 * Applies one fetched POS catalogue snapshot under the sync lock.
 *
 * The fetch happens outside the lock. At apply time:
 * - a flush that completed since the fetch changed `flush_generation` => REFETCH;
 * - a sale that started or finished since the fetch changed `local_sale_seq`
 *   => STOCK_STALE;
 * - a sale still IN_FLIGHT (or UNKNOWN and not yet timed out) => STOCK_STALE,
 *   because its server response may land after this snapshot.
 *
 * After two failed attempts the caller gets CATALOGUE_ONLY: names/prices/UoMs
 * are applied while current stock is preserved, and a backed-off retry is
 * scheduled by the UI.
 */
export type SnapshotApplyStatus = 'APPLIED' | 'REFETCH' | 'STOCK_STALE';

export interface PosSnapshotCycleOptions<T> {
  /** Network read; must not be performed under the lock. */
  load: () => Promise<T>;
  /** Full apply (stock + catalogue); must be the cache/stuck-SKU merge. */
  apply: (snapshot: T) => Promise<void>;
  /**
   * Called under the lock after the guards pass and before the bulk cache
   * write. The UI paints the validated snapshot immediately; the cache write
   * continues in the background without holding the first paint.
   */
  onValidated?: (snapshot: T) => void;
  /** Catalogue-only apply that preserves every current stock value. */
  applyCatalogueOnly: (snapshot: T) => Promise<void>;
  /**
   * The server answered 304 / the payload is unchanged. No cache or stock
   * write is attempted; the caller still applies settings/session/tax.
   */
  isUnchanged?: (snapshot: T) => boolean;
  /**
   * Counters captured before a prefetch request. If they predate the mount
   * capture, the prefetched body is stale even if no flush happens after mount.
   */
  baselineOf?: (snapshot: T) => { generation: number; seq: number } | null;
  maxAttempts?: number;
  isAlive?: () => boolean;
}

export interface PosSnapshotCycleResult<T> {
  outcome: 'APPLIED' | 'UNCHANGED' | 'CATALOGUE_ONLY' | 'ABORTED';
  attempts: number;
  lastStatus: SnapshotApplyStatus | null;
  snapshot: T | null;
  /** `local_sale_seq` read immediately after a successful apply. */
  seqAtApply: number | null;
  generationAtApply: number | null;
}

export async function runPosSnapshotCycle<T>(
  options: PosSnapshotCycleOptions<T>
): Promise<PosSnapshotCycleResult<T>> {
  const maxAttempts = Math.max(1, Number(options.maxAttempts) || 2);
  const alive = () => !options.isAlive || options.isAlive();
  let lastStatus: SnapshotApplyStatus | null = null;
  let snapshot: T | null = null;
  let attempts = 0;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (!alive()) {
      return { outcome: 'ABORTED', attempts, lastStatus, snapshot, seqAtApply: null, generationAtApply: null };
    }
    attempts = attempt;
    const generationBefore = await getFlushGeneration();
    const seqBefore = await getLocalSaleSeq();
    let loaded: T;
    try {
      loaded = await options.load();
    } catch (err) {
      // A previous snapshot is still usable for a catalogue-only fallback; a
      // first network failure leaves the cache untouched.
      if (snapshot) break;
      throw err;
    }
    snapshot = loaded;
    if (!alive()) {
      return { outcome: 'ABORTED', attempts, lastStatus, snapshot, seqAtApply: null, generationAtApply: null };
    }
    if (options.isUnchanged?.(loaded)) {
      return {
        outcome: 'UNCHANGED',
        attempts,
        lastStatus: null,
        snapshot,
        seqAtApply: null,
        generationAtApply: null
      };
    }
    const prefetchBaseline = options.baselineOf?.(loaded);
    if (
      prefetchBaseline
      && (prefetchBaseline.generation !== generationBefore || prefetchBaseline.seq !== seqBefore)
    ) {
      // The prefetch started before a flush/sale that completed before the
      // mount capture. Discard this body and fetch again; the next load has
      // no prefetch baseline and is captured fresh.
      lastStatus = prefetchBaseline.generation !== generationBefore ? 'REFETCH' : 'STOCK_STALE';
      continue;
    }

    let seqAtApply: number | null = null;
    const status = await withSyncFlushLock<SnapshotApplyStatus>(async () => {
      if ((await getFlushGeneration()) !== generationBefore) return 'REFETCH';
      if ((await getLocalSaleSeq()) !== seqBefore) return 'STOCK_STALE';
      if (await hasBlockingCheckoutIntents()) return 'STOCK_STALE';
      options.onValidated?.(loaded);
      await options.apply(loaded);
      seqAtApply = await getLocalSaleSeq();
      return 'APPLIED';
    });
    lastStatus = status;

    if (status === 'APPLIED') {
      return {
        outcome: 'APPLIED',
        attempts,
        lastStatus,
        snapshot,
        seqAtApply,
        generationAtApply: await getFlushGeneration()
      };
    }
  }

  if (!snapshot || !alive()) {
    return { outcome: 'ABORTED', attempts, lastStatus, snapshot, seqAtApply: null, generationAtApply: null };
  }

  const fallback = snapshot;
  await withSyncFlushLock(() => options.applyCatalogueOnly(fallback));
  return {
    outcome: 'CATALOGUE_ONLY',
    attempts,
    lastStatus,
    snapshot,
    seqAtApply: null,
    generationAtApply: await getFlushGeneration()
  };
}

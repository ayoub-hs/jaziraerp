import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runPosSnapshotCycle } from './posSnapshot.js';

const getFlushGeneration = vi.fn<() => Promise<number>>();
const getLocalSaleSeq = vi.fn<() => Promise<number>>();
const hasBlockingCheckoutIntents = vi.fn<() => Promise<boolean>>();
let lockHeld = false;
let lockDepth = 0;

vi.mock('./syncMeta.js', () => ({
  getFlushGeneration: () => getFlushGeneration(),
  getLocalSaleSeq: () => getLocalSaleSeq()
}));

vi.mock('./checkoutIntent.js', () => ({
  hasBlockingCheckoutIntents: () => hasBlockingCheckoutIntents()
}));

vi.mock('./syncManager.js', () => ({
  withSyncFlushLock: async (fn: () => Promise<unknown>) => {
    lockDepth += 1;
    lockHeld = true;
    try {
      return await fn();
    } finally {
      lockDepth -= 1;
      lockHeld = lockDepth > 0;
    }
  }
}));

/** Returns values in order, with the last value repeating. */
function sequence(values: number[], fallback = values[values.length - 1] ?? 0) {
  let index = 0;
  return async () => {
    const value = index < values.length ? values[index] : fallback;
    index += 1;
    return value;
  };
}

const snapshot = { products: [{ id: 'p1' }], customers: [] };

describe('POS snapshot apply guards', () => {
  beforeEach(() => {
    getFlushGeneration.mockReset();
    getLocalSaleSeq.mockReset();
    hasBlockingCheckoutIntents.mockReset().mockResolvedValue(false);
    lockHeld = false;
    lockDepth = 0;
  });

  it('applies under the lock only after the fetch, and never fetches inside it', async () => {
    getFlushGeneration.mockResolvedValue(3);
    getLocalSaleSeq.mockResolvedValue(7);
    const events: string[] = [];
    const result = await runPosSnapshotCycle({
      load: async () => {
        expect(lockHeld).toBe(false);
        events.push('fetch');
        return snapshot;
      },
      apply: async () => {
        expect(lockHeld).toBe(true);
        events.push('apply');
      },
      applyCatalogueOnly: async () => {
        events.push('catalogue-only');
      }
    });

    expect(result.outcome).toBe('APPLIED');
    expect(result.attempts).toBe(1);
    expect(result.snapshot).toBe(snapshot);
    expect(events).toEqual(['fetch', 'apply']);
  });

  it('refetches when a flush completed between fetch and apply', async () => {
    // capture 1 -> flush bumps to 2 -> retry captures 2 and applies.
    getFlushGeneration.mockImplementation(sequence([1, 2, 2, 2]));
    getLocalSaleSeq.mockResolvedValue(0);
    const loads = vi.fn(async () => snapshot);
    const apply = vi.fn(async () => {});

    const result = await runPosSnapshotCycle({ load: loads, apply, applyCatalogueOnly: async () => {} });

    expect(result.outcome).toBe('APPLIED');
    expect(loads).toHaveBeenCalledTimes(2);
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it('treats a sale that starts and finishes during the fetch as STOCK_STALE', async () => {
    getFlushGeneration.mockResolvedValue(0);
    // capture 0 -> submit/completion bumps to 1 -> retry capture 1 -> 1.
    getLocalSaleSeq.mockImplementation(sequence([0, 1, 1, 1]));
    const apply = vi.fn(async () => {});
    const applyCatalogueOnly = vi.fn(async () => {});

    const result = await runPosSnapshotCycle({
      load: async () => snapshot,
      apply,
      applyCatalogueOnly,
      maxAttempts: 1
    });

    expect(result.outcome).toBe('CATALOGUE_ONLY');
    expect(result.lastStatus).toBe('STOCK_STALE');
    expect(apply).not.toHaveBeenCalled();
    expect(applyCatalogueOnly).toHaveBeenCalledWith(snapshot);
  });

  it('blocks a stock apply while a checkout intent is IN_FLIGHT or blocking UNKNOWN', async () => {
    getFlushGeneration.mockResolvedValue(0);
    getLocalSaleSeq.mockResolvedValue(4);
    hasBlockingCheckoutIntents.mockResolvedValue(true);
    const apply = vi.fn(async () => {});

    const result = await runPosSnapshotCycle({
      load: async () => snapshot,
      apply,
      applyCatalogueOnly: async () => {},
      maxAttempts: 1
    });

    expect(result.outcome).toBe('CATALOGUE_ONLY');
    expect(result.lastStatus).toBe('STOCK_STALE');
    expect(apply).not.toHaveBeenCalled();
  });

  it('applies catalogue-only after two failed attempts, preserving stock in the caller', async () => {
    // Every capture is immediately invalidated by a new flush.
    getFlushGeneration.mockImplementation(sequence([1, 2, 3, 4]));
    getLocalSaleSeq.mockResolvedValue(0);
    const apply = vi.fn(async () => {});
    const applyCatalogueOnly = vi.fn(async () => {});

    const result = await runPosSnapshotCycle({
      load: async () => snapshot,
      apply,
      applyCatalogueOnly,
      maxAttempts: 2
    });

    expect(result.outcome).toBe('CATALOGUE_ONLY');
    expect(result.attempts).toBe(2);
    expect(apply).not.toHaveBeenCalled();
    expect(applyCatalogueOnly).toHaveBeenCalledTimes(1);
  });

  it('discards a prefetched snapshot whose baseline predates a flush and refetches', async () => {
    getFlushGeneration.mockResolvedValue(2);
    getLocalSaleSeq.mockResolvedValue(0);
    const prefetched = { ...snapshot, baseline: { generation: 1, seq: 0 } };
    const fresh = { ...snapshot, baseline: null };
    const load = vi.fn()
      .mockResolvedValueOnce(prefetched)
      .mockResolvedValueOnce(fresh);
    const apply = vi.fn(async () => {});

    const result = await runPosSnapshotCycle({
      load,
      apply,
      applyCatalogueOnly: async () => {},
      baselineOf: (row: any) => row.baseline
    });

    expect(result.outcome).toBe('APPLIED');
    expect(load).toHaveBeenCalledTimes(2);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenCalledWith(fresh);
  });

  it('discards a prefetched snapshot after a sale starts before mount', async () => {
    getFlushGeneration.mockResolvedValue(2);
    getLocalSaleSeq.mockResolvedValue(4);
    const prefetched = { ...snapshot, baseline: { generation: 2, seq: 3 } };
    const fresh = { ...snapshot, baseline: null };
    const load = vi.fn()
      .mockResolvedValueOnce(prefetched)
      .mockResolvedValueOnce(fresh);
    const apply = vi.fn(async () => {});

    const result = await runPosSnapshotCycle({
      load,
      apply,
      applyCatalogueOnly: async () => {},
      baselineOf: (row: any) => row.baseline
    });

    expect(result.outcome).toBe('APPLIED');
    expect(load).toHaveBeenCalledTimes(2);
    expect(apply).toHaveBeenCalledWith(fresh);
  });

  it('returns UNCHANGED for a 304 without locking or writing the cache', async () => {
    getFlushGeneration.mockResolvedValue(3);
    getLocalSaleSeq.mockResolvedValue(7);
    const apply = vi.fn(async () => {});
    const applyCatalogueOnly = vi.fn(async () => {});
    const onValidated = vi.fn();

    const result = await runPosSnapshotCycle({
      load: async () => snapshot,
      apply,
      applyCatalogueOnly,
      onValidated,
      isUnchanged: () => true
    });

    expect(result.outcome).toBe('UNCHANGED');
    expect(lockHeld).toBe(false);
    expect(apply).not.toHaveBeenCalled();
    expect(applyCatalogueOnly).not.toHaveBeenCalled();
    expect(onValidated).not.toHaveBeenCalled();
  });

  it('aborts without a network apply when the component unmounted', async () => {
    getFlushGeneration.mockResolvedValue(0);
    getLocalSaleSeq.mockResolvedValue(0);
    const apply = vi.fn(async () => {});

    const result = await runPosSnapshotCycle({
      load: async () => snapshot,
      apply,
      applyCatalogueOnly: async () => {},
      isAlive: () => false
    });

    expect(result.outcome).toBe('ABORTED');
    expect(apply).not.toHaveBeenCalled();
  });
});

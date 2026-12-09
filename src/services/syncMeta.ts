import { clientDb, type LocalSyncMeta } from '../db/clientDb.js';

/**
 * Cross-tab reconciliation counters stored in IndexedDB.
 *
 * - `flush_generation` changes when the outbox is reconciled (a catalogue
 *   snapshot fetched before the flush must be refetched).
 * - `local_sale_seq` changes when a sale starts and when its local stock patch
 *   completes (a snapshot fetched during either step is stock-stale).
 *
 * Reading the counters from IndexedDB (not React state) is what makes the
 * guards work across tabs using the same browser profile.
 */
export type SyncMetaKey = LocalSyncMeta['key'];

export const SYNC_META_FLUSH_GENERATION: SyncMetaKey = 'flush_generation';
export const SYNC_META_LOCAL_SALE_SEQ: SyncMetaKey = 'local_sale_seq';
export const SYNC_META_CATALOG_REV: SyncMetaKey = 'catalog_rev';
export const SYNC_META_STOCK_REV: SyncMetaKey = 'stock_rev';

export const SYNC_BROADCAST_CHANNEL = 'jazira-pos-sync';

export type SyncBroadcastEvent =
  | { type: 'flush_generation'; value: number }
  | { type: 'local_sale_seq'; value: number }
  | { type: 'catalog_applied'; value: number };

const TAB_ID = (() => {  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // Fall through to the random fallback below.
  }
  return `tab-${Math.random().toString(36).slice(2)}-${Date.now()}`;
})();

function channel(): BroadcastChannel | null {
  try {
    if (typeof BroadcastChannel === 'undefined') return null;
    return new BroadcastChannel(SYNC_BROADCAST_CHANNEL);
  } catch {
    return null;
  }
}

const broadcastChannel = channel();
// Node's BroadcastChannel keeps the event loop alive; tests and SSR must not hang.
(broadcastChannel as any)?.unref?.();

export async function getSyncMetaNumber(key: SyncMetaKey): Promise<number> {
  try {
    const row = await clientDb.sync_meta.get(key);
    return Number(row?.value) || 0;
  } catch {
    return 0;
  }
}

/** Bumps a counter. Callers inside a Dexie transaction must broadcast after it commits. */
export async function bumpSyncMetaNumber(key: SyncMetaKey, delta = 1): Promise<number> {
  try {
    const current = await getSyncMetaNumber(key);
    const next = current + delta;
    await clientDb.sync_meta.put({
      key,
      value: next,
      updated_at: new Date().toISOString()
    });
    return next;
  } catch {
    return 0;
  }
}

export function getFlushGeneration(): Promise<number> {
  return getSyncMetaNumber(SYNC_META_FLUSH_GENERATION);
}

export function getLocalSaleSeq(): Promise<number> {
  return getSyncMetaNumber(SYNC_META_LOCAL_SALE_SEQ);
}

export function bumpFlushGeneration(): Promise<number> {
  return bumpSyncMetaNumber(SYNC_META_FLUSH_GENERATION);
}

export function bumpLocalSaleSeq(): Promise<number> {
  return bumpSyncMetaNumber(SYNC_META_LOCAL_SALE_SEQ);
}

export async function markCatalogueApplied(): Promise<number> {
  return bumpSyncMetaNumber(SYNC_META_CATALOG_REV);
}

export async function markStockApplied(): Promise<number> {
  return bumpSyncMetaNumber(SYNC_META_STOCK_REV);
}

function post(event: SyncBroadcastEvent): void {
  try {
    broadcastChannel?.postMessage({ ...event, tab_id: TAB_ID });
  } catch {
    // Broadcast is an optimisation; IndexedDB remains the source of truth.
  }
}

export function broadcastLocalSaleSeq(value: number): void {
  post({ type: 'local_sale_seq', value });
}

export function broadcastFlushGeneration(value: number): void {
  post({ type: 'flush_generation', value });
}

export function broadcastCatalogueApplied(value = Date.now()): void {
  post({ type: 'catalog_applied', value });
}

/** Subscribes to events from other tabs only (never echoes this tab). */
export function subscribeSyncBroadcast(
  listener: (event: SyncBroadcastEvent) => void
): () => void {
  if (!broadcastChannel) return () => {};
  const handler = (message: MessageEvent) => {
    const data = message?.data;
    if (!data || data.tab_id === TAB_ID || typeof data.type !== 'string') return;
    listener({ type: data.type, value: Number(data.value) || 0 } as SyncBroadcastEvent);
  };
  broadcastChannel.addEventListener('message', handler);
  return () => broadcastChannel.removeEventListener('message', handler);
}

const LAST_SYNC_KEY = 'jazira_pos_last_sync_at';

/** Records the last successful outbox flush for the sync-health panel. */
export function markLastSyncAt(at: string = new Date().toISOString()): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(LAST_SYNC_KEY, at);
  } catch {
    // A read-only storage must not block sync.
  }
}

export function readLastSyncAt(): string | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const value = localStorage.getItem(LAST_SYNC_KEY);
    return value && Number.isFinite(Date.parse(value)) ? value : null;
  } catch {
    return null;
  }
}

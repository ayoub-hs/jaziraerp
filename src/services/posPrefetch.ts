/**
 * POS boot prefetch.
 *
 * The `/` route starts the POS chunk and the conditional bootstrap request
 * before React's auth gate completes, so the cold/warm first card does not pay
 * the chunk download and the 304/200 network round trip serially.
 *
 * Only `/api/pos/bootstrap` is prefetched; the small session/settings/tax
 * requests still run in the normal snapshot cycle. The response is consumed
 * once by `usePosData`; a second mount falls back to a fresh request.
 */
import { getFlushGeneration, getLocalSaleSeq } from './syncMeta.js';
import { getPosLocationId } from './posLocation.js';

const CATALOG_ETAG_KEY = 'jazira_pos_catalog_etag';

export function readCatalogEtag(): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(CATALOG_ETAG_KEY) : null;
  } catch {
    return null;
  }
}

export function writeCatalogEtag(etag: string | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (etag) localStorage.setItem(CATALOG_ETAG_KEY, etag);
    else localStorage.removeItem(CATALOG_ETAG_KEY);
  } catch {
    // Storage failure only costs a conditional-request optimisation.
  }
}

export interface PosBootstrapPrefetch {
  response: Response | null;
  /** Counters captured BEFORE the request starts, for the apply-time guard. */
  generation: number;
  seq: number;
}

let bootstrapPromise: Promise<PosBootstrapPrefetch> | null = null;

function mark(name: string): void {
  if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
    performance.mark(name);
  }
}

export function startPosBootstrapPrefetch(): void {
  if (bootstrapPromise) return;
  bootstrapPromise = (async () => {
    // Capture before the network request: a mount-time flush or a sale that
    // changes these counters invalidates this prefetched snapshot.
    const generation = await getFlushGeneration();
    const seq = await getLocalSaleSeq();
    mark('pos-prefetch-baseline');
    const etag = readCatalogEtag();
    mark('pos-bootstrap-prefetch-start');
    const response = await fetch(`/api/pos/bootstrap?location_id=${encodeURIComponent(getPosLocationId())}`, {
      headers: etag ? { 'If-None-Match': etag } : undefined
    }).catch(() => null);
    mark('pos-bootstrap-prefetch-end');
    return { response, generation, seq };
  })();
}

/** Takes the in-flight prefetch once; later calls fall back to a fresh fetch. */
export function takePosBootstrapPrefetch(): Promise<PosBootstrapPrefetch> | null {
  const pending = bootstrapPromise;
  bootstrapPromise = null;
  return pending;
}

/**
 * Per-device sale location. Like the POS counter, it is a local device choice:
 * the same install can sell from the shop, a van or a pop-up without changing
 * the stock each counter deducts. The server validates the id and falls back to
 * `loc-main` for stale values.
 */
const STORAGE_KEY = 'jazira_pos_location_id';
export const DEFAULT_SALE_LOCATION_ID = 'loc-main';

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function getPosLocationId(): string {
  return storage()?.getItem(STORAGE_KEY) || DEFAULT_SALE_LOCATION_ID;
}

export function setPosLocationId(locationId: string): void {
  const id = String(locationId || '').trim();
  if (!id) return;
  storage()?.setItem(STORAGE_KEY, id);
}

export function clearPosLocationId(): void {
  storage()?.removeItem(STORAGE_KEY);
}

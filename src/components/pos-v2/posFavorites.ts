/**
 * Per-device automatic "Favoris" for the POS. Only manual catalogue clicks
 * feed this list; barcode/camera scans are deliberately excluded because they
 * are already fast and would drown the shortcut in scan noise.
 */
const STORAGE_KEY = 'jazira_pos_favorites_v1';
const LEGACY_FREQUENT_KEY = 'jazira_pos_frequent_products_v1';

export const FAVORITES_LIMIT = 12;

interface FavoriteEntry {
  count: number;
  last_at: number;
}

type FavoriteStore = Record<string, FavoriteEntry>;

function readStore(): FavoriteStore {
  if (typeof localStorage === 'undefined') return {};
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const store: FavoriteStore = {};
    for (const [id, value] of Object.entries(parsed)) {
      if (!id || !value || typeof value !== 'object') continue;
      const count = Number((value as FavoriteEntry).count);
      const lastAt = Number((value as FavoriteEntry).last_at);
      if (Number.isFinite(count) && count > 0) {
        store[id] = { count, last_at: Number.isFinite(lastAt) ? lastAt : 0 };
      }
    }
    return store;
  } catch {
    return {};
  }
}

function writeStore(store: FavoriteStore): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Private mode/full storage: the POS still works, only the tab is lost.
  }
}

function scoreEntry([, entry]: [string, FavoriteEntry]): number {
  return entry.count;
}

function sortEntries(entries: Array<[string, FavoriteEntry]>): Array<[string, FavoriteEntry]> {
  return entries.sort((a, b) => scoreEntry(b) - scoreEntry(a) || b[1].last_at - a[1].last_at);
}

/**
 * Records a manual catalogue add. A brand-new entry is kept even when all
 * twelve slots are taken (it evicts the weakest existing entry), otherwise a
 * one-off click could never enter the tab.
 */
export function recordFavoriteProduct(groupId: string | null | undefined, now = Date.now()): void {
  if (!groupId) return;
  const store = readStore();
  const existing = store[groupId];
  store[groupId] = {
    count: (existing?.count || 0) + 1,
    last_at: now
  };

  const entries = sortEntries(Object.entries(store));
  if (entries.length > FAVORITES_LIMIT) {
    const keep = existing
      ? entries.slice(0, FAVORITES_LIMIT)
      : [entries.find(([id]) => id === groupId)!, ...entries.filter(([id]) => id !== groupId)]
        .slice(0, FAVORITES_LIMIT);
    writeStore(Object.fromEntries(keep));
    return;
  }
  writeStore(Object.fromEntries(entries));
}

export function getFavoriteProductIds(limit = FAVORITES_LIMIT): string[] {
  return sortEntries(Object.entries(readStore()))
    .slice(0, limit)
    .map(([id]) => id);
}

export function clearFavorites(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(LEGACY_FREQUENT_KEY);
  } catch {
    // ignore
  }
}

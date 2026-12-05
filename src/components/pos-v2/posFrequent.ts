/**
 * Per-device "frequent products" counters for the POS. The cashier scans the
 * same items all day; this is a local convenience, never a server setting.
 */
const STORAGE_KEY = 'jazira_pos_frequent_products_v1';
const LIMIT = 12;

type FrequencyStore = Record<string, number>;

function readStore(): FrequencyStore {
  if (typeof localStorage === 'undefined') return {};
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const store: FrequencyStore = {};
    for (const [id, count] of Object.entries(parsed)) {
      const value = Number(count);
      if (id && Number.isFinite(value) && value > 0) store[id] = value;
    }
    return store;
  } catch {
    return {};
  }
}

function writeStore(store: FrequencyStore): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Private mode/full storage: the POS still works, only the row is lost.
  }
}

export function recordFrequentProduct(groupId: string | null | undefined): void {
  if (!groupId) return;
  const store = readStore();
  store[groupId] = (store[groupId] || 0) + 1;
  const entries = Object.entries(store).sort((a, b) => b[1] - a[1]).slice(0, LIMIT);
  writeStore(Object.fromEntries(entries));
}

export function getFrequentProductIds(limit = 6): string[] {
  return Object.entries(readStore())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id]) => id);
}

export function clearFrequentProducts(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

import type { TaxCatalog, TaxCatalogProfile } from '../types/index.js';

const STORAGE_KEY = 'aljazira_tax_catalog';

function loadFromStorage(): TaxCatalog | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TaxCatalog;
    if (!parsed || !Array.isArray(parsed.profiles)) return null;
    return parsed;
  } catch {
    return null;
  }
}

let cached: TaxCatalog | null = loadFromStorage();

export function getCachedTaxCatalog(): TaxCatalog | null {
  return cached;
}

/**
 * Fetches the active sale tax profiles for the POS cart preview. On failure the
 * last cached catalogue is kept; with no cache the cart falls back to 19%.
 */
export async function refreshTaxCatalog(): Promise<TaxCatalog | null> {
  try {
    const res = await fetch('/api/tax/catalog');
    if (!res.ok) return cached;
    const data = (await res.json()) as TaxCatalog;
    if (!data || !Array.isArray(data.profiles)) return cached;
    cached = data;
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      } catch {
        // A full/unavailable storage must not break checkout.
      }
    }
    return cached;
  } catch {
    return cached;
  }
}

export function findSaleProfile(
  catalog: TaxCatalog | null,
  profileId?: string | null
): TaxCatalogProfile | null {
  if (!catalog) return null;
  if (profileId) {
    const own = catalog.profiles.find(profile => profile.id === profileId);
    if (own) return own;
  }
  if (catalog.default_sale_tax_profile_id) {
    return (
      catalog.profiles.find(
        profile => profile.id === catalog.default_sale_tax_profile_id
      ) || null
    );
  }
  return null;
}

/** Clears the cache; used by tests and by a factory reset. */
export function clearTaxCatalogCache(): void {
  cached = null;
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage errors.
    }
  }
}

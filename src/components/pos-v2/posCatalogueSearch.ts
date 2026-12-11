import { normalizePosCatalogue } from './posCatalog.js';
import type { PosProductGroup } from './posTypes.js';
import { getPosLocationId } from '../../services/posLocation.js';

export interface PosCatalogueSearchOptions {
  limit?: number;
  category?: string;
  signal?: AbortSignal;
  locationId?: string;
}

export interface PosCatalogueSearchResult {
  groups: PosProductGroup[];
  next_cursor: string | null;
}

function buildQuery(term: string, options: PosCatalogueSearchOptions): string {
  const params = new URLSearchParams();
  params.set('search', term);
  params.set('limit', String(Math.max(1, Math.min(200, Number(options.limit) || 100))));
  if (options.category) params.set('category', options.category);
  params.set('location_id', options.locationId || getPosLocationId());
  return params.toString();
}

/**
 * Online catalogue search. The POS still owns the full offline mirror, but a
 * large catalogue can answer a typed search from the server without filtering
 * every local row. The caller decides whether to use the result or fall back to
 * the local mirror when offline/failed.
 */
export async function searchPosCatalogue(
  term: string,
  options: PosCatalogueSearchOptions = {}
): Promise<PosCatalogueSearchResult> {
  const query = String(term || '').trim();
  if (!query) return { groups: [], next_cursor: null };

  const response = await fetch(`/api/pos/catalogue?${buildQuery(query, options)}`, {
    signal: options.signal
  });
  if (!response.ok) {
    throw new Error(`Catalogue search failed (${response.status}).`);
  }
  const data = await response.json().catch(() => null);
  const products = Array.isArray(data?.products) ? data.products : [];
  return {
    groups: normalizePosCatalogue(products),
    next_cursor: data?.next_cursor ? String(data.next_cursor) : null
  };
}

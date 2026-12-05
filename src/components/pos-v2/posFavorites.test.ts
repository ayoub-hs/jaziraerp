// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  FAVORITES_LIMIT,
  clearFavorites,
  getFavoriteProductIds,
  recordFavoriteProduct
} from './posFavorites.js';

describe('posFavorites', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('orders by click count and then by most recent use', () => {
    recordFavoriteProduct('group-a', 100);
    recordFavoriteProduct('group-b', 200);
    recordFavoriteProduct('group-b', 300);
    recordFavoriteProduct('group-c', 400);
    recordFavoriteProduct(null);

    expect(getFavoriteProductIds()).toEqual(['group-b', 'group-c', 'group-a']);
  });

  it('keeps a brand-new click even when every slot is full', () => {
    for (let index = 0; index < FAVORITES_LIMIT; index += 1) {
      recordFavoriteProduct(`group-${index}`, index);
      recordFavoriteProduct(`group-${index}`, index + 1);
    }
    recordFavoriteProduct('new-group', 999);

    const ids = getFavoriteProductIds();
    expect(ids).toHaveLength(FAVORITES_LIMIT);
    expect(ids).toContain('new-group');
    expect(ids).not.toContain('group-0');
  });

  it('caps the list and ignores malformed storage', () => {
    localStorage.setItem('jazira_pos_favorites_v1', JSON.stringify({ bad: -2, 'group-a': { count: 2, last_at: 1 } }));
    expect(getFavoriteProductIds()).toEqual(['group-a']);
    for (let index = 0; index < FAVORITES_LIMIT + 4; index += 1) {
      recordFavoriteProduct(`group-${index}`, index);
    }
    expect(getFavoriteProductIds()).toHaveLength(FAVORITES_LIMIT);
  });

  it('clears the favorites and the old frequent key', () => {
    localStorage.setItem('jazira_pos_frequent_products_v1', JSON.stringify({ old: 9 }));
    recordFavoriteProduct('group-a');
    clearFavorites();
    expect(getFavoriteProductIds()).toEqual([]);
    expect(localStorage.getItem('jazira_pos_frequent_products_v1')).toBeNull();
  });
});

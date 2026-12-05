// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { clearFrequentProducts, getFrequentProductIds, recordFrequentProduct } from './posFrequent.js';

describe('posFrequent', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('orders frequent products by count and ignores invalid entries', () => {
    recordFrequentProduct('group-a');
    recordFrequentProduct('group-b');
    recordFrequentProduct('group-b');
    recordFrequentProduct('group-c');
    recordFrequentProduct(null);
    localStorage.setItem('jazira_pos_frequent_products_v1', JSON.stringify({ 'group-a': 1, bad: -2, 'group-b': 3 }));

    expect(getFrequentProductIds(2)).toEqual(['group-b', 'group-a']);
  });

  it('clears the per-device counters', () => {
    recordFrequentProduct('group-a');
    clearFrequentProducts();
    expect(getFrequentProductIds()).toEqual([]);
  });
});

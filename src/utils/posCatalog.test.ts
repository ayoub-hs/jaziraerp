import { describe, it, expect } from 'vitest';
import { filterPosProducts, groupPosFamilies } from './posCatalog.js';
import type { Customer, Product, ProductFamily } from '../types/index.js';

const family: ProductFamily = {
  id: 'fam-javel',
  name: 'Javel',
  category: 'Entretien',
  type: 'RESALE',
  active: 1
};

const javel1L: Product = {
  id: 'javel-1',
  family_id: 'fam-javel',
  category: 'Entretien',
  name: 'Javel 1L',
  size_label: '1L',
  barcode: '619000000001',
  stock_quantity: 10,
  low_stock_threshold: 3,
  cost_reference: 1,
  retail_price: 3,
  wholesale_price: 2.5,
  active: 1
};

const javel5L: Product = {
  ...javel1L,
  id: 'javel-5',
  name: 'Javel 5L',
  size_label: '5L',
  barcode: '619000000005',
  stock_quantity: 2,
  low_stock_threshold: 3,
  retail_price: 12,
  wholesale_price: 10
};

const standalone: Product = {
  id: 'salt',
  category: 'Alimentation',
  name: 'Sel fin 1kg',
  barcode: null,
  isbn: '978-9973-0-1234-5',
  author: 'Office du Livre',
  stock_quantity: 8,
  low_stock_threshold: 2,
  cost_reference: 1,
  retail_price: 1.5,
  wholesale_price: 1.2,
  active: 1
};

const wholesale: Customer = {
  id: 'cust-1',
  name: 'Grossiste',
  type: 'WHOLESALE',
  reseller_discount_percent: 0,
  wallet_balance: 0
};

const products = [javel1L, javel5L, standalone];
const families = [family];

describe('filterPosProducts', () => {
  it('returns everything for an empty query and ALL category', () => {
    expect(filterPosProducts(products, families, '', 'ALL')).toHaveLength(3);
  });

  it('filters by family category and by product category', () => {
    expect(filterPosProducts(products, families, '', 'Entretien').map(p => p.id)).toEqual(['javel-1', 'javel-5']);
    expect(filterPosProducts(products, families, '', 'Alimentation').map(p => p.id)).toEqual(['salt']);
  });

  it('matches name, barcode, ISBN with separators and author', () => {
    expect(filterPosProducts(products, families, 'javel 5', 'ALL').map(p => p.id)).toEqual(['javel-5']);
    expect(filterPosProducts(products, families, '619000000001', 'ALL').map(p => p.id)).toEqual(['javel-1']);
    expect(filterPosProducts(products, families, '9789973012345', 'ALL').map(p => p.id)).toEqual(['salt']);
    expect(filterPosProducts(products, families, 'office du livre', 'ALL').map(p => p.id)).toEqual(['salt']);
  });
});

describe('groupPosFamilies', () => {
  it('groups a family once and includes every size in the tile', () => {
    const filtered = filterPosProducts(products, families, '', 'Entretien');
    const groups = groupPosFamilies(filtered, products, families, null);

    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      familyKey: 'fam-javel',
      familyName: 'Javel',
      category: 'Entretien',
      minPrice: 3,
      totalStock: 12,
      hasLowStock: true
    });
    expect(groups[0].products.map(p => p.id)).toEqual(['javel-1', 'javel-5']);
  });

  it('keeps a standalone item as its own group', () => {
    const groups = groupPosFamilies([standalone], products, families, null);
    expect(groups).toHaveLength(1);
    expect(groups[0].familyKey).toBe('salt');
    expect(groups[0].familyName).toBe('Sel fin 1kg');
    expect(groups[0].products).toHaveLength(1);
  });

  it('uses the selected customer tier for the minimum price', () => {
    const groups = groupPosFamilies([javel1L, javel5L], products, families, wholesale);
    expect(groups[0].minPrice).toBe(2.5);
  });
});

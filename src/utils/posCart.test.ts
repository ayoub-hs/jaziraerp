import { describe, it, expect } from 'vitest';
import {
  addProductToCartLine,
  findProductByBarcode,
  removeCartItem,
  toggleCartItemContainerLoan,
  updateCartItemDiscount,
  updateCartItemQuantity,
  updateCartItemUnitPrice
} from './posCart.js';
import type { CartItem, ContainerType, Customer, Product } from '../types/index.js';

const product: Product = {
  id: 'prod-1',
  family_id: 'fam-1',
  category: 'Entretien',
  name: 'Javel 5L',
  size_label: '5L',
  barcode: '619000000001',
  tax_profile_id: 'tax-1',
  container_type_id: 'ct-1',
  stock_quantity: 10,
  low_stock_threshold: 2,
  cost_reference: 2,
  retail_price: 5,
  wholesale_price: 4,
  active: 1,
  pack_sizes: [
    { id: 'pack-6', product_id: 'prod-1', pack_label: 'Pack x6', multiplier: 6, barcode: '619000000016' }
  ]
};

const wholesaleCustomer: Customer = {
  id: 'cust-1',
  name: 'Ste Sfax',
  type: 'WHOLESALE',
  reseller_discount_percent: 0,
  wallet_balance: 0
};

const containerTypes: ContainerType[] = [
  { id: 'ct-1', name: 'Bidon 5L', capacity_liters: 5, stock_quantity: 20 }
];

const existingItem: CartItem = {
  cart_item_id: 'cart-existing',
  product_id: 'prod-1',
  name: 'Javel 5L',
  unit_price: 5,
  quantity: 2,
  pack_multiplier: 1,
  selected_pack_size_id: undefined
};

describe('posCart shared cart mutations', () => {
  it('adds a product line with customer price, container metadata and id prefix', () => {
    const cart = addProductToCartLine([], product, wholesaleCustomer, containerTypes, { idPrefix: 'mob' });
    expect(cart).toHaveLength(1);
    expect(cart[0]).toMatchObject({
      product_id: 'prod-1',
      name: 'Javel 5L',
      unit_price: 4,
      quantity: 1,
      pack_multiplier: 1,
      tax_profile_id: 'tax-1',
      container_type_id: 'ct-1',
      container_capacity_liters: 5,
      loan_container: true
    });
    expect(cart[0].cart_item_id.startsWith('mob_')).toBe(true);
  });

  it('merges an identical SKU/pack line instead of adding a duplicate', () => {
    const cart = addProductToCartLine([existingItem], product, null, containerTypes);
    expect(cart).toHaveLength(1);
    expect(cart[0].quantity).toBe(3);
    expect(cart[0].unit_price).toBe(5);
  });

  it('keeps pack-size lines separate and uses the pack price', () => {
    const pack = product.pack_sizes![0];
    const cart = addProductToCartLine([existingItem], product, null, containerTypes, {
      packMultiplier: pack.multiplier,
      packLabel: pack.pack_label,
      packSize: pack
    });
    expect(cart).toHaveLength(2);
    const line = cart.find(item => item.selected_pack_size_id === 'pack-6')!;
    expect(line.pack_multiplier).toBe(6);
    expect(line.unit_price).toBe(30);
  });

  it('resolves a pack size by multiplier when no explicit pack row is passed', () => {
    const cart = addProductToCartLine([], product, null, containerTypes, {
      packMultiplier: 6,
      packLabel: 'Pack x6'
    });
    expect(cart[0].selected_pack_size_id).toBe('pack-6');
    expect(cart[0].unit_price).toBe(30);
  });

  it('updates quantity, removes at zero and removes explicitly', () => {
    const [updated] = updateCartItemQuantity([existingItem], 'cart-existing', 5);
    expect(updated.quantity).toBe(5);
    expect(updateCartItemQuantity([existingItem], 'cart-existing', 0)).toEqual([]);
    expect(updateCartItemQuantity([existingItem], 'cart-existing', -1)).toEqual([]);
    expect(removeCartItem([existingItem], 'cart-existing')).toEqual([]);
    expect(removeCartItem([existingItem], 'other')).toEqual([existingItem]);
  });

  it('marks a manual price override and clamps discounts at zero', () => {
    const [priced] = updateCartItemUnitPrice([existingItem], 'cart-existing', 3.3334);
    expect(priced.unit_price).toBe(3.333);
    expect(priced.price_overridden).toBe(true);

    const [discounted] = updateCartItemDiscount([existingItem], 'cart-existing', 2.5);
    expect(discounted.discount_amount).toBe(2.5);

    const [negative] = updateCartItemDiscount([existingItem], 'cart-existing', -4);
    expect(negative.discount_amount).toBe(0);
  });

  it('toggles the container loan flag only for the targeted line', () => {
    const [toggled] = toggleCartItemContainerLoan([existingItem], 'cart-existing');
    expect(toggled.loan_container).toBe(true);
    const [other] = toggleCartItemContainerLoan([existingItem], 'missing');
    expect(other.loan_container).toBeUndefined();
  });
});

describe('findProductByBarcode', () => {
  it('resolves a product barcode and an ISBN with separators', () => {
    const book: Product = { ...product, id: 'book-1', barcode: null, isbn: '978-9973-0-1234-5' };
    const products = [product, book];

    expect(findProductByBarcode(products, '619000000001')?.product.id).toBe('prod-1');
    expect(findProductByBarcode(products, '9789973012345')?.product.id).toBe('book-1');
  });

  it('resolves a pack-size barcode to the pack multiplier and label', () => {
    const match = findProductByBarcode([product], '619000000016');
    expect(match).toMatchObject({
      packMultiplier: 6,
      packLabel: 'Pack x6',
      packSize: { id: 'pack-6' }
    });
  });

  it('returns null for an unknown or empty code', () => {
    expect(findProductByBarcode([product], '000000000000')).toBeNull();
    expect(findProductByBarcode([product], '   ')).toBeNull();
  });
});

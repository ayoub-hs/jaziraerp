import type { CartItem, ContainerType, Customer, PackSize, Product } from '../types/index.js';
import { getProductPackPrice } from './cart.js';
import { roundMoney } from './formatters.js';

export interface BarcodeMatch {
  product: Product;
  packSize: PackSize | null;
  packMultiplier: number;
  packLabel?: string;
}

function normalizeCode(value: string | null | undefined): string {
  return String(value || '').replace(/[-\s]/g, '').toLowerCase();
}

/**
 * Resolves a scanned/searched code to a product SKU, including pack-size and
 * ISBN variants. Shared by the keyboard-wedge handler and the mobile search so
 * both views resolve the same code to the same SKU.
 */
export function findProductByBarcode(products: Product[], code: string): BarcodeMatch | null {
  const trimmed = String(code || '').trim();
  if (!trimmed) return null;
  const exact = trimmed.toLowerCase();
  const normalized = normalizeCode(trimmed);

  for (const product of products) {
    const barcode = product.barcode?.toLowerCase();
    const isbn = normalizeCode(product.isbn);
    if ((barcode && (barcode === exact || normalizeCode(barcode) === normalized)) || (isbn && isbn === normalized)) {
      return { product, packSize: null, packMultiplier: 1 };
    }

    const packSize = product.pack_sizes?.find(
      size => size.barcode && normalizeCode(size.barcode) === normalized
    );
    if (packSize) {
      return {
        product,
        packSize,
        packMultiplier: packSize.multiplier,
        packLabel: packSize.pack_label
      };
    }
  }

  return null;
}

/**
 * Adds one unit of a product/pack to the cart, merging with the existing line
 * that has the same product, multiplier and pack size. Pure so both POS views
 * run the exact same cart mutation.
 */
export function addProductToCartLine(
  cart: CartItem[],
  product: Product,
  customer: Customer | null,
  containerTypes: ContainerType[],
  options: {
    packMultiplier?: number;
    packLabel?: string;
    packSize?: PackSize | null;
    /** Keeps the existing 'cart_' / 'mob_' id namespaces. */
    idPrefix?: string;
  } = {}
): CartItem[] {
  const packMultiplier = options.packMultiplier ?? 1;
  const resolvedPackSize =
    options.packSize ??
    (packMultiplier > 1
      ? product.pack_sizes?.find(
          size => size.multiplier === packMultiplier && (!options.packLabel || size.pack_label === options.packLabel)
        )
      : undefined);
  const unitPrice = getProductPackPrice(product, customer, resolvedPackSize, packMultiplier);

  const existingIndex = cart.findIndex(
    item =>
      item.product_id === product.id &&
      item.pack_multiplier === packMultiplier &&
      item.selected_pack_size_id === resolvedPackSize?.id
  );

  if (existingIndex >= 0) {
    const updated = [...cart];
    updated[existingIndex] = {
      ...updated[existingIndex],
      quantity: updated[existingIndex].quantity + 1
    };
    return updated;
  }

  const container = containerTypes.find(type => type.id === product.container_type_id);
  const newItem: CartItem = {
    cart_item_id: `${options.idPrefix || 'cart'}_${Date.now()}_${Math.random()}`,
    product_id: product.id,
    tax_profile_id: product.tax_profile_id || null,
    name: product.name,
    size_label: product.size_label,
    barcode: product.barcode,
    unit_price: unitPrice,
    quantity: 1,
    pack_multiplier: packMultiplier,
    pack_label: options.packLabel || resolvedPackSize?.pack_label,
    selected_pack_size_id: resolvedPackSize?.id,
    discount_amount: 0,
    container_type_id: product.container_type_id || null,
    container_capacity_liters: container?.capacity_liters ?? null,
    loan_container: Boolean(customer && product.container_type_id)
  };
  return [...cart, newItem];
}

export function updateCartItemQuantity(cart: CartItem[], cartItemId: string, quantity: number): CartItem[] {
  if (quantity <= 0) {
    return cart.filter(item => item.cart_item_id !== cartItemId);
  }
  return cart.map(item => (item.cart_item_id === cartItemId ? { ...item, quantity } : item));
}

export function removeCartItem(cart: CartItem[], cartItemId: string): CartItem[] {
  return cart.filter(item => item.cart_item_id !== cartItemId);
}

export function toggleCartItemContainerLoan(cart: CartItem[], cartItemId: string): CartItem[] {
  return cart.map(item =>
    item.cart_item_id === cartItemId ? { ...item, loan_container: !item.loan_container } : item
  );
}

export function updateCartItemUnitPrice(cart: CartItem[], cartItemId: string, price: number): CartItem[] {
  return cart.map(item =>
    item.cart_item_id === cartItemId
      ? { ...item, unit_price: Math.max(0, roundMoney(price)), price_overridden: true }
      : item
  );
}

export function updateCartItemDiscount(cart: CartItem[], cartItemId: string, amount: number): CartItem[] {
  return cart.map(item =>
    item.cart_item_id === cartItemId
      ? { ...item, discount_amount: Math.max(0, roundMoney(amount)) }
      : item
  );
}

import type { Customer, Product, ProductFamily } from '../types/index.js';
import { getProductPriceForCustomer } from './cart.js';

export interface PosFamilyGroup {
  familyKey: string;
  familyName: string;
  category: string;
  minPrice: number;
  totalStock: number;
  hasLowStock: boolean;
  products: Product[];
}

/**
 * Shared catalog filter for both POS views. The search matches the product
 * name, barcode, ISBN (with or without separators) and author.
 */
export function filterPosProducts(
  products: Product[],
  families: ProductFamily[],
  query: string,
  category: string
): Product[] {
  return products.filter(product => {
    if (category !== 'ALL') {
      const family = families.find(f => f.id === product.family_id);
      if (family?.category !== category && product.category !== category) {
        return false;
      }
    }

    if (query.trim()) {
      const q = query.toLowerCase();
      const rawQ = q.replace(/[-\s]/g, '');
      const matchName = product.name.toLowerCase().includes(q);
      const matchBarcode = product.barcode?.toLowerCase().includes(q);
      const matchIsbn = Boolean(
        product.isbn &&
        (product.isbn.toLowerCase().includes(q) ||
          product.isbn.replace(/[-\s]/g, '').includes(rawQ))
      );
      const matchAuthor = product.author?.toLowerCase().includes(q);
      return Boolean(matchName || matchBarcode || matchIsbn || matchAuthor);
    }

    return true;
  });
}

/**
 * Groups the visible products by family (or standalone SKU). Each tile carries
 * every size of the family so the size picker can open with the full catalog,
 * while the filtered matches decide which families appear.
 */
export function groupPosFamilies(
  filteredProducts: Product[],
  allProducts: Product[],
  families: ProductFamily[],
  customer: Customer | null
): PosFamilyGroup[] {
  const map = new Map<string, {
    familyKey: string;
    familyName: string;
    category: string;
    matchedProducts: Product[];
  }>();

  for (const product of filteredProducts) {
    const key = product.family_id || product.id;
    const family = product.family_id ? families.find(f => f.id === product.family_id) : null;
    const name = family?.name || product.name;
    const category = family?.category || product.category || 'General';

    if (!map.has(key)) {
      map.set(key, {
        familyKey: key,
        familyName: name,
        category,
        matchedProducts: []
      });
    }
    map.get(key)!.matchedProducts.push(product);
  }

  return Array.from(map.values()).map(group => {
    const allFamilyProducts = allProducts.filter(product =>
      product.family_id ? product.family_id === group.familyKey : product.id === group.familyKey
    );
    const productsToShow = allFamilyProducts.length > 0 ? allFamilyProducts : group.matchedProducts;
    const prices = productsToShow.map(product => getProductPriceForCustomer(product, customer));

    return {
      familyKey: group.familyKey,
      familyName: group.familyName,
      category: group.category,
      minPrice: prices.length > 0 ? Math.min(...prices) : 0,
      totalStock: productsToShow.reduce((sum, product) => sum + (product.stock_quantity || 0), 0),
      hasLowStock: productsToShow.some(product => product.stock_quantity <= product.low_stock_threshold),
      products: productsToShow
    };
  });
}

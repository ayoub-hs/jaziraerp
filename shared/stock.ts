/**
 * Per-SKU stock policy. Negative stock is allowed by default because bulk
 * liquids and offline sales can legitimately take a SKU below zero; a shop can
 * opt into a hard register block per SKU.
 */
export type StockPolicy = 'ALLOW_NEGATIVE' | 'BLOCK';

export const STOCK_POLICIES: readonly StockPolicy[] = ['ALLOW_NEGATIVE', 'BLOCK'];

export function isStockPolicy(value: unknown): value is StockPolicy {
  return value === 'ALLOW_NEGATIVE' || value === 'BLOCK';
}

export interface NegativeStockItem {
  product_id?: string | null;
  sku_id?: string | null;
  name: string;
  /** Base units deducted by this sale line. */
  quantity: number;
  stock_before: number;
  stock_after: number;
}

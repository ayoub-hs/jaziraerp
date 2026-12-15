import Dexie, { type Table } from 'dexie';
import type { TaxComponentLike } from '../../shared/tax.js';

export interface LocalSkuUom {
  id: string;
  uom: string;
  factor_to_base: number;
  use_for_sale?: number;
  retail_price_override?: number | null;
  wholesale_price_override?: number | null;
  allow_decimal_qty?: number | null;
}

export interface LocalSku {
  id: string;
  model_id: string;
  product_name: string;
  category_name?: string | null;
  item_type?: string | null;
  stock_role?: string | null;
  code: string;
  name: string;
  variant_label?: string | null;
  base_uom: string;
  barcode?: string | null;
  retail_price: number;
  wholesale_price: number;
  stock_quantity: number;
  stock_invoice_quantity?: number;
  stock_libre_quantity?: number;
  min_stock: number;
  stock_policy: 'ALLOW_NEGATIVE' | 'BLOCK';
  track_stock: number;
  track_lots?: number;
  track_serials?: number;
  image_url?: string | null;
  is_sellable: number;
  tax_profile_id?: string | null;
  allow_decimal_qty?: number | null;
  container_type_id?: string | null;
  active: number;
  uoms?: LocalSkuUom[];
  barcodes?: Array<{ barcode: string; sku_uom_id?: string | null; is_primary?: number }>;
  option_values?: Array<{ option_code: string; value_code: string; value_label: string }>;
  options?: Array<{ code: string; name: string; values: Array<{ code: string; value: string }> }>;
}

export interface LocalCustomer {
  id: string;
  name: string;
  phone?: string | null;
  address?: string | null;
  matricule_fiscal?: string | null;
  city?: string | null;
  postal_code?: string | null;
  country?: string | null;
  public_entity?: number | null;
  type: 'RETAIL' | 'WHOLESALE' | 'RESELLER';
  reseller_discount_percent?: number;
  wallet_balance: number;
  credit_limit?: number | null;
  total_debt?: number;
  open_ticket_count?: number;
  has_overdue_tickets?: boolean;
  loyalty_points?: number;
}

export interface LocalTaxComponent extends TaxComponentLike {
  fixed_amount: number | null;
  active?: number;
  effective_from?: string | null;
  effective_to?: string | null;
}

export interface LocalTaxProfile {
  id: string;
  code: string;
  label: string;
  applies_to: 'SALE' | 'PURCHASE';
  active: number;
  components: LocalTaxComponent[];
}

export interface LocalTaxCatalog {
  key: 'catalog';
  default_sale_tax_profile_id: string | null;
  profiles: LocalTaxProfile[];
  cached_at: string;
}

export interface PendingSyncItem {
  queue_id?: number;
  temp_client_id: string;
  action_type: 'SALE' | 'CASH_MOVEMENT' | 'CONTAINER_TRANSACTION' | 'PRICE_STOCK_EDIT' | 'REGISTER_CLOSE';
  payload: any;
  created_at: string;
  attempts?: number;
  error?: string;
  needs_review?: boolean;
  /** T37: temp id of the corrected replacement queued for this rejected row. */
  superseded_by?: string;
  /** T37: set once the original optimistic effects have been restored. */
  restored_at?: string;
  corrected_at?: string;
}

export interface LocalReceiptCounter {
  key: string;
  next_seq: number;
}

/** Cross-tab monotonic counters for cache/stock reconciliation. */
export interface LocalSyncMeta {
  key: 'flush_generation' | 'local_sale_seq' | 'catalog_rev' | 'stock_rev';
  value: number;
  updated_at: string;
}

/** Permanent local idempotency record for a patched completed sale. */
export interface LocalAppliedSale {
  client_request_id: string;
  sale_id?: string | null;
  applied_at: string;
}

export type CheckoutIntentStatus = 'IN_FLIGHT' | 'QUEUED' | 'UNKNOWN' | 'COMPLETED';

/**
 * One checkout attempt. Persisted before the HTTP call with the reserved
 * receipt and client request id so a reload/lost response can resolve the sale
 * instead of starting a second one.
 */
export interface LocalCheckoutIntent {
  client_request_id: string;
  device_id: string;
  receipt_number: string;
  document_type: 'TICKET' | 'FACTURE';
  cart_hash: string;
  total_due: number;
  status: CheckoutIntentStatus;
  server_sale_id?: string | null;
  /** SKUs this attempt could still affect; lets a timed-out intent stay stuck. */
  stock_items: Array<{
    sku_id: string;
    qty_base: number;
    stock_origin: 'INVOICE' | 'NO_INVOICE';
  }>;
  not_found_after_timeout?: boolean;
  last_resolve_at?: string;
  created_at: string;
  updated_at: string;
}

export class AppClientDatabase extends Dexie {
  skus!: Table<LocalSku, string>;
  customers!: Table<LocalCustomer, string>;
  tax_catalog!: Table<LocalTaxCatalog, string>;
  pending_sync_queue!: Table<PendingSyncItem, number>;
  receipt_counter!: Table<LocalReceiptCounter, string>;
  checkout_intent!: Table<LocalCheckoutIntent, string>;
  sync_meta!: Table<LocalSyncMeta, string>;
  applied_sales!: Table<LocalAppliedSale, string>;

  constructor() {
    super('AlJaziraERP_ClientDB');

    // v1/v2 belonged to the removed legacy POS shell. They are declared here
    // only so Dexie can build the upgrade path; v3 deletes those stores.
    this.version(1).stores({
      products: 'id, family_id, barcode, name, category, stock_quantity, active',
      pack_sizes: 'id, product_id, barcode',
      customers: 'id, name, type',
      container_types: 'id, name',
      active_session: 'id, counter_name, status',
      pending_sync_queue: '++queue_id, temp_client_id, action_type, created_at'
    });

    this.version(2).stores({
      product_families: 'id, name, category'
    });

    this.version(3).stores({
      products: null,
      pack_sizes: null,
      customers: null,
      container_types: null,
      active_session: null,
      product_families: null,
      receipt_counter: 'key'
    });

    // v4 is the SKU-native offline mirror used by PosV2. It deliberately
    // reuses the `customers` name after v3 removed the legacy shape.
    this.version(4).stores({
      skus: 'id, product_id, code, barcode',
      customers: 'id, name, type'
    });

    // v5 freezes the sale tax catalogue (profiles + components) so an offline
    // checkout can snapshot its tax breakdown before a later rate change.
    this.version(5).stores({
      tax_catalog: 'key'
    });

    // v6 renames the SKU -> product model grouping field so POS/offline code
    // never carries the legacy `product_id` name. The old value is migrated.
    this.version(6).stores({
      skus: 'id, model_id, code, barcode'
    }).upgrade(tx => tx.table('skus').toCollection().modify((sku: any) => {
      if (sku.model_id === undefined && sku.product_id !== undefined) {
        sku.model_id = sku.product_id;
        delete sku.product_id;
      }
    }));

    // v7 records the checkout intent before the network call. It is cleared
    // once the sale is committed/queued, or kept as UNKNOWN for verification.
    this.version(7).stores({
      checkout_intent: 'client_request_id, device_id, status, created_at'
    });

    // v8 adds cross-tab reconciliation counters and a permanent local
    // idempotency record. `applied_sales` stops a completed online sale from
    // being decremented twice when the response is retried or a second tab
    // applies the same checkout intent.
    this.version(8).stores({
      sync_meta: 'key',
      applied_sales: 'client_request_id'
    });
  }
}

export const clientDb = new AppClientDatabase();

// Start the IndexedDB open/upgrade while the POS modules and React boot,
// instead of paying it serially in the first effect. Errors still surface
// through the normal getCached*/cache* catch paths.
if (typeof indexedDB !== 'undefined' && typeof performance !== 'undefined' && typeof performance.mark === 'function') {
  performance.mark('pos-db-open-start');
  void clientDb.open()
    .then(() => performance.mark('pos-db-open-end'))
    .catch(() => performance.mark('pos-db-open-end'));
}

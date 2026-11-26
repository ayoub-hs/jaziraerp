import Dexie, { type Table } from 'dexie';

export interface PendingSyncItem {
  queue_id?: number;
  temp_client_id: string;
  action_type: 'SALE' | 'CASH_MOVEMENT' | 'CONTAINER_TRANSACTION' | 'PRICE_STOCK_EDIT' | 'REGISTER_CLOSE';
  payload: any;
  created_at: string;
  attempts?: number;
  error?: string;
  needs_review?: boolean;
}

export interface LocalReceiptCounter {
  key: string;
  next_seq: number;
}

export class AppClientDatabase extends Dexie {
  pending_sync_queue!: Table<PendingSyncItem, number>;
  receipt_counter!: Table<LocalReceiptCounter, string>;

  constructor() {
    super('AlJaziraERP_ClientDB');

    // v1/v2 belonged to the removed legacy POS shell. They are declared here
    // only so Dexie can build the upgrade path; v3 deletes those stores and
    // keeps the outbox plus the per-device receipt counter.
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
  }
}

export const clientDb = new AppClientDatabase();

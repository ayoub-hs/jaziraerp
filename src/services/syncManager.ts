import { clientDb, type LocalCustomer, type PendingSyncItem } from '../db/clientDb.js';
import { roundMoney } from '../utils/formatters.js';

export type SyncState = 'ONLINE_SYNCED' | 'OFFLINE_PENDING' | 'SYNCING';

export class SyncManager {
  private state: SyncState = 'ONLINE_SYNCED';
  private listeners: Array<(state: SyncState, pendingCount: number, reviewCount: number) => void> = [];
  private isFlushing = false;
  private flushPromise: Promise<{ processed: number }> | null = null;

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => this.handleNetworkChange());
      window.addEventListener('offline', () => this.handleNetworkChange());
    }
  }

  public subscribe(fn: (state: SyncState, pendingCount: number, reviewCount: number) => void): () => void {
    this.listeners.push(fn);
    this.notify();
    return () => {
      this.listeners = this.listeners.filter(l => l !== fn);
    };
  }

  public getState(): SyncState {
    return this.state;
  }

  public async getPendingCount(): Promise<number> {
    try {
      return await clientDb.pending_sync_queue.count();
    } catch {
      return 0;
    }
  }

  public async getReviewCount(): Promise<number> {
    try {
      return await clientDb.pending_sync_queue.filter(i => Boolean(i.needs_review)).count();
    } catch {
      return 0;
    }
  }

  public async getReviewItems(): Promise<PendingSyncItem[]> {
    try {
      return await clientDb.pending_sync_queue.filter(i => Boolean(i.needs_review)).toArray();
    } catch {
      return [];
    }
  }

  public async retryReviewItems(): Promise<void> {
    const items = await this.getReviewItems();
    for (const item of items) {
      if (item.queue_id) {
        await clientDb.pending_sync_queue.update(item.queue_id, {
          needs_review: false,
          error: undefined
        });
      }
    }
    await this.flushSyncQueue();
  }

  private async notify() {
    const count = await this.getPendingCount();
    const reviewCount = await this.getReviewCount();
    for (const listener of this.listeners) {
      listener(this.state, count, reviewCount);
    }
  }

  private async handleNetworkChange() {
    if (navigator.onLine) {
      const count = await this.getPendingCount();
      const reviewCount = await this.getReviewCount();
      if (count > reviewCount) {
        await this.flushSyncQueue();
      } else if (reviewCount > 0) {
        this.state = 'OFFLINE_PENDING';
        await this.notify();
      } else {
        this.state = 'ONLINE_SYNCED';
        await this.notify();
      }
    } else {
      this.state = 'OFFLINE_PENDING';
      await this.notify();
    }
  }

  /**
   * Pulls current master catalog from server and replicates locally into IndexedDB.
   */
  public async pullMasterCatalog(): Promise<void> {
    try {
      // Never overwrite the optimistic stock/wallet state of an unflushed
      // sale. The queue is replayed first; the catalogue refresh follows.
      const pendingBeforePull = await this.getPendingCount();
      if (pendingBeforePull > 0) {
        console.warn(`[SyncManager] Pull skipped: ${pendingBeforePull} pending operation(s) still in the outbox.`);
        this.state = 'OFFLINE_PENDING';
        await this.notify();
        return;
      }

      const res = await fetch('/api/sync/pull');
      if (!res.ok) throw new Error(`HTTP error: ${res.status}`);
      const data = await res.json();

      await clientDb.transaction('rw', [clientDb.products, clientDb.customers, clientDb.container_types, clientDb.product_families, clientDb.active_session], async () => {
        await clientDb.products.clear();
        await clientDb.customers.clear();
        await clientDb.container_types.clear();
        await clientDb.product_families.clear();
        await clientDb.active_session.clear();

        if (Array.isArray(data.products)) {
          await clientDb.products.bulkPut(data.products);
        }
        if (Array.isArray(data.customers)) {
          await clientDb.customers.bulkPut(data.customers);
        }
        if (Array.isArray(data.container_types)) {
          await clientDb.container_types.bulkPut(data.container_types);
        }
        const families = data.families || data.product_families;
        if (Array.isArray(families)) {
          await clientDb.product_families.bulkPut(families);
        }
        if (Array.isArray(data.open_sessions)) {
          await clientDb.active_session.bulkPut(data.open_sessions.map((s: any) => ({
            id: s.id,
            counter_name: s.counter_name,
            session_number: s.session_number,
            opening_cash: Number(s.opening_cash) || 0,
            status: s.status
          })));
        }
      });

      const pendingCount = await this.getPendingCount();
      this.state = pendingCount > 0 ? 'OFFLINE_PENDING' : 'ONLINE_SYNCED';
      await this.notify();
    } catch (err) {
      console.warn('[SyncManager] Failed to pull master catalog:', err);
      const pendingCount = await this.getPendingCount();
      this.state = pendingCount > 0 ? 'OFFLINE_PENDING' : 'ONLINE_SYNCED';
      await this.notify();
    }
  }

  /**
   * Queues an offline sale, optimistically decrements local product stock in IndexedDB,
   * and attempts immediate background flush if network is available.
   */
  public async queueOfflineSale(payload: any, requestId?: string): Promise<string> {
    const idempotencyKey = requestId || payload.client_request_id || crypto.randomUUID();
    const tempClientId = requestId
      ? (requestId.startsWith('temp_') ? requestId : `temp_${requestId}`)
      : `temp_${crypto.randomUUID()}`;

    // Check and deduct customer wallet balance if used
    const walletPaid = Number(payload.wallet_paid) || 0;
    const creditAmount = Number(payload.credit_amount) || 0;
    let localCust: LocalCustomer | undefined;
    if (payload.customer_id) {
      localCust = await clientDb.customers.get(payload.customer_id);
    }

    if (walletPaid > 0) {
      if (!payload.customer_id) {
        throw new Error('Customer required for wallet payment');
      }
      const currentBalance = localCust ? (Number(localCust.wallet_balance) || 0) : 0;
      if (walletPaid > currentBalance) {
        throw new Error(`Solde portefeuille insuffisant hors-ligne (Disponible: ${currentBalance.toFixed(3)} DT, Demandé: ${walletPaid.toFixed(3)} DT)`);
      }
      if (localCust) {
        await clientDb.customers.update(payload.customer_id, {
          wallet_balance: Math.max(0, roundMoney(currentBalance - walletPaid))
        });
      }
    }

    // Block an offline credit sale that already exceeds the cached credit limit.
    // The server enforces the same rule at sync; checking here prevents a sale
    // that the customer has already taken home from becoming unpostable.
    if (creditAmount > 0) {
      if (!payload.customer_id || !localCust) {
        throw new Error('Client introuvable hors-ligne : impossible de vérifier le plafond de crédit.');
      }
      const limit = localCust.credit_limit;
      if (limit !== null && limit !== undefined) {
        const exposure = roundMoney((Number(localCust.total_debt) || 0) + creditAmount);
        if (exposure > Number(limit)) {
          throw new Error(
            `Plafond de crédit dépassé hors-ligne (encours ${exposure.toFixed(3)} DT, plafond ${Number(limit).toFixed(3)} DT).`
          );
        }
      }
    }

    // Optimistically deduct local stock in IndexedDB
    try {
      for (const item of payload.items || []) {
        if (!item.is_quick_add && item.product_id) {
          const localProd = await clientDb.products.get(item.product_id);
          if (localProd) {
            const deductQty = (Number(item.quantity) || 1) * (Number(item.pack_multiplier) || 1);
            await clientDb.products.update(item.product_id, {
              stock_quantity: localProd.stock_quantity - deductQty
            });
          }
        }
      }
    } catch (err) {
      console.warn('[SyncManager] Error optimistically updating local stock:', err);
    }

    // Add to outbox queue
    const acceptedDate = payload.date || new Date().toISOString();
    await clientDb.pending_sync_queue.add({
      temp_client_id: tempClientId,
      action_type: 'SALE',
      payload: {
        ...payload,
        date: acceptedDate,
        temp_client_id: tempClientId,
        client_request_id: idempotencyKey
      },
      created_at: acceptedDate
    });

    this.state = 'OFFLINE_PENDING';
    await this.notify();

    // If online, attempt background flush
    if (typeof navigator !== 'undefined' && navigator.onLine) {
      this.flushSyncQueue().catch(err => console.error('[SyncManager] Background flush error:', err));
    }

    return tempClientId;
  }

  /**
   * Queues a non-sale offline operation (cash movement, container action, price/stock edit).
   */
  public async queueOfflineAction(
    actionType: PendingSyncItem['action_type'],
    payload: any,
    requestId?: string
  ): Promise<string> {
    const idempotencyKey = requestId || payload.client_request_id || crypto.randomUUID();
    const tempClientId = requestId
      ? (requestId.startsWith('temp_') ? requestId : `temp_${requestId}`)
      : `temp_${crypto.randomUUID()}`;

    await clientDb.pending_sync_queue.add({
      temp_client_id: tempClientId,
      action_type: actionType,
      payload: {
        ...payload,
        temp_client_id: tempClientId,
        client_request_id: idempotencyKey
      },
      created_at: new Date().toISOString()
    });

    this.state = 'OFFLINE_PENDING';
    await this.notify();

    if (typeof navigator !== 'undefined' && navigator.onLine) {
      this.flushSyncQueue().catch(err => console.error('[SyncManager] Background flush error:', err));
    }

    return tempClientId;
  }

  /**
   * Flushes all queued offline actions to the server.
   */
  public flushSyncQueue(): Promise<{ processed: number }> {
    if (this.isFlushing && this.flushPromise) {
      return this.flushPromise;
    }

    this.isFlushing = true;
    this.flushPromise = (async () => {
      const items = await clientDb.pending_sync_queue.toArray();
      const reviewCount = items.filter(i => Boolean(i.needs_review)).length;
      const itemsToFlush = items.filter(i => !i.needs_review);

      if (itemsToFlush.length === 0) {
        this.state = reviewCount > 0 ? 'OFFLINE_PENDING' : 'ONLINE_SYNCED';
        await this.notify();
        return { processed: 0 };
      }

      this.state = 'SYNCING';
      await this.notify();

      try {
        const res = await fetch('/api/sync/flush', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ operations: itemsToFlush })
        });

        if (!res.ok) {
          throw new Error(`Sync flush failed with status ${res.status}`);
        }

        const data = await res.json();

        // Flag failed items for manual review in queue
        if (Array.isArray(data.failed) && data.failed.length > 0) {
          for (const f of data.failed) {
            const item = itemsToFlush.find(i => i.temp_client_id === f.temp_client_id);
            if (item && item.queue_id) {
              await clientDb.pending_sync_queue.update(item.queue_id, {
                error: f.reason || 'FAILED',
                needs_review: true
              });
            }
          }
        }

        // Delete only the queue items whose temp_client_id appears in the server's reconciled response
        const reconciledClientIds = new Set((data.reconciled || []).map((r: any) => r.temp_client_id));
        const queueIdsToDelete = itemsToFlush
          .filter(i => reconciledClientIds.has(i.temp_client_id) && i.queue_id)
          .map(i => i.queue_id!);

        if (queueIdsToDelete.length > 0) {
          await clientDb.pending_sync_queue.bulkDelete(queueIdsToDelete);
        }

        // Refresh master catalog
        await this.pullMasterCatalog();

        const remainingCount = await this.getPendingCount();
        this.state = remainingCount > 0 ? 'OFFLINE_PENDING' : 'ONLINE_SYNCED';
        await this.notify();
        return { processed: data.processed_count ?? (data.reconciled ? data.reconciled.length : 0) };
      } catch (err) {
        console.warn('[SyncManager] Flush failed, keeping queue for next retry:', err);
        this.state = 'OFFLINE_PENDING';
        await this.notify();
        throw err;
      }
    })().finally(() => {
      this.isFlushing = false;
      this.flushPromise = null;
    });

    return this.flushPromise;
  }
}

export const syncManager = new SyncManager();

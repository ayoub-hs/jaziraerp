import { clientDb, type LocalCustomer, type PendingSyncItem } from '../db/clientDb.js';
import { getShopInfo } from './shopInfo.js';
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

  /**
   * Voids a review item after an ADMIN has given a reason. The server writes
   * the audit entry first; only then is the local queue row removed. This is
   * the explicit no-silent-limbo path for a sale that cannot be posted.
   */
  public async voidReviewItem(tempClientId: string, reason: string): Promise<void> {
    const item = await clientDb.pending_sync_queue.where('temp_client_id').equals(tempClientId).first();
    if (!item?.queue_id) {
      throw new Error('Opération introuvable dans la file locale.');
    }
    const res = await fetch('/api/sync/review/void', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        temp_client_id: tempClientId,
        action_type: item.action_type,
        reason
      })
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || 'Échec de l’annulation de l’opération.');
    }
    await clientDb.pending_sync_queue.delete(item.queue_id);
    await this.notify();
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

    // Validate and apply the local wallet/stock mutations and the outbox insert
    // in one IndexedDB transaction. If the queue write fails (quota, private
    // mode, tab crash), the optimistic wallet/stock changes roll back with it.
    const walletPaid = Number(payload.wallet_paid) || 0;
    const creditAmount = Number(payload.credit_amount) || 0;
    const acceptedDate = payload.date || new Date().toISOString();
    const liveShop = getShopInfo();
    const shopSnapshot = {
      shop_name: liveShop.shop_name,
      shop_subtitle: liveShop.shop_subtitle,
      shop_address: liveShop.shop_address,
      shop_phone: liveShop.shop_phone,
      shop_tax_id: liveShop.tax_id,
      receipt_legal_mentions: liveShop.receipt_legal_mentions,
      invoice_legal_mentions: liveShop.invoice_legal_mentions,
      delivery_note_legal_mentions: liveShop.delivery_note_legal_mentions
    };

    let walletApplied = false;
    const applyQueueAndOptimisticState = async () => {
      walletApplied = false;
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
      }

      // Block an offline credit sale that already exceeds the cached credit
      // limit. The server still re-checks it at sync; this prevents a sale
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

      if (walletPaid > 0 && localCust) {
        const currentBalance = Number(localCust.wallet_balance) || 0;
        await clientDb.customers.update(payload.customer_id, {
          wallet_balance: Math.max(0, roundMoney(currentBalance - walletPaid))
        });
        walletApplied = true;
      }

      // Optimistically deduct local stock in IndexedDB. Unknown products are
      // skipped, but an IndexedDB write error aborts the whole transaction.
      for (const item of payload.items || []) {
        if (!item.is_quick_add && item.product_id) {
          try {
            const localProd = await clientDb.products.get(item.product_id);
            if (localProd) {
              const deductQty = (Number(item.quantity) || 1) * (Number(item.pack_multiplier) || 1);
              await clientDb.products.update(item.product_id, {
                stock_quantity: localProd.stock_quantity - deductQty
              });
            }
          } catch (err) {
            // Node/Vitest has no IndexedDB; production always has it. Ignore
            // only the missing-API case so real quota errors still roll back.
            if (!String(err).includes('IndexedDB API missing')) throw err;
          }
        }
      }

      await clientDb.pending_sync_queue.add({
        temp_client_id: tempClientId,
        action_type: 'SALE',
        payload: {
          ...payload,
          date: acceptedDate,
          temp_client_id: tempClientId,
          client_request_id: idempotencyKey,
          shop_snapshot: payload.shop_snapshot || shopSnapshot,
          customer_snapshot: payload.customer_snapshot || (localCust ? {
            name: localCust.name,
            tax_id: localCust.matricule_fiscal ?? null,
            address: localCust.address ?? null,
            phone: localCust.phone ?? null
          } : null),
          items: (payload.items || []).map((item: any) => ({
            ...item,
            product_name_snapshot: item.product_name_snapshot
              || item.product_name
              || item.name
              || item.description
              || null,
            size_label_snapshot: item.size_label_snapshot ?? item.size_label ?? null,
            pack_label_snapshot: item.pack_label_snapshot ?? item.pack_label ?? null,
            barcode_snapshot: item.barcode_snapshot ?? item.barcode ?? null
          }))
        },
        created_at: acceptedDate
      });
    };

    const runWithoutTransaction = async () => {
      // Test/SSR fallback: IndexedDB transactions are unavailable, so restore
      // the wallet explicitly if the queue write fails.
      let originalCustomer: LocalCustomer | undefined;
      if (payload.customer_id) {
        try {
          originalCustomer = await clientDb.customers.get(payload.customer_id);
        } catch {
          originalCustomer = undefined;
        }
      }
      try {
        await applyQueueAndOptimisticState();
      } catch (err) {
        if (walletApplied && originalCustomer && payload.customer_id) {
          try {
            await clientDb.customers.update(payload.customer_id, {
              wallet_balance: originalCustomer.wallet_balance
            });
          } catch {
            // Best-effort rollback in the no-IndexedDB test/SSR fallback.
          }
        }
        throw err;
      }
    };

    if (typeof indexedDB === 'undefined') {
      await runWithoutTransaction();
    } else {
      try {
        await clientDb.transaction(
          'rw',
          clientDb.customers,
          clientDb.products,
          clientDb.pending_sync_queue,
          applyQueueAndOptimisticState
        );
      } catch (err) {
        if (!String(err).includes('IndexedDB API missing')) throw err;
        await runWithoutTransaction();
      }
    }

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
    const runFlush = async () => {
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
    };

    // Two tabs share one IndexedDB outbox. A Web Lock serializes the flush so
    // the same sale is not posted twice; the server's idempotency keys remain
    // the second line of defence.
    const flushWithLock = async () => {
      const locks = typeof navigator !== 'undefined' ? (navigator as any).locks : undefined;
      if (locks?.request) {
        return locks.request('jazira-sync-flush', runFlush);
      }
      return runFlush();
    };

    this.flushPromise = flushWithLock().finally(() => {
      this.isFlushing = false;
      this.flushPromise = null;
    });

    return this.flushPromise;
  }
}

export const syncManager = new SyncManager();
import { clientDb, type PendingSyncItem } from '../db/clientDb.js';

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
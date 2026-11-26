import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { SyncManager } from './syncManager.js';
import { clientDb } from '../db/clientDb.js';

describe('SyncManager outbox', () => {
  let syncMgr: SyncManager;

  beforeEach(() => {
    syncMgr = new SyncManager();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('isFlushing guard prevents duplicate concurrent flushes', async () => {
    const mockItems = [
      { queue_id: 1, temp_client_id: 't-1', action_type: 'CONTAINER_TRANSACTION', payload: {}, created_at: 'now' }
    ];

    vi.spyOn(clientDb.pending_sync_queue, 'toArray').mockResolvedValue(mockItems as any);
    vi.spyOn(clientDb.pending_sync_queue, 'bulkDelete').mockResolvedValue(undefined as any);
    vi.spyOn(syncMgr, 'getPendingCount').mockResolvedValue(1);

    let resolveFetch: (value: any) => void = () => {};
    const fetchPromise = new Promise(resolve => { resolveFetch = resolve; });
    const fetchSpy = vi.fn().mockReturnValue(fetchPromise);
    vi.stubGlobal('fetch', fetchSpy);

    const first = syncMgr.flushSyncQueue();
    const second = syncMgr.flushSyncQueue();
    expect(first).toBe(second);
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));

    resolveFetch({
      ok: true,
      json: async () => ({
        success: true,
        reconciled: [{ temp_client_id: 't-1', status: 'SYNCED' }],
        failed: []
      })
    });

    const result = await first;
    expect(result.processed).toBe(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('deletes only reconciled items and marks failed items for review', async () => {
    const mockItems = [
      { queue_id: 1, temp_client_id: 't-reconciled', action_type: 'CONTAINER_TRANSACTION', payload: {}, created_at: 'now' },
      { queue_id: 2, temp_client_id: 't-failed', action_type: 'CONTAINER_TRANSACTION', payload: {}, created_at: 'now' }
    ];

    vi.spyOn(clientDb.pending_sync_queue, 'toArray').mockResolvedValue(mockItems as any);
    const bulkDeleteSpy = vi.spyOn(clientDb.pending_sync_queue, 'bulkDelete').mockResolvedValue(undefined as any);
    const updateSpy = vi.spyOn(clientDb.pending_sync_queue, 'update').mockResolvedValue(1 as any);
    vi.spyOn(syncMgr, 'getPendingCount').mockResolvedValue(1);

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        reconciled: [{ temp_client_id: 't-reconciled', status: 'SYNCED' }],
        failed: [{ temp_client_id: 't-failed', reason: 'INS_STOCK' }]
      })
    }));

    await syncMgr.flushSyncQueue();
    expect(bulkDeleteSpy).toHaveBeenCalledWith([1]);
    expect(updateSpy).toHaveBeenCalledWith(2, { error: 'INS_STOCK', needs_review: true });
  });

  it('keeps the outbox when the flush request fails', async () => {
    const mockItems = [
      { queue_id: 1, temp_client_id: 't-retry', action_type: 'CONTAINER_TRANSACTION', payload: {}, created_at: 'now' }
    ];
    vi.spyOn(clientDb.pending_sync_queue, 'toArray').mockResolvedValue(mockItems as any);
    const bulkDeleteSpy = vi.spyOn(clientDb.pending_sync_queue, 'bulkDelete').mockResolvedValue(undefined as any);
    vi.spyOn(syncMgr, 'getPendingCount').mockResolvedValue(1);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 503 }));

    await expect(syncMgr.flushSyncQueue()).rejects.toThrow('status 503');
    expect(bulkDeleteSpy).not.toHaveBeenCalled();
    expect(syncMgr.getState()).toBe('OFFLINE_PENDING');
  });

  it('does not send review items and keeps the pending state', async () => {
    const mockItems = [
      { queue_id: 1, temp_client_id: 't-normal', action_type: 'CONTAINER_TRANSACTION', payload: {}, created_at: 'now' },
      { queue_id: 2, temp_client_id: 't-review', action_type: 'CONTAINER_TRANSACTION', payload: {}, needs_review: true, error: 'REVIEW', created_at: 'now' }
    ];

    vi.spyOn(clientDb.pending_sync_queue, 'toArray').mockResolvedValue(mockItems as any);
    vi.spyOn(clientDb.pending_sync_queue, 'bulkDelete').mockResolvedValue(undefined as any);
    vi.spyOn(syncMgr, 'getPendingCount').mockResolvedValue(1);

    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        reconciled: [{ temp_client_id: 't-normal', status: 'SYNCED' }],
        failed: []
      })
    });
    vi.stubGlobal('fetch', fetchSpy);

    await syncMgr.flushSyncQueue();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchSpy.mock.calls[0][1].body);
    expect(body.operations).toHaveLength(1);
    expect(body.operations[0].temp_client_id).toBe('t-normal');

    fetchSpy.mockClear();
    vi.spyOn(clientDb.pending_sync_queue, 'toArray').mockResolvedValue([mockItems[1]] as any);
    const result = await syncMgr.flushSyncQueue();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result.processed).toBe(0);
    expect(syncMgr.getState()).toBe('OFFLINE_PENDING');
  });

  it('retryReviewItems clears review flags and flushes', async () => {
    const reviewItem = {
      queue_id: 5,
      temp_client_id: 't-rev-5',
      action_type: 'CONTAINER_TRANSACTION',
      payload: {},
      needs_review: true,
      error: 'SOME_ERROR',
      created_at: 'now'
    };
    vi.spyOn(clientDb.pending_sync_queue, 'filter').mockReturnValue({
      toArray: vi.fn().mockResolvedValue([reviewItem])
    } as any);
    const updateSpy = vi.spyOn(clientDb.pending_sync_queue, 'update').mockResolvedValue(1 as any);
    const flushSpy = vi.spyOn(syncMgr, 'flushSyncQueue').mockResolvedValue({ processed: 1 });

    await syncMgr.retryReviewItems();
    expect(updateSpy).toHaveBeenCalledWith(5, { needs_review: false, error: undefined });
    expect(flushSpy).toHaveBeenCalledTimes(1);
  });

  it('voidReviewItem audits on the server before removing the local row', async () => {
    const item = {
      queue_id: 9,
      temp_client_id: 't-void',
      action_type: 'CONTAINER_TRANSACTION',
      payload: {},
      needs_review: true,
      created_at: 'now'
    };
    vi.spyOn(clientDb.pending_sync_queue, 'where').mockReturnValue({
      equals: () => ({ first: async () => item })
    } as any);
    const deleteSpy = vi.spyOn(clientDb.pending_sync_queue, 'delete').mockResolvedValue(undefined as any);
    vi.spyOn(syncMgr, 'getPendingCount').mockResolvedValue(0);
    vi.spyOn(syncMgr, 'getReviewCount').mockResolvedValue(0);
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true }) });
    vi.stubGlobal('fetch', fetchSpy);

    await syncMgr.voidReviewItem('t-void', 'Mauvais contenant');
    expect(fetchSpy).toHaveBeenCalledWith('/api/sync/review/void', expect.objectContaining({ method: 'POST' }));
    const body = JSON.parse(fetchSpy.mock.calls[0][1].body);
    expect(body).toMatchObject({
      temp_client_id: 't-void',
      action_type: 'CONTAINER_TRANSACTION',
      reason: 'Mauvais contenant'
    });
    expect(deleteSpy).toHaveBeenCalledWith(9);
  });

  it('queueOfflineAction stamps the idempotency key and enters OFFLINE_PENDING', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    const addSpy = vi.spyOn(clientDb.pending_sync_queue, 'add').mockResolvedValue(1 as any);
    vi.spyOn(clientDb.pending_sync_queue, 'count').mockResolvedValue(1);
    vi.spyOn(clientDb.pending_sync_queue, 'filter').mockReturnValue({ count: async () => 0 } as any);

    const tempId = await syncMgr.queueOfflineAction(
      'CONTAINER_TRANSACTION',
      { customer_id: 'c', container_type_id: 'ct', action: 'GIVE', quantity: 1 },
      'req-1'
    );

    expect(tempId).toBe('temp_req-1');
    const queued = addSpy.mock.calls[0][0] as any;
    expect(queued.temp_client_id).toBe('temp_req-1');
    expect(queued.action_type).toBe('CONTAINER_TRANSACTION');
    expect(queued.payload.client_request_id).toBe('req-1');
    expect(syncMgr.getState()).toBe('OFFLINE_PENDING');
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  });

  it('keeps only the outbox and receipt counter in the local database', () => {
    const stores = clientDb.tables.map(table => table.name).sort();
    expect(stores).toEqual(['pending_sync_queue', 'receipt_counter']);
  });
});

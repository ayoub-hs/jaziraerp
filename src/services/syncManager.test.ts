import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { SyncManager, flattenCatalogForOffline } from './syncManager.js';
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

  it('restores local stock and wallet when a reviewed sale is voided', async () => {
    const payload = {
      customer_id: 'cust-1',
      wallet_paid: 2,
      credit_amount: 3,
      items: [{ sku_id: 'sku-1', quantity: 2 }]
    };
    vi.spyOn(clientDb.pending_sync_queue, 'where').mockReturnValue({
      equals: () => ({ first: async () => ({ queue_id: 9, temp_client_id: 't-void-sale', action_type: 'SALE', payload, needs_review: true, created_at: 'now' }) })
    } as any);
    const deleteSpy = vi.spyOn(clientDb.pending_sync_queue, 'delete').mockResolvedValue(undefined as any);
    vi.spyOn(clientDb.skus, 'get').mockResolvedValue({ id: 'sku-1', stock_quantity: 8 } as any);
    const skuUpdate = vi.spyOn(clientDb.skus, 'update').mockResolvedValue(1 as any);
    vi.spyOn(clientDb.customers, 'get').mockResolvedValue({ id: 'cust-1', wallet_balance: 8, total_debt: 3 } as any);
    const customerUpdate = vi.spyOn(clientDb.customers, 'update').mockResolvedValue(1 as any);
    vi.spyOn(syncMgr, 'getPendingCount').mockResolvedValue(0);
    vi.spyOn(syncMgr, 'getReviewCount').mockResolvedValue(0);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true }) }));

    await syncMgr.voidReviewItem('t-void-sale', 'Double saisie');

    expect(skuUpdate).toHaveBeenCalledWith('sku-1', {
      stock_quantity: 10,
      stock_invoice_quantity: 10,
      stock_libre_quantity: 0
    });
    expect(customerUpdate).toHaveBeenCalledWith('cust-1', { wallet_balance: 10, total_debt: 0 });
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

  it('mirrors an online sale into the local SKU/customer cache', async () => {
    vi.spyOn(clientDb.skus, 'get').mockResolvedValue({ id: 'sku-1', track_stock: 1, stock_quantity: 10 } as any);
    const skuUpdate = vi.spyOn(clientDb.skus, 'update').mockResolvedValue(1 as any);
    vi.spyOn(clientDb.customers, 'get').mockResolvedValue({ id: 'cust-1', wallet_balance: 20, total_debt: 5 } as any);
    const customerUpdate = vi.spyOn(clientDb.customers, 'update').mockResolvedValue(1 as any);

    await syncMgr.recordCompletedSale({
      customer_id: 'cust-1',
      items: [{ sku_id: 'sku-1', quantity: 2, unit_price: 5 }],
      wallet_paid: 3,
      credit_amount: 7
    });

    expect(skuUpdate).toHaveBeenCalledWith('sku-1', {
      stock_quantity: 8,
      stock_invoice_quantity: 8,
      stock_libre_quantity: 0
    });
    expect(customerUpdate).toHaveBeenCalledWith('cust-1', { wallet_balance: 17, total_debt: 12 });
  });

  it('keeps the SKU/customer/tax mirrors, outbox and receipt counter', () => {
    const stores = clientDb.tables.map(table => table.name).sort();
    expect(stores).toEqual(['checkout_intent', 'customers', 'pending_sync_queue', 'receipt_counter', 'skus', 'tax_catalog']);
  });

  it('flattens product models into SKU-native offline rows', () => {
    const rows = flattenCatalogForOffline([{
      id: 'model-1',
      name: 'Lavender',
      item_type: 'VARIABLE',
      stock_role: 'GOODS',
      skus: [{
        id: 'sku-1',
        code: 'SKU-LAV-1L',
        name: 'Lavender 1L',
        variant_label: '1 L',
        base_uom: 'L',
        retail_price: 5,
        wholesale_price: 4,
        stock_quantity: 12,
        min_stock: 2,
        stock_policy: 'BLOCK',
        track_stock: 1,
        is_sellable: 1,
        active: 1,
        barcodes: [{ barcode: '619123', is_primary: 1 }]
      }]
    }]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: 'sku-1',
      model_id: 'model-1',
      product_name: 'Lavender',
      variant_label: '1 L',
      stock_quantity: 12,
      stock_policy: 'BLOCK',
      barcode: '619123'
    });
  });

  it('preserves optimistic stock and wallet while a sale is pending', async () => {
    vi.spyOn(clientDb.pending_sync_queue, 'filter').mockReturnValue({ count: async () => 1 } as any);
    vi.spyOn(clientDb.skus, 'get').mockResolvedValue({ id: 'sku-1', stock_quantity: 7 } as any);
    const skuPut = vi.spyOn(clientDb.skus, 'put').mockResolvedValue('sku-1' as any);
    vi.spyOn(clientDb.customers, 'get').mockResolvedValue({
      id: 'cust-1', wallet_balance: 2, total_debt: 3
    } as any);
    const customerPut = vi.spyOn(clientDb.customers, 'put').mockResolvedValue('cust-1' as any);

    await syncMgr.cacheCatalog([{
      id: 'model-1', name: 'Lavender', item_type: 'SIMPLE',
      skus: [{ id: 'sku-1', code: 'SKU-1', name: 'Lavender', base_uom: 'pc', stock_quantity: 100, retail_price: 10, active: 1 }]
    }], [{
      id: 'cust-1', name: 'Client', type: 'RETAIL', wallet_balance: 100, total_debt: 0
    } as any]);

    expect((skuPut.mock.calls[0][0] as any).stock_quantity).toBe(7);
    expect((customerPut.mock.calls[0][0] as any).wallet_balance).toBe(2);
    expect((customerPut.mock.calls[0][0] as any).total_debt).toBe(3);
  });

  it('does not wipe the local SKU mirror for a pre-v2 flat product payload', async () => {
    const clearSkus = vi.spyOn(clientDb.skus, 'clear').mockResolvedValue(undefined as any);
    const putSkus = vi.spyOn(clientDb.skus, 'put').mockResolvedValue('x' as any);

    await syncMgr.cacheCatalog([{ id: 'prod-01', name: 'Legacy flat product', family_id: 'fam-1' }]);

    expect(clearSkus).not.toHaveBeenCalled();
    expect(putSkus).not.toHaveBeenCalled();
  });

  it('queues a SKU sale and writes stock, wallet, debt and outbox together', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    const sku = {
      id: 'sku-1', model_id: 'model-1', product_name: 'Lavender', code: 'SKU-1',
      name: 'Lavender 1L', variant_label: '1 L', base_uom: 'L', barcode: '619123',
      retail_price: 10, wholesale_price: 8, stock_quantity: 10, min_stock: 1,
      stock_policy: 'ALLOW_NEGATIVE', track_stock: 1, is_sellable: 1, active: 1
    };
    const customer = {
      id: 'cust-1', name: 'Client', type: 'RETAIL', wallet_balance: 10, credit_limit: 100, total_debt: 10
    };
    vi.spyOn(clientDb.skus, 'get').mockResolvedValue(sku as any);
    const skuUpdate = vi.spyOn(clientDb.skus, 'update').mockResolvedValue(1 as any);
    vi.spyOn(clientDb.customers, 'get').mockResolvedValue(customer as any);
    const customerUpdate = vi.spyOn(clientDb.customers, 'update').mockResolvedValue(1 as any);
    const addSpy = vi.spyOn(clientDb.pending_sync_queue, 'add').mockResolvedValue(1 as any);
    vi.spyOn(clientDb.pending_sync_queue, 'count').mockResolvedValue(1);
    vi.spyOn(clientDb.pending_sync_queue, 'filter').mockReturnValue({ count: async () => 0 } as any);

    const tempId = await syncMgr.queueOfflineSale({
      customer_id: 'cust-1',
      receipt_number: 'REC-DEV42-20260101-0001',
      device_id: 'DEV42',
      items: [{ sku_id: 'sku-1', quantity: 2, unit_price: 10 }],
      cash_paid: 5,
      wallet_paid: 2,
      credit_amount: 3,
      total_ttc: 10
    }, 'req-offline-1');

    expect(tempId).toBe('temp_req-offline-1');
    expect(skuUpdate).toHaveBeenCalledWith('sku-1', {
      stock_quantity: 8,
      stock_invoice_quantity: 8,
      stock_libre_quantity: 0
    });
    expect(customerUpdate).toHaveBeenCalledWith('cust-1', { wallet_balance: 8, total_debt: 13 });
    const queued = addSpy.mock.calls[0][0] as any;
    expect(queued.action_type).toBe('SALE');
    expect(queued.payload.receipt_number).toBe('REC-DEV42-20260101-0001');
    expect(queued.payload.total_ttc).toBe(10);
    expect(queued.payload.client_request_id).toBe('req-offline-1');
    expect(queued.payload.items[0]).toMatchObject({
      sku_id: 'sku-1',
      quantity: 2,
      unit_price: 10,
      product_name_snapshot: 'Lavender',
      size_label_snapshot: '1 L',
      barcode_snapshot: '619123'
    });
    expect(syncMgr.getState()).toBe('OFFLINE_PENDING');
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  });

  it('caps overpaid cash to the sale total while keeping the tendered amount', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    vi.spyOn(clientDb.skus, 'get').mockResolvedValue({
      id: 'sku-1', product_name: 'Lavender', code: 'SKU-1', name: 'Lavender', base_uom: 'pc',
      stock_quantity: 10, stock_policy: 'ALLOW_NEGATIVE', track_stock: 1, is_sellable: 1, active: 1
    } as any);
    vi.spyOn(clientDb.skus, 'update').mockResolvedValue(1 as any);
    const addSpy = vi.spyOn(clientDb.pending_sync_queue, 'add').mockResolvedValue(1 as any);
    vi.spyOn(clientDb.pending_sync_queue, 'count').mockResolvedValue(1);
    vi.spyOn(clientDb.pending_sync_queue, 'filter').mockReturnValue({ count: async () => 0 } as any);

    await syncMgr.queueOfflineSale({
      items: [{ sku_id: 'sku-1', quantity: 1, unit_price: 2.2 }],
      cash_paid: 1000,
      cash_tendered: 1000,
      total_ttc: 2.2
    });

    const queued = addSpy.mock.calls[0][0] as any;
    expect(queued.payload.cash_paid).toBe(2.2);
    expect(queued.payload.cash_tendered).toBe(1000);
    expect(queued.payload.change_given).toBe(997.8);
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  });

  it('blocks an offline wallet sale above the cached balance', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    vi.spyOn(clientDb.skus, 'get').mockResolvedValue({
      id: 'sku-1', product_name: 'Lavender', code: 'SKU-1', name: 'Lavender', base_uom: 'L',
      stock_quantity: 10, stock_policy: 'ALLOW_NEGATIVE', track_stock: 1, is_sellable: 1, active: 1
    } as any);
    vi.spyOn(clientDb.customers, 'get').mockResolvedValue({
      id: 'cust-1', name: 'Client', type: 'RETAIL', wallet_balance: 1, credit_limit: 100, total_debt: 0
    } as any);
    const addSpy = vi.spyOn(clientDb.pending_sync_queue, 'add');

    await expect(syncMgr.queueOfflineSale({
      customer_id: 'cust-1',
      items: [{ sku_id: 'sku-1', quantity: 1, unit_price: 10 }],
      wallet_paid: 10,
      total_ttc: 10
    })).rejects.toThrow(/Solde portefeuille insuffisant/);
    expect(addSpy).not.toHaveBeenCalled();
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  });

  it('blocks an offline BLOCK-policy sale when cached stock is insufficient', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    vi.spyOn(clientDb.skus, 'get').mockResolvedValue({
      id: 'sku-1', product_name: 'Lavender', code: 'SKU-1', name: 'Lavender', base_uom: 'L',
      stock_quantity: 1, stock_policy: 'BLOCK', track_stock: 1, is_sellable: 1, active: 1
    } as any);
    const addSpy = vi.spyOn(clientDb.pending_sync_queue, 'add');

    await expect(syncMgr.queueOfflineSale({
      items: [{ sku_id: 'sku-1', quantity: 2, unit_price: 10 }],
      cash_paid: 20,
      total_ttc: 20
    })).rejects.toThrow(/Stock insuffisant hors-ligne/);
    expect(addSpy).not.toHaveBeenCalled();
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  });

  it('deducts pack UoM base quantity offline and keeps the entered quantity', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    vi.spyOn(clientDb.skus, 'get').mockResolvedValue({
      id: 'sku-pack', product_name: 'Javel', code: 'SKU-PACK', name: 'Javel', base_uom: 'pc',
      stock_quantity: 30, stock_policy: 'ALLOW_NEGATIVE', track_stock: 1, is_sellable: 1, active: 1,
      uoms: [{ id: 'uom-12', uom: 'Carton', factor_to_base: 12 }]
    } as any);
    const skuUpdate = vi.spyOn(clientDb.skus, 'update').mockResolvedValue(1 as any);
    const addSpy = vi.spyOn(clientDb.pending_sync_queue, 'add').mockResolvedValue(1 as any);
    vi.spyOn(clientDb.pending_sync_queue, 'count').mockResolvedValue(1);
    vi.spyOn(clientDb.pending_sync_queue, 'filter').mockReturnValue({ count: async () => 0 } as any);

    await syncMgr.queueOfflineSale({
      items: [{ sku_id: 'sku-pack', uom_id: 'uom-12', quantity: 2, unit_price: 26 }],
      cash_paid: 52,
      total_ttc: 52
    });

    expect(skuUpdate).toHaveBeenCalledWith('sku-pack', {
      stock_quantity: 6,
      stock_invoice_quantity: 6,
      stock_libre_quantity: 0
    });
    const queued = addSpy.mock.calls[0][0] as any;
    expect(queued.payload.items[0]).toMatchObject({
      sku_id: 'sku-pack',
      uom_id: 'uom-12',
      quantity: 2,
      qty_base: 24,
      pack_multiplier: 12
    });
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  });

  it('queues a quick-add line without touching stock', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    const skuUpdate = vi.spyOn(clientDb.skus, 'update').mockResolvedValue(1 as any);
    const addSpy = vi.spyOn(clientDb.pending_sync_queue, 'add').mockResolvedValue(1 as any);
    vi.spyOn(clientDb.pending_sync_queue, 'count').mockResolvedValue(1);
    vi.spyOn(clientDb.pending_sync_queue, 'filter').mockReturnValue({ count: async () => 0 } as any);

    await syncMgr.queueOfflineSale({
      items: [{ sku_id: '', is_quick_add: true, quick_add_name: 'Livraison', quantity: 1, unit_price: 7 }],
      cash_paid: 7,
      total_ttc: 7
    });

    expect(skuUpdate).not.toHaveBeenCalled();
    const queued = addSpy.mock.calls[0][0] as any;
    expect(queued.payload.items[0]).toMatchObject({
      is_quick_add: true,
      quick_add_name: 'Livraison',
      qty_base: 0
    });
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  });

  it('carries cheque, traite and transfer tenders into the offline payload', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    vi.spyOn(clientDb.skus, 'get').mockResolvedValue({
      id: 'sku-1', product_name: 'Javel', code: 'SKU-1', name: 'Javel', base_uom: 'pc',
      stock_quantity: 10, stock_policy: 'ALLOW_NEGATIVE', track_stock: 1, is_sellable: 1, active: 1
    } as any);
    vi.spyOn(clientDb.skus, 'update').mockResolvedValue(1 as any);
    const addSpy = vi.spyOn(clientDb.pending_sync_queue, 'add').mockResolvedValue(1 as any);
    vi.spyOn(clientDb.pending_sync_queue, 'count').mockResolvedValue(1);
    vi.spyOn(clientDb.pending_sync_queue, 'filter').mockReturnValue({ count: async () => 0 } as any);
    vi.spyOn(clientDb.customers, 'get').mockResolvedValue({
      id: 'cust-1', name: 'Client', type: 'RETAIL', wallet_balance: 0, credit_limit: 1000, total_debt: 0
    } as any);

    await syncMgr.queueOfflineSale({
      customer_id: 'cust-1',
      items: [{ sku_id: 'sku-1', quantity: 1, unit_price: 100 }],
      check_paid: 40,
      traite_paid: 30,
      transfer_paid: 30,
      check_number: 'CHQ-1',
      check_bank: 'BIAT',
      traite_number: 'TRT-1',
      traite_bank: 'BNA',
      traite_due_date: '2026-12-31',
      transfer_reference: 'VIR-1',
      transfer_bank: 'STB',
      total_ttc: 100
    });

    const queued = addSpy.mock.calls[0][0] as any;
    expect(queued.payload).toMatchObject({
      check_paid: 40,
      traite_paid: 30,
      transfer_paid: 30,
      check_number: 'CHQ-1',
      check_bank: 'BIAT',
      traite_number: 'TRT-1',
      traite_bank: 'BNA',
      traite_due_date: '2026-12-31',
      transfer_reference: 'VIR-1',
      transfer_bank: 'STB'
    });
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  });

  it('restores optimistic stock/wallet when the outbox write fails', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    vi.spyOn(clientDb.skus, 'get').mockResolvedValue({
      id: 'sku-1', product_name: 'Lavender', code: 'SKU-1', name: 'Lavender', base_uom: 'L',
      stock_quantity: 10, stock_policy: 'ALLOW_NEGATIVE', track_stock: 1, is_sellable: 1, active: 1
    } as any);
    vi.spyOn(clientDb.customers, 'get').mockResolvedValue({
      id: 'cust-1', name: 'Client', type: 'RETAIL', wallet_balance: 10, credit_limit: 100, total_debt: 0
    } as any);
    const skuUpdate = vi.spyOn(clientDb.skus, 'update').mockResolvedValue(1 as any);
    const customerUpdate = vi.spyOn(clientDb.customers, 'update').mockResolvedValue(1 as any);
    vi.spyOn(clientDb.pending_sync_queue, 'add').mockRejectedValue(new Error('quota exceeded'));

    await expect(syncMgr.queueOfflineSale({
      customer_id: 'cust-1',
      items: [{ sku_id: 'sku-1', quantity: 2, unit_price: 5 }],
      wallet_paid: 2,
      cash_paid: 8,
      total_ttc: 10
    })).rejects.toThrow('quota exceeded');

    expect(skuUpdate).toHaveBeenLastCalledWith('sku-1', {
      stock_quantity: 10,
      stock_invoice_quantity: 10,
      stock_libre_quantity: 0
    });
    expect(customerUpdate).toHaveBeenLastCalledWith('cust-1', { wallet_balance: 10, total_debt: 0 });
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  });
});

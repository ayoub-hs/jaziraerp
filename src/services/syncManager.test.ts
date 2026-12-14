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

  it('keeps the SKU/customer/tax mirrors, outbox, intents and integrity counters', () => {
    const stores = clientDb.tables.map(table => table.name).sort();
    expect(stores).toEqual([
      'applied_sales',
      'checkout_intent',
      'customers',
      'pending_sync_queue',
      'receipt_counter',
      'skus',
      'sync_meta',
      'tax_catalog'
    ]);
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
        image_url: 'https://cdn.example.test/lavender.jpg',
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
      barcode: '619123',
      image_url: 'https://cdn.example.test/lavender.jpg'
    });
  });

  it('keeps local stock only for SKUs stuck in the outbox and takes server stock for the rest', async () => {
    vi.spyOn(clientDb.pending_sync_queue, 'toArray').mockResolvedValue([{
      queue_id: 1,
      temp_client_id: 'temp_sale-1',
      action_type: 'SALE',
      payload: {
        client_request_id: 'sale-1',
        customer_id: 'cust-1',
        items: [{ sku_id: 'sku-stuck', quantity: 2, qty_base: 2 }]
      },
      created_at: '2026-11-28T10:00:00.000Z'
    }] as any);
    vi.spyOn(clientDb.checkout_intent, 'toArray').mockResolvedValue([] as any);
    vi.spyOn(clientDb.skus, 'bulkGet').mockResolvedValue([
      { id: 'sku-stuck', stock_quantity: 7, stock_invoice_quantity: 4, stock_libre_quantity: 3 },
      { id: 'sku-free', stock_quantity: 5, stock_invoice_quantity: 5, stock_libre_quantity: 0 }
    ] as any);
    const skuBulkPut = vi.spyOn(clientDb.skus, 'bulkPut').mockResolvedValue(undefined as any);
    const skuBulkDelete = vi.spyOn(clientDb.skus, 'bulkDelete').mockResolvedValue(undefined as any);
    vi.spyOn(clientDb.skus, 'toCollection').mockReturnValue({
      count: async () => 2,
      primaryKeys: async () => ['sku-stuck', 'sku-free', 'sku-removed']
    } as any);
    vi.spyOn(clientDb.customers, 'bulkGet').mockResolvedValue([
      { id: 'cust-1', wallet_balance: 2, total_debt: 3 },
      { id: 'cust-2', wallet_balance: 1, total_debt: 1 }
    ] as any);
    const customerBulkPut = vi.spyOn(clientDb.customers, 'bulkPut').mockResolvedValue(undefined as any);
    vi.spyOn(clientDb.customers, 'toCollection').mockReturnValue({
      count: async () => 2,
      primaryKeys: async () => ['cust-1', 'cust-2']
    } as any);
    vi.spyOn(clientDb.customers, 'bulkDelete').mockResolvedValue(undefined as any);

    await syncMgr.cacheCatalog([{
      id: 'model-1',
      name: 'Lavender',
      item_type: 'SIMPLE',
      skus: [
        { id: 'sku-stuck', code: 'SKU-1', name: 'Lavender', base_uom: 'pc', stock_quantity: 100, retail_price: 10, active: 1 },
        { id: 'sku-free', code: 'SKU-2', name: 'Savon', base_uom: 'pc', stock_quantity: 100, retail_price: 5, active: 1 }
      ]
    }], [
      { id: 'cust-1', name: 'Client', type: 'RETAIL', wallet_balance: 100, total_debt: 0 } as any,
      { id: 'cust-2', name: 'Autre', type: 'RETAIL', wallet_balance: 100, total_debt: 0 } as any
    ]);

    const putRows = skuBulkPut.mock.calls[0][0] as any[];
    const stuck = putRows.find(row => row.id === 'sku-stuck');
    const free = putRows.find(row => row.id === 'sku-free');
    expect(stuck).toMatchObject({ stock_quantity: 7, stock_invoice_quantity: 4, stock_libre_quantity: 3 });
    expect(free).toMatchObject({ stock_quantity: 100 });
    // A row absent from the server is removed unless its SKU is stuck.
    expect(skuBulkDelete).toHaveBeenCalledWith(['sku-removed']);

    const customerRows = customerBulkPut.mock.calls[0][0] as any[];
    expect(customerRows.find(row => row.id === 'cust-1')).toMatchObject({ wallet_balance: 2, total_debt: 3 });
    expect(customerRows.find(row => row.id === 'cust-2')).toMatchObject({ wallet_balance: 100, total_debt: 0 });
  });

  it('treats a timed-out UNKNOWN intent stock as stuck while its SKU stays in recovery', async () => {
    vi.spyOn(clientDb.pending_sync_queue, 'toArray').mockResolvedValue([] as any);
    vi.spyOn(clientDb.checkout_intent, 'toArray').mockResolvedValue([{
      client_request_id: 'req-timeout',
      device_id: 'DEV-1',
      receipt_number: 'REC-1',
      document_type: 'TICKET',
      cart_hash: 'x',
      total_due: 10,
      status: 'UNKNOWN',
      not_found_after_timeout: true,
      stock_items: [{ sku_id: 'sku-timeout', qty_base: 1, stock_origin: 'NO_INVOICE' }],
      created_at: '2026-11-28T10:00:00.000Z',
      updated_at: '2026-11-28T10:01:00.000Z'
    }] as any);
    vi.spyOn(clientDb.skus, 'bulkGet').mockResolvedValue([
      { id: 'sku-timeout', stock_quantity: 3, stock_invoice_quantity: 0, stock_libre_quantity: 3 }
    ] as any);
    const skuBulkPut = vi.spyOn(clientDb.skus, 'bulkPut').mockResolvedValue(undefined as any);
    vi.spyOn(clientDb.skus, 'toCollection').mockReturnValue({
      count: async () => 1,
      primaryKeys: async () => ['sku-timeout']
    } as any);
    vi.spyOn(clientDb.skus, 'bulkDelete').mockResolvedValue(undefined as any);

    await syncMgr.cacheCatalog([{
      id: 'model-1',
      name: 'Lavender',
      item_type: 'SIMPLE',
      skus: [{ id: 'sku-timeout', code: 'SKU-1', name: 'Lavender', base_uom: 'pc', stock_quantity: 99, retail_price: 10, active: 1 }]
    }]);

    expect((skuBulkPut.mock.calls[0][0] as any[])[0]).toMatchObject({
      stock_quantity: 3,
      stock_invoice_quantity: 0,
      stock_libre_quantity: 3
    });
  });

  it('does not wipe the local SKU mirror for a pre-v2 flat product payload', async () => {
    const clearSkus = vi.spyOn(clientDb.skus, 'clear').mockResolvedValue(undefined as any);
    const putSkus = vi.spyOn(clientDb.skus, 'put').mockResolvedValue('x' as any);
    const bulkPutSkus = vi.spyOn(clientDb.skus, 'bulkPut').mockResolvedValue(undefined as any);

    await syncMgr.cacheCatalog([{ id: 'prod-01', name: 'Legacy flat product', family_id: 'fam-1' }]);

    expect(clearSkus).not.toHaveBeenCalled();
    expect(putSkus).not.toHaveBeenCalled();
    expect(bulkPutSkus).not.toHaveBeenCalled();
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

  it('applies a completed online sale once and clears the intent after the local patch', async () => {
    let applied: any = undefined;
    vi.spyOn(clientDb.applied_sales, 'get').mockImplementation((async () => applied) as any);
    const appliedPut = vi.spyOn(clientDb.applied_sales, 'put').mockImplementation((async (row: any) => {
      applied = row;
      return row.client_request_id;
    }) as any);
    vi.spyOn(clientDb.skus, 'get').mockResolvedValue({
      id: 'sku-1', track_stock: 1, stock_quantity: 10,
      stock_invoice_quantity: 10, stock_libre_quantity: 0
    } as any);
    const skuUpdate = vi.spyOn(clientDb.skus, 'update').mockResolvedValue(1 as any);
    vi.spyOn(clientDb.customers, 'get').mockResolvedValue({
      id: 'cust-1', wallet_balance: 20, total_debt: 5
    } as any);
    const customerUpdate = vi.spyOn(clientDb.customers, 'update').mockResolvedValue(1 as any);
    vi.spyOn(clientDb.checkout_intent, 'get').mockResolvedValue({
      client_request_id: 'req-1', status: 'IN_FLIGHT'
    } as any);
    const intentPut = vi.spyOn(clientDb.checkout_intent, 'put').mockResolvedValue('req-1' as any);
    const intentDelete = vi.spyOn(clientDb.checkout_intent, 'delete').mockResolvedValue(undefined as any);
    vi.spyOn(clientDb.sync_meta, 'get').mockResolvedValue({ key: 'local_sale_seq', value: 3 } as any);
    const metaPut = vi.spyOn(clientDb.sync_meta, 'put').mockResolvedValue('local_sale_seq' as any);

    const sale = {
      id: 'sale-1',
      sale_id: 'sale-1',
      customer_id: 'cust-1',
      wallet_paid: 3,
      credit_amount: 7,
      items: [{ sku_id: 'sku-1', invoice_qty_base: 2, libre_qty_base: 0, is_quick_add: 0 }]
    };

    const first = await syncMgr.applyCompletedSale(sale, 'req-1');
    const second = await syncMgr.applyCompletedSale(sale, 'req-1');

    expect(first.applied).toBe(true);
    expect(second.applied).toBe(false);
    expect(skuUpdate).toHaveBeenCalledTimes(1);
    expect(skuUpdate).toHaveBeenCalledWith('sku-1', {
      stock_quantity: 8,
      stock_invoice_quantity: 8,
      stock_libre_quantity: 0
    });
    expect(customerUpdate).toHaveBeenCalledTimes(1);
    expect(customerUpdate).toHaveBeenCalledWith('cust-1', { wallet_balance: 17, total_debt: 12 });
    expect(appliedPut).toHaveBeenCalledTimes(1);
    expect(intentPut).toHaveBeenCalledWith(expect.objectContaining({ status: 'COMPLETED' }));
    expect(intentDelete).toHaveBeenCalledWith('req-1');
    expect(metaPut).toHaveBeenCalledWith(expect.objectContaining({ key: 'local_sale_seq' }));
  });

  it('writes a 5k catalogue with one bulk put, not per-row awaits', async () => {
    vi.spyOn(clientDb.pending_sync_queue, 'toArray').mockResolvedValue([] as any);
    vi.spyOn(clientDb.checkout_intent, 'toArray').mockResolvedValue([] as any);
    vi.spyOn(clientDb.skus, 'bulkGet').mockResolvedValue([] as any);
    const bulkPut = vi.spyOn(clientDb.skus, 'bulkPut').mockResolvedValue(undefined as any);
    const put = vi.spyOn(clientDb.skus, 'put').mockResolvedValue('x' as any);
    vi.spyOn(clientDb.skus, 'toCollection').mockReturnValue({ count: async () => 0, primaryKeys: async () => [] } as any);
    vi.spyOn(clientDb.skus, 'bulkDelete').mockResolvedValue(undefined as any);

    const models = [{
      id: 'model-bulk',
      name: 'Bulk',
      item_type: 'SIMPLE',
      skus: Array.from({ length: 5000 }, (_, index) => ({
        id: `bulk-sku-${index}`,
        code: `BULK-${index}`,
        name: `Bulk ${index}`,
        base_uom: 'pc',
        retail_price: 1,
        stock_quantity: 100,
        active: 1
      }))
    }];

    await syncMgr.cacheCatalog(models);

    expect(bulkPut).toHaveBeenCalledTimes(1);
    expect((bulkPut.mock.calls[0][0] as any[]).length).toBe(5000);
    expect(put).not.toHaveBeenCalled();
  });

  it('applies catalogue fields only after failed reconciliations, preserving local stock', async () => {
    vi.spyOn(clientDb.skus, 'bulkGet').mockResolvedValue([
      { id: 'sku-existing', stock_quantity: 3, stock_invoice_quantity: 0, stock_libre_quantity: 3 }
    ] as any);
    const bulkPut = vi.spyOn(clientDb.skus, 'bulkPut').mockResolvedValue(undefined as any);
    vi.spyOn(clientDb.sync_meta, 'get').mockResolvedValue(undefined as any);
    vi.spyOn(clientDb.sync_meta, 'put').mockResolvedValue('catalog_rev' as any);

    await syncMgr.applyCatalogueOnly([{
      id: 'model-1',
      name: 'Nouveau nom',
      item_type: 'SIMPLE',
      skus: [
        {
          id: 'sku-existing',
          code: 'SKU-1',
          name: 'Nouveau nom SKU',
          base_uom: 'pc',
          retail_price: 99,
          stock_quantity: 500,
          active: 1
        },
        {
          id: 'sku-new',
          code: 'SKU-2',
          name: 'Nouveau SKU',
          base_uom: 'pc',
          retail_price: 5,
          stock_quantity: 7,
          active: 1
        }
      ]
    }]);

    const rows = bulkPut.mock.calls[0][0] as any[];
    expect(rows.find(row => row.id === 'sku-existing')).toMatchObject({
      name: 'Nouveau nom SKU',
      retail_price: 99,
      stock_quantity: 3,
      stock_invoice_quantity: 0,
      stock_libre_quantity: 3
    });
    // A genuinely new SKU has no local stock to preserve.
    expect(rows.find(row => row.id === 'sku-new')).toMatchObject({ stock_quantity: 7 });
  });

  it('skips the bulk write when the server snapshot is unchanged', async () => {
    const models = [{
      id: 'model-same',
      name: 'Same',
      item_type: 'SIMPLE',
      skus: [{
        id: 'sku-same',
        code: 'SAME-1',
        name: 'Same',
        base_uom: 'pc',
        retail_price: 10,
        wholesale_price: 8,
        stock_quantity: 12,
        min_stock: 0,
        stock_policy: 'ALLOW_NEGATIVE',
        track_stock: 1,
        is_sellable: 1,
        active: 1,
        uoms: [],
        barcodes: []
      }]
    }];
    const existing = flattenCatalogForOffline(models);
    vi.spyOn(clientDb.pending_sync_queue, 'toArray').mockResolvedValue([] as any);
    vi.spyOn(clientDb.checkout_intent, 'toArray').mockResolvedValue([] as any);
    vi.spyOn(clientDb.skus, 'bulkGet').mockResolvedValue(existing as any);
    vi.spyOn(clientDb.skus, 'toCollection').mockReturnValue({
      count: async () => 1,
      primaryKeys: async () => ['sku-same']
    } as any);
    const bulkPut = vi.spyOn(clientDb.skus, 'bulkPut').mockResolvedValue(undefined as any);
    const bulkDelete = vi.spyOn(clientDb.skus, 'bulkDelete').mockResolvedValue(undefined as any);

    await syncMgr.cacheCatalog(models);

    expect(bulkPut).not.toHaveBeenCalled();
    expect(bulkDelete).not.toHaveBeenCalled();
  });

  it('bumps flush_generation after the server reconciles the outbox', async () => {
    const mockItems = [
      { queue_id: 1, temp_client_id: 't-reconciled', action_type: 'CONTAINER_TRANSACTION', payload: {}, created_at: 'now' }
    ];
    vi.spyOn(clientDb.pending_sync_queue, 'toArray').mockResolvedValue(mockItems as any);
    vi.spyOn(clientDb.pending_sync_queue, 'bulkDelete').mockResolvedValue(undefined as any);
    vi.spyOn(syncMgr, 'getPendingCount').mockResolvedValue(0);
    vi.spyOn(clientDb.sync_meta, 'get').mockResolvedValue({ key: 'flush_generation', value: 2 } as any);
    const metaPut = vi.spyOn(clientDb.sync_meta, 'put').mockResolvedValue('flush_generation' as any);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        reconciled: [{ temp_client_id: 't-reconciled', status: 'SYNCED' }],
        failed: []
      })
    }));

    await syncMgr.flushSyncQueue();

    expect(metaPut).toHaveBeenCalledWith(expect.objectContaining({ key: 'flush_generation', value: 3 }));
  });

  // --- T37: correcting a rejected offline sale ---

  function reviewSaleItem(overrides: Record<string, any> = {}) {
    return {
      queue_id: 9,
      temp_client_id: 't-original',
      action_type: 'SALE',
      needs_review: true,
      error: 'INSUFFICIENT_WALLET',
      created_at: '2026-12-01T10:00:00.000Z',
      payload: {
        ...{
          temp_client_id: 't-original',
          client_request_id: 'req-original',
          date: '2026-12-01T10:00:00.000Z',
          receipt_number: 'REC-DEV-0001',
          items: [{ sku_id: 'sku-1', quantity: 2, unit_price: 10, qty_base: 2, tax_profile_id: 'tax-1' }],
          cash_paid: 20,
          cash_tendered: 20,
          total_ttc: 20,
          total_discount: 0,
          tax_snapshot: { total_ttc: 20, lines: [{}] }
        },
        ...overrides
      }
    } as any;
  }

  function stubCorrectionInfra(item: any) {
    vi.spyOn(clientDb.pending_sync_queue, 'where').mockReturnValue({
      equals: () => ({ first: async () => item })
    } as any);
    const updateSpy = vi.spyOn(clientDb.pending_sync_queue, 'update').mockResolvedValue(1 as any);
    const deleteSpy = vi.spyOn(clientDb.pending_sync_queue, 'delete').mockResolvedValue(undefined as any);
    const restoreSpy = vi.spyOn(syncMgr, 'restoreQueuedSale').mockResolvedValue(undefined as any);
    const queueSpy = vi.spyOn(syncMgr, 'queueOfflineSale').mockResolvedValue('temp_corrected' as any);
    vi.spyOn(syncMgr, 'getCachedTaxCatalog').mockResolvedValue({
      key: 'catalog',
      default_sale_tax_profile_id: 'tax-1',
      cached_at: '2026-12-01T00:00:00.000Z',
      profiles: [{
        id: 'tax-1', code: 'TVA19', label: 'TVA 19 %', applies_to: 'SALE' as const, active: 1,
        components: [{ kind: 'VAT' as const, code: 'TVA', rate: 19, calc_type: 'PERCENT' as const, price_includes: 1, base: 'LINE_GROSS' as const, active: 1 }]
      }]
    } as any);
    vi.spyOn(syncMgr, 'flushSyncQueue').mockResolvedValue({ processed: 0 } as any);
    vi.spyOn(syncMgr, 'getPendingCount').mockResolvedValue(0);
    vi.spyOn(syncMgr, 'getReviewCount').mockResolvedValue(0);
    return { updateSpy, deleteSpy, restoreSpy, queueSpy };
  }

  const correctionInput = () => ({
    items: [{ sku_id: 'sku-1', quantity: 1, unit_price: 10, qty_base: 1, tax_profile_id: 'tax-1' }],
    cash_paid: 10,
    cash_tendered: 10,
    card_paid: 0,
    check_paid: 0,
    traite_paid: 0,
    transfer_paid: 0,
    wallet_paid: 0,
    credit_amount: 0
  });

  it('correctReviewSale audits on the server first, restores once, queues a linked correction and keeps the original', async () => {
    const item = reviewSaleItem();
    const { updateSpy, deleteSpy, restoreSpy, queueSpy } = stubCorrectionInfra(item);
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true }) });
    vi.stubGlobal('fetch', fetchSpy);

    const newTempId = await syncMgr.correctReviewSale('t-original', correctionInput());

    expect(newTempId).toBe('temp_corrected');
    // Server first (audit + grant gate), exactly like voidReviewItem.
    expect(fetchSpy.mock.calls[0][0]).toContain('/api/sync/review/correct');
    const body = JSON.parse(fetchSpy.mock.calls[0][1].body);
    expect(body.temp_client_id).toBe('t-original');
    expect(body.original_error).toBe('INSUFFICIENT_WALLET');
    expect(typeof body.new_client_request_id).toBe('string');

    // Original effects restored exactly once, before the corrected queue write.
    expect(restoreSpy).toHaveBeenCalledTimes(1);
    expect(restoreSpy.mock.invocationCallOrder[0]).toBeLessThan(queueSpy.mock.invocationCallOrder[0]);

    // Corrected sale is a new linked record keeping the original date/receipt.
    const queuedPayload = queueSpy.mock.calls[0][0];
    expect(queuedPayload.corrects_temp_client_id).toBe('t-original');
    expect(queuedPayload.date).toBe('2026-12-01T10:00:00.000Z');
    expect(queuedPayload.receipt_number).toBe('REC-DEV-0001');
    expect(queuedPayload.items).toHaveLength(1);
    expect(queuedPayload.client_request_id).toBe(body.new_client_request_id);

    // The original row is kept and marked superseded, never deleted.
    expect(deleteSpy).not.toHaveBeenCalledWith(9);
    expect(updateSpy).toHaveBeenCalledWith(9, expect.objectContaining({
      needs_review: false,
      superseded_by: 'temp_corrected'
    }));
  });

  it('correctReviewSale rebuilds the tax snapshot when lines change', async () => {
    stubCorrectionInfra(reviewSaleItem());
    vi.spyOn(syncMgr, 'getCachedTaxCatalog').mockResolvedValue({
      key: 'catalog',
      default_sale_tax_profile_id: 'tax-1',
      cached_at: '2026-12-01T00:00:00.000Z',
      profiles: [{
        id: 'tax-1', code: 'TVA19', label: 'TVA 19 %', applies_to: 'SALE' as const, active: 1,
        components: [{ kind: 'VAT' as const, code: 'TVA', rate: 19, calc_type: 'PERCENT' as const, price_includes: 1, base: 'LINE_GROSS' as const, active: 1 }]
      }]
    } as any);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true }) }));

    const queueSpy = vi.spyOn(syncMgr, 'queueOfflineSale');
    await syncMgr.correctReviewSale('t-original', correctionInput());
    const queuedPayload = queueSpy.mock.calls[0][0] as any;
    expect(queuedPayload.total_ttc).toBe(10);
    expect(queuedPayload.tax_snapshot.total_ttc).toBe(10);
  });

  it('correctReviewSale does not restore twice when the original was already restored', async () => {
    const item = reviewSaleItem();
    item.restored_at = '2026-12-02T00:00:00.000Z';
    const { restoreSpy } = stubCorrectionInfra(item);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true }) }));

    await syncMgr.correctReviewSale('t-original', correctionInput());
    expect(restoreSpy).not.toHaveBeenCalled();
  });

  it('correctReviewSale obtains a manager grant after APPROVAL_REQUIRED before retrying', async () => {
    stubCorrectionInfra(reviewSaleItem());
    let correctCalls = 0;
    const fetchSpy = vi.fn(async (input: any, init?: any) => {
      const url = String(input);
      if (url.includes('/api/auth/approve')) {
        return { ok: true, json: async () => ({ approval_token: 'a'.repeat(64), approver_name: 'Responsable', approver_role: 'MANAGER' }) } as any;
      }
      if (url.includes('/api/sync/review/correct')) {
        correctCalls += 1;
        if (correctCalls === 1) {
          return { ok: false, status: 403, json: async () => ({ error: 'Cette correction requiert l’approbation…', code: 'APPROVAL_REQUIRED', entity_hash: 'hash-123' }) } as any;
        }
        const body = JSON.parse(init.body);
        expect(body.approval_token).toBe('a'.repeat(64));
        return { ok: true, json: async () => ({ success: true }) } as any;
      }
      return { ok: true, json: async () => ({}) } as any;
    });
    vi.stubGlobal('fetch', fetchSpy);

    await syncMgr.correctReviewSale('t-original', correctionInput(), { approvalPin: '2468' });

    expect(correctCalls).toBe(2);
    const approveCall = fetchSpy.mock.calls.find(([url]) => String(url).includes('/api/auth/approve'));
    expect(approveCall).toBeTruthy();
    const approveBody = JSON.parse((approveCall as any)[1].body);
    expect(approveBody.scope).toBe('OFFLINE_SALE_CORRECTION');
    expect(approveBody.entity_hash).toBe('hash-123');
  });
});

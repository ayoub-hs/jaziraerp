import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { SyncManager, allocateLocalStockOrigin, flattenCatalogForOffline, type OfflineSaleInput } from './syncManager.js';
import { clientDb, type LocalSku } from '../db/clientDb.js';

function localSku(overrides: Partial<LocalSku> = {}): LocalSku {
  return {
    id: 'sku-offline',
    model_id: 'model-offline',
    product_name: 'Article hors-ligne',
    code: 'OFF-1',
    name: 'Article hors-ligne',
    variant_label: null,
    base_uom: 'pc',
    retail_price: 10,
    wholesale_price: 10,
    stock_quantity: 15,
    stock_invoice_quantity: 10,
    stock_libre_quantity: 5,
    min_stock: 0,
    stock_policy: 'ALLOW_NEGATIVE',
    track_stock: 1,
    is_sellable: 1,
    tax_profile_id: null,
    container_type_id: null,
    active: 1,
    uoms: [{ id: 'uom-offline', uom: 'pc', factor_to_base: 1, use_for_sale: 1 }],
    barcodes: [],
    ...overrides
  };
}

function payload(overrides: Partial<OfflineSaleInput> = {}): OfflineSaleInput {
  return {
    session_id: null,
    date: new Date().toISOString(),
    items: [{
      sku_id: 'sku-offline',
      uom_id: 'uom-offline',
      quantity: 8,
      unit_price: 10,
      qty_base: 8,
      stock_origin: 'NO_INVOICE'
    }],
    cash_paid: 80,
    cash_tendered: 80,
    document_type: 'TICKET',
    fiscal_origin_mode: 'ENABLED',
    comptoir_stock_priority: 'NO_INVOICE',
    ...overrides
  };
}

describe('offline stock origin', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('allocates the preferred pool first and the remainder to the other pool', () => {
    const sku = localSku();
    expect(allocateLocalStockOrigin(sku, 8, 'NO_INVOICE', 'ENABLED')).toEqual({ invoice: 3, libre: 5 });
    expect(allocateLocalStockOrigin(sku, 8, 'INVOICE', 'ENABLED')).toEqual({ invoice: 8, libre: 0 });
    expect(allocateLocalStockOrigin(sku, 8, 'NO_INVOICE', 'LEGACY')).toEqual({ invoice: 8, libre: 0 });
  });

  it('mirrors both pools from the catalogue and preserves the optimistic split', () => {
    const rows = flattenCatalogForOffline([{
      id: 'model-offline',
      name: 'Article hors-ligne',
      item_type: 'SIMPLE',
      skus: [{
        id: 'sku-offline',
        code: 'OFF-1',
        name: 'Article hors-ligne',
        base_uom: 'pc',
        retail_price: 10,
        wholesale_price: 10,
        stock_quantity: 15,
        stock_invoice_quantity: 10,
        stock_libre_quantity: 5,
        min_stock: 0,
        stock_policy: 'ALLOW_NEGATIVE',
        track_stock: 1,
        is_sellable: 1,
        active: 1,
        uoms: [{ id: 'uom-offline', uom: 'pc', factor_to_base: 1, use_for_sale: 1 }],
        barcodes: []
      }]
    }]);
    expect(rows[0]).toMatchObject({
      stock_quantity: 15,
      stock_invoice_quantity: 10,
      stock_libre_quantity: 5
    });
  });

  it('queues a ticket with the local split and deducts both pools in one outbox write', async () => {
    const syncMgr = new SyncManager();
    const sku = localSku();
    vi.spyOn(clientDb.skus, 'get').mockResolvedValue(sku);
    const updates: Array<{ id: string; value: any }> = [];
    vi.spyOn(clientDb.skus, 'update').mockImplementation((async (id: any, value: any) => {
      updates.push({ id: String(id), value });
      return 1;
    }) as any);
    let queued: any = null;
    vi.spyOn(clientDb.pending_sync_queue, 'add').mockImplementation((async (row: any) => {
      queued = row;
      return 1;
    }) as any);

    const tempId = await syncMgr.queueOfflineSale(payload(), 'offline-origin-1');
    expect(tempId).toMatch(/^temp_/);
    expect(updates[0]).toEqual({
      id: 'sku-offline',
      value: {
        stock_quantity: 7,
        stock_invoice_quantity: 7,
        stock_libre_quantity: 0
      }
    });
    expect(queued.payload.items[0]).toMatchObject({
      stock_origin: 'NO_INVOICE',
      stock_invoice_qty_base: 3,
      stock_libre_qty_base: 5
    });
    expect(queued.payload.fiscal_origin_mode).toBe('ENABLED');
  });

  it('refuses to queue a vente facturée offline', async () => {
    const syncMgr = new SyncManager();
    vi.spyOn(clientDb.skus, 'get').mockResolvedValue(localSku());
    await expect(
      syncMgr.queueOfflineSale(payload({ document_type: 'FACTURE' }), 'offline-facture-1')
    ).rejects.toThrow(/vente facturée/i);
  });
});

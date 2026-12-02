import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { businessDateISO } from '../utils/businessDate.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { getSkuOriginStock, recordStockMove } from '../services/stockLedgerService.js';

const TODAY = businessDateISO();

function seed(options: { invoiceQty?: number; libreQty?: number } = {}) {
  const db = resetTestDb();
  db.prepare(`
    INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
    VALUES ('ses-split', 'SES-SPLIT', 'Countertop', ?, 0, 0, 'OPEN')
  `).run(new Date().toISOString());
  seedSku(db, {
    skuId: 'sku-split',
    productName: 'Article split',
    retailPrice: 10,
    wholesalePrice: 10,
    stockQty: options.invoiceQty ?? 10,
    stockCost: 4,
    stockOrigin: 'INVOICE'
  });
  if ((options.libreQty ?? 0) > 0) {
    recordStockMove(db, {
      skuId: 'sku-split',
      qtyBase: options.libreQty!,
      unitCost: 2,
      moveType: 'OPENING',
      sourceType: 'TEST',
      stockOrigin: 'NO_INVOICE',
      idempotencyKey: 'test-libre-opening'
    });
  }
  db.prepare("INSERT INTO settings (key, value) VALUES ('fiscal_origin_mode', 'ENABLED') ON CONFLICT(key) DO UPDATE SET value = 'ENABLED'").run();
  db.prepare("INSERT INTO settings (key, value) VALUES ('comptoir_stock_priority', 'LIBRE') ON CONFLICT(key) DO UPDATE SET value = 'LIBRE'").run();
  return db;
}

async function sell(quantity: number, extra: Record<string, any> = {}) {
  return request(app).post('/api/sales').send({
    session_id: 'ses-split',
    date: new Date().toISOString(),
    items: [{ sku_id: 'sku-split', quantity, unit_price: 10, ...extra }],
    cash_paid: quantity * 10,
    cash_tendered: quantity * 10
  });
}

describe('vente comptoir — stock libre first, then stock facturé à facturer', () => {
  beforeEach(() => {
    seed({ invoiceQty: 10, libreQty: 10 });
  });

  it('consumes stock libre first and keeps the exact split on the sale line', async () => {
    const res = await sell(4);
    expect(res.status).toBe(201);
    const item = res.body.items[0];
    expect(item.invoice_qty).toBe(0);
    expect(item.libre_qty).toBe(4);
    expect(item.invoiced_qty).toBe(0);
    expect(item.libre_qty_base).toBe(4);
    expect(res.body.document_type).toBe('TICKET');

    const db = getDb();
    expect(getSkuOriginStock(db, 'sku-split', 'NO_INVOICE')).toBe(6);
    expect(getSkuOriginStock(db, 'sku-split', 'INVOICE')).toBe(10);
  });

  it('ignores a legacy per-line stock_origin and still consumes stock libre first', async () => {
    const res = await sell(3, { stock_origin: 'INVOICE' });
    expect(res.status).toBe(201);
    const item = res.body.items[0];
    expect(item.invoice_qty).toBe(0);
    expect(item.libre_qty).toBe(3);
    expect(getSkuOriginStock(getDb(), 'sku-split', 'INVOICE')).toBe(10);
    expect(getSkuOriginStock(getDb(), 'sku-split', 'NO_INVOICE')).toBe(7);
  });

  it('auto-splits to stock facturé when the preferred stock libre is insufficient', async () => {
    const db = seed({ invoiceQty: 10, libreQty: 2 });
    const res = await sell(5);
    expect(res.status).toBe(201);
    const item = res.body.items[0];
    expect(item.libre_qty).toBe(2);
    expect(item.invoice_qty).toBe(3);
    expect(item.libre_qty_base).toBe(2);
    expect(item.invoice_qty_base).toBe(3);
    expect(getSkuOriginStock(db, 'sku-split', 'NO_INVOICE')).toBe(0);
    expect(getSkuOriginStock(db, 'sku-split', 'INVOICE')).toBe(7);
  });

  it('ignores the deprecated FACTURE priority: stock libre always comes first', async () => {
    const db = seed({ invoiceQty: 4, libreQty: 10 });
    db.prepare("UPDATE settings SET value = 'FACTURE' WHERE key = 'comptoir_stock_priority'").run();
    const res = await sell(6);
    expect(res.status).toBe(201);
    const item = res.body.items[0];
    expect(item.invoice_qty).toBe(0);
    expect(item.libre_qty).toBe(6);
    expect(getSkuOriginStock(db, 'sku-split', 'INVOICE')).toBe(4);
    expect(getSkuOriginStock(db, 'sku-split', 'NO_INVOICE')).toBe(4);
  });

  it('freezes the split committed by an offline device on sync', async () => {
    const db = seed({ invoiceQty: 10, libreQty: 10 });
    const flush = await request(app).post('/api/sync/flush').send({
      operations: [{
        temp_client_id: 'temp_frozen_split_1',
        action_type: 'SALE',
        payload: {
          date: new Date().toISOString(),
          device_id: 'DEV-FREEZE',
          client_request_id: 'freeze-split-1',
          cash_paid: 40,
          cash_tendered: 40,
          total_ttc: 40,
          items: [{
            sku_id: 'sku-split',
            quantity: 4,
            unit_price: 10,
            qty_base: 4,
            stock_invoice_qty_base: 4,
            stock_libre_qty_base: 0
          }]
        }
      }]
    });
    expect(flush.status).toBe(200);
    expect(flush.body.failed).toEqual([]);

    const item: any = db.prepare("SELECT invoice_qty, libre_qty, invoice_qty_base, libre_qty_base FROM sale_items WHERE sku_id = 'sku-split'").get();
    expect(item).toMatchObject({ invoice_qty: 4, libre_qty: 0, invoice_qty_base: 4, libre_qty_base: 0 });
    expect(getSkuOriginStock(db, 'sku-split', 'INVOICE')).toBe(6);
    expect(getSkuOriginStock(db, 'sku-split', 'NO_INVOICE')).toBe(10);
  });

  it('keeps the legacy single-pool behaviour while fiscal_origin_mode is LEGACY', async () => {
    const db = seed({ invoiceQty: 10, libreQty: 10 });
    db.prepare("UPDATE settings SET value = 'LEGACY' WHERE key = 'fiscal_origin_mode'").run();
    const res = await sell(4);
    expect(res.status).toBe(201);
    const item = res.body.items[0];
    expect(item.invoice_qty).toBe(4);
    expect(item.libre_qty).toBe(0);
    expect(getSkuOriginStock(db, 'sku-split', 'INVOICE')).toBe(6);
    expect(getSkuOriginStock(db, 'sku-split', 'NO_INVOICE')).toBe(10);
  });
});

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

describe('vente comptoir — stock libre first and per-line toggle', () => {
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

  it('honours the per-line stock facturé toggle', async () => {
    const res = await sell(3, { stock_origin: 'INVOICE' });
    expect(res.status).toBe(201);
    const item = res.body.items[0];
    expect(item.invoice_qty).toBe(3);
    expect(item.libre_qty).toBe(0);
    expect(getSkuOriginStock(getDb(), 'sku-split', 'INVOICE')).toBe(7);
    expect(getSkuOriginStock(getDb(), 'sku-split', 'NO_INVOICE')).toBe(10);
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

  it('uses the configured FAC TURE priority when LIBRE is not preferred', async () => {
    const db = seed({ invoiceQty: 4, libreQty: 10 });
    db.prepare("UPDATE settings SET value = 'FACTURE' WHERE key = 'comptoir_stock_priority'").run();
    const res = await sell(6);
    expect(res.status).toBe(201);
    const item = res.body.items[0];
    expect(item.invoice_qty).toBe(4);
    expect(item.libre_qty).toBe(2);
    expect(getSkuOriginStock(db, 'sku-split', 'INVOICE')).toBe(0);
    expect(getSkuOriginStock(db, 'sku-split', 'NO_INVOICE')).toBe(8);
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

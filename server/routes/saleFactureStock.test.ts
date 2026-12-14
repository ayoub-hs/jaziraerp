import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { getSkuOriginStock, recordStockMove } from '../services/stockLedgerService.js';

function seed(options: { invoiceQty?: number; libreQty?: number } = {}) {
  const db = resetTestDb();
  db.prepare(`
    INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
    VALUES ('ses-facture', 'SES-FACTURE', 'Countertop', ?, 0, 0, 'OPEN')
  `).run(new Date().toISOString());
  seedSku(db, {
    skuId: 'sku-facture',
    productName: 'Article facturé',
    retailPrice: 10,
    wholesalePrice: 10,
    stockQty: options.invoiceQty ?? 10,
    stockCost: 4,
    stockOrigin: 'INVOICE'
  });
  if ((options.libreQty ?? 0) > 0) {
    recordStockMove(db, {
      skuId: 'sku-facture',
      qtyBase: options.libreQty!,
      unitCost: 2,
      moveType: 'OPENING',
      sourceType: 'TEST',
      stockOrigin: 'NO_INVOICE',
      idempotencyKey: 'test-facture-libre'
    });
  }
  return db;
}

async function sellFacture(quantity: number) {
  return request(app).post('/api/sales').send({
    session_id: 'ses-facture',
    date: new Date().toISOString(),
    document_type: 'FACTURE',
    items: [{ sku_id: 'sku-facture', quantity, unit_price: 10 }],
    // T10: tender the flat 1.000 timbre on top of the TTC total.
    cash_paid: quantity * 10 + 1,
    cash_tendered: quantity * 10 + 1
  });
}

describe('vente facturée — stock facturé only', () => {
  beforeEach(() => {
    seed({ invoiceQty: 5, libreQty: 50 });
  });

  it('rejects a vente facturée that would consume stock libre', async () => {
    const res = await sellFacture(6);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('STOCK_FACTURE_INSUFFICIENT');
    expect(res.body.available).toBe(5);
    expect(getSkuOriginStock(getDb(), 'sku-facture', 'NO_INVOICE')).toBe(50);
    expect(getSkuOriginStock(getDb(), 'sku-facture', 'INVOICE')).toBe(5);
  });

  it('accepts a vente facturée covered by stock facturé and marks the line invoiced', async () => {
    const res = await sellFacture(4);
    expect(res.status).toBe(201);
    expect(res.body.document_type).toBe('FACTURE');
    const item = res.body.items[0];
    expect(item.invoice_qty).toBe(4);
    expect(item.libre_qty).toBe(0);
    expect(item.invoiced_qty).toBe(4);
    expect(getSkuOriginStock(getDb(), 'sku-facture', 'INVOICE')).toBe(1);
    expect(getSkuOriginStock(getDb(), 'sku-facture', 'NO_INVOICE')).toBe(50);
  });

  it('refuses a facture replayed from the offline queue', async () => {
    const res = await request(app).post('/api/sync/flush').send({
      operations: [{
        temp_client_id: 'temp-facture-1',
        action_type: 'SALE',
        payload: {
          session_id: 'ses-facture',
          date: new Date().toISOString(),
          document_type: 'FACTURE',
          items: [{ sku_id: 'sku-facture', quantity: 1, unit_price: 10 }],
          cash_paid: 10
        }
      }]
    });
    expect(res.status).toBe(200);
    expect(res.body.failed[0]).toMatchObject({ reason: 'FACTURE_ONLINE_ONLY', code: 'FACTURE_ONLINE_ONLY' });
    expect(getSkuOriginStock(getDb(), 'sku-facture', 'INVOICE')).toBe(5);
  });

  it('refuses a facture of a pack/production line instead of silently mixing origins', async () => {
    const db = seed({ invoiceQty: 10, libreQty: 0 });
    seedSku(db, {
      skuId: 'sku-bundle-facture',
      productName: 'Pack facture',
      itemType: 'BUNDLE',
      retailPrice: 10,
      stockQty: 0
    });
    const res = await request(app).post('/api/sales').send({
      session_id: 'ses-facture',
      date: new Date().toISOString(),
      document_type: 'FACTURE',
      items: [{ sku_id: 'sku-bundle-facture', quantity: 1, unit_price: 10 }],
      cash_paid: 11
    });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('BUNDLE_ORIGIN_UNSUPPORTED');
  });

  it('refuses a facture of a BOM-produced SKU', async () => {
    const db = seed({ invoiceQty: 10, libreQty: 0 });
    seedSku(db, {
      skuId: 'sku-produced-facture',
      productName: 'Produit fabriqué facture',
      retailPrice: 10,
      stockQty: 1
    });
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO boms (id, output_sku_id, output_qty, version, active, created_at, updated_at)
      VALUES ('bom-facture', 'sku-produced-facture', 1, 1, 1, ?, ?)
    `).run(now, now);
    const res = await request(app).post('/api/sales').send({
      session_id: 'ses-facture',
      date: new Date().toISOString(),
      document_type: 'FACTURE',
      items: [{ sku_id: 'sku-produced-facture', quantity: 1, unit_price: 10 }],
      cash_paid: 11
    });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('BUNDLE_ORIGIN_UNSUPPORTED');
  });
});

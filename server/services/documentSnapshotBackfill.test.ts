import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { backfillDocumentSnapshots } from './documentSnapshotBackfill.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';

describe('document snapshot backfill', () => {
  beforeEach(() => {
    resetTestDb();
    const db = getDb();
    const now = new Date().toISOString();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('shop_name', 'Boutique Backfill')").run();
    db.prepare(`
      INSERT INTO customers (id, name, matricule_fiscal, address, phone, type, wallet_balance, created_at, updated_at)
      VALUES ('cust-backfill', 'Client Backfill', 'MF-BACK', 'Rue Backfill', '123', 'RETAIL', 0, ?, ?)
    `).run(now, now);
    seedSku(db, {
      skuId: 'prod-backfill',
      productName: 'Produit Backfill',
      variantLabel: '1L',
      stockQty: 10,
      stockCost: 5,
      retailPrice: 10,
      wholesalePrice: 8,
      barcodes: [{ barcode: '619000999001', isPrimary: true }]
    });
    db.prepare(`
      INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, status)
      VALUES ('ses-backfill', 'SES-BACK', 'Countertop', ?, 0, 'OPEN')
    `).run(now);
  });

  it('is dry-run by default and marks applied rows BACKFILL_CURRENT', async () => {
    const saleRes = await request(app).post('/api/sales').send({
      session_id: 'ses-backfill',
      customer_id: 'cust-backfill',
      items: [{ sku_id: 'prod-backfill', quantity: 1, unit_price: 10 }],
      cash_paid: 10,
      cash_tendered: 10
    });
    expect(saleRes.status).toBe(201);

    getDb().prepare(`
      UPDATE sales SET customer_name_snapshot = NULL, shop_name_snapshot = NULL,
        snapshot_source = NULL WHERE id = ?
    `).run(saleRes.body.id);
    getDb().prepare(`
      UPDATE sale_items SET product_name_snapshot = NULL, size_label_snapshot = NULL, barcode_snapshot = NULL
      WHERE sale_id = ?
    `).run(saleRes.body.id);

    const dry = backfillDocumentSnapshots(getDb(), false);
    expect(dry).toMatchObject({ applied: false, sales: 1, items: 1 });
    const before: any = getDb().prepare('SELECT snapshot_source, customer_name_snapshot FROM sales WHERE id = ?').get(saleRes.body.id);
    expect(before.snapshot_source).toBeNull();

    const applied = backfillDocumentSnapshots(getDb(), true);
    expect(applied).toMatchObject({ applied: true, sales: 1, items: 1 });
    const sale: any = getDb().prepare('SELECT snapshot_source, customer_name_snapshot, shop_name_snapshot FROM sales WHERE id = ?').get(saleRes.body.id);
    expect(sale.snapshot_source).toBe('BACKFILL_CURRENT');
    expect(sale.customer_name_snapshot).toBe('Client Backfill');
    expect(sale.shop_name_snapshot).toBe('Boutique Backfill');

    const item: any = getDb().prepare('SELECT product_name_snapshot, size_label_snapshot FROM sale_items WHERE sale_id = ?').get(saleRes.body.id);
    expect(item.product_name_snapshot).toBe('Produit Backfill');
    expect(item.size_label_snapshot).toBe('1L');

    expect(backfillDocumentSnapshots(getDb(), true)).toMatchObject({ sales: 0, items: 0 });
  });
});

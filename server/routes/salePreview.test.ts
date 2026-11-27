import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, getDb, resetTestDb } from '../../tests/testApp.js';
import { seedSku, skuStock } from '../../tests/fixtures/catalogV2.js';
import { recordStockMove } from '../services/stockLedgerService.js';

function seed(invoiceQty = 5, libreQty = 20) {
  seedSku(getDb(), {
    skuId: 'prod-origin',
    productName: 'Produit Origine',
    variantLabel: '1 L',
    retailPrice: 10,
    wholesalePrice: 10,
    stockQty: invoiceQty,
    stockCost: 4,
    stockOrigin: 'INVOICE',
    barcodes: [{ barcode: '619000009066', isPrimary: true }]
  });
  if (libreQty > 0) {
    recordStockMove(getDb(), {
      skuId: 'prod-origin',
      qtyBase: libreQty,
      unitCost: 4,
      moveType: 'OPENING',
      sourceType: 'TEST',
      stockOrigin: 'NO_INVOICE',
      idempotencyKey: 'test:origin:libre'
    });
  }
}

async function enableOriginMode() {
  const res = await request(app).put('/api/settings/shop').send({
    fiscal_origin_mode: 'ENABLED',
    comptoir_stock_priority: 'LIBRE'
  });
  expect(res.status).toBe(200);
}

function body(overrides: Record<string, unknown> = {}) {
  return {
    items: [{ sku_id: 'prod-origin', quantity: 25, unit_price: 10 }],
    document_type: 'TICKET',
    ...overrides
  };
}

describe('POST /api/sales/preview', () => {
  beforeEach(() => {
    resetTestDb();
    seed();
  });

  it('splits at 20 libre + 5 facturé without writing anything', async () => {
    await enableOriginMode();
    const res = await request(app).post('/api/sales/preview').send(body());
    expect(res.status).toBe(200);
    expect(res.body.fiscal_origin_mode).toBe('ENABLED');
    expect(res.body.items[0]).toMatchObject({
      qty_base: 25,
      invoice_qty_base: 5,
      libre_qty_base: 20,
      invoice_qty: 5,
      libre_qty: 20
    });
    expect(res.body.total_ttc).toBe(250);
    expect(res.body.amount_to_collect).toBe(250);

    const sales: any = getDb().prepare('SELECT COUNT(*) AS c FROM sales').get();
    expect(sales.c).toBe(0);
    expect(skuStock(getDb(), 'prod-origin')).toBe(25);
  });

  it('uses stock facturé only for a FACTURE and reports a hard insufficient error', async () => {
    await enableOriginMode();
    await request(app).put('/api/settings/shop').send({ sale_timbre_mode: 'STANDARD' });

    const ok = await request(app).post('/api/sales/preview').send(body({
      items: [{ sku_id: 'prod-origin', quantity: 5, unit_price: 10 }],
      document_type: 'FACTURE'
    }));
    expect(ok.status).toBe(200);
    expect(ok.body.items[0]).toMatchObject({ invoice_qty_base: 5, libre_qty_base: 0 });
    expect(ok.body.timbre_amount).toBe(1);
    expect(ok.body.total_due).toBe(51);
    expect(ok.body.amount_to_collect).toBe(51);

    const denied = await request(app).post('/api/sales/preview').send(body({
      items: [{ sku_id: 'prod-origin', quantity: 6, unit_price: 10 }],
      document_type: 'FACTURE'
    }));
    expect(denied.status).toBe(409);
    expect(denied.body.code).toBe('STOCK_FACTURE_INSUFFICIENT');
    expect(skuStock(getDb(), 'prod-origin')).toBe(25);
  });

  it('falls back to stock facturé when the preferred libre pool is empty', async () => {
    resetTestDb();
    seed(5, 0);
    await enableOriginMode();
    const res = await request(app).post('/api/sales/preview').send(body({
      items: [{ sku_id: 'prod-origin', quantity: 5, unit_price: 10 }]
    }));
    expect(res.status).toBe(200);
    expect(res.body.items[0].invoice_qty_base).toBe(5);
    expect(res.body.items[0].libre_qty_base).toBe(0);
  });

  it('keeps LEGACY on the document-backed pool and hides the origin split', async () => {
    await request(app).put('/api/settings/shop').send({
      fiscal_origin_mode: 'LEGACY',
      comptoir_stock_priority: 'LIBRE'
    });
    const res = await request(app).post('/api/sales/preview').send(body({
      items: [{ sku_id: 'prod-origin', quantity: 5, unit_price: 10 }]
    }));
    expect(res.status).toBe(200);
    expect(res.body.fiscal_origin_mode).toBe('LEGACY');
    expect(res.body.items[0].invoice_qty_base).toBe(5);
    expect(res.body.items[0].libre_qty_base).toBe(0);
  });

  it('applies retention only to an eligible public-entity FACTURE', async () => {
    await enableOriginMode();
    const customer = await request(app).post('/api/customers').send({
      name: 'Entité Publique',
      type: 'RETAIL',
      public_entity: 1
    });
    expect(customer.status).toBe(201);

    const res = await request(app).post('/api/sales/preview').send(body({
      customer_id: customer.body.id,
      items: [{ sku_id: 'prod-origin', quantity: 5, unit_price: 250 }],
      document_type: 'FACTURE'
    }));
    expect(res.status).toBe(200);
    expect(res.body.total_ttc).toBe(1250);
    expect(res.body.vat_retention_paid).toBeGreaterThan(0);
    expect(res.body.amount_to_collect).toBeLessThan(res.body.total_due);
  });
});

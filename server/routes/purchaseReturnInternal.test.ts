import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { businessDateISO } from '../utils/businessDate.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { getSkuOriginStock } from '../services/stockLedgerService.js';

function seedSupplier(): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO suppliers (id, name, active, created_at, updated_at)
    VALUES ('sup-internal', 'Fournisseur interne', 1, ?, ?)
  `).run(now, now);
  seedSku(db, {
    skuId: 'sku-internal',
    productName: 'Article retour interne',
    baseUom: 'pc',
    retailPrice: 5,
    stockQty: 0
  });
}

async function createNoInvoicePurchase(quantity = 10, unitCost = 2) {
  const res = await request(app).post('/api/purchases').send({
    supplier_id: 'sup-internal',
    has_invoice: 0,
    date: businessDateISO(),
    payment_status: 'CREDIT',
    payment_method: 'CASH',
    items: [{ sku_id: 'sku-internal', quantity, unit_cost: unitCost }]
  });
  expect(res.status).toBe(201);
  const detail = await request(app).get(`/api/purchases/${res.body.id}`);
  expect(detail.status).toBe(200);
  return { ...res.body, items: detail.body.items };
}

describe('sans-facture purchase returns and voids', () => {
  beforeEach(() => {
    resetTestDb();
    seedSupplier();
  });

  it('creates an internal RET return with no tax, no AVF and stock libre restored', async () => {
    const purchase = await createNoInvoicePurchase();
    const item = purchase.items[0];
    const returned = await request(app)
      .post(`/api/purchases/${purchase.id}/returns`)
      .send({
        date: businessDateISO(),
        reason: 'Retour sans facture',
        items: [{ purchase_item_id: item.id, quantity: 3 }]
      });

    expect(returned.status).toBe(201);
    expect(returned.body.return.return_number).toMatch(/^RET-\d{8}-0001$/);
    expect(returned.body.return.is_fiscal).toBe(0);
    expect(returned.body.return.subtotal_ht).toBe(6);
    expect(returned.body.return.tax_amount).toBe(0);
    expect(returned.body.return.tva_amount).toBe(0);
    expect(returned.body.return.debt_reduced).toBe(6);
    expect(getSkuOriginStock(getDb(), 'sku-internal', 'NO_INVOICE')).toBe(7);

    const report = await request(app)
      .get(`/api/reports/vat-return?from=${businessDateISO()}&to=${businessDateISO()}`);
    expect(report.status).toBe(200);
    // The internal return is not a fiscal credit note: purchases stay excluded
    // and the return must not create input VAT.
    expect(report.body.purchases.returns.recoverable_vat).toBe(0);
    expect(report.body.purchases.returns.ht).toBe(0);
  });

  it('voids a sans-facture purchase through the internal return path', async () => {
    const purchase = await createNoInvoicePurchase();
    const voided = await request(app)
      .post(`/api/purchases/${purchase.id}/void`)
      .send({ reason: 'Annulation achat sans facture' });

    expect(voided.status).toBe(201);
    expect(voided.body.return.return_number).toMatch(/^RET-/);
    expect(voided.body.return.is_fiscal).toBe(0);
    expect(voided.body.return.tax_amount).toBe(0);
    const row: any = getDb().prepare('SELECT voided_at FROM purchases WHERE id = ?').get(purchase.id);
    expect(row.voided_at).toBeTruthy();
    expect(getSkuOriginStock(getDb(), 'sku-internal', 'NO_INVOICE')).toBe(0);
  });

  it('rejects an internal return without enough stock libre', async () => {
    const purchase = await createNoInvoicePurchase(2, 2);
    const item = purchase.items[0];
    const returned = await request(app)
      .post(`/api/purchases/${purchase.id}/returns`)
      .send({
        date: businessDateISO(),
        reason: 'Trop de stock',
        items: [{ purchase_item_id: item.id, quantity: 3 }]
      });
    expect(returned.status).toBe(409);
    expect(returned.body.error).toMatch(/quantité retournée supérieure/i);
  });
});

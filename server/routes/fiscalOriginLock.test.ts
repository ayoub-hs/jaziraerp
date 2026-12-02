import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { businessDateISO } from '../utils/businessDate.js';

function lockCurrentMonth(): void {
  const db = getDb();
  const key = businessDateISO().slice(0, 7);
  db.prepare(`
    INSERT INTO fiscal_periods (period_key, status, locked_at, locked_by, updated_at)
    VALUES (?, 'LOCKED', ?, 'test', ?)
    ON CONFLICT(period_key) DO UPDATE SET status = 'LOCKED', updated_at = excluded.updated_at
  `).run(key, new Date().toISOString(), new Date().toISOString());
}

function unlockCurrentMonth(): void {
  getDb().prepare('DELETE FROM fiscal_periods WHERE period_key = ?').run(businessDateISO().slice(0, 7));
}

function seedFixtures(): void {
  const db = resetTestDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
    VALUES ('ses-lock-origin', 'SES-LOCK-ORIGIN', 'Countertop', ?, 0, 0, 'OPEN')
  `).run(now);
  db.prepare(`
    INSERT INTO suppliers (id, name, active, created_at, updated_at)
    VALUES ('sup-lock-origin', 'Fournisseur verrou', 1, ?, ?)
  `).run(now, now);
  seedSku(db, {
    skuId: 'sku-lock-origin',
    productName: 'Article verrou origine',
    retailPrice: 10,
    stockQty: 20,
    stockCost: 4,
    stockOrigin: 'INVOICE'
  });
  db.prepare("INSERT INTO settings (key, value) VALUES ('fiscal_origin_mode', 'ENABLED') ON CONFLICT(key) DO UPDATE SET value = 'ENABLED'").run();
}

async function createNoInvoicePurchase(): Promise<any> {
  const res = await request(app).post('/api/purchases').send({
    supplier_id: 'sup-lock-origin',
    has_invoice: 0,
    date: businessDateISO(),
    payment_status: 'CREDIT',
    payment_method: 'CASH',
    items: [{ sku_id: 'sku-lock-origin', quantity: 5, unit_cost: 2 }]
  });
  expect(res.status).toBe(201);
  const detail = await request(app).get(`/api/purchases/${res.body.id}`);
  return { ...res.body, items: detail.body.items };
}

async function createTicket(): Promise<any> {
  const res = await request(app).post('/api/sales').send({
    session_id: 'ses-lock-origin',
    date: new Date().toISOString(),
    items: [{ sku_id: 'sku-lock-origin', quantity: 1, unit_price: 10, stock_origin: 'INVOICE' }],
    cash_paid: 10
  });
  expect(res.status).toBe(201);
  return res.body;
}

describe('fiscal lock covers the stock-origin writes', () => {
  beforeEach(() => {
    seedFixtures();
  });

  it('blocks a sans-facture purchase, a stock adjustment, a comptoir sale and a vente facturée', async () => {
    lockCurrentMonth();

    const purchase = await request(app).post('/api/purchases').send({
      supplier_id: 'sup-lock-origin',
      has_invoice: 0,
      date: businessDateISO(),
      payment_status: 'CREDIT',
      items: [{ sku_id: 'sku-lock-origin', quantity: 1, unit_cost: 2 }]
    });
    expect(purchase.status).toBe(409);
    expect(purchase.body.code).toBe('PERIOD_LOCKED');

    const adjustment = await request(app).post('/api/inventory/adjust').send({
      sku_id: 'sku-lock-origin',
      quantity_delta: 1,
      stock_origin: 'NO_INVOICE',
      reason: 'Test verrou',
      date: new Date().toISOString()
    });
    expect(adjustment.status).toBe(409);

    const ticket = await request(app).post('/api/sales').send({
      session_id: 'ses-lock-origin',
      date: new Date().toISOString(),
      items: [{ sku_id: 'sku-lock-origin', quantity: 1, unit_price: 10, stock_origin: 'INVOICE' }],
      cash_paid: 10
    });
    expect(ticket.status).toBe(409);
    expect(ticket.body.code).toBe('PERIOD_LOCKED');

    const facture = await request(app).post('/api/sales').send({
      session_id: 'ses-lock-origin',
      date: new Date().toISOString(),
      document_type: 'FACTURE',
      items: [{ sku_id: 'sku-lock-origin', quantity: 1, unit_price: 10 }],
      cash_paid: 10
    });
    expect(facture.status).toBe(409);
    expect(facture.body.code).toBe('PERIOD_LOCKED');
  });

  it('blocks an internal purchase return and a deferred invoice after the month closes', async () => {
    // The ticket must be created while the SKU has no stock libre: tickets now
    // always consume stock libre first, and a deferred invoice needs an
    // invoice-backed quantity on the ticket.
    const ticket = await createTicket();
    const purchase = await createNoInvoicePurchase();
    lockCurrentMonth();

    const returned = await request(app)
      .post(`/api/purchases/${purchase.id}/returns`)
      .send({
        date: businessDateISO(),
        reason: 'Retour verrouillé',
        items: [{ purchase_item_id: purchase.items[0].id, quantity: 1 }]
      });
    expect(returned.status).toBe(409);
    expect(returned.body.code).toBe('PERIOD_LOCKED');

    const deferred = await request(app).post('/api/fiscal-invoices').send({
      sale_id: ticket.sale_id,
      date: new Date().toISOString(),
      items: [{ sale_item_id: ticket.items[0].id, quantity: 1 }]
    });
    expect(deferred.status).toBe(409);
    expect(deferred.body.code).toBe('PERIOD_LOCKED');

    unlockCurrentMonth();
    const allowed = await request(app).post('/api/fiscal-invoices').send({
      sale_id: ticket.sale_id,
      date: new Date().toISOString(),
      items: [{ sale_item_id: ticket.items[0].id, quantity: 1 }]
    });
    expect(allowed.status).toBe(201);
  });
});

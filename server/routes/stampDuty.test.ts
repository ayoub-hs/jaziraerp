import { beforeEach, describe, expect, it } from 'vitest';
import { app, request, resetTestDb, getDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { computeSaleTimbre } from '../../shared/tax.js';

/**
 * T10 (audit fix 2026-12, owner correction 2026-12-14): the default stamp
 * duty is 1.000 DT on EVERY invoice — no amount threshold, no customer-type
 * exemption (Client passager included). Tickets are not invoices and keep
 * the large-surface-only ticket duty; export invoices stay exempt; the
 * LARGE_SURFACE bracket mode remains the separate large-surface regime.
 * Refunds never repay the timbre (existing rule, pinned here pending the
 * accountant's written confirmation in the legal register).
 */

describe('stamp duty on every invoice (T10 corrected)', () => {
  let sessionId = '';

  beforeEach(async () => {
    resetTestDb();
    seedSku(getDb(), {
      skuId: 'sku-timbre', productName: 'Article timbre', retailPrice: 10,
      wholesalePrice: 8, stockQty: 100, stockCost: 4
    });
    const t = new Date().toISOString();
    getDb().prepare(`INSERT INTO customers (id, name, type, wallet_balance, created_at, updated_at)
      VALUES ('cust-timbre', 'Client Timbre', 'RETAIL', 0, ?, ?)`).run(t, t);
    const opened = await request(app).post('/api/register/open')
      .send({ counter_name: 'Countertop', opening_cash: 1000 });
    sessionId = opened.body.id;
  });

  it('computeSaleTimbre charges a flat 1.000 DT on any facture amount in default modes', () => {
    for (const amount of [0.5, 10, 999.999, 1000, 5000]) {
      expect(computeSaleTimbre(amount, 'NONE', { documentType: 'FACTURE' })).toBe(1);
      expect(computeSaleTimbre(amount, 'STANDARD', { documentType: 'FACTURE' })).toBe(1);
      expect(computeSaleTimbre(amount, undefined, { documentType: 'FACTURE' })).toBe(1);
      expect(computeSaleTimbre(amount, null, { documentType: 'FACTURE' })).toBe(1);
    }
    // Untouched regimes: large-surface brackets, tickets, exports.
    expect(computeSaleTimbre(49.999, 'LARGE_SURFACE', { documentType: 'FACTURE' })).toBe(1);
    expect(computeSaleTimbre(50, 'LARGE_SURFACE', { documentType: 'FACTURE' })).toBe(1.5);
    expect(computeSaleTimbre(100.001, 'LARGE_SURFACE', { documentType: 'FACTURE' })).toBe(2);
    expect(computeSaleTimbre(5000, 'STANDARD', { documentType: 'TICKET' })).toBe(0);
    expect(computeSaleTimbre(5000, 'STANDARD', { documentType: 'TICKET', largeSurfaceTicket: true })).toBe(0.1);
    expect(computeSaleTimbre(5000, 'STANDARD', { documentType: 'FACTURE', isExport: true })).toBe(0);
  });

  it('collects 1.000 DT on a small direct FACTURE sale for Client passager under default settings', async () => {
    const res = await request(app).post('/api/sales').send({
      session_id: sessionId,
      document_type: 'FACTURE',
      items: [{ sku_id: 'sku-timbre', quantity: 1, unit_price: 0.5 }],
      cash_paid: 1.5
    });
    expect(res.status).toBe(201);
    expect(res.body.timbre_amount).toBe(1);
    expect(res.body.total_due).toBe(1.5);
    const row: any = getDb().prepare('SELECT timbre_amount, customer_id FROM sales WHERE id = ?').get(res.body.sale_id);
    expect(row.timbre_amount).toBe(1);
    expect(row.customer_id).toBeNull();
  });

  it('collects 1.000 DT on any identified-customer facture and preview agrees', async () => {
    const preview = await request(app).post('/api/sales/preview').send({
      session_id: sessionId,
      document_type: 'FACTURE',
      customer_id: 'cust-timbre',
      items: [{ sku_id: 'sku-timbre', quantity: 1, unit_price: 10 }]
    });
    expect(preview.status).toBe(200);
    expect(preview.body.timbre_amount).toBe(1);
    expect(preview.body.total_due).toBe(11);

    const sale = await request(app).post('/api/sales').send({
      session_id: sessionId,
      document_type: 'FACTURE',
      customer_id: 'cust-timbre',
      items: [{ sku_id: 'sku-timbre', quantity: 1, unit_price: 10 }],
      cash_paid: 11
    });
    expect(sale.status).toBe(201);
    expect(sale.body.timbre_amount).toBe(1);
  });

  it('charges nothing on a plain ticket sale', async () => {
    const sale = await request(app).post('/api/sales').send({
      session_id: sessionId,
      document_type: 'TICKET',
      items: [{ sku_id: 'sku-timbre', quantity: 1, unit_price: 10 }],
      cash_paid: 10
    });
    expect(sale.status).toBe(201);
    expect(sale.body.timbre_amount).toBe(0);
  });

  it('never collects twice: issuing the invoice number twice keeps one 1.000 DT duty', async () => {
    const sale = await request(app).post('/api/sales').send({
      session_id: sessionId,
      document_type: 'FACTURE',
      customer_id: 'cust-timbre',
      items: [{ sku_id: 'sku-timbre', quantity: 1, unit_price: 10 }],
      cash_paid: 11
    });
    expect(sale.status).toBe(201);

    const first = await request(app).post(`/api/sales/${sale.body.sale_id}/invoice`).send({});
    expect(first.status).toBe(200);
    const second = await request(app).post(`/api/sales/${sale.body.sale_id}/invoice`).send({});
    expect(second.status).toBe(200);
    expect(second.body.invoice_number).toBe(first.body.invoice_number);
    const row: any = getDb().prepare('SELECT timbre_amount FROM sales WHERE id = ?').get(sale.body.sale_id);
    expect(row.timbre_amount).toBe(1);
  });

  it('never refunds the timbre: a full refund reverses goods only', async () => {
    const sale = await request(app).post('/api/sales').send({
      session_id: sessionId,
      document_type: 'FACTURE',
      customer_id: 'cust-timbre',
      items: [{ sku_id: 'sku-timbre', quantity: 1, unit_price: 10 }],
      cash_paid: 11
    });
    expect(sale.status).toBe(201);
    const item = sale.body.items[0];

    const refund = await request(app).post(`/api/sales/${sale.body.sale_id}/refund`).send({
      session_id: sessionId,
      items: [{ sale_item_id: item.id, quantity: 1 }],
      cash_refunded: 10,
      reason: 'Retour complet'
    });
    expect(refund.status).toBe(201);
    expect(refund.body.total_refunded).toBe(10);
    const row: any = getDb().prepare('SELECT timbre_amount FROM sales WHERE id = ?').get(sale.body.sale_id);
    expect(row.timbre_amount).toBe(1);
  });

  it('charges 1.000 DT on a small deferred invoice from a ticket', async () => {
    const ticket = await request(app).post('/api/sales').send({
      session_id: sessionId,
      items: [{ sku_id: 'sku-timbre', quantity: 1, unit_price: 5 }],
      cash_paid: 5
    });
    expect(ticket.status).toBe(201);
    const item = ticket.body.items[0];
    const deferred = await request(app).post('/api/fiscal-invoices').send({
      sale_id: ticket.body.sale_id,
      date: new Date().toISOString(),
      items: [{ sale_item_id: item.id, quantity: 1 }]
    });
    expect(deferred.status).toBe(201);
    expect(deferred.body.timbre_amount).toBe(1);
    expect(deferred.body.net_to_collect).toBe(6);
  });
});

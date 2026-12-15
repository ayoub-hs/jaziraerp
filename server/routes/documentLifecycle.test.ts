import crypto from 'crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  app,
  getDb,
  request,
  resetTestDb,
  unauthenticatedRequest
} from '../../tests/testApp.js';
import { businessDateISO } from '../utils/businessDate.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';

function seedSaleFixture(): { saleId: string; saleItemId: string } {
  const db = getDb();
  const now = new Date().toISOString();
  seedSku(db, {
    skuId: 'prod-doc',
    productName: 'Produit Document',
    retailPrice: 10,
    wholesalePrice: 8,
    costReference: 5,
    stockQty: 100,
    stockCost: 5
  });
  db.prepare(`
    INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
    VALUES ('ses-doc', 'SES-DOC', 'Countertop', ?, 0, 0, 'OPEN')
  `).run(now);
  return { saleId: '', saleItemId: '' };
}

async function createSale(): Promise<{ sale: any; saleItemId: string }> {
  const saleRes = await request(app).post('/api/sales').send({
    session_id: 'ses-doc',
    document_type: 'FACTURE',
    items: [{ sku_id: 'prod-doc', quantity: 2, unit_price: 10 }],
    // T10: +1.000 timbre on the facture.
    cash_paid: 21,
    cash_tendered: 21
  });
  expect(saleRes.status).toBe(201);
  const detail = await request(app).get(`/api/sales/${saleRes.body.id}`);
  expect(detail.status).toBe(200);
  return { sale: detail.body, saleItemId: detail.body.items[0].id };
}

function auditCount(action: string): number {
  return Number((getDb().prepare('SELECT COUNT(*) as c FROM audit_log WHERE action = ?').get(action) as any).c);
}

describe('Document lifecycle and legal archive', () => {
  beforeEach(() => {
    resetTestDb();
    seedSaleFixture();
  });

  it('freezes customer, product and shop identity on the sale for reprints', async () => {
    const db = getDb();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('shop_name', 'Boutique Origine')").run();
    const customer = await request(app)
      .post('/api/customers')
      .send({ name: 'Client Origine', address: 'Rue Origine' });
    expect(customer.status).toBe(201);

    const saleRes = await request(app).post('/api/sales').send({
      session_id: 'ses-doc',
      customer_id: customer.body.id,
      items: [{ sku_id: 'prod-doc', quantity: 2, unit_price: 10 }],
      cash_paid: 20,
      cash_tendered: 20
    });
    expect(saleRes.status).toBe(201);

    db.prepare("UPDATE products SET name = 'Produit Renommé' WHERE id = 'prod-doc'").run();
    db.prepare("UPDATE customers SET name = 'Client Renommé', address = 'Rue Renommée' WHERE id = ?").run(customer.body.id);
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('shop_name', 'Boutique Renommée')").run();

    const detail = await request(app).get(`/api/sales/${saleRes.body.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.customer_name).toBe('Client Origine');
    expect(detail.body.customer_address).toBe('Rue Origine');
    expect(detail.body.items[0].name).toBe('Produit Document');
    expect(detail.body.receipt.shop_name).toBe('Boutique Origine');
  });

  it('numbers an invoice in its issuance year, not the sale year', async () => {
    const { sale } = await createSale();
    const currentYear = Number(businessDateISO().slice(0, 4));
    getDb().prepare('UPDATE sales SET date = ? WHERE id = ?')
      .run(`${currentYear - 1}-12-31T10:00:00.000Z`, sale.id);

    const issued = await request(app).post(`/api/sales/${sale.id}/invoice`).send({});
    expect(issued.status).toBe(200);
    expect(issued.body.invoice_number).toBe(`FAC-${currentYear}-0001`);
  });

  it('cancels an issued invoice without reusing its number', async () => {
    const { sale } = await createSale();
    const issued = await request(app).post(`/api/sales/${sale.id}/invoice`).send({});
    expect(issued.status).toBe(200);
    const invoiceNumber = issued.body.invoice_number;
    expect(invoiceNumber).toMatch(/^FAC-\d{4}-\d{4}$/);

    const cancelled = await request(app)
      .post(`/api/sales/${sale.id}/invoice/cancel`)
      .send({ reason: 'Erreur de client' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toMatchObject({
      invoice_number: invoiceNumber,
      invoice_status: 'CANCELLED',
      invoice_cancellation_reason: 'Erreur de client'
    });
    expect(auditCount('INVOICE_CANCELLED')).toBe(1);

    const again = await request(app)
      .post(`/api/sales/${sale.id}/invoice/cancel`)
      .send({ reason: 'Doublon' });
    expect(again.status).toBe(409);

    const anonymous = await unauthenticatedRequest(app)
      .post(`/api/sales/${sale.id}/invoice/cancel`)
      .send({ reason: 'Non autorisé' });
    expect(anonymous.status).toBe(401);
  });

  it('cancels a delivery note while keeping its number', async () => {
    const { sale } = await createSale();
    const note = await request(app).post(`/api/sales/${sale.id}/delivery-note`).send({});
    expect(note.status).toBe(201);
    const number = note.body.number;
    expect(number).toMatch(/^BL-\d{8}-\d{4}$/);

    const cancelled = await request(app)
      .post(`/api/sales/${sale.id}/delivery-note/cancel`)
      .send({ reason: 'Adresse erronée' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toMatchObject({
      number,
      status: 'CANCELLED',
      cancellation_reason: 'Adresse erronée'
    });
    expect(auditCount('DELIVERY_NOTE_CANCELLED')).toBe(1);

    const again = await request(app)
      .post(`/api/sales/${sale.id}/delivery-note/cancel`)
      .send({ reason: 'Doublon' });
    expect(again.status).toBe(409);
  });

  it('cancels an issued credit note without deleting it', async () => {
    const { sale, saleItemId } = await createSale();
    const refund = await request(app)
      .post(`/api/sales/${sale.id}/refund`)
      .send({
        session_id: 'ses-doc',
        items: [{ sale_item_id: saleItemId, quantity: 1 }],
        cash_refunded: 10,
        reason: 'Retour document'
      });
    expect(refund.status).toBe(201);
    const creditNoteId = refund.body.credit_note?.id;
    expect(creditNoteId).toBeTruthy();

    const cancelled = await request(app)
      .post(`/api/credit-notes/${creditNoteId}/cancel`)
      .send({ reason: 'Avoir émis par erreur' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toMatchObject({
      status: 'CANCELLED',
      cancellation_reason: 'Avoir émis par erreur'
    });
    expect(auditCount('CREDIT_NOTE_CANCELLED')).toBe(1);

    const list = await request(app).get('/api/credit-notes');
    expect(list.status).toBe(200);
    expect(list.body.find((note: any) => note.id === creditNoteId)?.status).toBe('CANCELLED');

    const again = await request(app)
      .post(`/api/credit-notes/${creditNoteId}/cancel`)
      .send({ reason: 'Doublon' });
    expect(again.status).toBe(409);
  });

  it('refuses to cancel legal documents in a locked fiscal period', async () => {
    const { sale, saleItemId } = await createSale();
    const issued = await request(app).post(`/api/sales/${sale.id}/invoice`).send({});
    expect(issued.status).toBe(200);
    const note = await request(app).post(`/api/sales/${sale.id}/delivery-note`).send({});
    expect(note.status).toBe(201);
    const refund = await request(app)
      .post(`/api/sales/${sale.id}/refund`)
      .send({
        session_id: 'ses-doc',
        items: [{ sale_item_id: saleItemId, quantity: 1 }],
        cash_refunded: 10,
        reason: 'Retour document'
      });
    expect(refund.status).toBe(201);
    const creditNoteId = refund.body.credit_note?.id;
    expect(creditNoteId).toBeTruthy();

    const periodKey = businessDateISO().slice(0, 7);
    getDb().prepare(
      "INSERT INTO fiscal_periods (period_key, status, locked_at, locked_by, updated_at) VALUES (?, 'LOCKED', ?, 'test', ?)"
    ).run(periodKey, new Date().toISOString(), new Date().toISOString());

    const invoiceCancel = await request(app)
      .post(`/api/sales/${sale.id}/invoice/cancel`)
      .send({ reason: 'Période clôturée' });
    expect(invoiceCancel.status).toBe(409);
    expect(invoiceCancel.body.code).toBe('PERIOD_LOCKED');

    const noteCancel = await request(app)
      .post(`/api/sales/${sale.id}/delivery-note/cancel`)
      .send({ reason: 'Période clôturée' });
    expect(noteCancel.status).toBe(409);
    expect(noteCancel.body.code).toBe('PERIOD_LOCKED');

    const noteCancelAgain = await request(app)
      .post(`/api/credit-notes/${creditNoteId}/cancel`)
      .send({ reason: 'Période clôturée' });
    expect(noteCancelAgain.status).toBe(409);
    expect(noteCancelAgain.body.code).toBe('PERIOD_LOCKED');
  });

  it('exports a reproducible legal archive with a payload hash', async () => {
    const { sale, saleItemId } = await createSale();
    await request(app).post(`/api/sales/${sale.id}/invoice`).send({});
    const refund = await request(app)
      .post(`/api/sales/${sale.id}/refund`)
      .send({
        session_id: 'ses-doc',
        items: [{ sale_item_id: saleItemId, quantity: 1 }],
        cash_refunded: 10,
        reason: 'Archive test'
      });
    expect(refund.status).toBe(201);
    await request(app)
      .put('/api/settings/shop')
      .send({ document_retention_years: '10', document_retention_note: 'À valider avec l’expert-comptable' });

    const today = businessDateISO();
    const archive = await request(app).get(`/api/exports/legal-archive?from=${today}&to=${today}`);
    expect(archive.status).toBe(200);
    expect(archive.body.manifest).toMatchObject({
      format: 'ERP-LEGAL-ARCHIVE',
      version: 1,
      period: { from: today, to: today },
      retention: {
        years: '10',
        note: 'À valider avec l’expert-comptable'
      }
    });
    expect(archive.body.manifest.counts.sales).toBe(1);
    expect(archive.body.manifest.counts.audit_entries).toBeGreaterThan(0);
    expect(archive.body.data.sales).toHaveLength(1);
    expect(archive.body.data.sales[0].invoice_status).toBe('ISSUED');
    expect(archive.body.data.sales[0].refunds).toHaveLength(1);
    expect(archive.body.data.sales[0].credit_notes).toHaveLength(1);

    const recomputed = crypto
      .createHash('sha256')
      .update(JSON.stringify(archive.body.data), 'utf8')
      .digest('hex');
    expect(recomputed).toBe(archive.body.manifest.payload_sha256);

    const anonymous = await unauthenticatedRequest(app)
      .get(`/api/exports/legal-archive?from=${today}&to=${today}`);
    expect(anonymous.status).toBe(401);
  });
});

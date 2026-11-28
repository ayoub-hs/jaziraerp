import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { getFiscalIdentity } from '../services/fiscalIdentity.js';

const NOW = new Date().toISOString();

function setTaxId(value: string) {
  getDb().prepare("INSERT INTO settings (key, value) VALUES ('tax_id', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(value);
}

function insertFactureSale(id: string) {
  getDb().prepare(`
    INSERT INTO sales (id, receipt_number, date, subtotal_ht, tva_amount, total_ttc, status, document_type, created_at)
    VALUES (?, ?, ?, 100, 19, 119, 'COMPLETED', 'FACTURE', ?)
  `).run(id, `REC-${id}`, NOW, NOW);
}

async function insertTicketSale() {
  const db = getDb();
  db.prepare(`
    INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
    VALUES ('ses-mf', 'SES-MF', 'Countertop', ?, 0, 0, 'OPEN')
  `).run(NOW);
  seedSku(db, {
    skuId: 'sku-mf',
    productName: 'Article MF',
    retailPrice: 10,
    wholesalePrice: 10,
    stockQty: 5,
    stockCost: 4,
    stockOrigin: 'INVOICE'
  });
  const sale = await request(app).post('/api/sales').send({
    session_id: 'ses-mf',
    date: NOW,
    items: [{ sku_id: 'sku-mf', quantity: 1, unit_price: 10 }],
    cash_paid: 10,
    cash_tendered: 10
  });
  expect(sale.status).toBe(201);
  return sale.body;
}

describe('fiscal identity validation', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('derives DRAFT, INVALID and VALID from the shop tax_id', () => {
    setTaxId('');
    expect(getFiscalIdentity(getDb()).status).toBe('DRAFT');
    setTaxId('1234567A');
    expect(getFiscalIdentity(getDb()).status).toBe('INVALID');
    setTaxId('1234567R');
    expect(getFiscalIdentity(getDb()).status).toBe('VALID');
    setTaxId('1234567/R/A/M/000');
    expect(getFiscalIdentity(getDb()).status).toBe('VALID');
  });

  it('blocks an immediate FAC number while the MF is missing or invalid and issues once valid', async () => {
    insertFactureSale('sale-mf-fac');

    setTaxId('');
    const draft = await request(app).post('/api/sales/sale-mf-fac/invoice');
    expect(draft.status).toBe(409);
    expect(draft.body.code).toBe('FISCAL_IDENTITY_INVALID');
    let sale: any = getDb().prepare('SELECT invoice_number FROM sales WHERE id = ?').get('sale-mf-fac');
    expect(sale.invoice_number).toBeNull();

    setTaxId('1234567A');
    const invalid = await request(app).post('/api/sales/sale-mf-fac/invoice');
    expect(invalid.status).toBe(409);
    expect(invalid.body.issues.length).toBeGreaterThan(0);
    sale = getDb().prepare('SELECT invoice_number FROM sales WHERE id = ?').get('sale-mf-fac');
    expect(sale.invoice_number).toBeNull();

    setTaxId('1234567R');
    const issued = await request(app).post('/api/sales/sale-mf-fac/invoice');
    expect(issued.status).toBe(200);
    expect(issued.body.invoice_number).toMatch(/^FAC-\d{4}-0001$/);
  });

  it('refuses a deferred invoice while the MF is invalid without consuming a number', async () => {
    const sale = await insertTicketSale();
    const itemId = sale.items[0].id;

    setTaxId('1234567A');
    const blocked = await request(app).post('/api/fiscal-invoices').send({
      sale_id: sale.sale_id,
      date: NOW,
      items: [{ sale_item_id: itemId, quantity: 1 }]
    });
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('FISCAL_IDENTITY_INVALID');
    expect(getDb().prepare('SELECT COUNT(*) AS c FROM fiscal_invoices').get()).toMatchObject({ c: 0 });
    expect(getDb().prepare('SELECT COUNT(*) AS c FROM document_sequences').get()).toMatchObject({ c: 0 });

    setTaxId('1234567R');
    const issued = await request(app).post('/api/fiscal-invoices').send({
      sale_id: sale.sale_id,
      date: NOW,
      items: [{ sale_item_id: itemId, quantity: 1 }]
    });
    expect(issued.status).toBe(201);
    expect(issued.body.invoice_number).toMatch(/^FAC-\d{4}-0001$/);
  });
});

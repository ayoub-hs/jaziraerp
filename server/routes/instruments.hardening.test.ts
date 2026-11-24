import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, resetTestDb, getDb } from '../../tests/testApp.js';
import { businessDateISO } from '../utils/businessDate.js';

/**
 * Phase 8 hardening (docs/audit-2026-11-15/80_INSTRUMENTS_REPORTS.md):
 * R-01 all-tender cash-flow, R-02 paper lifecycle, R-03 TEJ escaping,
 * R-04 monthly ZIP export, R-05 enum validation, R-06 idempotency.
 */

function seed() {
  const db = getDb();
  const t = new Date().toISOString();
  db.prepare(`INSERT INTO product_families (id,name,category,type,created_at,updated_at) VALUES ('f','F','C','RESALE',?,?)`).run(t, t);
  db.prepare(`INSERT INTO products (id,family_id,name,size_label,barcode,stock_quantity,retail_price,wholesale_price,is_service,created_at,updated_at)
    VALUES ('p','f','Produit','Piece','619000000121',1000,10,8,0,?,?)`).run(t, t);
  db.prepare(`INSERT INTO customers (id,name,type,wallet_balance,created_at,updated_at) VALUES ('c','Client','RETAIL',0,?,?)`).run(t, t);
  db.prepare(`INSERT INTO suppliers (id,name,created_at,updated_at) VALUES ('s','Fournisseur',?,?)`).run(t, t);
  return db;
}

function configureTejShop() {
  const db = getDb();
  const set = db.prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);
  set.run('tax_id', '1234567A');
  set.run('taxpayer_category', 'PM');
  set.run('shop_name', 'Société Test TEJ');
  set.run('shop_address', 'Tunis');
}

function validTejCertBody(overrides: Record<string, unknown> = {}) {
  const day = businessDateISO();
  return {
    direction: 'ISSUED',
    party_type: 'SUPPLIER',
    party_name: 'Fournisseur Test',
    party_tax_id: '9876543B',
    party_address: 'Sfax',
    party_email: 'compta@fournisseur.tn',
    beneficiary_phone: '+216 74 000 000',
    beneficiary_id_type: 'MF',
    beneficiary_category: 'PM',
    beneficiary_resident: 1,
    operation_date: day,
    gross_amount: 100,
    rate_percent: 1.5,
    ht_amount: 100,
    vat_rate: 19,
    vat_amount: 19,
    ttc_amount: 119,
    tej_operation_code: 'RS7_000001',
    fiscal_year: day.slice(0, 4),
    ...overrides
  };
}

describe('Instruments, TEJ and cash-flow hardening (Phase 8)', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('R-01 counts cash/card/transfer at sale and instruments at clearance', async () => {
    seed();
    const session = await request(app).post('/api/register/open').send({ counter_name: 'Countertop', opening_cash: 0 });

    const sale = await request(app).post('/api/sales').send({
      session_id: session.body.id,
      customer_id: 'c',
      items: [{ product_id: 'p', quantity: 10, unit_price: 10 }],
      cash_paid: 20, cash_tendered: 20,
      check_paid: 30, check_number: 'CHQ-P8-H1', check_bank: 'BIAT',
      card_paid: 10,
      traite_paid: 20, traite_number: 'TRT-P8-H1', traite_bank: 'BIAT', traite_due_date: '2026-12-01',
      transfer_paid: 20, transfer_reference: 'VIR-P8-H1', transfer_bank: 'BIAT'
    });
    expect(sale.status).toBe(201);

    await request(app).post('/api/customers/c/payments').send({ amount: 50, payment_method: 'Cheque' });

    const purchase = await request(app).post('/api/purchases').send({
      supplier_id: 's', payment_method: 'CHEQUE', check_number: 'CHQ-SUP-H1', check_bank: 'BIAT',
      items: [{ item_type: 'RESALE_PRODUCT', product_id: 'p', quantity: 4, unit_cost: 10 }]
    });
    expect(purchase.status).toBe(201);

    await request(app).post('/api/accounting/expenses').send({
      category: 'Rent', amount: 15, payment_source: 'BANK_OTHER'
    });

    const flow = await request(app).get('/api/accounting/cash-flow');
    expect(flow.status).toBe(200);

    expect(flow.body.basis).toBe('CASH_AND_CLEARED_INSTRUMENTS');
    expect(flow.body.money_in.sales_total).toBe(50);
    expect(flow.body.money_in.sales_cash).toBe(20);
    expect(flow.body.money_in.sales_check).toBe(0);
    expect(flow.body.money_in.sales_card).toBe(10);
    expect(flow.body.money_in.sales_traite).toBe(0);
    expect(flow.body.money_in.sales_transfer).toBe(20);
    expect(flow.body.money_in.customer_debt_repayments).toBe(50);
    expect(flow.body.money_in.total_in).toBe(100);

    expect(flow.body.money_out.paid_purchases).toBe(40);
    expect(flow.body.money_out.purchases_by_method).toEqual(
      expect.arrayContaining([expect.objectContaining({ method: 'CHEQUE', total: 40 })])
    );
    expect(flow.body.money_out.general_expenses).toBe(15);
    expect(flow.body.money_out.expenses_by_source).toEqual(
      expect.arrayContaining([expect.objectContaining({ source: 'BANK_OTHER', total: 15 })])
    );
    expect(flow.body.money_out.total_out).toBe(55);
    expect(flow.body.net_cash_flow).toBe(45);
  });

  it('R-02 enforces the paper lifecycle, duplicates and idempotency', async () => {
    seed();
    const base = {
      paper_number: 'CHQ-LIFE-1', type: 'CHEQUE', direction: 'RECEIVED',
      bank_name: 'BIAT', amount: 100, drawer_name: 'Client X'
    };

    const wrongStart = await request(app).post('/api/commercial-paper').send({ ...base, status: 'ENCAISSE' });
    expect(wrongStart.status).toBe(400);

    const created = await request(app).post('/api/commercial-paper').send({
      ...base, client_request_id: 'paper-idem-1'
    });
    expect(created.status).toBe(201);
    expect(created.body.status).toBe('EN_PORTEFEUILLE');

    const replay = await request(app).post('/api/commercial-paper').send({
      ...base, client_request_id: 'paper-idem-1'
    });
    expect(replay.status).toBe(201);
    expect(replay.body.id).toBe(created.body.id);

    const duplicate = await request(app).post('/api/commercial-paper').send({ ...base, client_request_id: 'paper-dup-1' });
    expect(duplicate.status).toBe(400);
    expect(duplicate.body.error).toContain('déjà enregistré');

    const skip = await request(app).put(`/api/commercial-paper/${created.body.id}/status`).send({ status: 'ENCAISSE' });
    expect(skip.status).toBe(409);

    const deposited = await request(app).put(`/api/commercial-paper/${created.body.id}/status`).send({
      status: 'DEPOSE', deposit_date: businessDateISO(), deposit_bank: 'BIAT'
    });
    expect(deposited.status).toBe(200);
    expect(deposited.body.deposit_date).toBe(businessDateISO());

    const cleared = await request(app).put(`/api/commercial-paper/${created.body.id}/status`).send({ status: 'ENCAISSE' });
    expect(cleared.status).toBe(200);
    expect(cleared.body.clearance_date).toBe(businessDateISO());

    const backwards = await request(app).put(`/api/commercial-paper/${created.body.id}/status`).send({ status: 'EN_PORTEFEUILLE' });
    expect(backwards.status).toBe(409);

    const same = await request(app).put(`/api/commercial-paper/${created.body.id}/status`).send({ status: 'ENCAISSE' });
    expect(same.status).toBe(200);
    expect(same.body.clearance_date).toBe(cleared.body.clearance_date);
  });

  it('R-03 escapes every field in the official TEJ declaration', async () => {
    seed();
    configureTejShop();
    const cert = await request(app)
      .post('/api/withholding')
      .send(validTejCertBody({
        party_name: 'Fournisseur & Fils <SARL>',
        party_address: 'Rue <Industrielle> & Zone',
        invoice_reference: 'FAC-1 & <2>'
      }));
    expect(cert.status).toBe(201);

    const xml = await request(app).get(`/api/withholding/${cert.body.id}/tej-xml`);
    expect(xml.status).toBe(200);
    expect(xml.text).toContain('Fournisseur &amp; Fils &lt;SARL&gt;');
    expect(xml.text).toContain('Rue &lt;Industrielle&gt; &amp; Zone');
    expect(xml.text).not.toContain('<![CDATA[');
    expect(/&(?!amp;|lt;|gt;|quot;|apos;)/.test(xml.text)).toBe(false);
  });

  it('R-04 exports one official DeclarationsRS file per month', async () => {
    seed();
    configureTejShop();
    const day = businessDateISO();
    const [year, month] = day.split('-');

    const first = await request(app)
      .post('/api/withholding')
      .send(validTejCertBody({ party_name: 'Fournisseur A', party_tax_id: '9876543B' }));
    const second = await request(app)
      .post('/api/withholding')
      .send(validTejCertBody({ party_name: 'Fournisseur B', party_tax_id: '9876543C' }));
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);

    const monthly = await request(app)
      .post(`/api/withholding/export/tej-xml?year=${year}&month=${Number(month)}`);
    expect(monthly.status).toBe(200);
    expect(monthly.headers['content-type']).toContain('xml');
    expect(monthly.text).toContain('<DeclarationsRS VersionSchema="1.0">');
    expect(monthly.text).toContain(first.body.certificate_number);
    expect(monthly.text).toContain(second.body.certificate_number);
    expect(monthly.text).not.toContain('PK');

    const badParams = await request(app).post('/api/withholding/export/tej-xml?year=abc&month=99');
    expect(badParams.status).toBe(400);

    const emptyMonth = await request(app).post('/api/withholding/export/tej-xml?year=2020&month=1');
    expect(emptyMonth.status).toBe(422);
    expect(emptyMonth.body.error).toMatch(/aucun certificat/i);
  });

  it('R-05 rejects invalid withholding enums with a 400', async () => {
    seed();
    const badDirection = await request(app).post('/api/withholding').send({
      direction: 'NOPE', party_name: 'X', gross_amount: 100, rate_percent: 1.5
    });
    expect(badDirection.status).toBe(400);
    expect(badDirection.body.error).toContain('Direction invalide');

    const badParty = await request(app).post('/api/withholding').send({
      direction: 'RECEIVED', party_type: 'ALIEN', party_name: 'X', gross_amount: 100, rate_percent: 1.5
    });
    expect(badParty.status).toBe(400);
    expect(badParty.body.error).toContain('Type de partie invalide');

    const badDate = await request(app).post('/api/withholding').send({
      direction: 'RECEIVED', party_name: 'X', gross_amount: 100, rate_percent: 1.5, operation_date: 'nope'
    });
    expect(badDate.status).toBe(400);
  });

  it('R-06 replays a certificate with the same client_request_id', async () => {
    seed();
    const body = {
      direction: 'RECEIVED', party_type: 'CUSTOMER', party_name: 'Client A',
      invoice_reference: 'FAC-IDEM', gross_amount: 100, rate_percent: 1.5,
      client_request_id: 'cert-idem-1'
    };
    const first = await request(app).post('/api/withholding').send(body);
    const second = await request(app).post('/api/withholding').send(body);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body.id).toBe(first.body.id);
    const rows: any = getDb().prepare('SELECT COUNT(*) c FROM withholding_certificates').get();
    expect(rows.c).toBe(1);
  });
});

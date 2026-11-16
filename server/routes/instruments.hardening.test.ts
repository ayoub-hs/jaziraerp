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

describe('Instruments, TEJ and cash-flow hardening (Phase 8)', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('R-01 counts every tender as money in and splits purchases and expenses', async () => {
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

    expect(flow.body.basis).toBe('ALL_TENDERS');
    expect(flow.body.money_in.sales_total).toBe(100);
    expect(flow.body.money_in.sales_cash).toBe(20);
    expect(flow.body.money_in.sales_check).toBe(30);
    expect(flow.body.money_in.sales_card).toBe(10);
    expect(flow.body.money_in.sales_traite).toBe(20);
    expect(flow.body.money_in.sales_transfer).toBe(20);
    expect(flow.body.money_in.customer_debt_repayments).toBe(50);
    expect(flow.body.money_in.total_in).toBe(150);

    expect(flow.body.money_out.paid_purchases).toBe(40);
    expect(flow.body.money_out.purchases_by_method).toEqual(
      expect.arrayContaining([expect.objectContaining({ method: 'CHEQUE', total: 40 })])
    );
    expect(flow.body.money_out.general_expenses).toBe(15);
    expect(flow.body.money_out.expenses_by_source).toEqual(
      expect.arrayContaining([expect.objectContaining({ source: 'BANK_OTHER', total: 15 })])
    );
    expect(flow.body.money_out.total_out).toBe(55);
    expect(flow.body.net_cash_flow).toBe(95);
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

  it('R-03 escapes every TEJ field', async () => {
    seed();
    const cert = await request(app).post('/api/withholding').send({
      direction: 'RECEIVED', party_type: 'CUSTOMER',
      party_name: 'Client & Fils <SARL>', party_tax_id: '1234567/A&M/000',
      invoice_reference: 'FAC-1 & <2>', gross_amount: 100, rate_percent: 1.5
    });
    expect(cert.status).toBe(201);

    const xml = await request(app).get(`/api/withholding/${cert.body.id}/tej-xml`);
    expect(xml.status).toBe(200);
    expect(xml.text).toContain('FAC-1 &amp; &lt;2&gt;');
    expect(xml.text).toContain('Client &amp; Fils &lt;SARL&gt;');
    expect(xml.text).toContain('1234567/A&amp;M/000');
    expect(xml.text).not.toContain('<![CDATA[');
    expect(/&(?!amp;|lt;|gt;|quot;|apos;)/.test(xml.text)).toBe(false);
  });

  it('R-04 exports a month as a ZIP of one XML per certificate', async () => {
    seed();
    const day = businessDateISO();
    const [year, month] = day.split('-');

    await request(app).post('/api/withholding').send({
      direction: 'RECEIVED', party_type: 'CUSTOMER', party_name: 'Client A',
      invoice_reference: 'FAC-A', gross_amount: 100, rate_percent: 1.5, operation_date: day
    });
    await request(app).post('/api/withholding').send({
      direction: 'ISSUED', party_type: 'SUPPLIER', party_name: 'Fournisseur B',
      invoice_reference: 'FAC-B', gross_amount: 200, rate_percent: 5, operation_date: day
    });

    const zip = await request(app)
      .get(`/api/withholding/export/tej-xml?year=${year}&month=${Number(month)}`)
      .buffer(true)
      .parse((res: any, cb: any) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(zip.status).toBe(200);
    expect(zip.headers['content-type']).toContain('application/zip');
    expect(Buffer.isBuffer(zip.body)).toBe(true);
    expect(zip.body.slice(0, 2).toString()).toBe('PK');
    const text = zip.body.toString('latin1');
    expect(text).toContain('-TEJ.xml');
    expect(text).toContain('CRS-');

    const badParams = await request(app).get('/api/withholding/export/tej-xml?year=abc&month=99');
    expect(badParams.status).toBe(400);

    const emptyMonth = await request(app).get('/api/withholding/export/tej-xml?year=2020&month=1');
    expect(emptyMonth.status).toBe(404);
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

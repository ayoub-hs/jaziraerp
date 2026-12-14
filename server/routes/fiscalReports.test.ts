import { beforeEach, describe, expect, it } from 'vitest';
import {
  app,
  request,
  resetTestDb,
  unauthenticatedRequest
} from '../../tests/testApp.js';
import { businessDateISO } from '../utils/businessDate.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';

async function seedSale(sessionId = 'ses-report'): Promise<any> {
  const res = await request(app).post('/api/sales').send({
    session_id: sessionId,
    document_type: 'FACTURE',
    items: [{ sku_id: 'prod-report', quantity: 1, unit_price: 10 }],
    // T10: every facture now carries the 1.000 DT timbre on top of its TTC.
    cash_paid: 11,
    cash_tendered: 11
  });
  expect(res.status).toBe(201);
  return res.body;
}

describe('Fiscal reports', () => {
  let today: string;

  beforeEach(() => {
    const db = resetTestDb();
    today = businessDateISO();
    const now = new Date().toISOString();
    seedSku(db, {
      skuId: 'prod-report',
      productName: 'Produit Rapport',
      retailPrice: 10,
      wholesalePrice: 8,
      costReference: 5,
      stockQty: 100,
      stockCost: 5
    });
    db.prepare(`
      INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
      VALUES ('ses-report', 'SES-REPORT', 'Countertop', ?, 0, 0, 'OPEN')
    `).run(now);
  });

  it('computes a draft VAT return from sales and refunds', async () => {
    await seedSale();
    const second = await seedSale();

    const refund = await request(app)
      .post(`/api/sales/${second.id}/refund`)
      .send({
        session_id: 'ses-report',
        items: second.items.map((item: any) => ({ sale_item_id: item.id, quantity: item.quantity })),
        cash_refunded: 10,
        reason: 'Rapport TVA test'
      });
    expect(refund.status).toBe(201);

    const report = await request(app).get(
      `/api/reports/vat-return?from=${today}&to=${today}`
    );
    expect(report.status).toBe(200);
    expect(report.body.kind).toBe('VAT_RETURN');
    expect(report.body.status).toBe('DRAFT');
    expect(report.body.sales.ht).toBe(16.806);
    expect(report.body.sales.vat).toBe(3.194);
    expect(report.body.refunds.ht).toBe(8.403);
    expect(report.body.refunds.vat).toBe(1.597);
    expect(report.body.net_sales.ht).toBe(8.403);
    expect(report.body.net_sales.vat).toBe(1.597);
    expect(report.body.vat_due).toBe(1.597);
  });

  it('groups issued withholding certificates by TEJ operation code', async () => {
    const cert = await request(app).post('/api/withholding').send({
      direction: 'ISSUED',
      party_type: 'SUPPLIER',
      party_name: 'Fournisseur Rapport',
      party_tax_id: '9876543B',
      party_address: 'Sfax',
      party_email: 'compta@rapport.tn',
      beneficiary_phone: '+216 74 000 000',
      beneficiary_id_type: 'MF',
      beneficiary_category: 'PM',
      beneficiary_resident: 1,
      operation_date: today,
      gross_amount: 1000,
      rate_percent: 1.5,
      ht_amount: 1000,
      vat_amount: 0,
      ttc_amount: 1000,
      tej_operation_code: 'RS7_000001',
      fiscal_year: today.slice(0, 4)
    });
    expect(cert.status).toBe(201);

    const [year, month] = today.split('-');
    const report = await request(app).get(
      `/api/reports/withholding-return?year=${Number(year)}&month=${Number(month)}`
    );
    expect(report.status).toBe(200);
    expect(report.body.kind).toBe('WITHHOLDING_RETURN');
    expect(report.body.certificate_count).toBe(1);
    expect(report.body.totals.withheld_amount).toBe(15);
    expect(report.body.rows[0]).toMatchObject({
      operation_code: 'RS7_000001',
      certificate_count: 1,
      withheld_amount: 15
    });
    expect(report.body.unmapped_count).toBe(0);
  });

  it('keeps fiscal reports admin-only', async () => {
    const vat = await unauthenticatedRequest(app).get(
      `/api/reports/vat-return?from=${today}&to=${today}`
    );
    expect(vat.status).toBe(401);
    const withholding = await unauthenticatedRequest(app).get(
      `/api/reports/withholding-return?year=2026&month=11`
    );
    expect(withholding.status).toBe(401);
  });
});

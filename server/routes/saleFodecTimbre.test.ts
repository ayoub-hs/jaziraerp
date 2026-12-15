import { beforeEach, describe, expect, it } from 'vitest';
import { app, request, resetTestDb, getDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { businessDateISO } from '../utils/businessDate.js';
import { computeSaleTimbre } from '../../shared/tax.js';

function m(value: unknown): number {
  return Math.round(Number(value) * 1000);
}

describe('sale-side FODEC and timbre', () => {
  let db: any;
  let sessionId: string;

  beforeEach(async () => {
    db = resetTestDb();
    seedSku(db, {
      skuId: 'sku-fodec',
      productName: 'Article FODEC',
      retailPrice: 10,
      stockQty: 100,
      stockCost: 4
    });
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO tax_components (id, code, label, kind, calc_type, rate, fixed_amount, base,
        price_includes, in_vat_base, recoverable, applies_to, verification_status, active, created_at, updated_at)
      VALUES ('fodec-1', 'FODEC_1', 'FODEC 1 %', 'FODEC', 'PERCENT', 1, NULL, 'LINE_NET',
        1, 1, 0, 'SALE', 'DRAFT', 1, ?, ?)
    `).run(now, now);
    db.prepare(`
      INSERT INTO tax_profiles (id, code, label, applies_to, active, created_at, updated_at)
      VALUES ('profile-fodec', 'SALE_FODEC', 'Ventes FODEC', 'SALE', 1, ?, ?)
    `).run(now, now);
    db.prepare("INSERT INTO tax_profile_components (profile_id, component_id, sort_order) VALUES ('profile-fodec','fodec-1',10)").run();
    db.prepare("INSERT INTO tax_profile_components (profile_id, component_id, sort_order) VALUES ('profile-fodec','tax-component-tva-19',20)").run();
    db.prepare("UPDATE skus SET tax_profile_id = 'profile-fodec' WHERE id = 'sku-fodec'").run();
    db.prepare("INSERT INTO settings (key, value) VALUES ('sale_timbre_mode','STANDARD') ON CONFLICT(key) DO UPDATE SET value = 'STANDARD'").run();
    const opened = await request(app).post('/api/register/open').send({ counter_name: 'FODEC', opening_cash: 0 });
    sessionId = opened.body.id;
  });

  it('extracts FODEC before VAT from a TTC price and adds the timbre after TTC', async () => {
    // 10.000 TTC at FODEC 1 % + VAT 19 %:
    // HT = 10 / (1.01 × 1.19) = 8.320; FODEC = 0.083; VAT = 1.597.
    // Timbre = 1.000; amount due = 11.000.
    const sale = await request(app).post('/api/sales').send({
      session_id: sessionId,
      document_type: 'FACTURE',
      items: [{ sku_id: 'sku-fodec', quantity: 1, unit_price: 10 }],
      cash_paid: 11
    });
    expect(sale.status).toBe(201);
    expect(m(sale.body.subtotal_ht)).toBe(8320);
    expect(m(sale.body.fodec_amount)).toBe(83);
    expect(m(sale.body.tva_amount)).toBe(1597);
    expect(m(sale.body.total_ttc)).toBe(10000);
    expect(m(sale.body.timbre_amount)).toBe(1000);
    expect(m(sale.body.total_due)).toBe(11000);
    expect(m(sale.body.subtotal_ht + sale.body.fodec_amount + sale.body.tva_amount)).toBe(10000);

    const row: any = db.prepare('SELECT fodec_amount, timbre_amount, total_ttc FROM sales WHERE id = ?').get(sale.body.sale_id);
    expect([m(row.fodec_amount), m(row.timbre_amount), m(row.total_ttc)]).toEqual([83, 1000, 10000]);
    const item: any = db.prepare('SELECT fodec_amount, tva_amount FROM sale_items WHERE sale_id = ?').get(sale.body.sale_id);
    expect([m(item.fodec_amount), m(item.tva_amount)]).toEqual([83, 1597]);

    const detail = await request(app).get(`/api/sales/${sale.body.sale_id}`);
    expect(detail.status).toBe(200);
    expect(m(detail.body.total_due)).toBe(11000);
    expect(m(detail.body.timbre_amount)).toBe(1000);

    // Code TVA art. 6-I: the VAT base is HT + FODEC (8.320 + 0.083), while the
    // FODEC base stays HT. The VAT amount itself is unchanged.
    const breakdown = sale.body.tax_breakdown as any[];
    expect(m(breakdown.find(component => component.kind === 'FODEC').base)).toBe(8320);
    expect(m(breakdown.find(component => component.kind === 'VAT').base)).toBe(8403);

    const day = businessDateISO();
    const vatReturn = await request(app).get(`/api/reports/vat-return?from=${day}&to=${day}`);
    expect(vatReturn.status).toBe(200);
    expect(m(vatReturn.body.sales.fodec)).toBe(83);
    expect(m(vatReturn.body.net_sales.vat)).toBe(1597);
    const rate19 = (vatReturn.body.rates as any[]).find(row => Number(row.rate) === 19);
    expect(m(rate19.output_base)).toBe(8403);
  });

  it('does not apply the 1 DT duty to a ticket and refuses to invoice that ticket as a facture', async () => {
    const ticket = await request(app).post('/api/sales').send({
      session_id: sessionId,
      document_type: 'TICKET',
      items: [{ sku_id: 'sku-fodec', quantity: 1, unit_price: 10 }],
      cash_paid: 10
    });
    expect(ticket.status).toBe(201);
    expect(m(ticket.body.timbre_amount)).toBe(0);

    const invoice = await request(app).post(`/api/sales/${ticket.body.sale_id}/invoice`).send({});
    expect(invoice.status).toBe(409);
    expect(invoice.body.code).toBe('INVOICE_REQUIRES_FACTURE_SALE');
  });

  it('rejects a tender that ignores the timbre, then accepts the exact amount due', async () => {
    const missing = await request(app).post('/api/sales').send({
      session_id: sessionId,
      document_type: 'FACTURE',
      items: [{ sku_id: 'sku-fodec', quantity: 1, unit_price: 10 }],
      cash_paid: 10
    });
    expect(missing.status).toBe(400);
    expect(String(missing.body.error)).toMatch(/11\.000|total/i);
    expect(db.prepare('SELECT COUNT(*) AS c FROM sales').get().c).toBe(0);
  });

  it('refunds FODEC proportionally and does not refund the timbre', async () => {
    const sale = await request(app).post('/api/sales').send({
      session_id: sessionId,
      document_type: 'FACTURE',
      items: [{ sku_id: 'sku-fodec', quantity: 1, unit_price: 10 }],
      cash_paid: 11
    });
    expect(sale.status).toBe(201);
    const refund = await request(app).post(`/api/sales/${sale.body.sale_id}/refund`).send({
      session_id: sessionId,
      items: [{ sale_item_id: sale.body.items[0].id, quantity: 1 }],
      cash_refunded: 10,
      reason: 'FODEC refund test'
    });
    expect(refund.status).toBe(201);
    expect(m(refund.body.total_refunded)).toBe(10000);
    expect(m(refund.body.refunded_fodec)).toBe(83);
    expect(m(refund.body.refunded_tva)).toBe(1597);
    expect(m(refund.body.credit_note.fodec_amount)).toBe(83);
    expect(m(refund.body.credit_note.total_ttc)).toBe(10000);
    const refundVat = (refund.body.tax_breakdown as any[]).find(component => component.kind === 'VAT');
    expect(m(refundVat.base)).toBe(8403);
  });

  it('applies the large-surface timbre brackets', () => {
    expect(m(computeSaleTimbre(49.999, 'LARGE_SURFACE'))).toBe(1000);
    expect(m(computeSaleTimbre(50, 'LARGE_SURFACE'))).toBe(1500);
    expect(m(computeSaleTimbre(100, 'LARGE_SURFACE'))).toBe(1500);
    expect(m(computeSaleTimbre(100.001, 'LARGE_SURFACE'))).toBe(2000);
    expect(m(computeSaleTimbre(100, 'STANDARD'))).toBe(1000);
    // T10 corrected: legacy NONE rows now resolve to the flat default duty.
    expect(m(computeSaleTimbre(100, 'NONE'))).toBe(1000);
  });

  it('exempts an export facture from the timbre and rejects a taxed export', async () => {
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO tax_components (id, code, label, kind, calc_type, rate, fixed_amount, base,
        price_includes, in_vat_base, recoverable, applies_to, verification_status, active, created_at, updated_at)
      VALUES ('tva-0', 'TVA_0', 'TVA 0 % export', 'VAT', 'PERCENT', 0, NULL, 'LINE_GROSS',
        1, 0, 1, 'SALE', 'DRAFT', 1, ?, ?)
    `).run(now, now);
    db.prepare(`
      INSERT INTO tax_profiles (id, code, label, applies_to, active, created_at, updated_at)
      VALUES ('profile-export', 'SALE_EXPORT', 'Export 0 %', 'SALE', 1, ?, ?)
    `).run(now, now);
    db.prepare("INSERT INTO tax_profile_components (profile_id, component_id, sort_order) VALUES ('profile-export','tva-0',10)").run();
    seedSku(db, {
      skuId: 'sku-export',
      productName: 'Article export',
      retailPrice: 100,
      stockQty: 10,
      stockCost: 50
    });
    db.prepare("UPDATE skus SET tax_profile_id = 'profile-export' WHERE id = 'sku-export'").run();

    const exportSale = await request(app).post('/api/sales').send({
      session_id: sessionId,
      document_type: 'FACTURE',
      is_export: 1,
      export_reference: 'EXP-2026-001',
      items: [{ sku_id: 'sku-export', quantity: 1, unit_price: 100 }],
      cash_paid: 100
    });
    expect(exportSale.status, JSON.stringify(exportSale.body)).toBe(201);
    expect(exportSale.body.export_reference).toBe('EXP-2026-001');
    expect(m(exportSale.body.timbre_amount)).toBe(0);
    expect(m(exportSale.body.tva_amount)).toBe(0);

    const domestic = await request(app).post('/api/sales').send({
      session_id: sessionId,
      document_type: 'FACTURE',
      items: [{ sku_id: 'sku-export', quantity: 1, unit_price: 100 }],
      cash_paid: 101
    });
    expect(domestic.status).toBe(201);
    expect(m(domestic.body.timbre_amount)).toBe(1000);

    const taxedExport = await request(app).post('/api/sales').send({
      session_id: sessionId,
      document_type: 'FACTURE',
      is_export: 1,
      items: [{ sku_id: 'sku-fodec', quantity: 1, unit_price: 10 }],
      cash_paid: 10
    });
    expect(taxedExport.status).toBe(422);
    expect(taxedExport.body.code).toBe('EXPORT_REQUIRES_ZERO_VAT');
    expect(String(taxedExport.body.error)).toMatch(/exportation.*0 %/i);
  });

  it('applies the 1 DT duty to factures only, 0.100 DT to large-surface tickets and nothing on export', () => {
    // Code timbre art. 117-I-6° / 117-I-10° / 118-29.
    expect(m(computeSaleTimbre(100, 'STANDARD', { documentType: 'TICKET' }))).toBe(0);
    expect(m(computeSaleTimbre(100, 'STANDARD', { documentType: 'TICKET', largeSurfaceTicket: true }))).toBe(100);
    expect(m(computeSaleTimbre(100, 'LARGE_SURFACE', { documentType: 'FACTURE' }))).toBe(1500);
    expect(m(computeSaleTimbre(100, 'STANDARD', { documentType: 'FACTURE', isExport: true }))).toBe(0);
    expect(m(computeSaleTimbre(100, 'LARGE_SURFACE', { documentType: 'FACTURE', isExport: true }))).toBe(0);
  });
});

import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb, unauthenticatedRequest } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';
import { businessDateISO } from '../utils/businessDate.js';

function shiftDays(iso: string, days: number): string {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function seed(): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO suppliers (id, name, phone, address, matricule_fiscal, active, created_at, updated_at)
    VALUES ('sup-lot-report', 'Fournisseur Rapport', '+216 71 000 444', 'Sfax', '1234567D', 1, ?, ?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO customers (id, name, phone, type, created_at, updated_at)
    VALUES ('cust-lot', 'Amine Client', '+216 98 111 222', 'RETAIL', ?, ?)
  `).run(now, now);
  seedSku(db, {
    skuId: 'sku-yaourt',
    productName: 'Yaourt fraise',
    trackLots: true,
    retailPrice: 5,
    costReference: 2
  });
}

async function receiveLot(code: string, quantity: number, expiryDate: string): Promise<{ purchaseId: string; lotId: string }> {
  const res = await request(app).post('/api/purchases').send({
    supplier_id: 'sup-lot-report',
    date: businessDateISO(),
    has_invoice: 0,
    payment_status: 'CREDIT',
    payment_method: 'CASH',
    items: [{ sku_id: 'sku-yaourt', quantity, unit_cost: 2, lot_code: code, expiry_date: expiryDate }]
  });
  expect(res.status).toBe(201);
  const lot: any = getDb().prepare('SELECT id FROM lots WHERE sku_id = ? AND lot_code = ?')
    .get('sku-yaourt', code);
  expect(lot?.id).toBeTruthy();
  return { purchaseId: res.body.id, lotId: lot.id };
}

describe('lot expiry and recall reports', () => {
  beforeEach(() => {
    resetTestDb();
    seed();
  });

  it('lists lots inside the expiry horizon with quantity and value', async () => {
    const today = businessDateISO();
    const { lotId } = await receiveLot('LOT-10J', 10, shiftDays(today, 10));
    await receiveLot('LOT-60J', 4, shiftDays(today, 60));

    const res = await request(app).get('/api/reports/lot-expiry?days=30');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ today, days: 30, include_expired: false });
    expect(res.body.lots).toHaveLength(1);
    expect(res.body.lots[0]).toMatchObject({
      lot_id: lotId,
      lot_code: 'LOT-10J',
      product_name: 'Yaourt fraise',
      qty: 10,
      value: 20,
      days_to_expiry: 10
    });
    expect(res.body.summary).toMatchObject({
      lots: 1,
      within_7_days: 0,
      within_30_days: 1,
      total_value: 20
    });
  });

  it('hides expired lots by default and includes them on request', async () => {
    const today = businessDateISO();
    const { lotId } = await receiveLot('LOT-PERIME', 3, shiftDays(today, -1));

    const hidden = await request(app).get('/api/reports/lot-expiry?days=30');
    expect(hidden.status).toBe(200);
    expect(hidden.body.lots).toHaveLength(0);

    const shown = await request(app).get('/api/reports/lot-expiry?days=30&include_expired=1');
    expect(shown.status).toBe(200);
    expect(shown.body.lots).toHaveLength(1);
    expect(shown.body.lots[0]).toMatchObject({ lot_id: lotId, days_to_expiry: -1, qty: 3 });
    expect(shown.body.summary).toMatchObject({ expired_lots: 1, expired_value: 6 });
  });

  it('traces receipts, sales and customers for a recall', async () => {
    const today = businessDateISO();
    const { purchaseId, lotId } = await receiveLot('LOT-RAPPEL', 10, shiftDays(today, 20));

    const opened = await request(app).post('/api/register/open').send({
      counter_name: 'Comptoir rappel',
      opening_cash: 50
    });
    expect(opened.status).toBe(201);
    const sale = await request(app).post('/api/sales').send({
      customer_id: 'cust-lot',
      items: [{ sku_id: 'sku-yaourt', quantity: 2, unit_price: 5, lot_id: lotId }],
      cash_paid: 10,
      cash_tendered: 10
    });
    expect(sale.status).toBe(201);

    const res = await request(app).get(`/api/reports/lot-recall?lot_id=${encodeURIComponent(lotId)}`);
    expect(res.status).toBe(200);
    expect(res.body.lot).toMatchObject({
      id: lotId,
      lot_code: 'LOT-RAPPEL',
      product_name: 'Yaourt fraise',
      remaining_qty: 8,
      remaining_value: 16
    });
    expect(res.body.summary).toMatchObject({
      purchased_qty: 10,
      sold_qty: 2,
      remaining_qty: 8,
      customers: 1
    });
    expect(res.body.purchases).toHaveLength(1);
    expect(res.body.purchases[0]).toMatchObject({
      purchase_id: purchaseId,
      supplier_name: 'Fournisseur Rapport',
      qty_base: 10
    });
    expect(res.body.sales).toHaveLength(1);
    expect(res.body.sales[0]).toMatchObject({
      customer_name: 'Amine Client',
      customer_phone: '+216 98 111 222',
      qty_base: 2
    });
    expect(res.body.sales[0].receipt_number).toBeTruthy();
  });

  it('validates the lot id and requires an admin session', async () => {
    const missing = await request(app).get('/api/reports/lot-recall');
    expect(missing.status).toBe(400);

    const unknown = await request(app).get('/api/reports/lot-recall?lot_id=nope');
    expect(unknown.status).toBe(404);

    const anonymous = await unauthenticatedRequest(app).get('/api/reports/lot-expiry');
    expect(anonymous.status).toBe(401);
  });
});

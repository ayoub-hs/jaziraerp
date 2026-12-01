import { beforeEach, describe, expect, it } from 'vitest';
import { app, request, resetTestDb, getDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';

function setModules(modules: string[]): void {
  getDb()
    .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('enabled_modules', ?)")
    .run(JSON.stringify(modules));
}

function seedSessionAndSku(): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
    VALUES ('ses-reseller', 'SES-RESELLER', 'Countertop', ?, 0, 0, 'OPEN')
  `).run(now);
  seedSku(db, {
    skuId: 'sku-reseller',
    productName: 'Produit reseller',
    retailPrice: 10,
    wholesalePrice: 8,
    stockQty: 100,
    stockCost: 5
  });
}

function insertCustomer(id: string, type: 'RETAIL' | 'WHOLESALE' | 'RESELLER', discount = 0): void {
  const now = new Date().toISOString();
  getDb().prepare(`
    INSERT INTO customers (id, name, type, reseller_discount_percent, wallet_balance, created_at, updated_at)
    VALUES (?, ?, ?, ?, 0, ?, ?)
  `).run(id, `Client ${id}`, type, discount, now, now);
}

describe('reseller capability', () => {
  beforeEach(() => {
    resetTestDb();
    setModules([]);
  });

  it('rejects a new RESELLER customer while the capability is off', async () => {
    const res = await request(app).post('/api/customers').send({
      name: 'Revendeur désactivé',
      type: 'RESELLER',
      reseller_discount_percent: 10
    });

    expect(res.status).toBe(422);
    expect(res.body.code).toBe('RESELLER_DISABLED');
  });

  it('keeps WHOLESALE customers available while reseller is off', async () => {
    const res = await request(app).post('/api/customers').send({
      name: 'Grossiste',
      type: 'WHOLESALE'
    });

    expect(res.status).toBe(201);
    expect(res.body.type).toBe('WHOLESALE');
  });

  it('lets an existing reseller keep its record and discount while off, but not change the discount', async () => {
    setModules(['reseller']);
    const created = await request(app).post('/api/customers').send({
      name: 'Revendeur existant',
      type: 'RESELLER',
      reseller_discount_percent: 15
    });
    expect(created.status).toBe(201);

    setModules([]);
    const renamed = await request(app)
      .put(`/api/customers/${created.body.id}`)
      .send({ name: 'Revendeur existant modifié' });
    expect(renamed.status).toBe(200);
    expect(Number(renamed.body.reseller_discount_percent)).toBe(15);

    const changedDiscount = await request(app)
      .put(`/api/customers/${created.body.id}`)
      .send({ reseller_discount_percent: 20 });
    expect(changedDiscount.status).toBe(422);
    expect(changedDiscount.body.code).toBe('RESELLER_DISABLED');
  });

  it('rejects changing a customer to RESELLER while off and allows changing away', async () => {
    setModules(['reseller']);
    const created = await request(app).post('/api/customers').send({
      name: 'Revendeur',
      type: 'RESELLER',
      reseller_discount_percent: 15
    });
    expect(created.status).toBe(201);

    setModules([]);
    const wholesale = await request(app).post('/api/customers').send({
      name: 'Grossiste',
      type: 'WHOLESALE'
    });
    expect(wholesale.status).toBe(201);

    const promote = await request(app)
      .put(`/api/customers/${wholesale.body.id}`)
      .send({ type: 'RESELLER' });
    expect(promote.status).toBe(422);
    expect(promote.body.code).toBe('RESELLER_DISABLED');

    const demote = await request(app)
      .put(`/api/customers/${created.body.id}`)
      .send({ type: 'WHOLESALE' });
    expect(demote.status).toBe(200);
    expect(demote.body.type).toBe('WHOLESALE');
    expect(Number(demote.body.reseller_discount_percent)).toBe(0);
  });

  it('prices a reseller at wholesale when the capability is off', async () => {
    seedSessionAndSku();
    insertCustomer('cust-reseller-off', 'RESELLER', 20);

    const sale = await request(app).post('/api/sales').send({
      session_id: 'ses-reseller',
      customer_id: 'cust-reseller-off',
      items: [{ sku_id: 'sku-reseller', quantity: 1, unit_price: 8 }],
      cash_paid: 8
    });

    expect(sale.status).toBe(201);
    const line: any = getDb()
      .prepare('SELECT unit_price, catalog_unit_price, overridden FROM sale_items WHERE sale_id = ?')
      .get(sale.body.id);
    expect(line.unit_price).toBe(8);
    expect(line.catalog_unit_price).toBe(8);
    expect(line.overridden).toBe(0);
  });

  it('prices a reseller with the negotiated discount when the capability is on', async () => {
    setModules(['reseller']);
    seedSessionAndSku();
    insertCustomer('cust-reseller-on', 'RESELLER', 20);

    const sale = await request(app).post('/api/sales').send({
      session_id: 'ses-reseller',
      customer_id: 'cust-reseller-on',
      items: [{ sku_id: 'sku-reseller', quantity: 1, unit_price: 6.4 }],
      cash_paid: 6.4
    });

    expect(sale.status).toBe(201);
    const line: any = getDb()
      .prepare('SELECT unit_price, catalog_unit_price, overridden FROM sale_items WHERE sale_id = ?')
      .get(sale.body.id);
    expect(line.unit_price).toBe(6.4);
    expect(line.catalog_unit_price).toBe(6.4);
    expect(line.overridden).toBe(0);
  });
});

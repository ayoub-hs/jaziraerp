import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';
import { businessDateISO } from '../utils/businessDate.js';

function seedPurchaseTax(): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO tax_components (
      id, code, label, kind, calc_type, rate, fixed_amount, base,
      price_includes, in_vat_base, recoverable, applies_to,
      legal_reference, verification_status, verified_by, verified_at,
      effective_from, effective_to, active, notes, created_at, updated_at
    ) VALUES ('pc-vat-19', 'PUR_VAT_19', 'TVA achat 19% test', 'VAT', 'PERCENT', 19, NULL, 'LINE_NET',
      0, 0, 1, 'PURCHASE', 'Test', 'DRAFT', NULL, NULL, NULL, NULL, 1, NULL, ?, ?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO tax_profiles (id, code, label, applies_to, active, notes, created_at, updated_at)
    VALUES ('pp-vat-19', 'PURCHASE_STANDARD', 'Achats TVA 19% test', 'PURCHASE', 1, NULL, ?, ?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO tax_profile_components (profile_id, component_id, sort_order)
    VALUES ('pp-vat-19', 'pc-vat-19', 10)
  `).run();
  db.prepare(`
    INSERT INTO settings (key, value) VALUES ('default_purchase_tax_profile_id', 'pp-vat-19')
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run();
}

function seedInventory(): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO suppliers (id, name, phone, address, matricule_fiscal, active, created_at, updated_at)
    VALUES ('sup-ret', 'Fournisseur Retour', '+216 71 000 111', 'Sfax', '1234567A', 1, ?, ?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO raw_materials (id, name, category, unit, stock_quantity, low_stock_threshold, latest_purchase_cost, active, created_at, updated_at)
    VALUES ('mat-ret', 'Matiere Retour', 'Test', 'kg', 100, 0, 5, 1, ?, ?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO products (id, name, stock_quantity, low_stock_threshold, cost_reference, retail_price, wholesale_price, active, created_at, updated_at)
    VALUES ('prod-ret', 'Produit Retour', 10, 0, 20, 30, 25, 1, ?, ?)
  `).run(now, now);
}

async function createPurchase(options: { paymentStatus?: 'PAID' | 'CREDIT' } = {}): Promise<any> {
  const today = businessDateISO();
  const res = await request(app).post('/api/purchases').send({
    supplier_id: 'sup-ret',
    date: today,
    payment_status: options.paymentStatus || 'CREDIT',
    payment_method: 'CASH',
    cash_paid: options.paymentStatus === 'PAID' ? 833 : 0,
    items: [
      { item_type: 'RAW_MATERIAL', material_id: 'mat-ret', quantity: 100, unit_cost: 5 },
      { item_type: 'RESALE_PRODUCT', product_id: 'prod-ret', quantity: 10, unit_cost: 20 }
    ]
  });
  expect(res.status).toBe(201);
  const detail = await request(app).get(`/api/purchases/${res.body.id}`);
  expect(detail.status).toBe(200);
  return { ...res.body, items: detail.body.items };
}

function findItem(purchase: any, type: string): any {
  return purchase.items.find((item: any) => item.item_type === type);
}

describe('Purchase returns and supplier credit notes', () => {
  beforeEach(() => {
    resetTestDb();
    seedPurchaseTax();
    seedInventory();
  });

  it('creates an AVF return, reverses stock and reduces the supplier debt', async () => {
    const purchase = await createPurchase();
    const material = findItem(purchase, 'RAW_MATERIAL');
    const product = findItem(purchase, 'RESALE_PRODUCT');

    expect(purchase.total_amount).toBe(833);
    expect(purchase.debt_ticket.remaining_amount).toBe(833);

    const returned = await request(app)
      .post(`/api/purchases/${purchase.id}/returns`)
      .send({
        date: businessDateISO(),
        reason: 'Marchandise endommagée',
        items: [
          { purchase_item_id: material.id, quantity: 10 },
          { purchase_item_id: product.id, quantity: 2 }
        ]
      });

    expect(returned.status).toBe(201);
    expect(returned.body.return.return_number).toMatch(/^AVF-\d{8}-0001$/);
    expect(returned.body.return.subtotal_ht).toBe(90);
    expect(returned.body.return.tva_amount).toBe(17.1);
    expect(returned.body.return.total_ttc).toBe(107.1);
    expect(returned.body.return.debt_reduced).toBe(107.1);
    expect(returned.body.return.credit_added).toBe(0);
    expect(returned.body.supplier_credit_balance).toBe(0);

    const db = getDb();
    expect((db.prepare('SELECT stock_quantity FROM raw_materials WHERE id = ?').get('mat-ret') as any).stock_quantity).toBe(190);
    expect((db.prepare('SELECT stock_quantity FROM products WHERE id = ?').get('prod-ret') as any).stock_quantity).toBe(18);
    expect((db.prepare('SELECT remaining_amount, status FROM supplier_debt_tickets WHERE purchase_id = ?').get(purchase.id) as any))
      .toMatchObject({ remaining_amount: 725.9, status: 'PARTIALLY_PAID' });

    const detail = await request(app).get(`/api/purchases/${purchase.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.returned_total).toBe(107.1);
    expect(detail.body.cash_paid).toBe(0);
    expect(detail.body.debt_remaining).toBe(725.9);
    expect(detail.body.returns).toHaveLength(1);
    const detailMaterial = detail.body.items.find((item: any) => item.id === material.id);
    expect(detailMaterial).toMatchObject({ returned_quantity: 10, returnable_quantity: 90 });
    const detailProduct = detail.body.items.find((item: any) => item.id === product.id);
    expect(detailProduct).toMatchObject({ returned_quantity: 2, returnable_quantity: 8 });
  });

  it('voids a purchase with a full return, stock reversal and audit', async () => {
    const purchase = await createPurchase();
    const material = findItem(purchase, 'RAW_MATERIAL');
    const product = findItem(purchase, 'RESALE_PRODUCT');

    const voided = await request(app)
      .post(`/api/purchases/${purchase.id}/void`)
      .send({ reason: 'Mauvais fournisseur' });
    expect(voided.status).toBe(201);
    expect(voided.body.purchase.voided_at).toBeTruthy();
    expect(voided.body.purchase.void_reason).toBe('Mauvais fournisseur');
    expect(voided.body.return.return_number).toMatch(/^AVF-/);

    const materialAfter: any = getDb().prepare('SELECT stock_quantity FROM raw_materials WHERE id = ?').get(material.material_id);
    const productAfter: any = getDb().prepare('SELECT stock_quantity FROM products WHERE id = ?').get(product.product_id);
    expect(materialAfter.stock_quantity).toBe(100);
    expect(productAfter.stock_quantity).toBe(10);

    const ticket: any = getDb().prepare('SELECT remaining_amount FROM supplier_debt_tickets WHERE purchase_id = ?').get(purchase.id);
    expect(ticket.remaining_amount).toBe(0);

    const audit: any = getDb().prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action = 'PURCHASE_VOIDED' AND entity_id = ?").get(purchase.id);
    expect(audit.c).toBe(1);

    const again = await request(app).post(`/api/purchases/${purchase.id}/void`).send({ reason: 'Doublon' });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('ALREADY_VOIDED');

    const returnAgain = await request(app)
      .post(`/api/purchases/${purchase.id}/returns`)
      .send({ date: businessDateISO(), reason: 'Doublon', items: [{ purchase_item_id: material.id, quantity: 1 }] });
    expect(returnAgain.status).toBe(409);
    expect(returnAgain.body.code).toBe('PURCHASE_VOIDED');
  });

  it('rejects a duplicate supplier invoice number', async () => {
    const today = businessDateISO();
    const payload = {
      supplier_id: 'sup-ret',
      date: today,
      payment_status: 'CREDIT',
      supplier_invoice_number: 'INV-DUP-1',
      items: [{ item_type: 'RAW_MATERIAL', material_id: 'mat-ret', quantity: 1, unit_cost: 5 }]
    };
    const first = await request(app).post('/api/purchases').send(payload);
    expect(first.status).toBe(201);
    const second = await request(app).post('/api/purchases').send(payload);
    expect(second.status).toBe(409);
    expect(second.body.code).toBe('SUPPLIER_INVOICE_DUPLICATE');
  });

  it('lands exactly on the purchase totals after returning everything', async () => {
    const purchase = await createPurchase();
    const material = findItem(purchase, 'RAW_MATERIAL');
    const product = findItem(purchase, 'RESALE_PRODUCT');

    const first = await request(app)
      .post(`/api/purchases/${purchase.id}/returns`)
      .send({
        date: businessDateISO(),
        reason: 'Premier retour',
        items: [
          { purchase_item_id: material.id, quantity: 10 },
          { purchase_item_id: product.id, quantity: 2 }
        ]
      });
    expect(first.status).toBe(201);

    const second = await request(app)
      .post(`/api/purchases/${purchase.id}/returns`)
      .send({
        date: businessDateISO(),
        reason: 'Solde du retour',
        items: [
          { purchase_item_id: material.id, quantity: 90 },
          { purchase_item_id: product.id, quantity: 8 }
        ]
      });
    expect(second.status).toBe(201);

    const totalReturned = second.body.return.subtotal_ht + first.body.return.subtotal_ht;
    expect(totalReturned).toBe(700);
    expect(second.body.return.total_ttc + first.body.return.total_ttc).toBe(833);

    const db = getDb();
    expect((db.prepare('SELECT remaining_amount, status FROM supplier_debt_tickets WHERE purchase_id = ?').get(purchase.id) as any))
      .toMatchObject({ remaining_amount: 0, status: 'PAID' });
    expect((db.prepare('SELECT stock_quantity FROM raw_materials WHERE id = ?').get('mat-ret') as any).stock_quantity).toBe(100);
    expect((db.prepare('SELECT stock_quantity FROM products WHERE id = ?').get('prod-ret') as any).stock_quantity).toBe(10);

    const overReturn = await request(app)
      .post(`/api/purchases/${purchase.id}/returns`)
      .send({
        date: businessDateISO(),
        reason: 'Trop tard',
        items: [{ purchase_item_id: material.id, quantity: 1 }]
      });
    expect(overReturn.status).toBe(409);
    expect(overReturn.body.error).toMatch(/quantité retournée/i);
  });

  it('adds a supplier credit balance when the purchase was already paid', async () => {
    const purchase = await createPurchase({ paymentStatus: 'PAID' });
    const material = findItem(purchase, 'RAW_MATERIAL');

    const returned = await request(app)
      .post(`/api/purchases/${purchase.id}/returns`)
      .send({
        date: businessDateISO(),
        reason: 'Retour après paiement',
        items: [{ purchase_item_id: material.id, quantity: 10 }]
      });
    expect(returned.status).toBe(201);
    expect(returned.body.return.debt_reduced).toBe(0);
    expect(returned.body.return.credit_added).toBe(59.5);
    expect(returned.body.supplier_credit_balance).toBe(59.5);

    const supplier = await request(app).get('/api/suppliers/sup-ret');
    expect(supplier.status).toBe(200);
    expect(supplier.body.credit_balance).toBe(59.5);
  });

  it('rejects returns that exceed available stock', async () => {
    const purchase = await createPurchase();
    const material = findItem(purchase, 'RAW_MATERIAL');

    const db = getDb();
    db.prepare('UPDATE raw_materials SET stock_quantity = 3 WHERE id = ?').run('mat-ret');

    const returned = await request(app)
      .post(`/api/purchases/${purchase.id}/returns`)
      .send({
        date: businessDateISO(),
        reason: 'Stock insuffisant',
        items: [{ purchase_item_id: material.id, quantity: 5 }]
      });
    expect(returned.status).toBe(409);
    expect(returned.body.error).toMatch(/stock insuffisant/i);
    expect((db.prepare('SELECT stock_quantity FROM raw_materials WHERE id = ?').get('mat-ret') as any).stock_quantity).toBe(3);
  });

  it('is idempotent for the same client request id', async () => {
    const purchase = await createPurchase();
    const material = findItem(purchase, 'RAW_MATERIAL');
    const payload = {
      client_request_id: 'return-idem-1',
      date: businessDateISO(),
      reason: 'Retour idempotent',
      items: [{ purchase_item_id: material.id, quantity: 5 }]
    };

    const first = await request(app).post(`/api/purchases/${purchase.id}/returns`).send(payload);
    const second = await request(app).post(`/api/purchases/${purchase.id}/returns`).send(payload);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body.return.id).toBe(first.body.return.id);

    const db = getDb();
    expect((db.prepare('SELECT stock_quantity FROM raw_materials WHERE id = ?').get('mat-ret') as any).stock_quantity).toBe(195);
    expect((db.prepare('SELECT COUNT(*) as c FROM purchase_returns').get() as any).c).toBe(1);
  });

  it('blocks a return dated in a locked fiscal period', async () => {
    const purchase = await createPurchase();
    const material = findItem(purchase, 'RAW_MATERIAL');
    const today = businessDateISO();
    const periodKey = today.slice(0, 7);

    const lock = await request(app)
      .post(`/api/fiscal/periods/${periodKey}/lock`)
      .send({ notes: 'Test retour' });
    expect(lock.status).toBe(200);

    const returned = await request(app)
      .post(`/api/purchases/${purchase.id}/returns`)
      .send({
        date: today,
        reason: 'Retour bloqué',
        items: [{ purchase_item_id: material.id, quantity: 1 }]
      });
    expect(returned.status).toBe(409);
    expect(returned.body.code).toBe('PERIOD_LOCKED');
  });

  it('nests purchase return VAT into the draft VAT return', async () => {
    const purchase = await createPurchase();
    const material = findItem(purchase, 'RAW_MATERIAL');
    const product = findItem(purchase, 'RESALE_PRODUCT');
    const today = businessDateISO();

    const before = await request(app).get(`/api/reports/vat-return?from=${today}&to=${today}`);
    expect(before.status).toBe(200);
    expect(before.body.purchases.recoverable_vat).toBe(133);

    const returned = await request(app)
      .post(`/api/purchases/${purchase.id}/returns`)
      .send({
        date: today,
        reason: 'Retour total TVA',
        items: [
          { purchase_item_id: material.id, quantity: 100 },
          { purchase_item_id: product.id, quantity: 10 }
        ]
      });
    expect(returned.status).toBe(201);

    const after = await request(app).get(`/api/reports/vat-return?from=${today}&to=${today}`);
    expect(after.status).toBe(200);
    expect(after.body.purchases.recoverable_vat).toBe(0);
    expect(after.body.purchases.returns.recoverable_vat).toBe(133);
    expect(after.body.purchases.returns.ht).toBe(700);
    expect(after.body.vat_due).toBe(0);
  });

  it('lists and prints the supplier credit note', async () => {
    const purchase = await createPurchase();
    const material = findItem(purchase, 'RAW_MATERIAL');
    const created = await request(app)
      .post(`/api/purchases/${purchase.id}/returns`)
      .send({
        date: businessDateISO(),
        reason: 'Retour imprimable',
        items: [{ purchase_item_id: material.id, quantity: 1 }]
      });
    expect(created.status).toBe(201);

    const list = await request(app).get('/api/purchase-returns?search=AVF');
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].return_number).toBe(created.body.return.return_number);
    expect(list.body[0].item_count).toBe(1);

    const detail = await request(app).get(`/api/purchase-returns/${created.body.return.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.supplier_name).toBe('Fournisseur Retour');
    expect(detail.body.purchase_number).toBe(purchase.purchase_number);
    expect(detail.body.shop_name).toBeTruthy();
    expect(detail.body.items).toHaveLength(1);
    expect(detail.body.tax_breakdown.length).toBeGreaterThan(0);
  });
});

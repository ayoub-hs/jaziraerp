import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb, unauthenticatedRequest } from '../../tests/testApp.js';
import { businessDateISO } from '../utils/businessDate.js';
import { seedSku, skuStock } from '../../tests/fixtures/catalogV2.js';
import { recordStockMove, getSkuStock } from '../services/stockLedgerService.js';

/**
 * Phase 5 closure (P5.1): permanent regression tests promoted from the
 * Phase 5 audit probes (docs/audit-2026-12-16-phase5/00_SUMMARY.md).
 * Purely additive coverage — no application behavior changes.
 */

const NOW = () => new Date().toISOString();

/* ---------------- Area 1: purchases / supplier debt ---------------- */

function seedSupplierFixture(): void {
  const db = getDb();
  const now = NOW();
  db.prepare(`
    INSERT INTO suppliers (id, name, phone, address, matricule_fiscal, active, created_at, updated_at)
    VALUES ('sup-p5', 'Fournisseur Phase5', '+216 71 000 555', 'Tunis', '1234567A', 1, ?, ?)
  `).run(now, now);
  seedSku(db, {
    skuId: 'mat-p5', productName: 'Matiere Phase5', baseUom: 'kg',
    isSellable: false, stockRole: 'RAW_MATERIAL', stockQty: 500, stockCost: 5
  });
  db.prepare(`
    INSERT INTO tax_components (
      id, code, label, kind, calc_type, rate, fixed_amount, base,
      price_includes, in_vat_base, recoverable, applies_to,
      legal_reference, verification_status, effective_from, effective_to,
      active, notes, created_at, updated_at
    ) VALUES ('pc-p5-vat', 'PUR_P5_VAT', 'TVA achat P5', 'VAT', 'PERCENT', 19, NULL, 'LINE_NET',
      0, 0, 1, 'PURCHASE', 'Test', 'DRAFT', NULL, NULL, 1, NULL, ?, ?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO tax_profiles (id, code, label, applies_to, active, created_at, updated_at)
    VALUES ('pp-p5-vat', 'PURCHASE_P5', 'Achats P5', 'PURCHASE', 1, ?, ?)
  `).run(now, now);
  db.prepare(`INSERT INTO tax_profile_components (profile_id, component_id, sort_order) VALUES ('pp-p5-vat', 'pc-p5-vat', 10)`).run();
  db.prepare(`
    INSERT INTO settings (key, value) VALUES ('default_purchase_tax_profile_id', 'pp-p5-vat')
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run();
  db.prepare(`
    INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
    VALUES ('ses-p5', 'SES-P5', 'Comptoir', ?, 0, 0, 'OPEN')
  `).run(now);
}

async function createPurchase(opts: { skuId?: string; quantity: number; unitCost: number; paid?: boolean; hasInvoice?: boolean }): Promise<any> {
  const res = await request(app).post('/api/purchases').send({
    supplier_id: 'sup-p5',
    date: businessDateISO(),
    payment_status: opts.paid ? 'PAID' : 'CREDIT',
    payment_method: 'CASH',
    cash_paid: opts.paid ? Math.round(opts.quantity * opts.unitCost * (opts.hasInvoice === false ? 1 : 1.19) * 1000) / 1000 : 0,
    ...(opts.hasInvoice === false ? { has_invoice: 0 } : {}),
    items: [{
      item_type: 'RESALE_PRODUCT',
      sku_id: opts.skuId || 'mat-p5',
      quantity: opts.quantity,
      unit_cost: opts.unitCost
    }]
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
}

async function returnQty(purchaseId: string, quantity: number): Promise<any> {
  const detail = await request(app).get(`/api/purchases/${purchaseId}`);
  const itemId = detail.body.items[0].id;
  const res = await request(app).post(`/api/purchases/${purchaseId}/returns`).send({
    date: businessDateISO(),
    reason: 'Retour régression Phase 5',
    items: [{ purchase_item_id: itemId, quantity }]
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
}

function ticketOf(purchaseId: string): any {
  return getDb().prepare('SELECT * FROM supplier_debt_tickets WHERE purchase_id = ?').get(purchaseId);
}

describe('Phase5 regression — Area 1 purchases/debt', () => {
  beforeEach(() => {
    resetTestDb();
    seedSupplierFixture();
  });

  it('FIFO credit application spans two open tickets and carries the remainder', async () => {
    const paid = await createPurchase({ quantity: 100, unitCost: 5, paid: true });
    await returnQty(paid.id, 30); // credit_added 178.500

    const first = await createPurchase({ quantity: 1, unitCost: 100, paid: false });
    const second = await createPurchase({ quantity: 1, unitCost: 100, paid: false });

    const applied = await request(app)
      .post('/api/suppliers/sup-p5/credit/apply')
      .send({ amount: 150, date: businessDateISO() });
    expect(applied.status, JSON.stringify(applied.body)).toBe(200);
    expect(applied.body.allocations).toHaveLength(2);
    expect(applied.body.supplier_credit_balance).toBe(28.5);
    expect(ticketOf(first.id)).toMatchObject({ remaining_amount: 0 });
    expect(ticketOf(second.id)).toMatchObject({ remaining_amount: 88 });

    const statement = await request(app).get('/api/suppliers/sup-p5/statement');
    expect(statement.body.summary.reconciled).toBe(true);
    expect(statement.body.summary.open_debt).toBe(88);
    expect(statement.body.summary.credit_balance).toBe(28.5);
  });

  it('sequential partial returns on a credit purchase settle the ticket to exactly zero', async () => {
    const purchase = await createPurchase({ quantity: 3, unitCost: 33.333, paid: false });
    const total = Number(purchase.total_amount);
    expect(ticketOf(purchase.id).remaining_amount).toBeCloseTo(total, 3);

    for (let i = 0; i < 3; i += 1) {
      await returnQty(purchase.id, 1);
      const remaining = ticketOf(purchase.id).remaining_amount;
      expect(remaining).toBeGreaterThanOrEqual(0);
      if (i < 2) expect(remaining).toBeGreaterThan(0);
    }
    expect(ticketOf(purchase.id).remaining_amount).toBe(0);

    const stockRow: any = getDb().prepare('SELECT qty FROM stock_levels WHERE sku_id = ?').get('mat-p5');
    expect(Number(stockRow.qty)).toBe(500);
  });

  it('mixed invoice/no-invoice receipts keep origin pools and stock value consistent through sales into negative', async () => {
    const db = getDb();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('fiscal_origin_mode', 'ENABLED')").run();
    seedSku(db, {
      skuId: 'mat-p5-mix', productName: 'Mixte Phase5', baseUom: 'kg',
      isSellable: true, stockRole: 'RAW_MATERIAL', stockQty: 0, stockCost: 0, retailPrice: 10
    });

    await createPurchase({ skuId: 'mat-p5-mix', quantity: 10, unitCost: 2, paid: false });
    await createPurchase({ skuId: 'mat-p5-mix', quantity: 10, unitCost: 4, paid: false, hasInvoice: false });

    const pools = () => db.prepare(`SELECT origin, qty FROM stock_origin_levels WHERE sku_id = 'mat-p5-mix' ORDER BY origin`).all() as any[];
    const level = () => db.prepare(`SELECT qty, value FROM stock_levels WHERE sku_id = 'mat-p5-mix'`).get() as any;
    const sell = async (qty: number, price: number) => {
      const res = await request(app).post('/api/sales').send({
        session_id: 'ses-p5',
        items: [{ sku_id: 'mat-p5-mix', quantity: qty, unit_price: price }],
        cash_paid: Math.round(qty * price * 1000) / 1000,
        cash_tendered: Math.round(qty * price * 1000) / 1000
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      return res.body;
    };

    expect(pools()).toEqual([
      expect.objectContaining({ origin: 'INVOICE', qty: 10 }),
      expect.objectContaining({ origin: 'NO_INVOICE', qty: 10 })
    ]);

    await sell(10, 10);
    expect(pools()).toEqual([
      expect.objectContaining({ origin: 'INVOICE', qty: 10 }),
      expect.objectContaining({ origin: 'NO_INVOICE', qty: 0 })
    ]);

    await sell(5, 10);
    let lvl = level();
    expect(Number(lvl.qty)).toBe(5);
    expect(Number(lvl.value)).toBeCloseTo(10, 3);

    await sell(8, 10);
    lvl = level();
    expect(Number(lvl.qty)).toBe(-3);
    expect(pools().reduce((sum: number, row: any) => sum + Number(row.qty), 0)).toBeCloseTo(Number(lvl.qty), 3);
    expect(Number.isFinite(Number(lvl.value))).toBe(true);

    await createPurchase({ skuId: 'mat-p5-mix', quantity: 3, unitCost: 3, paid: false });
    lvl = level();
    expect(Number(lvl.qty)).toBe(0);
    expect(pools().reduce((sum: number, row: any) => sum + Number(row.qty), 0)).toBe(0);
  });
});

/* ---------------- Area 3: stocktake / production ---------------- */

describe('Phase5 regression — Area 3 stocktake/production', () => {
  beforeEach(() => {
    resetTestDb();
    const db = getDb();
    db.prepare(`
      INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, status)
      VALUES ('ses-p53', 'SES-P53', 'Comptoir', ?, 0, 'OPEN')
    `).run(NOW());
  });

  it('stocktake finalize posts counted-minus-current, ignoring intervening sales in the snapshot variance', async () => {
    const db = getDb();
    seedSku(db, { skuId: 'sku-p53', productName: 'Article compté P53', retailPrice: 5, costReference: 2, stockQty: 10, stockCost: 2 });

    const created = await request(app).post('/api/inventory/stocktakes').send({ location_id: 'loc-main', notes: 'Régression P53' });
    expect(created.status).toBe(201);
    const line = created.body.lines.find((row: any) => row.sku_id === 'sku-p53');
    expect(line.expected_qty).toBe(10);

    const sale = await request(app).post('/api/sales').send({
      session_id: 'ses-p53',
      items: [{ sku_id: 'sku-p53', quantity: 3, unit_price: 5 }],
      cash_paid: 15,
      cash_tendered: 15
    });
    expect(sale.status, JSON.stringify(sale.body)).toBe(201);
    expect(getSkuStock(db, 'sku-p53')).toBe(7);

    const saved = await request(app)
      .put(`/api/inventory/stocktakes/${created.body.id}/counts`)
      .send({ counts: [{ line_id: line.id, counted_qty: 7 }] });
    expect(saved.status).toBe(200);

    const finalized = await request(app).post(`/api/inventory/stocktakes/${created.body.id}/finalize`).send({});
    expect(finalized.status, JSON.stringify(finalized.body)).toBe(200);
    const finalLine = finalized.body.stocktake.lines.find((row: any) => row.sku_id === 'sku-p53');
    expect(finalLine.posted_variance_qty).toBe(0);
    expect(getSkuStock(db, 'sku-p53')).toBe(7);
  });

  it('production reversal after output was sold is all-or-nothing', async () => {
    const db = getDb();
    const mk = async (name: string, code: string) => {
      const res = await request(app).post('/api/catalog-v2/products').send({
        name,
        item_type: 'SIMPLE',
        skus: [{ code, base_uom: 'pc', retail_price: 10, wholesale_price: 8, cost_reference: 5 }]
      });
      expect(res.status).toBe(201);
      return res.body.skus[0];
    };
    const component = await mk('Composant P53', 'SKU-P53-COMP');
    const output = await mk('Sortie P53', 'SKU-P53-OUT');
    recordStockMove(db, { skuId: component.id, qtyBase: 10, unitCost: 2, moveType: 'OPENING' });

    const bom = await request(app).post('/api/production/boms').send({
      output_sku_id: output.id,
      output_qty: 1,
      lines: [{ component_sku_id: component.id, qty_base: 2 }]
    });
    expect(bom.status).toBe(201);
    const order = await request(app).post('/api/production/batches').send({ bom_id: bom.body.id, qty_planned: 3 });
    expect(order.status, JSON.stringify(order.body)).toBe(201);
    expect(getSkuStock(db, component.id)).toBe(4);
    expect(getSkuStock(db, output.id)).toBe(3);

    const sale = await request(app).post('/api/sales').send({
      session_id: 'ses-p53',
      items: [{ sku_id: output.id, quantity: 2, unit_price: 10 }],
      cash_paid: 20,
      cash_tendered: 20
    });
    expect(sale.status, JSON.stringify(sale.body)).toBe(201);
    expect(getSkuStock(db, output.id)).toBe(1);

    const reversed = await request(app).post(`/api/production/batches/${order.body.id}/reverse`).send({});
    if (reversed.status === 200) {
      expect(getSkuStock(db, component.id)).toBe(10);
      expect(getSkuStock(db, output.id)).toBe(-2);
    } else {
      expect(reversed.status).toBeGreaterThanOrEqual(400);
      expect(getSkuStock(db, component.id)).toBe(4);
      expect(getSkuStock(db, output.id)).toBe(1);
    }
  });
});

/* ---------------- Area 4: portal/orders ---------------- */

function seedPortal(): void {
  const db = getDb();
  db.prepare(`
    INSERT INTO delivery_zones (id, name, min_order_amount, delivery_fee, active, created_at)
    VALUES ('zone-p4', 'Djerba', 0, 2, 1, ?)
  `).run(NOW());
  seedSku(db, {
    skuId: 'prod-p4', productName: 'Produit P4', variantLabel: 'Pièce',
    retailPrice: 10, wholesalePrice: 8, stockQty: 50, stockCost: 1
  });
  db.prepare(`
    INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, status)
    VALUES ('ses-p4', 'SES-P4', 'Livraison', ?, 0, 'OPEN')
  `).run(NOW());
}

async function issuePortalToken(): Promise<string> {
  const res = await request(app).post('/api/orders/portal-token/rotate');
  expect(res.status).toBe(201);
  return res.body.token;
}

function ingestPortal(token: string, body: Record<string, unknown>) {
  return unauthenticatedRequest(app)
    .post('/api/portal/orders')
    .set('x-portal-token', token)
    .send(body);
}

function portalBody(overrides: Record<string, unknown> = {}) {
  return {
    client_request_id: 'portal-p4-1',
    source: 'PUBLIC_WEB',
    customer_name: 'Client Portail P4',
    customer_phone: '98 123 456',
    delivery_address: 'El May, Djerba',
    delivery_zone_id: 'zone-p4',
    items: [{ sku_id: 'prod-p4', quantity: 2 }],
    payment_preference: 'CASH_ON_DELIVERY',
    ...overrides
  };
}

describe('Phase5 regression — Area 4 portal/orders', () => {
  beforeEach(() => {
    resetTestDb();
    seedPortal();
  });

  it('portal replay with a tampered quantity does not alter the stored order', async () => {
    const token = await issuePortalToken();
    const first = await ingestPortal(token, portalBody());
    expect(first.status).toBe(201);

    const replay = await ingestPortal(token, portalBody({ items: [{ sku_id: 'prod-p4', quantity: 99 }] }));
    expect([200, 201, 409]).toContain(replay.status);

    const db = getDb();
    const count: any = db.prepare('SELECT COUNT(*) AS c FROM client_orders').get();
    expect(count.c).toBe(1);
    const stored: any = db.prepare('SELECT ordered_quantity FROM client_order_items LIMIT 1').get();
    expect(Number(stored.ordered_quantity)).toBe(2);
  });

  it('conversion after a catalog price change keeps the ordered price', async () => {
    const token = await issuePortalToken();
    const orderRes = await ingestPortal(token, portalBody());
    expect(orderRes.status).toBe(201);
    const orderId = orderRes.body.id;

    const confirmed = await request(app).patch(`/api/orders/${orderId}/status`).send({ status: 'CONFIRMED' });
    expect(confirmed.status).toBe(200);

    getDb().prepare('UPDATE skus SET retail_price = 15 WHERE id = ?').run('prod-p4');

    const converted = await request(app).post(`/api/orders/${orderId}/convert`).send({
      client_request_id: 'conv-p4-1',
      cash_paid: 22
    });
    expect(converted.status, JSON.stringify(converted.body)).toBe(200);

    const saleId = (getDb().prepare('SELECT sale_id FROM client_orders WHERE id = ?').get(orderId) as any).sale_id;
    const line: any = getDb().prepare('SELECT unit_price FROM sale_items WHERE sale_id = ?').get(saleId);
    expect(Number(line.unit_price)).toBe(10);
  });
});

/* ---------------- Area 6: offline edges at the server boundary ---------------- */

function seedOfflineFixture(): void {
  const db = getDb();
  const now = NOW();
  seedSku(db, {
    skuId: 'p6', productName: 'Produit P6', variantLabel: 'Piece',
    retailPrice: 10, wholesalePrice: 8, stockQty: 100000, stockCost: 5,
    barcodes: [{ barcode: '619000666001', isPrimary: true }]
  });
  db.prepare(`
    INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
    VALUES ('ses-p6', 'SES-P6', 'Comptoir', ?, 0, 0, 'OPEN')
  `).run(now);
  db.prepare(`
    INSERT INTO cashiers (id, name, pin, role, active, created_at)
    VALUES ('cash-p6', 'Caissier P6', '4321', 'CASHIER', 1, ?)
  `).run(now);
}

describe('Phase5 regression — Area 6 offline edges', () => {
  beforeEach(() => {
    resetTestDb();
    seedOfflineFixture();
  });

  it('flushes a long queued backlog (300 sales) in one request without loss', async () => {
    const operations = Array.from({ length: 300 }, (_, i) => ({
      temp_client_id: `temp-p6-${i}`,
      action_type: 'SALE',
      payload: {
        temp_client_id: `temp-p6-${i}`,
        client_request_id: `p6-sale-${i}`,
        session_id: 'ses-p6',
        date: NOW(),
        items: [{ sku_id: 'p6', quantity: 1, unit_price: 10 }],
        cash_paid: 10,
        cash_tendered: 10
      }
    }));

    const res = await request(app).post('/api/sync/flush').send({ operations });
    expect(res.status, JSON.stringify(res.body).slice(0, 400)).toBe(200);
    expect(res.body.failed).toHaveLength(0);
    expect(res.body.reconciled).toHaveLength(300);

    const count: any = getDb().prepare('SELECT COUNT(*) AS c FROM sales').get();
    expect(count.c).toBe(300);
  });

  it('rejects an expired device token instead of authenticating the pull', async () => {
    const setup = await unauthenticatedRequest(app).post('/api/auth/setup').send({ pin: '9999', password: 'masterPass123' });
    expect(setup.status).toBe(200);

    const login = await unauthenticatedRequest(app)
      .post('/api/auth/session')
      .send({ pin: '4321', cashier_id: 'cash-p6', device_id: 'device-p6' });
    expect(login.status, JSON.stringify(login.body)).toBe(200);
    const deviceToken = login.body.device_token as string;
    expect(deviceToken).toBeTruthy();

    const ok = await unauthenticatedRequest(app)
      .get('/api/sync/pull')
      .set('X-Device-Token', deviceToken);
    expect(ok.status).toBe(200);
    expect(Array.isArray(ok.body.customers)).toBe(true);

    getDb().prepare("UPDATE device_tokens SET expires_at = '2000-01-01T00:00:00.000Z' WHERE device_id = ?").run('device-p6');

    const expired = await unauthenticatedRequest(app)
      .get('/api/sync/pull')
      .set('X-Device-Token', deviceToken);
    expect(expired.status).toBe(200);
    expect(expired.body.customers).toBeUndefined();
    expect(expired.body.open_sessions).toBeUndefined();
  });
});

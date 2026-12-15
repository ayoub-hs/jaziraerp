import { beforeEach, describe, expect, it } from 'vitest';
import { app, request, resetTestDb, getDb, unauthenticatedRequest } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';

/**
 * T5 (audit fix 2026-12, owner decision D5): a cashier may not browse the open
 * session's sales. List/refundable searches require an exact receipt number
 * or a customer search, are capped at 10 rows, are limited to the cashier's
 * own sales, and omit tender fields for open-session sales. Detail, refund,
 * preview, reprint (invoice/delivery-note/gift) and resolve actions are
 * authorized per cashier; ADMIN/MANAGER views stay unrestricted.
 *
 * Residual risk (accepted): a cashier can still add up totals of their own
 * sales that they legitimately search or reprint.
 */

let setupDone = false;
async function loginCashier(name: string, pin: string, role = 'CASHIER') {
  if (!setupDone) {
    const setup = await unauthenticatedRequest(app).post('/api/auth/setup')
      .send({ pin: '9999', password: 'masterPass123' });
    expect(setup.status).toBe(200);
    setupDone = true;
  }
  const created = await request(app).post('/api/cashiers').send({ name, pin, role });
  expect(created.status).toBe(201);
  const login = await unauthenticatedRequest(app).post('/api/auth/session')
    .send({ pin, cashier_id: created.body.id });
  expect(login.status).toBe(200);
  return { id: created.body.id as string, token: login.body.token as string };
}

async function seedWorld() {
  const db = getDb();
  const t = new Date().toISOString();
  seedSku(db, {
    skuId: 'p', productName: 'P', variantLabel: 'Piece',
    retailPrice: 10, wholesalePrice: 8, stockQty: 200, stockCost: 5,
    barcodes: [{ barcode: '619000000071', isPrimary: true }]
  });
  db.prepare(`INSERT INTO customers (id,name,type,wallet_balance,created_at,updated_at)
    VALUES ('cust-a','Alice Client','RETAIL',0,?,?), ('cust-b','Bob Client','RETAIL',0,?,?)`).run(t, t, t, t);

  const cashA = await loginCashier('Cashier A', '1111');
  const cashB = await loginCashier('Cashier B', '2222');
  const manager = await loginCashier('Manager', '7777', 'MANAGER');

  const opened = await request(app).post('/api/register/open')
    .send({ counter_name: 'Countertop', opening_cash: 1000 });
  const sessionId = opened.body.id as string;

  const sellAs = async (token: string, body: any) => {
    const res = await unauthenticatedRequest(app).post('/api/sales')
      .set('Authorization', `Bearer ${token}`).send({ session_id: sessionId, ...body });
    expect(res.status).toBe(201);
    return res.body;
  };

  const saleA = await sellAs(cashA.token, {
    customer_id: 'cust-a', items: [{ sku_id: 'p', quantity: 1, unit_price: 10 }], cash_paid: 10,
    client_request_id: 'req-a-1', device_id: 'DEVA'
  });
  const saleB = await sellAs(cashB.token, {
    customer_id: 'cust-b', items: [{ sku_id: 'p', quantity: 1, unit_price: 10 }], cash_paid: 10,
    client_request_id: 'req-b-1', device_id: 'DEVB'
  });
  const saleM = await sellAs(manager.token, {
    customer_id: 'cust-a', items: [{ sku_id: 'p', quantity: 1, unit_price: 10 }], cash_paid: 10
  });

  return { cashA, cashB, manager, sessionId, saleA, saleB, saleM };
}

const getAs = (token: string, path: string) =>
  unauthenticatedRequest(app).get(path).set('Authorization', `Bearer ${token}`);
const postAs = (token: string, path: string, body: any = {}) =>
  unauthenticatedRequest(app).post(path).set('Authorization', `Bearer ${token}`).send(body);

describe('cashier sales scope (T5)', () => {
  beforeEach(() => {
    resetTestDb();
    setupDone = false;
  });

  it('denies session/date enumeration for a cashier without a receipt or customer search', async () => {
    const w = await seedWorld();
    for (const path of [`/api/sales?session_id=${w.sessionId}`, '/api/sales?date=2026-12-14', '/api/sales']) {
      const res = await getAs(w.cashA.token, path);
      expect(res.status, path).toBe(403);
      expect(res.body.code).toBe('SALE_SEARCH_REQUIRED');
    }
  });

  it('allows exact receipt search for own sales but omits tender fields while the session is open', async () => {
    const w = await seedWorld();
    const res = await getAs(w.cashA.token, `/api/sales?receipt_number=${w.saleA.receipt_number}`);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].id).toBe(w.saleA.sale_id);
    expect(res.body[0].total_ttc).toBe(10);
    expect(res.body[0].cash_paid).toBeUndefined();
    expect(res.body[0].card_paid).toBeUndefined();
    expect(res.body[0].wallet_paid).toBeUndefined();
    expect(res.body[0].check_paid).toBeUndefined();
    expect(res.body[0].credit_amount).toBeUndefined();
    expect(res.body[0].change_given).toBeUndefined();

    // Another cashier's receipt is invisible, and a prefix never matches.
    const other = await getAs(w.cashA.token, `/api/sales?receipt_number=${w.saleB.receipt_number}`);
    expect(other.status).toBe(200);
    expect(other.body).toHaveLength(0);
    const prefix = await getAs(w.cashA.token, `/api/sales?receipt_number=${w.saleA.receipt_number.slice(0, 8)}`);
    expect(prefix.status).toBe(200);
    expect(prefix.body).toHaveLength(0);
  });

  it('allows customer searches capped at 10 rows and limited to own sales', async () => {
    const w = await seedWorld();
    for (let i = 0; i < 12; i += 1) {
      const res = await postAs(w.cashA.token, '/api/sales', {
        session_id: w.sessionId, customer_id: 'cust-a',
        items: [{ sku_id: 'p', quantity: 1, unit_price: 10 }], cash_paid: 10,
        client_request_id: `req-a-extra-${i}`
      });
      expect(res.status).toBe(201);
    }
    const byCustomer = await getAs(w.cashA.token, '/api/sales?customer_id=cust-a&limit=500');
    expect(byCustomer.status).toBe(200);
    expect(byCustomer.body).toHaveLength(10);
    expect(byCustomer.body.every((row: any) => row.cashier_id === w.cashA.id)).toBe(true);

    const byName = await getAs(w.cashA.token, '/api/sales?search=Alice');
    expect(byName.status).toBe(200);
    expect(byName.body.length).toBeGreaterThan(0);
    expect(byName.body.every((row: any) => row.cashier_id === w.cashA.id)).toBe(true);
  });

  it('denies detail access to another cashier sale by UUID or receipt, allows own detail', async () => {
    const w = await seedWorld();
    // 404 (not 403) so probing sequential receipt numbers reveals nothing.
    const byUuid = await getAs(w.cashA.token, `/api/sales/${w.saleB.sale_id}`);
    expect(byUuid.status).toBe(404);
    expect(JSON.stringify(byUuid.body)).not.toContain(w.saleB.receipt_number);

    const byReceipt = await getAs(w.cashA.token, `/api/sales/${w.saleB.receipt_number}`);
    expect(byReceipt.status).toBe(404);

    const own = await getAs(w.cashA.token, `/api/sales/${w.saleA.sale_id}`);
    expect(own.status).toBe(200);
    expect(own.body.cash_paid).toBe(10);
  });

  it('denies refund and preview on another cashier sale, allows refunding own', async () => {
    const w = await seedWorld();
    const db = getDb();
    const itemB: any = db.prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(w.saleB.sale_id);
    const preview = await getAs(w.cashA.token, `/api/sales/${w.saleB.sale_id}/refund/preview`);
    expect(preview.status).toBe(404);

    const refundOther = await postAs(w.cashA.token, `/api/sales/${w.saleB.sale_id}/refund`, {
      session_id: w.sessionId,
      items: [{ sale_item_id: itemB.id, quantity: 1 }],
      cash_refunded: 10, reason: 'Retour'
    });
    expect(refundOther.status).toBe(404);
    const refundCount: any = db.prepare('SELECT COUNT(*) AS c FROM refunds').get();
    expect(refundCount.c).toBe(0);

    const itemA: any = db.prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(w.saleA.sale_id);
    const refundOwn = await postAs(w.cashA.token, `/api/sales/${w.saleA.sale_id}/refund`, {
      session_id: w.sessionId,
      items: [{ sale_item_id: itemA.id, quantity: 1 }],
      cash_refunded: 10, reason: 'Retour'
    });
    expect(refundOwn.status).toBe(201);
  });

  it('denies gift receipt and invoice issue on another cashier sale, allows own gift receipt', async () => {
    const w = await seedWorld();
    const giftOther = await postAs(w.cashA.token, `/api/sales/${w.saleB.sale_id}/gift-receipt`);
    expect(giftOther.status).toBe(404);

    const invoiceOther = await postAs(w.cashA.token, `/api/sales/${w.saleB.sale_id}/invoice`);
    expect(invoiceOther.status).toBe(404);

    const giftOwn = await postAs(w.cashA.token, `/api/sales/${w.saleA.sale_id}/gift-receipt`);
    expect([200, 201]).toContain(giftOwn.status);
  });

  it('hides another cashier sale from checkout resolve', async () => {
    const w = await seedWorld();
    const other = await getAs(w.cashA.token, '/api/sales/resolve?client_request_id=req-b-1&device_id=DEVB');
    expect(other.status).toBe(404);
    const own = await getAs(w.cashB.token, '/api/sales/resolve?client_request_id=req-b-1&device_id=DEVB');
    expect(own.status).toBe(200);
    expect(own.body.found).toBe(true);
  });

  it('scopes refundable searches to own sales, requires a search, and omits open-session tenders', async () => {
    const w = await seedWorld();
    const noSearch = await getAs(w.cashA.token, '/api/sales/refundable');
    expect(noSearch.status).toBe(403);

    const bob = await getAs(w.cashA.token, '/api/sales/refundable?search=Bob');
    expect(bob.status).toBe(200);
    expect(bob.body.rows).toHaveLength(0);

    const alice = await getAs(w.cashA.token, '/api/sales/refundable?search=Alice');
    expect(alice.status).toBe(200);
    expect(alice.body.rows).toHaveLength(1);
    expect(alice.body.rows[0].id).toBe(w.saleA.sale_id);
    expect(alice.body.rows[0].cash_paid).toBeUndefined();
  });

  it('rate-limits repeated receipt lookups and audits the abuse', async () => {
    const w = await seedWorld();
    let last: any = null;
    for (let i = 0; i < 40; i += 1) {
      last = await getAs(w.cashA.token, `/api/sales?receipt_number=REC-DEVA-20990101-${String(i).padStart(4, '0')}`);
      if (last.status === 429) break;
    }
    expect(last.status).toBe(429);
    expect(last.body.code).toBe('SALE_RECEIPT_RATE_LIMITED');
    const audit: any = getDb().prepare(`
      SELECT COUNT(*) AS c FROM audit_log WHERE action = 'SALE_RECEIPT_SEARCH_RATE_LIMITED'
    `).get();
    expect(audit.c).toBeGreaterThanOrEqual(1);
  });

  it('shows tenders again once the session is closed', async () => {
    const w = await seedWorld();
    const close = await request(app).post('/api/register/close')
      .send({ session_id: w.sessionId, counted_cash: 1030 });
    expect(close.status).toBe(200);
    const res = await getAs(w.cashA.token, `/api/sales?receipt_number=${w.saleA.receipt_number}`);
    expect(res.status).toBe(200);
    expect(res.body[0].cash_paid).toBe(10);
  });

  it('keeps manager and admin views unrestricted', async () => {
    const w = await seedWorld();
    const managerList = await getAs(w.manager.token, `/api/sales?session_id=${w.sessionId}`);
    expect(managerList.status).toBe(200);
    expect(managerList.body.length).toBe(3);
    expect(managerList.body[0].cash_paid).toBe(10);

    const managerDetail = await getAs(w.manager.token, `/api/sales/${w.saleB.sale_id}`);
    expect(managerDetail.status).toBe(200);

    const db = getDb();
    const itemB: any = db.prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(w.saleB.sale_id);
    const managerRefund = await postAs(w.manager.token, `/api/sales/${w.saleB.sale_id}/refund`, {
      session_id: w.sessionId,
      items: [{ sale_item_id: itemB.id, quantity: 1 }],
      cash_refunded: 10, reason: 'Manager'
    });
    expect(managerRefund.status).toBe(201);

    const adminList = await request(app).get(`/api/sales?session_id=${w.sessionId}`);
    expect(adminList.status).toBe(200);
    expect(adminList.body.length).toBe(3);
  });
});

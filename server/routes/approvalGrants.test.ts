import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, unauthenticatedRequest, resetTestDb, getDb } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';

const ADMIN_PIN = '9999';
const CASHIER_PIN = '4321';

function seed() {
  const db = getDb();
  db.prepare(`
    INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, status)
    VALUES ('ses-grant', 'SES-GRANT', 'Countertop', ?, 0, 'OPEN')
  `).run(new Date().toISOString());
  seedSku(db, {
    skuId: 'prod-grant',
    productName: 'Produit Approbation',
    variantLabel: 'Pièce',
    retailPrice: 10,
    wholesalePrice: 10,
    stockQty: 100,
    stockCost: 5,
    barcodes: [{ barcode: '619000009077', isPrimary: true }]
  });
}

async function setupUsers(): Promise<{ cashierToken: string; cashierId: string }> {
  const setup = await unauthenticatedRequest(app)
    .post('/api/auth/setup')
    .send({ pin: ADMIN_PIN, password: 'masterPass123' });
  expect(setup.status).toBe(200);

  const created = await request(app)
    .post('/api/cashiers')
    .send({ name: 'Caissier Grant', pin: CASHIER_PIN, role: 'CASHIER' });
  expect(created.status).toBe(201);

  const login = await unauthenticatedRequest(app)
    .post('/api/auth/session')
    .send({ pin: CASHIER_PIN, cashier_id: created.body.id });
  expect(login.status).toBe(200);
  return { cashierToken: login.body.token as string, cashierId: created.body.id };
}

async function createManager(pin = '2468'): Promise<{ token: string; id: string }> {
  const created = await request(app)
    .post('/api/cashiers')
    .send({ name: 'Responsable Grant', pin, role: 'MANAGER' });
  expect(created.status).toBe(201);

  const login = await unauthenticatedRequest(app)
    .post('/api/auth/session')
    .send({ pin, cashier_id: created.body.id });
  expect(login.status).toBe(200);
  expect(login.body.session.role).toBe('MANAGER');
  return { token: login.body.token as string, id: created.body.id };
}

function saleBody(overrides: Record<string, unknown> = {}) {
  return {
    session_id: 'ses-grant',
    items: [{ sku_id: 'prod-grant', quantity: 1, unit_price: 5 }],
    cash_paid: 5,
    cash_tendered: 5,
    device_id: 'DEV-GRANT',
    ...overrides
  };
}

async function approve(
  token: string,
  body: { secret: string; scope: string; entity_hash: string }
) {
  return unauthenticatedRequest(app)
    .post('/api/auth/approve')
    .set('Authorization', `Bearer ${token}`)
    .send(body);
}

async function createGrant(
  token: string,
  scope: string,
  entityHash: string
): Promise<{ id: string; approvalToken: string; approverName: string }> {
  const res = await approve(token, { secret: ADMIN_PIN, scope, entity_hash: entityHash });
  expect(res.status).toBe(200);
  expect(res.body.approver_name).toBe('Administrateur');
  expect(res.body.approver_role).toBe('ADMIN');
  expect(res.body.approval_token).toMatch(/^[a-f0-9]{64}$/);
  const row: any = getDb()
    .prepare('SELECT id, token_hash FROM approval_grants ORDER BY created_at DESC LIMIT 1')
    .get();
  expect(row.token_hash).not.toBe(res.body.approval_token);
  return { id: row.id, approvalToken: res.body.approval_token, approverName: res.body.approver_name };
}

describe('Scoped approval grants', () => {
  beforeEach(() => {
    resetTestDb();
    seed();
  });

  it('approves one sale without changing the cashier identity or creating a session', async () => {
    await request(app).put('/api/settings').send({ pos_price_approval_enabled: '1' });
    const { cashierToken, cashierId } = await setupUsers();

    const sessionsBefore: any = getDb()
      .prepare("SELECT COUNT(*) AS c FROM auth_sessions WHERE revoked_at IS NULL AND role = 'ADMIN'")
      .get();

    const denied = await unauthenticatedRequest(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send(saleBody());
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('APPROVAL_REQUIRED');

    const grant = await createGrant(cashierToken, 'PRICE_OVERRIDE', 'req-approved-1');

    const sale = await unauthenticatedRequest(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send(saleBody({
        client_request_id: 'req-approved-1',
        approval_token: grant.approvalToken
      }));
    expect(sale.status).toBe(201);

    const row: any = getDb()
      .prepare('SELECT cashier_id, approved_by, approval_id FROM sales WHERE id = ?')
      .get(sale.body.id);
    expect(row.cashier_id).toBe(cashierId);
    expect(row.approved_by).toBe('Administrateur');
    expect(row.approval_id).toBe(grant.id);

    const used: any = getDb()
      .prepare('SELECT used_at FROM approval_grants WHERE id = ?')
      .get(grant.id);
    expect(used.used_at).toBeTruthy();

    const sessionsAfter: any = getDb()
      .prepare("SELECT COUNT(*) AS c FROM auth_sessions WHERE revoked_at IS NULL AND role = 'ADMIN'")
      .get();
    expect(sessionsAfter.c).toBe(sessionsBefore.c);

    const settings = await unauthenticatedRequest(app)
      .put('/api/settings')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ shop_name: 'Interdit' });
    expect(settings.status).toBe(403);
    expect(settings.body.code).toBe('ADMIN_REQUIRED');

    const audit: any = getDb()
      .prepare("SELECT actor_name, actor_role FROM audit_log WHERE action = 'SALE_APPROVED' ORDER BY rowid DESC LIMIT 1")
      .get();
    expect(audit.actor_name).toBe('Administrateur');
    expect(audit.actor_role).toBe('ADMIN');
  });

  it('rejects a cashier PIN and creates no grant or sale', async () => {
    await request(app).put('/api/settings').send({ pos_price_approval_enabled: '1' });
    const { cashierToken } = await setupUsers();

    const denied = await approve(cashierToken, {
      secret: CASHIER_PIN,
      scope: 'PRICE_OVERRIDE',
      entity_hash: 'req-cashier-pin'
    });
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('NOT_AUTHORIZED');

    const grants: any = getDb().prepare('SELECT COUNT(*) AS c FROM approval_grants').get();
    expect(grants.c).toBe(0);

    const sale = await unauthenticatedRequest(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send(saleBody({ client_request_id: 'req-cashier-pin' }));
    expect(sale.status).toBe(403);
    expect(sale.body.code).toBe('APPROVAL_REQUIRED');
  });

  it('refuses an entity mismatch without burning the grant, then refuses reuse', async () => {
    await request(app).put('/api/settings').send({ pos_price_approval_enabled: '1' });
    const { cashierToken } = await setupUsers();
    const grant = await createGrant(cashierToken, 'PRICE_OVERRIDE', 'req-entity-a');

    const mismatch = await unauthenticatedRequest(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send(saleBody({
        client_request_id: 'req-entity-b',
        approval_token: grant.approvalToken
      }));
    expect(mismatch.status).toBe(403);
    expect(mismatch.body.code).toBe('APPROVAL_ENTITY_MISMATCH');

    const unused: any = getDb()
      .prepare('SELECT used_at FROM approval_grants WHERE id = ?')
      .get(grant.id);
    expect(unused.used_at).toBeNull();

    const first = await unauthenticatedRequest(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send(saleBody({
        client_request_id: 'req-entity-a',
        approval_token: grant.approvalToken
      }));
    expect(first.status).toBe(201);

    const second = await unauthenticatedRequest(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send(saleBody({
        client_request_id: 'req-entity-a-second',
        approval_token: grant.approvalToken
      }));
    expect(second.status).toBe(403);
    expect(second.body.code).toBe('APPROVAL_TOKEN_USED');

    const count: any = getDb().prepare('SELECT COUNT(*) AS c FROM sales').get();
    expect(count.c).toBe(1);
  });

  it('refuses an expired grant and a grant issued for another scope', async () => {
    await request(app).put('/api/settings').send({ pos_price_approval_enabled: '1' });
    const { cashierToken } = await setupUsers();

    const expiredGrant = await createGrant(cashierToken, 'PRICE_OVERRIDE', 'req-expired');
    getDb()
      .prepare('UPDATE approval_grants SET expires_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 60_000).toISOString(), expiredGrant.id);

    const expired = await unauthenticatedRequest(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send(saleBody({
        client_request_id: 'req-expired',
        approval_token: expiredGrant.approvalToken
      }));
    expect(expired.status).toBe(403);
    expect(expired.body.code).toBe('APPROVAL_TOKEN_EXPIRED');

    const refundGrant = await createGrant(cashierToken, 'REFUND_OVER_CASH', 'req-scope');
    const wrongScope = await unauthenticatedRequest(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send(saleBody({
        client_request_id: 'req-scope',
        approval_token: refundGrant.approvalToken
      }));
    expect(wrongScope.status).toBe(403);
    expect(wrongScope.body.code).toBe('APPROVAL_SCOPE_MISMATCH');

    const count: any = getDb().prepare('SELECT COUNT(*) AS c FROM sales').get();
    expect(count.c).toBe(0);
  });

  it('uses a REFUND_OVER_CASH grant for an over-cash refund without taking over the session', async () => {
    const { cashierToken, cashierId } = await setupUsers();

    // T5: the refunding cashier must own the sale, so they also ring it up.
    const sale = await unauthenticatedRequest(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({
        session_id: 'ses-grant',
        items: [{ sku_id: 'prod-grant', quantity: 1, unit_price: 10 }],
        cash_paid: 0,
        card_paid: 10
      });
    expect(sale.status).toBe(201);
    const items = sale.body.items.map((item: any) => ({
      sale_item_id: item.id,
      quantity: item.quantity
    }));

    const withoutGrant = await unauthenticatedRequest(app)
      .post(`/api/sales/${sale.body.id}/refund`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ items });
    expect(withoutGrant.status).toBe(403);
    expect(withoutGrant.body.code).toBe('ADMIN_REQUIRED');

    const grant = await createGrant(cashierToken, 'REFUND_OVER_CASH', sale.body.id);

    const refund = await unauthenticatedRequest(app)
      .post(`/api/sales/${sale.body.id}/refund`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({
        items,
        client_request_id: sale.body.id,
        approval_token: grant.approvalToken
      });
    expect(refund.status).toBe(201);
    expect(refund.body.cash_refunded).toBe(10);

    const row: any = getDb()
      .prepare('SELECT created_by_cashier_id, created_by_name FROM refunds WHERE id = ?')
      .get(refund.body.id);
    expect(row.created_by_cashier_id).toBe(cashierId);
    expect(row.created_by_name).toBe('Caissier Grant');

    const used: any = getDb()
      .prepare('SELECT used_at FROM approval_grants WHERE id = ?')
      .get(grant.id);
    expect(used.used_at).toBeTruthy();

    const audit: any = getDb()
      .prepare("SELECT actor_name, actor_role FROM audit_log WHERE action = 'REFUND_APPROVED' ORDER BY rowid DESC LIMIT 1")
      .get();
    expect(audit.actor_name).toBe('Administrateur');
    expect(audit.actor_role).toBe('ADMIN');
  });

  it('lets a MANAGER PIN issue an operational grant without an admin session', async () => {
    await request(app).put('/api/settings').send({ pos_price_approval_enabled: '1' });
    const { cashierToken } = await setupUsers();
    const manager = await createManager();

    const approved = await unauthenticatedRequest(app)
      .post('/api/auth/approve')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({
        secret: '2468',
        scope: 'PRICE_OVERRIDE',
        entity_hash: 'req-manager-1',
        reason_code: 'CUSTOMER_GESTURE',
        device_id: 'DEV-MGR',
        register_session_id: 'ses-grant'
      });
    expect(approved.status).toBe(200);
    expect(approved.body.approver_role).toBe('MANAGER');
    expect(approved.body.reason_code).toBe('CUSTOMER_GESTURE');
    expect(approved.body.approver_id).toBe(manager.id);
    expect(approved.body.approval_token).toMatch(/^[a-f0-9]{64}$/);

    const sale = await unauthenticatedRequest(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send(saleBody({
        client_request_id: 'req-manager-1',
        approval_token: approved.body.approval_token
      }));
    expect(sale.status).toBe(201);
    expect(sale.body.approved_by).toBe('Responsable Grant');

    const row: any = getDb()
      .prepare('SELECT approver_role, reason_code FROM approval_grants WHERE approver_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(manager.id);
    expect(row).toMatchObject({ approver_role: 'MANAGER', reason_code: 'CUSTOMER_GESTURE' });

    const audit: any = getDb()
      .prepare("SELECT actor_name, actor_role, device_id, counter_name, register_session_id, severity, exception_type FROM audit_log WHERE action = 'SALE_APPROVED' ORDER BY rowid DESC LIMIT 1")
      .get();
    expect(audit).toMatchObject({
      actor_name: 'Responsable Grant',
      actor_role: 'MANAGER',
      device_id: 'DEV-GRANT',
      counter_name: 'Countertop',
      register_session_id: 'ses-grant',
      severity: 'INFO',
      exception_type: 'MANUAL_APPROVAL'
    });

    const grantAudit: any = getDb()
      .prepare("SELECT device_id, counter_name, register_session_id, severity, exception_type FROM audit_log WHERE action = 'APPROVAL_GRANTED' ORDER BY rowid DESC LIMIT 1")
      .get();
    expect(grantAudit).toMatchObject({
      device_id: 'DEV-MGR',
      counter_name: 'Countertop',
      register_session_id: 'ses-grant',
      severity: 'INFO',
      exception_type: 'MANUAL_APPROVAL'
    });
  });

  it('accepts every operational approval scope and rejects unknown scopes', async () => {
    await setupUsers();
    const { token: managerToken } = await createManager();

    const scopes = [
      'PRICE_OVERRIDE',
      'DISCOUNT',
      'REFUND_OVER_CASH',
      'REFUND_NO_RECEIPT',
      'VOID',
      'NO_SALE',
      'CREDIT_OVERRIDE',
      'STOCK_ADJUST',
      'EMPLOYEE_PURCHASE',
      'PRICE_FLOOR'
    ];
    for (const scope of scopes) {
      const res = await unauthenticatedRequest(app)
        .post('/api/auth/approve')
        .set('Authorization', `Bearer ${managerToken}`)
        .send({ secret: '2468', scope, entity_hash: `entity-${scope}` });
      expect(res.status, scope).toBe(200);
      expect(res.body.approver_role, scope).toBe('MANAGER');
    }

    const invalid = await unauthenticatedRequest(app)
      .post('/api/auth/approve')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ secret: '2468', scope: 'MASTER_PASSWORD_CHANGE', entity_hash: 'entity-invalid' });
    expect(invalid.status).toBe(400);
    expect(invalid.body.code).toBe('INVALID_APPROVAL_SCOPE');

    const invalidReason = await unauthenticatedRequest(app)
      .post('/api/auth/approve')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ secret: '2468', scope: 'PRICE_OVERRIDE', entity_hash: 'entity-bad-reason', reason_code: 'BECAUSE' });
    expect(invalidReason.status).toBe(400);
    expect(invalidReason.body.code).toBe('INVALID_APPROVAL_REASON');
  });

  it('allows a MANAGER session to price-override directly, but keeps cashier approval required', async () => {
    await request(app).put('/api/settings').send({ pos_price_approval_enabled: '1' });
    const { cashierToken } = await setupUsers();
    const { token: managerToken } = await createManager();

    const managerSale = await unauthenticatedRequest(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${managerToken}`)
      .send(saleBody({ client_request_id: 'req-manager-direct' }));
    expect(managerSale.status).toBe(201);
    expect(managerSale.body.approved_by).toBeNull();

    const cashierSale = await unauthenticatedRequest(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send(saleBody({ client_request_id: 'req-cashier-direct' }));
    expect(cashierSale.status).toBe(403);
    expect(cashierSale.body.code).toBe('APPROVAL_REQUIRED');
  });
});

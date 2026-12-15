import { beforeEach, describe, expect, it } from 'vitest';
import { app, request, resetTestDb, getDb, unauthenticatedRequest } from '../../tests/testApp.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';

/**
 * T37 (audit fix 2026-12): a rejected offline sale can be corrected and
 * resubmitted as a new linked record. The rejection and the correction are
 * both audited server-side; a cashier correction needs a manager grant.
 */

let authSetupDone = false;
async function ensureAuthSetup() {
  if (authSetupDone) return;
  const setup = await unauthenticatedRequest(app).post('/api/auth/setup').send({ pin: '9999', password: 'masterPass123' });
  expect(setup.status).toBe(200);
  authSetupDone = true;
}

async function createLogin(name: string, pin: string, role: string): Promise<{ id: string; token: string }> {
  await ensureAuthSetup();
  const created = await request(app).post('/api/cashiers').send({ name, pin, role });
  expect(created.status).toBe(201);
  const login = await unauthenticatedRequest(app).post('/api/auth/session').send({ pin, cashier_id: created.body.id });
  expect(login.status).toBe(200);
  return { id: created.body.id, token: login.body.token as string };
}

function seedCatalog() {
  const db = getDb();
  const t = new Date().toISOString();
  seedSku(db, {
    skuId: 'p',
    productName: 'P',
    variantLabel: 'Piece',
    retailPrice: 10,
    wholesalePrice: 8,
    stockQty: 100,
    stockCost: 5,
    barcodes: [{ barcode: '619000000071', isPrimary: true }]
  });
  db.prepare(`INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
    VALUES ('ses-1', 'SES-1', 'Comptoir', ?, 0, 0, 'OPEN')`).run(t);
}

function audits(action: string, entityId: string): any[] {
  return getDb().prepare('SELECT * FROM audit_log WHERE action = ? AND entity_id = ?').all(action, entityId) as any[];
}

describe('Offline review correction (T37)', () => {
  beforeEach(() => {
    resetTestDb();
    authSetupDone = false;
    seedCatalog();
  });

  it('writes one SYNC_REVIEW_REJECTED audit per rejected temp id', async () => {
    const op = {
      temp_client_id: 'temp-rejected-1',
      action_type: 'SALE',
      payload: {
        temp_client_id: 'temp-rejected-1',
        client_request_id: 'rejected-1',
        document_type: 'FACTURE',
        date: new Date().toISOString(),
        items: [{ sku_id: 'p', quantity: 1, unit_price: 10 }],
        cash_paid: 10,
        cash_tendered: 10
      }
    };
    const first = await request(app).post('/api/sync/flush').send({ operations: [op] });
    expect(first.status).toBe(200);
    expect(first.body.failed).toHaveLength(1);

    // Re-flush of the same temp id (retry) must not duplicate the audit.
    const second = await request(app).post('/api/sync/flush').send({ operations: [op] });
    expect(second.body.failed).toHaveLength(1);

    const rows = audits('SYNC_REVIEW_REJECTED', 'temp-rejected-1');
    expect(rows).toHaveLength(1);
    const meta = JSON.parse(rows[0].metadata_json || '{}');
    expect(meta.action_type).toBe('SALE');
    expect(meta.reason).toContain('FACTURE_ONLINE_ONLY');
  });

  it('requires a manager grant for a cashier correction and audits both ids', async () => {
    const cashier = await createLogin('Caissier Correction', '4321', 'CASHIER');
    const manager = await createLogin('Responsable Correction', '2468', 'MANAGER');

    const body = {
      temp_client_id: 'temp-rejected-2',
      new_client_request_id: 'corrected-req-2',
      original_error: 'FACTURE_ONLINE_ONLY'
    };

    const denied = await unauthenticatedRequest(app)
      .post('/api/sync/review/correct')
      .set('Authorization', `Bearer ${cashier.token}`)
      .send(body);
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('APPROVAL_REQUIRED');
    expect(typeof denied.body.entity_hash).toBe('string');

    const approved = await unauthenticatedRequest(app)
      .post('/api/auth/approve')
      .set('Authorization', `Bearer ${cashier.token}`)
      .send({ secret: '2468', scope: 'OFFLINE_SALE_CORRECTION', entity_hash: denied.body.entity_hash });
    expect(approved.status).toBe(200);
    expect(approved.body.approval_token).toBeTruthy();

    const ok = await unauthenticatedRequest(app)
      .post('/api/sync/review/correct')
      .set('Authorization', `Bearer ${cashier.token}`)
      .send({ ...body, approval_token: approved.body.approval_token });
    expect(ok.status).toBe(200);

    const rows = audits('SYNC_REVIEW_CORRECTED', 'temp-rejected-2');
    expect(rows).toHaveLength(1);
    const meta = JSON.parse(rows[0].metadata_json || '{}');
    expect(meta.corrected_new_request_id).toBe('corrected-req-2');
    expect(meta.approver?.name).toContain('Responsable Correction');

    // The grant is single-use.
    const reuse = await unauthenticatedRequest(app)
      .post('/api/sync/review/correct')
      .set('Authorization', `Bearer ${cashier.token}`)
      .send({ ...body, approval_token: approved.body.approval_token });
    expect(reuse.status).toBe(403);

    expect(manager.token).toBeTruthy();
  });

  it('allows an ADMIN session to correct without a grant', async () => {
    const res = await request(app)
      .post('/api/sync/review/correct')
      .send({ temp_client_id: 'temp-rejected-3', new_client_request_id: 'corrected-req-3' });
    expect(res.status).toBe(200);
    expect(audits('SYNC_REVIEW_CORRECTED', 'temp-rejected-3')).toHaveLength(1);
  });

  it('rejects a grant bound to a different entity', async () => {
    const cashier = await createLogin('Caissier Entite', '4322', 'CASHIER');
    await createLogin('Responsable Entite', '2469', 'MANAGER');

    const approved = await unauthenticatedRequest(app)
      .post('/api/auth/approve')
      .set('Authorization', `Bearer ${cashier.token}`)
      .send({ secret: '2469', scope: 'OFFLINE_SALE_CORRECTION', entity_hash: 'some-other-entity' });
    expect(approved.status).toBe(200);

    const res = await unauthenticatedRequest(app)
      .post('/api/sync/review/correct')
      .set('Authorization', `Bearer ${cashier.token}`)
      .send({
        temp_client_id: 'temp-rejected-4',
        new_client_request_id: 'corrected-req-4',
        approval_token: approved.body.approval_token
      });
    expect(res.status).toBe(403);
    expect(audits('SYNC_REVIEW_CORRECTED', 'temp-rejected-4')).toHaveLength(0);
  });
});

import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, unauthenticatedRequest, resetTestDb, getDb } from '../../tests/testApp.js';
import { writeAudit } from '../services/auditLog.js';
import { createSession } from '../services/sessionService.js';

function seed() {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO cashiers (id, name, pin, role, shift_start_time, shift_end_time, auto_shift, active, created_at)
    VALUES ('cash-sec', 'Caissier Sécurité', '1234', 'CASHIER', NULL, NULL, 0, 1, ?)
  `).run(now);
  db.prepare(`
    INSERT INTO device_tokens (id, token_hash, cashier_id, device_id, created_at, last_seen_at, expires_at, revoked_at)
    VALUES ('dev-1', 'device-token-hash-secret', 'cash-sec', 'tablet-1', ?, ?, ?, NULL)
  `).run(now, now, new Date(Date.now() + 86_400_000).toISOString());
  db.prepare(`
    INSERT INTO device_tokens (id, token_hash, cashier_id, device_id, created_at, last_seen_at, expires_at, revoked_at)
    VALUES ('dev-2', 'device-token-hash-old', 'cash-sec', 'tablet-2', ?, ?, ?, ?)
  `).run(now, now, new Date(Date.now() + 86_400_000).toISOString(), now);
  writeAudit(db, {
    cashier_name: 'Caissier Sécurité',
    role: 'CASHIER',
    device_id: 'DEV-EX',
    counter_name: 'Caisse 2',
    register_session_id: 'ses-exception'
  }, {
    action: 'STOCK_WENT_NEGATIVE',
    entity_type: 'SALE',
    entity_id: 'sale-3',
    before: { qty: 1 },
    after: { qty: -1 },
    metadata: { reason: 'test' },
    severity: 'WARNING',
    exception_type: 'NEGATIVE_STOCK'
  });
  writeAudit(db, { cashier_name: 'Système', role: 'SYSTEM' }, {
    action: 'SALE_CREATED',
    entity_type: 'SALE',
    entity_id: 'sale-1',
    metadata: { receipt_number: 'REC-1' }
  });
  writeAudit(db, { cashier_name: 'Système', role: 'SYSTEM' }, {
    action: 'PURCHASE_VOIDED',
    entity_type: 'PURCHASE',
    entity_id: 'purchase-1',
    metadata: { reason: 'Erreur de saisie' }
  });
  writeAudit(db, { cashier_name: 'Système', role: 'SYSTEM' }, {
    action: 'SALE_CREATED',
    entity_type: 'SALE',
    entity_id: 'sale-2',
    metadata: {}
  });
}

describe('security admin API', () => {
  beforeEach(() => {
    resetTestDb();
    seed();
  });

  it('requires an ADMIN session for audit, device and session reads', async () => {
    const unauthenticated = await unauthenticatedRequest(app).get('/api/security/audit');
    expect(unauthenticated.status).toBe(401);

    const cashier = createSession({ cashier_name: 'Caissier', role: 'CASHIER' });
    for (const path of ['/api/security/audit', '/api/security/device-tokens', '/api/security/sessions']) {
      const res = await unauthenticatedRequest(app)
        .get(path)
        .set('Authorization', `Bearer ${cashier.token}`);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('ADMIN_REQUIRED');
    }
  });

  it('pages and filters the audit log without exposing before/after payloads', async () => {
    const first = await request(app).get('/api/security/audit?limit=2&offset=0');
    expect(first.status).toBe(200);
    expect(first.body.total).toBe(4);
    expect(first.body.rows).toHaveLength(2);
    expect(first.body.rows[0].action).toBe('SALE_CREATED');
    expect(first.body.rows[0].actor_name).toBe('Système');
    expect(first.body.rows[0].before_json).toBeUndefined();
    expect(first.body.rows[0].after_json).toBeUndefined();

    const second = await request(app).get('/api/security/audit?limit=2&offset=2');
    expect(second.body.total).toBe(4);
    expect(second.body.rows).toHaveLength(2);

    const filtered = await request(app).get('/api/security/audit?action=PURCHASE_VOIDED');
    expect(filtered.body.total).toBe(1);
    expect(filtered.body.rows[0].entity_id).toBe('purchase-1');
    expect(filtered.body.actions.some((row: any) => row.action === 'SALE_CREATED')).toBe(true);

    const searched = await request(app).get('/api/security/audit?search=sale-2');
    expect(searched.body.total).toBe(1);
    expect(searched.body.rows[0].entity_id).toBe('sale-2');
  });

  it('exposes the manager exception view with device, counter, before/after and a hash chain', async () => {
    const manager = createSession({ cashier_name: 'Responsable Sécurité', role: 'MANAGER' });
    const cashier = createSession({ cashier_name: 'Caissier Simple', role: 'CASHIER' });

    const managerRead = await unauthenticatedRequest(app)
      .get('/api/security/exceptions')
      .set('Authorization', `Bearer ${manager.token}`);
    expect(managerRead.status).toBe(200);
    expect(managerRead.body.total).toBe(1);
    expect(managerRead.body.rows[0]).toMatchObject({
      action: 'STOCK_WENT_NEGATIVE',
      severity: 'WARNING',
      exception_type: 'NEGATIVE_STOCK',
      device_id: 'DEV-EX',
      counter_name: 'Caisse 2',
      register_session_id: 'ses-exception',
      actor_name: 'Caissier Sécurité'
    });
    expect(managerRead.body.rows[0].before_json).toContain('"qty":1');
    expect(managerRead.body.rows[0].after_json).toContain('"qty":-1');
    expect(managerRead.body.counts).toEqual([{ severity: 'WARNING', count: 1 }]);

    const filtered = await unauthenticatedRequest(app)
      .get('/api/security/exceptions?device_id=DEV-EX&counter_name=Caisse%202&severity=WARNING')
      .set('Authorization', `Bearer ${manager.token}`);
    expect(filtered.body.total).toBe(1);

    const none = await unauthenticatedRequest(app)
      .get('/api/security/exceptions?device_id=OTHER')
      .set('Authorization', `Bearer ${manager.token}`);
    expect(none.body.total).toBe(0);

    const denied = await unauthenticatedRequest(app)
      .get('/api/security/exceptions')
      .set('Authorization', `Bearer ${cashier.token}`);
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('MANAGER_REQUIRED');

    const anonymous = await unauthenticatedRequest(app).get('/api/security/exceptions');
    expect(anonymous.status).toBe(401);

    // Append-only hash chain: the exception row links to the previous entry.
    const chain = getDb().prepare(
      "SELECT prev_hash, entry_hash FROM audit_log ORDER BY rowid ASC"
    ).all() as any[];
    expect(chain[0].prev_hash).toBe('GENESIS');
    for (let index = 1; index < chain.length; index += 1) {
      expect(chain[index].prev_hash).toBe(chain[index - 1].entry_hash);
    }
    expect(chain.at(-1).entry_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('lists device tokens without their hashes and revokes idempotently', async () => {
    const list = await request(app).get('/api/security/device-tokens');
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(2);
    expect(list.body.rows[0].cashier_name).toBe('Caissier Sécurité');
    expect(JSON.stringify(list.body)).not.toContain('device-token-hash');

    const revoked = await request(app).post('/api/security/device-tokens/dev-1/revoke');
    expect(revoked.status).toBe(200);
    expect(revoked.body.device.revoked_at).toBeTruthy();
    expect(revoked.body.already_revoked).toBe(false);

    const audit: any = getDb().prepare(
      "SELECT action, entity_type, entity_id FROM audit_log WHERE action = 'DEVICE_TOKEN_REVOKED'"
    ).get();
    expect(audit).toMatchObject({ entity_type: 'DEVICE_TOKEN', entity_id: 'dev-1' });

    const again = await request(app).post('/api/security/device-tokens/dev-1/revoke');
    expect(again.status).toBe(200);
    expect(again.body.already_revoked).toBe(true);
    const count: any = getDb().prepare(
      "SELECT COUNT(*) AS c FROM audit_log WHERE action = 'DEVICE_TOKEN_REVOKED'"
    ).get();
    expect(Number(count.c)).toBe(1);

    const missing = await request(app).post('/api/security/device-tokens/missing/revoke');
    expect(missing.status).toBe(404);
  });

  it('lists login sessions without token hashes and can filter active ones', async () => {
    const list = await request(app).get('/api/security/sessions');
    expect(list.status).toBe(200);
    expect(list.body.total).toBeGreaterThanOrEqual(1);
    expect(list.body.rows[0].cashier_name).toBeTruthy();
    expect(JSON.stringify(list.body)).not.toContain('token_hash');

    const active = await request(app).get('/api/security/sessions?active=1');
    expect(active.status).toBe(200);
    expect(active.body.rows.every((row: any) => row.revoked_at === null)).toBe(true);
  });
});

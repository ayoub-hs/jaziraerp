import { beforeEach, describe, expect, it } from 'vitest';
import { app, request, resetTestDb, getDb, unauthenticatedRequest } from '../../tests/testApp.js';
import { businessDateKey } from '../utils/businessDate.js';
import { seedSku } from '../../tests/fixtures/catalogV2.js';

/**
 * T2 (audit fix 2026-12): an already-completed offline sale is never rejected
 * for stock/price/policy anomalies — it is saved, attributed to the claimed
 * known cashier (the authenticated syncing identity is recorded separately),
 * and flagged once per condition in audit_log for the Exceptions tab.
 */

const HOUR = 3600_000;
const nowIso = () => new Date().toISOString();
const isoAt = (ms: number) => new Date(ms).toISOString();

function seed() {
  const db = getDb();
  const t = nowIso();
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
  db.prepare(`INSERT INTO customers (id,name,type,wallet_balance,created_at,updated_at)
    VALUES ('c','Client Test','RETAIL',0,?,?)`).run(t, t);
  db.prepare(`INSERT INTO cashiers (id,name,pin,role,active,created_at) VALUES ('cash1','Ahmed','0000','CASHIER',1,?)`).run(t);
  db.prepare(`INSERT INTO cashiers (id,name,pin,role,active,created_at) VALUES ('cash-inactive','Inactif','0000','CASHIER',0,?)`).run(t);
  return db;
}

function insertSession(id: string, openedAtMs: number, status: 'OPEN' | 'CLOSED' = 'OPEN') {
  getDb().prepare(`
    INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status, closed_at)
    VALUES (?, ?, 'Countertop', ?, 0, 0, ?, ?)
  `).run(id, id.toUpperCase(), isoAt(openedAtMs), status, status === 'CLOSED' ? isoAt(openedAtMs + 2 * HOUR) : null);
  return id;
}

const saleOp = (id: string, payload: any) => ({
  temp_client_id: id,
  action_type: 'SALE',
  payload: { temp_client_id: id, client_request_id: id, date: nowIso(), ...payload }
});

const flushAdmin = (op: any) => request(app).post('/api/sync/flush').send({ operations: [op] });
const flushAs = (token: string, op: any) =>
  unauthenticatedRequest(app).post('/api/sync/flush').set('Authorization', `Bearer ${token}`).send({ operations: [op] });

let authSetupDone = false;
async function createCashierLogin(name: string, pin: string): Promise<{ id: string; token: string }> {
  if (!authSetupDone) {
    const setup = await unauthenticatedRequest(app).post('/api/auth/setup').send({ pin: '9999', password: 'masterPass123' });
    expect(setup.status).toBe(200);
    authSetupDone = true;
  }
  const created = await request(app).post('/api/cashiers').send({ name, pin, role: 'CASHIER' });
  expect(created.status).toBe(201);
  const login = await unauthenticatedRequest(app).post('/api/auth/session').send({ pin, cashier_id: created.body.id });
  expect(login.status).toBe(200);
  return { id: created.body.id, token: login.body.token };
}

function saleByClient(clientId: string): any {
  return getDb().prepare('SELECT * FROM sales WHERE synced_from_client_id = ?').get(clientId);
}

function syncFlagsFor(saleId: string): any[] {
  return getDb().prepare(`
    SELECT exception_type, action, severity, actor_cashier_id, metadata_json
    FROM audit_log
    WHERE entity_type = 'SALE' AND entity_id = ? AND exception_type LIKE 'SYNC_%'
    ORDER BY rowid ASC
  `).all(saleId) as any[];
}

function flagTypes(saleId: string): string[] {
  return syncFlagsFor(saleId).map(row => row.exception_type);
}

const baseItem = { sku_id: 'p', quantity: 1, unit_price: 10 };

describe('offline sync attribution and flags (T2)', () => {
  beforeEach(() => {
    resetTestDb();
    authSetupDone = false;
    seed();
  });

  it('normal shared-device sale synced 3 hours late raises no flag and keeps the claimed cashier', async () => {
    const opened = Date.now() - 4 * HOUR;
    const sessionId = insertSession('ses-normal', opened);
    const other = await createCashierLogin('Syncer', '7777');
    const saleDate = isoAt(Date.now() - 3 * HOUR);
    const day = businessDateKey(new Date(saleDate));

    const res = await flushAs(other.token, saleOp('off-normal', {
      session_id: sessionId,
      cashier_id: 'cash1',
      date: saleDate,
      device_id: 'DEV1',
      receipt_number: `REC-DEV1-${day}-0001`,
      items: [baseItem],
      cash_paid: 10
    }));
    expect(res.status).toBe(200);
    expect(res.body.failed).toHaveLength(0);
    const sale = saleByClient('off-normal');
    expect(sale).toBeTruthy();
    expect(sale.cashier_id).toBe('cash1');
    expect(sale.cashier_name).toBe('Ahmed');
    expect(flagTypes(sale.id)).toEqual([]);
  });

  it('flags a price override made while price approval is on, exactly once on replay', async () => {
    getDb().prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('pos_price_approval_enabled', '1')").run();
    const sessionId = insertSession('ses-override', Date.now() - HOUR);
    const cashier = await createCashierLogin('Caissier', '4321');
    const op = saleOp('off-override', {
      session_id: sessionId,
      cashier_id: cashier.id,
      items: [{ sku_id: 'p', quantity: 1, unit_price: 1 }],
      cash_paid: 1
    });

    const res = await flushAs(cashier.token, op);
    expect(res.body.failed).toHaveLength(0);
    const sale = saleByClient('off-override');
    expect(sale).toBeTruthy();
    expect(sale.total_ttc).toBe(1);
    expect(flagTypes(sale.id)).toEqual(['SYNC_PRICE_OVERRIDE']);

    const replay = await flushAs(cashier.token, op);
    expect(replay.body.failed).toHaveLength(0);
    expect(flagTypes(sale.id)).toEqual(['SYNC_PRICE_OVERRIDE']);
    const count: any = getDb().prepare('SELECT COUNT(*) AS c FROM sales WHERE synced_from_client_id = ?').get('off-override');
    expect(count.c).toBe(1);
  });

  it('saves and flags a sale with no session, and one with an unknown session', async () => {
    const noSession = await flushAdmin(saleOp('off-nosession', {
      cashier_id: 'cash1',
      items: [baseItem],
      cash_paid: 10
    }));
    expect(noSession.body.failed).toHaveLength(0);
    const saleA = saleByClient('off-nosession');
    expect(saleA).toBeTruthy();
    expect(saleA.session_id).toBeNull();
    expect(flagTypes(saleA.id)).toEqual(['SYNC_SESSION_MISSING']);
    const metaA = JSON.parse(syncFlagsFor(saleA.id)[0].metadata_json);
    expect(metaA.reason).toBe('SESSION_MISSING');

    const unknown = await flushAdmin(saleOp('off-unknownsession', {
      session_id: 'ses-ghost',
      cashier_id: 'cash1',
      items: [baseItem],
      cash_paid: 10
    }));
    expect(unknown.body.failed).toHaveLength(0);
    const saleB = saleByClient('off-unknownsession');
    expect(saleB).toBeTruthy();
    expect(flagTypes(saleB.id)).toContain('SYNC_SESSION_MISSING');
    const metaB = JSON.parse(syncFlagsFor(saleB.id).find((row: any) => row.exception_type === 'SYNC_SESSION_MISSING').metadata_json);
    expect(metaB.reason).toBe('SESSION_UNKNOWN');
    expect(metaB.session_id).toBe('ses-ghost');
  });

  it('flags a sale older than offline_late_flag_hours (default 48) and honours the setting', async () => {
    const sessionId = insertSession('ses-late', Date.now() - 96 * HOUR);
    const late = await flushAdmin(saleOp('off-late72', {
      session_id: sessionId,
      cashier_id: 'cash1',
      date: isoAt(Date.now() - 72 * HOUR),
      items: [baseItem],
      cash_paid: 10
    }));
    expect(late.body.failed).toHaveLength(0);
    const sale = saleByClient('off-late72');
    expect(flagTypes(sale.id)).toEqual(['SYNC_LATE_SALE']);
    const meta = JSON.parse(syncFlagsFor(sale.id)[0].metadata_json);
    expect(meta.threshold_hours).toBe(48);

    const put = await request(app).put('/api/settings').send({ offline_late_flag_hours: '100' });
    expect(put.status).toBe(200);
    const notLate = await flushAdmin(saleOp('off-late72b', {
      session_id: sessionId,
      cashier_id: 'cash1',
      date: isoAt(Date.now() - 72 * HOUR),
      items: [baseItem],
      cash_paid: 10,
      client_request_id: 'off-late72b'
    }));
    expect(notLate.body.failed).toHaveLength(0);
    expect(flagTypes(saleByClient('off-late72b').id)).toEqual([]);
  });

  it('flags a sale dated before its session opened, but not exactly at opening (timezone-normalized)', async () => {
    const opened = Date.now() - 2 * HOUR;
    const sessionId = insertSession('ses-boundary', opened);

    const before = await flushAdmin(saleOp('off-before-open', {
      session_id: sessionId,
      cashier_id: 'cash1',
      date: isoAt(opened - 1000),
      items: [baseItem],
      cash_paid: 10
    }));
    expect(before.body.failed).toHaveLength(0);
    expect(flagTypes(saleByClient('off-before-open').id)).toEqual(['SYNC_DATE_BEFORE_SESSION']);

    const atOpen = await flushAdmin(saleOp('off-at-open', {
      session_id: sessionId,
      cashier_id: 'cash1',
      date: isoAt(opened),
      items: [baseItem],
      cash_paid: 10
    }));
    expect(atOpen.body.failed).toHaveLength(0);
    expect(flagTypes(saleByClient('off-at-open').id)).toEqual([]);

    // Same instant expressed with a +01:00 offset must compare equally.
    const shiftedInstant = opened - 30 * 60_000;
    const shifted = `${isoAt(shiftedInstant + HOUR).slice(0, 19)}+01:00`;
    const tz = await flushAdmin(saleOp('off-tz-shift', {
      session_id: sessionId,
      cashier_id: 'cash1',
      date: shifted,
      items: [baseItem],
      cash_paid: 10
    }));
    expect(tz.body.failed).toHaveLength(0);
    expect(flagTypes(saleByClient('off-tz-shift').id)).toEqual(['SYNC_DATE_BEFORE_SESSION']);
  });

  it('flags a receipt device prefix that differs from device_id', async () => {
    const sessionId = insertSession('ses-receipt', Date.now() - HOUR);
    const saleDate = nowIso();
    const day = businessDateKey(new Date(saleDate));
    const res = await flushAdmin(saleOp('off-receipt', {
      session_id: sessionId,
      cashier_id: 'cash1',
      date: saleDate,
      device_id: 'DEV1',
      receipt_number: `REC-DEV9-${day}-0003`,
      items: [baseItem],
      cash_paid: 10
    }));
    expect(res.body.failed).toHaveLength(0);
    const sale = saleByClient('off-receipt');
    expect(sale).toBeTruthy();
    expect(flagTypes(sale.id)).toEqual(['SYNC_RECEIPT_DEVICE_MISMATCH']);
    const meta = JSON.parse(syncFlagsFor(sale.id)[0].metadata_json);
    expect(meta.claimed_receipt_number).toBe(`REC-DEV9-${day}-0003`);
    expect(meta.device_id).toBe('DEV1');
  });

  it('falls back to the authenticated cashier and flags an unknown claimed cashier', async () => {
    const sessionId = insertSession('ses-ghostcash', Date.now() - HOUR);
    const auth = await createCashierLogin('Syncer', '7777');
    const res = await flushAs(auth.token, saleOp('off-ghost-cashier', {
      session_id: sessionId,
      cashier_id: 'ghost-404',
      items: [baseItem],
      cash_paid: 10
    }));
    expect(res.body.failed).toHaveLength(0);
    const sale = saleByClient('off-ghost-cashier');
    expect(sale).toBeTruthy();
    expect(sale.cashier_id).toBe(auth.id);
    expect(sale.cashier_name).toBe('Syncer');
    expect(flagTypes(sale.id)).toEqual(['SYNC_CASHIER_CLAIM_INVALID']);
    const meta = JSON.parse(syncFlagsFor(sale.id)[0].metadata_json);
    expect(meta.claimed_cashier_id).toBe('ghost-404');
    expect(meta.claimed_status).toBe('UNKNOWN');
    expect(meta.authenticated_cashier_id).toBe(auth.id);
  });

  it('keeps an inactive claimed cashier (historical attribution) and flags the claim', async () => {
    const sessionId = insertSession('ses-inactive', Date.now() - HOUR);
    const auth = await createCashierLogin('Syncer', '7777');
    const res = await flushAs(auth.token, saleOp('off-inactive-claim', {
      session_id: sessionId,
      cashier_id: 'cash-inactive',
      items: [baseItem],
      cash_paid: 10
    }));
    expect(res.body.failed).toHaveLength(0);
    const sale = saleByClient('off-inactive-claim');
    expect(sale.cashier_id).toBe('cash-inactive');
    expect(sale.cashier_name).toBe('Inactif');
    expect(flagTypes(sale.id)).toEqual(['SYNC_CASHIER_CLAIM_INVALID']);
    const meta = JSON.parse(syncFlagsFor(sale.id)[0].metadata_json);
    expect(meta.claimed_cashier_id).toBe('cash-inactive');
    expect(meta.claimed_status).toBe('INACTIVE');
    expect(meta.authenticated_cashier_id).toBe(auth.id);
  });

  it('flags a future-dated sale beyond the clock skew instead of rejecting it', async () => {
    const sessionId = insertSession('ses-future', Date.now() - HOUR);
    const res = await flushAdmin(saleOp('off-future2h', {
      session_id: sessionId,
      cashier_id: 'cash1',
      date: isoAt(Date.now() + 2 * HOUR),
      items: [baseItem],
      cash_paid: 10
    }));
    expect(res.body.failed).toHaveLength(0);
    const sale = saleByClient('off-future2h');
    expect(sale).toBeTruthy();
    expect(flagTypes(sale.id)).toEqual(['SYNC_FUTURE_DATED']);

    const withinSkew = await flushAdmin(saleOp('off-future2m', {
      session_id: sessionId,
      cashier_id: 'cash1',
      date: isoAt(Date.now() + 2 * 60_000),
      items: [baseItem],
      cash_paid: 10
    }));
    expect(withinSkew.body.failed).toHaveLength(0);
    expect(flagTypes(saleByClient('off-future2m').id)).toEqual([]);
  });

  it('does not flag a sale synced after its session closed', async () => {
    const opened = Date.now() - 3 * HOUR;
    const sessionId = insertSession('ses-closed', opened, 'CLOSED');
    const res = await flushAdmin(saleOp('off-closed-session', {
      session_id: sessionId,
      cashier_id: 'cash1',
      date: isoAt(opened + HOUR),
      items: [baseItem],
      cash_paid: 10
    }));
    expect(res.body.failed).toHaveLength(0);
    const sale = saleByClient('off-closed-session');
    expect(sale.session_id).toBe(sessionId);
    expect(flagTypes(sale.id)).toEqual([]);
  });

  it('never leaves cashier_name null when no cashier identity is authenticated or claimed', async () => {
    const sessionId = insertSession('ses-noname', Date.now() - HOUR);
    const res = await flushAdmin(saleOp('off-no-cashier', {
      session_id: sessionId,
      items: [baseItem],
      cash_paid: 10
    }));
    expect(res.body.failed).toHaveLength(0);
    const sale = saleByClient('off-no-cashier');
    expect(sale.cashier_id).toBeNull();
    expect(sale.cashier_name).toBeTruthy();
    expect(flagTypes(sale.id)).toEqual([]);
  });

  it('exposes the flags through the filterable exceptions endpoint', async () => {
    const sessionId = insertSession('ses-exc', Date.now() - 96 * HOUR);
    await flushAdmin(saleOp('off-exposed', {
      session_id: sessionId,
      cashier_id: 'cash1',
      date: isoAt(Date.now() - 72 * HOUR),
      items: [baseItem],
      cash_paid: 10
    }));
    const sale = saleByClient('off-exposed');
    const res = await request(app).get('/api/security/exceptions?exception_type=SYNC_LATE_SALE');
    expect(res.status).toBe(200);
    expect(res.body.rows.some((row: any) => row.entity_id === sale.id)).toBe(true);
    expect(res.body.types?.map((row: any) => row.exception_type)).toContain('SYNC_LATE_SALE');
  });
});

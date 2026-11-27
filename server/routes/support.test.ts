import { describe, expect, it } from 'vitest';
import { app, request, resetTestDb, getDb } from '../../tests/testApp.js';
import { writeAudit } from '../services/auditLog.js';

describe('support bundle', () => {
  it('returns build, counts and audit head without paths or secrets', async () => {
    resetTestDb();
    writeAudit(getDb(), { cashier_name: 'Système', role: 'SYSTEM' }, {
      action: 'SUPPORT_BUNDLE_TEST',
      entity_type: 'SYSTEM'
    });
    const res = await request(app).get('/api/support/bundle');
    expect(res.status).toBe(200);
    expect(res.body.build_id).toBeTruthy();
    expect(res.body.db.quick_check).toBe('ok');
    expect(res.body.db.counts.products).toBeGreaterThanOrEqual(0);
    expect(Array.isArray(res.body.audit_head)).toBe(true);
    expect(res.body.audit_head[0].action).toBe('SUPPORT_BUNDLE_TEST');
    expect(res.body.audit_head[0].created_at).toBeTruthy();
    const raw = JSON.stringify(res.body);
    expect(raw).not.toContain('/home/');
    expect(raw).not.toContain(process.cwd());
  });
});

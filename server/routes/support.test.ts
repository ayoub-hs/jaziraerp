import { describe, expect, it } from 'vitest';
import { app, request, resetTestDb } from '../../tests/testApp.js';

describe('support bundle', () => {
  it('returns build, counts and audit head without paths or secrets', async () => {
    resetTestDb();
    const res = await request(app).get('/api/support/bundle');
    expect(res.status).toBe(200);
    expect(res.body.build_id).toBeTruthy();
    expect(res.body.db.quick_check).toBe('ok');
    expect(res.body.db.counts.products).toBeGreaterThanOrEqual(0);
    expect(Array.isArray(res.body.audit_head)).toBe(true);
    const raw = JSON.stringify(res.body);
    expect(raw).not.toContain('/home/');
    expect(raw).not.toContain(process.cwd());
  });
});

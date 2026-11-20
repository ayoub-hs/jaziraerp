import { describe, expect, it } from 'vitest';
import { app, request, resetTestDb } from '../../tests/testApp.js';

describe('Readiness probe', () => {
  it('reports DB, backup and disk checks without exposing host paths', async () => {
    resetTestDb();
    const res = await request(app).get('/api/health/ready');
    expect(res.status).toBe(200);
    expect(res.body.checks.db).toBe('ok');
    expect(['ok', 'stale', 'missing', 'error']).toContain(res.body.checks.backups);
    expect(['ok', 'low', 'critical', 'unknown']).toContain(res.body.checks.disk);
    expect(['ok', 'degraded']).toContain(res.body.status);
    expect(JSON.stringify(res.body)).not.toContain('/home/');
    expect(JSON.stringify(res.body)).not.toContain(process.cwd());
  });

  it('keeps the simple health endpoint unchanged', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });
});

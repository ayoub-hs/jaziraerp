import { describe, it, expect } from 'vitest';
import { app, request, unauthenticatedRequest } from '../../tests/testApp.js';

describe('Swagger / OpenAPI Documentation & Security Headers', () => {
  it('serves the OpenAPI 3.0 specification JSON at /api-docs/openapi.json', async () => {
    const res = await request(app).get('/api-docs/openapi.json');
    expect(res.status).toBe(200);
    expect(res.body.openapi).toBe('3.0.3');
    expect(res.body.info.title).toContain('ERP & POS API');
    expect(res.body.paths).toHaveProperty('/catalog-v2/products');
    expect(res.body.paths).toHaveProperty('/sales');
    expect(res.body.paths).toHaveProperty('/bundles');
  });

  it('serves the self-contained interactive Swagger HTML UI at /api-docs', async () => {
    const res = await request(app).get('/api-docs');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.text).toContain('ERP & POS — OpenAPI 3.0');
    expect(res.text).toContain('searchInput');
  });

  it('T8: requires an ADMIN session for /api-docs (anonymous 401, cashier 403)', async () => {
    const anon = await unauthenticatedRequest(app).get('/api-docs/openapi.json');
    expect(anon.status).toBe(401);

    const { getDb } = await import('../../tests/testApp.js');
    const crypto = await import('crypto');
    const token = 'swagger-cashier-token';
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    const now = new Date().toISOString();
    const db = getDb();
    db.prepare(`
      INSERT INTO auth_sessions (id, token_hash, cashier_id, cashier_name, role, created_at, last_seen_at, expires_at)
      VALUES ('swagger-cashier-session', ?, 'cashier-swagger', 'Caissier', 'CASHIER', ?, ?, ?)
    `).run(hash, now, now, new Date(Date.now() + 3600_000).toISOString());

    const cashier = await unauthenticatedRequest(app).get('/api-docs')
      .set('Authorization', `Bearer ${token}`);
    expect(cashier.status).toBe(403);
  });

  it('sets standard security headers on API responses', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
  });
});

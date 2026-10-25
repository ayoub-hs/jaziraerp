import { describe, it, expect } from 'vitest';
import { app, request } from '../../tests/testApp.js';

describe('Swagger / OpenAPI Documentation & Security Headers', () => {
  it('serves the OpenAPI 3.0 specification JSON at /api-docs/openapi.json', async () => {
    const res = await request(app).get('/api-docs/openapi.json');
    expect(res.status).toBe(200);
    expect(res.body.openapi).toBe('3.0.3');
    expect(res.body.info.title).toContain('Al Jazira SHSP ERP');
    expect(res.body.paths).toHaveProperty('/products');
    expect(res.body.paths).toHaveProperty('/sales');
    expect(res.body.paths).toHaveProperty('/bundles');
  });

  it('serves the self-contained interactive Swagger HTML UI at /api-docs', async () => {
    const res = await request(app).get('/api-docs');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.text).toContain('Al Jazira ERP & Librairie — OpenAPI 3.0');
    expect(res.text).toContain('searchInput');
  });

  it('sets standard security headers on API responses', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
  });
});

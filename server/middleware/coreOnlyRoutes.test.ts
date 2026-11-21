import { beforeEach, describe, expect, it } from 'vitest';
import { app, getDb, request, resetTestDb } from '../../tests/testApp.js';

function setCoreOnly(): void {
  getDb()
    .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('enabled_modules', '[]')")
    .run();
}

describe('core-only route matrix', () => {
  beforeEach(() => {
    resetTestDb();
    setCoreOnly();
  });

  it('keeps every WRITES-module read available and blocks its writes', async () => {
    const writes = [
      '/api/materials',
      '/api/formulations',
      '/api/production/batches',
      '/api/containers/types',
      '/api/containers/transactions',
      '/api/commercial-paper',
      '/api/accounting/expenses',
      '/api/withholding'
    ];

    for (const path of writes) {
      const blocked = await request(app).post(path).send({});
      expect(blocked.status, path).toBe(403);
      expect(blocked.body.code, path).toBe('MODULE_DISABLED');
    }

    const reads = [
      '/api/materials',
      '/api/formulations',
      '/api/production/batches',
      '/api/containers',
      '/api/commercial-paper',
      '/api/accounting/expenses',
      '/api/accounting/cash-flow',
      '/api/withholding',
      '/api/orders',
      '/api/delivery-zones'
    ];
    for (const path of reads) {
      expect((await request(app).get(path)).status, path).toBe(200);
    }
  });

  it('keeps legal obligations outside module gates', async () => {
    const legalReads = [
      '/api/reports/sales-by-customer',
      '/api/reports/vat-return?from=2026-01-01&to=2026-01-31',
      '/api/credit-notes',
      '/api/purchase-returns',
      '/api/fiscal/periods',
      '/api/tax/catalog',
      '/api/exports/legal-archive?from=2026-01-01&to=2026-01-31'
    ];
    for (const path of legalReads) {
      expect((await request(app).get(path)).status, path).toBe(200);
    }
  });
});

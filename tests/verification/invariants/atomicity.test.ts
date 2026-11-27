import { beforeEach, describe, expect, it } from 'vitest';
import { app, request, resetTestDb } from '../../testApp.js';
import { seedSku } from '../../fixtures/catalogV2.js';
import { seedWorld, openSession } from './harness.js';
import { snapshotDb, diffSnapshots } from '../helpers/snapshot.js';

/**
 * A1 — a failure injected after the first stock move must roll the whole sale
 * transaction back. The second line is a lot-tracked SKU with no real lot, so
 * `recordStockMove` throws after the first line already moved stock.
 */
describe('atomicity — a mid-transaction stock failure leaves no partial rows', () => {
  let db: any;
  let sessionId: string;

  beforeEach(async () => {
    db = resetTestDb();
    seedWorld(db);
    seedSku(db, {
      skuId: 'sku-needs-lot',
      productName: 'Lot obligatoire',
      retailPrice: 5,
      stockQty: 0,
      stockCost: 1,
      trackLots: true
    });
    sessionId = await openSession();
  });

  it('rolls back sale header, lines, stock moves, stock levels and audit', async () => {
    const before = snapshotDb(db);
    const failed = await request(app).post('/api/sales').send({
      session_id: sessionId,
      items: [
        { sku_id: 'sku-a', quantity: 1, unit_price: 10 },
        { sku_id: 'sku-needs-lot', quantity: 1, unit_price: 5 }
      ],
      cash_paid: 15
    });
    expect([400, 500]).toContain(failed.status);
    expect(diffSnapshots(before, snapshotDb(db))).toEqual([]);

    // The connection and transaction machinery still work after the rollback.
    const ok = await request(app).post('/api/sales').send({
      session_id: sessionId,
      items: [{ sku_id: 'sku-a', quantity: 1, unit_price: 10 }],
      cash_paid: 10
    });
    expect(ok.status).toBe(201);
  });

  it('writes a SALE_CREATED audit row for a plain POS sale', async () => {
    const created = await request(app).post('/api/sales').send({
      session_id: sessionId,
      items: [{ sku_id: 'sku-a', quantity: 1, unit_price: 10 }],
      cash_paid: 10
    });
    expect(created.status).toBe(201);
    const audit: any = db.prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action = 'SALE_CREATED'").get();
    expect(audit.c).toBe(1);
  });
});

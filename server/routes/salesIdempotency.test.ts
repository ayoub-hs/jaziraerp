import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, getDb, resetTestDb } from '../../tests/testApp.js';
import { seedSku, skuStock } from '../../tests/fixtures/catalogV2.js';

function seed() {
  getDb().prepare(`
    INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, status)
    VALUES ('ses-idem', 'SES-IDEM', 'Countertop', ?, 0, 'OPEN')
  `).run(new Date().toISOString());
  seedSku(getDb(), {
    skuId: 'prod-idem',
    productName: 'Produit Idempotent',
    variantLabel: 'Pièce',
    retailPrice: 10,
    wholesalePrice: 10,
    stockQty: 10,
    stockCost: 5,
    barcodes: [{ barcode: '619000009088', isPrimary: true }]
  });
}

function saleBody(clientRequestId: string, overrides: Record<string, unknown> = {}) {
  return {
    session_id: 'ses-idem',
    client_request_id: clientRequestId,
    device_id: 'DEV-IDEM',
    items: [{ sku_id: 'prod-idem', quantity: 1, unit_price: 10 }],
    cash_paid: 10,
    cash_tendered: 10,
    ...overrides
  };
}

describe('Checkout intent idempotency', () => {
  beforeEach(() => {
    resetTestDb();
    seed();
  });

  it('returns the same sale for a replayed client_request_id and moves stock once', async () => {
    const first = await request(app).post('/api/sales').send(saleBody('req-idem-1'));
    expect(first.status).toBe(201);
    const saleId = first.body.sale_id;
    expect(saleId).toBeTruthy();

    const stored: any = getDb()
      .prepare('SELECT client_request_id, device_id FROM sales WHERE id = ?')
      .get(saleId);
    expect(stored.client_request_id).toBe('req-idem-1');
    expect(stored.device_id).toBe('DEV-IDEM');

    const second = await request(app).post('/api/sales').send(saleBody('req-idem-1'));
    expect(second.status).toBe(201);
    expect(second.body.sale_id).toBe(saleId);

    const count: any = getDb().prepare('SELECT COUNT(*) AS c FROM sales').get();
    expect(count.c).toBe(1);
    expect(skuStock(getDb(), 'prod-idem')).toBe(9);
  });

  it('recovers from a missing idempotency row by replaying the sale row', async () => {
    const first = await request(app).post('/api/sales').send(saleBody('req-idem-2'));
    expect(first.status).toBe(201);

    getDb().prepare("DELETE FROM processed_requests WHERE request_id = ?").run('req-idem-2');

    const retry = await request(app).post('/api/sales').send(saleBody('req-idem-2'));
    expect(retry.status).toBe(201);
    expect(retry.body.sale_id).toBe(first.body.sale_id);
    expect(retry.body.replayed).toBe(true);

    const count: any = getDb().prepare('SELECT COUNT(*) AS c FROM sales').get();
    expect(count.c).toBe(1);
    expect(skuStock(getDb(), 'prod-idem')).toBe(9);
  });

  it('resolves a committed checkout by request id and device id', async () => {
    const sale = await request(app).post('/api/sales').send(saleBody('req-idem-3'));
    expect(sale.status).toBe(201);

    const resolved = await request(app).get(
      '/api/sales/resolve?client_request_id=req-idem-3&device_id=DEV-IDEM'
    );
    expect(resolved.status).toBe(200);
    expect(resolved.body.found).toBe(true);
    expect(resolved.body.sale.sale_id).toBe(sale.body.sale_id);
    expect(resolved.body.sale.receipt_number).toBe(sale.body.receipt_number);

    const missing = await request(app).get(
      '/api/sales/resolve?client_request_id=req-idem-missing&device_id=DEV-IDEM'
    );
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe('SALE_NOT_FOUND');

    const otherDevice = await request(app).get(
      '/api/sales/resolve?client_request_id=req-idem-3&device_id=OTHER-DEVICE'
    );
    expect(otherDevice.status).toBe(404);
  });

  it('creates one sale for two concurrent submissions of the same intent', async () => {
    const [a, b] = await Promise.all([
      request(app).post('/api/sales').send(saleBody('req-idem-4')),
      request(app).post('/api/sales').send(saleBody('req-idem-4'))
    ]);
    expect([a.status, b.status].every(status => status === 201 || status === 409)).toBe(true);
    const saleIds = [a, b]
      .filter(res => res.status === 201)
      .map(res => res.body.sale_id);
    expect(new Set(saleIds).size).toBe(1);

    const count: any = getDb().prepare('SELECT COUNT(*) AS c FROM sales').get();
    expect(count.c).toBe(1);
    expect(skuStock(getDb(), 'prod-idem')).toBe(9);
  });

  it('replays a FACTURE intent after its HTTP response was lost', async () => {
    const body = saleBody('req-idem-facture', { document_type: 'FACTURE', cash_paid: 11, cash_tendered: 11 });
    const first = await request(app).post('/api/sales').send(body);
    expect(first.status).toBe(201);

    getDb().prepare("DELETE FROM processed_requests WHERE request_id = ?").run('req-idem-facture');

    const retry = await request(app).post('/api/sales').send(body);
    expect(retry.status).toBe(201);
    expect(retry.body.sale_id).toBe(first.body.sale_id);
    expect(retry.body.replayed).toBe(true);

    const count: any = getDb()
      .prepare("SELECT COUNT(*) AS c FROM sales WHERE document_type = 'FACTURE'")
      .get();
    expect(count.c).toBe(1);
    expect(skuStock(getDb(), 'prod-idem')).toBe(9);
  });

  it('reconciles an offline flush with an already-committed online intent', async () => {
    const first = await request(app).post('/api/sales').send(saleBody('req-idem-cross'));
    expect(first.status).toBe(201);
    getDb().prepare("DELETE FROM processed_requests WHERE request_id = ?").run('req-idem-cross');

    const flush = await request(app).post('/api/sync/flush').send({
      operations: [{
        temp_client_id: 'temp-cross-path',
        action_type: 'SALE',
        payload: {
          ...saleBody('req-idem-cross'),
          client_request_id: 'req-idem-cross',
          receipt_number: 'REC-CROSS-0001',
          date: new Date().toISOString()
        }
      }]
    });
    expect(flush.status).toBe(200);
    expect(flush.body.failed).toEqual([]);
    expect(flush.body.reconciled[0].server_id).toBe(first.body.sale_id);

    const count: any = getDb().prepare('SELECT COUNT(*) AS c FROM sales').get();
    expect(count.c).toBe(1);
    expect(skuStock(getDb(), 'prod-idem')).toBe(9);
  });

  it('enforces one sale per client_request_id at the database level', () => {
    const insert = getDb().prepare(`
      INSERT INTO sales (
        id, receipt_number, date, subtotal_ht, tva_amount, total_ttc,
        status, client_request_id, created_at
      ) VALUES (?, ?, ?, 0, 0, 0, 'COMPLETED', ?, ?)
    `);
    const now = new Date().toISOString();
    insert.run('raw-1', 'RAW-1', now, 'req-raw-unique', now);
    expect(() => insert.run('raw-2', 'RAW-2', now, 'req-raw-unique', now)).toThrow(/UNIQUE/);
  });
});

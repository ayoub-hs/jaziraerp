import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, getDb, resetTestDb } from '../../tests/testApp.js';
import { seedSku, skuStock } from '../../tests/fixtures/catalogV2.js';
import { businessDateKey } from '../utils/businessDate.js';
import { buildOfflineTaxSnapshot } from '../../src/services/offlineTax.js';

describe('Offline Storage & Sync Engine Module (HTTP Routes)', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('GET /api/sync/pull returns master catalog and active register state', async () => {
    const res = await request(app).get('/api/sync/pull');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.products)).toBe(true);
    expect(Array.isArray(res.body.customers)).toBe(true);
    expect(Array.isArray(res.body.container_types)).toBe(true);
    expect(Array.isArray(res.body.open_sessions)).toBe(true);
    expect(typeof res.body.server_time).toBe('string');
  });

  it('replays a PosV2 SKU sale with its device receipt and frozen identity', async () => {
    seedSku(getDb(), {
      skuId: 'sku-pos-offline',
      productName: 'Lavender Offline',
      variantLabel: '1 L',
      retailPrice: 10,
      stockQty: 5,
      stockCost: 4,
      barcodes: [{ barcode: '619000111222', isPrimary: true }]
    });
    const day = businessDateKey(new Date());
    const receipt = `REC-DEV42-${day}-0003`;

    const flush = await request(app).post('/api/sync/flush').send({
      operations: [{
        temp_client_id: 'temp_pos_offline_1',
        action_type: 'SALE',
        created_at: new Date().toISOString(),
        payload: {
          date: new Date().toISOString(),
          device_id: 'DEV42',
          receipt_number: receipt,
          cash_paid: 20,
          cash_tendered: 20,
          total_ttc: 20,
          shop_snapshot: { shop_name: 'Boutique Test' },
          items: [{
            sku_id: 'sku-pos-offline',
            quantity: 2,
            unit_price: 10,
            product_name_snapshot: 'Lavender Offline',
            size_label_snapshot: '1 L',
            barcode_snapshot: '619000111222'
          }]
        }
      }]
    });

    expect(flush.status).toBe(200);
    expect(flush.body.failed).toEqual([]);
    expect(flush.body.reconciled[0].receipt_number).toBe(receipt);

    const sale: any = getDb().prepare(`
      SELECT s.*, si.sku_id, si.product_name_snapshot, si.size_label_snapshot, si.barcode_snapshot
      FROM sales s JOIN sale_items si ON si.sale_id = s.id
      WHERE s.synced_from_client_id = ?
    `).get('temp_pos_offline_1');
    expect(sale.receipt_number).toBe(receipt);
    expect(sale.shop_name_snapshot).toBe('Boutique Test');
    expect(sale.sku_id).toBe('sku-pos-offline');
    expect(sale.product_name_snapshot).toBe('Lavender Offline');
    expect(sale.size_label_snapshot).toBe('1 L');
    expect(sale.barcode_snapshot).toBe('619000111222');
    expect(skuStock(getDb(), 'sku-pos-offline')).toBe(3);
  });

  it('accepts double-selling the last unit from two offline counters without blocking (accepted risk)', async () => {
    // 1. Create a SKU with stock = 1
    seedSku(getDb(), {
      skuId: 'prod-last-unit',
      productName: 'Last Unit Item',
      variantLabel: '1L',
      retailPrice: 10.000,
      wholesalePrice: 8.000,
      stockQty: 1,
      stockCost: 5,
      barcodes: [{ barcode: '619000999111', isPrimary: true }]
    });
    const productId = 'prod-last-unit';

    // 2. Create customer
    const custRes = await request(app)
      .post('/api/customers')
      .send({
        name: 'Offline Customer',
        type: 'RESELLER'
      });
    const customerId = custRes.body.id;

    // 3. Counter 1 & Counter 2 both sold the item offline. Now they flush to server.
    const flushRes = await request(app)
      .post('/api/sync/flush')
      .send({
        operations: [
          {
            temp_client_id: 'temp_counter1_sale',
            action_type: 'SALE',
            payload: {
              customer_id: customerId,
              items: [{ sku_id: productId, quantity: 1, unit_price: 10.000, pack_multiplier: 1 }],
              cash_paid: 10.000,
              date: '2026-09-07T10:00:00Z'
            }
          },
          {
            temp_client_id: 'temp_counter2_sale',
            action_type: 'SALE',
            payload: {
              customer_id: customerId,
              items: [{ sku_id: productId, quantity: 1, unit_price: 10.000, pack_multiplier: 1 }],
              cash_paid: 10.000,
              date: '2026-09-07T10:05:00Z'
            }
          }
        ]
      });

    expect(flushRes.status).toBe(200);
    expect(flushRes.body.success).toBe(true);
    expect(flushRes.body.processed_count).toBe(2);

    // 4. Verify both sales exist in the DB
    const db = getDb();
    const sales = db.prepare('SELECT id, synced_from_client_id FROM sales').all();
    expect(sales.length).toBe(2);

    // 5. Verify stock dropped to -1 (recorded cleanly as deficit for manual resolution, NOT blocked)
    expect(skuStock(getDb(), productId)).toBe(-1);
  });

  it('reconciles offline sales and generates official sequential numbers and tickets upon sync', async () => {
    // 1. Setup SKU & customer
    seedSku(getDb(), {
      skuId: 'prod-sync-credit',
      productName: 'Prod',
      retailPrice: 10.000,
      stockQty: 5,
      stockCost: 5
    });
    const custRes = await request(app)
      .post('/api/customers')
      .send({ name: 'Credit Customer', type: 'RESELLER' });

    // 2. Flush offline credit sale
    const flushRes = await request(app)
      .post('/api/sync/flush')
      .send({
        operations: [
          {
            temp_client_id: 'temp-sync-ticket-01',
            action_type: 'SALE',
            payload: {
              customer_id: custRes.body.id,
              items: [{ sku_id: 'prod-sync-credit', quantity: 1, unit_price: 10.000, pack_multiplier: 1 }],
              credit_amount: 10.000,
              total_discount: 0
            }
          }
        ]
      });

    expect(flushRes.status).toBe(200);
    expect(flushRes.body.reconciled.length).toBe(1);

    const reconciled = flushRes.body.reconciled[0];
    expect(reconciled.temp_client_id).toBe('temp-sync-ticket-01');
    expect(reconciled.receipt_number).toMatch(/^REC-/);
    expect(reconciled.ticket_number).toMatch(/^TKT-/);

    // 3. Verify debt ticket exists in DB with UNPAID status
    const db = getDb();
    const ticket: any = db.prepare('SELECT * FROM customer_debt_tickets WHERE sale_id = ?').get(reconciled.server_id);
    expect(ticket).toBeDefined();
    expect(ticket.ticket_number).toBe(reconciled.ticket_number);
    expect(ticket.remaining_amount).toBe(10);
    expect(ticket.status).toBe('UNPAID');
  });

  it('syncs offline container transactions and updates customer loans and shop stock', async () => {
    // 1. Create container type with initial stock 10
    const ctRes = await request(app)
      .post('/api/containers/types')
      .send({ name: '10L Jerrycan', stock_quantity: 10 });
    const containerTypeId = ctRes.body.id;

    // 2. Create customer
    const custRes = await request(app)
      .post('/api/customers')
      .send({ name: 'Container Client', type: 'RESELLER' });
    const customerId = custRes.body.id;

    // 3. Flush offline GIVE action: 3 containers
    const flushRes = await request(app)
      .post('/api/sync/flush')
      .send({
        operations: [
          {
            temp_client_id: 'temp-cont-01',
            action_type: 'CONTAINER_TRANSACTION',
            payload: {
              customer_id: customerId,
              container_type_id: containerTypeId,
              action: 'GIVE',
              quantity: 3,
              notes: 'Offline loan'
            }
          }
        ]
      });

    expect(flushRes.status).toBe(200);
    expect(flushRes.body.processed_count).toBe(1);

    // 4. Verify shop stock decremented to 7 via GET /api/containers/types
    const typesRes = await request(app).get('/api/containers/types');
    const ct = typesRes.body.find((t: any) => t.id === containerTypeId);
    expect(ct.stock_quantity).toBe(7);

    // 5. Verify customer loan balance is 3 via GET /api/containers/loans?customer_id=...
    const loansRes = await request(app).get(`/api/containers/loans?customer_id=${customerId}`);
    expect(loansRes.status).toBe(200);
    const loan = loansRes.body.find((l: any) => l.container_type_id === containerTypeId);
    expect(loan.quantity_owed).toBe(3);
  });

  it('routes sync RETURN above owed count to failed unless correction=true', async () => {
    const ctRes = await request(app)
      .post('/api/containers/types')
      .send({ name: 'Sync Jerrycan', stock_quantity: 10 });
    const custRes = await request(app)
      .post('/api/customers')
      .send({ name: 'Sync Container Client', type: 'RESELLER' });

    const flushRes = await request(app)
      .post('/api/sync/flush')
      .send({
        operations: [
          {
            temp_client_id: 'temp-sync-give-01',
            action_type: 'CONTAINER_TRANSACTION',
            payload: {
              customer_id: custRes.body.id,
              container_type_id: ctRes.body.id,
              action: 'GIVE',
              quantity: 2
            }
          }
        ]
      });
    expect(flushRes.body.reconciled).toHaveLength(1);

    const badFlush = await request(app)
      .post('/api/sync/flush')
      .send({
        operations: [
          {
            temp_client_id: 'temp-sync-return-over',
            action_type: 'CONTAINER_TRANSACTION',
            payload: {
              customer_id: custRes.body.id,
              container_type_id: ctRes.body.id,
              action: 'RETURN',
              quantity: 5
            }
          },
          {
            temp_client_id: 'temp-sync-return-fix',
            action_type: 'CONTAINER_TRANSACTION',
            payload: {
              customer_id: custRes.body.id,
              container_type_id: ctRes.body.id,
              action: 'RETURN',
              quantity: 5,
              correction: true,
              notes: 'Correction inventaire contenants'
            }
          }
        ]
      });

    expect(badFlush.body.failed).toHaveLength(1);
    expect(badFlush.body.failed[0]).toMatchObject({
      temp_client_id: 'temp-sync-return-over',
      action_type: 'CONTAINER_TRANSACTION'
    });
    expect(badFlush.body.failed[0].reason).toMatch(/nombre dû par le client/i);
    expect(badFlush.body.reconciled).toHaveLength(1);
    expect(badFlush.body.reconciled[0].temp_client_id).toBe('temp-sync-return-fix');
  });

  it('excludes deactivated and non-sellable SKUs from GET /api/sync/pull', async () => {
    seedSku(getDb(), {
      skuId: 'sku-pull-active',
      productName: 'Pull Active',
      retailPrice: 10,
      stockQty: 5,
      stockCost: 5
    });
    seedSku(getDb(), {
      skuId: 'sku-pull-gone',
      productName: 'Pull Gone',
      retailPrice: 10,
      stockQty: 5,
      stockCost: 5
    });
    seedSku(getDb(), {
      skuId: 'sku-pull-not-sellable',
      productName: 'Pull Not Sellable',
      retailPrice: 10,
      isSellable: false,
      stockQty: 5,
      stockCost: 5
    });

    expect((await request(app).put('/api/catalog-v2/skus/sku-pull-gone').send({ active: 0 })).status).toBe(200);

    const pull = await request(app).get('/api/sync/pull');
    expect(pull.status).toBe(200);
    const productIds = pull.body.products.map((p: any) => p.id);
    expect(productIds).toContain('sku-pull-active');
    // The POS snapshot is sellable-only: a deactivated or non-sellable SKU must
    // not linger in the offline mirror. cacheCatalog() bulk-deletes rows that
    // are absent from the snapshot.
    expect(productIds).not.toContain('sku-pull-gone');
    expect(productIds).not.toContain('sku-pull-not-sellable');
  });

  it('idempotently skips and reconciles duplicate SALE op with existing synced_from_client_id', async () => {
    const salePayload = {
      cash_paid: 10,
      wallet_paid: 0,
      credit_amount: 0,
      items: [{ quick_add_name: 'Custom Service', unit_price: 10, quantity: 1, is_quick_add: 1 }]
    };

    const firstFlush = await request(app)
      .post('/api/sync/flush')
      .send({
        operations: [
          {
            temp_client_id: 'temp-sale-unique-123',
            action_type: 'SALE',
            payload: salePayload
          }
        ]
      });
    expect(firstFlush.status).toBe(200);
    expect(firstFlush.body.processed_count).toBe(1);
    const serverId = firstFlush.body.reconciled[0].server_id;

    // Second flush with the exact same temp_client_id
    const secondFlush = await request(app)
      .post('/api/sync/flush')
      .send({
        operations: [
          {
            temp_client_id: 'temp-sale-unique-123',
            action_type: 'SALE',
            payload: salePayload
          }
        ]
      });
    expect(secondFlush.status).toBe(200);
    expect(secondFlush.body.reconciled[0].server_id).toBe(serverId);
    expect(secondFlush.body.reconciled[0].status).toBe('SYNCED');

    // Confirm only 1 sale exists in database
    const db = getDb();
    const count: any = db.prepare('SELECT COUNT(*) as c FROM sales WHERE synced_from_client_id = ?').get('temp-sale-unique-123');
    expect(count.c).toBe(1);
  });

  it('reconciles a queued sale whose online request id already committed', async () => {
    seedSku(getDb(), {
      skuId: 'sku-cross-path',
      productName: 'Cross Path',
      retailPrice: 10,
      stockQty: 5,
      stockCost: 4
    });
    getDb().prepare(`
      INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, expected_cash, status)
      VALUES ('ses-cross-path', 'SES-CROSS', 'Cross', '2026-09-07T08:00:00.000Z', 0, 0, 'OPEN')
    `).run();
    const online = await request(app).post('/api/sales').send({
      session_id: 'ses-cross-path',
      items: [{ sku_id: 'sku-cross-path', quantity: 1, unit_price: 10 }],
      cash_paid: 10,
      client_request_id: 'pos-request-cross-1'
    });
    expect(online.status).toBe(201);
    expect(skuStock(getDb(), 'sku-cross-path')).toBe(4);

    const flush = await request(app).post('/api/sync/flush').send({
      operations: [{
        temp_client_id: 'temp_after_lost_response',
        action_type: 'SALE',
        payload: {
          client_request_id: 'pos-request-cross-1',
          items: [{ sku_id: 'sku-cross-path', quantity: 1, unit_price: 10 }],
          cash_paid: 10,
          date: new Date().toISOString()
        }
      }]
    });

    expect(flush.status).toBe(200);
    expect(flush.body.failed).toEqual([]);
    expect(flush.body.reconciled[0]).toMatchObject({
      status: 'SYNCED',
      server_id: online.body.id
    });
    expect(skuStock(getDb(), 'sku-cross-path')).toBe(4);
    // The online createSale path stores the checkout intent in client_request_id;
    // the sync replay reconciles against it instead of inserting a second sale.
    const count: any = getDb().prepare(
      "SELECT COUNT(*) AS c FROM sales WHERE client_request_id = 'pos-request-cross-1'"
    ).get();
    expect(count.c).toBe(1);
  });

  it('keeps the frozen tax breakdown when the default profile rate changes before sync', async () => {
    seedSku(getDb(), {
      skuId: 'sku-tax-frozen',
      productName: 'Tax Frozen',
      retailPrice: 10,
      stockQty: 5,
      stockCost: 4
    });
    const taxRes = await request(app).get('/api/tax/catalog');
    expect(taxRes.status).toBe(200);
    const defaultProfileId = taxRes.body.default_sale_tax_profile_id;
    const defaultProfile = taxRes.body.profiles.find((profile: any) => profile.id === defaultProfileId);
    expect(defaultProfile).toBeTruthy();

    const frozen = buildOfflineTaxSnapshot({
      items: [{ line_total: 10 }],
      profiles: taxRes.body.profiles,
      defaultSaleTaxProfileId: defaultProfileId,
      date: new Date().toISOString()
    });
    expect(frozen.subtotal_ht).toBe(8.403);
    expect(frozen.tva_amount).toBe(1.597);
    expect(frozen.snapshot.lines[0].tax_breakdown[0].rate).toBe(19);

    // The accountant changes the current rate after the offline checkout.
    getDb().prepare('UPDATE tax_components SET rate = 13 WHERE id = ?')
      .run(defaultProfile.components[0].id);

    const receipt = `REC-DEV42-${businessDateKey(new Date())}-0011`;
    const flush = await request(app).post('/api/sync/flush').send({
      operations: [{
        temp_client_id: 'temp_tax_frozen',
        action_type: 'SALE',
        payload: {
          date: new Date().toISOString(),
          device_id: 'DEV42',
          receipt_number: receipt,
          items: [{ sku_id: 'sku-tax-frozen', quantity: 1, unit_price: 10 }],
          cash_paid: 10,
          tax_snapshot: frozen.snapshot,
          subtotal_ht: frozen.subtotal_ht,
          tva_amount: frozen.tva_amount,
          total_ttc: frozen.total_ttc
        }
      }]
    });

    expect(flush.status).toBe(200);
    expect(flush.body.failed).toEqual([]);
    expect(flush.body.reconciled[0].receipt_number).toBe(receipt);

    const sale: any = getDb().prepare(`
      SELECT subtotal_ht, tva_amount, total_ttc, tva_rate
      FROM sales WHERE synced_from_client_id = 'temp_tax_frozen'
    `).get();
    expect(sale).toMatchObject({
      subtotal_ht: 8.403,
      tva_amount: 1.597,
      total_ttc: 10,
      tva_rate: 0.19
    });

    const item: any = getDb().prepare(`
      SELECT si.tax_total, si.tax_breakdown_json
      FROM sale_items si JOIN sales s ON s.id = si.sale_id
      WHERE s.synced_from_client_id = 'temp_tax_frozen'
    `).get();
    expect(item.tax_total).toBe(1.597);
    expect(JSON.parse(item.tax_breakdown_json)[0].rate).toBe(19);
  });

  it('rejects sync sale with INSUFFICIENT_WALLET and leaves other ops unaffected', async () => {
    // Create customer with 5 DT wallet
    const custRes = await request(app)
      .post('/api/customers')
      .send({ name: 'Poor Customer', type: 'RESELLER' });
    const customerId = custRes.body.id;

    // Top up 5 DT
    await request(app)
      .post(`/api/customers/${customerId}/wallet/top-up`)
      .send({ amount: 5 });

    // Flush batch with 1 failing wallet sale and 1 valid cash sale
    const flushRes = await request(app)
      .post('/api/sync/flush')
      .send({
        operations: [
          {
            temp_client_id: 'temp-sale-overdraw',
            action_type: 'SALE',
            payload: {
              customer_id: customerId,
              cash_paid: 0,
              wallet_paid: 20, // Exceeds 5 DT balance
              credit_amount: 0,
              items: [{ quick_add_name: 'Overdraw Item', unit_price: 20, quantity: 1, is_quick_add: 1 }]
            }
          },
          {
            temp_client_id: 'temp-sale-valid-cash',
            action_type: 'SALE',
            payload: {
              cash_paid: 10,
              wallet_paid: 0,
              credit_amount: 0,
              items: [{ quick_add_name: 'Cash Item', unit_price: 10, quantity: 1, is_quick_add: 1 }]
            }
          }
        ]
      });

    expect(flushRes.status).toBe(200);
    expect(flushRes.body.failed).toHaveLength(1);
    expect(flushRes.body.failed[0]).toMatchObject({
      temp_client_id: 'temp-sale-overdraw',
      action_type: 'SALE',
      reason: 'INSUFFICIENT_WALLET'
    });
    expect(flushRes.body.reconciled).toHaveLength(1);
    expect(flushRes.body.reconciled[0].temp_client_id).toBe('temp-sale-valid-cash');

    // Customer wallet remains intact at 5 DT
    const db = getDb();
    const cust: any = db.prepare('SELECT wallet_balance FROM customers WHERE id = ?').get(customerId);
    expect(cust.wallet_balance).toBe(5);

    // Overdrawn sale was not created
    const failedSale = db.prepare('SELECT id FROM sales WHERE synced_from_client_id = ?').get('temp-sale-overdraw');
    expect(failedSale).toBeUndefined();
  });

  it('routes invalid SALE payments to failed/needs_review with a reason and never accepts them', async () => {
    const flushRes = await request(app)
      .post('/api/sync/flush')
      .send({
        operations: [
          {
            temp_client_id: 'temp-sync-sum-mismatch',
            action_type: 'SALE',
            payload: {
              cash_paid: 5, // total is 10 -> sum mismatch
              cash_tendered: 5,
              items: [{ quick_add_name: 'Mismatch Item', unit_price: 10, quantity: 1, is_quick_add: 1 }]
            }
          },
          {
            temp_client_id: 'temp-sync-under-tendered',
            action_type: 'SALE',
            payload: {
              cash_paid: 10,
              cash_tendered: 4, // tendered < paid
              items: [{ quick_add_name: 'Under Tender Item', unit_price: 10, quantity: 1, is_quick_add: 1 }]
            }
          },
          {
            temp_client_id: 'temp-sync-negative',
            action_type: 'SALE',
            payload: {
              cash_paid: 11,
              wallet_paid: -1, // negative amount
              cash_tendered: 11,
              items: [{ quick_add_name: 'Negative Item', unit_price: 10, quantity: 1, is_quick_add: 1 }]
            }
          },
          {
            temp_client_id: 'temp-sync-bad-discount',
            action_type: 'SALE',
            payload: {
              cash_paid: 0,
              cash_tendered: 0,
              total_discount: 50, // exceeds 10 subtotal
              items: [{ quick_add_name: 'Discount Item', unit_price: 10, quantity: 1, is_quick_add: 1 }]
            }
          },
          {
            temp_client_id: 'temp-sync-nonfinite',
            action_type: 'SALE',
            payload: {
              cash_paid: 'not-a-number',
              cash_tendered: 10,
              items: [{ quick_add_name: 'NaN Item', unit_price: 10, quantity: 1, is_quick_add: 1 }]
            }
          }
        ]
      });

    expect(flushRes.status).toBe(200);
    expect(flushRes.body.reconciled).toHaveLength(0);
    expect(flushRes.body.failed).toHaveLength(5);
    for (const f of flushRes.body.failed) {
      expect(typeof f.reason).toBe('string');
      expect(f.reason.length).toBeGreaterThan(0);
    }

    const db = getDb();
    const count: any = db.prepare('SELECT COUNT(*) as c FROM sales').get();
    expect(count.c).toBe(0);
  });

  it('computes change server-side on sync flush and ignores client change_given', async () => {
    const flushRes = await request(app)
      .post('/api/sync/flush')
      .send({
        operations: [
          {
            temp_client_id: 'temp-sync-change-01',
            action_type: 'SALE',
            payload: {
              cash_paid: 10,
              cash_tendered: 15,
              change_given: 999, // must be ignored
              items: [{ quick_add_name: 'Change Item', unit_price: 10, quantity: 1, is_quick_add: 1 }]
            }
          }
        ]
      });

    expect(flushRes.status).toBe(200);
    expect(flushRes.body.reconciled).toHaveLength(1);

    const db = getDb();
    const sale: any = db.prepare('SELECT cash_paid, change_given FROM sales WHERE synced_from_client_id = ?').get('temp-sync-change-01');
    expect(sale.cash_paid).toBe(10);
    expect(sale.change_given).toBe(5);
  });

  it('writes a ledger move when PRICE_STOCK_EDIT changes stock_quantity', async () => {
    // 1. Create a SKU with initial stock 10
    seedSku(getDb(), {
      skuId: 'sku-stock-edit',
      productName: 'Stock Edit Item',
      retailPrice: 5.0,
      wholesalePrice: 4.0,
      stockQty: 10,
      stockCost: 2
    });

    // 2. Sync flush PRICE_STOCK_EDIT changing stock from 10 to 25
    const flushRes = await request(app)
      .post('/api/sync/flush')
      .send({
        operations: [
          {
            temp_client_id: 'temp-edit-stock-1',
            action_type: 'PRICE_STOCK_EDIT',
            payload: {
              sku_id: 'sku-stock-edit',
              stock_quantity: 25
            }
          }
        ]
      });

    expect(flushRes.status).toBe(200);
    expect(flushRes.body.processed_count).toBe(1);

    // 3. Verify SKU stock is 25
    const db = getDb();
    expect(skuStock(db, 'sku-stock-edit')).toBe(25);

    // 4. The append-only ledger has the opening receipt and the sync edit.
    const moves: any[] = db.prepare(`
      SELECT * FROM stock_moves WHERE sku_id = ? ORDER BY created_at ASC, rowid ASC
    `).all('sku-stock-edit');
    expect(moves).toHaveLength(2);
    expect(moves[0].move_type).toBe('OPENING');
    expect(moves[0].qty_base).toBe(10);
    expect(moves[1].move_type).toBe('SYNC_EDIT');
    expect(moves[1].qty_base).toBe(15);
  });

  it('GET /api/sync/pull returns SKUs with their sale UoMs in factor order', async () => {
    const db = getDb();

    seedSku(db, {
      skuId: 'sku-two-uoms',
      productName: 'Product With 2 UoMs',
      variantLabel: '1L',
      retailPrice: 4.0,
      wholesalePrice: 3.0,
      stockQty: 50,
      stockCost: 2,
      uoms: [
        { id: 'ps-12', uom: 'Box of 12', factorToBase: 12, retailOverride: 45.0 },
        { id: 'ps-6', uom: 'Pack of 6', factorToBase: 6, retailOverride: 23.0 }
      ]
    });
    seedSku(db, {
      skuId: 'sku-one-uom',
      productName: 'Product With 1 UoM',
      variantLabel: '1L',
      retailPrice: 4.0,
      wholesalePrice: 3.0,
      stockQty: 30,
      stockCost: 2,
      uoms: [{ id: 'ps-4', uom: 'Pack of 4', factorToBase: 4, retailOverride: 15.0 }]
    });
    seedSku(db, {
      skuId: 'sku-no-extra-uom',
      productName: 'Product With 0 Extra UoMs',
      variantLabel: '1L',
      retailPrice: 4.0,
      wholesalePrice: 3.0,
      stockQty: 20,
      stockCost: 2
    });

    const res = await request(app).get('/api/sync/pull');
    expect(res.status).toBe(200);

    const pull1 = res.body.products.find((p: any) => p.id === 'sku-two-uoms' || p.skus?.some((s: any) => s.id === 'sku-two-uoms'));
    const pull2 = res.body.products.find((p: any) => p.id === 'sku-one-uom' || p.skus?.some((s: any) => s.id === 'sku-one-uom'));
    const pull3 = res.body.products.find((p: any) => p.id === 'sku-no-extra-uom' || p.skus?.some((s: any) => s.id === 'sku-no-extra-uom'));
    expect(pull1).toBeDefined();
    expect(pull2).toBeDefined();
    expect(pull3).toBeDefined();

    const uomsOf = (product: any) => product.skus?.[0]?.uoms || [];
    expect(uomsOf(pull1).map((u: any) => u.factor_to_base)).toEqual([1, 6, 12]);
    expect(uomsOf(pull2).map((u: any) => u.factor_to_base)).toEqual([1, 4]);
    expect(uomsOf(pull3).map((u: any) => u.factor_to_base)).toEqual([1]);
  });

  it('validates PRICE_STOCK_EDIT and rejects non-finite or negative values', async () => {
    // 0. Seed SKU
    seedSku(getDb(), {
      skuId: 'sku-price-edit',
      productName: 'Price Edit Item',
      retailPrice: 5.0,
      wholesalePrice: 4.0,
      stockQty: 10,
      stockCost: 2
    });
    const testProdId = 'sku-price-edit';

    // 1. Attempt PRICE_STOCK_EDIT with invalid prices / stock
    const badEditRes = await request(app)
      .post('/api/sync/flush')
      .send({
        operations: [
          {
            temp_client_id: 'edit-bad-retail',
            action_type: 'PRICE_STOCK_EDIT',
            payload: {
              sku_id: testProdId,
              retail_price: 'not-a-number'
            }
          },
          {
            temp_client_id: 'edit-neg-wholesale',
            action_type: 'PRICE_STOCK_EDIT',
            payload: {
              sku_id: testProdId,
              wholesale_price: -10
            }
          },
          {
            temp_client_id: 'edit-nan-stock',
            action_type: 'PRICE_STOCK_EDIT',
            payload: {
              sku_id: testProdId,
              stock_quantity: 'invalid-qty'
            }
          }
        ]
      });

    expect(badEditRes.status).toBe(200);
    expect(badEditRes.body.reconciled).toHaveLength(0);
    expect(badEditRes.body.failed).toHaveLength(3);

    // 2. Perform valid PRICE_STOCK_EDIT
    const goodEditRes = await request(app)
      .post('/api/sync/flush')
      .send({
        operations: [
          {
            temp_client_id: 'edit-good',
            action_type: 'PRICE_STOCK_EDIT',
            payload: {
              sku_id: testProdId,
              retail_price: 6.500,
              wholesale_price: 5.000,
              stock_quantity: 120
            }
          }
        ]
      });

    expect(goodEditRes.status).toBe(200);
    expect(goodEditRes.body.reconciled).toHaveLength(1);
    expect(goodEditRes.body.failed).toHaveLength(0);

    const db = getDb();
    const prod: any = db.prepare('SELECT retail_price, wholesale_price FROM skus WHERE id = ?').get(testProdId);
    expect(prod.retail_price).toBe(6.500);
    expect(prod.wholesale_price).toBe(5.000);
    expect(skuStock(db, testProdId)).toBe(120);
  });

  it('SYNC-01: replaying the same sync batch 3 times yields identical state to once across ALL action types', async () => {
    const db = getDb();

    // 1. Setup seed records
    db.prepare(`
      INSERT INTO customers (id, name, type, wallet_balance, created_at, updated_at)
      VALUES ('cust-sync-replay', 'Replay Customer', 'RETAIL', 0, '2026-09-07', '2026-09-07')
    `).run();

    seedSku(db, {
      skuId: 'prod-sync-replay',
      productName: 'Replay Product',
      retailPrice: 10.000,
      wholesalePrice: 8.000,
      stockQty: 50,
      stockCost: 5
    });

    db.prepare(`
      INSERT INTO container_types (id, name, capacity_liters, stock_quantity, created_at)
      VALUES ('cont-sync-replay', 'Replay 5L Bidon', 5, 100, '2026-09-07')
    `).run();

    db.prepare(`
      INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, status)
      VALUES ('ses-sync-replay', 'SES-REPLAY-01', 'Countertop', '2026-09-07 08:00:00', 100.000, 'OPEN')
    `).run();

    // Batch containing EVERY action type in sync.ts:
    const replayBatch = {
      operations: [
        {
          temp_client_id: 'replay-op-sale-1',
          action_type: 'SALE',
          payload: {
            customer_id: 'cust-sync-replay',
            session_id: 'ses-sync-replay',
            items: [{ sku_id: 'prod-sync-replay', quantity: 2, unit_price: 10.000 }],
            cash_paid: 20.000,
            cash_tendered: 20.000
          }
        },
        {
          temp_client_id: 'replay-op-cash-1',
          action_type: 'CASH_MOVEMENT',
          payload: {
            type: 'CASH_IN',
            amount: 30.000,
            reason: 'Add float to register',
            session_id: 'ses-sync-replay'
          }
        },
        {
          temp_client_id: 'replay-op-container-1',
          action_type: 'CONTAINER_TRANSACTION',
          payload: {
            customer_id: 'cust-sync-replay',
            container_type_id: 'cont-sync-replay',
            action: 'GIVE',
            quantity: 4
          }
        },
        {
          temp_client_id: 'replay-op-edit-1',
          action_type: 'PRICE_STOCK_EDIT',
          payload: {
            sku_id: 'prod-sync-replay',
            retail_price: 12.000,
            wholesale_price: 9.000,
            stock_quantity: 85
          }
        }
      ]
    };

    // 1st flush
    const res1 = await request(app).post('/api/sync/flush').send(replayBatch);
    expect(res1.status).toBe(200);
    expect(res1.body.reconciled).toHaveLength(4);
    expect(res1.body.failed).toHaveLength(0);

    // 2nd flush (replay)
    const res2 = await request(app).post('/api/sync/flush').send(replayBatch);
    expect(res2.status).toBe(200);
    expect(res2.body.reconciled).toHaveLength(4);
    expect(res2.body.failed).toHaveLength(0);

    // 3rd flush (replay)
    const res3 = await request(app).post('/api/sync/flush').send(replayBatch);
    expect(res3.status).toBe(200);
    expect(res3.body.reconciled).toHaveLength(4);
    expect(res3.body.failed).toHaveLength(0);

    // Assert DB state after 3 flushes is identical to state after 1 flush:
    const salesCount: any = db.prepare('SELECT COUNT(*) as count FROM sales WHERE customer_id = ?').get('cust-sync-replay');
    expect(salesCount.count).toBe(1);

    const movRows: any[] = db.prepare('SELECT * FROM register_cash_movements WHERE session_id = ?').all('ses-sync-replay');
    expect(movRows).toHaveLength(1);
    expect(movRows[0].amount).toBe(30.000);

    const contRows: any[] = db.prepare('SELECT * FROM container_transactions WHERE customer_id = ?').all('cust-sync-replay');
    expect(contRows).toHaveLength(1);
    expect(contRows[0].quantity).toBe(4);

    const loanRow: any = db.prepare('SELECT quantity_owed FROM customer_container_loans WHERE customer_id = ?').get('cust-sync-replay');
    expect(loanRow.quantity_owed).toBe(4);

    const contType: any = db.prepare('SELECT stock_quantity FROM container_types WHERE id = ?').get('cont-sync-replay');
    expect(contType.stock_quantity).toBe(96); // 100 - 4 = 96 (not 100 - 12 = 88)

    const adjustRows: any[] = db.prepare("SELECT * FROM stock_moves WHERE move_type = 'SYNC_EDIT' AND sku_id = ?").all('prod-sync-replay');
    expect(adjustRows).toHaveLength(1);
  });

  it('stores the offline total_discount rounded to millimes', async () => {
    seedSku(getDb(), {
      skuId: 'sku-sync-discount',
      productName: 'Sync Discount Product',
      retailPrice: 10,
      stockQty: 10,
      stockCost: 5,
      barcodes: [{ barcode: 'SYNC-DISCOUNT-001', isPrimary: true }]
    });
    const custRes = await request(app).post('/api/customers').send({
      name: 'Sync Discount Customer', type: 'RETAIL'
    });

    const flushRes = await request(app).post('/api/sync/flush').send({
      operations: [{
        temp_client_id: 'temp-sync-discount-0001',
        action_type: 'SALE',
        payload: {
          customer_id: custRes.body.id,
          items: [{ sku_id: 'sku-sync-discount', quantity: 1, unit_price: 10, pack_multiplier: 1 }],
          total_discount: 5.0005,
          cash_paid: 4.999,
          cash_tendered: 4.999
        }
      }]
    });

    expect(flushRes.status).toBe(200);
    expect(flushRes.body.failed).toEqual([]);
    const sale: any = getDb().prepare(`
      SELECT total_discount, total_ttc FROM sales WHERE synced_from_client_id = ?
    `).get('temp-sync-discount-0001');
    expect(sale.total_discount).toBe(5.001);
    expect(sale.total_ttc).toBe(4.999);
  });

  it('F7: sync uses offline sale date, falls back to op.created_at for legacy queue rows', async () => {
    seedSku(getDb(), {
      skuId: 'sku-sync-date',
      productName: 'Sync Date Product',
      retailPrice: 10,
      stockQty: 10,
      stockCost: 5
    });
    const custRes = await request(app).post('/api/customers').send({
      name: 'Sync Date Customer', type: 'RETAIL'
    });

    const offlineCapturedDate = '2026-08-15T14:30:00.000Z';
    const legacyQueueCreatedAt = '2026-08-10T11:22:33.000Z';

    const flushRes = await request(app).post('/api/sync/flush').send({
      operations: [
        {
          temp_client_id: 'temp-date-explicit',
          action_type: 'SALE',
          created_at: '2026-08-15T14:35:00.000Z',
          payload: {
            customer_id: custRes.body.id,
            items: [{ sku_id: 'sku-sync-date', quantity: 1, unit_price: 10, pack_multiplier: 1 }],
            cash_paid: 10,
            cash_tendered: 10,
            date: offlineCapturedDate
          }
        },
        {
          temp_client_id: 'temp-date-legacy-queue',
          action_type: 'SALE',
          created_at: legacyQueueCreatedAt,
          payload: {
            customer_id: custRes.body.id,
            items: [{ sku_id: 'sku-sync-date', quantity: 1, unit_price: 10, pack_multiplier: 1 }],
            cash_paid: 10,
            cash_tendered: 10
            // no date in payload, simulates old queue row
          }
        }
      ]
    });

    expect(flushRes.status).toBe(200);
    expect(flushRes.body.failed).toEqual([]);

    const db = getDb();
    const explicitSale: any = db.prepare('SELECT date, created_at FROM sales WHERE synced_from_client_id = ?').get('temp-date-explicit');
    expect(explicitSale.date).toBe(offlineCapturedDate);

    const legacySale: any = db.prepare('SELECT date, created_at FROM sales WHERE synced_from_client_id = ?').get('temp-date-legacy-queue');
    expect(legacySale.date).toBe(legacyQueueCreatedAt);
  });

  it('F8: validates CONTAINER_TRANSACTION sync operations matching online route rules', async () => {
    // Seed a valid customer and container type
    const custRes = await request(app).post('/api/customers').send({
      name: 'F8 Container Customer', type: 'WHOLESALE'
    });
    const ctRes = await request(app).post('/api/containers/types').send({
      name: 'F8 5L Jerrycan', capacity_liters: 5, stock_quantity: 10
    });

    const validCustId = custRes.body.id;
    const validCtId = ctRes.body.id;

    const res = await request(app).post('/api/sync/flush').send({
      operations: [
        {
          temp_client_id: 'f8-missing-fields',
          action_type: 'CONTAINER_TRANSACTION',
          payload: { customer_id: validCustId, container_type_id: validCtId } // missing action & quantity
        },
        {
          temp_client_id: 'f8-invalid-action',
          action_type: 'CONTAINER_TRANSACTION',
          payload: { customer_id: validCustId, container_type_id: validCtId, action: 'BORROW', quantity: 2 }
        },
        {
          temp_client_id: 'f8-zero-qty',
          action_type: 'CONTAINER_TRANSACTION',
          payload: { customer_id: validCustId, container_type_id: validCtId, action: 'GIVE', quantity: 0 }
        },
        {
          temp_client_id: 'f8-negative-qty',
          action_type: 'CONTAINER_TRANSACTION',
          payload: { customer_id: validCustId, container_type_id: validCtId, action: 'GIVE', quantity: -3 }
        },
        {
          temp_client_id: 'f8-decimal-qty',
          action_type: 'CONTAINER_TRANSACTION',
          payload: { customer_id: validCustId, container_type_id: validCtId, action: 'GIVE', quantity: 2.5 }
        },
        {
          temp_client_id: 'f8-nan-qty',
          action_type: 'CONTAINER_TRANSACTION',
          payload: { customer_id: validCustId, container_type_id: validCtId, action: 'GIVE', quantity: 'abc' }
        },
        {
          temp_client_id: 'f8-nonexistent-customer',
          action_type: 'CONTAINER_TRANSACTION',
          payload: { customer_id: 'ghost-cust-999', container_type_id: validCtId, action: 'GIVE', quantity: 1 }
        },
        {
          temp_client_id: 'f8-nonexistent-containertype',
          action_type: 'CONTAINER_TRANSACTION',
          payload: { customer_id: validCustId, container_type_id: 'ghost-type-999', action: 'GIVE', quantity: 1 }
        },
        {
          temp_client_id: 'f8-valid-give',
          action_type: 'CONTAINER_TRANSACTION',
          payload: { customer_id: validCustId, container_type_id: validCtId, action: 'GIVE', quantity: 4 }
        }
      ]
    });

    expect(res.status).toBe(200);

    // Verify all 8 invalid operations failed with appropriate reasons
    const failedMap = new Map(res.body.failed.map((f: any) => [f.temp_client_id, f.reason]));

    expect(failedMap.get('f8-missing-fields')).toMatch(/requis/i);
    expect(failedMap.get('f8-invalid-action')).toMatch(/action doit être GIVE ou RETURN/i);
    expect(failedMap.get('f8-zero-qty')).toMatch(/entier positif|requis/i);
    expect(failedMap.get('f8-negative-qty')).toMatch(/entier positif/i);
    expect(failedMap.get('f8-decimal-qty')).toMatch(/entier positif/i);
    expect(failedMap.get('f8-nan-qty')).toMatch(/entier positif/i);
    expect(failedMap.get('f8-nonexistent-customer')).toMatch(/Client introuvable/i);
    expect(failedMap.get('f8-nonexistent-containertype')).toMatch(/Type de contenant introuvable/i);

    // Verify the 1 valid operation succeeded
    expect(res.body.reconciled).toHaveLength(1);
    expect(res.body.reconciled[0].temp_client_id).toBe('f8-valid-give');

    // Verify database state: only the valid give (4 units) was processed
    const db = getDb();
    const typeRow: any = db.prepare('SELECT stock_quantity FROM container_types WHERE id = ?').get(validCtId);
    expect(typeRow.stock_quantity).toBe(6); // 10 - 4 = 6

    const loanRow: any = db.prepare('SELECT quantity_owed FROM customer_container_loans WHERE customer_id = ? AND container_type_id = ?').get(validCustId, validCtId);
    expect(loanRow.quantity_owed).toBe(4);
  });

  it('F7 follow-up: rejects unreadable payload.date, flags (never rejects) a date > 5 min in future in sync SALE, keeps valid and legacy dates', async () => {
    const custRes = await request(app).post('/api/customers').send({
      name: 'F7 Followup Customer', type: 'RETAIL'
    });
    seedSku(getDb(), {
      skuId: 'sku-f7-product',
      productName: 'F7 Product',
      retailPrice: 10,
      wholesalePrice: 8,
      stockQty: 100,
      stockCost: 5
    });

    const nowMs = Date.now();
    const tenMinFuture = new Date(nowMs + 10 * 60 * 1000).toISOString();
    const twoMinFuture = new Date(nowMs + 2 * 60 * 1000).toISOString();
    const pastDate = new Date(nowMs - 24 * 60 * 60 * 1000).toISOString();

    const res = await request(app).post('/api/sync/flush').send({
      operations: [
        {
          temp_client_id: 'f7-unreadable-date',
          action_type: 'SALE',
          payload: {
            customer_id: custRes.body.id,
            items: [{ sku_id: 'sku-f7-product', quantity: 1, unit_price: 10 }],
            cash_paid: 10,
            cash_tendered: 10,
            date: 'not-a-valid-date-string'
          }
        },
        {
          temp_client_id: 'f7-far-future-date',
          action_type: 'SALE',
          payload: {
            customer_id: custRes.body.id,
            items: [{ sku_id: 'sku-f7-product', quantity: 1, unit_price: 10 }],
            cash_paid: 10,
            cash_tendered: 10,
            date: tenMinFuture
          }
        },
        {
          temp_client_id: 'f7-tolerated-future-date',
          action_type: 'SALE',
          payload: {
            customer_id: custRes.body.id,
            items: [{ sku_id: 'sku-f7-product', quantity: 1, unit_price: 10 }],
            cash_paid: 10,
            cash_tendered: 10,
            date: twoMinFuture
          }
        },
        {
          temp_client_id: 'f7-valid-past-date',
          action_type: 'SALE',
          payload: {
            customer_id: custRes.body.id,
            items: [{ sku_id: 'sku-f7-product', quantity: 1, unit_price: 10 }],
            cash_paid: 10,
            cash_tendered: 10,
            date: pastDate
          }
        },
        {
          temp_client_id: 'f7-legacy-no-date',
          action_type: 'SALE',
          created_at: '2026-07-01T10:00:00.000Z',
          payload: {
            customer_id: custRes.body.id,
            items: [{ sku_id: 'sku-f7-product', quantity: 1, unit_price: 10 }],
            cash_paid: 10,
            cash_tendered: 10
          }
        }
      ]
    });

    expect(res.status).toBe(200);

    const failedMap = new Map(res.body.failed.map((f: any) => [f.temp_client_id, f.reason]));
    expect(failedMap.get('f7-unreadable-date')).toMatch(/date.*invalide|illisible/i);
    // T2: a completed offline sale is never rejected for a future date beyond
    // the 5-minute clock skew — it is stored and flagged SYNC_FUTURE_DATED.
    expect(failedMap.get('f7-far-future-date')).toBeUndefined();

    // Verify only the unreadable (malformed) sale was NOT stored in DB
    const db = getDb();
    const badSale1 = db.prepare('SELECT id FROM sales WHERE synced_from_client_id = ?').get('f7-unreadable-date');
    expect(badSale1).toBeUndefined();
    const futureSale: any = db.prepare('SELECT id FROM sales WHERE synced_from_client_id = ?').get('f7-far-future-date');
    expect(futureSale).toBeTruthy();
    const futureFlag: any = db.prepare(
      "SELECT COUNT(*) AS c FROM audit_log WHERE entity_id = ? AND exception_type = 'SYNC_FUTURE_DATED'"
    ).get(futureSale.id);
    expect(futureFlag.c).toBe(1);

    // Verify accepted sales
    const reconciledIds = res.body.reconciled.map((r: any) => r.temp_client_id);
    expect(reconciledIds).toContain('f7-far-future-date');
    expect(reconciledIds).toContain('f7-tolerated-future-date');
    expect(reconciledIds).toContain('f7-valid-past-date');
    expect(reconciledIds).toContain('f7-legacy-no-date');

    const pastSale: any = db.prepare('SELECT date FROM sales WHERE synced_from_client_id = ?').get('f7-valid-past-date');
    expect(pastSale.date).toBe(pastDate);

    const legacySale: any = db.prepare('SELECT date FROM sales WHERE synced_from_client_id = ?').get('f7-legacy-no-date');
    expect(legacySale.date).toBe('2026-07-01T10:00:00.000Z');
  });

  it('F13 (FIX B): a stock edit after an offline sale of the same product syncs to the correct final stock (both orders)', async () => {
    const db = getDb();

    // 1. Setup SKUs with initial stock 20
    seedSku(db, {
      skuId: 'sku-order-a',
      productName: 'Prod Order A',
      retailPrice: 10,
      wholesalePrice: 8,
      stockQty: 20,
      stockCost: 5,
      barcodes: [{ barcode: 'PROD-ORD-A', isPrimary: true }]
    });
    seedSku(db, {
      skuId: 'sku-order-b',
      productName: 'Prod Order B',
      retailPrice: 10,
      wholesalePrice: 8,
      stockQty: 20,
      stockCost: 5,
      barcodes: [{ barcode: 'PROD-ORD-B', isPrimary: true }]
    });

    const p1Id = 'sku-order-a';
    const p2Id = 'sku-order-b';

    // Open a test register session
    const openRes = await request(app).post('/api/register/open').send({ opening_cash: 100 });
    const sessionId = openRes.body.session?.id || 'ses-test-comm';

    // Order 1: [SALE (-4), PRICE_STOCK_EDIT (stock_delta: +5)]
    const batchOrder1 = {
      operations: [
        {
          temp_client_id: 'sale-ord1',
          action_type: 'SALE',
          payload: {
            session_id: sessionId,
            items: [{ sku_id: p1Id, quantity: 4, unit_price: 10, tva_rate: 0 }],
            cash_paid: 40,
            date: new Date().toISOString()
          }
        },
        {
          temp_client_id: 'edit-ord1',
          action_type: 'PRICE_STOCK_EDIT',
          payload: {
            sku_id: p1Id,
            retail_price: 12,
            stock_delta: 5,
            date: new Date().toISOString()
          }
        }
      ]
    };

    const res1 = await request(app).post('/api/sync/flush').send(batchOrder1);
    expect(res1.status).toBe(200);
    expect(res1.body.reconciled).toHaveLength(2);

    const updatedP1: any = db.prepare('SELECT retail_price FROM skus WHERE id = ?').get(p1Id);
    // Initial 20 - 4 (sale) + 5 (delta) = 21
    expect(skuStock(db, p1Id)).toBe(21);
    expect(updatedP1.retail_price).toBe(12);

    // Order 2: [PRICE_STOCK_EDIT (stock_delta: +5), SALE (-4)]
    const batchOrder2 = {
      operations: [
        {
          temp_client_id: 'edit-ord2',
          action_type: 'PRICE_STOCK_EDIT',
          payload: {
            sku_id: p2Id,
            retail_price: 12,
            stock_delta: 5,
            date: new Date().toISOString()
          }
        },
        {
          temp_client_id: 'sale-ord2',
          action_type: 'SALE',
          payload: {
            session_id: sessionId,
            items: [{ sku_id: p2Id, quantity: 4, unit_price: 10, tva_rate: 0 }],
            cash_paid: 40,
            date: new Date().toISOString()
          }
        }
      ]
    };

    const res2 = await request(app).post('/api/sync/flush').send(batchOrder2);
    expect(res2.status).toBe(200);
    expect(res2.body.reconciled).toHaveLength(2);

    const updatedP2: any = db.prepare('SELECT retail_price FROM skus WHERE id = ?').get(p2Id);
    // Initial 20 + 5 (delta) - 4 (sale) = 21
    expect(skuStock(db, p2Id)).toBe(21);
    expect(updatedP2.retail_price).toBe(12);

    // 3. Test legacy absolute stock_quantity payload is still accepted
    const legacyBatch = {
      operations: [
        {
          temp_client_id: 'edit-legacy-abs',
          action_type: 'PRICE_STOCK_EDIT',
          payload: {
            sku_id: p1Id,
            stock_quantity: 35
          }
        }
      ]
    };
    const res3 = await request(app).post('/api/sync/flush').send(legacyBatch);
    expect(res3.status).toBe(200);
    expect(res3.body.reconciled).toHaveLength(1);
    expect(skuStock(db, p1Id)).toBe(35);
  });
});






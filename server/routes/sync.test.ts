import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, getDb, resetTestDb } from '../../tests/testApp.js';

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

  it('accepts double-selling the last unit from two offline counters without blocking (accepted risk)', async () => {
    // 1. Create family & product with stock = 1
    const famRes = await request(app)
      .post('/api/products/families')
      .send({
        name: 'Sync Test Family',
        category: 'Detergents',
        type: 'MANUFACTURED'
      });
    const familyId = famRes.body.id;

    const prodRes = await request(app)
      .post('/api/products')
      .send({
        family_id: familyId,
        name: 'Last Unit Item',
        size_label: '1L',
        barcode: '619000999111',
        stock_quantity: 1,
        retail_price: 10.000,
        wholesale_price: 8.000
      });
    const productId = prodRes.body.id;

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
              items: [{ product_id: productId, quantity: 1, unit_price: 10.000, pack_multiplier: 1 }],
              cash_paid: 10.000,
              date: '2026-09-07T10:00:00Z'
            }
          },
          {
            temp_client_id: 'temp_counter2_sale',
            action_type: 'SALE',
            payload: {
              customer_id: customerId,
              items: [{ product_id: productId, quantity: 1, unit_price: 10.000, pack_multiplier: 1 }],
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
    const updatedProd = await request(app).get(`/api/products/${productId}`);
    expect(updatedProd.body.stock_quantity).toBe(-1);
  });

  it('reconciles offline sales and generates official sequential numbers and tickets upon sync', async () => {
    // 1. Setup product & customer
    const famRes = await request(app)
      .post('/api/products/families')
      .send({ name: 'Fam', category: 'Detergents', type: 'RESALE' });
    const prodRes = await request(app)
      .post('/api/products')
      .send({ family_id: famRes.body.id, name: 'Prod', stock_quantity: 5, retail_price: 10.000 });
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
              items: [{ product_id: prodRes.body.id, quantity: 1, unit_price: 10.000, pack_multiplier: 1 }],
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
    expect(badFlush.body.failed[0].reason).toMatch(/owed count/i);
    expect(badFlush.body.reconciled).toHaveLength(1);
    expect(badFlush.body.reconciled[0].temp_client_id).toBe('temp-sync-return-fix');
  });

  it('excludes deactivated products and families from GET /api/sync/pull', async () => {
    const famRes = await request(app)
      .post('/api/products/families')
      .send({ name: 'Pull Filter Fam', category: 'C', type: 'RESALE' });
    const prodRes = await request(app)
      .post('/api/products')
      .send({ family_id: famRes.body.id, name: 'Pull Filter Prod', stock_quantity: 5, retail_price: 10 });
    const fam2Res = await request(app)
      .post('/api/products/families')
      .send({ name: 'Pull Gone Fam', category: 'C', type: 'RESALE' });
    const prod2Res = await request(app)
      .post('/api/products')
      .send({ family_id: fam2Res.body.id, name: 'Pull Gone Prod', stock_quantity: 5, retail_price: 10 });

    // Deactivate one product and one whole family
    expect((await request(app).put(`/api/products/${prod2Res.body.id}`).send({ active: 0 })).status).toBe(200);
    expect((await request(app).put(`/api/products/families/${fam2Res.body.id}`).send({ active: 0 })).status).toBe(200);

    const pull = await request(app).get('/api/sync/pull');
    expect(pull.status).toBe(200);
    const productIds = pull.body.products.map((p: any) => p.id);
    expect(productIds).toContain(prodRes.body.id);
    expect(productIds).not.toContain(prod2Res.body.id);
    const familyIds = pull.body.families.map((f: any) => f.id);
    expect(familyIds).toContain(famRes.body.id);
    expect(familyIds).not.toContain(fam2Res.body.id);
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

  it('inserts an inventory_adjustments record when PRICE_STOCK_EDIT changes stock_quantity', async () => {
    // 1. Create a product with initial stock 10
    const famRes = await request(app)
      .post('/api/products/families')
      .send({ name: 'Stock Edit Family', category: 'Cleaning', type: 'MANUFACTURED' });
    const prodRes = await request(app)
      .post('/api/products')
      .send({
        family_id: famRes.body.id,
        name: 'Stock Edit Item',
        stock_quantity: 10,
        retail_price: 5.0,
        wholesale_price: 4.0
      });
    const productId = prodRes.body.id;

    // 2. Sync flush PRICE_STOCK_EDIT changing stock from 10 to 25
    const flushRes = await request(app)
      .post('/api/sync/flush')
      .send({
        operations: [
          {
            temp_client_id: 'temp-edit-stock-1',
            action_type: 'PRICE_STOCK_EDIT',
            payload: {
              product_id: productId,
              stock_quantity: 25
            }
          }
        ]
      });

    expect(flushRes.status).toBe(200);
    expect(flushRes.body.processed_count).toBe(1);

    // 3. Verify product stock is 25
    const db = getDb();
    const prod: any = db.prepare('SELECT stock_quantity FROM products WHERE id = ?').get(productId);
    expect(prod.stock_quantity).toBe(25);

    // 4. Verify inventory_adjustments has both OPENING_STOCK (delta 10) and SYNC_PRICE_STOCK_EDIT (delta 15)
    const adjs: any[] = db.prepare('SELECT * FROM inventory_adjustments WHERE product_id = ? ORDER BY created_at ASC, rowid ASC').all(productId);
    expect(adjs).toHaveLength(2);
    expect(adjs[0].reason).toBe('OPENING_STOCK');
    expect(adjs[0].quantity_delta).toBe(10);
    expect(adjs[1].reason).toBe('SYNC_PRICE_STOCK_EDIT');
    expect(adjs[1].quantity_delta).toBe(15);
    expect(adjs[1].item_type).toBe('PRODUCT');
  });

  it('GET /api/sync/pull returns identical pack_sizes arrays for products with multiple, single, and no pack sizes', async () => {
    const db = getDb();
    const now = new Date().toISOString();

    // 1. Create a product family
    db.prepare(`
      INSERT INTO product_families (id, name, category, type, created_at, updated_at)
      VALUES ('fam-perf-test', 'Perf Family', 'Detergents', 'MANUFACTURED', ?, ?)
    `).run(now, now);

    // 2. Seed 3 products: prod-2packs, prod-1pack, prod-0packs
    db.prepare(`
      INSERT INTO products (id, family_id, name, size_label, barcode, stock_quantity, retail_price, wholesale_price, created_at, updated_at)
      VALUES
        ('prod-2packs', 'fam-perf-test', 'Product With 2 Packs', '1L', '619000111222', 50, 4.0, 3.0, ?, ?),
        ('prod-1pack', 'fam-perf-test', 'Product With 1 Pack', '1L', '619000333444', 30, 4.0, 3.0, ?, ?),
        ('prod-0packs', 'fam-perf-test', 'Product With 0 Packs', '1L', '619000555666', 20, 4.0, 3.0, ?, ?)
    `).run(now, now, now, now, now, now);

    // 3. Seed pack sizes (prod-2packs has 2: Box 12, Box 6; inserted in reverse order to test multiplier ASC ordering)
    db.prepare(`
      INSERT INTO product_pack_sizes (id, product_id, pack_label, multiplier, price_override, barcode)
      VALUES
        ('ps-12', 'prod-2packs', 'Box of 12', 12, 45.0, '619000111223'),
        ('ps-6', 'prod-2packs', 'Pack of 6', 6, 23.0, '619000111224'),
        ('ps-4', 'prod-1pack', 'Pack of 4', 4, 15.0, '619000333445')
    `).run();

    // 4. Compute expected results using the baseline query pattern
    const expectedOldProd1PackSizes = db.prepare(
      'SELECT * FROM product_pack_sizes WHERE product_id = ? ORDER BY multiplier ASC'
    ).all('prod-2packs');
    const expectedOldProd2PackSizes = db.prepare(
      'SELECT * FROM product_pack_sizes WHERE product_id = ? ORDER BY multiplier ASC'
    ).all('prod-1pack');
    const expectedOldProd3PackSizes = db.prepare(
      'SELECT * FROM product_pack_sizes WHERE product_id = ? ORDER BY multiplier ASC'
    ).all('prod-0packs');

    // 5. Call GET /api/sync/pull
    const res = await request(app).get('/api/sync/pull');
    expect(res.status).toBe(200);

    const pullProd1 = res.body.products.find((p: any) => p.id === 'prod-2packs');
    const pullProd2 = res.body.products.find((p: any) => p.id === 'prod-1pack');
    const pullProd3 = res.body.products.find((p: any) => p.id === 'prod-0packs');

    expect(pullProd1).toBeDefined();
    expect(pullProd2).toBeDefined();
    expect(pullProd3).toBeDefined();

    // Assert pack_sizes arrays are identical to what the old code returned
    expect(pullProd1.pack_sizes).toEqual(expectedOldProd1PackSizes);
    expect(pullProd1.pack_sizes.length).toBe(2);
    expect(pullProd1.pack_sizes[0].multiplier).toBe(6);
    expect(pullProd1.pack_sizes[1].multiplier).toBe(12);

    expect(pullProd2.pack_sizes).toEqual(expectedOldProd2PackSizes);
    expect(pullProd2.pack_sizes.length).toBe(1);
    expect(pullProd2.pack_sizes[0].multiplier).toBe(4);

    expect(pullProd3.pack_sizes).toEqual(expectedOldProd3PackSizes);
    expect(pullProd3.pack_sizes).toEqual([]);
  });

  it('validates PRICE_STOCK_EDIT and rejects non-finite or negative values', async () => {
    // 0. Seed product
    const famRes = await request(app)
      .post('/api/products/families')
      .send({ name: 'Price Edit Family', category: 'Cleaning', type: 'MANUFACTURED' });
    const prodRes = await request(app)
      .post('/api/products')
      .send({
        family_id: famRes.body.id,
        name: 'Price Edit Item',
        stock_quantity: 10,
        retail_price: 5.0,
        wholesale_price: 4.0
      });
    const testProdId = prodRes.body.id;

    // 1. Attempt PRICE_STOCK_EDIT with invalid prices / stock
    const badEditRes = await request(app)
      .post('/api/sync/flush')
      .send({
        operations: [
          {
            temp_client_id: 'edit-bad-retail',
            action_type: 'PRICE_STOCK_EDIT',
            payload: {
              product_id: testProdId,
              retail_price: 'not-a-number'
            }
          },
          {
            temp_client_id: 'edit-neg-wholesale',
            action_type: 'PRICE_STOCK_EDIT',
            payload: {
              product_id: testProdId,
              wholesale_price: -10
            }
          },
          {
            temp_client_id: 'edit-nan-stock',
            action_type: 'PRICE_STOCK_EDIT',
            payload: {
              product_id: testProdId,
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
              product_id: testProdId,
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
    const prod: any = db.prepare('SELECT retail_price, wholesale_price, stock_quantity FROM products WHERE id = ?').get(testProdId);
    expect(prod.retail_price).toBe(6.500);
    expect(prod.wholesale_price).toBe(5.000);
    expect(prod.stock_quantity).toBe(120);
  });

  it('SYNC-01: replaying the same sync batch 3 times yields identical state to once across ALL action types', async () => {
    const db = getDb();

    // 1. Setup seed records
    db.prepare(`
      INSERT INTO customers (id, name, type, wallet_balance, created_at, updated_at)
      VALUES ('cust-sync-replay', 'Replay Customer', 'RETAIL', 0, '2026-09-07', '2026-09-07')
    `).run();

    db.prepare(`
      INSERT INTO product_families (id, name, category, type, created_at, updated_at)
      VALUES ('fam-sync-replay', 'Replay Family', 'General', 'MANUFACTURED', '2026-09-07', '2026-09-07')
    `).run();

    db.prepare(`
      INSERT INTO products (id, family_id, name, stock_quantity, retail_price, wholesale_price, created_at, updated_at)
      VALUES ('prod-sync-replay', 'fam-sync-replay', 'Replay Product', 50, 10.000, 8.000, '2026-09-07', '2026-09-07')
    `).run();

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
            items: [{ product_id: 'prod-sync-replay', quantity: 2, unit_price: 10.000 }],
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
            product_id: 'prod-sync-replay',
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

    const adjustRows: any[] = db.prepare("SELECT * FROM inventory_adjustments WHERE reason = 'SYNC_PRICE_STOCK_EDIT' AND product_id = ?").all('prod-sync-replay');
    expect(adjustRows).toHaveLength(1);
  });

  it('stores the offline total_discount rounded to millimes', async () => {
    const famRes = await request(app).post('/api/products/families').send({
      name: 'Sync Discount Family', category: 'Detergents', type: 'RESALE'
    });
    const prodRes = await request(app).post('/api/products').send({
      family_id: famRes.body.id,
      name: 'Sync Discount Product',
      barcode: 'SYNC-DISCOUNT-001',
      stock_quantity: 10,
      retail_price: 10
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
          items: [{ product_id: prodRes.body.id, quantity: 1, unit_price: 10, pack_multiplier: 1 }],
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
    const famRes = await request(app).post('/api/products/families').send({
      name: 'Sync Date Family', category: 'Detergents', type: 'RESALE'
    });
    const prodRes = await request(app).post('/api/products').send({
      family_id: famRes.body.id,
      name: 'Sync Date Product',
      stock_quantity: 10,
      retail_price: 10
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
            items: [{ product_id: prodRes.body.id, quantity: 1, unit_price: 10, pack_multiplier: 1 }],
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
            items: [{ product_id: prodRes.body.id, quantity: 1, unit_price: 10, pack_multiplier: 1 }],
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

    expect(failedMap.get('f8-missing-fields')).toMatch(/required/i);
    expect(failedMap.get('f8-invalid-action')).toMatch(/action must be GIVE or RETURN/i);
    expect(failedMap.get('f8-zero-qty')).toMatch(/positive integer|required/i);
    expect(failedMap.get('f8-negative-qty')).toMatch(/positive integer/i);
    expect(failedMap.get('f8-decimal-qty')).toMatch(/positive integer/i);
    expect(failedMap.get('f8-nan-qty')).toMatch(/positive integer/i);
    expect(failedMap.get('f8-nonexistent-customer')).toMatch(/Customer not found/i);
    expect(failedMap.get('f8-nonexistent-containertype')).toMatch(/Container type not found/i);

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

  it('F7 follow-up: rejects unreadable payload.date or date > 5 min in future in sync SALE, keeps valid and legacy dates', async () => {
    const custRes = await request(app).post('/api/customers').send({
      name: 'F7 Followup Customer', type: 'RETAIL'
    });
    const famRes = await request(app).post('/api/products/families').send({
      name: 'F7 Fam', category: 'General', type: 'RESALE'
    });
    const prodRes = await request(app).post('/api/products').send({
      family_id: famRes.body.id,
      name: 'F7 Product',
      stock_quantity: 100,
      retail_price: 10,
      wholesale_price: 8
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
            items: [{ product_id: prodRes.body.id, quantity: 1, unit_price: 10 }],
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
            items: [{ product_id: prodRes.body.id, quantity: 1, unit_price: 10 }],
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
            items: [{ product_id: prodRes.body.id, quantity: 1, unit_price: 10 }],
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
            items: [{ product_id: prodRes.body.id, quantity: 1, unit_price: 10 }],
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
            items: [{ product_id: prodRes.body.id, quantity: 1, unit_price: 10 }],
            cash_paid: 10,
            cash_tendered: 10
          }
        }
      ]
    });

    expect(res.status).toBe(200);

    const failedMap = new Map(res.body.failed.map((f: any) => [f.temp_client_id, f.reason]));
    expect(failedMap.get('f7-unreadable-date')).toMatch(/date.*invalide|illisible/i);
    expect(failedMap.get('f7-far-future-date')).toMatch(/futur/i);

    // Verify unreadable and far future sales were NOT stored in DB
    const db = getDb();
    const badSale1 = db.prepare('SELECT id FROM sales WHERE synced_from_client_id = ?').get('f7-unreadable-date');
    expect(badSale1).toBeUndefined();
    const badSale2 = db.prepare('SELECT id FROM sales WHERE synced_from_client_id = ?').get('f7-far-future-date');
    expect(badSale2).toBeUndefined();

    // Verify accepted sales
    const reconciledIds = res.body.reconciled.map((r: any) => r.temp_client_id);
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

    // 1. Setup products with initial stock 20
    const fam = await request(app).post('/api/products/families').send({
      name: 'Order Commutative Family', category: 'General', type: 'RESALE'
    });
    const p1 = await request(app).post('/api/products').send({
      family_id: fam.body.id, name: 'Prod Order A', barcode: 'PROD-ORD-A',
      retail_price: 10, wholesale_price: 8, stock_quantity: 20
    });
    const p2 = await request(app).post('/api/products').send({
      family_id: fam.body.id, name: 'Prod Order B', barcode: 'PROD-ORD-B',
      retail_price: 10, wholesale_price: 8, stock_quantity: 20
    });

    const p1Id = p1.body.id;
    const p2Id = p2.body.id;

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
            items: [{ product_id: p1Id, quantity: 4, unit_price: 10, tva_rate: 0 }],
            cash_paid: 40,
            date: new Date().toISOString()
          }
        },
        {
          temp_client_id: 'edit-ord1',
          action_type: 'PRICE_STOCK_EDIT',
          payload: {
            product_id: p1Id,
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

    const updatedP1: any = db.prepare('SELECT stock_quantity, retail_price FROM products WHERE id = ?').get(p1Id);
    // Initial 20 - 4 (sale) + 5 (delta) = 21
    expect(updatedP1.stock_quantity).toBe(21);
    expect(updatedP1.retail_price).toBe(12);

    // Order 2: [PRICE_STOCK_EDIT (stock_delta: +5), SALE (-4)]
    const batchOrder2 = {
      operations: [
        {
          temp_client_id: 'edit-ord2',
          action_type: 'PRICE_STOCK_EDIT',
          payload: {
            product_id: p2Id,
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
            items: [{ product_id: p2Id, quantity: 4, unit_price: 10, tva_rate: 0 }],
            cash_paid: 40,
            date: new Date().toISOString()
          }
        }
      ]
    };

    const res2 = await request(app).post('/api/sync/flush').send(batchOrder2);
    expect(res2.status).toBe(200);
    expect(res2.body.reconciled).toHaveLength(2);

    const updatedP2: any = db.prepare('SELECT stock_quantity, retail_price FROM products WHERE id = ?').get(p2Id);
    // Initial 20 + 5 (delta) - 4 (sale) = 21
    expect(updatedP2.stock_quantity).toBe(21);
    expect(updatedP2.retail_price).toBe(12);

    // 3. Test legacy absolute stock_quantity payload is still accepted
    const legacyBatch = {
      operations: [
        {
          temp_client_id: 'edit-legacy-abs',
          action_type: 'PRICE_STOCK_EDIT',
          payload: {
            product_id: p1Id,
            stock_quantity: 35
          }
        }
      ]
    };
    const res3 = await request(app).post('/api/sync/flush').send(legacyBatch);
    expect(res3.status).toBe(200);
    expect(res3.body.reconciled).toHaveLength(1);
    const updatedLegacy: any = db.prepare('SELECT stock_quantity FROM products WHERE id = ?').get(p1Id);
    expect(updatedLegacy.stock_quantity).toBe(35);
  });
});






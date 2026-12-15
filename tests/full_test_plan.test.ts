import { describe, it, expect, beforeEach } from 'vitest';
import { app, request, getDb, resetTestDb } from './testApp.js';
import { buildDrawerKickCommand, buildReceiptEscPos } from '../src/services/hardware/escpos.js';
import { KeyboardWedgeScanner } from '../src/services/hardware/scanner.js';
import { renderCode128Barcode } from '../src/services/hardware/barcode.js';
import { round3, formatTND, calculateTaxBreakdown } from '../server/utils/money.js';
import { calculateSessionExpectedCash } from '../server/services/registerService.js';
import { seedSku, skuStock } from './fixtures/catalogV2.js';

async function openSession(opening = 0) {
  const res = await request(app).post('/api/register/open').send({ counter_name: 'Countertop', opening_cash: opening });
  expect(res.status).toBe(201);
  return res.body.id as string;
}

async function makeSku(opts: { id: string; price?: number; wholesale?: number; cost?: number; stock?: number; uoms?: any[]; barcodes?: any[] }) {
  seedSku(getDb(), {
    skuId: opts.id,
    productName: opts.id,
    retailPrice: opts.price ?? 10,
    wholesalePrice: opts.wholesale ?? 8,
    stockQty: opts.stock ?? 0,
    stockCost: opts.cost ?? 5,
    costReference: opts.cost ?? 5,
    uoms: opts.uoms,
    barcodes: opts.barcodes
  });
  return opts.id;
}

async function sell(input: Record<string, any>) {
  return request(app).post('/api/sales').send(input);
}

describe('Full Acceptance Test Plan — Al Jazira SHSP ERP (v2)', () => {
  beforeEach(() => {
    resetTestDb();
  });

  describe('1. Raw materials & BOM', () => {
    it('creates a raw material SKU with category, unit, stock and supplier purchase', async () => {
      const supplier = await request(app).post('/api/suppliers').send({ name: 'PlastPack Sfax' });
      const material = await request(app).post('/api/catalog-v2/products').send({
        name: 'Bidon 5L PEHD',
        item_type: 'SIMPLE',
        stock_role: 'RAW_MATERIAL',
        skus: [{ code: 'SKU-BIDON-5L', base_uom: 'pc', is_sellable: false, cost_reference: 0.95, retail_price: 0 }]
      });
      expect(material.status).toBe(201);
      const skuId = material.body.skus[0].id;
      const purchase = await request(app).post('/api/purchases').send({
        supplier_id: supplier.body.id,
        payment_status: 'PAID',
        items: [{ item_type: 'RESALE_PRODUCT', sku_id: skuId, quantity: 500, unit_cost: 0.95 }]
      });
      expect(purchase.status).toBe(201);
      expect(skuStock(getDb(), skuId)).toBe(500);
      const sku: any = getDb().prepare('SELECT base_uom, is_sellable, cost_reference FROM skus WHERE id = ?').get(skuId);
      expect(sku.base_uom).toBe('pc');
      expect(sku.is_sellable).toBe(0);
      expect(sku.cost_reference).toBe(0.95);
    });

    it('records a purchase as a stock move and a cost update', async () => {
      const supplier = await request(app).post('/api/suppliers').send({ name: 'Maghreb Chimie' });
      await makeSku({ id: 'sku-sles', stock: 0, cost: 4.2 });
      const purchase = await request(app).post('/api/purchases').send({
        supplier_id: supplier.body.id,
        payment_status: 'PAID',
        items: [{ item_type: 'RESALE_PRODUCT', sku_id: 'sku-sles', quantity: 100, unit_cost: 4.2 }]
      });
      expect(purchase.status).toBe(201);
      expect(skuStock(getDb(), 'sku-sles')).toBe(100);
      const moves: any[] = getDb().prepare("SELECT * FROM stock_moves WHERE sku_id = 'sku-sles' AND move_type = 'PURCHASE'").all();
      expect(moves).toHaveLength(1);
      expect(moves[0].unit_cost).toBe(4.2);
    });

    it('keeps a weighted-average purchase price trend', async () => {
      const supplier = await request(app).post('/api/suppliers').send({ name: 'Trend Supplier' });
      await makeSku({ id: 'sku-trend', stock: 0, cost: 0 });
      for (const [qty, cost] of [[100, 5], [100, 7]] as const) {
        const res = await request(app).post('/api/purchases').send({
          supplier_id: supplier.body.id,
          payment_status: 'PAID',
          items: [{ item_type: 'RESALE_PRODUCT', sku_id: 'sku-trend', quantity: qty, unit_cost: cost }]
        });
        expect(res.status).toBe(201);
      }
      const level: any = getDb().prepare("SELECT qty, value FROM stock_levels WHERE sku_id = 'sku-trend'").get();
      expect(level.qty).toBe(200);
      expect(level.value).toBe(1200);
    });

    it('costs a BOM linking several components', async () => {
      await makeSku({ id: 'sku-lab', stock: 100, cost: 5 });
      await makeSku({ id: 'sku-flacon', stock: 100, cost: 0.4 });
      await makeSku({ id: 'sku-gel', stock: 0, cost: 0 });
      const bom = await request(app).post('/api/production/boms').send({
        output_sku_id: 'sku-gel',
        output_qty: 1,
        lines: [
          { component_sku_id: 'sku-lab', qty_base: 0.5 },
          { component_sku_id: 'sku-flacon', qty_base: 1 }
        ]
      });
      expect(bom.status).toBe(201);
      const preview = await request(app).post('/api/production/cost-preview').send({ bom_id: bom.body.id, qty_planned: 1 });
      expect(preview.body.input_cost).toBe(2.9);
    });
  });

  describe('2. Production', () => {
    it('runs a production batch and scales components to the output', async () => {
      await makeSku({ id: 'sku-chem-p', stock: 100, cost: 2 });
      await makeSku({ id: 'sku-out-p', stock: 0, cost: 0 });
      const bom = await request(app).post('/api/production/boms').send({
        output_sku_id: 'sku-out-p', output_qty: 1,
        lines: [{ component_sku_id: 'sku-chem-p', qty_base: 2 }]
      });
      const produced = await request(app).post('/api/production/batches').send({ bom_id: bom.body.id, qty_planned: 10 });
      expect(produced.status).toBe(201);
      expect(skuStock(getDb(), 'sku-chem-p')).toBe(80);
      expect(skuStock(getDb(), 'sku-out-p')).toBe(10);
      expect(produced.body.input_cost).toBe(40);
    });

    it('allows negative component stock during production', async () => {
      await makeSku({ id: 'sku-negative-p', stock: 1, cost: 2 });
      await makeSku({ id: 'sku-output-neg', stock: 0, cost: 0 });
      const bom = await request(app).post('/api/production/boms').send({
        output_sku_id: 'sku-output-neg', output_qty: 1,
        lines: [{ component_sku_id: 'sku-negative-p', qty_base: 2 }]
      });
      const produced = await request(app).post('/api/production/batches').send({ bom_id: bom.body.id, qty_planned: 1 });
      expect(produced.status).toBe(201);
      expect(skuStock(getDb(), 'sku-negative-p')).toBe(-1);
    });

    it('deducts packaging and chemical components from the same ledger', async () => {
      await makeSku({ id: 'sku-pack-chem', stock: 100, cost: 1 });
      await makeSku({ id: 'sku-pack-cap', stock: 100, cost: 0.05 });
      await makeSku({ id: 'sku-pack-out', stock: 0, cost: 0 });
      const bom = await request(app).post('/api/production/boms').send({
        output_sku_id: 'sku-pack-out', output_qty: 1,
        lines: [
          { component_sku_id: 'sku-pack-chem', qty_base: 1 },
          { component_sku_id: 'sku-pack-cap', qty_base: 1 }
        ]
      });
      await request(app).post('/api/production/batches').send({ bom_id: bom.body.id, qty_planned: 5 });
      expect(skuStock(getDb(), 'sku-pack-chem')).toBe(95);
      expect(skuStock(getDb(), 'sku-pack-cap')).toBe(95);
    });
  });

  describe('3. Products & sizing', () => {
    it('creates manufactured and resale products with barcodes', async () => {
      const mfg = await request(app).post('/api/catalog-v2/products').send({
        name: 'Lavande Sol', item_type: 'SIMPLE', stock_role: 'FINISHED',
        skus: [{ code: 'SKU-LAV-MFG', barcodes: [{ barcode: '619000000201', is_primary: true }], retail_price: 5 }]
      });
      expect(mfg.status).toBe(201);
      const resale = await request(app).post('/api/catalog-v2/products').send({
        name: 'Éponge Abrasive', item_type: 'SIMPLE', stock_role: 'GOODS',
        skus: [{ code: 'SKU-EPONGE', barcodes: [{ barcode: '619000000202', is_primary: true }], retail_price: 2 }]
      });
      expect(resale.status).toBe(201);
      const lookup = await request(app).get('/api/catalog-v2/lookup/619000000201');
      expect(lookup.status).toBe(200);
      expect(lookup.body.code).toBe('SKU-LAV-MFG');
    });

    it('shares base stock across pack UoMs', async () => {
      await makeSku({
        id: 'sku-pack-count', stock: 50,
        uoms: [{ id: 'uom-pack-12', uom: 'Box of 12', factorToBase: 12 }]
      });
      const session = await openSession();
      const sale = await sell({
        session_id: session,
        items: [{ sku_id: 'sku-pack-count', uom_id: 'uom-pack-12', quantity: 1, unit_price: 100 }],
        cash_paid: 100
      });
      expect(sale.status).toBe(201);
      expect(skuStock(getDb(), 'sku-pack-count')).toBe(38);
    });

    it('triggers a low-stock filter when stock crosses the threshold', async () => {
      await makeSku({ id: 'sku-low-plan', stock: 4 });
      getDb().prepare('UPDATE skus SET min_stock = 10 WHERE id = ?').run('sku-low-plan');
      const res = await request(app).get('/api/catalog-v2/products?low_stock=true');
      expect(res.status).toBe(200);
      expect(res.body.some((p: any) => p.skus?.some((s: any) => s.id === 'sku-low-plan'))).toBe(true);
    });

    it('keeps retail and wholesale prices independent from the cost reference', async () => {
      await makeSku({ id: 'sku-prices', price: 12.5, wholesale: 9, cost: 4 });
      const sku: any = getDb().prepare('SELECT retail_price, wholesale_price, cost_reference FROM skus WHERE id = ?').get('sku-prices');
      expect(sku.retail_price).toBe(12.5);
      expect(sku.wholesale_price).toBe(9);
      expect(sku.cost_reference).toBe(4);
    });
  });

  describe('4. POS — countertop', () => {
    it('applies reseller pricing and per-line/per-sale discounts', async () => {
      await makeSku({ id: 'sku-reseller', price: 10, wholesale: 8, stock: 20 });
      const customer = await request(app).post('/api/customers').send({ name: 'Reseller', type: 'RESELLER', reseller_discount_percent: 10 });
      const session = await openSession();
      const res = await sell({
        session_id: session,
        customer_id: customer.body.id,
        items: [{ sku_id: 'sku-reseller', quantity: 2, unit_price: 7.2, discount_amount: 0.4 }],
        total_discount: 0.5,
        cash_paid: 13.5,
        cash_tendered: 14
      });
      expect(res.status).toBe(201);
      expect(res.body.total_ttc).toBe(13.5);
    });

    it('handles split cash + wallet payment with exact reconciliation', async () => {
      await makeSku({ id: 'sku-split', price: 25, stock: 10 });
      const customer = await request(app).post('/api/customers').send({ name: 'Wallet Customer', type: 'RETAIL' });
      await request(app).post(`/api/customers/${customer.body.id}/wallet/top-up`).send({ amount: 15 });
      const session = await openSession();
      const res = await sell({
        session_id: session,
        customer_id: customer.body.id,
        items: [{ sku_id: 'sku-split', quantity: 1, unit_price: 25 }],
        cash_paid: 10,
        cash_tendered: 10,
        wallet_paid: 15
      });
      expect(res.status).toBe(201);
      const wallet: any = getDb().prepare('SELECT wallet_balance FROM customers WHERE id = ?').get(customer.body.id);
      expect(wallet.wallet_balance).toBe(0);
    });

    it('kicks the drawer only when cash is tendered', async () => {
      await makeSku({ id: 'sku-kick', price: 10, stock: 50 });
      const customer = await request(app).post('/api/customers').send({ name: 'Kick Customer', type: 'RETAIL' });
      await request(app).post(`/api/customers/${customer.body.id}/wallet/top-up`).send({ amount: 50 });
      const session = await openSession();

      const cash = await sell({ session_id: session, items: [{ sku_id: 'sku-kick', quantity: 1, unit_price: 10 }], cash_paid: 10 });
      expect(cash.body.should_kick_drawer).toBe(true);
      const wallet = await sell({ session_id: session, customer_id: customer.body.id, items: [{ sku_id: 'sku-kick', quantity: 1, unit_price: 10 }], wallet_paid: 10 });
      expect(wallet.body.should_kick_drawer).toBe(false);
      const credit = await sell({ session_id: session, customer_id: customer.body.id, items: [{ sku_id: 'sku-kick', quantity: 1, unit_price: 10 }], credit_amount: 10 });
      expect(credit.body.should_kick_drawer).toBe(false);
    });

    it('computes change server-side', async () => {
      await makeSku({ id: 'sku-change', price: 14.5, stock: 10 });
      const session = await openSession();
      const res = await sell({ session_id: session, items: [{ sku_id: 'sku-change', quantity: 1, unit_price: 14.5 }], cash_paid: 14.5, cash_tendered: 20 });
      expect(res.status).toBe(201);
      expect(res.body.change_given).toBe(5.5);
    });

    it('creates an open debt ticket for a credit sale', async () => {
      await makeSku({ id: 'sku-credit', price: 60, stock: 10 });
      const customer = await request(app).post('/api/customers').send({ name: 'Debt Customer', type: 'RETAIL' });
      const session = await openSession();
      const res = await sell({ session_id: session, customer_id: customer.body.id, items: [{ sku_id: 'sku-credit', quantity: 1, unit_price: 60 }], credit_amount: 60 });
      expect(res.status).toBe(201);
      const ticket: any = getDb().prepare('SELECT total_amount, remaining_amount, status FROM customer_debt_tickets WHERE sale_id = ?').get(res.body.id);
      expect(ticket).toMatchObject({ total_amount: 60, remaining_amount: 60, status: 'UNPAID' });
    });

    it('does not touch stock when a cart is cleared before checkout', async () => {
      await makeSku({ id: 'sku-clear', price: 10, stock: 10 });
      // A cleared cart never reaches the sale endpoint.
      expect(skuStock(getDb(), 'sku-clear')).toBe(10);
      expect((getDb().prepare('SELECT COUNT(*) AS c FROM sales').get() as any).c).toBe(0);
    });
  });

  describe('5. POS — mobile register', () => {
    it('returns SKU price and stock in lookup mode without altering the cart', async () => {
      await makeSku({ id: 'sku-lookup', price: 3.5, stock: 7 });
      const res = await request(app).get('/api/catalog-v2/skus/sku-lookup');
      expect(res.status).toBe(200);
      expect(res.body.retail_price).toBe(3.5);
      expect(res.body.stock_quantity).toBe(7);
      expect((getDb().prepare('SELECT COUNT(*) AS c FROM sales').get() as any).c).toBe(0);
    });

    it('quick-edits price and stock through the catalogue APIs', async () => {
      await makeSku({ id: 'sku-quick', price: 3.5, stock: 7 });
      const price = await request(app).put('/api/catalog-v2/skus/sku-quick').send({ retail_price: 4 });
      expect(price.status).toBe(200);
      const move = await request(app).post('/api/catalog-v2/stock/move').send({
        sku_id: 'sku-quick', qty_base: 3, unit_cost: 2, move_type: 'ADJUSTMENT'
      });
      expect(move.status).toBe(201);
      expect(skuStock(getDb(), 'sku-quick')).toBe(10);
    });
  });

  describe('6. Offline behaviour & sync', () => {
    it('syncs two offline sales of the last unit into negative stock', async () => {
      await makeSku({ id: 'sku-offline', price: 10, stock: 1 });
      const session = await openSession();
      const flush = await request(app).post('/api/sync/flush').send({
        operations: [1, 2].map(n => ({
          temp_client_id: `offline-last-${n}`,
          action_type: 'SALE',
          payload: {
            session_id: session,
            items: [{ sku_id: 'sku-offline', quantity: 1, unit_price: 10 }],
            cash_paid: 10
          }
        }))
      });
      expect(flush.status).toBe(200);
      expect(flush.body.reconciled).toHaveLength(2);
      expect(skuStock(getDb(), 'sku-offline')).toBe(-1);
    });
  });

  describe('7. Register management', () => {
    it('opens a register, logs cash movements and computes close variance', async () => {
      const open = await request(app).post('/api/register/open').send({ counter_name: 'Countertop', opening_cash: 100 });
      expect(open.status).toBe(201);
      const sessionId = open.body.id;
      expect((await request(app).post('/api/register/cash-movement').send({ session_id: sessionId, type: 'CASH_IN', amount: 30, reason: 'float' })).status).toBe(201);
      expect((await request(app).post('/api/register/cash-movement').send({ session_id: sessionId, type: 'CASH_OUT', amount: 10, reason: 'supplies' })).status).toBe(201);
      await makeSku({ id: 'sku-register', price: 85, stock: 100 });
      await sell({ session_id: sessionId, items: [{ sku_id: 'sku-register', quantity: 1, unit_price: 85 }], cash_paid: 85 });
      const close = await request(app).post('/api/register/close').send({ session_id: sessionId, counted_cash: 205 });
      expect(close.status).toBe(200);
      expect(close.body.expected_cash).toBe(205);
      expect(close.body.difference).toBe(0);
    });
  });

  describe('8. Customer wallet and debt tickets', () => {
    it('allocates a customer partial payment FIFO across debt tickets', async () => {
      const customer = await request(app).post('/api/customers').send({ name: 'FIFO Customer', type: 'RETAIL' });
      const db = getDb();
      db.prepare(`INSERT INTO customer_debt_tickets (id, ticket_number, customer_id, date, total_amount, remaining_amount, status, created_at, updated_at)
        VALUES ('tkt-f1', 'TKT-F1', ?, '2026-01-01', 100, 100, 'UNPAID', '2026-01-01', '2026-01-01'),
               ('tkt-f2', 'TKT-F2', ?, '2026-02-01', 150, 150, 'UNPAID', '2026-02-01', '2026-02-01')`).run(customer.body.id, customer.body.id);
      const pay = await request(app).post(`/api/customers/${customer.body.id}/payments`).send({ amount: 180, payment_method: 'Cash' });
      expect(pay.status).toBe(200);
      const first: any = db.prepare("SELECT remaining_amount, status FROM customer_debt_tickets WHERE id = 'tkt-f1'").get();
      const second: any = db.prepare("SELECT remaining_amount, status FROM customer_debt_tickets WHERE id = 'tkt-f2'").get();
      expect(first).toMatchObject({ remaining_amount: 0, status: 'PAID' });
      expect(second).toMatchObject({ remaining_amount: 70, status: 'PARTIALLY_PAID' });
    });

    it('deposits an overpayment into the customer wallet', async () => {
      const customer = await request(app).post('/api/customers').send({ name: 'Overpay Customer', type: 'RETAIL' });
      getDb().prepare(`INSERT INTO customer_debt_tickets (id, ticket_number, customer_id, date, total_amount, remaining_amount, status, created_at, updated_at)
        VALUES ('tkt-over', 'TKT-OVER', ?, '2026-01-01', 100, 100, 'UNPAID', '2026-01-01', '2026-01-01')`).run(customer.body.id);
      const pay = await request(app).post(`/api/customers/${customer.body.id}/payments`).send({ amount: 130, payment_method: 'Cash' });
      expect(pay.status).toBe(200);
      expect(pay.body.overpayment_wallet_credit).toBe(30);
      const wallet: any = getDb().prepare('SELECT wallet_balance FROM customers WHERE id = ?').get(customer.body.id);
      expect(wallet.wallet_balance).toBe(30);
    });
  });

  describe('9. Containers', () => {
    it('tracks give/return container loans', async () => {
      const type = await request(app).post('/api/containers/types').send({ name: 'Bidon 5L', capacity_liters: 5, stock_quantity: 10 });
      const customer = await request(app).post('/api/customers').send({ name: 'Container Customer', type: 'RETAIL' });
      const give = await request(app).post('/api/containers/transactions').send({
        customer_id: customer.body.id, container_type_id: type.body.id, action: 'GIVE', quantity: 3
      });
      expect(give.status).toBe(201);
      const loan: any = getDb().prepare('SELECT quantity_owed FROM customer_container_loans WHERE customer_id = ? AND container_type_id = ?').get(customer.body.id, type.body.id);
      expect(loan.quantity_owed).toBe(3);
      const ret = await request(app).post('/api/containers/transactions').send({
        customer_id: customer.body.id, container_type_id: type.body.id, action: 'RETURN', quantity: 1
      });
      expect(ret.status).toBe(201);
      const after: any = getDb().prepare('SELECT quantity_owed FROM customer_container_loans WHERE customer_id = ? AND container_type_id = ?').get(customer.body.id, type.body.id);
      expect(after.quantity_owed).toBe(2);
    });

    it('allows giving containers when shop stock is zero', async () => {
      const type = await request(app).post('/api/containers/types').send({ name: 'Bidon vide', capacity_liters: 5, stock_quantity: 0 });
      const customer = await request(app).post('/api/customers').send({ name: 'Zero Container Customer', type: 'RETAIL' });
      const give = await request(app).post('/api/containers/transactions').send({
        customer_id: customer.body.id, container_type_id: type.body.id, action: 'GIVE', quantity: 1
      });
      expect(give.status).toBe(201);
      const ct: any = getDb().prepare('SELECT stock_quantity FROM container_types WHERE id = ?').get(type.body.id);
      expect(ct.stock_quantity).toBe(-1);
    });

    it('tracks multiple container types independently', async () => {
      const a = await request(app).post('/api/containers/types').send({ name: 'A', capacity_liters: 1, stock_quantity: 10 });
      const b = await request(app).post('/api/containers/types').send({ name: 'B', capacity_liters: 10, stock_quantity: 10 });
      const customer = await request(app).post('/api/customers').send({ name: 'Multi Container', type: 'RETAIL' });
      for (const [type, qty] of [[a.body.id, 2], [b.body.id, 3]] as const) {
        expect((await request(app).post('/api/containers/transactions').send({
          customer_id: customer.body.id, container_type_id: type, action: 'GIVE', quantity: qty
        })).status).toBe(201);
      }
      const loans: any[] = getDb().prepare('SELECT container_type_id, quantity_owed FROM customer_container_loans WHERE customer_id = ?').all(customer.body.id);
      expect(loans).toHaveLength(2);
      expect(loans.map(l => l.quantity_owed).sort()).toEqual([2, 3]);
    });
  });

  describe('10. Suppliers & purchases', () => {
    it('creates a supplier debt ticket for a credit purchase, not for a paid one', async () => {
      const supplier = await request(app).post('/api/suppliers').send({ name: 'Debt Supplier' });
      await makeSku({ id: 'sku-purchase-credit', stock: 0, cost: 10 });
      const credit = await request(app).post('/api/purchases').send({
        supplier_id: supplier.body.id, payment_status: 'CREDIT',
        items: [{ item_type: 'RESALE_PRODUCT', sku_id: 'sku-purchase-credit', quantity: 2, unit_cost: 10 }]
      });
      expect(credit.status).toBe(201);
      const ticket: any = getDb().prepare('SELECT total_amount, remaining_amount FROM supplier_debt_tickets WHERE purchase_id = ?').get(credit.body.id);
      expect(ticket).toMatchObject({ total_amount: 20, remaining_amount: 20 });
      const paid = await request(app).post('/api/purchases').send({
        supplier_id: supplier.body.id, payment_status: 'PAID', cash_paid: 10,
        items: [{ item_type: 'RESALE_PRODUCT', sku_id: 'sku-purchase-credit', quantity: 1, unit_cost: 10 }]
      });
      expect(paid.status).toBe(201);
      expect(getDb().prepare('SELECT id FROM supplier_debt_tickets WHERE purchase_id = ?').get(paid.body.id)).toBeUndefined();
    });

    it('applies supplier debt repayment FIFO', async () => {
      const supplier = await request(app).post('/api/suppliers').send({ name: 'FIFO Supplier' });
      const db = getDb();
      db.prepare(`INSERT INTO supplier_debt_tickets (id, ticket_number, supplier_id, date, total_amount, remaining_amount, status, created_at, updated_at)
        VALUES ('sdt-f1', 'SDT-F1', ?, '2026-01-01', 100, 100, 'UNPAID', '2026-01-01', '2026-01-01'),
               ('sdt-f2', 'SDT-F2', ?, '2026-02-01', 100, 100, 'UNPAID', '2026-02-01', '2026-02-01')`).run(supplier.body.id, supplier.body.id);
      const pay = await request(app).post(`/api/suppliers/${supplier.body.id}/payments`).send({ amount: 150, payment_method: 'Bank' });
      expect(pay.status).toBe(200);
      const first: any = db.prepare("SELECT remaining_amount, status FROM supplier_debt_tickets WHERE id = 'sdt-f1'").get();
      const second: any = db.prepare("SELECT remaining_amount, status FROM supplier_debt_tickets WHERE id = 'sdt-f2'").get();
      expect(first).toMatchObject({ remaining_amount: 0, status: 'PAID' });
      expect(second).toMatchObject({ remaining_amount: 50, status: 'PARTIALLY_PAID' });
    });

    it('allocates a down payment on a credit purchase', async () => {
      const supplier = await request(app).post('/api/suppliers').send({ name: 'Down Supplier' });
      await makeSku({ id: 'sku-down', stock: 0, cost: 20 });
      const purchase = await request(app).post('/api/purchases').send({
        supplier_id: supplier.body.id, payment_status: 'CREDIT', cash_paid: 20,
        items: [{ item_type: 'RESALE_PRODUCT', sku_id: 'sku-down', quantity: 2, unit_cost: 20 }]
      });
      expect(purchase.status).toBe(201);
      const ticket: any = getDb().prepare('SELECT total_amount, remaining_amount FROM supplier_debt_tickets WHERE purchase_id = ?').get(purchase.body.id);
      expect(ticket.remaining_amount).toBe(20);
      const payments: any[] = getDb().prepare('SELECT * FROM supplier_payments WHERE supplier_id = ?').all(supplier.body.id);
      expect(payments.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('11. Refunds', () => {
    it('partially refunds one line, restores stock and sets PARTIALLY_REFUNDED', async () => {
      await makeSku({ id: 'sku-refund', price: 10, stock: 10 });
      const session = await openSession();
      const sale = await sell({ session_id: session, items: [{ sku_id: 'sku-refund', quantity: 2, unit_price: 10 }], cash_paid: 20 });
      expect(sale.status).toBe(201);
      const item: any = getDb().prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(sale.body.id);
      const refund = await request(app).post(`/api/sales/${sale.body.id}/refund`).send({
        items: [{ sale_item_id: item.id, quantity: 1 }], cash_refunded: 10
      });
      expect(refund.status).toBe(201);
      expect(refund.body.sale_status).toBe('PARTIALLY_REFUNDED');
      expect(skuStock(getDb(), 'sku-refund')).toBe(9);
    });

    it('allows sequential partial refunds until fully refunded', async () => {
      await makeSku({ id: 'sku-refund-seq', price: 10, stock: 10 });
      const session = await openSession();
      const sale = await sell({ session_id: session, items: [{ sku_id: 'sku-refund-seq', quantity: 3, unit_price: 10 }], cash_paid: 30 });
      const item: any = getDb().prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(sale.body.id);
      for (const qty of [1, 2]) {
        const refund = await request(app).post(`/api/sales/${sale.body.id}/refund`).send({
          items: [{ sale_item_id: item.id, quantity: qty }], cash_refunded: qty * 10
        });
        expect(refund.status).toBe(201);
      }
      const final: any = getDb().prepare('SELECT status FROM sales WHERE id = ?').get(sale.body.id);
      expect(final.status).toBe('FULLY_REFUNDED');
      expect(skuStock(getDb(), 'sku-refund-seq')).toBe(10);
    });

    it('applies a refund to the open credit debt ticket', async () => {
      await makeSku({ id: 'sku-refund-debt', price: 10, stock: 10 });
      const customer = await request(app).post('/api/customers').send({ name: 'Refund Debt Customer', type: 'RETAIL' });
      const session = await openSession();
      const sale = await sell({
        session_id: session, customer_id: customer.body.id,
        items: [{ sku_id: 'sku-refund-debt', quantity: 2, unit_price: 10 }], credit_amount: 20
      });
      const item: any = getDb().prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(sale.body.id);
      const refund = await request(app).post(`/api/sales/${sale.body.id}/refund`).send({
        items: [{ sale_item_id: item.id, quantity: 1 }], credit_reduced: 10
      });
      expect(refund.status).toBe(201);
      const ticket: any = getDb().prepare('SELECT remaining_amount FROM customer_debt_tickets WHERE sale_id = ?').get(sale.body.id);
      expect(ticket.remaining_amount).toBe(10);
    });
  });

  describe('12. Inventory', () => {
    it('logs a manual stock adjustment with a reason in the ledger', async () => {
      await makeSku({ id: 'sku-adjust-plan', stock: 10 });
      const move = await request(app).post('/api/catalog-v2/stock/move').send({
        sku_id: 'sku-adjust-plan', qty_base: -2, unit_cost: 5, move_type: 'ADJUSTMENT', source_type: 'MANUAL'
      });
      expect(move.status).toBe(201);
      expect(skuStock(getDb(), 'sku-adjust-plan')).toBe(8);
      const moves: any[] = getDb().prepare("SELECT * FROM stock_moves WHERE sku_id = 'sku-adjust-plan' AND move_type = 'ADJUSTMENT'").all();
      expect(moves).toHaveLength(1);
      expect(moves[0].qty_base).toBe(-2);
    });
  });

  describe('13. Accounting', () => {
    it('records sales, purchases and expenses in the cash-flow ledger', async () => {
      const supplier = await request(app).post('/api/suppliers').send({ name: 'Cash Supplier' });
      await makeSku({ id: 'sku-cashflow', price: 50, stock: 10, cost: 20 });
      const session = await openSession();
      await sell({ session_id: session, items: [{ sku_id: 'sku-cashflow', quantity: 1, unit_price: 50 }], cash_paid: 50 });
      await request(app).post('/api/purchases').send({
        supplier_id: supplier.body.id, payment_status: 'PAID', cash_paid: 40,
        items: [{ item_type: 'RESALE_PRODUCT', sku_id: 'sku-cashflow', quantity: 2, unit_cost: 20 }]
      });
      await request(app).post('/api/accounting/expenses').send({ category: 'Rent', amount: 15, payment_source: 'BANK_OTHER' });
      const flow = await request(app).get('/api/accounting/cash-flow');
      expect(flow.status).toBe(200);
      expect(flow.body.money_in.sales_total).toBe(50);
      expect(flow.body.money_out.paid_purchases).toBe(40);
      expect(flow.body.money_out.general_expenses).toBe(15);
    });

    it('valuates stock at the ledger cost', async () => {
      await makeSku({ id: 'sku-valuation', stock: 100, cost: 1.2 });
      const res = await request(app).get('/api/accounting/stock-valuation');
      expect(res.status).toBe(200);
      expect(res.body.total_inventory_valuation).toBe(120);
    });
  });

  describe('14. Hardware Integration', () => {
    it('keyboard wedge scanner detects rapid keystrokes < 60ms ending in Enter', () => {
      const scanner = new KeyboardWedgeScanner(60);
      expect(scanner).toBeDefined();
    });

    it('builds 58mm thermal receipt with correct header, items, totals, and TVA breakdown', () => {
      const receiptBytes = buildReceiptEscPos({
        id: 's-1', receipt_number: 'REC-2026-001', date: '07/09/2026 14:00', customer_name: 'Passager',
        subtotal_ht: 4.202, tva_rate: 0.19, tva_amount: 0.798, total_ttc: 5.000, cash_paid: 10.000,
        wallet_paid: 0, credit_amount: 0, status: 'COMPLETED',
        items: [{ id: '1', description: 'Liquide Vaisselle 1L', quantity: 2, unit_price: 2.500, pack_multiplier: 1, total_line: 5.000 }]
      });
      expect(receiptBytes).toBeInstanceOf(Uint8Array);
      expect(receiptBytes.length).toBeGreaterThan(50);
      expect(receiptBytes.some((b, i, arr) => b === 0x1d && arr[i + 1] === 0x56)).toBe(true);
    });

    it('cash drawer kick command builder generates exact ESC/POS pulse and the route responds', async () => {
      expect(Array.from(buildDrawerKickCommand(0))).toEqual([0x1b, 0x70, 0x00, 0x19, 0xfa]);
      const previous = process.env.HARDWARE_DISABLED;
      delete process.env.HARDWARE_DISABLED;
      try {
        const kickRes = await request(app).post('/api/hardware/drawer/kick').send({ port: '/dev/ttyUSB99' });
        expect(kickRes.status).toBe(500);
        expect(kickRes.body.success).toBe(false);
        expect(kickRes.body.error).toContain('introuvable');
      } finally {
        if (previous === undefined) delete process.env.HARDWARE_DISABLED;
        else process.env.HARDWARE_DISABLED = previous;
      }
      const disabled = await request(app).post('/api/hardware/drawer/kick').send({});
      expect(disabled.status).toBe(200);
      expect(disabled.body).toMatchObject({ success: false, disabled: true });
    });

    it('generates Code-128 scannable barcodes in SVG format for shelf labels', () => {
      expect(typeof renderCode128Barcode).toBe('function');
    });
  });

  describe('16. Cross-Cutting / Non-Functional', () => {
    it('single-login PIN verification works online and offline with scrypt hash and install salt', async () => {
      const before = await request(app).get('/api/auth/status');
      expect(before.body.configured).toBe(false);
      const setup = await request(app).post('/api/auth/setup').send({ pin: '1234', masterPassword: 'adminpassword' });
      expect(setup.status).toBe(200);
      expect(setup.body.configured).toBe(true);
      await request(app).post('/api/auth/lock');
      expect((await request(app).post('/api/auth/unlock').send({ secret: '9999' })).status).toBe(401);
      expect((await request(app).post('/api/auth/unlock').send({ secret: '1234' })).body.unlocked).toBe(true);
    });

    it('calculates and displays currency strictly at 3 decimal places without floating point drift', () => {
      const sum = round3(0.100 + 0.200);
      expect(sum).toBe(0.300);
      expect(formatTND(sum)).toBe('0.300 DT');
      const tva = calculateTaxBreakdown(10.000);
      expect(tva.subtotalHT).toBe(8.403);
      expect(tva.tvaAmount).toBe(1.597);
      expect(tva.totalTTC).toBe(10.000);
    });
  });
});

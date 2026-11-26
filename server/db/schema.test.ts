import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database, { Database as DatabaseType } from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

describe('SQLite Database Schema & Integrity', () => {
  let db: DatabaseType;

  beforeEach(() => {
    db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    const schemaSql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
    db.exec(schemaSql);
  });

  afterEach(() => {
    db.close();
  });

  it('creates all expected core tables', () => {
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
      .all()
      .map((row: any) => row.name);

    const expectedTables = [
      'settings',
      'products',
      'skus',
      'product_options',
      'option_values',
      'sku_option_values',
      'sku_uoms',
      'barcodes',
      'product_identifiers',
      'price_update_batches',
      'sku_price_history',
      'stock_locations',
      'lots',
      'stock_moves',
      'stock_levels',
      'bundle_items',
      'boms',
      'bom_lines',
      'production_orders',
      'customers',
      'customer_debt_tickets',
      'customer_payments',
      'customer_payment_allocations',
      'customer_wallet_transactions',
      'suppliers',
      'purchases',
      'purchase_items',
      'supplier_debt_tickets',
      'supplier_payments',
      'supplier_payment_allocations',
      'container_types',
      'customer_container_loans',
      'container_transactions',
      'register_sessions',
      'register_cash_movements',
      'register_session_adjustments',
      'sales',
      'sale_items',
      'refunds',
      'refund_items',
      'inventory_adjustments',
      'general_expenses',
      'processed_requests'
    ];

    for (const expected of expectedTables) {
      expect(tables).toContain(expected);
    }
  });

  it('enforces foreign key constraints', () => {
    // Attempting to insert a SKU with a non-existent product must fail
    expect(() => {
      db.prepare(`
        INSERT INTO skus (id, product_id, code, name, created_at, updated_at)
        VALUES ('s1', 'non-existent-product', 'SKU-1', 'Test SKU', '2026-09-07', '2026-09-07')
      `).run();
    }).toThrow();
  });

  it('verifies supplier debt ledger schema exists and works', () => {
    // Insert a supplier
    db.prepare(`
      INSERT INTO suppliers (id, name, created_at, updated_at)
      VALUES ('sup-1', 'Chemical Corp', '2026-09-07', '2026-09-07')
    `).run();

    // Insert a credit purchase
    db.prepare(`
      INSERT INTO purchases (id, purchase_number, supplier_id, date, total_amount, payment_status, created_at)
      VALUES ('po-1', 'PO-001', 'sup-1', '2026-09-07', 500.000, 'CREDIT', '2026-09-07')
    `).run();

    // Insert supplier debt ticket
    db.prepare(`
      INSERT INTO supplier_debt_tickets (id, ticket_number, supplier_id, purchase_id, date, total_amount, remaining_amount, status, created_at, updated_at)
      VALUES ('sdt-1', 'STKT-001', 'sup-1', 'po-1', '2026-09-07', 500.000, 500.000, 'UNPAID', '2026-09-07', '2026-09-07')
    `).run();

    const ticket: any = db.prepare('SELECT * FROM supplier_debt_tickets WHERE id = ?').get('sdt-1');
    expect(ticket.supplier_id).toBe('sup-1');
    expect(ticket.remaining_amount).toBe(500.000);
    expect(ticket.status).toBe('UNPAID');
  });

  it('verifies refund and refund_items schema support partial refunds', () => {
    // Insert dummy sale with line item
    db.prepare(`
      INSERT INTO sales (id, receipt_number, date, subtotal_ht, tva_rate, tva_amount, total_ttc, status, created_at)
      VALUES ('sale-1', 'REC-001', '2026-09-07', 84.034, 0.19, 15.966, 100.000, 'COMPLETED', '2026-09-07')
    `).run();

    db.prepare(`
      INSERT INTO sale_items (id, sale_id, is_quick_add, quantity, quantity_refunded, base_stock_deducted, unit_price, line_total)
      VALUES ('item-1', 'sale-1', 1, 5, 0, 5, 20.000, 100.000)
    `).run();

    // Insert a partial refund of 2 units
    db.prepare(`
      INSERT INTO refunds (id, refund_number, sale_id, date, total_refunded, cash_refunded, created_at)
      VALUES ('ref-1', 'REF-001', 'sale-1', '2026-09-07', 40.000, 40.000, '2026-09-07')
    `).run();

    db.prepare(`
      INSERT INTO refund_items (id, refund_id, sale_item_id, quantity_refunded, amount_refunded)
      VALUES ('ref-item-1', 'ref-1', 'item-1', 2, 40.000)
    `).run();

    // Update sale_items quantity_refunded and sale status to PARTIALLY_REFUNDED
    db.prepare(`
      UPDATE sale_items SET quantity_refunded = 2 WHERE id = 'item-1'
    `).run();

    db.prepare(`
      UPDATE sales SET status = 'PARTIALLY_REFUNDED' WHERE id = 'sale-1'
    `).run();

    const sale: any = db.prepare('SELECT * FROM sales WHERE id = ?').get('sale-1');
    expect(sale.status).toBe('PARTIALLY_REFUNDED');

    const item: any = db.prepare('SELECT * FROM sale_items WHERE id = ?').get('item-1');
    expect(item.quantity_refunded).toBe(2);
  });

  describe('C1: Table CHECK Constraints', () => {
    it('enforces customers.wallet_balance >= 0', () => {
      expect(() => {
        db.prepare(`
          INSERT INTO customers (id, name, type, wallet_balance, created_at, updated_at)
          VALUES ('c-neg', 'Negative Wallet', 'RETAIL', -5.000, '2026-09-07', '2026-09-07')
        `).run();
      }).toThrow(/CHECK constraint failed/);

      // Positive and zero succeed
      db.prepare(`
        INSERT INTO customers (id, name, type, wallet_balance, created_at, updated_at)
        VALUES ('c-zero', 'Zero Wallet', 'RETAIL', 0, '2026-09-07', '2026-09-07')
      `).run();
      const c: any = db.prepare('SELECT wallet_balance FROM customers WHERE id = ?').get('c-zero');
      expect(c.wallet_balance).toBe(0);
    });

    it('enforces customer_debt_tickets remaining_amount >= 0', () => {
      db.prepare(`
        INSERT INTO customers (id, name, type, wallet_balance, created_at, updated_at)
        VALUES ('c-debt', 'Debt Cust', 'RETAIL', 0, '2026-09-07', '2026-09-07')
      `).run();

      expect(() => {
        db.prepare(`
          INSERT INTO customer_debt_tickets (id, ticket_number, customer_id, date, total_amount, remaining_amount, status, created_at, updated_at)
          VALUES ('cdt-neg', 'TKT-NEG', 'c-debt', '2026-09-07', 100, -10, 'UNPAID', '2026-09-07', '2026-09-07')
        `).run();
      }).toThrow(/CHECK constraint failed/);
    });

    it('enforces supplier_debt_tickets remaining_amount >= 0', () => {
      db.prepare(`
        INSERT INTO suppliers (id, name, created_at, updated_at)
        VALUES ('sup-tst', 'Supplier Test', '2026-09-07', '2026-09-07')
      `).run();

      expect(() => {
        db.prepare(`
          INSERT INTO supplier_debt_tickets (id, ticket_number, supplier_id, date, total_amount, remaining_amount, status, created_at, updated_at)
          VALUES ('sdt-neg', 'STKT-NEG', 'sup-tst', '2026-09-07', 100, -5, 'UNPAID', '2026-09-07', '2026-09-07')
        `).run();
      }).toThrow(/CHECK constraint failed/);
    });

    it('enforces purchase_items SKU consistency', () => {
      db.prepare(`
        INSERT INTO suppliers (id, name, created_at, updated_at)
        VALUES ('sup-pi', 'Supplier PI', '2026-09-07', '2026-09-07')
      `).run();
      db.prepare(`
        INSERT INTO purchases (id, purchase_number, supplier_id, date, total_amount, payment_status, created_at)
        VALUES ('po-pi', 'PO-PI', 'sup-pi', '2026-09-07', 100, 'PAID', '2026-09-07')
      `).run();
      db.prepare(`
        INSERT INTO products (id, name, created_at, updated_at)
        VALUES ('pr-pi', 'Product PI', '2026-09-07', '2026-09-07')
      `).run();
      db.prepare(`
        INSERT INTO skus (id, product_id, code, name, created_at, updated_at)
        VALUES ('sku-pi', 'pr-pi', 'SKU-PI', 'Product PI', '2026-09-07', '2026-09-07')
      `).run();

      expect(() => {
        db.prepare(`
          INSERT INTO purchase_items (id, purchase_id, sku_id, quantity, unit_cost, total_cost)
          VALUES ('pi-bad', 'po-pi', NULL, 10, 5, 50)
        `).run();
      }).toThrow(/NOT NULL constraint failed/);

      db.prepare(`
        INSERT INTO purchase_items (id, purchase_id, sku_id, quantity, unit_cost, total_cost)
        VALUES ('pi-good', 'po-pi', 'sku-pi', 10, 5, 50)
      `).run();
      const pi: any = db.prepare('SELECT * FROM purchase_items WHERE id = ?').get('pi-good');
      expect(pi.sku_id).toBe('sku-pi');
    });

    it('enforces sale_items is_quick_add or sku_id requirement', () => {
      db.prepare(`
        INSERT INTO sales (id, receipt_number, date, subtotal_ht, tva_rate, tva_amount, total_ttc, status, created_at)
        VALUES ('s-chk', 'REC-CHK', '2026-09-07', 10, 0.19, 1.9, 11.9, 'COMPLETED', '2026-09-07')
      `).run();
      db.prepare(`
        INSERT INTO products (id, name, created_at, updated_at)
        VALUES ('pr-si', 'Sale item product', '2026-09-07', '2026-09-07')
      `).run();
      db.prepare(`
        INSERT INTO skus (id, product_id, code, name, created_at, updated_at)
        VALUES ('sku-si', 'pr-si', 'SKU-SI', 'Sale item product', '2026-09-07', '2026-09-07')
      `).run();

      expect(() => {
        db.prepare(`
          INSERT INTO sale_items (id, sale_id, is_quick_add, quantity, base_stock_deducted, unit_price, line_total)
          VALUES ('si-bad', 's-chk', 0, 1, 1, 10, 10)
        `).run();
      }).toThrow(/CHECK constraint failed/);

      db.prepare(`
        INSERT INTO sale_items (id, sale_id, sku_id, is_quick_add, quantity, base_stock_deducted, unit_price, line_total)
        VALUES ('si-sku', 's-chk', 'sku-si', 0, 1, 1, 10, 10)
      `).run();
      db.prepare(`
        INSERT INTO sale_items (id, sale_id, is_quick_add, quick_add_name, quantity, base_stock_deducted, unit_price, line_total)
        VALUES ('si-qa', 's-chk', 1, 'Custom Service', 1, 0, 10, 10)
      `).run();
      const si: any = db.prepare('SELECT * FROM sale_items WHERE id = ?').get('si-qa');
      expect(si.is_quick_add).toBe(1);
    });

    it('enforces inventory_adjustments SKU consistency', () => {
      db.prepare(`
        INSERT INTO products (id, name, created_at, updated_at)
        VALUES ('pr-adj', 'Product Adj', '2026-09-07', '2026-09-07')
      `).run();
      db.prepare(`
        INSERT INTO skus (id, product_id, code, name, created_at, updated_at)
        VALUES ('sku-adj', 'pr-adj', 'SKU-ADJ', 'Product Adj', '2026-09-07', '2026-09-07')
      `).run();

      expect(() => {
        db.prepare(`
          INSERT INTO inventory_adjustments (id, date, quantity_delta, reason, created_at)
          VALUES ('adj-bad', '2026-09-07', 5, 'Audit count', '2026-09-07')
        `).run();
      }).toThrow(/NOT NULL constraint failed/);

      db.prepare(`
        INSERT INTO inventory_adjustments (id, date, sku_id, quantity_delta, reason, created_at)
        VALUES ('adj-good', '2026-09-07', 'sku-adj', 5, 'Audit count', '2026-09-07')
      `).run();
      const adj: any = db.prepare('SELECT * FROM inventory_adjustments WHERE id = ?').get('adj-good');
      expect(adj.sku_id).toBe('sku-adj');
    });

    it('validates the SKU packaging role', () => {
      db.prepare(`
        INSERT INTO products (id, name, created_at, updated_at)
        VALUES ('pr-pkg-role', 'Pkg role', '2026-09-07', '2026-09-07')
      `).run();
      db.prepare(`
        INSERT INTO skus (id, product_id, code, name, packaging_role, created_at, updated_at)
        VALUES ('sku-pkg-role', 'pr-pkg-role', 'SKU-PKG-ROLE', 'Pkg role', 'BOTTLE', '2026-09-07', '2026-09-07')
      `).run();
      expect(() => {
        db.prepare(`
          INSERT INTO skus (id, product_id, code, name, packaging_role, created_at, updated_at)
          VALUES ('sku-pkg-bad', 'pr-pkg-role', 'SKU-PKG-BAD', 'Pkg bad', 'INVALID', '2026-09-07', '2026-09-07')
        `).run();
      }).toThrow(/CHECK constraint failed/);
    });

    it('enforces SKU non-negative prices, cost reference, and threshold', () => {
      db.prepare(`
        INSERT INTO products (id, name, created_at, updated_at)
        VALUES ('pr-chk', 'Product', '2026-09-07', '2026-09-07')
      `).run();

      expect(() => {
        db.prepare(`
          INSERT INTO skus (id, product_id, code, name, retail_price, created_at, updated_at)
          VALUES ('pr-neg-ret', 'pr-chk', 'SKU-NEG-RET', 'P1', -5, '2026-09-07', '2026-09-07')
        `).run();
      }).toThrow(/CHECK constraint failed/);

      expect(() => {
        db.prepare(`
          INSERT INTO skus (id, product_id, code, name, wholesale_price, created_at, updated_at)
          VALUES ('pr-neg-who', 'pr-chk', 'SKU-NEG-WHO', 'P2', -5, '2026-09-07', '2026-09-07')
        `).run();
      }).toThrow(/CHECK constraint failed/);

      expect(() => {
        db.prepare(`
          INSERT INTO skus (id, product_id, code, name, cost_reference, created_at, updated_at)
          VALUES ('pr-neg-cost', 'pr-chk', 'SKU-NEG-COST', 'P3', -5, '2026-09-07', '2026-09-07')
        `).run();
      }).toThrow(/CHECK constraint failed/);

      expect(() => {
        db.prepare(`
          INSERT INTO skus (id, product_id, code, name, min_stock, created_at, updated_at)
          VALUES ('pr-neg-thresh', 'pr-chk', 'SKU-NEG-MIN', 'P4', -1, '2026-09-07', '2026-09-07')
        `).run();
      }).toThrow(/CHECK constraint failed/);
    });

    it('defaults SKU stock policy to ALLOW_NEGATIVE and rejects unknown policies', () => {
      db.prepare(`
        INSERT INTO products (id, name, created_at, updated_at)
        VALUES ('pr-policy', 'Default policy', '2026-09-07', '2026-09-07')
      `).run();
      const inserted: any = db.prepare(`
        INSERT INTO skus (id, product_id, code, name, created_at, updated_at)
        VALUES ('sku-policy-default', 'pr-policy', 'SKU-POLICY-DEFAULT', 'Default policy', '2026-09-07', '2026-09-07')
        RETURNING stock_policy
      `).get();
      expect(inserted.stock_policy).toBe('ALLOW_NEGATIVE');

      expect(() => {
        db.prepare(`
          INSERT INTO skus (id, product_id, code, name, stock_policy, created_at, updated_at)
          VALUES ('sku-policy-bad', 'pr-policy', 'SKU-POLICY-BAD', 'Bad policy', 'WHATEVER', '2026-09-07', '2026-09-07')
        `).run();
      }).toThrow(/CHECK constraint failed/);
    });

    it('enforces customer and supplier payments amount > 0', () => {
      db.prepare(`
        INSERT INTO customers (id, name, type, created_at, updated_at)
        VALUES ('c-pay', 'Customer', 'RETAIL', '2026-09-07', '2026-09-07')
      `).run();
      db.prepare(`
        INSERT INTO suppliers (id, name, created_at, updated_at)
        VALUES ('s-pay', 'Supplier', '2026-09-07', '2026-09-07')
      `).run();

      expect(() => {
        db.prepare(`
          INSERT INTO customer_payments (id, customer_id, date, amount, payment_method, created_at)
          VALUES ('cp-zero', 'c-pay', '2026-09-07', 0, 'Cash', '2026-09-07')
        `).run();
      }).toThrow(/CHECK constraint failed/);

      expect(() => {
        db.prepare(`
          INSERT INTO supplier_payments (id, supplier_id, date, amount, payment_method, created_at)
          VALUES ('sp-neg', 's-pay', '2026-09-07', -10, 'Cash', '2026-09-07')
        `).run();
      }).toThrow(/CHECK constraint failed/);
    });

    it('enforces register sessions opening_cash >= 0 and movements amount > 0', () => {
      expect(() => {
        db.prepare(`
          INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, status)
          VALUES ('rs-neg', 'SES-NEG', 'Counter', '2026-09-07', -50, 'OPEN')
        `).run();
      }).toThrow(/CHECK constraint failed/);

      db.prepare(`
        INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, status)
        VALUES ('rs-ok', 'SES-OK', 'Counter', '2026-09-07', 0, 'OPEN')
      `).run();

      expect(() => {
        db.prepare(`
          INSERT INTO register_cash_movements (id, session_id, date, type, amount, reason, created_at)
          VALUES ('rcm-zero', 'rs-ok', '2026-09-07', 'CASH_IN', 0, 'Zero move', '2026-09-07')
        `).run();
      }).toThrow(/CHECK constraint failed/);
    });

    it('enforces purchases total_amount >= 0 and items quantity > 0, unit_cost >= 0, total_cost >= 0', () => {
      db.prepare(`
        INSERT INTO suppliers (id, name, created_at, updated_at)
        VALUES ('s-po-chk', 'Supplier PO', '2026-09-07', '2026-09-07')
      `).run();
      db.prepare(`
        INSERT INTO products (id, name, created_at, updated_at)
        VALUES ('pr-po-chk', 'Product PO', '2026-09-07', '2026-09-07')
      `).run();
      db.prepare(`
        INSERT INTO skus (id, product_id, code, name, created_at, updated_at)
        VALUES ('sku-po-chk', 'pr-po-chk', 'SKU-PO-CHK', 'Product PO', '2026-09-07', '2026-09-07')
      `).run();

      expect(() => {
        db.prepare(`
          INSERT INTO purchases (id, purchase_number, supplier_id, date, total_amount, payment_status, created_at)
          VALUES ('po-neg', 'PO-NEG', 's-po-chk', '2026-09-07', -1, 'PAID', '2026-09-07')
        `).run();
      }).toThrow(/CHECK constraint failed/);

      db.prepare(`
        INSERT INTO purchases (id, purchase_number, supplier_id, date, total_amount, payment_status, created_at)
        VALUES ('po-ok', 'PO-OK', 's-po-chk', '2026-09-07', 100, 'PAID', '2026-09-07')
      `).run();

      expect(() => {
        db.prepare(`
          INSERT INTO purchase_items (id, purchase_id, sku_id, quantity, unit_cost, total_cost)
          VALUES ('pi-neg-q', 'po-ok', 'sku-po-chk', 0, 10, 0)
        `).run();
      }).toThrow(/CHECK constraint failed/);

      expect(() => {
        db.prepare(`
          INSERT INTO purchase_items (id, purchase_id, sku_id, quantity, unit_cost, total_cost)
          VALUES ('pi-neg-c', 'po-ok', 'sku-po-chk', 1, -1, -1)
        `).run();
      }).toThrow(/CHECK constraint failed/);
    });

    it('enforces production_orders qty_planned > 0 and a valid status', () => {
      db.prepare(`
        INSERT INTO products (id, name, created_at, updated_at)
        VALUES ('pr-pb', 'Product', '2026-09-07', '2026-09-07')
      `).run();
      db.prepare(`
        INSERT INTO skus (id, product_id, code, name, created_at, updated_at)
        VALUES ('sku-pb', 'pr-pb', 'SKU-PB', 'Product', '2026-09-07', '2026-09-07')
      `).run();
      db.prepare(`
        INSERT INTO boms (id, output_sku_id, output_qty, version, active, created_at, updated_at)
        VALUES ('bom-pb', 'sku-pb', 10, 1, 1, '2026-09-07', '2026-09-07')
      `).run();

      expect(() => {
        db.prepare(`
          INSERT INTO production_orders (id, bom_id, output_sku_id, qty_planned, created_at, updated_at)
          VALUES ('po-zero', 'bom-pb', 'sku-pb', 0, '2026-09-07', '2026-09-07')
        `).run();
      }).toThrow(/CHECK constraint failed/);

      expect(() => {
        db.prepare(`
          INSERT INTO production_orders (id, bom_id, output_sku_id, qty_planned, status, created_at, updated_at)
          VALUES ('po-bad-status', 'bom-pb', 'sku-pb', 1, 'WHATEVER', '2026-09-07', '2026-09-07')
        `).run();
      }).toThrow(/CHECK constraint failed/);
    });

    it('supports SKU variant labels, BOM lines and production orders', () => {
      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
        .all()
        .map((row: any) => row.name);
      expect(tables).toContain('boms');
      expect(tables).toContain('bom_lines');
      expect(tables).toContain('production_orders');

      db.prepare(`
        INSERT INTO products (id, name, created_at, updated_at)
        VALUES ('prod-pkg-test', 'Product 1.5L', '2026-09-07', '2026-09-07')
      `).run();
      db.prepare(`
        INSERT INTO skus (id, product_id, code, name, variant_label, base_uom, created_at, updated_at)
        VALUES ('sku-pkg-test', 'prod-pkg-test', 'SKU-15L', 'Product 1.5L', '1.5L', 'L', '2026-09-07', '2026-09-07')
      `).run();
      const sku: any = db.prepare('SELECT variant_label, base_uom FROM skus WHERE id = ?').get('sku-pkg-test');
      expect(sku.variant_label).toBe('1.5L');
      expect(sku.base_uom).toBe('L');

      db.prepare(`
        INSERT INTO boms (id, output_sku_id, output_qty, version, active, created_at, updated_at)
        VALUES ('bom-pkg', 'sku-pkg-test', 1, 1, 1, '2026-09-07', '2026-09-07')
      `).run();
      db.prepare(`
        INSERT INTO bom_lines (id, bom_id, component_sku_id, qty_base, loss_pct)
        VALUES ('bom-line-1', 'bom-pkg', 'sku-pkg-test', 1.0, 0)
      `).run();

      const line: any = db.prepare('SELECT * FROM bom_lines WHERE id = ?').get('bom-line-1');
      expect(line.qty_base).toBe(1.0);

      expect(() => {
        db.prepare(`
          INSERT INTO bom_lines (id, bom_id, component_sku_id, qty_base, loss_pct)
          VALUES ('bom-line-2', 'bom-pkg', 'sku-pkg-test', 2.0, 0)
        `).run();
      }).toThrow(/UNIQUE constraint failed/);

      expect(() => {
        db.prepare(`
          INSERT INTO bom_lines (id, bom_id, component_sku_id, qty_base, loss_pct)
          VALUES ('bom-line-zero', 'bom-pkg', 'sku-pkg-test', 0, 0)
        `).run();
      }).toThrow(/CHECK constraint failed/);
    });
  });
});

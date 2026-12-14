import Database, { Database as DatabaseType } from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { verifyPinHash } from '../services/cashierPin.js';
import { migrateRoleConstraints, migrateStockLocationTypes } from './migrations.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let dbInstance: DatabaseType | null = null;

export function getDb(customPath?: string): DatabaseType {
  if (dbInstance && !customPath) {
    return dbInstance;
  }

  const dbPath = customPath || process.env.DATABASE_PATH || path.join(__dirname, '../../data/erp.sqlite');

  if (dbPath !== ':memory:') {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = new Database(dbPath);

  // Durability/read tuning is per SQLite connection; every getDb() connection
  // sets it explicitly. WAL + synchronous=FULL is the fiscal durability
  // decision (WP9E6): a committed sale/stock/tax row survives power loss.
  // Do not lower synchronous to NORMAL without written owner acceptance.
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = FULL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 10000');
  // 32 MB page cache and a 256 MB read-only mmap window (benchmarked).
  db.pragma('cache_size = -32000');
  db.pragma('mmap_size = 268435456');

  // Auto-migrate columns for existing databases before executing schemaSql (which may create indexes on them)
  const ensureColumn = (table: string, column: string, def: string) => {
    try {
      const cols: any[] = db.prepare(`PRAGMA table_info(${table})`).all();
      if (cols.length > 0 && !cols.some(c => c.name === column)) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`);
      }
    } catch {
      // Ignore if table doesn't exist
    }
  };
  ensureColumn('commercial_paper', 'debt_ticket_id', 'TEXT REFERENCES customer_debt_tickets(id) ON DELETE SET NULL');
  ensureColumn('tax_profile_components', 'effective_from', 'TEXT');
  ensureColumn('skus', 'allow_decimal_qty', 'INTEGER');
  ensureColumn('sku_uoms', 'allow_decimal_qty', 'INTEGER');
  ensureColumn('production_orders', 'input_cost', 'REAL');
  ensureColumn('production_orders', 'input_cost_source', 'TEXT');
  ensureColumn('production_orders', 'input_cost_details', 'TEXT');
  ensureColumn('production_orders', 'reversed_at', 'TEXT');
  ensureColumn('production_orders', 'reversed_by', 'TEXT');
  ensureColumn('production_orders', 'location_id', 'TEXT');
  ensureColumn('tax_profile_components', 'effective_to', 'TEXT');
  ensureColumn('inventory_adjustments', 'reversal_of_id', 'TEXT REFERENCES inventory_adjustments(id)');
  ensureColumn('inventory_adjustments', 'reversed_at', 'TEXT');
  ensureColumn('inventory_adjustments', 'reversed_by', 'TEXT');
  ensureColumn('inventory_adjustments', 'reversal_reason', 'TEXT');
  ensureColumn('customers', 'active', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('customers', 'credit_limit', 'REAL DEFAULT NULL');
  ensureColumn('customers', 'matricule_fiscal', 'TEXT');
  ensureColumn('customers', 'email', 'TEXT');
  ensureColumn('customers', 'city', 'TEXT');
  ensureColumn('customers', 'postal_code', 'TEXT');
  ensureColumn('customers', 'country', "TEXT NOT NULL DEFAULT 'TN'");
  ensureColumn('customers', 'public_entity', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('suppliers', 'active', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('suppliers', 'matricule_fiscal', 'TEXT');
  ensureColumn('suppliers', 'email', 'TEXT');
  ensureColumn('suppliers', 'credit_balance', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('container_types', 'active', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('sale_items', 'catalog_unit_price', 'REAL');
  ensureColumn('sale_items', 'overridden', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('register_cash_movements', 'expense_id', 'TEXT REFERENCES general_expenses(id) ON DELETE SET NULL');
  ensureColumn('register_cash_movements', 'source_type', 'TEXT');
  ensureColumn('register_cash_movements', 'source_id', 'TEXT');
  ensureColumn('register_cash_movements', 'cashier_id', 'TEXT');
  ensureColumn('register_cash_movements', 'approval_grant_id', 'TEXT');
  ensureColumn('customer_payments', 'channel', "TEXT NOT NULL DEFAULT 'BACKOFFICE'");
  ensureColumn('customer_wallet_transactions', 'reference', 'TEXT');
  ensureColumn('customer_payments', 'verification_reference', 'TEXT');
  ensureColumn('commercial_paper', 'verification_reference', 'TEXT');
  ensureColumn('customer_payments', 'register_session_id', 'TEXT REFERENCES register_sessions(id)');
  ensureColumn('customer_payments', 'cash_movement_id', 'TEXT');
  ensureColumn('customer_wallet_transactions', 'payment_method', 'TEXT');
  ensureColumn('customer_wallet_transactions', 'channel', "TEXT NOT NULL DEFAULT 'BACKOFFICE'");
  ensureColumn('customer_wallet_transactions', 'register_session_id', 'TEXT REFERENCES register_sessions(id)');
  ensureColumn('customer_wallet_transactions', 'cash_movement_id', 'TEXT');
  ensureColumn('products', 'size_volume', 'REAL');
  ensureColumn('products', 'isbn', 'TEXT');
  ensureColumn('products', 'author', 'TEXT');
  ensureColumn('products', 'publisher', 'TEXT');
  ensureColumn('products', 'is_service', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('products', 'stock_policy', "TEXT NOT NULL DEFAULT 'ALLOW_NEGATIVE'");
  ensureColumn('sales', 'check_paid', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('sales', 'card_paid', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('sales', 'check_number', 'TEXT');
  ensureColumn('sales', 'check_bank', 'TEXT');
  ensureColumn('sales', 'card_reference', 'TEXT');
  ensureColumn('sales', 'cashier_id', 'TEXT');
  ensureColumn('sales', 'cashier_name', 'TEXT');
  ensureColumn('sales', 'approved_by', 'TEXT');
  ensureColumn('sales', 'approval_id', 'TEXT');
  ensureColumn('sales', 'client_request_id', 'TEXT');
  ensureColumn('sales', 'device_id', 'TEXT');
  ensureColumn('sales', 'traite_paid', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('sales', 'transfer_paid', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('sales', 'traite_number', 'TEXT');
  ensureColumn('sales', 'traite_bank', 'TEXT');
  ensureColumn('sales', 'traite_due_date', 'TEXT');
  ensureColumn('sales', 'transfer_reference', 'TEXT');
  ensureColumn('sales', 'transfer_bank', 'TEXT');
  ensureColumn('sales', 'transfer_status', "TEXT NOT NULL DEFAULT 'EN_ATTENTE'");
  ensureColumn('purchases', 'payment_method', "TEXT NOT NULL DEFAULT 'ESPECES'");
  ensureColumn('purchases', 'has_invoice', 'INTEGER NOT NULL DEFAULT 1 CHECK (has_invoice IN (0, 1))');
  ensureColumn('purchase_returns', 'is_fiscal', 'INTEGER NOT NULL DEFAULT 1 CHECK (is_fiscal IN (0, 1))');
  ensureColumn('stock_moves', 'stock_origin', "TEXT NOT NULL DEFAULT 'INVOICE' CHECK (stock_origin IN ('INVOICE', 'NO_INVOICE'))");
  ensureColumn('stock_changes', 'origin', "TEXT NOT NULL DEFAULT 'INVOICE' CHECK (origin IN ('INVOICE', 'NO_INVOICE'))");
  ensureColumn('sale_items', 'invoice_qty', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('sale_items', 'libre_qty', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('sale_items', 'invoiced_qty', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('sale_items', 'invoice_qty_returned', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('sale_items', 'invoiced_qty_returned', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('sale_items', 'invoice_qty_base', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('sale_items', 'libre_qty_base', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('inventory_adjustments', 'stock_origin', "TEXT NOT NULL DEFAULT 'INVOICE' CHECK (stock_origin IN ('INVOICE', 'NO_INVOICE'))");
  ensureColumn('refunds', 'fiscal_refunded_ht', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('refunds', 'fiscal_refunded_tva', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('refunds', 'fiscal_refunded_fodec', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('refunds', 'fiscal_vat_retention_reversed', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('refund_items', 'invoiced_qty', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('refund_items', 'invoice_origin_qty', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('refund_items', 'restock', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('refund_items', 'restock_reason', 'TEXT');
  ensureColumn('credit_notes', 'fiscal_invoice_id', 'TEXT REFERENCES fiscal_invoices(id) ON DELETE SET NULL');
  ensureColumn('purchases', 'check_paid', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('purchases', 'traite_paid', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('purchases', 'transfer_paid', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('purchases', 'check_number', 'TEXT');
  ensureColumn('purchases', 'check_bank', 'TEXT');
  ensureColumn('purchases', 'traite_number', 'TEXT');
  ensureColumn('purchases', 'traite_bank', 'TEXT');
  ensureColumn('purchases', 'traite_due_date', 'TEXT');
  ensureColumn('purchases', 'transfer_reference', 'TEXT');
  ensureColumn('purchases', 'transfer_bank', 'TEXT');
  ensureColumn('products', 'image_url', 'TEXT');
  ensureColumn('client_orders', 'expected_delivery_date', 'TEXT');
  ensureColumn('client_orders', 'partially_delivered', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('client_orders', 'delivery_refused', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('products', 'category', 'TEXT');
  ensureColumn('products', 'type', "TEXT NOT NULL DEFAULT 'RESALE'");
  ensureColumn('cashiers', 'shift_start_time', 'TEXT');
  ensureColumn('cashiers', 'shift_end_time', 'TEXT');
  ensureColumn('cashiers', 'auto_shift', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('sales', 'cash_rounding_amount', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('sales', 'cash_rounding_mode', "TEXT NOT NULL DEFAULT 'NONE'");
  ensureColumn('refunds', 'cash_rounding_amount', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('sale_items', 'lot_id', 'TEXT REFERENCES lots(id) ON DELETE SET NULL');
  ensureColumn('sale_items', 'serial_id', 'TEXT REFERENCES serials(id) ON DELETE SET NULL');
  ensureColumn('purchase_items', 'lot_id', 'TEXT REFERENCES lots(id) ON DELETE SET NULL');
  ensureColumn('serials', 'purchase_item_id', 'TEXT REFERENCES purchase_items(id) ON DELETE SET NULL');
  ensureColumn('sales', 'promotion_code', 'TEXT');
  ensureColumn('sales', 'promotion_discount', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('sales', 'promotion_snapshot_json', 'TEXT');
  ensureColumn('sales', 'exchange_refund_id', 'TEXT');
  ensureColumn('sales', 'location_id', "TEXT NOT NULL DEFAULT 'loc-main'");
  ensureColumn('sales', 'loyalty_points_redeemed', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('sales', 'loyalty_discount', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('sales', 'loyalty_points_earned', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('refunds', 'loyalty_points_reversed', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('refunds', 'exchange_sale_id', 'TEXT');
  ensureColumn('skus', 'track_serials', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('skus', 'warranty_months', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('inventory_adjustments', 'reason_code', "TEXT NOT NULL DEFAULT 'OTHER'");
  ensureColumn('approval_grants', 'reason_code', 'TEXT');
  ensureColumn('audit_log', 'device_id', 'TEXT');
  ensureColumn('audit_log', 'counter_name', 'TEXT');
  ensureColumn('audit_log', 'register_session_id', 'TEXT');
  ensureColumn('audit_log', 'severity', "TEXT NOT NULL DEFAULT 'INFO'");
  ensureColumn('audit_log', 'exception_type', 'TEXT');

  // Execute schema initialization
  const schemaPath = path.join(__dirname, 'schema.sql');
  const schemaSql = fs.readFileSync(schemaPath, 'utf8');
  db.exec(schemaSql);

  // MANAGER is a wider CHECK on cashiers/auth_sessions. Fresh databases get it
  // from schema.sql; older databases are rebuilt once, before any session or
  // cashier write can reach the new role.
  migrateRoleConstraints(db, schemaSql);
  migrateStockLocationTypes(db, schemaSql);

  // Fiscal origin rollout (stock facturé / stock libre). Pre-existing stock is
  // document-backed by definition (the historical flow required a supplier
  // invoice), so the one-time backfill puts it in the INVOICE pool. The insert is
  // idempotent and never rewrites an existing split.
  try {
    db.prepare(`
      INSERT OR IGNORE INTO stock_origin_levels
        (sku_id, location_id, lot_id, origin, qty, value, last_move_id)
      SELECT sku_id, location_id, lot_id, 'INVOICE', qty, value, last_move_id
      FROM stock_levels
    `).run();
    db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('fiscal_origin_mode', 'LEGACY')").run();
    db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('comptoir_stock_priority', 'LIBRE')").run();
    db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('deferred_invoice_timbre', '1')").run();
    db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('deferred_invoice_require_customer', '0')").run();
    db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('comptoir_vat_treatment', 'DEFERRED')").run();
  } catch (err) {
    console.error('[db] Failed to initialise the fiscal-origin backfill:', err);
  }
  // Existing databases predate the tax profile links. These run after schema
  // execution because the referenced tax_profiles table must exist first.
  ensureColumn('products', 'tax_profile_id', 'TEXT REFERENCES tax_profiles(id) ON DELETE SET NULL');
  ensureColumn('products', 'purchase_tax_profile_id', 'TEXT REFERENCES tax_profiles(id) ON DELETE SET NULL');
  ensureColumn('suppliers', 'default_purchase_tax_profile_id', 'TEXT REFERENCES tax_profiles(id) ON DELETE SET NULL');
  ensureColumn('suppliers', 'beneficiary_category', "TEXT CHECK (beneficiary_category IN ('PP', 'PM'))");
  ensureColumn('suppliers', 'beneficiary_id_type', "TEXT CHECK (beneficiary_id_type IN ('MF', 'CIN', 'PASSPORT', 'RESIDENCE', 'OTHER'))");
  ensureColumn('suppliers', 'beneficiary_resident', 'INTEGER NOT NULL DEFAULT 1 CHECK (beneficiary_resident IN (0, 1))');
  ensureColumn('suppliers', 'beneficiary_country', 'TEXT');
  ensureColumn('suppliers', 'beneficiary_activity', 'TEXT');
  ensureColumn('suppliers', 'beneficiary_phone', 'TEXT');
  ensureColumn('suppliers', 'beneficiary_birth_date', 'TEXT');
  ensureColumn('suppliers', 'default_tej_operation_code', 'TEXT');
  ensureColumn('purchase_items', 'tax_profile_id', 'TEXT REFERENCES tax_profiles(id) ON DELETE SET NULL');
  ensureColumn('refunds', 'fiscal_invoice_id', 'TEXT REFERENCES fiscal_invoices(id) ON DELETE SET NULL');
  ensureColumn('credit_notes', 'fiscal_invoice_id', 'TEXT REFERENCES fiscal_invoices(id) ON DELETE SET NULL');
  ensureColumn('purchases', 'supplier_invoice_number', 'TEXT');
  ensureColumn('purchases', 'payment_date', 'TEXT');
  ensureColumn('withholding_certificates', 'purchase_id', 'TEXT REFERENCES purchases(id) ON DELETE SET NULL');
  try {
    db.exec('CREATE INDEX IF NOT EXISTS idx_withholding_purchase ON withholding_certificates(purchase_id)');
  } catch {
    // The table may not exist during a partial upgrade; the next boot retries.
  }
  ensureColumn('sales', 'tax_breakdown_json', 'TEXT');
  ensureColumn('sales', 'fodec_amount', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('sales', 'timbre_amount', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('sales', 'document_type', "TEXT NOT NULL DEFAULT 'TICKET'");
  ensureColumn('sales', 'is_export', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('sales', 'export_reference', 'TEXT');
  ensureColumn('sales', 'vat_retention_paid', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('sales', 'vat_retention_base', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('sales', 'vat_retention_rate', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('sales', 'vat_retention_override', "TEXT NOT NULL DEFAULT 'AUTO'");
  ensureColumn('sales', 'customer_city_snapshot', 'TEXT');
  ensureColumn('sales', 'customer_postal_code_snapshot', 'TEXT');
  ensureColumn('sales', 'customer_country_snapshot', 'TEXT');
  ensureColumn('sales', 'customer_public_entity_snapshot', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('sales', 'shop_city_snapshot', 'TEXT');
  ensureColumn('sales', 'shop_postal_code_snapshot', 'TEXT');
  ensureColumn('sales', 'shop_country_snapshot', 'TEXT');
  ensureColumn('sales', 'shop_rib_snapshot', 'TEXT');
  ensureColumn('sale_items', 'fodec_amount', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('sale_items', 'tva_amount', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('refunds', 'refunded_fodec', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('refunds', 'vat_retention_reversed', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('credit_notes', 'fodec_amount', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('credit_notes', 'vat_retention_reversed', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('credit_notes', 'customer_city', 'TEXT');
  ensureColumn('credit_notes', 'customer_postal_code', 'TEXT');
  ensureColumn('credit_notes', 'customer_country', 'TEXT');
  ensureColumn('credit_notes', 'customer_public_entity', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('credit_notes', 'shop_city', 'TEXT');
  ensureColumn('credit_notes', 'shop_postal_code', 'TEXT');
  ensureColumn('credit_notes', 'shop_country', 'TEXT');
  ensureColumn('credit_notes', 'shop_rib', 'TEXT');
  ensureColumn('inventory_adjustments', 'sku_id', 'TEXT REFERENCES skus(id) ON DELETE SET NULL');
  ensureColumn('skus', 'packaging_role', 'TEXT');
  ensureColumn('skus', 'container_type_id', 'TEXT REFERENCES container_types(id) ON DELETE SET NULL');
  ensureColumn('sale_items', 'sku_id', 'TEXT');
  ensureColumn('sale_items', 'uom_id', 'TEXT');
  ensureColumn('sale_items', 'qty_entered', 'REAL');
  ensureColumn('sale_items', 'qty_base', 'REAL');
  ensureColumn('sale_items', 'sku_code_snapshot', 'TEXT');
  ensureColumn('sale_items', 'variant_label_snapshot', 'TEXT');
  ensureColumn('purchase_items', 'sku_id', 'TEXT');
  ensureColumn('purchase_items', 'uom_id', 'TEXT');
  ensureColumn('purchase_items', 'qty_entered', 'REAL');
  ensureColumn('purchase_items', 'qty_base', 'REAL');
  try {
    db.exec('CREATE INDEX IF NOT EXISTS idx_sale_items_sku ON sale_items(sku_id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_purchase_items_sku ON purchase_items(sku_id)');
  } catch {
    // A very old partial schema can be repaired by the next reset.
  }
  ensureColumn('sales', 'late_offline', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('refunds', 'created_by_cashier_id', 'TEXT');
  ensureColumn('purchases', 'voided_at', 'TEXT');
  ensureColumn('purchases', 'voided_by', 'TEXT');
  ensureColumn('purchases', 'void_reason', 'TEXT');
  ensureColumn('refunds', 'created_by_name', 'TEXT');
  ensureColumn('register_sessions', 'late_close', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('sales', 'customer_name_snapshot', 'TEXT');
  ensureColumn('sales', 'customer_tax_id_snapshot', 'TEXT');
  ensureColumn('sales', 'customer_address_snapshot', 'TEXT');
  ensureColumn('sales', 'customer_phone_snapshot', 'TEXT');
  ensureColumn('sales', 'shop_name_snapshot', 'TEXT');
  ensureColumn('sales', 'shop_subtitle_snapshot', 'TEXT');
  ensureColumn('sales', 'shop_address_snapshot', 'TEXT');
  ensureColumn('sales', 'shop_phone_snapshot', 'TEXT');
  ensureColumn('sales', 'shop_tax_id_snapshot', 'TEXT');
  ensureColumn('sales', 'receipt_legal_mentions_snapshot', 'TEXT');
  ensureColumn('sales', 'invoice_legal_mentions_snapshot', 'TEXT');
  ensureColumn('sales', 'delivery_note_legal_mentions_snapshot', 'TEXT');
  ensureColumn('sales', 'snapshot_source', 'TEXT');
  ensureColumn('sale_items', 'product_name_snapshot', 'TEXT');
  ensureColumn('sale_items', 'size_label_snapshot', 'TEXT');
  ensureColumn('sale_items', 'pack_label_snapshot', 'TEXT');
  ensureColumn('sale_items', 'barcode_snapshot', 'TEXT');
  ensureColumn('sales', 'invoice_number', 'TEXT');
  ensureColumn('sales', 'invoice_issued_at', 'TEXT');
  ensureColumn('sales', 'invoice_status', "TEXT NOT NULL DEFAULT 'NONE'");
  ensureColumn('sales', 'invoice_cancelled_at', 'TEXT');
  ensureColumn('sales', 'invoice_cancelled_by', 'TEXT');
  ensureColumn('sales', 'invoice_cancellation_reason', 'TEXT');
  ensureColumn('credit_notes', 'cancelled_at', 'TEXT');
  ensureColumn('credit_notes', 'cancelled_by', 'TEXT');
  ensureColumn('credit_notes', 'cancellation_reason', 'TEXT');
  ensureColumn('sale_items', 'tax_profile_id', 'TEXT REFERENCES tax_profiles(id) ON DELETE SET NULL');
  ensureColumn('sale_items', 'discount_allocated', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('sale_items', 'net_total', 'REAL');
  ensureColumn('sale_items', 'tax_total', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('sale_items', 'tax_breakdown_json', 'TEXT');
  ensureColumn('refunds', 'refunded_ht', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('refunds', 'refunded_tva', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('refunds', 'tax_breakdown_json', 'TEXT');
  ensureColumn('purchases', 'subtotal_ht', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('purchases', 'tva_amount', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('purchases', 'other_tax_amount', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('purchases', 'tax_amount', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('purchases', 'recoverable_tax_amount', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('purchases', 'non_recoverable_tax_amount', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('purchases', 'tax_profile_id', 'TEXT REFERENCES tax_profiles(id) ON DELETE SET NULL');
  ensureColumn('purchases', 'tax_breakdown_json', 'TEXT');
  ensureColumn('purchase_items', 'subtotal_ht', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('purchase_items', 'tva_amount', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('purchase_items', 'other_tax_amount', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('purchase_items', 'tax_total', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('purchase_items', 'non_recoverable_tax_total', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('purchase_items', 'line_total_ttc', 'REAL');
  ensureColumn('purchase_items', 'tax_breakdown_json', 'TEXT');
  ensureColumn('withholding_certificates', 'tej_operation_code', 'TEXT');
  ensureColumn('withholding_certificates', 'beneficiary_id_type', "TEXT CHECK (beneficiary_id_type IN ('MF', 'CIN', 'PASSPORT', 'RESIDENCE', 'OTHER'))");
  ensureColumn('withholding_certificates', 'beneficiary_category', "TEXT CHECK (beneficiary_category IN ('PP', 'PM'))");
  ensureColumn('withholding_certificates', 'beneficiary_resident', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('withholding_certificates', 'beneficiary_birth_date', 'TEXT');
  ensureColumn('withholding_certificates', 'beneficiary_country', 'TEXT');
  ensureColumn('withholding_certificates', 'beneficiary_activity', 'TEXT');
  ensureColumn('withholding_certificates', 'beneficiary_phone', 'TEXT');
  ensureColumn('withholding_certificates', 'fiscal_year', 'TEXT');
  ensureColumn('withholding_certificates', 'cnpc', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('withholding_certificates', 'p_charge', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('withholding_certificates', 'ht_amount', 'REAL');
  ensureColumn('withholding_certificates', 'vat_rate', 'REAL');
  ensureColumn('withholding_certificates', 'vat_amount', 'REAL');
  ensureColumn('withholding_certificates', 'ttc_amount', 'REAL');
  ensureColumn('withholding_certificates', 'tej_taxes_json', 'TEXT');
  ensureColumn('withholding_certificates', 'tej_status', "TEXT NOT NULL DEFAULT 'DRAFT'");
  ensureColumn('withholding_certificates', 'tej_filed_at', 'TEXT');
  ensureColumn('withholding_certificates', 'tej_file_hash', 'TEXT');
  ensureColumn('withholding_certificates', 'tej_action', "TEXT CHECK (tej_action IN ('ADD', 'MODIFY', 'CANCEL'))");
  ensureColumn('withholding_certificates', 'tej_declaration_id', 'TEXT REFERENCES tej_declarations(id) ON DELETE SET NULL');
  ensureColumn('withholding_certificates', 'tej_accepted_at', 'TEXT');
  try {
    db.exec('CREATE INDEX IF NOT EXISTS idx_withholding_tej_action ON withholding_certificates(tej_action)');
  } catch {
    // Ignore during a partial upgrade.
  }
  try {
    // Existing dev data: derive the pending TEJ action from its lifecycle.
    db.prepare(`
      UPDATE withholding_certificates
      SET tej_action = CASE
        WHEN direction != 'ISSUED' THEN NULL
        WHEN status = 'CANCELLED' THEN NULL
        WHEN tej_status IN ('FILED', 'ACCEPTED') THEN NULL
        WHEN tej_status = 'REJECTED' THEN 'MODIFY'
        ELSE 'ADD'
      END
      WHERE tej_action IS NULL
    `).run();
  } catch {
    // Ignore during a partial upgrade; the next boot retries.
  }
  // Existing databases may have a CHECK constraint that predates the current
  // rate set (0%, 0.5%, 1%, 1.5%, 3%, 5%, 10%, 15%). Rebuild once, preserving rows.
  try {
    const tableRow: any = db.prepare(
      "SELECT sql FROM sqlite_master WHERE type='table' AND name='withholding_certificates'"
    ).get();
    const tableSql = String(tableRow?.sql || '');
    const rateCheck = /rate_percent\s+IN\s*\(([^)]*)\)/i.exec(tableSql);
    const allowedRates = rateCheck
      ? rateCheck[1].split(',').map(value => Number(value.trim())).filter(Number.isFinite)
      : [];
    const needsRateMigration =
      rateCheck !== null &&
      (!allowedRates.includes(0) || !allowedRates.includes(0.5) || !allowedRates.includes(3));
    if (needsRateMigration) {
      const match = schemaSql.match(
        /CREATE TABLE IF NOT EXISTS withholding_certificates \([\s\S]*?\n\);/
      );
      if (match) {
        db.pragma('foreign_keys = OFF');
        try {
          const migrate = db.transaction(() => {
            db.exec('ALTER TABLE withholding_certificates RENAME TO withholding_certificates_rate_old');
            db.exec(match[0]);
            const newCols = (db.prepare('PRAGMA table_info(withholding_certificates)').all() as any[])
              .map(column => column.name);
            const oldCols = new Set(
              (db.prepare('PRAGMA table_info(withholding_certificates_rate_old)').all() as any[])
                .map(column => column.name)
            );
            const shared = newCols.filter(column => oldCols.has(column));
            const list = shared.map(column => `"${column}"`).join(', ');
            db.exec(`INSERT INTO withholding_certificates (${list}) SELECT ${list} FROM withholding_certificates_rate_old`);
            db.exec('DROP TABLE withholding_certificates_rate_old');
          });
          migrate();
        } finally {
          db.pragma('foreign_keys = ON');
        }
        db.exec('CREATE INDEX IF NOT EXISTS idx_withholding_status ON withholding_certificates(status)');
        db.exec('CREATE INDEX IF NOT EXISTS idx_withholding_date ON withholding_certificates(operation_date)');
        db.exec('CREATE INDEX IF NOT EXISTS idx_withholding_tej_action ON withholding_certificates(tej_action)');
      }
    }
  } catch (err) {
    console.error('[db] Failed to migrate the withholding rate check:', err);
  }
  try {
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_invoice_number ON sales(invoice_number) WHERE invoice_number IS NOT NULL');
  } catch (err) {
    console.error('[db] Failed to create invoice number index:', err);
  }

  // Sale split backfill runs after every ensureColumn: an old database may not
  // have `sales.document_type` when the stock-origin block above executes.
  try {
    db.prepare(`
      UPDATE sale_items
      SET invoice_qty = quantity,
          invoice_qty_base = base_stock_deducted
      WHERE invoice_qty = 0 AND libre_qty = 0 AND quantity > 0
    `).run();
    db.prepare(`
      UPDATE sale_items
      SET invoiced_qty = quantity
      WHERE invoiced_qty = 0
        AND sale_id IN (
          SELECT id FROM sales
          WHERE document_type = 'FACTURE' AND invoice_number IS NOT NULL
        )
        AND invoice_qty >= quantity
    `).run();
    db.prepare(`
      UPDATE refunds
      SET fiscal_refunded_ht = refunded_ht,
          fiscal_refunded_fodec = refunded_fodec,
          fiscal_refunded_tva = refunded_tva,
          fiscal_vat_retention_reversed = vat_retention_reversed
      WHERE fiscal_refunded_tva = 0
        AND fiscal_refunded_ht = 0
        AND sale_id IN (SELECT id FROM sales WHERE document_type = 'FACTURE')
    `).run();
    db.prepare(`
      UPDATE refund_items
      SET invoiced_qty = quantity_refunded,
          invoice_origin_qty = quantity_refunded
      WHERE invoiced_qty = 0 AND invoice_origin_qty = 0
        AND refund_id IN (
          SELECT r.id FROM refunds r
          JOIN sales s ON s.id = r.sale_id
          WHERE s.document_type = 'FACTURE'
        )
    `).run();
  } catch (err) {
    console.error('[db] Failed to backfill the sale-line fiscal split:', err);
  }
  seedTaxDefaults(db);

  // A PROCESSING idempotency row can only survive a crash: business writes and
  // the COMPLETED update share one transaction. Clear stale claims at boot.
  try {
    const staleCutoff = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    db.prepare("DELETE FROM processed_requests WHERE status = 'PROCESSING' AND created_at < ?")
      .run(staleCutoff);
  } catch {
    // Ignore if the table is missing during a partial upgrade.
  }

  // Clean up old placeholder settings
  // Supplier invoices must be unique per supplier. Existing databases may
  // already contain duplicates; never block startup, but warn so the operator
  // can clean them before the next attempt.
  try {
    db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_purchases_supplier_invoice
      ON purchases(supplier_id, supplier_invoice_number)
      WHERE supplier_invoice_number IS NOT NULL
    `);
  } catch {
    console.warn('[db] Could not create unique supplier invoice index (duplicate rows exist).');
  }

  cleanupOldSettings(db);
  disableSeededCashiers(db);
  try {
    db.exec('CREATE INDEX IF NOT EXISTS idx_register_movements_expense ON register_cash_movements(expense_id)');
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_register_movement_source
      ON register_cash_movements(source_type, source_id)
      WHERE source_type IS NOT NULL AND source_id IS NOT NULL`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_general_expenses_date ON general_expenses(date)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_customer_payments_date ON customer_payments(date)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_supplier_payments_date ON supplier_payments(date)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_refunds_date ON refunds(date)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_products_isbn ON products(isbn)');
    db.exec(`
      CREATE TABLE IF NOT EXISTS product_bundles (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT,
        price REAL NOT NULL CHECK (price >= 0),
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS product_bundle_items (
        id TEXT PRIMARY KEY,
        bundle_id TEXT NOT NULL REFERENCES product_bundles(id) ON DELETE CASCADE,
        product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
        quantity REAL NOT NULL CHECK (quantity > 0)
      );
      CREATE INDEX IF NOT EXISTS idx_bundle_items_bundle ON product_bundle_items(bundle_id);
    `);
    db.exec(`
      CREATE TABLE IF NOT EXISTS sync_processed (
        client_id TEXT PRIMARY KEY,
        action_type TEXT NOT NULL,
        processed_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS delivery_notes (
        id TEXT PRIMARY KEY,
        sale_id TEXT NOT NULL UNIQUE REFERENCES sales(id) ON DELETE CASCADE,
        number TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_delivery_notes_sale_id ON delivery_notes(sale_id);
      CREATE TABLE IF NOT EXISTS delivery_zones (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        min_order_amount REAL NOT NULL DEFAULT 0.000 CHECK (min_order_amount >= 0),
        delivery_fee REAL NOT NULL DEFAULT 0.000 CHECK (delivery_fee >= 0),
        delivery_days TEXT,
        active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS client_orders (
        id TEXT PRIMARY KEY,
        order_number TEXT UNIQUE NOT NULL,
        source TEXT NOT NULL CHECK (source IN ('RESELLER_PORTAL', 'PUBLIC_WEB', 'MANUAL_ENTRY')),
        customer_id TEXT REFERENCES customers(id) ON DELETE RESTRICT,
        customer_name TEXT NOT NULL,
        customer_phone TEXT NOT NULL,
        delivery_address TEXT NOT NULL,
        delivery_zone_id TEXT NOT NULL REFERENCES delivery_zones(id),
        subtotal_ttc REAL NOT NULL CHECK (subtotal_ttc >= 0),
        delivery_fee REAL NOT NULL DEFAULT 0.000 CHECK (delivery_fee >= 0),
        total_ttc REAL NOT NULL CHECK (total_ttc >= 0),
        payment_preference TEXT NOT NULL CHECK (payment_preference IN ('CASH_ON_DELIVERY', 'CREDIT_ACCOUNT')),
        loan_containers_requested INTEGER NOT NULL DEFAULT 0 CHECK (loan_containers_requested >= 0),
        notes TEXT,
        status TEXT NOT NULL CHECK (status IN ('NEW', 'CONFIRMED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED')),
        cancellation_reason TEXT,
        sale_id TEXT UNIQUE REFERENCES sales(id) ON DELETE SET NULL,
        idempotency_key TEXT UNIQUE NOT NULL,
        access_token TEXT UNIQUE NOT NULL,
        delivered_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS client_order_items (
        id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL REFERENCES client_orders(id) ON DELETE CASCADE,
        sku_id TEXT NOT NULL REFERENCES skus(id),
        uom_id TEXT REFERENCES sku_uoms(id),
        container_type_id TEXT REFERENCES container_types(id),
        ordered_quantity REAL NOT NULL CHECK (ordered_quantity > 0),
        delivered_quantity REAL CHECK (delivered_quantity IS NULL OR delivered_quantity >= 0),
        pack_multiplier INTEGER NOT NULL DEFAULT 1 CHECK (pack_multiplier >= 1),
        unit_price_ttc REAL NOT NULL CHECK (unit_price_ttc >= 0),
        catalog_unit_price_snapshot REAL,
        line_total_ttc REAL NOT NULL CHECK (line_total_ttc >= 0),
        notes TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_client_orders_status ON client_orders(status);
      CREATE INDEX IF NOT EXISTS idx_client_orders_customer ON client_orders(customer_id);
      CREATE INDEX IF NOT EXISTS idx_client_order_items_order ON client_order_items(order_id);
    `);
    ensureColumn('delivery_notes', 'status', "TEXT NOT NULL DEFAULT 'ISSUED'");
    ensureColumn('delivery_notes', 'cancelled_at', 'TEXT');
    ensureColumn('delivery_notes', 'cancelled_by', 'TEXT');
    ensureColumn('delivery_notes', 'cancellation_reason', 'TEXT');
    try {
      db.prepare(`
        UPDATE sales
        SET invoice_status = 'ISSUED'
        WHERE invoice_number IS NOT NULL AND invoice_status = 'NONE'
      `).run();
    } catch {
      // Ignore during a partial upgrade; the next boot retries.
    }
    // One open session per counter, enforced at the DB level so concurrent
    // POST /api/register/open calls cannot both succeed (check-then-insert race).
    // Pre-existing duplicate OPENs (from before the index) are reconciled first:
    // keep the newest per counter, auto-close the rest.
    try {
      const dedupe = db.transaction(() => {
        const dupes: any[] = db.prepare(`
          SELECT id, counter_name FROM register_sessions
          WHERE status = 'OPEN'
          ORDER BY counter_name ASC, opened_at DESC, id DESC
        `).all();
        const seen = new Set<string>();
        const closeOne = db.prepare(`
          UPDATE register_sessions
          SET status = 'CLOSED', closed_at = ?, notes = 'auto-closed duplicate'
          WHERE id = ?
        `);
        const nowIso = new Date().toISOString();
        for (const row of dupes) {
          if (seen.has(row.counter_name)) {
            closeOne.run(nowIso, row.id);
          } else {
            seen.add(row.counter_name);
          }
        }
      });
      dedupe();
    } catch {}
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_one_open_session_per_counter ON register_sessions(counter_name) WHERE status = 'OPEN'");
  } catch {}

  try {
    const now = new Date().toISOString();
    const counterCount: any = db.prepare('SELECT COUNT(*) as count FROM counters').get();
    if (counterCount && counterCount.count === 0) {
      const insertCounter = db.prepare('INSERT OR IGNORE INTO counters (id, name, is_active, created_at) VALUES (?, ?, 1, ?)');
      insertCounter.run('counter-countertop', 'Countertop', now);
      insertCounter.run('counter-mobile', 'Mobile Register', now);
    }
    // Always ensure the dedicated 'Livraison' counter exists idempotently
    db.prepare("INSERT OR IGNORE INTO counters (id, name, is_active, created_at) VALUES ('counter-delivery', 'Livraison', 1, ?)").run(now);
  } catch {
    // Ignore if counters table not yet created
  }

  if (!customPath) {
    dbInstance = db;
  }

  return db;
}

/**
 * First-run tax configuration.
 *
 * Only the legacy 19% sale VAT is created, and it is explicitly DRAFT pending
 * the legal register (B1/B5). FODEC, excise, timbre, withholding and VAT
 * retention values are deliberately NOT seeded: an admin must enter them after
 * the accountant/lawyer sign-off. Deleting the rows does not resurrect them
 * because `tax_seeded` is set to '1'.
 */
export function seedTaxDefaults(db: DatabaseType): void {
  try {
    const seeded = db.prepare("SELECT value FROM settings WHERE key = 'tax_seeded'").get() as
      | { value?: string }
      | undefined;
    if (seeded?.value === '1') return;

    const now = new Date().toISOString();
    const insertSetting = db.prepare(`
      INSERT INTO settings (key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `);

    const seedTx = db.transaction(() => {
      const defaultSale = db
        .prepare("SELECT value FROM settings WHERE key = 'default_sale_tax_profile_id'")
        .get() as { value?: string } | undefined;

      if (!defaultSale?.value) {
        let profile = db
          .prepare("SELECT id FROM tax_profiles WHERE code = 'SALE_STANDARD'")
          .get() as { id: string } | undefined;

        if (!profile) {
          profile = { id: 'tax-profile-sale-standard' };
          db.prepare(`
            INSERT INTO tax_profiles (id, code, label, applies_to, active, notes, created_at, updated_at)
            VALUES (?, 'SALE_STANDARD', 'Ventes — TVA 19% (à vérifier)', 'SALE', 1, ?, ?, ?)
          `).run(
            profile.id,
            'Profil de démarrage conservant le comportement 19% existant. À valider via le registre légal avant toute déclaration.',
            now,
            now
          );
        }

        let component = db
          .prepare("SELECT id FROM tax_components WHERE code = 'TVA_19'")
          .get() as { id: string } | undefined;

        if (!component) {
          component = { id: 'tax-component-tva-19' };
          db.prepare(`
            INSERT INTO tax_components (
              id, code, label, kind, calc_type, rate, fixed_amount, base,
              price_includes, in_vat_base, recoverable, applies_to,
              legal_reference, verification_status, verified_by, verified_at,
              effective_from, effective_to, active, notes, created_at, updated_at
            ) VALUES (?, 'TVA_19', 'TVA 19% (à vérifier)', 'VAT', 'PERCENT', 19, NULL, 'LINE_GROSS',
              1, 0, 1, 'SALE',
              'Registre légal B1 — taux à confirmer', 'DRAFT', NULL, NULL,
              NULL, NULL, 1, ?, ?, ?)
          `).run(
            component.id,
            'Valeur provisoire identique au 19% codé en dur avant la Phase B. Ne pas considérer comme vérifiée.',
            now,
            now
          );
        }

        db.prepare(`
          INSERT OR IGNORE INTO tax_profile_components (profile_id, component_id, sort_order)
          VALUES (?, ?, 10)
        `).run(profile.id, component.id);

        insertSetting.run('default_sale_tax_profile_id', profile.id);
      }

      insertSetting.run('tax_seeded', '1');
    });

    seedTx();
  } catch (err) {
    // A tax seed failure must not prevent the register from booting. The sale
    // fallback stays on the legacy 19% path until an admin configures tax.
    console.error('[db] Failed to seed tax defaults:', err);
  }
}

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

/**
 * True when err is a SQLite UNIQUE constraint violation (better-sqlite3).
 * Used to retry sequential-number inserts (receipt/ticket/batch numbers are
 * COUNT(*)+1 and can collide under concurrent duplicate submits).
 */
export function isUniqueViolation(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '');
  return code === 'SQLITE_CONSTRAINT_UNIQUE' || msg.includes('UNIQUE constraint failed');
}

/**
 * One-time removal of the historical bootstrap cashiers.
 *
 * Older builds created `cashier-admin` / `cashier-1` with the public PINs
 * `0000` / `1234`. A fresh install must never have those credentials, and an
 * upgraded install must not keep them. Only rows whose PIN still verifies
 * against the known default are disabled; a shop that already changed the PIN
 * is left untouched. The marker makes this a one-time scan.
 */
export function disableSeededCashiers(db: DatabaseType): void {
  const MARKER = 'seeded_cashiers_disabled_2026_11';
  try {
    const marker = db.prepare("SELECT value FROM settings WHERE key = ?").get(MARKER) as
      | { value?: string }
      | undefined;
    if (marker?.value === '1') return;

    const defaults = [
      { id: 'cashier-admin', pin: '0000' },
      { id: 'cashier-1', pin: '1234' }
    ];

    const tx = db.transaction(() => {
      for (const candidate of defaults) {
        const row = db.prepare('SELECT pin FROM cashiers WHERE id = ?').get(candidate.id) as
          | { pin?: string | null }
          | undefined;
        if (!row?.pin) continue;
        if (verifyPinHash(candidate.pin, row.pin).ok) {
          db.prepare("UPDATE cashiers SET active = 0, pin = '' WHERE id = ?").run(candidate.id);
        }
      }
      db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, '1')").run(MARKER);
    });
    tx();
  } catch {
    // The cashiers/settings table may not exist during a partial upgrade; retry
    // on the next boot. A failure must not prevent the database from opening.
  }
}

export function cleanupOldSettings(db: DatabaseType): void {
  try {
    // 1. A legacy `configured_hash` (or any non-hash) must never be turned
    // into known dev credentials. Clear the broken credential state and force
    // first-run setup; the auth route treats the missing hash as unconfigured.
    const pinRow = db.prepare("SELECT value FROM settings WHERE key = 'pin_hash'").get() as { value: string } | undefined;
    const configuredRow = db.prepare("SELECT value FROM settings WHERE key = 'is_auth_configured'").get() as { value: string } | undefined;
    const hasValidPinHash = /^[0-9a-f]{128}$/i.test(pinRow?.value || '');
    if ((pinRow && !hasValidPinHash) || (configuredRow?.value === 'true' && !hasValidPinHash)) {
      db.prepare("DELETE FROM settings WHERE key IN ('pin_hash', 'master_password_hash')").run();
      db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('is_auth_configured', 'false')").run();
      db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('is_locked', 'true')").run();
    }

    // 2. Old placeholder settings cleanup
    const cleanedRow = db.prepare("SELECT value FROM settings WHERE key = 'cleaned_placeholder_defaults_v1'").get() as { value: string } | undefined;
    if (cleanedRow?.value === '1') {
      return;
    }

    const oldPlaceholders = [
      'Route de Gabès Km 3.5, Sfax, Tunisie',
      '+216 74 000 000',
      '1234567/A/M/000'
    ];
    const update = db.prepare("UPDATE settings SET value = '' WHERE value = ?");
    for (const ph of oldPlaceholders) {
      update.run(ph);
    }
    db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('shop_subtitle', '')").run();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('cleaned_placeholder_defaults_v1', '1')").run();
  } catch {}
}

export default getDb;


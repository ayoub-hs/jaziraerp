-- ==========================================================
-- ERP & POS — Complete SQLite Database Schema
-- ==========================================================

-- 1. Configuration & Settings
CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

-- Gapless document numbering by type and period. Used for legal documents that
-- are issued on demand (invoices); receipts/refunds keep their existing flows.
CREATE TABLE IF NOT EXISTS document_sequences (
    document_type TEXT NOT NULL,
    period_key TEXT NOT NULL,
    last_number INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (document_type, period_key)
);

-- Fiscal periods: a missing row is OPEN. Locking a month blocks new sales,
-- refunds, purchases and expenses dated in that month.
CREATE TABLE IF NOT EXISTS fiscal_periods (
    period_key TEXT PRIMARY KEY,
    status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'LOCKED')),
    locked_at TEXT,
    locked_by TEXT,
    unlocked_at TEXT,
    unlocked_by TEXT,
    notes TEXT,
    updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO settings (key, value) VALUES 
    ('shop_name', 'Mon Entreprise'),
    ('shop_subtitle', ''),
    ('shop_address', ''),
    ('shop_phone', ''),
    ('tax_id', ''),
    ('tax_seeded', '0');

-- 1b. Tax configuration (Tunisia-only; values are data, never legal constants)
--
-- A component is one line of tax logic (VAT, FODEC, excise, timbre, withholding,
-- VAT retention). A profile is an ordered bundle assigned to a SKU or used as a
-- document default. Issued documents must freeze their own breakdown so editing
-- these rows never rewrites history.
CREATE TABLE IF NOT EXISTS tax_components (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    label TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN (
        'VAT', 'FODEC', 'EXCISE', 'TIMBRE', 'WITHHOLDING', 'VAT_RETENTION'
    )),
    calc_type TEXT NOT NULL CHECK (calc_type IN ('PERCENT', 'FIXED')),
    rate REAL CHECK (rate IS NULL OR (rate >= 0 AND rate <= 100)),
    fixed_amount REAL CHECK (fixed_amount IS NULL OR fixed_amount >= 0),
    base TEXT NOT NULL CHECK (base IN ('LINE_NET', 'LINE_GROSS', 'DOCUMENT_NET')),
    price_includes INTEGER NOT NULL DEFAULT 0 CHECK (price_includes IN (0, 1)),
    in_vat_base INTEGER NOT NULL DEFAULT 0 CHECK (in_vat_base IN (0, 1)),
    recoverable INTEGER NOT NULL DEFAULT 1 CHECK (recoverable IN (0, 1)),
    applies_to TEXT NOT NULL CHECK (applies_to IN ('SALE', 'PURCHASE', 'BOTH')),
    legal_reference TEXT,
    verification_status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (verification_status IN ('DRAFT', 'VERIFIED')),
    verified_by TEXT,
    verified_at TEXT,
    effective_from TEXT,
    effective_to TEXT,
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    CHECK (
        (calc_type = 'PERCENT' AND rate IS NOT NULL AND fixed_amount IS NULL) OR
        (calc_type = 'FIXED' AND fixed_amount IS NOT NULL AND rate IS NULL)
    ),
    CHECK (effective_from IS NULL OR effective_to IS NULL OR effective_from <= effective_to)
);

CREATE INDEX IF NOT EXISTS idx_tax_components_kind ON tax_components(kind);
CREATE INDEX IF NOT EXISTS idx_tax_components_status ON tax_components(verification_status);

CREATE TABLE IF NOT EXISTS tax_profiles (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    label TEXT NOT NULL,
    applies_to TEXT NOT NULL CHECK (applies_to IN ('SALE', 'PURCHASE')),
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tax_profile_components (
    profile_id TEXT NOT NULL REFERENCES tax_profiles(id) ON DELETE CASCADE,
    component_id TEXT NOT NULL REFERENCES tax_components(id) ON DELETE RESTRICT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    effective_from TEXT,
    effective_to TEXT,
    PRIMARY KEY (profile_id, component_id)
);

CREATE INDEX IF NOT EXISTS idx_tax_profile_components_component
    ON tax_profile_components(component_id);

CREATE TABLE IF NOT EXISTS categories (
    id TEXT PRIMARY KEY,
    name TEXT UNIQUE NOT NULL,
    type TEXT NOT NULL DEFAULT 'PRODUCT', -- 'PRODUCT', 'MATERIAL', 'BOTH'
    created_at TEXT NOT NULL
);

INSERT OR IGNORE INTO categories (id, name, type, created_at)
VALUES 
    ('cat-detergents', 'Detergents', 'PRODUCT', '2026-01-01T00:00:00.000Z'),
    ('cat-hygiene', 'Hygiene', 'PRODUCT', '2026-01-01T00:00:00.000Z'),
    ('cat-auto', 'Auto', 'PRODUCT', '2026-01-01T00:00:00.000Z'),
    ('cat-resale-goods', 'Resale Goods', 'PRODUCT', '2026-01-01T00:00:00.000Z'),
    ('cat-stationery', 'Papeterie', 'PRODUCT', '2026-01-01T00:00:00.000Z'),
    ('cat-school', 'Fournitures Scolaires', 'PRODUCT', '2026-01-01T00:00:00.000Z'),
    ('cat-books', 'Livres & Manuels', 'PRODUCT', '2026-01-01T00:00:00.000Z'),
    ('cat-office', 'Bureautique', 'PRODUCT', '2026-01-01T00:00:00.000Z'),
    ('cat-services', 'Services Copie/Impression', 'PRODUCT', '2026-01-01T00:00:00.000Z');

-- 6. Customers, Tickets, and Wallet
CREATE TABLE IF NOT EXISTS customers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    phone TEXT,
    address TEXT,
    city TEXT,
    postal_code TEXT,
    country TEXT NOT NULL DEFAULT 'TN',
    public_entity INTEGER NOT NULL DEFAULT 0 CHECK (public_entity IN (0, 1)),
    matricule_fiscal TEXT,
    email TEXT,
    type TEXT NOT NULL CHECK (type IN ('RETAIL', 'WHOLESALE', 'RESELLER')),
    reseller_discount_percent REAL NOT NULL DEFAULT 0,
    wallet_balance REAL NOT NULL DEFAULT 0 CHECK (wallet_balance >= 0), -- in TND (3 decimals)
    credit_limit REAL DEFAULT NULL CHECK (credit_limit IS NULL OR credit_limit >= 0),
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS customer_debt_tickets (
    id TEXT PRIMARY KEY,
    ticket_number TEXT UNIQUE NOT NULL,
    customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    sale_id TEXT REFERENCES sales(id) ON DELETE SET NULL,
    date TEXT NOT NULL,
    total_amount REAL NOT NULL,
    remaining_amount REAL NOT NULL CHECK (remaining_amount >= 0),
    status TEXT NOT NULL CHECK (status IN ('UNPAID', 'PARTIALLY_PAID', 'PAID')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS customer_payments (
    id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL REFERENCES customers(id),
    date TEXT NOT NULL,
    amount REAL NOT NULL CHECK (amount > 0),
    payment_method TEXT NOT NULL, -- Cash, Bank, etc.
    channel TEXT NOT NULL DEFAULT 'BACKOFFICE',
    register_session_id TEXT REFERENCES register_sessions(id),
    cash_movement_id TEXT,
    verification_reference TEXT,
    notes TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS customer_payment_allocations (
    id TEXT PRIMARY KEY,
    payment_id TEXT NOT NULL REFERENCES customer_payments(id) ON DELETE CASCADE,
    ticket_id TEXT NOT NULL REFERENCES customer_debt_tickets(id) ON DELETE CASCADE,
    amount_allocated REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS customer_wallet_transactions (
    id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('TOP_UP', 'SALE_PAYMENT', 'REFUND_CREDIT', 'OVERPAYMENT_DEPOSIT')),
    amount REAL NOT NULL,
    payment_method TEXT,
    channel TEXT NOT NULL DEFAULT 'BACKOFFICE',
    register_session_id TEXT REFERENCES register_sessions(id),
    cash_movement_id TEXT,
    reference TEXT,
    reference_id TEXT,
    notes TEXT,
    created_at TEXT NOT NULL
);

-- 7. Suppliers & Purchases
CREATE TABLE IF NOT EXISTS suppliers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    phone TEXT,
    address TEXT,
    matricule_fiscal TEXT,
    email TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    credit_balance REAL NOT NULL DEFAULT 0 CHECK (credit_balance >= 0),
    default_purchase_tax_profile_id TEXT REFERENCES tax_profiles(id) ON DELETE SET NULL,
    beneficiary_category TEXT CHECK (beneficiary_category IN ('PP', 'PM')),
    beneficiary_id_type TEXT CHECK (beneficiary_id_type IN ('MF', 'CIN', 'PASSPORT', 'RESIDENCE', 'OTHER')),
    beneficiary_resident INTEGER NOT NULL DEFAULT 1 CHECK (beneficiary_resident IN (0, 1)),
    beneficiary_country TEXT,
    beneficiary_activity TEXT,
    beneficiary_phone TEXT,
    beneficiary_birth_date TEXT,
    default_tej_operation_code TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS purchases (
    id TEXT PRIMARY KEY,
    purchase_number TEXT UNIQUE NOT NULL,
    supplier_id TEXT NOT NULL REFERENCES suppliers(id),
    supplier_invoice_number TEXT,
    has_invoice INTEGER NOT NULL DEFAULT 1 CHECK (has_invoice IN (0, 1)),
    date TEXT NOT NULL,
    payment_date TEXT,
    total_amount REAL NOT NULL CHECK (total_amount >= 0),
    subtotal_ht REAL NOT NULL DEFAULT 0,
    tva_amount REAL NOT NULL DEFAULT 0,
    other_tax_amount REAL NOT NULL DEFAULT 0,
    tax_amount REAL NOT NULL DEFAULT 0,
    recoverable_tax_amount REAL NOT NULL DEFAULT 0,
    non_recoverable_tax_amount REAL NOT NULL DEFAULT 0,
    tax_profile_id TEXT REFERENCES tax_profiles(id) ON DELETE SET NULL,
    tax_breakdown_json TEXT,
    payment_status TEXT NOT NULL CHECK (payment_status IN ('PAID', 'CREDIT')),
    payment_method TEXT NOT NULL DEFAULT 'ESPECES',
    voided_at TEXT,
    voided_by TEXT,
    void_reason TEXT,
    check_paid REAL NOT NULL DEFAULT 0,
    traite_paid REAL NOT NULL DEFAULT 0,
    transfer_paid REAL NOT NULL DEFAULT 0,
    check_number TEXT,
    check_bank TEXT,
    traite_number TEXT,
    traite_bank TEXT,
    traite_due_date TEXT,
    transfer_reference TEXT,
    transfer_bank TEXT,
    notes TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS purchase_items (
    id TEXT PRIMARY KEY,
    purchase_id TEXT NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
    sku_id TEXT NOT NULL REFERENCES skus(id),
    uom_id TEXT REFERENCES sku_uoms(id),
    lot_id TEXT REFERENCES lots(id) ON DELETE SET NULL,
    quantity REAL NOT NULL CHECK (quantity > 0),
    qty_entered REAL,
    qty_base REAL,
    unit_cost REAL NOT NULL CHECK (unit_cost >= 0),
    total_cost REAL NOT NULL CHECK (total_cost >= 0),
    tax_profile_id TEXT REFERENCES tax_profiles(id) ON DELETE SET NULL,
    subtotal_ht REAL NOT NULL DEFAULT 0,
    tva_amount REAL NOT NULL DEFAULT 0,
    other_tax_amount REAL NOT NULL DEFAULT 0,
    tax_total REAL NOT NULL DEFAULT 0,
    non_recoverable_tax_total REAL NOT NULL DEFAULT 0,
    line_total_ttc REAL,
    tax_breakdown_json TEXT
);

-- Purchase returns / supplier credit notes (AVF-YYYYMMDD-XXXX). The header
-- snapshots the supplier and original purchase; items reverse the original
-- quantity, cost and tax proportionally.
CREATE TABLE IF NOT EXISTS purchase_returns (
    id TEXT PRIMARY KEY,
    return_number TEXT UNIQUE NOT NULL,
    purchase_id TEXT NOT NULL REFERENCES purchases(id),
    supplier_id TEXT NOT NULL REFERENCES suppliers(id),
    date TEXT NOT NULL,
    reason TEXT NOT NULL,
    supplier_name TEXT NOT NULL,
    supplier_tax_id TEXT,
    supplier_address TEXT,
    shop_name TEXT NOT NULL,
    shop_address TEXT,
    shop_phone TEXT,
    shop_tax_id TEXT,
    purchase_number TEXT NOT NULL,
    purchase_date TEXT NOT NULL,
    is_fiscal INTEGER NOT NULL DEFAULT 1 CHECK (is_fiscal IN (0, 1)),
    subtotal_ht REAL NOT NULL DEFAULT 0,
    tva_amount REAL NOT NULL DEFAULT 0,
    other_tax_amount REAL NOT NULL DEFAULT 0,
    tax_amount REAL NOT NULL DEFAULT 0,
    recoverable_tax_amount REAL NOT NULL DEFAULT 0,
    non_recoverable_tax_amount REAL NOT NULL DEFAULT 0,
    total_ttc REAL NOT NULL DEFAULT 0,
    tax_profile_id TEXT REFERENCES tax_profiles(id) ON DELETE SET NULL,
    tax_breakdown_json TEXT,
    debt_reduced REAL NOT NULL DEFAULT 0,
    credit_added REAL NOT NULL DEFAULT 0,
    notes TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_purchase_returns_purchase ON purchase_returns(purchase_id);
CREATE INDEX IF NOT EXISTS idx_purchase_returns_supplier ON purchase_returns(supplier_id);
CREATE INDEX IF NOT EXISTS idx_purchase_returns_date ON purchase_returns(date);

CREATE TABLE IF NOT EXISTS purchase_return_items (
    id TEXT PRIMARY KEY,
    return_id TEXT NOT NULL REFERENCES purchase_returns(id) ON DELETE CASCADE,
    purchase_item_id TEXT NOT NULL REFERENCES purchase_items(id),
    sku_id TEXT NOT NULL REFERENCES skus(id),
    uom_id TEXT REFERENCES sku_uoms(id),
    item_name TEXT NOT NULL,
    quantity_returned REAL NOT NULL CHECK (quantity_returned > 0),
    unit_cost REAL NOT NULL CHECK (unit_cost >= 0),
    subtotal_ht REAL NOT NULL DEFAULT 0,
    tva_amount REAL NOT NULL DEFAULT 0,
    other_tax_amount REAL NOT NULL DEFAULT 0,
    tax_total REAL NOT NULL DEFAULT 0,
    non_recoverable_tax_total REAL NOT NULL DEFAULT 0,
    line_total_ttc REAL NOT NULL DEFAULT 0,
    tax_breakdown_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_purchase_return_items_return ON purchase_return_items(return_id);
CREATE INDEX IF NOT EXISTS idx_purchase_return_items_purchase_item ON purchase_return_items(purchase_item_id);

-- Supplier Debt Ledger (mirrors customer_debt_tickets / customer_payments)
CREATE TABLE IF NOT EXISTS supplier_debt_tickets (
    id TEXT PRIMARY KEY,
    ticket_number TEXT UNIQUE NOT NULL,
    supplier_id TEXT NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
    purchase_id TEXT REFERENCES purchases(id) ON DELETE SET NULL,
    date TEXT NOT NULL,
    total_amount REAL NOT NULL,
    remaining_amount REAL NOT NULL CHECK (remaining_amount >= 0),
    status TEXT NOT NULL CHECK (status IN ('UNPAID', 'PARTIALLY_PAID', 'PAID')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS supplier_payments (
    id TEXT PRIMARY KEY,
    supplier_id TEXT NOT NULL REFERENCES suppliers(id),
    date TEXT NOT NULL,
    amount REAL NOT NULL CHECK (amount > 0),
    payment_method TEXT NOT NULL, -- Cash, Bank, etc.
    notes TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS supplier_payment_allocations (
    id TEXT PRIMARY KEY,
    payment_id TEXT NOT NULL REFERENCES supplier_payments(id) ON DELETE CASCADE,
    ticket_id TEXT NOT NULL REFERENCES supplier_debt_tickets(id) ON DELETE CASCADE,
    amount_allocated REAL NOT NULL
);

-- Supplier credit notes can be applied to open debt without a cash movement.
CREATE TABLE IF NOT EXISTS supplier_credit_applications (
    id TEXT PRIMARY KEY,
    supplier_id TEXT NOT NULL REFERENCES suppliers(id),
    date TEXT NOT NULL,
    amount REAL NOT NULL CHECK (amount > 0),
    notes TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_supplier_credit_apps_supplier
    ON supplier_credit_applications(supplier_id, date);

CREATE TABLE IF NOT EXISTS supplier_credit_allocations (
    id TEXT PRIMARY KEY,
    application_id TEXT NOT NULL REFERENCES supplier_credit_applications(id) ON DELETE CASCADE,
    ticket_id TEXT NOT NULL REFERENCES supplier_debt_tickets(id) ON DELETE CASCADE,
    amount_allocated REAL NOT NULL CHECK (amount_allocated > 0)
);

CREATE INDEX IF NOT EXISTS idx_supplier_credit_alloc_ticket
    ON supplier_credit_allocations(ticket_id);

-- 8. Returnable Containers
CREATE TABLE IF NOT EXISTS container_types (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL, -- "10L Jerrycan", "20L Jerrycan", "200L Drum"
    capacity_liters REAL,
    stock_quantity INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS customer_container_loans (
    id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    container_type_id TEXT NOT NULL REFERENCES container_types(id) ON DELETE CASCADE,
    quantity_owed INTEGER NOT NULL DEFAULT 0,
    UNIQUE(customer_id, container_type_id)
);

CREATE TABLE IF NOT EXISTS container_transactions (
    id TEXT PRIMARY KEY,
    date TEXT NOT NULL,
    customer_id TEXT NOT NULL REFERENCES customers(id),
    container_type_id TEXT NOT NULL REFERENCES container_types(id),
    action TEXT NOT NULL CHECK (action IN ('GIVE', 'RETURN')),
    quantity INTEGER NOT NULL,
    notes TEXT,
    created_at TEXT NOT NULL
);

-- 9. Register Sessions, Counters & Cash Tracking
CREATE TABLE IF NOT EXISTS counters (
    id TEXT PRIMARY KEY,
    name TEXT UNIQUE NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

INSERT OR IGNORE INTO counters (id, name, is_active, created_at)
VALUES 
    ('counter-countertop', 'Countertop', 1, '2026-01-01T00:00:00.000Z'),
    ('counter-mobile', 'Mobile Register', 1, '2026-01-01T00:00:00.000Z'),
    ('counter-delivery', 'Livraison', 1, '2026-01-01T00:00:00.000Z');

CREATE TABLE IF NOT EXISTS register_sessions (
    id TEXT PRIMARY KEY,
    session_number TEXT UNIQUE NOT NULL,
    counter_name TEXT NOT NULL, -- "Counter 1", "Mobile", etc.
    opened_at TEXT NOT NULL,
    opening_cash REAL NOT NULL CHECK (opening_cash >= 0),
    closed_at TEXT,
    counted_cash REAL,
    expected_cash REAL,
    difference REAL,
    late_close INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL CHECK (status IN ('OPEN', 'CLOSED')),
    notes TEXT
);

CREATE TABLE IF NOT EXISTS register_cash_movements (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES register_sessions(id) ON DELETE CASCADE,
    expense_id TEXT REFERENCES general_expenses(id) ON DELETE SET NULL,
    source_type TEXT,
    source_id TEXT,
    date TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('CASH_IN', 'CASH_OUT')),
    amount REAL NOT NULL CHECK (amount > 0),
    reason TEXT NOT NULL,
    cashier_id TEXT,
    approval_grant_id TEXT,
    created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_register_movement_source
    ON register_cash_movements(source_type, source_id)
    WHERE source_type IS NOT NULL AND source_id IS NOT NULL;

-- Append-only reconciliation for sales that sync after their session closed.
CREATE TABLE IF NOT EXISTS register_session_adjustments (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES register_sessions(id) ON DELETE CASCADE,
    sale_id TEXT NOT NULL,
    amount REAL NOT NULL CHECK (amount >= 0),
    reason TEXT NOT NULL,
    actor TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_register_session_adjustments_session
    ON register_session_adjustments(session_id, created_at);


-- 10. Sales, Cart Items & Split Payments
CREATE TABLE IF NOT EXISTS sales (
    id TEXT PRIMARY KEY,
    receipt_number TEXT UNIQUE NOT NULL,
    session_id TEXT REFERENCES register_sessions(id),
    date TEXT NOT NULL,
    customer_id TEXT REFERENCES customers(id),
    subtotal_ht REAL NOT NULL,
    tva_rate REAL NOT NULL DEFAULT 0.19,
    tva_amount REAL NOT NULL,
    fodec_amount REAL NOT NULL DEFAULT 0,
    timbre_amount REAL NOT NULL DEFAULT 0,
    document_type TEXT NOT NULL DEFAULT 'TICKET' CHECK (document_type IN ('TICKET', 'FACTURE')),
    is_export INTEGER NOT NULL DEFAULT 0 CHECK (is_export IN (0, 1)),
    export_reference TEXT,
    vat_retention_paid REAL NOT NULL DEFAULT 0,
    vat_retention_base REAL NOT NULL DEFAULT 0,
    vat_retention_rate REAL NOT NULL DEFAULT 0,
    vat_retention_override TEXT NOT NULL DEFAULT 'AUTO',
    total_ttc REAL NOT NULL,
    total_discount REAL NOT NULL DEFAULT 0,
    location_id TEXT NOT NULL DEFAULT 'loc-main',
    promotion_code TEXT,
    promotion_discount REAL NOT NULL DEFAULT 0,
    promotion_snapshot_json TEXT,
    exchange_refund_id TEXT,
    loyalty_points_redeemed INTEGER NOT NULL DEFAULT 0,
    loyalty_discount REAL NOT NULL DEFAULT 0,
    loyalty_points_earned INTEGER NOT NULL DEFAULT 0,
    cash_paid REAL NOT NULL DEFAULT 0,
    check_paid REAL NOT NULL DEFAULT 0,
    card_paid REAL NOT NULL DEFAULT 0,
    wallet_paid REAL NOT NULL DEFAULT 0,
    credit_amount REAL NOT NULL DEFAULT 0,
    traite_paid REAL NOT NULL DEFAULT 0,
    transfer_paid REAL NOT NULL DEFAULT 0,
    change_given REAL NOT NULL DEFAULT 0,
    cash_rounding_amount REAL NOT NULL DEFAULT 0,
    cash_rounding_mode TEXT NOT NULL DEFAULT 'NONE',
    check_number TEXT,
    check_bank TEXT,
    traite_number TEXT,
    traite_bank TEXT,
    traite_due_date TEXT,
    transfer_reference TEXT,
    transfer_bank TEXT,
    transfer_status TEXT NOT NULL DEFAULT 'EN_ATTENTE',
    card_reference TEXT,
    cashier_id TEXT,
    cashier_name TEXT,
    approved_by TEXT,
    approval_id TEXT,
    client_request_id TEXT,
    device_id TEXT,
    status TEXT NOT NULL CHECK (status IN ('COMPLETED', 'PARTIALLY_REFUNDED', 'FULLY_REFUNDED')),
    synced_from_client_id TEXT,
    tax_breakdown_json TEXT,
    late_offline INTEGER NOT NULL DEFAULT 0,
    customer_name_snapshot TEXT,
    customer_tax_id_snapshot TEXT,
    customer_address_snapshot TEXT,
    customer_city_snapshot TEXT,
    customer_postal_code_snapshot TEXT,
    customer_country_snapshot TEXT,
    customer_public_entity_snapshot INTEGER NOT NULL DEFAULT 0,
    customer_phone_snapshot TEXT,
    shop_name_snapshot TEXT,
    shop_subtitle_snapshot TEXT,
    shop_address_snapshot TEXT,
    shop_city_snapshot TEXT,
    shop_postal_code_snapshot TEXT,
    shop_country_snapshot TEXT,
    shop_rib_snapshot TEXT,
    shop_phone_snapshot TEXT,
    shop_tax_id_snapshot TEXT,
    receipt_legal_mentions_snapshot TEXT,
    invoice_legal_mentions_snapshot TEXT,
    delivery_note_legal_mentions_snapshot TEXT,
    snapshot_source TEXT,
    invoice_number TEXT UNIQUE,
    invoice_issued_at TEXT,
    invoice_status TEXT NOT NULL DEFAULT 'NONE' CHECK (invoice_status IN ('NONE', 'ISSUED', 'CANCELLED')),
    invoice_cancelled_at TEXT,
    invoice_cancelled_by TEXT,
    invoice_cancellation_reason TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sale_items (
    id TEXT PRIMARY KEY,
    sale_id TEXT NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
    sku_id TEXT REFERENCES skus(id),
    lot_id TEXT REFERENCES lots(id) ON DELETE SET NULL,
    serial_id TEXT REFERENCES serials(id) ON DELETE SET NULL,
    uom_id TEXT REFERENCES sku_uoms(id),
    is_quick_add INTEGER NOT NULL DEFAULT 0,
    quick_add_name TEXT,
    product_name_snapshot TEXT,
    size_label_snapshot TEXT,
    pack_label_snapshot TEXT,
    barcode_snapshot TEXT,
    sku_code_snapshot TEXT,
    variant_label_snapshot TEXT,
    pack_multiplier INTEGER NOT NULL DEFAULT 1,
    quantity REAL NOT NULL,
    qty_entered REAL,
    qty_base REAL,
    quantity_refunded REAL NOT NULL DEFAULT 0,
    invoice_qty REAL NOT NULL DEFAULT 0,
    libre_qty REAL NOT NULL DEFAULT 0,
    invoiced_qty REAL NOT NULL DEFAULT 0,
    invoice_qty_returned REAL NOT NULL DEFAULT 0,
    invoiced_qty_returned REAL NOT NULL DEFAULT 0,
    invoice_qty_base REAL NOT NULL DEFAULT 0,
    libre_qty_base REAL NOT NULL DEFAULT 0,
    base_stock_deducted REAL NOT NULL,
    unit_price REAL NOT NULL,
    catalog_unit_price REAL,
    overridden INTEGER NOT NULL DEFAULT 0,
    discount_amount REAL NOT NULL DEFAULT 0,
    line_total REAL NOT NULL,
    tax_profile_id TEXT REFERENCES tax_profiles(id) ON DELETE SET NULL,
    discount_allocated REAL NOT NULL DEFAULT 0,
    net_total REAL,
    tax_total REAL NOT NULL DEFAULT 0,
    fodec_amount REAL NOT NULL DEFAULT 0,
    tva_amount REAL NOT NULL DEFAULT 0,
    tax_breakdown_json TEXT,
    CHECK (is_quick_add = 1 OR sku_id IS NOT NULL)
);

-- Deferred/partial legal invoices (facture différée). Immediate invoices keep
-- their number on `sales`; deferred ones are immutable fiscal documents here and
-- share the same FAC-YYYY annual sequence.
CREATE TABLE IF NOT EXISTS fiscal_invoices (
    id TEXT PRIMARY KEY,
    invoice_number TEXT UNIQUE NOT NULL,
    date TEXT NOT NULL,
    customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
    customer_name TEXT,
    customer_tax_id TEXT,
    customer_address TEXT,
    customer_city TEXT,
    customer_postal_code TEXT,
    customer_country TEXT,
    customer_public_entity INTEGER NOT NULL DEFAULT 0 CHECK (customer_public_entity IN (0, 1)),
    source_sale_id TEXT REFERENCES sales(id),
    is_global INTEGER NOT NULL DEFAULT 0 CHECK (is_global IN (0, 1)),
    period_from TEXT,
    period_to TEXT,
    subtotal_ht REAL NOT NULL DEFAULT 0,
    fodec_amount REAL NOT NULL DEFAULT 0,
    tva_amount REAL NOT NULL DEFAULT 0,
    timbre_amount REAL NOT NULL DEFAULT 0,
    vat_retention_paid REAL NOT NULL DEFAULT 0,
    total_ttc REAL NOT NULL DEFAULT 0,
    net_to_collect REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED', 'CANCELLED')),
    cancelled_at TEXT,
    cancelled_by TEXT,
    cancellation_reason TEXT,
    shop_name TEXT NOT NULL,
    shop_address TEXT,
    shop_city TEXT,
    shop_postal_code TEXT,
    shop_country TEXT,
    shop_rib TEXT,
    shop_phone TEXT,
    shop_tax_id TEXT,
    invoice_legal_mentions TEXT,
    created_by TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fiscal_invoices_date ON fiscal_invoices(date);
CREATE INDEX IF NOT EXISTS idx_fiscal_invoices_sale ON fiscal_invoices(source_sale_id);
CREATE INDEX IF NOT EXISTS idx_fiscal_invoices_status ON fiscal_invoices(status);

CREATE TABLE IF NOT EXISTS fiscal_invoice_items (
    id TEXT PRIMARY KEY,
    invoice_id TEXT NOT NULL REFERENCES fiscal_invoices(id) ON DELETE CASCADE,
    sale_id TEXT NOT NULL REFERENCES sales(id),
    sale_item_id TEXT NOT NULL REFERENCES sale_items(id),
    sku_id TEXT REFERENCES skus(id),
    description TEXT NOT NULL,
    quantity REAL NOT NULL,
    qty_base REAL NOT NULL DEFAULT 0,
    unit_price REAL NOT NULL,
    discount_allocated REAL NOT NULL DEFAULT 0,
    line_ht REAL NOT NULL DEFAULT 0,
    fodec_amount REAL NOT NULL DEFAULT 0,
    tva_amount REAL NOT NULL DEFAULT 0,
    line_ttc REAL NOT NULL DEFAULT 0,
    tax_rate REAL,
    tax_breakdown_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_fiscal_invoice_items_invoice ON fiscal_invoice_items(invoice_id);
CREATE INDEX IF NOT EXISTS idx_fiscal_invoice_items_sale_item ON fiscal_invoice_items(sale_item_id);

CREATE TABLE IF NOT EXISTS fiscal_invoice_sources (
    invoice_id TEXT NOT NULL REFERENCES fiscal_invoices(id) ON DELETE CASCADE,
    sale_id TEXT NOT NULL REFERENCES sales(id),
    sale_item_id TEXT NOT NULL REFERENCES sale_items(id),
    quantity REAL NOT NULL,
    qty_base REAL NOT NULL DEFAULT 0,
    PRIMARY KEY (invoice_id, sale_item_id)
);

CREATE INDEX IF NOT EXISTS idx_fiscal_invoice_sources_sale_item ON fiscal_invoice_sources(sale_item_id);

CREATE TABLE IF NOT EXISTS refunds (
    id TEXT PRIMARY KEY,
    refund_number TEXT UNIQUE NOT NULL,
    sale_id TEXT NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    total_refunded REAL NOT NULL,
    cash_refunded REAL NOT NULL DEFAULT 0,
    cash_rounding_amount REAL NOT NULL DEFAULT 0,
    wallet_refunded REAL NOT NULL DEFAULT 0,
    credit_reduced REAL NOT NULL DEFAULT 0,
    refunded_ht REAL NOT NULL DEFAULT 0,
    refunded_tva REAL NOT NULL DEFAULT 0,
    refunded_fodec REAL NOT NULL DEFAULT 0,
    fiscal_refunded_ht REAL NOT NULL DEFAULT 0,
    fiscal_refunded_tva REAL NOT NULL DEFAULT 0,
    fiscal_refunded_fodec REAL NOT NULL DEFAULT 0,
    fiscal_vat_retention_reversed REAL NOT NULL DEFAULT 0,
    fiscal_invoice_id TEXT REFERENCES fiscal_invoices(id) ON DELETE SET NULL,
    vat_retention_reversed REAL NOT NULL DEFAULT 0,
    tax_breakdown_json TEXT,
    reason TEXT,
    session_id TEXT REFERENCES register_sessions(id),
    created_by_cashier_id TEXT,
    created_by_name TEXT,
    exchange_sale_id TEXT,
    loyalty_points_reversed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS refund_items (
    id TEXT PRIMARY KEY,
    refund_id TEXT NOT NULL REFERENCES refunds(id) ON DELETE CASCADE,
    sale_item_id TEXT NOT NULL REFERENCES sale_items(id) ON DELETE CASCADE,
    quantity_refunded REAL NOT NULL,
    amount_refunded REAL NOT NULL,
    invoiced_qty REAL NOT NULL DEFAULT 0,
    invoice_origin_qty REAL NOT NULL DEFAULT 0,
    restock INTEGER NOT NULL DEFAULT 1 CHECK (restock IN (0, 1)),
    restock_reason TEXT
);

-- Legal credit note (avoir) generated from a refund. Snapshots the shop and
-- customer identity so a later edit cannot rewrite an issued document.
CREATE TABLE IF NOT EXISTS credit_notes (
    id TEXT PRIMARY KEY,
    credit_note_number TEXT UNIQUE NOT NULL,
    refund_id TEXT NOT NULL UNIQUE REFERENCES refunds(id) ON DELETE CASCADE,
    sale_id TEXT NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    customer_id TEXT,
    customer_name TEXT,
    customer_tax_id TEXT,
    customer_address TEXT,
    customer_city TEXT,
    customer_postal_code TEXT,
    customer_country TEXT,
    customer_public_entity INTEGER NOT NULL DEFAULT 0,
    original_document_ref TEXT NOT NULL,
    fiscal_invoice_id TEXT REFERENCES fiscal_invoices(id) ON DELETE SET NULL,
    subtotal_ht REAL NOT NULL DEFAULT 0,
    tva_amount REAL NOT NULL DEFAULT 0,
    fodec_amount REAL NOT NULL DEFAULT 0,
    vat_retention_reversed REAL NOT NULL DEFAULT 0,
    total_ttc REAL NOT NULL DEFAULT 0,
    tax_breakdown_json TEXT,
    reason TEXT,
    shop_name TEXT NOT NULL,
    shop_address TEXT,
    shop_city TEXT,
    shop_postal_code TEXT,
    shop_country TEXT,
    shop_rib TEXT,
    shop_phone TEXT,
    shop_tax_id TEXT,
    status TEXT NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED', 'CANCELLED')),
    cancelled_at TEXT,
    cancelled_by TEXT,
    cancellation_reason TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_credit_notes_sale ON credit_notes(sale_id);
CREATE INDEX IF NOT EXISTS idx_credit_notes_date ON credit_notes(date);


CREATE TABLE IF NOT EXISTS client_order_deliveries (
    id TEXT PRIMARY KEY,
    order_id TEXT NOT NULL REFERENCES client_orders(id) ON DELETE CASCADE,
    sale_id TEXT NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
    delivery_note_number TEXT NOT NULL,
    delivered_at TEXT NOT NULL,
    delivered_by TEXT
);

CREATE INDEX IF NOT EXISTS idx_client_order_deliveries_order ON client_order_deliveries(order_id);

CREATE TABLE IF NOT EXISTS delivery_notes (
    id TEXT PRIMARY KEY,
    sale_id TEXT NOT NULL UNIQUE REFERENCES sales(id) ON DELETE CASCADE,
    number TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED', 'CANCELLED')),
    cancelled_at TEXT,
    cancelled_by TEXT,
    cancellation_reason TEXT,
    created_at TEXT NOT NULL
);

-- 11. Inventory Adjustments
CREATE TABLE IF NOT EXISTS inventory_adjustments (
    id TEXT PRIMARY KEY,
    date TEXT NOT NULL,
    sku_id TEXT NOT NULL REFERENCES skus(id),
    quantity_delta REAL NOT NULL,
    stock_origin TEXT NOT NULL DEFAULT 'INVOICE' CHECK (stock_origin IN ('INVOICE', 'NO_INVOICE')),
    reason TEXT NOT NULL,
    reason_code TEXT NOT NULL DEFAULT 'OTHER',
    reversal_of_id TEXT REFERENCES inventory_adjustments(id),
    reversed_at TEXT,
    reversed_by TEXT,
    reversal_reason TEXT,
    created_at TEXT NOT NULL
);

-- Non-fiscal gift receipts are issued records, not a reprint of the sale:
-- a stable code lets the counter verify expiry/use/refunds before exchanging.
CREATE TABLE IF NOT EXISTS gift_receipts (
    id TEXT PRIMARY KEY,
    sale_id TEXT NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
    code TEXT NOT NULL UNIQUE,
    issued_at TEXT NOT NULL,
    issued_by TEXT,
    valid_until TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED', 'USED', 'VOID')),
    used_sale_id TEXT REFERENCES sales(id) ON DELETE SET NULL,
    used_at TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gift_receipts_sale ON gift_receipts(sale_id, status);

-- Location/lot-aware stocktake. A draft snapshots expected quantities; the
-- finalize step posts one INVENTORY_ADJUSTMENT per origin leg (libre first for
-- losses, found stock to libre), so stock and the journal stay append-only.
CREATE TABLE IF NOT EXISTS stocktakes (
    id TEXT PRIMARY KEY,
    stocktake_number TEXT NOT NULL UNIQUE,
    location_id TEXT NOT NULL REFERENCES stock_locations(id),
    status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'FINALIZED', 'CANCELLED')),
    notes TEXT,
    created_by TEXT,
    created_at TEXT NOT NULL,
    finalized_at TEXT,
    finalized_by TEXT,
    cancelled_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_stocktakes_status ON stocktakes(status, created_at);

CREATE TABLE IF NOT EXISTS stocktake_lines (
    id TEXT PRIMARY KEY,
    stocktake_id TEXT NOT NULL REFERENCES stocktakes(id) ON DELETE CASCADE,
    sku_id TEXT NOT NULL REFERENCES skus(id),
    lot_id TEXT REFERENCES lots(id) ON DELETE SET NULL,
    expected_qty REAL NOT NULL,
    invoice_qty REAL NOT NULL DEFAULT 0,
    libre_qty REAL NOT NULL DEFAULT 0,
    cost REAL NOT NULL DEFAULT 0,
    counted_qty REAL,
    variance_qty REAL,
    posted_variance_qty REAL,
    adjustment_ids TEXT,
    UNIQUE (stocktake_id, sku_id, lot_id)
);

CREATE INDEX IF NOT EXISTS idx_stocktake_lines ON stocktake_lines(stocktake_id);

-- Stock reservations hold availability without moving stock. They reduce ATP
-- for the location/lot until cancelled, fulfilled (the sale did the move) or
-- expired; no stock move is written by the reservation itself.
CREATE TABLE IF NOT EXISTS stock_reservations (
    id TEXT PRIMARY KEY,
    reservation_number TEXT NOT NULL UNIQUE,
    sku_id TEXT NOT NULL REFERENCES skus(id),
    location_id TEXT NOT NULL REFERENCES stock_locations(id),
    lot_id TEXT REFERENCES lots(id) ON DELETE SET NULL,
    customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
    qty_base REAL NOT NULL CHECK (qty_base > 0),
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'FULFILLED', 'CANCELLED', 'EXPIRED')),
    expires_at TEXT,
    notes TEXT,
    created_by TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    fulfilled_at TEXT,
    cancelled_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_stock_reservations_sku
    ON stock_reservations(sku_id, location_id, status);
CREATE INDEX IF NOT EXISTS idx_stock_reservations_expiry
    ON stock_reservations(status, expires_at);

-- Promotion/coupon definitions and their immutable redemption log. A sale
-- snapshots the code/type/value/discount it applied; refunds use frozen totals.
CREATE TABLE IF NOT EXISTS promotions (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT,
    type TEXT NOT NULL CHECK (type IN ('PERCENT', 'FIXED')),
    value REAL NOT NULL CHECK (value > 0),
    min_subtotal REAL NOT NULL DEFAULT 0 CHECK (min_subtotal >= 0),
    starts_at TEXT,
    ends_at TEXT,
    max_uses INTEGER CHECK (max_uses IS NULL OR max_uses > 0),
    used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS promotion_redemptions (
    id TEXT PRIMARY KEY,
    promotion_id TEXT NOT NULL REFERENCES promotions(id),
    sale_id TEXT NOT NULL REFERENCES sales(id),
    code TEXT NOT NULL,
    discount_amount REAL NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (promotion_id, sale_id)
);

CREATE INDEX IF NOT EXISTS idx_promotion_redemptions_sale ON promotion_redemptions(sale_id);

-- 12. Accounting & Cashflow Ledger
CREATE TABLE IF NOT EXISTS general_expenses (
    id TEXT PRIMARY KEY,
    date TEXT NOT NULL,
    category TEXT NOT NULL,
    amount REAL NOT NULL,
    payment_source TEXT NOT NULL, -- 'REGISTER_CASH', 'BANK_OTHER'
    session_id TEXT REFERENCES register_sessions(id),
    description TEXT,
    created_at TEXT NOT NULL
);

-- Indices for performance & fast lookups
CREATE INDEX IF NOT EXISTS idx_customer_debt_customer ON customer_debt_tickets(customer_id, status);
CREATE INDEX IF NOT EXISTS idx_customer_debt_sale ON customer_debt_tickets(sale_id);
CREATE INDEX IF NOT EXISTS idx_supplier_debt_supplier ON supplier_debt_tickets(supplier_id, status);
CREATE INDEX IF NOT EXISTS idx_supplier_debt_purchase ON supplier_debt_tickets(purchase_id);
CREATE INDEX IF NOT EXISTS idx_sales_date ON sales(date);
CREATE INDEX IF NOT EXISTS idx_sales_customer ON sales(customer_id);
CREATE INDEX IF NOT EXISTS idx_sales_session ON sales(session_id);
CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items(sale_id);
CREATE INDEX IF NOT EXISTS idx_purchases_supplier ON purchases(supplier_id);
CREATE INDEX IF NOT EXISTS idx_purchases_date ON purchases(date);
CREATE INDEX IF NOT EXISTS idx_register_movements_session ON register_cash_movements(session_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_synced_client_id ON sales(synced_from_client_id) WHERE synced_from_client_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_client_request_id ON sales(client_request_id) WHERE client_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_general_expenses_date ON general_expenses(date);
CREATE INDEX IF NOT EXISTS idx_customer_payments_date ON customer_payments(date);
CREATE INDEX IF NOT EXISTS idx_supplier_payments_date ON supplier_payments(date);
CREATE INDEX IF NOT EXISTS idx_refunds_date ON refunds(date);
CREATE INDEX IF NOT EXISTS idx_delivery_notes_sale_id ON delivery_notes(sale_id);

-- 13. Unified Sync Idempotency Table
CREATE TABLE IF NOT EXISTS sync_processed (
    client_id TEXT PRIMARY KEY,
    action_type TEXT NOT NULL,
    processed_at TEXT NOT NULL
);

-- 14. Online Request Idempotency
-- One row per client-generated request id. The primary key is the dedupe;
-- callers insert it inside the same transaction as the business write.
CREATE TABLE IF NOT EXISTS processed_requests (
    request_id TEXT PRIMARY KEY,
    action_type TEXT NOT NULL,
    payload_hash TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('PROCESSING', 'COMPLETED')),
    status_code INTEGER,
    resource_id TEXT,
    response_json TEXT,
    created_at TEXT NOT NULL,
    completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_processed_requests_created ON processed_requests(created_at);
CREATE INDEX IF NOT EXISTS idx_processed_requests_status ON processed_requests(status, created_at);

-- 15. Delivery Zones & Client Orders (Phase 1a)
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
    expected_delivery_date TEXT,
    partially_delivered INTEGER NOT NULL DEFAULT 0,
    delivery_refused INTEGER NOT NULL DEFAULT 0,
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

-- 16. School Supply Lists & Product Bundles (Librairie-Papeterie)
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
    sku_id TEXT NOT NULL REFERENCES skus(id) ON DELETE RESTRICT,
    quantity REAL NOT NULL CHECK (quantity > 0)
);

CREATE INDEX IF NOT EXISTS idx_bundle_items_bundle ON product_bundle_items(bundle_id);

-- 17. Cashiers & Pos Operators
CREATE TABLE IF NOT EXISTS cashiers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    pin TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('CASHIER', 'MANAGER', 'ADMIN')),
    shift_start_time TEXT,
    shift_end_time TEXT,
    auto_shift INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    created_at TEXT NOT NULL
);

-- No seed cashiers: first-run setup creates the first ADMIN from the PIN the
-- owner chooses. Dev/E2E seeds insert their own explicit test profiles.

-- 18. Commercial Paper (Chèques & Traites Bancaires)
CREATE TABLE IF NOT EXISTS commercial_paper (
    id TEXT PRIMARY KEY,
    paper_number TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('CHEQUE', 'TRAITE')),
    direction TEXT NOT NULL CHECK (direction IN ('RECEIVED', 'ISSUED')),
    bank_name TEXT NOT NULL,
    agency TEXT,
    amount REAL NOT NULL CHECK (amount > 0),
    amount_words TEXT NOT NULL,
    drawer_name TEXT NOT NULL,
    payee_name TEXT NOT NULL,
    issue_date TEXT NOT NULL,
    due_date TEXT,
    status TEXT NOT NULL CHECK (status IN ('EN_PORTEFEUILLE', 'DEPOSE', 'ENCAISSE', 'IMPAYE', 'ANNULE')),
    deposit_date TEXT,
    deposit_bank TEXT,
    clearance_date TEXT,
    sale_id TEXT REFERENCES sales(id) ON DELETE SET NULL,
    purchase_id TEXT REFERENCES purchases(id) ON DELETE SET NULL,
    customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
    supplier_id TEXT REFERENCES suppliers(id) ON DELETE SET NULL,
    debt_ticket_id TEXT REFERENCES customer_debt_tickets(id) ON DELETE SET NULL,
    verification_reference TEXT,
    notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_commercial_paper_status ON commercial_paper(status);
CREATE INDEX IF NOT EXISTS idx_commercial_paper_due_date ON commercial_paper(due_date);
CREATE INDEX IF NOT EXISTS idx_commercial_paper_direction ON commercial_paper(direction);

-- 19. Plateforme TEJ & Fiscal Withholding Certificates (Retenue à la Source)
-- A declaration is one generated TEJ file for a period. Certificates point at
-- the declaration that last carried them, while tej_action is the pending
-- action for the next generation (ADD / MODIFY / CANCEL).
CREATE TABLE IF NOT EXISTS tej_declarations (
    id TEXT PRIMARY KEY,
    year INTEGER NOT NULL,
    month INTEGER NOT NULL,
    acte_depot INTEGER NOT NULL CHECK (acte_depot IN (0, 1)),
    status TEXT NOT NULL DEFAULT 'GENERATED'
        CHECK (status IN ('GENERATED', 'FILED', 'ACCEPTED', 'REJECTED', 'SUPERSEDED')),
    file_hash TEXT NOT NULL,
    xml_content TEXT NOT NULL,
    add_count INTEGER NOT NULL DEFAULT 0,
    modify_count INTEGER NOT NULL DEFAULT 0,
    cancel_count INTEGER NOT NULL DEFAULT 0,
    portal_reference TEXT,
    rejection_reason TEXT,
    generated_at TEXT NOT NULL,
    filed_at TEXT,
    accepted_at TEXT,
    rejected_at TEXT,
    created_by TEXT,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tej_declarations_period ON tej_declarations(year, month);
CREATE INDEX IF NOT EXISTS idx_tej_declarations_status ON tej_declarations(status);

CREATE TABLE IF NOT EXISTS tej_declaration_items (
    declaration_id TEXT NOT NULL REFERENCES tej_declarations(id) ON DELETE CASCADE,
    certificate_id TEXT NOT NULL,
    certificate_number TEXT NOT NULL,
    action TEXT NOT NULL CHECK (action IN ('ADD', 'MODIFY', 'CANCEL')),
    PRIMARY KEY (declaration_id, certificate_id)
);

CREATE INDEX IF NOT EXISTS idx_tej_declaration_items_cert ON tej_declaration_items(certificate_id);

CREATE TABLE IF NOT EXISTS withholding_certificates (
    id TEXT PRIMARY KEY,
    certificate_number TEXT UNIQUE NOT NULL,
    direction TEXT NOT NULL CHECK (direction IN ('RECEIVED', 'ISSUED')),
    party_type TEXT NOT NULL CHECK (party_type IN ('CUSTOMER', 'SUPPLIER')),
    party_id TEXT,
    purchase_id TEXT REFERENCES purchases(id) ON DELETE SET NULL,
    party_name TEXT NOT NULL,
    party_tax_id TEXT,
    party_address TEXT,
    party_email TEXT,
    invoice_reference TEXT,
    operation_date TEXT NOT NULL,
    gross_amount REAL NOT NULL CHECK (gross_amount > 0),
    rate_percent REAL NOT NULL CHECK (rate_percent IN (0, 0.5, 1, 1.5, 3, 5, 10, 15)),
    withheld_amount REAL NOT NULL CHECK (withheld_amount >= 0),
    net_amount REAL NOT NULL CHECK (net_amount >= 0),
    amount_words TEXT NOT NULL,
    tej_operation_code TEXT,
    beneficiary_id_type TEXT CHECK (beneficiary_id_type IN ('MF', 'CIN', 'PASSPORT', 'RESIDENCE', 'OTHER')),
    beneficiary_category TEXT CHECK (beneficiary_category IN ('PP', 'PM')),
    beneficiary_resident INTEGER NOT NULL DEFAULT 1 CHECK (beneficiary_resident IN (0, 1)),
    beneficiary_birth_date TEXT,
    beneficiary_country TEXT,
    beneficiary_activity TEXT,
    beneficiary_phone TEXT,
    fiscal_year TEXT,
    cnpc INTEGER NOT NULL DEFAULT 0 CHECK (cnpc IN (0, 1)),
    p_charge INTEGER NOT NULL DEFAULT 0 CHECK (p_charge IN (0, 1)),
    ht_amount REAL,
    vat_rate REAL,
    vat_amount REAL,
    ttc_amount REAL,
    tej_taxes_json TEXT,
    tej_status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (tej_status IN ('DRAFT', 'GENERATED', 'FILED', 'ACCEPTED', 'REJECTED')),
    tej_filed_at TEXT,
    tej_file_hash TEXT,
    tej_action TEXT CHECK (tej_action IN ('ADD', 'MODIFY', 'CANCEL')),
    tej_declaration_id TEXT REFERENCES tej_declarations(id) ON DELETE SET NULL,
    tej_accepted_at TEXT,
    status TEXT NOT NULL CHECK (status IN ('DRAFT', 'VALIDATED', 'DECLARED', 'CANCELLED')),
    notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_withholding_status ON withholding_certificates(status);
CREATE INDEX IF NOT EXISTS idx_withholding_date ON withholding_certificates(operation_date);

-- RS withheld from a supplier invoice reduces the supplier debt without a cash
-- payment: the withheld amount is paid to the tax administration instead.
CREATE TABLE IF NOT EXISTS supplier_withholding_allocations (
    id TEXT PRIMARY KEY,
    supplier_id TEXT NOT NULL REFERENCES suppliers(id),
    purchase_id TEXT REFERENCES purchases(id) ON DELETE SET NULL,
    ticket_id TEXT NOT NULL REFERENCES supplier_debt_tickets(id) ON DELETE CASCADE,
    certificate_id TEXT NOT NULL REFERENCES withholding_certificates(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    amount REAL NOT NULL CHECK (amount > 0),
    reversed_at TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_supplier_withholding_supplier
    ON supplier_withholding_allocations(supplier_id, date);
CREATE INDEX IF NOT EXISTS idx_supplier_withholding_ticket
    ON supplier_withholding_allocations(ticket_id);
CREATE INDEX IF NOT EXISTS idx_supplier_withholding_certificate
    ON supplier_withholding_allocations(certificate_id);



-- 20. Server-side sessions (bearer tokens; hashes only) and audit trail
CREATE TABLE IF NOT EXISTS auth_sessions (
    id TEXT PRIMARY KEY,
    token_hash TEXT UNIQUE NOT NULL,
    cashier_id TEXT,
    cashier_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('ADMIN', 'MANAGER', 'CASHIER')),
    created_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    revoked_at TEXT,
    user_agent TEXT,
    ip TEXT
);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_token ON auth_sessions(token_hash);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_expiry ON auth_sessions(expires_at);

-- Long-lived, revocable device credential for a cashier POS that may be
-- offline for weeks. It can act as a CASHIER session for sales/sync/register
-- but can never satisfy requireAdmin.
CREATE TABLE IF NOT EXISTS device_tokens (
    id TEXT PRIMARY KEY,
    token_hash TEXT UNIQUE NOT NULL,
    cashier_id TEXT NOT NULL REFERENCES cashiers(id),
    device_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    revoked_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_device_tokens_hash ON device_tokens(token_hash);
CREATE INDEX IF NOT EXISTS idx_device_tokens_cashier ON device_tokens(cashier_id, device_id);

-- Short-lived, single-use supervisor approval. The POS cashier keeps their own
-- identity; the grant only records who approved one priced/over-cash action.
-- Only the token hash is stored.
CREATE TABLE IF NOT EXISTS approval_grants (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    scope TEXT NOT NULL,
    session_id TEXT,
    cashier_id TEXT,
    approver_id TEXT NOT NULL,
    approver_name TEXT NOT NULL,
    approver_role TEXT NOT NULL,
    entity_hash TEXT,
    reason_code TEXT,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_approval_grants_expiry ON approval_grants(expires_at);
CREATE INDEX IF NOT EXISTS idx_approval_grants_cashier ON approval_grants(cashier_id, created_at);

CREATE TABLE IF NOT EXISTS audit_log (
    id TEXT PRIMARY KEY,
    at TEXT NOT NULL,
    actor_session_id TEXT,
    actor_cashier_id TEXT,
    actor_name TEXT NOT NULL,
    actor_role TEXT NOT NULL,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT,
    before_json TEXT,
    after_json TEXT,
    metadata_json TEXT,
    device_id TEXT,
    counter_name TEXT,
    register_session_id TEXT,
    severity TEXT NOT NULL DEFAULT 'INFO',
    exception_type TEXT,
    prev_hash TEXT NOT NULL,
    entry_hash TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_log_at ON audit_log(at);
CREATE INDEX IF NOT EXISTS idx_audit_log_entity ON audit_log(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_log_action_at ON audit_log(action, at);
CREATE INDEX IF NOT EXISTS idx_audit_log_exception ON audit_log(exception_type, at);
CREATE INDEX IF NOT EXISTS idx_audit_log_device ON audit_log(device_id, at);

-- ============================================================
-- Catalogue v2: product model → sellable/stockable SKU
-- Kept alongside the legacy catalogue during the inventory-v2 branch.
-- Product is a grouping; skus are the sellable/stockable units.
-- ============================================================

CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
    brand TEXT,
    item_type TEXT NOT NULL DEFAULT 'SIMPLE'
        CHECK (item_type IN ('SIMPLE', 'VARIABLE', 'SERVICE', 'BUNDLE')),
    stock_role TEXT
        CHECK (stock_role IS NULL OR stock_role IN ('GOODS', 'RAW_MATERIAL', 'SEMI_FINISHED', 'FINISHED')),
    bundle_mode TEXT
        CHECK (bundle_mode IS NULL OR bundle_mode IN ('VIRTUAL', 'ASSEMBLED')),
    default_sale_tax_profile_id TEXT REFERENCES tax_profiles(id) ON DELETE SET NULL,
    default_purchase_tax_profile_id TEXT REFERENCES tax_profiles(id) ON DELETE SET NULL,
    attributes_json TEXT,
    image_url TEXT,
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS skus (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    variant_label TEXT,
    variant_key TEXT NOT NULL DEFAULT 'default',
    base_uom TEXT NOT NULL DEFAULT 'pc',
    quantity_precision INTEGER NOT NULL DEFAULT 0 CHECK (quantity_precision BETWEEN 0 AND 6),
    allow_decimal_qty INTEGER CHECK (allow_decimal_qty IS NULL OR allow_decimal_qty IN (0, 1)),
    tax_profile_id TEXT REFERENCES tax_profiles(id) ON DELETE SET NULL,
    purchase_tax_profile_id TEXT REFERENCES tax_profiles(id) ON DELETE SET NULL,
    container_type_id TEXT REFERENCES container_types(id) ON DELETE SET NULL,
    packaging_role TEXT CHECK (packaging_role IS NULL OR packaging_role IN ('BOTTLE', 'CAP', 'LABEL', 'PACKAGING')),
    track_stock INTEGER NOT NULL DEFAULT 1 CHECK (track_stock IN (0, 1)),
    is_sellable INTEGER NOT NULL DEFAULT 1 CHECK (is_sellable IN (0, 1)),
    stock_policy TEXT NOT NULL DEFAULT 'ALLOW_NEGATIVE' CHECK (stock_policy IN ('ALLOW_NEGATIVE', 'BLOCK')),
    track_lots INTEGER NOT NULL DEFAULT 0 CHECK (track_lots IN (0, 1)),
    track_serials INTEGER NOT NULL DEFAULT 0 CHECK (track_serials IN (0, 1)),
    warranty_months INTEGER NOT NULL DEFAULT 0,
    min_stock REAL NOT NULL DEFAULT 0 CHECK (min_stock >= 0),
    retail_price REAL NOT NULL DEFAULT 0 CHECK (retail_price >= 0),
    wholesale_price REAL NOT NULL DEFAULT 0 CHECK (wholesale_price >= 0),
    cost_reference REAL NOT NULL DEFAULT 0 CHECK (cost_reference >= 0),
    image_url TEXT,
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (product_id, variant_key),
    UNIQUE (id, product_id)
);

CREATE INDEX IF NOT EXISTS idx_skus_model ON skus(product_id);
CREATE INDEX IF NOT EXISTS idx_skus_code ON skus(code);
CREATE INDEX IF NOT EXISTS idx_skus_active ON skus(active);
CREATE INDEX IF NOT EXISTS idx_skus_updated_at ON skus(updated_at);
CREATE INDEX IF NOT EXISTS idx_skus_product_active_sellable ON skus(product_id, active, is_sellable);
CREATE INDEX IF NOT EXISTS idx_products_active_name ON products(active, name, id);
CREATE INDEX IF NOT EXISTS idx_products_updated_at ON products(updated_at);
CREATE INDEX IF NOT EXISTS idx_customers_updated_at ON customers(updated_at);

CREATE TABLE IF NOT EXISTS product_options (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    UNIQUE (product_id, code),
    UNIQUE (id, product_id)
);

CREATE TABLE IF NOT EXISTS option_values (
    id TEXT PRIMARY KEY,
    option_id TEXT NOT NULL REFERENCES product_options(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    value TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    UNIQUE (option_id, code),
    UNIQUE (id, option_id)
);

CREATE TABLE IF NOT EXISTS sku_option_values (
    sku_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    option_id TEXT NOT NULL,
    value_id TEXT NOT NULL,
    PRIMARY KEY (sku_id, option_id),
    FOREIGN KEY (sku_id, product_id) REFERENCES skus(id, product_id) ON DELETE CASCADE,
    FOREIGN KEY (option_id, product_id) REFERENCES product_options(id, product_id) ON DELETE CASCADE,
    FOREIGN KEY (value_id, option_id) REFERENCES option_values(id, option_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS sku_uoms (
    id TEXT PRIMARY KEY,
    sku_id TEXT NOT NULL REFERENCES skus(id) ON DELETE CASCADE,
    uom TEXT NOT NULL,
    factor_to_base REAL NOT NULL CHECK (factor_to_base > 0),
    use_for_purchase INTEGER NOT NULL DEFAULT 0 CHECK (use_for_purchase IN (0, 1)),
    use_for_sale INTEGER NOT NULL DEFAULT 1 CHECK (use_for_sale IN (0, 1)),
    retail_price_override REAL CHECK (retail_price_override IS NULL OR retail_price_override >= 0),
    wholesale_price_override REAL CHECK (wholesale_price_override IS NULL OR wholesale_price_override >= 0),
    allow_decimal_qty INTEGER CHECK (allow_decimal_qty IS NULL OR allow_decimal_qty IN (0, 1)),
    created_at TEXT NOT NULL,
    UNIQUE (sku_id, uom),
    UNIQUE (id, sku_id)
);

CREATE TABLE IF NOT EXISTS barcodes (
    id TEXT PRIMARY KEY,
    sku_id TEXT NOT NULL,
    sku_uom_id TEXT NOT NULL,
    barcode TEXT NOT NULL UNIQUE,
    barcode_type TEXT NOT NULL DEFAULT 'EAN' CHECK (barcode_type IN ('EAN', 'ISBN', 'INTERNAL', 'SUPPLIER', 'SCALE')),
    is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
    created_at TEXT NOT NULL,
    FOREIGN KEY (sku_uom_id, sku_id) REFERENCES sku_uoms(id, sku_id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_barcodes_one_primary
    ON barcodes(sku_id) WHERE is_primary = 1;
CREATE INDEX IF NOT EXISTS idx_barcodes_sku ON barcodes(sku_id);

CREATE TABLE IF NOT EXISTS product_identifiers (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    sku_id TEXT REFERENCES skus(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    value TEXT NOT NULL,
    is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
    created_at TEXT NOT NULL,
    UNIQUE (type, value)
);

CREATE INDEX IF NOT EXISTS idx_product_identifiers_product ON product_identifiers(product_id);
CREATE INDEX IF NOT EXISTS idx_product_identifiers_sku ON product_identifiers(sku_id);

CREATE TABLE IF NOT EXISTS price_update_batches (
    id TEXT PRIMARY KEY,
    reason TEXT,
    actor TEXT,
    created_at TEXT NOT NULL,
    reverted_at TEXT,
    reverted_by TEXT
);

CREATE TABLE IF NOT EXISTS sku_price_history (
    id TEXT PRIMARY KEY,
    sku_id TEXT NOT NULL REFERENCES skus(id) ON DELETE CASCADE,
    field TEXT NOT NULL CHECK (field IN ('RETAIL', 'WHOLESALE', 'COST')),
    old_value REAL,
    new_value REAL NOT NULL,
    batch_id TEXT REFERENCES price_update_batches(id) ON DELETE SET NULL,
    reason TEXT,
    changed_by TEXT,
    changed_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sku_price_history_sku ON sku_price_history(sku_id, changed_at);

-- ============================================================
-- Stock ledger (inventory-v2)
-- ============================================================

CREATE TABLE IF NOT EXISTS stock_locations (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'STORE' CHECK (type IN ('STORE', 'WAREHOUSE', 'SHELF', 'PRODUCTION', 'VAN', 'POP_UP', 'MARKET')),
    parent_id TEXT REFERENCES stock_locations(id) ON DELETE SET NULL,
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    created_at TEXT NOT NULL
);

INSERT OR IGNORE INTO stock_locations (id, name, type, parent_id, active, created_at)
VALUES ('loc-main', 'Magasin', 'STORE', NULL, 1, '2026-01-01T00:00:00.000Z');

CREATE TABLE IF NOT EXISTS lots (
    id TEXT PRIMARY KEY,
    sku_id TEXT NOT NULL REFERENCES skus(id) ON DELETE CASCADE,
    lot_code TEXT NOT NULL,
    is_default_lot INTEGER NOT NULL DEFAULT 0 CHECK (is_default_lot IN (0, 1)),
    expiry_date TEXT,
    status TEXT NOT NULL DEFAULT 'AVAILABLE' CHECK (status IN ('AVAILABLE', 'QUARANTINE', 'EXPIRED', 'CONSUMED')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (sku_id, lot_code)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_lots_one_default
    ON lots(sku_id) WHERE is_default_lot = 1;

CREATE INDEX IF NOT EXISTS idx_lots_sku_expiry ON lots(sku_id, expiry_date);

-- Per-unit serial/IMEI identity. The SKU stock ledger still counts quantities;
-- a serial is the identity of one unit and has its own append-only movements.
CREATE TABLE IF NOT EXISTS serials (
    id TEXT PRIMARY KEY,
    sku_id TEXT NOT NULL REFERENCES skus(id) ON DELETE CASCADE,
    purchase_item_id TEXT REFERENCES purchase_items(id) ON DELETE SET NULL,
    serial_number TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'IN_STOCK' CHECK (status IN ('IN_STOCK', 'RESERVED', 'SOLD', 'RETURNED', 'IN_REPAIR', 'SCRAPPED')),
    warranty_until TEXT,
    sold_sale_id TEXT REFERENCES sales(id) ON DELETE SET NULL,
    sold_at TEXT,
    notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (sku_id, serial_number)
);

CREATE INDEX IF NOT EXISTS idx_serials_sku_status ON serials(sku_id, status);
CREATE INDEX IF NOT EXISTS idx_serials_sale ON serials(sold_sale_id);

CREATE TABLE IF NOT EXISTS serial_movements (
    id TEXT PRIMARY KEY,
    serial_id TEXT NOT NULL REFERENCES serials(id) ON DELETE CASCADE,
    at TEXT NOT NULL,
    action TEXT NOT NULL,
    sale_id TEXT,
    refund_id TEXT,
    actor_id TEXT,
    metadata_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_serial_movements_serial ON serial_movements(serial_id, at);

-- Repair tickets (RMA) for a sold serial. The serial status moves with the
-- ticket: SOLD → IN_REPAIR on intake, back to SOLD on return/cancel.
CREATE TABLE IF NOT EXISTS serial_repairs (
    id TEXT PRIMARY KEY,
    ticket_number TEXT NOT NULL UNIQUE,
    serial_id TEXT NOT NULL REFERENCES serials(id) ON DELETE CASCADE,
    sku_id TEXT NOT NULL REFERENCES skus(id),
    sale_id TEXT REFERENCES sales(id) ON DELETE SET NULL,
    customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'RECEIVED' CHECK (status IN ('RECEIVED', 'IN_REPAIR', 'READY', 'RETURNED', 'CANCELLED')),
    fault TEXT NOT NULL,
    notes TEXT,
    received_at TEXT NOT NULL,
    ready_at TEXT,
    returned_at TEXT,
    cancelled_at TEXT,
    created_by TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_serial_repairs_serial ON serial_repairs(serial_id, status);
CREATE INDEX IF NOT EXISTS idx_serial_repairs_status ON serial_repairs(status, received_at);

-- Recall campaigns for a real lot or a sold serial. Targets snapshot the
-- customer contact so a later edit cannot rewrite who was called.
CREATE TABLE IF NOT EXISTS recall_campaigns (
    id TEXT PRIMARY KEY,
    campaign_number TEXT NOT NULL UNIQUE,
    target_type TEXT NOT NULL CHECK (target_type IN ('LOT', 'SERIAL')),
    target_id TEXT NOT NULL,
    target_label TEXT NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'CLOSED')),
    notes TEXT,
    created_by TEXT,
    created_at TEXT NOT NULL,
    closed_by TEXT,
    closed_at TEXT
);

CREATE TABLE IF NOT EXISTS recall_campaign_targets (
    id TEXT PRIMARY KEY,
    campaign_id TEXT NOT NULL REFERENCES recall_campaigns(id) ON DELETE CASCADE,
    customer_id TEXT,
    customer_name TEXT,
    customer_phone TEXT,
    sale_id TEXT,
    sale_item_id TEXT,
    serial_id TEXT,
    lot_id TEXT,
    quantity REAL NOT NULL DEFAULT 0,
    contact_status TEXT NOT NULL DEFAULT 'PENDING'
        CHECK (contact_status IN ('PENDING', 'CONTACTED', 'RETURNED', 'DISMISSED')),
    notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_recall_campaigns_status ON recall_campaigns(status, created_at);
CREATE INDEX IF NOT EXISTS idx_recall_targets_campaign ON recall_campaign_targets(campaign_id, contact_status);

-- Loyalty points: one account per customer and an append-only points ledger.
-- A redemption is a commercial discount on the sale (it reduces the taxable
-- total); earned points are a soft liability, never a payment instrument.
CREATE TABLE IF NOT EXISTS loyalty_accounts (
    customer_id TEXT PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
    points_balance INTEGER NOT NULL DEFAULT 0,
    lifetime_earned INTEGER NOT NULL DEFAULT 0,
    lifetime_redeemed INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS loyalty_transactions (
    id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    sale_id TEXT REFERENCES sales(id) ON DELETE SET NULL,
    refund_id TEXT REFERENCES refunds(id) ON DELETE SET NULL,
    type TEXT NOT NULL CHECK (type IN ('EARN', 'REDEEM', 'REFUND_REVERSAL', 'ADJUST')),
    points INTEGER NOT NULL,
    monetary_value REAL NOT NULL DEFAULT 0,
    note TEXT,
    created_by TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_loyalty_transactions_customer ON loyalty_transactions(customer_id, created_at);
CREATE INDEX IF NOT EXISTS idx_loyalty_transactions_sale ON loyalty_transactions(sale_id);

CREATE TABLE IF NOT EXISTS stock_moves (
    id TEXT PRIMARY KEY,
    sku_id TEXT NOT NULL REFERENCES skus(id) ON DELETE RESTRICT,
    location_id TEXT NOT NULL REFERENCES stock_locations(id) ON DELETE RESTRICT,
    lot_id TEXT NOT NULL REFERENCES lots(id) ON DELETE RESTRICT,
    qty_base REAL NOT NULL CHECK (qty_base <> 0),
    unit_cost REAL NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
    total_cost REAL NOT NULL DEFAULT 0,
    move_type TEXT NOT NULL,
    source_type TEXT,
    source_id TEXT,
    source_line_id TEXT,
    sku_uom_id TEXT REFERENCES sku_uoms(id) ON DELETE RESTRICT,
    qty_entered REAL,
    uom_factor REAL CHECK (uom_factor IS NULL OR uom_factor > 0),
    idempotency_key TEXT UNIQUE,
    reversal_of_id TEXT REFERENCES stock_moves(id) ON DELETE SET NULL,
    stock_origin TEXT NOT NULL DEFAULT 'INVOICE' CHECK (stock_origin IN ('INVOICE', 'NO_INVOICE')),
    created_by TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_stock_moves_sku ON stock_moves(sku_id, created_at);
CREATE INDEX IF NOT EXISTS idx_stock_moves_source ON stock_moves(source_type, source_id);
CREATE INDEX IF NOT EXISTS idx_stock_moves_lot ON stock_moves(lot_id);

CREATE TABLE IF NOT EXISTS stock_levels (
    sku_id TEXT NOT NULL REFERENCES skus(id) ON DELETE CASCADE,
    location_id TEXT NOT NULL REFERENCES stock_locations(id) ON DELETE CASCADE,
    lot_id TEXT NOT NULL REFERENCES lots(id) ON DELETE CASCADE,
    qty REAL NOT NULL DEFAULT 0,
    value REAL NOT NULL DEFAULT 0,
    last_move_id TEXT REFERENCES stock_moves(id) ON DELETE SET NULL,
    PRIMARY KEY (sku_id, location_id, lot_id)
);

CREATE INDEX IF NOT EXISTS idx_stock_levels_sku ON stock_levels(sku_id);

-- Fiscal origin split of the total stock level. Every stock move updates the
-- total cache and exactly one origin pool in the same transaction.
CREATE TABLE IF NOT EXISTS stock_origin_levels (
    sku_id TEXT NOT NULL REFERENCES skus(id) ON DELETE CASCADE,
    location_id TEXT NOT NULL REFERENCES stock_locations(id) ON DELETE CASCADE,
    lot_id TEXT NOT NULL REFERENCES lots(id) ON DELETE CASCADE,
    origin TEXT NOT NULL CHECK (origin IN ('INVOICE', 'NO_INVOICE')),
    qty REAL NOT NULL DEFAULT 0,
    value REAL NOT NULL DEFAULT 0,
    last_move_id TEXT REFERENCES stock_moves(id) ON DELETE SET NULL,
    PRIMARY KEY (sku_id, location_id, lot_id, origin)
);

CREATE INDEX IF NOT EXISTS idx_stock_origin_sku ON stock_origin_levels(sku_id, origin);

-- Catalogue change feed for incremental offline POS sync.
CREATE TABLE IF NOT EXISTS catalog_changes (
    rev INTEGER PRIMARY KEY AUTOINCREMENT,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    op TEXT NOT NULL CHECK (op IN ('UPSERT', 'DELETE')),
    payload_json TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_catalog_changes_entity ON catalog_changes(entity_type, entity_id);

-- Bundle composition. A VIRTUAL bundle has no stock and deducts components at
-- sale; an ASSEMBLED bundle is stocked through production and deducts itself.
CREATE TABLE IF NOT EXISTS bundle_items (
    bundle_sku_id TEXT NOT NULL REFERENCES skus(id) ON DELETE CASCADE,
    component_sku_id TEXT NOT NULL REFERENCES skus(id) ON DELETE RESTRICT,
    qty_base REAL NOT NULL CHECK (qty_base > 0),
    PRIMARY KEY (bundle_sku_id, component_sku_id)
);

-- Optional substitutes for a VIRTUAL bundle component. Online sales pick the
-- first in-stock substitute (priority order) when the component is short;
-- offline/sync replays keep the device's original component.
CREATE TABLE IF NOT EXISTS bundle_item_substitutes (
    id TEXT PRIMARY KEY,
    bundle_sku_id TEXT NOT NULL,
    component_sku_id TEXT NOT NULL,
    substitute_sku_id TEXT NOT NULL REFERENCES skus(id) ON DELETE CASCADE,
    priority INTEGER NOT NULL DEFAULT 1 CHECK (priority > 0),
    created_at TEXT NOT NULL,
    UNIQUE (bundle_sku_id, component_sku_id, substitute_sku_id),
    FOREIGN KEY (bundle_sku_id, component_sku_id)
        REFERENCES bundle_items(bundle_sku_id, component_sku_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_bundle_substitutes
    ON bundle_item_substitutes(bundle_sku_id, component_sku_id, priority);

-- Manufacturing BOM (one versioned recipe per output SKU).
CREATE TABLE IF NOT EXISTS boms (
    id TEXT PRIMARY KEY,
    output_sku_id TEXT NOT NULL REFERENCES skus(id) ON DELETE RESTRICT,
    output_qty REAL NOT NULL CHECK (output_qty > 0),
    version INTEGER NOT NULL DEFAULT 1,
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (output_sku_id, version)
);

CREATE TABLE IF NOT EXISTS bom_lines (
    id TEXT PRIMARY KEY,
    bom_id TEXT NOT NULL REFERENCES boms(id) ON DELETE CASCADE,
    component_sku_id TEXT NOT NULL REFERENCES skus(id) ON DELETE RESTRICT,
    qty_base REAL NOT NULL CHECK (qty_base > 0),
    loss_pct REAL NOT NULL DEFAULT 0 CHECK (loss_pct >= 0 AND loss_pct < 100),
    UNIQUE (bom_id, component_sku_id)
);

CREATE TABLE IF NOT EXISTS production_orders (
    id TEXT PRIMARY KEY,
    bom_id TEXT NOT NULL REFERENCES boms(id) ON DELETE RESTRICT,
    output_sku_id TEXT NOT NULL REFERENCES skus(id) ON DELETE RESTRICT,
    qty_planned REAL NOT NULL CHECK (qty_planned > 0),
    qty_produced REAL NOT NULL DEFAULT 0 CHECK (qty_produced >= 0),
    status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'IN_PROGRESS', 'DONE', 'CANCELLED')),
    input_cost REAL,
    input_cost_source TEXT,
    input_cost_details TEXT,
    reversed_at TEXT,
    reversed_by TEXT,
    location_id TEXT,
    output_lot_id TEXT REFERENCES lots(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- Absolute stock balance changes for offline sync. Rows are pruned; a client
-- behind the oldest retained rev must request a full stock snapshot.
CREATE TABLE IF NOT EXISTS stock_changes (
    rev INTEGER PRIMARY KEY AUTOINCREMENT,
    sku_id TEXT NOT NULL,
    location_id TEXT NOT NULL,
    lot_id TEXT NOT NULL,
    origin TEXT NOT NULL DEFAULT 'INVOICE' CHECK (origin IN ('INVOICE', 'NO_INVOICE')),
    qty REAL NOT NULL,
    value REAL NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_stock_changes_sku ON stock_changes(sku_id);

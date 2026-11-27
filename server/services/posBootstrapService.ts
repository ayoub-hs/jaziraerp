import { listProductModels } from './catalogV2Service.js';
import { round3 } from '../utils/money.js';

type Row = Record<string, any>;

/**
 * Public POS catalogue projection.
 *
 * `/api/sync/pull` is reachable without a session so a fresh device can load a
 * catalogue while it is being paired. Everything in this projection is
 * sellable-catalogue data only: no cost, supplier, purchase or internal
 * attributes. The authenticated payload adds customers, container types and an
 * open-session summary through the other projectors below.
 */
export function projectPublicSku(sku: Row): Row {
  return {
    id: sku.id,
    code: sku.code,
    name: sku.name,
    variant_label: sku.variant_label ?? null,
    base_uom: sku.base_uom,
    retail_price: Number(sku.retail_price) || 0,
    wholesale_price: Number(sku.wholesale_price) || 0,
    stock_quantity: Number(sku.stock_quantity) || 0,
    stock_invoice_quantity: Number(sku.stock_invoice_quantity) || 0,
    stock_libre_quantity: Number(sku.stock_libre_quantity) || 0,
    min_stock: Number(sku.min_stock) || 0,
    stock_policy: sku.stock_policy === 'BLOCK' ? 'BLOCK' : 'ALLOW_NEGATIVE',
    track_stock: Number(sku.track_stock) === 0 ? 0 : 1,
    is_sellable: Number(sku.is_sellable) === 0 ? 0 : 1,
    tax_profile_id: sku.tax_profile_id ?? null,
    container_type_id: sku.container_type_id ?? null,
    active: Number(sku.active) === 0 ? 0 : 1,
    uoms: (Array.isArray(sku.uoms) ? sku.uoms : []).map((uom: Row) => ({
      id: uom.id,
      uom: uom.uom,
      factor_to_base: Number(uom.factor_to_base) || 1,
      use_for_sale: uom.use_for_sale === undefined ? 1 : Number(uom.use_for_sale),
      retail_price_override: uom.retail_price_override ?? null,
      wholesale_price_override: uom.wholesale_price_override ?? null
    })),
    barcodes: (Array.isArray(sku.barcodes) ? sku.barcodes : []).map((barcode: Row) => ({
      barcode: barcode.barcode,
      sku_uom_id: barcode.sku_uom_id ?? null,
      is_primary: Number(barcode.is_primary) === 1 ? 1 : 0
    }))
  };
}

export function projectPublicProduct(model: Row): Row {
  return {
    id: model.id,
    name: model.name,
    category: model.category_name ?? null,
    category_name: model.category_name ?? null,
    item_type: model.item_type || 'SIMPLE',
    active: Number(model.active) === 0 ? 0 : 1,
    skus: (Array.isArray(model.skus) ? model.skus : []).map(projectPublicSku)
  };
}

export function listPublicCatalogue(db: any): Row[] {
  return listProductModels(db, { active: 'all', limit: 10000 }).map(projectPublicProduct);
}

/**
 * Authenticated POS customer projection. Address/phone/MF are needed for the
 * receipt/customer picker; no internal ledger or audit fields are exposed.
 */
export function projectPosCustomer(customer: Row): Row {
  return {
    id: customer.id,
    name: customer.name,
    type: customer.type,
    phone: customer.phone ?? null,
    address: customer.address ?? null,
    city: customer.city ?? null,
    postal_code: customer.postal_code ?? null,
    matricule_fiscal: customer.matricule_fiscal ?? null,
    public_entity: Number(customer.public_entity) === 1 ? 1 : 0,
    // The POS applies the reseller price client-side; the server revalidates
    // every sale line from its own catalogue.
    reseller_discount_percent: Number(customer.reseller_discount_percent) || 0,
    wallet_balance: round3(Number(customer.wallet_balance) || 0),
    credit_limit: customer.credit_limit === null || customer.credit_limit === undefined
      ? null
      : round3(Number(customer.credit_limit) || 0),
    total_debt: round3(Number(customer.total_debt) || 0),
    open_ticket_count: Number(customer.open_ticket_count) || 0
  };
}

export function listPosCustomers(db: any): Row[] {
  const rows = db.prepare(`
    SELECT
      c.id, c.name, c.type, c.phone, c.address, c.city, c.postal_code,
      c.matricule_fiscal, c.public_entity, c.reseller_discount_percent,
      c.wallet_balance, c.credit_limit,
      COALESCE(d.total_debt, 0) AS total_debt,
      COALESCE(d.open_ticket_count, 0) AS open_ticket_count
    FROM customers c
    LEFT JOIN (
      SELECT customer_id,
             SUM(remaining_amount) AS total_debt,
             COUNT(*) AS open_ticket_count
      FROM customer_debt_tickets
      WHERE status IN ('UNPAID', 'PARTIALLY_PAID')
      GROUP BY customer_id
    ) d ON d.customer_id = c.id
    ORDER BY c.name ASC
  `).all() as Row[];
  return rows.map(projectPosCustomer);
}

/** Container types carry no cost; keep only the POS display fields. */
export function projectContainerType(container: Row): Row {
  return {
    id: container.id,
    name: container.name,
    capacity_liters: container.capacity_liters ?? null,
    stock_quantity: Number(container.stock_quantity) || 0,
    active: Number(container.active) === 0 ? 0 : 1,
    total_loaned_out: Number(container.total_loaned_out) || 0
  };
}

export function listPosContainerTypes(db: any): Row[] {
  const rows = db.prepare(`
    SELECT ct.id, ct.name, ct.capacity_liters, ct.stock_quantity, ct.active,
      COALESCE((SELECT SUM(ccl.quantity_owed)
                FROM customer_container_loans ccl
                WHERE ccl.container_type_id = ct.id), 0) AS total_loaned_out
    FROM container_types ct
    ORDER BY ct.name ASC
  `).all() as Row[];
  return rows.map(projectContainerType);
}

/**
 * An OPEN register session is a blind count: expected/counted/variance and the
 * opening float must never reach a client. Only CLOSED sessions may reveal
 * those fields, and they are not part of this pull.
 */
export function projectOpenSession(session: Row): Row {
  return {
    id: session.id,
    session_number: session.session_number,
    counter_name: session.counter_name,
    opened_at: session.opened_at,
    status: session.status
  };
}

export function listOpenSessionSummaries(db: any): Row[] {
  const rows = db.prepare(`
    SELECT id, session_number, counter_name, opened_at, status
    FROM register_sessions
    WHERE status = 'OPEN'
    ORDER BY opened_at ASC
  `).all() as Row[];
  return rows.map(projectOpenSession);
}

import crypto from 'crypto';
import { getDb } from '../db/index.js';
import { round3, addMoney } from '../utils/money.js';
import { businessDateKey, normalizeFilterDay } from '../utils/businessDate.js';
import { normalizePhone } from '../utils/phone.js';
import { ValidationError, validateOrderQuantity } from '../utils/validation.js';
import { completeRequest } from './idempotencyService.js';
import { resolvePrice } from '../../shared/pricing.js';
import { isModuleEnabledInDb } from '../middleware/moduleGuard.js';

export class OrderError extends Error {
  public status: number;
  constructor(message: string, status: number = 400) {
    super(message);
    this.name = 'OrderError';
    this.status = status;
  }
}

export function generateOrderNumber(db: any): string {
  const dateStr = businessDateKey();
  const prefix = `ORD-${dateStr}-`;
  const maxRow: any = db.prepare(`
    SELECT MAX(CAST(SUBSTR(order_number, ?) AS INTEGER)) as max_seq
    FROM client_orders
    WHERE order_number LIKE ?
  `).get(prefix.length + 1, `${prefix}%`);
  const seq = ((Number(maxRow?.max_seq) || 0) + 1).toString().padStart(4, '0');
  return `${prefix}${seq}`;
}

/** Prices and validates the lines of a client order from the catalog. */
export function prepareOrderItems(db: any, rawItems: any[], customer: any) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new ValidationError('La commande doit contenir au moins un article.');
  }

  const itemsToInsert: any[] = [];
  let subtotal = 0;
  const resellerEnabled = isModuleEnabledInDb('reseller', db);

  for (const item of rawItems) {
    if (!item.sku_id) {
      throw new ValidationError("L'identifiant du SKU est obligatoire pour chaque article.");
    }

    const sku: any = db.prepare(`
      SELECT s.*, pm.name as product_name
      FROM skus s JOIN products pm ON pm.id = s.product_id
      WHERE s.id = ?
    `).get(item.sku_id);
    if (!sku) {
      throw new ValidationError(`SKU introuvable: ${item.sku_id}`);
    }
    if (sku.active !== 1 || sku.is_sellable !== 1) {
      throw new ValidationError(`SKU non vendable: ${sku.code}`);
    }

    const qty = validateOrderQuantity(
      item.quantity ?? item.ordered_quantity,
      { name: sku.product_name, size_label: sku.variant_label || sku.base_uom },
      `quantité pour le produit "${sku.product_name}"`
    );

    let uom: any = db.prepare('SELECT * FROM sku_uoms WHERE sku_id = ? ORDER BY factor_to_base ASC LIMIT 1').get(sku.id) || null;
    if (item.uom_id) {
      uom = db.prepare('SELECT * FROM sku_uoms WHERE id = ? AND sku_id = ?').get(item.uom_id, sku.id);
      if (!uom) {
        throw new ValidationError(`Conditionnement introuvable pour le produit: ${sku.product_name}`);
      }
    }
    if (uom && uom.use_for_sale !== 1) {
      throw new ValidationError(`Conditionnement non vendable: ${uom.uom}`);
    }
    const packMultiplier = uom ? Number(uom.factor_to_base) || 1 : 1;

    let containerTypeId: string | null = null;
    if (item.container_type_id) {
      const ct: any = db.prepare('SELECT id FROM container_types WHERE id = ?').get(item.container_type_id);
      if (!ct) {
        throw new ValidationError(`Type de contenant introuvable: ${item.container_type_id}`);
      }
      containerTypeId = ct.id;
    }

    const resolved = resolvePrice({
      sku,
      uom: uom || null,
      customerType: customer?.type || 'RETAIL',
      resellerDiscountPercent: customer?.reseller_discount_percent,
      resellerEnabled
    });
    const unitPriceTtc = resolved.unitPrice;
    const lineTotalTtc = round3(unitPriceTtc * qty);
    subtotal = addMoney(subtotal, lineTotalTtc);

    itemsToInsert.push({
      id: `item-${crypto.randomUUID()}`,
      sku_id: sku.id,
      uom_id: uom?.id || null,
      container_type_id: containerTypeId,
      ordered_quantity: qty,
      delivered_quantity: null,
      pack_multiplier: packMultiplier,
      unit_price_ttc: unitPriceTtc,
      catalog_unit_price_snapshot: unitPriceTtc,
      line_total_ttc: lineTotalTtc,
      notes: item.notes ? String(item.notes).trim() : null
    });
  }

  return { itemsToInsert, subtotalTtc: round3(subtotal) };
}

export type ClientOrderSource = 'MANUAL_ENTRY' | 'PUBLIC_WEB' | 'RESELLER_PORTAL';
export type ClientOrderPaymentPreference = 'CASH_ON_DELIVERY' | 'CREDIT_ACCOUNT';

export interface CreateClientOrderInput {
  source: ClientOrderSource;
  customer: any | null;
  customerName?: unknown;
  customerPhone?: unknown;
  deliveryAddress?: unknown;
  deliveryZoneId?: unknown;
  items?: any[];
  paymentPreference?: unknown;
  loanContainersRequested?: unknown;
  containersRequested?: unknown;
  expectedDeliveryDate?: unknown;
  notes?: unknown;
  /** Per-portal or per-admin key stored on the order (UNIQUE). */
  idempotencyKey: string;
  /** processed_requests claim to complete inside the creation transaction. */
  requestId?: string | null;
}

/**
 * One order-creation core for manual back-office orders and the separate
 * customer portal ingest. It validates the zone, prices from the catalog,
 * enforces the zone minimum, warns on credit exposure and inserts the order +
 * items atomically. The caller owns HTTP parsing and idempotency claiming.
 */
export function createClientOrder(db: any, input: CreateClientOrderInput): any {
  const {
    source,
    customer,
    customerName,
    customerPhone,
    deliveryAddress,
    deliveryZoneId,
    items = [],
    paymentPreference = 'CASH_ON_DELIVERY',
    loanContainersRequested = 0,
    containersRequested = null,
    expectedDeliveryDate = null,
    notes = null,
    idempotencyKey,
    requestId = null
  } = input;

  const idemKey = String(idempotencyKey || '').trim();
  if (!idemKey) {
    throw new OrderError("La clé d'idempotence est obligatoire.");
  }

  const resolvedCustomerName = customerName || customer?.name || null;
  if (!resolvedCustomerName || typeof resolvedCustomerName !== 'string' || !resolvedCustomerName.trim()) {
    throw new OrderError('Le nom du client est obligatoire.');
  }

  const resolvedRawPhone = customerPhone || customer?.phone || null;
  if (!resolvedRawPhone || typeof resolvedRawPhone !== 'string') {
    throw new OrderError('Le numéro de téléphone est obligatoire.');
  }

  let normalizedPhone: string;
  try {
    normalizedPhone = normalizePhone(resolvedRawPhone);
  } catch {
    throw new OrderError('Numéro de téléphone invalide (8 chiffres requis).');
  }

  let expectedDay: string | null = null;
  if (expectedDeliveryDate !== null && expectedDeliveryDate !== undefined && expectedDeliveryDate !== '') {
    expectedDay = normalizeFilterDay(expectedDeliveryDate);
    if (!expectedDay) {
      throw new OrderError('Date de livraison prévue invalide (format AAAA-MM-JJ).');
    }
  }

  if (!deliveryAddress || typeof deliveryAddress !== 'string' || !deliveryAddress.trim()) {
    throw new OrderError("L'adresse de livraison est obligatoire.");
  }

  if (!deliveryZoneId) {
    throw new OrderError('La zone de livraison est obligatoire.');
  }

  const zone: any = db.prepare('SELECT * FROM delivery_zones WHERE id = ?').get(deliveryZoneId);
  if (!zone || zone.active !== 1) {
    throw new OrderError('Zone de livraison introuvable ou inactive.');
  }

  if (!['CASH_ON_DELIVERY', 'CREDIT_ACCOUNT'].includes(String(paymentPreference))) {
    throw new OrderError('Mode de paiement invalide (CASH_ON_DELIVERY ou CREDIT_ACCOUNT requis).');
  }

  if (!customer && paymentPreference === 'CREDIT_ACCOUNT') {
    throw new OrderError('Les commandes à crédit nécessitent un compte client.');
  }

  const prep = prepareOrderItems(db, items, customer);
  const preparedItems = prep.itemsToInsert;
  const subtotalTtc = prep.subtotalTtc;

  if (subtotalTtc < zone.min_order_amount) {
    throw new OrderError(
      `Le montant minimum de commande pour la zone ${zone.name} est de ${zone.min_order_amount.toFixed(3)} DT (actuel: ${subtotalTtc.toFixed(3)} DT).`
    );
  }

  const deliveryFee = round3(Number(zone.delivery_fee) || 0);
  const totalTtc = addMoney(subtotalTtc, deliveryFee);

  let creditWarning = false;
  if (customer && customer.credit_limit !== null && paymentPreference === 'CREDIT_ACCOUNT') {
    const openDebt: any = db.prepare(`
      SELECT COALESCE(SUM(remaining_amount), 0) as debt
      FROM customer_debt_tickets
      WHERE customer_id = ? AND status IN ('UNPAID', 'PARTIALLY_PAID')
    `).get(customer.id);

    const openOrders: any = db.prepare(`
      SELECT COALESCE(SUM(total_ttc), 0) as open_orders_total
      FROM client_orders
      WHERE customer_id = ? AND status IN ('NEW', 'CONFIRMED', 'PREPARING', 'OUT_FOR_DELIVERY') AND payment_preference = 'CREDIT_ACCOUNT'
    `).get(customer.id);

    const totalExposure = addMoney(Number(openDebt?.debt) || 0, Number(openOrders?.open_orders_total) || 0);
    if (addMoney(totalExposure, totalTtc) > customer.credit_limit) {
      creditWarning = true;
    }
  }

  const requestedContainersCount = Array.isArray(containersRequested)
    ? containersRequested.reduce((sum: number, entry: any) => sum + Math.max(0, Number(entry?.quantity) || 0), 0)
    : 0;
  const loanCount = Math.max(0, Number(loanContainersRequested) || 0) || Math.round(requestedContainersCount);

  const orderId = `ord-${crypto.randomUUID()}`;
  const accessToken = crypto.randomBytes(32).toString('hex');
  const now = new Date().toISOString();

  let createdOrder: any = null;

  const createOrderTx = db.transaction(() => {
    const orderNumber = generateOrderNumber(db);

    db.prepare(`
      INSERT INTO client_orders (
        id, order_number, source, customer_id, customer_name, customer_phone,
        delivery_address, delivery_zone_id, subtotal_ttc, delivery_fee, total_ttc,
        payment_preference, loan_containers_requested, expected_delivery_date, notes, status,
        idempotency_key, access_token, created_at, updated_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, 'NEW',
        ?, ?, ?, ?
      )
    `).run(
      orderId, orderNumber, source, customer ? customer.id : null, String(resolvedCustomerName).trim(), normalizedPhone,
      String(deliveryAddress).trim(), zone.id, subtotalTtc, deliveryFee, totalTtc,
      paymentPreference, loanCount, expectedDay, notes ? String(notes).trim() : null,
      idemKey, accessToken, now, now
    );

    const insertItemStmt = db.prepare(`
      INSERT INTO client_order_items (
        id, order_id, sku_id, uom_id, container_type_id,
        ordered_quantity, delivered_quantity, pack_multiplier, unit_price_ttc,
        catalog_unit_price_snapshot, line_total_ttc, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const item of preparedItems) {
      insertItemStmt.run(
        item.id, orderId, item.sku_id, item.uom_id, item.container_type_id,
        item.ordered_quantity, item.delivered_quantity, item.pack_multiplier, item.unit_price_ttc,
        item.catalog_unit_price_snapshot, item.line_total_ttc, item.notes
      );
    }

    const insertedOrder: any = db.prepare('SELECT * FROM client_orders WHERE id = ?').get(orderId);
    createdOrder = {
      ...insertedOrder,
      items: preparedItems,
      credit_warning: creditWarning
    };

    if (requestId) {
      completeRequest(db, requestId, {
        statusCode: 201,
        body: createdOrder,
        resourceId: orderId
      });
    }
  });

  createOrderTx();
  return createdOrder;
}

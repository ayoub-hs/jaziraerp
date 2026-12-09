import crypto from 'crypto';
import { getDb } from '../db/index.js';
import { resolvePrice } from '../../shared/pricing.js';
import { businessDateKey } from '../utils/businessDate.js';
import { amountToFrenchWordsTND } from '../utils/numberToWordsFrench.js';
import { calculateContainersNeeded } from '../utils/container.js';
import { round3 } from '../utils/money.js';
import { assertDocumentNumber } from '../../shared/documentNumber.js';
import { computeSaleTax } from './taxService.js';
import { getSku } from './catalogV2Service.js';
import { recordStockMove, getSkuOriginStock } from './stockLedgerService.js';
import { ensurePeriodOpen, FiscalPeriodError } from './fiscalPeriodService.js';
import { writeAudit } from './auditLog.js';
import { isModuleEnabledInDb } from '../middleware/moduleGuard.js';
import { roleHasCapability, type SessionRole } from '../../shared/roles.js';

export class CatalogV2SaleError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function acceptsClientReceipt(db: any, value: unknown, deviceId: unknown, date: string): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const normalized = value.trim().toUpperCase();
  const match = /^REC-([A-Z0-9]{4,10})-(\d{8})-(\d{4,6})$/.exec(normalized);
  if (!match) return null;
  if (deviceId && String(deviceId).toUpperCase() !== match[1]) return null;
  if (match[2] !== businessDateKey(new Date(date))) return null;
  if (db.prepare('SELECT id FROM sales WHERE receipt_number = ?').get(normalized)) return null;
  return normalized;
}

function receiptNumber(db: any, date: string): string {
  const dateKey = businessDateKey(new Date(date));
  const prefix = `REC-${dateKey}-`;
  for (let i = 0; i < 50; i += 1) {
    const count: any = db.prepare('SELECT COUNT(*) AS c FROM sales WHERE receipt_number LIKE ?').get(`${prefix}%`);
    const value = `${prefix}${String(Number(count?.c || 0) + 1 + i).padStart(4, '0')}`;
    if (!db.prepare('SELECT id FROM sales WHERE receipt_number = ?').get(value)) {
      return assertDocumentNumber(value, 'numéro de ticket');
    }
  }
  throw new CatalogV2SaleError(500, 'Impossible de générer un numéro de ticket.');
}

function ticketNumber(db: any, date: string): string {
  const day = String(date).slice(0, 10).replace(/-/g, '');
  for (let i = 0; i < 20; i += 1) {
    const value = `TKT-V2-${day}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    if (!db.prepare('SELECT id FROM customer_debt_tickets WHERE ticket_number = ?').get(value)) return value;
  }
  throw new CatalogV2SaleError(500, 'Impossible de générer un numéro de dette.');
}

export interface CatalogV2SaleItemInput {
  sku_id: string;
  uom_id?: string | null;
  quantity: number;
  discount_amount?: number;
  unit_price?: number;
  loan_container?: boolean;
  container_type_id?: string | null;
}

export interface CatalogV2SaleInput {
  /** Single-item shorthand, kept for the first vertical-slice API/tests. */
  sku_id?: string;
  uom_id?: string | null;
  quantity?: number;
  items?: CatalogV2SaleItemInput[];
  date?: string;
  customer_id?: string | null;
  session_id?: string | null;
  cash_paid?: number;
  card_paid?: number;
  wallet_paid?: number;
  check_paid?: number;
  traite_paid?: number;
  transfer_paid?: number;
  credit_amount?: number;
  check_number?: string | null;
  check_bank?: string | null;
  traite_number?: string | null;
  traite_bank?: string | null;
  traite_due_date?: string | null;
  transfer_reference?: string | null;
  transfer_bank?: string | null;
  total_discount?: number;
  customer_type?: 'RETAIL' | 'WHOLESALE' | 'RESELLER';
  reseller_discount_percent?: number;
  client_request_id?: string;
  device_id?: string;
  receipt_number?: string;
  cashier_name?: string;
  actor_role?: SessionRole;
  document_type?: 'TICKET' | 'FACTURE';
}

interface SaleLine {
  sku: any;
  uom: any;
  quantity: number;
  factor: number;
  qtyBase: number;
  unitPrice: number;
  discount: number;
  overridden: boolean;
  loanContainer: boolean;
  containerTypeId: string | null;
  lineTotal: number;
  priceSource: string;
  taxLine: any;
}

/**
 * Multi-item SKU sale for the inventory-v2 POS slice. Supports cash, card and
 * customer credit; other tenders remain on the legacy sale path until the full
 * migration.
 */
export function createCatalogV2Sale(db: any = getDb(), input: CatalogV2SaleInput) {
  const rawItems = Array.isArray(input.items) && input.items.length > 0
    ? input.items
    : input.sku_id
      ? [{ sku_id: input.sku_id, uom_id: input.uom_id, quantity: input.quantity ?? 1 }]
      : [];
  if (rawItems.length === 0) throw new CatalogV2SaleError(400, 'Au moins un article est requis.');
  if (input.client_request_id) {
    const existing: any = db.prepare('SELECT id FROM sales WHERE synced_from_client_id = ?').get(input.client_request_id);
    if (existing) return { id: existing.id, sale_id: existing.id, duplicate: true };
  }

  const date = input.date || new Date().toISOString();
  const documentType = String(input.document_type || 'TICKET').toUpperCase() === 'FACTURE' ? 'FACTURE' : 'TICKET';
  const resellerEnabled = isModuleEnabledInDb('reseller', db);
  const containersEnabled = isModuleEnabledInDb('containers', db);
  const instrumentsEnabled = isModuleEnabledInDb('commercial_paper', db);
  try {
    ensurePeriodOpen(db, date);
  } catch (err) {
    if (err instanceof FiscalPeriodError) {
      throw new CatalogV2SaleError(err.status, err.message, err.code);
    }
    throw err;
  }
  const prepared = rawItems.map(item => {
    const sku = getSku(db, String(item.sku_id || ''));
    if (Number(sku.is_sellable) === 0) {
      throw new CatalogV2SaleError(400, 'Ce SKU n’est pas vendable.', 'SKU_NOT_SELLABLE');
    }
    const quantity = Number(item.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new CatalogV2SaleError(400, 'Chaque quantité doit être strictement positive.');
    }
    const uoms = Array.isArray(sku.uoms) ? sku.uoms : [];
    const uom = item.uom_id
      ? uoms.find((row: any) => row.id === item.uom_id)
      : uoms.find((row: any) => row.uom === sku.base_uom) || uoms[0];
    if (!uom) throw new CatalogV2SaleError(400, 'UoM de vente introuvable.');
    if (Number(uom.use_for_sale) !== 1) throw new CatalogV2SaleError(400, 'Cette UoM n’est pas vendable.');
    if (Boolean(item.loan_container) && !containersEnabled) {
      throw new CatalogV2SaleError(422, 'Les consignes sont désactivées.', 'CONTAINERS_DISABLED');
    }
    const factor = Number(uom.factor_to_base) || 1;
    const qtyBase = round3(quantity * factor);
    const price = resolvePrice({
      sku: { retail_price: Number(sku.retail_price), wholesale_price: Number(sku.wholesale_price) },
      uom: {
        factor_to_base: factor,
        retail_price_override: uom.retail_price_override,
        wholesale_price_override: uom.wholesale_price_override
      },
      customerType: input.customer_type || 'RETAIL',
      resellerDiscountPercent: input.reseller_discount_percent || 0,
      resellerEnabled
    });
    const discount = Math.max(0, round3(Number(item.discount_amount) || 0));
    const overridePrice = item.unit_price !== undefined && item.unit_price !== null
      ? round3(Number(item.unit_price))
      : price.unitPrice;
    if (!Number.isFinite(overridePrice) || overridePrice < 0) {
      throw new CatalogV2SaleError(400, 'Prix unitaire invalide.');
    }
    return {
      sku,
      uom,
      quantity,
      factor,
      qtyBase,
      price,
      discount,
      unitPrice: overridePrice,
      overridden: Math.abs(overridePrice - price.unitPrice) > 0.0005,
      loanContainer: Boolean(item.loan_container),
      containerTypeId: item.container_type_id || null,
      lineTotal: round3(Math.max(0, overridePrice * quantity - discount))
    };
  });

  const globalDiscount = Math.max(0, round3(Number(input.total_discount) || 0));
  const tax = computeSaleTax(
    db,
    prepared.map((line, index) => ({
      id: `v2-line-${index + 1}`,
      product_id: null,
      tax_profile_id: line.sku.tax_profile_id,
      line_total: line.lineTotal
    })),
    globalDiscount,
    date
  );

  const lines: SaleLine[] = prepared.map((line, index) => ({
    ...line,
    unitPrice: line.price.unitPrice,
    discount: line.discount,
    overridden: line.overridden,
    loanContainer: line.loanContainer,
    containerTypeId: line.containerTypeId,
    priceSource: line.price.source,
    taxLine: tax.lines[index]
  }));

  const approvalRow: any = db.prepare("SELECT value FROM settings WHERE key = 'pos_price_approval_enabled'").get();
  const approvalEnabled = approvalRow?.value === '1';
  const hasOverride = lines.some(line => line.overridden || line.discount > 0) || globalDiscount > 0;
  if (approvalEnabled && hasOverride && !roleHasCapability(input.actor_role, 'price_override')) {
    throw new CatalogV2SaleError(403, 'Un remise ou une modification de prix requiert l’approbation d’un responsable ou d’un administrateur.', 'APPROVAL_REQUIRED');
  }

  const cash = round3(Number(input.cash_paid) || 0);
  const card = round3(Number(input.card_paid) || 0);
  const wallet = round3(Number(input.wallet_paid) || 0);
  const check = round3(Number(input.check_paid) || 0);
  const traite = round3(Number(input.traite_paid) || 0);
  const transfer = round3(Number(input.transfer_paid) || 0);
  if (!instrumentsEnabled && (check + traite + transfer) > 0) {
    throw new CatalogV2SaleError(
      422,
      'Les chèques, traites et virements sont désactivés.',
      'INSTRUMENTS_DISABLED'
    );
  }
  const credit = round3(Number(input.credit_amount) || 0);
  const receivable = round3(check + traite + credit);
  if ([cash, card, wallet, check, traite, transfer, credit].some(value => value < 0)) {
    throw new CatalogV2SaleError(400, 'Les montants de règlement doivent être positifs.');
  }
  const tendered = round3(cash + card + wallet + check + traite + transfer + credit);
  if (tendered + 0.001 < tax.total_ttc) {
    throw new CatalogV2SaleError(400, `Règlement insuffisant : ${tendered.toFixed(3)} DT pour ${tax.total_ttc.toFixed(3)} DT.`, 'INSUFFICIENT_TENDER');
  }
  if ((receivable > 0 || wallet > 0) && !input.customer_id) {
    throw new CatalogV2SaleError(400, 'Un règlement à crédit, chèque, traite ou portefeuille exige un client.', 'CUSTOMER_REQUIRED');
  }
  let customer: any = null;
  if (input.customer_id) {
    customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(input.customer_id);
    if (!customer) throw new CatalogV2SaleError(404, 'Client introuvable.');
    if (wallet > round3(Number(customer.wallet_balance) || 0)) {
      throw new CatalogV2SaleError(400, 'Solde portefeuille insuffisant.', 'INSUFFICIENT_WALLET');
    }
  }

  const saleId = crypto.randomUUID();
  const receipt = acceptsClientReceipt(db, input.receipt_number, input.device_id, date)
    || receiptNumber(db, date);
  const change = round3(Math.max(0, tendered - tax.total_ttc));
  const appliedCash = round3(Math.max(0, Math.min(cash, tax.total_ttc)));
  const now = new Date().toISOString();

  const negativeStock: string[] = [];
  if (documentType === 'FACTURE') {
    for (const line of lines) {
      if (Number(line.sku.track_stock) !== 1) continue;
      if (line.sku.item_type === 'BUNDLE') {
        throw new CatalogV2SaleError(409, 'Une vente facturée de pack n’est pas prise en charge.', 'BUNDLE_ORIGIN_UNSUPPORTED');
      }
      if (db.prepare('SELECT 1 FROM boms WHERE output_sku_id = ? AND active = 1 LIMIT 1').get(line.sku.id)) {
        throw new CatalogV2SaleError(409, 'Une vente facturée d’un produit fabriqué n’est pas prise en charge.', 'BUNDLE_ORIGIN_UNSUPPORTED');
      }
      const available = getSkuOriginStock(db, line.sku.id, 'INVOICE');
      if (available + 0.0005 < line.qtyBase) {
        throw new CatalogV2SaleError(
          409,
          `Stock facturé insuffisant pour ${line.sku.code} : ${available.toFixed(3)} disponible(s), ${line.qtyBase.toFixed(3)} demandé(s).`,
          'STOCK_FACTURE_INSUFFICIENT'
        );
      }
    }
  }
  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO sales (
        id, receipt_number, session_id, date, customer_id,
        subtotal_ht, tva_rate, tva_amount, fodec_amount, total_ttc, total_discount,
        cash_paid, card_paid, wallet_paid, check_paid, traite_paid, transfer_paid, credit_amount, change_given,
        check_number, check_bank, traite_number, traite_bank, traite_due_date,
        transfer_reference, transfer_bank,
        cashier_name, status, synced_from_client_id, tax_breakdown_json, document_type, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'COMPLETED', ?, ?, ?, ?)
    `).run(
      saleId, receipt, input.session_id || null, date, input.customer_id || null,
      tax.subtotal_ht, tax.tva_rate, tax.tva_amount, tax.fodec_amount, tax.total_ttc, globalDiscount,
      appliedCash, card, wallet, check, traite, transfer, credit, change,
      input.check_number ? String(input.check_number).trim() : null,
      input.check_bank ? String(input.check_bank).trim() : null,
      input.traite_number ? String(input.traite_number).trim() : null,
      input.traite_bank ? String(input.traite_bank).trim() : null,
      input.traite_due_date ? String(input.traite_due_date).trim() : null,
      input.transfer_reference ? String(input.transfer_reference).trim() : null,
      input.transfer_bank ? String(input.transfer_bank).trim() : null,
      input.cashier_name || 'Caisse v2', input.client_request_id || null,
      tax.tax_breakdown_json, documentType, now
    );

    const insertItem = db.prepare(`
      INSERT INTO sale_items (
        id, sale_id, sku_id, uom_id, is_quick_add,
        product_name_snapshot, size_label_snapshot, pack_label_snapshot, barcode_snapshot,
        sku_code_snapshot, variant_label_snapshot, pack_multiplier,
        quantity, qty_entered, qty_base, base_stock_deducted,
        invoice_qty, libre_qty, invoiced_qty, invoice_qty_base, libre_qty_base,
        unit_price, catalog_unit_price, overridden, discount_amount,
        line_total, tax_profile_id, discount_allocated, net_total, tax_total, fodec_amount, tva_amount, tax_breakdown_json
      ) VALUES (?, ?, ?, ?, 0, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const line of lines) {
      const itemId = crypto.randomUUID();
      insertItem.run(
        itemId, saleId, line.sku.id, line.uom.id,
        line.sku.product_name, line.sku.variant_label || line.sku.name,
        (line.sku.barcodes || [])[0]?.barcode || null,
        line.sku.code, line.sku.variant_label,
        line.factor, line.quantity, line.quantity, line.qtyBase, line.qtyBase,
        line.quantity, 0, documentType === 'FACTURE' ? line.quantity : 0, line.qtyBase, 0,
        line.unitPrice, line.unitPrice,
        line.overridden ? 1 : 0, line.discount, line.lineTotal, line.taxLine.tax_profile_id, line.taxLine.discount_allocated,
        line.taxLine.net_total, line.taxLine.tax_total, line.taxLine.fodec_amount, line.taxLine.tva_amount,
        line.taxLine.tax_breakdown_json
      );

      if (line.loanContainer) {
        if (!input.customer_id) throw new CatalogV2SaleError(400, 'Un prêt de consigne exige un client.', 'CUSTOMER_REQUIRED');
        const containerTypeId = line.containerTypeId || line.sku.container_type_id;
        if (containerTypeId) {
          const ct: any = db.prepare('SELECT capacity_liters FROM container_types WHERE id = ?').get(containerTypeId);
          const cQty = calculateContainersNeeded(
            line.quantity,
            line.factor,
            line.sku.variant_label || line.sku.base_uom,
            ct?.capacity_liters ?? null,
            line.sku.name
          );
          if (cQty > 0) {
            db.prepare(`
              INSERT INTO container_transactions (id, date, customer_id, container_type_id, action, quantity, notes, created_at)
              VALUES (?, ?, ?, ?, 'GIVE', ?, ?, ?)
            `).run(crypto.randomUUID(), date, input.customer_id, containerTypeId, cQty, `Prêt vente ${receipt}`, now);
            db.prepare('UPDATE container_types SET stock_quantity = stock_quantity - ? WHERE id = ?').run(cQty, containerTypeId);
            db.prepare(`
              INSERT INTO customer_container_loans (id, customer_id, container_type_id, quantity_owed)
              VALUES (?, ?, ?, ?)
              ON CONFLICT(customer_id, container_type_id)
              DO UPDATE SET quantity_owed = quantity_owed + excluded.quantity_owed
            `).run(crypto.randomUUID(), input.customer_id, containerTypeId, cQty);
          }
        }
      }

      if (line.sku.item_type === 'BUNDLE' && line.sku.bundle_mode === 'VIRTUAL') {
        const components: any[] = db.prepare(`
          SELECT bi.component_sku_id, bi.qty_base, s.track_stock, s.cost_reference
          FROM bundle_items bi JOIN skus s ON s.id = bi.component_sku_id
          WHERE bi.bundle_sku_id = ?
        `).all(line.sku.id);
        if (components.length === 0) {
          throw new CatalogV2SaleError(400, 'Ce bundle virtuel n’a aucun composant.', 'BUNDLE_EMPTY');
        }
        for (const component of components) {
          if (Number(component.track_stock) !== 1) continue;
          recordStockMove(db, {
            skuId: component.component_sku_id,
            qtyBase: -round3(line.qtyBase * Number(component.qty_base)),
            unitCost: Number(component.cost_reference) || 0,
            moveType: 'SALE_BUNDLE_COMPONENT',
            sourceType: 'SALE',
            sourceId: saleId,
            sourceLineId: itemId,
            stockOrigin: 'INVOICE',
            idempotencyKey: `catalog-v2-sale:${saleId}:${component.component_sku_id}`,
            actor: input.cashier_name || null
          });
        }
      } else if (Number(line.sku.track_stock) === 1) {
        const before: any = db.prepare('SELECT COALESCE(SUM(qty), 0) AS qty FROM stock_levels WHERE sku_id = ?').get(line.sku.id);
        if (round3(Number(before?.qty) || 0) - line.qtyBase < 0) negativeStock.push(line.sku.code);
        recordStockMove(db, {
          skuId: line.sku.id,
          qtyBase: -line.qtyBase,
          unitCost: Number(line.sku.cost_reference) || 0,
          moveType: 'SALE',
          sourceType: 'SALE',
          sourceId: saleId,
          sourceLineId: itemId,
          skuUomId: line.uom.id,
          qtyEntered: -line.quantity,
          stockOrigin: 'INVOICE',
          idempotencyKey: `catalog-v2-sale:${saleId}:${itemId}`,
          actor: input.cashier_name || null
        });
      }
    }

    writeAudit(db, {
      cashier_name: input.cashier_name || 'Caisse v2',
      role: 'CASHIER',
      cashier_id: null,
      session_id: input.session_id || null
    } as any, {
      action: 'SALE_CREATED',
      entity_type: 'SALE',
      entity_id: saleId,
      metadata: {
        receipt_number: receipt,
        total_ttc: tax.total_ttc,
        item_count: lines.length,
        items: lines.map(line => ({ sku_id: line.sku.id, qty_base: line.qtyBase }))
      }
    });

    if (wallet > 0 && input.customer_id) {
      db.prepare(`
        UPDATE customers SET wallet_balance = wallet_balance - ?, updated_at = ? WHERE id = ?
      `).run(wallet, now, input.customer_id);
      db.prepare(`
        INSERT INTO customer_wallet_transactions (id, customer_id, date, type, amount, reference_id, notes, created_at)
        VALUES (?, ?, ?, 'SALE_PAYMENT', ?, ?, 'Paiement vente v2', ?)
      `).run(crypto.randomUUID(), input.customer_id, date, -wallet, saleId, now);
    }

    let ticketId: string | null = null;
    if (receivable > 0 && input.customer_id) {
      ticketId = crypto.randomUUID();
      db.prepare(`
        INSERT INTO customer_debt_tickets (
          id, ticket_number, customer_id, sale_id, date,
          total_amount, remaining_amount, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'UNPAID', ?, ?)
      `).run(ticketId, ticketNumber(db, date), input.customer_id, saleId, date, receivable, receivable, now, now);
    }

    const createPaper = (type: 'CHEQUE' | 'TRAITE', amount: number, number: string | null, bank: string | null, dueDate: string | null) => {
      if (amount <= 0) return;
      const paperNumber = number || `${type === 'CHEQUE' ? 'CHQ' : 'TR'}-${receipt}`;
      db.prepare(`
        INSERT INTO commercial_paper (
          id, paper_number, type, direction, bank_name, agency,
          amount, amount_words, drawer_name, payee_name, issue_date, due_date,
          status, sale_id, customer_id, debt_ticket_id, notes, created_at, updated_at
        ) VALUES (?, ?, ?, 'RECEIVED', ?, NULL, ?, ?, ?, 'Caisse v2', ?, ?, 'EN_PORTEFEUILLE', ?, ?, ?, ?, ?, ?)
      `).run(
        crypto.randomUUID(), paperNumber, type, bank || 'BIAT', amount,
        amountToFrenchWordsTND(amount), customer?.name || 'Client v2',
        date, dueDate || date, saleId, input.customer_id, ticketId,
        `Vente v2 ${receipt}`, now, now
      );
    };
    createPaper('CHEQUE', check, input.check_number || null, input.check_bank || null, null);
    createPaper('TRAITE', traite, input.traite_number || null, input.traite_bank || null, input.traite_due_date || null);
  });
  tx();

  const first = lines[0];
  return {
    id: saleId,
    sale_id: saleId,
    receipt_number: receipt,
    sku_id: first.sku.id,
    quantity: first.quantity,
    qty_base: first.qtyBase,
    unit_price: first.unitPrice,
    price_source: first.priceSource,
    total_ttc: tax.total_ttc,
    subtotal_ht: tax.subtotal_ht,
    tva_amount: tax.tva_amount,
    tax_breakdown: tax.tax_breakdown,
    change_given: change,
    wallet_paid: wallet,
    check_paid: check,
    traite_paid: traite,
    transfer_paid: transfer,
    credit_amount: credit,
    items: lines.map(line => ({
      sku_id: line.sku.id,
      sku_code: line.sku.code,
      quantity: line.quantity,
      qty_base: line.qtyBase,
      unit_price: line.unitPrice,
      line_total: line.lineTotal
    })),
    stock_move: first.sku.track_stock === 1 ? { qty_base: -first.qtyBase } : null,
    bundle_virtual: first.sku.item_type === 'BUNDLE' && first.sku.bundle_mode === 'VIRTUAL',
    negative_stock_items: negativeStock,
    duplicate: false
  };
}

import type { Database as DatabaseType } from 'better-sqlite3';
import { DEFAULT_SHOP_NAME } from '../../shared/branding.js';
import { businessDateISO, businessDateKey } from '../utils/businessDate.js';
import { round3 } from '../utils/money.js';
import { nextDocumentNumber } from './documentNumbering.js';
import { completeRequest } from './idempotencyService.js';
import { recordStockMove } from './stockLedgerService.js';
import { getSkuOriginStock } from './stockLedgerService.js';

export class PurchaseReturnError extends Error {
  status: number;
  code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'PurchaseReturnError';
    this.status = status;
    this.code = code;
  }
}

export interface PurchaseReturnItemInput {
  purchase_item_id: string;
  quantity: number;
  /** Serial/IMEI units leaving for the supplier (one per returned unit). */
  serial_ids?: string[];
}

export interface CreatePurchaseReturnInput {
  purchaseId: string;
  date: string;
  reason: string;
  notes?: string | null;
  items: PurchaseReturnItemInput[];
  requestId?: string | null;
  actor?: string | null;
  shop?: {
    shop_name?: string;
    shop_address?: string;
    shop_phone?: string;
    tax_id?: string;
  };
}

interface TaxComponent {
  kind?: string;
  code?: string;
  rate?: number;
  recoverable?: number;
  base?: number;
  amount?: number;
  [key: string]: unknown;
}

function parseBreakdown(raw: unknown): TaxComponent[] {
  if (typeof raw !== 'string' || raw.trim() === '') return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function componentKey(component: TaxComponent): string {
  return [
    String(component.kind || ''),
    String(component.code || ''),
    component.rate === undefined || component.rate === null ? '' : String(component.rate),
    String(component.recoverable ?? '')
  ].join('|');
}

function cumulativeAmount(
  original: number,
  previous: number,
  previousQty: number,
  returnedQty: number,
  originalQty: number
): number {
  const target = round3((original * (previousQty + returnedQty)) / originalQty);
  return Math.max(0, round3(target - previous));
}

export interface PurchaseReturnResult {
  return: any;
  items: any[];
  supplier_credit_balance: number;
}

/**
 * Creates an internal supplier credit note (avoir fournisseur) for a purchase.
 *
 * Quantities are checked against the original purchase minus prior returns.
 * Monetary and tax amounts are prorated from the stored purchase line, and a
 * final return of the remaining quantity lands exactly on the original line
 * totals (no cumulative rounding drift).
 */
function baseQuantityForLine(line: any): number {
  const entered = Number(line.quantity_returned) || 0;
  const original = Number(line.quantity) || 0;
  const base = Number(line.qty_base) || 0;
  return original > 0 && base > 0 ? round3(entered * base / original) : entered;
}

export function createPurchaseReturn(
  db: DatabaseType,
  input: CreatePurchaseReturnInput
): PurchaseReturnResult {
  const reason = String(input.reason || '').trim();
  if (!reason) {
    throw new PurchaseReturnError(400, 'Le motif du retour est obligatoire.');
  }
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new PurchaseReturnError(400, 'Au moins un article retourné est requis.');
  }

  const purchase: any = db.prepare(`
    SELECT p.*, s.name as supplier_name, s.matricule_fiscal as supplier_tax_id,
      s.address as supplier_address
    FROM purchases p
    JOIN suppliers s ON s.id = p.supplier_id
    WHERE p.id = ?
  `).get(input.purchaseId);
  if (!purchase) {
    throw new PurchaseReturnError(404, 'Achat introuvable.');
  }
  if (purchase.voided_at) {
    throw new PurchaseReturnError(409, 'Cet achat est annulé ; aucun retour supplémentaire n’est possible.', 'PURCHASE_VOIDED');
  }
  const isFiscal = Number(purchase.has_invoice) === 0 ? 0 : 1;
  const stockOrigin = isFiscal === 1 ? 'INVOICE' : 'NO_INVOICE';

  if (businessDateISO(new Date(input.date)) < businessDateISO(new Date(purchase.date))) {
    throw new PurchaseReturnError(400, 'La date du retour ne peut pas précéder la date de l’achat.');
  }

  const seen = new Set<string>();
  const lines: any[] = [];
  let subtotalHt = 0;
  let tvaAmount = 0;
  let otherTaxAmount = 0;
  let taxAmount = 0;
  let nonRecoverableTaxAmount = 0;
  let totalTtc = 0;
  const headerComponents = new Map<string, TaxComponent>();

  for (const requested of input.items) {
    const purchaseItemId = String(requested.purchase_item_id || '').trim();
    if (!purchaseItemId) {
      throw new PurchaseReturnError(400, 'Identifiant de ligne d’achat manquant.');
    }
    if (seen.has(purchaseItemId)) {
      throw new PurchaseReturnError(400, 'Un article ne peut apparaître qu’une fois dans le retour.');
    }
    seen.add(purchaseItemId);

    const quantity = round3(Number(requested.quantity));
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new PurchaseReturnError(400, 'Chaque quantité retournée doit être supérieure à zéro.');
    }

    const item: any = db.prepare(`
      SELECT pi.*, COALESCE(pr.name, sk.name) as item_name
      FROM purchase_items pi
      JOIN skus sk ON pi.sku_id = sk.id
      LEFT JOIN products pr ON pr.id = sk.product_id
      WHERE pi.id = ? AND pi.purchase_id = ?
    `).get(purchaseItemId, input.purchaseId);
    if (!item) {
      throw new PurchaseReturnError(404, 'Ligne d’achat introuvable pour ce retour.');
    }
    const itemSerials = db.prepare(
      'SELECT id, serial_number, status FROM serials WHERE purchase_item_id = ? ORDER BY serial_number ASC'
    ).all(purchaseItemId) as Array<{ id: string; serial_number: string; status: string }>;
    const requestedSerialIds = Array.isArray(requested.serial_ids)
      ? requested.serial_ids.map(value => String(value)).filter(Boolean)
      : [];
    if (itemSerials.length > 0) {
      if (Math.abs(quantity - Math.round(quantity)) > 0.0005) {
        throw new PurchaseReturnError(400, 'Un article sérialisé se retourne en unités entières.', 'SERIAL_QUANTITY_NOT_INTEGER');
      }
      if (requestedSerialIds.length !== Math.round(quantity)) {
        throw new PurchaseReturnError(
          400,
          `Séries à retourner pour ${item.item_name || 'cet article'}: ${requestedSerialIds.length} sélectionnée(s) pour ${Math.round(quantity)} unité(s).`,
          'SERIAL_SELECTION_REQUIRED'
        );
      }
      if (new Set(requestedSerialIds).size !== requestedSerialIds.length) {
        throw new PurchaseReturnError(400, 'Une série est sélectionnée deux fois.', 'SERIAL_DUPLICATE_IN_LINE');
      }
      const byId = new Map(itemSerials.map(serial => [serial.id, serial]));
      for (const serialId of requestedSerialIds) {
        const serial = byId.get(serialId);
        if (!serial) {
          throw new PurchaseReturnError(400, 'Une série sélectionnée n’appartient pas à cette ligne d’achat.', 'SERIAL_NOT_FOUND');
        }
        if (serial.status !== 'IN_STOCK') {
          throw new PurchaseReturnError(
            409,
            `La série ${serial.serial_number} n’est pas en stock (${serial.status}).`,
            'SERIAL_NOT_AVAILABLE'
          );
        }
      }
    } else if (requestedSerialIds.length > 0) {
      throw new PurchaseReturnError(400, 'Cette ligne d’achat ne suit pas les numéros de série.', 'SERIALS_NOT_TRACKED');
    }

    const originalQty = Number(item.quantity);
    if (!Number.isFinite(originalQty) || originalQty <= 0) {
      throw new PurchaseReturnError(409, `Quantité d’origine invalide pour ${item.item_name || 'cet article'}.`);
    }

    const prior: any = db.prepare(`
      SELECT
        COALESCE(SUM(quantity_returned), 0) as quantity,
        COALESCE(SUM(subtotal_ht), 0) as subtotal_ht,
        COALESCE(SUM(tva_amount), 0) as tva_amount,
        COALESCE(SUM(other_tax_amount), 0) as other_tax_amount,
        COALESCE(SUM(tax_total), 0) as tax_total,
        COALESCE(SUM(non_recoverable_tax_total), 0) as non_recoverable_tax_total,
        COALESCE(SUM(line_total_ttc), 0) as line_total_ttc
      FROM purchase_return_items
      WHERE purchase_item_id = ?
    `).get(purchaseItemId);
    const previousQty = Number(prior?.quantity) || 0;
    if (previousQty + quantity > originalQty + 0.0005) {
      throw new PurchaseReturnError(
        409,
        `Quantité retournée supérieure au restant pour ${item.item_name || 'cet article'} ` +
        `(déjà retourné: ${round3(previousQty)}, acheté: ${round3(originalQty)}).`
      );
    }

    const lineSubtotal = isFiscal === 1
      ? cumulativeAmount(Number(item.subtotal_ht) || 0, Number(prior?.subtotal_ht) || 0, previousQty, quantity, originalQty)
      : cumulativeAmount(
          Number(item.subtotal_ht) || Number(item.total_cost) || 0,
          Number(prior?.subtotal_ht) || 0,
          previousQty,
          quantity,
          originalQty
        );
    const lineTva = isFiscal === 1
      ? cumulativeAmount(Number(item.tva_amount) || 0, Number(prior?.tva_amount) || 0, previousQty, quantity, originalQty)
      : 0;
    const lineOtherTax = isFiscal === 1
      ? cumulativeAmount(Number(item.other_tax_amount) || 0, Number(prior?.other_tax_amount) || 0, previousQty, quantity, originalQty)
      : 0;
    const lineTaxTotal = isFiscal === 1
      ? cumulativeAmount(Number(item.tax_total) || 0, Number(prior?.tax_total) || 0, previousQty, quantity, originalQty)
      : 0;
    const lineNonRecoverable = isFiscal === 1
      ? cumulativeAmount(Number(item.non_recoverable_tax_total) || 0, Number(prior?.non_recoverable_tax_total) || 0, previousQty, quantity, originalQty)
      : 0;
    const lineTotalTtc = isFiscal === 1
      ? cumulativeAmount(Number(item.line_total_ttc) || Number(item.total_cost) || 0, Number(prior?.line_total_ttc) || 0, previousQty, quantity, originalQty)
      : lineSubtotal;

    const priorComponents = new Map<string, TaxComponent>();
    const priorRows = db.prepare(`
      SELECT tax_breakdown_json FROM purchase_return_items WHERE purchase_item_id = ?
    `).all(purchaseItemId) as Array<{ tax_breakdown_json: string | null }>;
    for (const row of priorRows) {
      for (const component of parseBreakdown(row.tax_breakdown_json)) {
        const key = componentKey(component);
        const current = priorComponents.get(key) || { ...component, base: 0, amount: 0 };
        current.base = round3((Number(current.base) || 0) + (Number(component.base) || 0));
        current.amount = round3((Number(current.amount) || 0) + (Number(component.amount) || 0));
        priorComponents.set(key, current);
      }
    }

    const lineComponents: TaxComponent[] = [];
    if (isFiscal === 1) {
      for (const component of parseBreakdown(item.tax_breakdown_json)) {
        const key = componentKey(component);
        const previous = priorComponents.get(key);
        const originalBase = component.base === undefined || component.base === null
          ? Number(item.subtotal_ht) || 0
          : Number(component.base) || 0;
        const lineComponent: TaxComponent = {
          ...component,
          base: cumulativeAmount(originalBase, Number(previous?.base) || 0, previousQty, quantity, originalQty),
          amount: cumulativeAmount(Number(component.amount) || 0, Number(previous?.amount) || 0, previousQty, quantity, originalQty)
        };
        lineComponents.push(lineComponent);

        const aggregate = headerComponents.get(key) || { ...lineComponent, base: 0, amount: 0 };
        aggregate.base = round3((Number(aggregate.base) || 0) + Number(lineComponent.base || 0));
        aggregate.amount = round3((Number(aggregate.amount) || 0) + Number(lineComponent.amount || 0));
        headerComponents.set(key, aggregate);
      }
    }

    const baseQuantity = round3(
      quantity * (Number(item.qty_base) || Number(item.quantity) || 1) / (Number(item.quantity) || 1)
    );
    const stockRow: any = db.prepare(`
      SELECT sk.name FROM skus sk WHERE sk.id = ?
    `).get(item.sku_id);
    if (!stockRow) {
      throw new PurchaseReturnError(404, `Article introuvable en stock: ${item.item_name || ''}`);
    }
    const totalRow: any = db.prepare(`
      SELECT COALESCE(SUM(qty), 0) AS qty FROM stock_levels WHERE sku_id = ?
    `).get(item.sku_id);
    const totalAvailable = Number(totalRow?.qty) || 0;
    const originAvailable = getSkuOriginStock(db, item.sku_id, stockOrigin);
    const availableOrigin = Math.min(totalAvailable, originAvailable);
    if (availableOrigin + 0.0005 < baseQuantity) {
      throw new PurchaseReturnError(
        409,
        `Stock insuffisant — stock ${stockOrigin === 'INVOICE' ? 'facturé' : 'libre'} pour ${item.item_name || stockRow.name} : ` +
        `disponible ${round3(availableOrigin)}, retour demandé ${baseQuantity}.`
      );
    }

    subtotalHt = round3(subtotalHt + lineSubtotal);
    tvaAmount = round3(tvaAmount + lineTva);
    otherTaxAmount = round3(otherTaxAmount + lineOtherTax);
    taxAmount = round3(taxAmount + lineTaxTotal);
    nonRecoverableTaxAmount = round3(nonRecoverableTaxAmount + lineNonRecoverable);
    totalTtc = round3(totalTtc + lineTotalTtc);

    lines.push({
      purchase_item_id: purchaseItemId,
      sku_id: item.sku_id,
      uom_id: item.uom_id,
      lot_id: item.lot_id || null,
      serial_ids: requestedSerialIds,
      item_name: item.item_name || 'Article',
      quantity_returned: quantity,
      quantity: originalQty,
      qty_base: item.qty_base,
      unit_cost: round3(Number(item.unit_cost) || 0),
      subtotal_ht: lineSubtotal,
      tva_amount: lineTva,
      other_tax_amount: lineOtherTax,
      tax_total: lineTaxTotal,
      non_recoverable_tax_total: lineNonRecoverable,
      line_total_ttc: lineTotalTtc,
      tax_breakdown_json: JSON.stringify(lineComponents)
    });
  }

  const headerBreakdown = [...headerComponents.values()];
  const recoverableTaxAmount = round3(
    headerBreakdown
      .filter(component => Number(component.recoverable) !== 0)
      .reduce((sum, component) => sum + (Number(component.amount) || 0), 0)
  );

  const debtTicket: any = db.prepare(`
    SELECT * FROM supplier_debt_tickets WHERE purchase_id = ? ORDER BY date ASC LIMIT 1
  `).get(input.purchaseId);
  const debtReduced = debtTicket
    ? round3(Math.min(totalTtc, Number(debtTicket.remaining_amount) || 0))
    : 0;
  const creditAdded = round3(totalTtc - debtReduced);

  const id = crypto.randomUUID();
  const returnNumber = nextDocumentNumber(db, {
    documentType: isFiscal === 1 ? 'PURCHASE_RETURN' : 'PURCHASE_RETURN_INTERNAL',
    prefix: isFiscal === 1 ? 'AVF' : 'RET',
    periodKey: businessDateKey(new Date(input.date)),
    padding: 4
  });
  const now = new Date().toISOString();
  const shopSupplier = {
    name: purchase.supplier_name,
    taxId: purchase.supplier_tax_id || null,
    address: purchase.supplier_address || null
  };
  const shopSnapshot = {
    name: input.shop?.shop_name || DEFAULT_SHOP_NAME,
    address: input.shop?.shop_address || null,
    phone: input.shop?.shop_phone || null,
    taxId: input.shop?.tax_id || null
  };

  let result: PurchaseReturnResult | null = null;

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO purchase_returns (
        id, return_number, purchase_id, supplier_id, date, reason,
        is_fiscal,
        supplier_name, supplier_tax_id, supplier_address,
        shop_name, shop_address, shop_phone, shop_tax_id,
        purchase_number, purchase_date,
        subtotal_ht, tva_amount, other_tax_amount, tax_amount,
        recoverable_tax_amount, non_recoverable_tax_amount, total_ttc,
        tax_profile_id, tax_breakdown_json, debt_reduced, credit_added,
        notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      returnNumber,
      input.purchaseId,
      purchase.supplier_id,
      input.date,
      reason,
      isFiscal,
      shopSupplier.name,
      shopSupplier.taxId,
      shopSupplier.address,
      shopSnapshot.name,
      shopSnapshot.address,
      shopSnapshot.phone,
      shopSnapshot.taxId,
      purchase.purchase_number,
      purchase.date,
      subtotalHt,
      tvaAmount,
      otherTaxAmount,
      taxAmount,
      recoverableTaxAmount,
      nonRecoverableTaxAmount,
      totalTtc,
      isFiscal === 1 ? (purchase.tax_profile_id || null) : null,
      headerBreakdown.length > 0 ? JSON.stringify(headerBreakdown) : null,
      debtReduced,
      creditAdded,
      input.notes ? String(input.notes).trim() : null,
      now
    );

    const insertItem = db.prepare(`
      INSERT INTO purchase_return_items (
        id, return_id, purchase_item_id, sku_id, uom_id,
        item_name, quantity_returned, unit_cost, subtotal_ht, tva_amount,
        other_tax_amount, tax_total, non_recoverable_tax_total, line_total_ttc,
        tax_breakdown_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const line of lines) {
      insertItem.run(
        crypto.randomUUID(),
        id,
        line.purchase_item_id,
        line.sku_id,
        line.uom_id,
        line.item_name,
        line.quantity_returned,
        line.unit_cost,
        line.subtotal_ht,
        line.tva_amount,
        line.other_tax_amount,
        line.tax_total,
        line.non_recoverable_tax_total,
        line.line_total_ttc,
        line.tax_breakdown_json
      );

      recordStockMove(db, {
        skuId: line.sku_id,
        qtyBase: -baseQuantityForLine(line),
        unitCost: Number(line.unit_cost) || 0,
        useProvidedCost: true,
        moveType: 'PURCHASE_RETURN',
        sourceType: 'PURCHASE_RETURN',
        sourceId: id,
        lotId: line.lot_id || null,
        skuUomId: line.uom_id || null,
        qtyEntered: -Number(line.quantity_returned),
        stockOrigin,
        idempotencyKey: `purchase-return:${id}:${line.purchase_item_id}`
      });

      for (const serialId of line.serial_ids || []) {
        db.prepare("UPDATE serials SET status = 'SCRAPPED', updated_at = ? WHERE id = ?")
          .run(now, serialId);
        db.prepare(`
          INSERT INTO serial_movements (id, serial_id, at, action, actor_id, metadata_json)
          VALUES (?, ?, ?, 'RETURNED_TO_SUPPLIER', ?, ?)
        `).run(
          crypto.randomUUID(),
          serialId,
          now,
          input.actor || null,
          JSON.stringify({ return_id: id, return_number: returnNumber })
        );
      }
    }

    if (debtTicket && debtReduced > 0) {
      const newRemaining = round3(Number(debtTicket.remaining_amount) - debtReduced);
      const newStatus = newRemaining === 0
        ? 'PAID'
        : newRemaining < Number(debtTicket.total_amount)
        ? 'PARTIALLY_PAID'
        : 'UNPAID';
      db.prepare(`
        UPDATE supplier_debt_tickets
        SET remaining_amount = ?, status = ?, updated_at = ?
        WHERE id = ?
      `).run(newRemaining, newStatus, now, debtTicket.id);
    }

    if (creditAdded > 0) {
      db.prepare(`
        UPDATE suppliers
        SET credit_balance = credit_balance + ?, updated_at = ?
        WHERE id = ?
      `).run(creditAdded, now, purchase.supplier_id);
    }

    const returnRow: any = db.prepare('SELECT * FROM purchase_returns WHERE id = ?').get(id);
    const itemRows = db.prepare(`
      SELECT * FROM purchase_return_items WHERE return_id = ? ORDER BY rowid ASC
    `).all(id) as any[];
    const supplier: any = db.prepare('SELECT credit_balance FROM suppliers WHERE id = ?')
      .get(purchase.supplier_id);
    result = {
      return: returnRow,
      items: itemRows,
      supplier_credit_balance: round3(Number(supplier?.credit_balance) || 0)
    };

    if (input.requestId) {
      completeRequest(db, input.requestId, {
        statusCode: 201,
        resourceId: id,
        body: result
      });
    }
  });

  tx();
  if (!result) {
    throw new PurchaseReturnError(500, 'Échec de la création du retour fournisseur.');
  }
  return result;
}

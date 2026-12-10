import crypto from 'crypto';
import { getDb } from '../db/index.js';
import { round3 } from '../utils/money.js';
import { computePurchaseTax } from './taxService.js';
import { getSku } from './catalogV2Service.js';
import { recordStockMove, resolvePurchaseLot } from './stockLedgerService.js';

export class CatalogV2PurchaseError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function purchaseNumber(db: any, date: string): string {
  const day = String(date).slice(0, 10).replace(/-/g, '');
  for (let i = 0; i < 20; i += 1) {
    const value = `ACH-${day}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    if (!db.prepare('SELECT id FROM purchases WHERE purchase_number = ?').get(value)) return value;
  }
  throw new CatalogV2PurchaseError(500, 'Impossible de générer un numéro d’achat.');
}

export interface CatalogV2PurchaseInput {
  supplier_id: string;
  date?: string;
  payment_status?: 'PAID' | 'CREDIT';
  has_invoice?: boolean | number;
  notes?: string;
  items: Array<{
    sku_id: string;
    quantity: number;
    unit_cost: number;
    uom_id?: string | null;
    lot_code?: string | null;
    expiry_date?: string | null;
    serial_numbers?: string[] | null;
  }>;
}

/**
 * Minimal SKU-based purchase receipt for the inventory-v2 slice. It writes a
 * purchase header/lines, supplier debt and one inbound stock move per SKU.
 * It intentionally does not cover cheque/traite or purchase returns yet.
 */
export function createCatalogV2Purchase(db: any = getDb(), input: CatalogV2PurchaseInput) {
  const supplierId = String(input.supplier_id || '');
  const supplier: any = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(supplierId);
  if (!supplier) throw new CatalogV2PurchaseError(404, 'Fournisseur introuvable.');
  const date = input.date || new Date().toISOString();
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new CatalogV2PurchaseError(400, 'Au moins une ligne d’achat est requise.');
  }
  const paymentStatus = input.payment_status || 'CREDIT';
  if (paymentStatus !== 'PAID' && paymentStatus !== 'CREDIT') {
    throw new CatalogV2PurchaseError(400, 'payment_status doit être PAID ou CREDIT.');
  }
  const hasInvoice = input.has_invoice === false || input.has_invoice === 0 ? 0 : 1;
  const stockOrigin = hasInvoice === 1 ? 'INVOICE' : 'NO_INVOICE';

  const lines = input.items.map(item => {
    const sku = getSku(db, String(item.sku_id || ''));
    const uom = item.uom_id
      ? (sku.uoms || []).find((row: any) => row.id === item.uom_id)
      : (sku.uoms || []).find((row: any) => row.uom === sku.base_uom) || (sku.uoms || [])[0];
    if (!uom) throw new CatalogV2PurchaseError(400, 'UoM d’achat introuvable.');
    const qty = Number(item.quantity);
    const unitCost = Number(item.unit_cost);
    if (!Number.isFinite(qty) || qty <= 0) throw new CatalogV2PurchaseError(400, 'Quantité d’achat invalide.');
    if (!Number.isFinite(unitCost) || unitCost < 0) throw new CatalogV2PurchaseError(400, 'Coût unitaire invalide.');
    const factor = Number(uom.factor_to_base) || 1;
    const qtyBase = round3(qty * factor);
    const lotCode = item.lot_code === null || item.lot_code === undefined ? '' : String(item.lot_code).trim();
    const expiryDate = item.expiry_date === null || item.expiry_date === undefined || String(item.expiry_date).trim() === ''
      ? null
      : String(item.expiry_date).trim();
    if (Number(sku.track_lots) === 1) {
      if (!lotCode) {
        throw new CatalogV2PurchaseError(400, `Un numéro de lot est obligatoire pour ${sku.name}.`, 'LOT_REQUIRED');
      }
      if (expiryDate && !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) {
        throw new CatalogV2PurchaseError(400, 'expiry_date doit être YYYY-MM-DD.', 'INVALID_LOT_EXPIRY');
      }
    } else if (lotCode || expiryDate) {
      throw new CatalogV2PurchaseError(400, `Ce SKU ne suit pas les lots: ${sku.name}.`, 'LOTS_NOT_TRACKED');
    }
    const serialNumbers = (Array.isArray(item.serial_numbers) ? item.serial_numbers : [])
      .map(value => String(value ?? '').trim())
      .filter(Boolean);
    if (Number(sku.track_serials) === 1) {
      const expectedSerials = Math.round(qtyBase);
      if (Math.abs(qtyBase - expectedSerials) > 0.0005) {
        throw new CatalogV2PurchaseError(400, `Un article sérialisé s’achète en unités entières: ${sku.name}.`, 'SERIAL_QUANTITY_NOT_INTEGER');
      }
      if (serialNumbers.length !== expectedSerials) {
        throw new CatalogV2PurchaseError(
          400,
          `Séries / IMEI de ${sku.name}: ${serialNumbers.length} fourni(s) pour ${expectedSerials} unité(s).`,
          'SERIAL_COUNT_MISMATCH'
        );
      }
      if (new Set(serialNumbers).size !== serialNumbers.length) {
        throw new CatalogV2PurchaseError(400, `Un numéro de série est répété sur la ligne ${sku.name}.`, 'SERIAL_DUPLICATE_IN_LINE');
      }
      const placeholders = serialNumbers.map(() => '?').join(',');
      const existing: any = db.prepare(`
        SELECT serial_number FROM serials WHERE sku_id = ? AND serial_number IN (${placeholders}) LIMIT 1
      `).get(sku.id, ...serialNumbers);
      if (existing) {
        throw new CatalogV2PurchaseError(409, `La série ${existing.serial_number} est déjà enregistrée pour ${sku.name}.`, 'SERIAL_EXISTS');
      }
    } else if (serialNumbers.length > 0) {
      throw new CatalogV2PurchaseError(400, `Ce SKU ne suit pas les numéros de série: ${sku.name}.`, 'SERIALS_NOT_TRACKED');
    }
    return {
      sku,
      uom,
      qty,
      unitCost: round3(unitCost),
      qtyBase,
      lineTotal: round3(qty * unitCost),
      lotCode: lotCode || null,
      expiryDate,
      serialNumbers,
      taxProfileId: sku.purchase_tax_profile_id || sku.tax_profile_id || null
    };
  });

  const tax = hasInvoice === 1
    ? computePurchaseTax(
        db,
        lines.map((line, index) => ({
          id: `line-${index + 1}`,
          quantity: line.qty,
          unit_cost: line.unitCost,
          line_total: line.lineTotal,
          tax_profile_id: line.taxProfileId
        })),
        date
      )
    : {
        lines: lines.map(line => ({
          id: line.sku.id,
          quantity: line.qty,
          unit_cost: line.unitCost,
          line_total: line.lineTotal,
          tax_profile_id: null,
          subtotal_ht: line.lineTotal,
          tva_amount: 0,
          other_tax_amount: 0,
          tax_total: 0,
          non_recoverable_tax_total: 0,
          line_total_ttc: line.lineTotal,
          tax_breakdown_json: '[]'
        })),
        subtotal_ht: round3(lines.reduce((sum, line) => sum + line.lineTotal, 0)),
        tva_amount: 0,
        other_tax_amount: 0,
        tax_amount: 0,
        recoverable_tax_amount: 0,
        non_recoverable_tax_amount: 0,
        total_ttc: round3(lines.reduce((sum, line) => sum + line.lineTotal, 0)),
        tax_profile_id: null,
        tax_breakdown: [] as any[],
        tax_breakdown_json: '[]'
      };

  const purchaseId = crypto.randomUUID();
  const number = purchaseNumber(db, date);
  const now = new Date().toISOString();
  const total = tax.total_ttc;
  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO purchases (
        id, purchase_number, supplier_id, supplier_invoice_number, has_invoice, date, payment_date,
        total_amount, subtotal_ht, tva_amount, other_tax_amount, tax_amount,
        recoverable_tax_amount, non_recoverable_tax_amount, tax_profile_id, tax_breakdown_json,
        payment_status, notes, created_at, payment_method
      ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'CASH')
    `).run(
      purchaseId, number, supplierId, hasInvoice, date, date,
      total, tax.subtotal_ht, tax.tva_amount, tax.other_tax_amount, tax.tax_amount,
      tax.recoverable_tax_amount, tax.non_recoverable_tax_amount, tax.tax_profile_id, tax.tax_breakdown_json,
      paymentStatus, input.notes ? String(input.notes) : null, now
    );

    const insertItem = db.prepare(`
      INSERT INTO purchase_items (
        id, purchase_id, sku_id, uom_id, lot_id,
        quantity, qty_entered, qty_base, unit_cost, total_cost, tax_profile_id,
        subtotal_ht, tva_amount, other_tax_amount, tax_total,
        non_recoverable_tax_total, line_total_ttc, tax_breakdown_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      const taxed = tax.lines[index];
      const itemId = crypto.randomUUID();
      const lotId = resolvePurchaseLot(db, line.sku.id, line.lotCode, line.expiryDate);
      insertItem.run(
        itemId, purchaseId, line.sku.id, line.uom.id, lotId,
        line.qty, line.qty, line.qtyBase, line.unitCost, line.lineTotal,
        hasInvoice === 1 ? line.taxProfileId : null,
        taxed.subtotal_ht, taxed.tva_amount, taxed.other_tax_amount, taxed.tax_total,
        taxed.non_recoverable_tax_total, taxed.line_total_ttc, taxed.tax_breakdown_json
      );
      const landedUnitCost = round3(line.unitCost + (Number(taxed.non_recoverable_tax_total) || 0) / line.qtyBase);
      if (line.serialNumbers.length > 0) {
        const insertSerial = db.prepare(`
          INSERT INTO serials (
            id, sku_id, purchase_item_id, serial_number, status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 'IN_STOCK', ?, ?)
        `);
        const insertSerialMovement = db.prepare(`
          INSERT INTO serial_movements (id, serial_id, at, action, metadata_json)
          VALUES (?, ?, ?, 'RECEIVED', ?)
        `);
        for (const serialNumber of line.serialNumbers) {
          const serialId = crypto.randomUUID();
          insertSerial.run(serialId, line.sku.id, itemId, serialNumber, now, now);
          insertSerialMovement.run(
            crypto.randomUUID(),
            serialId,
            now,
            JSON.stringify({ purchase_id: purchaseId, purchase_number: number })
          );
        }
      }
      if (Number(line.sku.track_stock) === 1) {
        recordStockMove(db, {
          skuId: line.sku.id,
          qtyBase: line.qtyBase,
          unitCost: landedUnitCost,
          moveType: 'PURCHASE',
          sourceType: 'PURCHASE',
          sourceId: purchaseId,
          sourceLineId: itemId,
          lotId,
          skuUomId: line.uom.id,
          qtyEntered: line.qty,
          stockOrigin,
          idempotencyKey: `catalog-v2-purchase:${purchaseId}:${itemId}`
        });
      }
    }

    if (paymentStatus === 'CREDIT' && total > 0) {
      db.prepare(`
        INSERT INTO supplier_debt_tickets (
          id, ticket_number, supplier_id, purchase_id, date,
          total_amount, remaining_amount, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'UNPAID', ?, ?)
      `).run(
        crypto.randomUUID(),
        `TKT-${String(date).slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
        supplierId, purchaseId, date, total, total, now, now
      );
    }
  });
  tx();

  return {
    id: purchaseId,
    purchase_number: number,
    supplier_id: supplierId,
    has_invoice: hasInvoice,
    total_amount: total,
    subtotal_ht: tax.subtotal_ht,
    payment_status: paymentStatus,
    items: lines.map(line => ({ sku_id: line.sku.id, qty_base: line.qtyBase, unit_cost: line.unitCost })),
    stock_moves: lines.filter(line => Number(line.sku.track_stock) === 1).length
  };
}

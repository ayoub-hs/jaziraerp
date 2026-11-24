import crypto from 'crypto';
import { getDb } from '../db/index.js';
import { resolvePrice } from '../../shared/pricing.js';
import { businessDateKey } from '../utils/businessDate.js';
import { round3 } from '../utils/money.js';
import { computeSaleTax } from './taxService.js';
import { getSku } from './catalogV2Service.js';
import { recordStockMove, StockError } from './stockLedgerService.js';

export class CatalogV2SaleError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function receiptNumber(db: any, date: string): string {
  const dateKey = businessDateKey(new Date(date));
  for (let i = 0; i < 20; i += 1) {
    const value = `REC-V2-${dateKey}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    if (!db.prepare('SELECT id FROM sales WHERE receipt_number = ?').get(value)) return value;
  }
  throw new CatalogV2SaleError(500, 'Impossible de générer un numéro de ticket.');
}

export interface CatalogV2SaleInput {
  sku_id: string;
  uom_id?: string | null;
  quantity: number;
  date?: string;
  cash_paid?: number;
  customer_type?: 'RETAIL' | 'WHOLESALE' | 'RESELLER';
  reseller_discount_percent?: number;
  client_request_id?: string;
  cashier_name?: string;
}

/**
 * Minimal SKU-based sale used by the inventory-v2 vertical slice. It is not a
 * replacement for the full POS sale service yet; it proves pricing, tax
 * snapshotting, sale-line SKU references and the stock ledger in one path.
 */
export function createCatalogV2Sale(db: any = getDb(), input: CatalogV2SaleInput) {
  const sku = getSku(db, input.sku_id);
  const quantity = Number(input.quantity);
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new CatalogV2SaleError(400, 'quantity doit être strictement positive.');
  }
  const uoms = Array.isArray(sku.uoms) ? sku.uoms : [];
  const uom = input.uom_id
    ? uoms.find((row: any) => row.id === input.uom_id)
    : uoms.find((row: any) => row.uom === sku.base_uom) || uoms[0];
  if (!uom) throw new CatalogV2SaleError(400, 'UoM de vente introuvable.');
  if (Number(uom.use_for_sale) !== 1) throw new CatalogV2SaleError(400, 'Cette UoM n’est pas vendable.');
  const factor = Number(uom.factor_to_base) || 1;
  const qtyBase = round3(quantity * factor);
  const date = input.date || new Date().toISOString();
  const price = resolvePrice({
    sku: { retail_price: Number(sku.retail_price), wholesale_price: Number(sku.wholesale_price) },
    uom: {
      factor_to_base: factor,
      retail_price_override: uom.retail_price_override,
      wholesale_price_override: uom.wholesale_price_override
    },
    customerType: input.customer_type || 'RETAIL',
    resellerDiscountPercent: input.reseller_discount_percent || 0
  });
  const lineTotal = round3(price.unitPrice * quantity);
  const tax = computeSaleTax(
    db,
    [{ id: crypto.randomUUID(), product_id: null, tax_profile_id: sku.tax_profile_id, line_total: lineTotal }],
    0,
    date
  );
  const taxLine = tax.lines[0];
  const saleId = crypto.randomUUID();
  const itemId = crypto.randomUUID();
  const receipt = receiptNumber(db, date);
  const cashPaid = input.cash_paid === undefined ? tax.total_ttc : Number(input.cash_paid);
  if (!Number.isFinite(cashPaid) || cashPaid < 0) {
    throw new CatalogV2SaleError(400, 'cash_paid invalide.');
  }
  if (input.client_request_id) {
    const existing: any = db.prepare('SELECT id FROM sales WHERE synced_from_client_id = ?').get(input.client_request_id);
    if (existing) return { id: existing.id, duplicate: true };
  }

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO sales (
        id, receipt_number, session_id, date, customer_id,
        subtotal_ht, tva_rate, tva_amount, total_ttc, total_discount,
        cash_paid, status, synced_from_client_id, tax_breakdown_json, created_at
      ) VALUES (?, ?, NULL, ?, NULL, ?, ?, ?, ?, 0, ?, 'COMPLETED', ?, ?, ?)
    `).run(
      saleId, receipt, date,
      tax.subtotal_ht, tax.tva_rate, tax.tva_amount, tax.total_ttc,
      cashPaid, input.client_request_id || null, tax.tax_breakdown_json,
      new Date().toISOString()
    );
    db.prepare(`
      INSERT INTO sale_items (
        id, sale_id, product_id, sku_id, uom_id, is_quick_add,
        product_name_snapshot, size_label_snapshot, pack_label_snapshot, barcode_snapshot,
        sku_code_snapshot, variant_label_snapshot, pack_multiplier,
        quantity, qty_entered, qty_base, base_stock_deducted,
        unit_price, catalog_unit_price, overridden, discount_amount,
        line_total, tax_profile_id, discount_allocated, net_total, tax_total, tax_breakdown_json
      ) VALUES (?, ?, NULL, ?, ?, 0, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?)
    `).run(
      itemId, saleId, sku.id, uom.id,
      sku.product_name, sku.variant_label || sku.name,
      (sku.barcodes || [])[0]?.barcode || null,
      sku.code, sku.variant_label,
      factor, quantity, quantity, qtyBase, qtyBase,
      price.unitPrice, price.unitPrice,
      lineTotal, taxLine.tax_profile_id, taxLine.discount_allocated,
      taxLine.net_total, taxLine.tax_total, taxLine.tax_breakdown_json
    );
    if (sku.item_type === 'BUNDLE' && sku.bundle_mode === 'VIRTUAL') {
      const components: any[] = db.prepare(`
        SELECT bi.component_sku_id, bi.qty_base, s.track_stock, s.cost_reference
        FROM bundle_items bi JOIN skus s ON s.id = bi.component_sku_id
        WHERE bi.bundle_sku_id = ?
      `).all(sku.id);
      if (components.length === 0) {
        throw new CatalogV2SaleError(400, 'Ce bundle virtuel n’a aucun composant.', 'BUNDLE_EMPTY');
      }
      for (const component of components) {
        if (Number(component.track_stock) !== 1) continue;
        recordStockMove(db, {
          skuId: component.component_sku_id,
          qtyBase: -round3(qtyBase * Number(component.qty_base)),
          unitCost: Number(component.cost_reference) || 0,
          moveType: 'SALE_BUNDLE_COMPONENT',
          sourceType: 'SALE',
          sourceId: saleId,
          sourceLineId: itemId,
          idempotencyKey: `catalog-v2-sale:${saleId}:${component.component_sku_id}`,
          actor: input.cashier_name || null
        });
      }
    } else if (Number(sku.track_stock) === 1) {
      recordStockMove(db, {
        skuId: sku.id,
        qtyBase: -qtyBase,
        unitCost: Number(sku.cost_reference) || 0,
        moveType: 'SALE',
        sourceType: 'SALE',
        sourceId: saleId,
        sourceLineId: itemId,
        skuUomId: uom.id,
        qtyEntered: -quantity,
        idempotencyKey: `catalog-v2-sale:${saleId}`,
        actor: input.cashier_name || null
      });
    }
  });
  tx();

  return {
    id: saleId,
    sale_id: saleId,
    receipt_number: receipt,
    sku_id: sku.id,
    quantity,
    qty_base: qtyBase,
    unit_price: price.unitPrice,
    price_source: price.source,
    total_ttc: tax.total_ttc,
    stock_move: Number(sku.track_stock) === 1 ? { qty_base: -qtyBase } : null,
    bundle_virtual: sku.item_type === 'BUNDLE' && sku.bundle_mode === 'VIRTUAL',
    duplicate: false
  };
}

import { round3, multiplyMoney } from '../utils/money.js';
import { computeSaleTax } from './taxService.js';
import { computeSaleTimbre, type SaleDocumentType, type SaleTimbreMode } from '../../shared/tax.js';
import { resolvePrice } from '../../shared/pricing.js';
import { getSkuOriginStock, getSkuStock } from './stockLedgerService.js';
import { allocateStockOrigin, resolvePreferredOrigin, type StockOrigin } from '../../shared/stockOrigin.js';
import { SaleError } from './saleService.js';
import { isModuleEnabledInDb } from '../middleware/moduleGuard.js';

export interface SalePreviewInput {
  customer_id?: string | null;
  date?: string;
  items: Array<{
    sku_id?: string | null;
    uom_id?: string | null;
    is_quick_add?: boolean;
    quick_add_name?: string | null;
    name?: string | null;
    description?: string | null;
    quantity?: number | string;
    unit_price?: number | string;
    discount_amount?: number | string;
    pack_multiplier?: number | string | null;
    stock_origin?: string | null;
  }>;
  total_discount?: number | string;
  document_type?: string | null;
  is_export?: boolean | number | string | null;
  vat_retention_override?: string | null;
}

export interface SalePreviewResult {
  document_type: SaleDocumentType;
  fiscal_origin_mode: 'LEGACY' | 'ENABLED';
  comptoir_stock_priority: StockOrigin;
  items: any[];
  subtotal_ht: number;
  tva_rate: number;
  tva_amount: number;
  fodec_amount: number;
  timbre_amount: number;
  total_ttc: number;
  total_discount: number;
  total_due: number;
  vat_retention_paid: number;
  vat_retention_rate: number;
  amount_to_collect: number;
  tax_breakdown: any[];
}

/**
 * Read-only checkout preflight. It uses the same pricing, tax, timbre, retention
 * and stock-origin allocator as createSale, but writes nothing.
 */
export function previewSale(db: any, input: SalePreviewInput): SalePreviewResult {
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new SaleError(400, { error: 'At least one line item is required' });
  }
  const documentType: SaleDocumentType = String(input.document_type || 'TICKET').toUpperCase() === 'FACTURE'
    ? 'FACTURE'
    : 'TICKET';
  const originMode: 'LEGACY' | 'ENABLED' = String(
    (db.prepare("SELECT value FROM settings WHERE key = 'fiscal_origin_mode'").get() as any)?.value || 'LEGACY'
  ).toUpperCase() === 'ENABLED' ? 'ENABLED' : 'LEGACY';
  const comptoirPriority: StockOrigin = String(
    (db.prepare("SELECT value FROM settings WHERE key = 'comptoir_stock_priority'").get() as any)?.value || 'LIBRE'
  ).toUpperCase() === 'FACTURE' ? 'INVOICE' : 'NO_INVOICE';
  const customer = input.customer_id
    ? db.prepare('SELECT * FROM customers WHERE id = ?').get(String(input.customer_id))
    : null;
  const resellerEnabled = isModuleEnabledInDb('reseller', db);
  const date = String(input.date || new Date().toISOString());

  const taxLines: any[] = [];
  const previewItems: any[] = [];
  let subtotal = 0;

  for (const item of input.items) {
    const qty = Number(item.quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new SaleError(400, { error: 'Quantity must be greater than 0' });
    }
    const unitPrice = round3(Number(item.unit_price));
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      throw new SaleError(400, { error: 'unit_price must be a finite non-negative number' });
    }
    const discountAmount = round3(Number(item.discount_amount) || 0);
    const lineTotal = round3(multiplyMoney(unitPrice, qty) - discountAmount);
    if (lineTotal < 0) {
      throw new SaleError(400, { error: 'Line total cannot be negative' });
    }

    let invoiceQty = 0;
    let libreQty = 0;
    let invoiceQtyBase = 0;
    let libreQtyBase = 0;
    let catalogUnitPrice: number | null = null;
    let taxProfileId: string | null = null;
    let productId: string | null = null;
    let stockInvoice = 0;
    let stockLibre = 0;

    if (!item.is_quick_add) {
      const sku: any = item.sku_id
        ? db.prepare(`
            SELECT s.*, pm.name AS product_name, pm.item_type, pm.bundle_mode
            FROM skus s JOIN products pm ON pm.id = s.product_id
            WHERE s.id = ?
          `).get(String(item.sku_id))
        : null;
      if (!sku) throw new SaleError(404, { error: `SKU not found: ${item.sku_id}` });
      if (sku.is_sellable !== 1) {
        throw new SaleError(400, { error: `Article non vendable: ${sku.code}`, code: 'SKU_NOT_SELLABLE' });
      }
      const baseUom: any = db.prepare(
        'SELECT * FROM sku_uoms WHERE sku_id = ? ORDER BY factor_to_base ASC LIMIT 1'
      ).get(sku.id);
      let uom: any = baseUom || null;
      if (item.uom_id) {
        uom = db.prepare('SELECT * FROM sku_uoms WHERE id = ? AND sku_id = ?').get(String(item.uom_id), sku.id);
        if (!uom) throw new SaleError(400, { error: `UoM introuvable pour ce SKU: ${item.uom_id}` });
        if (uom.use_for_sale !== 1) throw new SaleError(400, { error: `UoM non vendable: ${uom.uom}` });
      }
      const packMultiplier = item.pack_multiplier !== undefined && item.pack_multiplier !== null && item.pack_multiplier !== ''
        ? Number(item.pack_multiplier)
        : (Number(uom?.factor_to_base) || 1);
      if (!Number.isFinite(packMultiplier) || packMultiplier < 1) {
        throw new SaleError(400, { error: 'pack_multiplier must be a finite number >= 1' });
      }
      const baseStockDeducted = sku.item_type === 'SERVICE' || sku.track_stock !== 1
        ? 0
        : round3(qty * packMultiplier);
      const resolved = resolvePrice({
        sku,
        uom: uom || null,
        customerType: customer?.type || 'RETAIL',
        resellerDiscountPercent: customer?.reseller_discount_percent,
        resellerEnabled
      });
      catalogUnitPrice = resolved.unitPrice;
      taxProfileId = sku.tax_profile_id || null;
      productId = sku.product_id || null;
      stockInvoice = getSkuOriginStock(db, sku.id, 'INVOICE');
      stockLibre = getSkuOriginStock(db, sku.id, 'NO_INVOICE');

      if (baseStockDeducted > 0 && sku.stock_policy === 'BLOCK' && getSkuStock(db, sku.id) + 0.0005 < baseStockDeducted) {
        throw new SaleError(409, {
          error: `Stock insuffisant pour ${sku.product_name || sku.code} : ${getSkuStock(db, sku.id).toFixed(3)} disponible(s), ${baseStockDeducted.toFixed(3)} demandé(s).`,
          code: 'STOCK_INSUFFICIENT'
        });
      }

      if (documentType === 'FACTURE') {
        const hasBom = db.prepare('SELECT 1 FROM boms WHERE output_sku_id = ? AND active = 1 LIMIT 1').get(sku.id);
        if (sku.item_type === 'BUNDLE' || hasBom) {
          throw new SaleError(409, {
            error: 'Une vente facturée de pack/production n’est pas prise en charge : le stock facturé et le stock libre ne peuvent pas être mélangés silencieusement.',
            code: 'BUNDLE_ORIGIN_UNSUPPORTED'
          });
        }
        if (baseStockDeducted > 0 && stockInvoice + 0.0005 < baseStockDeducted) {
          throw new SaleError(409, {
            error: `Stock facturé insuffisant pour ${sku.product_name || sku.code} : ${stockInvoice.toFixed(3)} disponible(s), ${baseStockDeducted.toFixed(3)} demandé(s). Une vente facturée ne peut pas utiliser le stock libre.`,
            code: 'STOCK_FACTURE_INSUFFICIENT'
          });
        }
        invoiceQty = qty;
        invoiceQtyBase = baseStockDeducted;
      } else if (originMode !== 'ENABLED' || baseStockDeducted <= 0) {
        invoiceQty = qty;
        invoiceQtyBase = baseStockDeducted;
      } else if (sku.item_type === 'BUNDLE' || db.prepare('SELECT 1 FROM boms WHERE output_sku_id = ? AND active = 1 LIMIT 1').get(sku.id)) {
        throw new SaleError(409, {
          error: 'Une vente comptoir de pack/production en mode stock facturé/libre n’est pas prise en charge : le pack doit être vendu sans mélange d’origines.',
          code: 'BUNDLE_ORIGIN_UNSUPPORTED'
        });
      } else {
        const preferred = resolvePreferredOrigin(item.stock_origin, comptoirPriority);
        const availablePreferred = preferred === 'INVOICE' ? stockInvoice : stockLibre;
        const allocation = allocateStockOrigin({
          qty,
          qtyBase: baseStockDeducted,
          packMultiplier,
          preferred,
          availablePreferred,
          mode: 'ENABLED'
        });
        invoiceQty = allocation.invoice_qty;
        libreQty = allocation.libre_qty;
        invoiceQtyBase = allocation.invoice_qty_base;
        libreQtyBase = allocation.libre_qty_base;
      }
    } else {
      invoiceQty = qty;
    }

    subtotal = round3(subtotal + lineTotal);
    taxLines.push({
      id: `preview-${taxLines.length + 1}`,
      product_id: productId,
      tax_profile_id: taxProfileId,
      line_total: lineTotal
    });
    previewItems.push({
      sku_id: item.sku_id || null,
      uom_id: item.uom_id || null,
      quantity: qty,
      qty_base: round3(invoiceQtyBase + libreQtyBase),
      unit_price: unitPrice,
      catalog_unit_price: catalogUnitPrice,
      line_total: lineTotal,
      invoice_qty: invoiceQty,
      libre_qty: libreQty,
      invoice_qty_base: invoiceQtyBase,
      libre_qty_base: libreQtyBase,
      stock_invoice_quantity: stockInvoice,
      stock_libre_quantity: stockLibre
    });
  }

  const globalDiscount = round3(Number(input.total_discount) || 0);
  if (globalDiscount < 0 || globalDiscount > subtotal + 0.0005) {
    throw new SaleError(400, { error: 'La remise globale ne peut pas dépasser le sous-total.' });
  }
  const tax = computeSaleTax(db, taxLines, globalDiscount, date.slice(0, 10));
  const timbreMode = String(
    (db.prepare("SELECT value FROM settings WHERE key = 'sale_timbre_mode'").get() as any)?.value || 'NONE'
  ).toUpperCase() as SaleTimbreMode;
  const largeSurface = String(
    (db.prepare("SELECT value FROM settings WHERE key = 'large_surface_ticket_timbre'").get() as any)?.value || '0'
  ) === '1';
  const isExport = input.is_export === true || input.is_export === 1 || input.is_export === '1';
  if (isExport && tax.tax_breakdown.some(component => component.kind === 'VAT' && Number(component.rate) > 0)) {
    throw new SaleError(422, { error: 'Une vente à l’exportation doit utiliser un profil TVA à 0 %.' });
  }
  const timbreAmount = computeSaleTimbre(tax.total_ttc, timbreMode, {
    documentType,
    largeSurfaceTicket: largeSurface,
    isExport
  });
  const totalDue = round3(tax.total_ttc + timbreAmount);
  const retentionRate = Math.max(0, Math.min(100, Number(
    (db.prepare("SELECT value FROM settings WHERE key = 'vat_retention_rate'").get() as any)?.value ?? 25
  ) || 0));
  const overrideRaw = String(input.vat_retention_override || 'AUTO').toUpperCase();
  const override = overrideRaw === 'FORCE' || overrideRaw === 'NONE' ? overrideRaw : 'AUTO';
  const publicEntity = Number(customer?.public_entity) === 1;
  const vatRetention = (
    retentionRate > 0
    && override !== 'NONE'
    && (publicEntity || override === 'FORCE')
    && tax.total_ttc >= 1000
    && tax.tva_amount > 0.0005
  ) ? round3(tax.tva_amount * retentionRate / 100) : 0;

  return {
    document_type: documentType,
    fiscal_origin_mode: originMode,
    comptoir_stock_priority: comptoirPriority,
    items: previewItems,
    subtotal_ht: tax.subtotal_ht,
    tva_rate: tax.tva_rate,
    tva_amount: tax.tva_amount,
    fodec_amount: tax.fodec_amount,
    timbre_amount: timbreAmount,
    total_ttc: tax.total_ttc,
    total_discount: globalDiscount,
    total_due: totalDue,
    vat_retention_paid: vatRetention,
    vat_retention_rate: vatRetention > 0 ? retentionRate : 0,
    amount_to_collect: round3(totalDue - vatRetention),
    tax_breakdown: tax.tax_breakdown
  };
}

import type { LocalCustomer, LocalSku } from '../../db/clientDb.js';
import type { TaxComponentLike } from '../../../shared/tax.js';

/** One sellable unit of measure attached to a SKU. */
export interface PosUom {
  id: string;
  uom: string;
  factor_to_base: number;
  use_for_sale: number;
  retail_price_override: number | null;
  wholesale_price_override: number | null;
  allow_decimal_qty?: number | null;
  barcodes: string[];
}

export interface PosBarcode {
  barcode: string;
  sku_uom_id?: string | null;
  is_primary?: number;
}

/** A v2 SKU enriched with the UoM, barcode and category data the POS needs. */
export interface PosVariantOptionValue {
  code: string;
  value: string;
}

export interface PosVariantOption {
  code: string;
  name: string;
  values: PosVariantOptionValue[];
}

export interface PosSku {
  id: string;
  product_model_id: string;
  product_name: string;
  category_name: string;
  code: string;
  name: string;
  variant_label?: string | null;
  base_uom: string;
  retail_price: number;
  wholesale_price: number;
  cost_reference?: number;
  stock_quantity: number;
  stock_invoice_quantity?: number;
  stock_libre_quantity?: number;
  min_stock: number;
  stock_policy: 'ALLOW_NEGATIVE' | 'BLOCK';
  is_sellable: number;
  track_stock: number;
  track_lots?: number;
  track_serials?: number;
  image_url?: string | null;
  tax_profile_id?: string | null;
  allow_decimal_qty?: number | null;
  container_type_id?: string | null;
  item_type: string;
  active: number;
  uoms: PosUom[];
  barcodes: PosBarcode[];
  option_values?: Array<{ option_code: string; value_code: string; value_label: string }>;
}

/** A products row from the v2 Products -> SKUs model. */
export interface PosProductGroup {
  id: string;
  name: string;
  category: string;
  item_type: string;
  active: number;
  options?: PosVariantOption[];
  skus: PosSku[];
}

export type PosCustomer = LocalCustomer;

export function customerTierLabel(type: PosCustomer['type'] | null | undefined): string {
  if (type === 'WHOLESALE') return 'Tarif Gros';
  if (type === 'RESELLER') return 'Tarif Revendeur';
  return 'Tarif Détail';
}

export interface PosContainerType {
  id: string;
  name: string;
  capacity_liters?: number | null;
  stock_quantity: number;
  total_loaned_out?: number;
}

export interface PosSession {
  id: string;
  session_number: string;
  counter_name: string;
  status: 'OPEN' | 'CLOSED';
  opened_at: string;
  opening_cash: number;
  cashier_name?: string | null;
}

export interface PosCounter {
  id: string;
  name: string;
  is_active: number;
}

export type PriceSource =
  | 'RETAIL'
  | 'WHOLESALE'
  | 'RESELLER'
  | 'RETAIL_UOM_OVERRIDE'
  | 'WHOLESALE_UOM_OVERRIDE'
  | 'MANUAL';

export interface SkuCartLine {
  line_id: string;
  sku: PosSku;
  uom: PosUom;
  quantity: number;
  qty_base: number;
  unit_price: number;
  catalog_unit_price: number;
  price_source: PriceSource;
  discount_amount: number;
  overridden: boolean;
  loan_container: boolean;
  container_type_id: string | null;
  is_quick_add?: boolean;
  quick_add_name?: string | null;
  /** Real lot selected for a track_lots SKU. */
  lot_id?: string | null;
  lot_code?: string | null;
  serial_id?: string | null;
  serial_number?: string | null;
  /** Preferred fiscal pool for a vente comptoir line; AUTO uses the counter policy. */
  stock_origin?: 'AUTO' | 'INVOICE' | 'NO_INVOICE';
}

export type PosTaxComponent = TaxComponentLike;

export interface PosTaxProfile {
  id: string;
  code: string;
  label: string;
  applies_to: 'SALE' | 'PURCHASE';
  active: number;
  components: PosTaxComponent[];
}

export interface PosTaxCatalog {
  default_sale_tax_profile_id: string | null;
  profiles: PosTaxProfile[];
}

export interface PosTotals {
  subtotalHT: number;
  tvaRate: number;
  tvaAmount: number;
  fodecAmount: number;
  otherTaxAmount: number;
  totalTTC: number;
  timbreAmount?: number;
  totalDue?: number;
  vatRetentionAmount?: number;
  amountToCollect?: number;
  rawTotalTTC: number;
  totalDiscount: number;
  itemCount: number;
  totalPieces: number;
  taxLines: Array<{
    net_total: number;
    tax_total: number;
    tax_profile_id: string | null;
    tax_profile_code: string | null;
    tax_breakdown: Array<{
      component_id: string;
      code: string;
      label: string;
      kind: string;
      rate: number | null;
      amount: number;
    }>;
  }>;
  taxBreakdown: Array<{
    component_id: string;
    code: string;
    label: string;
    kind: string;
    rate: number | null;
    amount: number;
    base: number;
  }>;
}

export interface PosTenderInput {
  cash: number;
  cashTendered?: number;
  card: number;
  check: number;
  traite: number;
  transfer: number;
  wallet: number;
  credit: number;
  checkNumber?: string;
  checkBank?: string;
  chequeReference?: string;
  traiteNumber?: string;
  traiteBank?: string;
  traiteDueDate?: string;
  transferReference?: string;
  transferBank?: string;
  cardReference?: string;
}

export interface PosCompletedSale {
  id: string;
  sale_id?: string;
  client_request_id?: string;
  receipt_number: string;
  total_ttc: number;
  document_type?: 'TICKET' | 'FACTURE';
  fodec_amount?: number;
  timbre_amount?: number;
  total_due?: number;
  vat_retention_paid?: number;
  amount_to_collect?: number;
  change_given: number;
  cash_rounding_amount?: number;
  cash_rounding_mode?: string;
  subtotal_ht?: number;
  tva_amount?: number;
  tva_rate?: number;
  tax_breakdown?: unknown[];
  customer_id?: string | null;
  customer_name?: string | null;
  loyalty_points_redeemed?: number;
  loyalty_discount?: number;
  loyalty_points_earned?: number;
  loyalty_balance?: number | null;
  offline?: boolean;
  temp_client_id?: string;
  negative_stock_items?: Array<{
    sku_id: string;
    name: string;
    quantity: number;
    stock_before: number;
    stock_after: number;
  }>;
  debt_ticket?: { ticket_number?: string } | null;
}

export interface PosProductMapperSource {
  categories?: Array<{ id: string; name: string }>;
}

/** Plain-language French labels shared by the desktop and mobile shells. */
export const PRICE_SOURCE_LABELS: Record<PriceSource, string> = {
  RETAIL: 'Détail',
  WHOLESALE: 'Gros',
  RESELLER: 'Revendeur',
  RETAIL_UOM_OVERRIDE: 'Prix spéc.',
  WHOLESALE_UOM_OVERRIDE: 'Prix spéc.',
  MANUAL: 'Prix modifié'
};

export function isSellableSku(sku: PosSku): boolean {
  return sku.active !== 0 && sku.is_sellable !== 0;
}

export function sellableUoms(sku: PosSku): PosUom[] {
  const list = Array.isArray(sku.uoms) ? sku.uoms : [];
  const usable = list.filter(uom => uom.use_for_sale !== 0 && Number(uom.factor_to_base) > 0);
  if (usable.length > 0) return usable;
  // Stale offline rows from before the UoM cache existed: synthesize the base.
  return [{
    id: `base-${sku.id}`,
    uom: sku.base_uom,
    factor_to_base: 1,
    use_for_sale: 1,
    retail_price_override: null,
    wholesale_price_override: null,
    barcodes: sku.barcodes?.map(row => row.barcode) || []
  }];
}

export function baseUom(sku: PosSku): PosUom {
  const list = sellableUoms(sku);
  return list.reduce((lowest, current) =>
    Number(current.factor_to_base) < Number(lowest.factor_to_base) ? current : lowest,
    list[0]
  );
}

export function cachedSkuToPos(sku: LocalSku): PosSku {
  const raw = sku as LocalSku & {
    category_name?: string | null;
    uoms?: Array<{
      id: string;
      uom: string;
      factor_to_base: number;
      use_for_sale?: number;
      retail_price_override?: number | null;
      wholesale_price_override?: number | null;
    }>;
    barcodes?: Array<{ barcode: string; sku_uom_id?: string | null; is_primary?: number }>;
    option_values?: Array<{ option_code: string; value_code: string; value_label: string }>;
  };
  const barcodes = (raw.barcodes || (sku.barcode ? [{ barcode: sku.barcode, is_primary: 1 }] : []))
    .map(row => ({
      barcode: row.barcode,
      sku_uom_id: row.sku_uom_id ?? null,
      is_primary: row.is_primary ?? 0
    }));
  const uoms = (raw.uoms || []).map(uom => ({
    id: uom.id,
    uom: uom.uom,
    factor_to_base: Number(uom.factor_to_base) || 1,
    use_for_sale: uom.use_for_sale === undefined ? 1 : Number(uom.use_for_sale),
    retail_price_override: uom.retail_price_override ?? null,
    wholesale_price_override: uom.wholesale_price_override ?? null,
    allow_decimal_qty: uom.allow_decimal_qty ?? null,
    barcodes: barcodes.filter(row => row.sku_uom_id === uom.id).map(row => row.barcode)
  }));
  if (uoms.length === 0) {
    uoms.push({
      id: `base-${sku.id}`,
      uom: sku.base_uom || 'pc',
      factor_to_base: 1,
      use_for_sale: 1,
      retail_price_override: null,
      wholesale_price_override: null,
      allow_decimal_qty: null,
      barcodes: barcodes.map(row => row.barcode)
    });
  }
  // Attach barcodes that were not linked to a specific UoM to the base UoM.
  const profile = uoms.reduce((lowest, current) =>
    Number(current.factor_to_base) < Number(lowest.factor_to_base) ? current : lowest,
    uoms[0]
  );
  for (const code of barcodes.map(row => row.barcode)) {
    if (!uoms.some(uom => uom.barcodes.includes(code))) profile.barcodes.push(code);
  }
  return {
    id: sku.id,
    product_model_id: sku.model_id,
    product_name: sku.product_name,
    category_name: raw.category_name || '',
    code: sku.code,
    name: sku.name,
    variant_label: sku.variant_label ?? null,
    base_uom: sku.base_uom || profile.uom,
    retail_price: Number(sku.retail_price) || 0,
    wholesale_price: Number(sku.wholesale_price) || 0,
    stock_quantity: Number(sku.stock_quantity) || 0,
    stock_invoice_quantity: Number((sku as any).stock_invoice_quantity) || 0,
    stock_libre_quantity: Number((sku as any).stock_libre_quantity) || 0,
    min_stock: Number(sku.min_stock) || 0,
    stock_policy: sku.stock_policy === 'BLOCK' ? 'BLOCK' : 'ALLOW_NEGATIVE',
    is_sellable: Number(sku.is_sellable) === 0 ? 0 : 1,
    track_stock: Number(sku.track_stock) === 0 ? 0 : 1,
    track_lots: Number(sku.track_lots) === 1 ? 1 : 0,
    track_serials: Number((sku as any).track_serials) === 1 ? 1 : 0,
    image_url: sku.image_url ?? null,
    tax_profile_id: sku.tax_profile_id ?? null,
    allow_decimal_qty: (sku as any).allow_decimal_qty ?? null,
    container_type_id: sku.container_type_id ?? null,
    item_type: sku.item_type || 'SIMPLE',
    active: Number(sku.active) === 0 ? 0 : 1,
    uoms,
    barcodes,
    option_values: raw.option_values || []
  };
}

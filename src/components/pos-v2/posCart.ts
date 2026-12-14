import { allocateDiscount, computeSaleLineTax } from '../../../shared/tax.js';
import { resolvePrice } from '../../../shared/pricing.js';
import { roundCashChange, type CashRoundingMode } from '../../../shared/cashRounding.js';
import { resolveAllowDecimalQty, isIntegerQuantity } from '../../../shared/decimalQty.js';
import { roundMoney } from '../../utils/formatters.js';
import {
  baseUom,
  type PosCustomer,
  type PosSku,
  type PosTaxCatalog,
  type PosTaxProfile,
  type PosTenderInput,
  type PosTotals,
  type PosUom,
  type SkuCartLine
} from './posTypes.js';

function round3(value: number): number {
  return Math.round((Number(value) || 0) * 1000) / 1000;
}

let lineSequence = 0;

export function newLineId(prefix = 'line'): string {
  const cryptoApi = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  lineSequence += 1;
  if (cryptoApi?.randomUUID) return `${prefix}_${cryptoApi.randomUUID()}`;
  return `${prefix}_${Date.now()}_${lineSequence}`;
}

export function resolveLinePrice(
  sku: PosSku,
  uom: PosUom,
  customer: PosCustomer | null,
  resellerEnabled = true
): { unitPrice: number; catalogUnitPrice: number; source: SkuCartLine['price_source'] } {
  const resolved = resolvePrice({
    sku,
    uom,
    customerType: customer?.type ?? 'RETAIL',
    resellerDiscountPercent: customer?.reseller_discount_percent,
    resellerEnabled
  });
  return {
    unitPrice: resolved.unitPrice,
    catalogUnitPrice: resolved.unitPrice,
    source: resolved.source
  };
}

/** T7: may this line's entered quantity be fractional? (UoM → SKU → unit.) */
export function lineAllowsDecimalQuantity(line: Pick<SkuCartLine, 'sku' | 'uom'>): boolean {
  return resolveAllowDecimalQty({
    skuAllowDecimalQty: line.sku?.allow_decimal_qty,
    uomAllowDecimalQty: line.uom?.allow_decimal_qty,
    uomName: line.uom?.uom,
    baseUom: line.sku?.base_uom
  });
}

export function qtyBaseFor(uom: PosUom, quantity: number): number {
  return round3(Math.max(0, Number(quantity) || 0) * Math.max(0.000001, Number(uom.factor_to_base) || 1));
}

export function createCartLine(
  sku: PosSku,
  uom: PosUom,
  customer: PosCustomer | null,
  options: {
    quantity?: number;
    loanContainer?: boolean;
    idPrefix?: string;
    stockOrigin?: 'AUTO' | 'INVOICE' | 'NO_INVOICE';
    resellerEnabled?: boolean;
    containersEnabled?: boolean;
    lotId?: string | null;
    lotCode?: string | null;
    serialId?: string | null;
    serialNumber?: string | null;
  } = {}
): SkuCartLine {
  const quantity = Math.max(0, Number(options.quantity ?? 1) || 0);
  const priced = resolveLinePrice(sku, uom, customer, options.resellerEnabled ?? true);
  return {
    line_id: newLineId(options.idPrefix),
    sku,
    uom,
    quantity,
    qty_base: qtyBaseFor(uom, quantity),
    unit_price: priced.unitPrice,
    catalog_unit_price: priced.catalogUnitPrice,
    price_source: priced.source,
    discount_amount: 0,
    overridden: false,
    loan_container: Boolean(
      options.containersEnabled !== false
      && options.loanContainer
      && customer
      && sku.container_type_id
    ),
    container_type_id: sku.container_type_id || null,
    lot_id: options.lotId || null,
    lot_code: options.lotCode || null,
    serial_id: options.serialId || null,
    serial_number: options.serialNumber || null,
    stock_origin: options.stockOrigin || 'AUTO'
  };
}

/**
 * Returns an existing cart line for the same SKU in a different UoM. Scanning
 * a pack while the unit is already in the cart must prompt instead of silently
 * mixing the two conditionnements.
 */
export function findUomConflict(
  cart: SkuCartLine[],
  skuId: string,
  scannedUomId: string
): SkuCartLine | null {
  return cart.find(line =>
    !line.is_quick_add
    && line.sku.id === skuId
    && line.uom.id !== scannedUomId
  ) || null;
}

export function addSkuToCart(
  cart: SkuCartLine[],
  sku: PosSku,
  uom: PosUom,
  customer: PosCustomer | null,
  options: {
    stockOrigin?: 'AUTO' | 'INVOICE' | 'NO_INVOICE';
    resellerEnabled?: boolean;
    containersEnabled?: boolean;
    /** Entered quantity for this add; defaults to one unit (the catalog click). */
    quantity?: number;
    lotId?: string | null;
    lotCode?: string | null;
    serialId?: string | null;
    serialNumber?: string | null;
  } = {}
): SkuCartLine[] {
  const quantity = Math.max(0, Number(options.quantity ?? 1) || 0);
  if (quantity <= 0) return cart;
  // T7: a fractional entered quantity never enters a piece/pack line, even
  // from a scan buffer. The server enforces the same rule online.
  if (!isIntegerQuantity(quantity) && !resolveAllowDecimalQty({
    skuAllowDecimalQty: sku.allow_decimal_qty,
    uomAllowDecimalQty: uom.allow_decimal_qty,
    uomName: uom.uom,
    baseUom: sku.base_uom
  })) return cart;
  const existing = cart.find(line =>
    !line.is_quick_add
    && line.sku.id === sku.id
    && line.uom.id === uom.id
    && !line.overridden
    && line.discount_amount === 0
    && (line.lot_id || null) === (options.lotId || null)
    && (line.serial_id || null) === (options.serialId || null)
    && (line.stock_origin || 'AUTO') === (options.stockOrigin || line.stock_origin || 'AUTO')
  );
  if (existing && !isIntegerQuantity(existing.quantity + quantity) && !lineAllowsDecimalQuantity(existing)) {
    return cart;
  }
  if (existing) {
    return cart.map(line => line === existing
      ? {
          ...line,
          quantity: round3(line.quantity + quantity),
          qty_base: qtyBaseFor(line.uom, line.quantity + quantity)
        }
      : line);
  }
  return [...cart, createCartLine(sku, uom, customer, {
    quantity,
    loanContainer: Boolean(customer),
    stockOrigin: options.stockOrigin,
    resellerEnabled: options.resellerEnabled,
    containersEnabled: options.containersEnabled,
    lotId: options.lotId,
    lotCode: options.lotCode,
    serialId: options.serialId,
    serialNumber: options.serialNumber
  })];
}

export function addQuickAddLine(
  cart: SkuCartLine[],
  name: string,
  unitPrice: number,
  options: { idPrefix?: string; quantity?: number } = {}
): SkuCartLine[] {
  const quantity = Math.max(1, Number(options.quantity ?? 1) || 1);
  const placeholder: PosSku = {
    id: `quick-${newLineId('quick')}`,
    product_model_id: '',
    product_name: name,
    category_name: 'Divers',
    code: '',
    name,
    variant_label: null,
    base_uom: 'pc',
    retail_price: roundMoney(unitPrice),
    wholesale_price: roundMoney(unitPrice),
    stock_quantity: 0,
    min_stock: 0,
    stock_policy: 'ALLOW_NEGATIVE',
    is_sellable: 1,
    track_stock: 0,
    tax_profile_id: null,
    container_type_id: null,
    item_type: 'SERVICE',
    active: 1,
    uoms: [{
      id: 'quick-base',
      uom: 'pc',
      factor_to_base: 1,
      use_for_sale: 1,
      retail_price_override: null,
      wholesale_price_override: null,
      barcodes: []
    }],
    barcodes: []
  };
  const line: SkuCartLine = {
    line_id: newLineId(options.idPrefix || 'quick'),
    sku: placeholder,
    uom: placeholder.uoms[0],
    quantity,
    qty_base: 0,
    unit_price: roundMoney(unitPrice),
    catalog_unit_price: roundMoney(unitPrice),
    price_source: 'MANUAL',
    discount_amount: 0,
    overridden: false,
    loan_container: false,
    container_type_id: null,
    is_quick_add: true,
    quick_add_name: name
  };
  return [...cart, line];
}

/**
 * A serialized SKU is one physical unit per line: the serial picker creates a
 * new line per unit, so a quantity/UoM edit on an existing serialized line
 * must be refused before the server rejects the whole sale.
 */
export function serializedUnitOnlyError(sku: PosSku, quantity: number): string | null {
  if (Number(sku.track_serials) !== 1) return null;
  if (Number.isFinite(quantity) && quantity > 0 && quantity !== 1) {
    return `Un article sérialisé se vend à l’unité : ${sku.name}. Ajoutez une nouvelle ligne avec sa série.`;
  }
  return null;
}

export function updateLineQuantity(cart: SkuCartLine[], lineId: string, quantity: number): SkuCartLine[] {
  if (quantity <= 0) return cart.filter(line => line.line_id !== lineId);
  // T7 keypad/cart guard: fractional quantities stay out of piece/pack lines.
  const current = cart.find(line => line.line_id === lineId);
  if (current && !isIntegerQuantity(quantity) && !lineAllowsDecimalQuantity(current)) return cart;
  return cart.map(line => line.line_id === lineId
    ? { ...line, quantity: round3(quantity), qty_base: qtyBaseFor(line.uom, quantity) }
    : line);
}

export function changeLineUom(
  cart: SkuCartLine[],
  lineId: string,
  uom: PosUom,
  customer: PosCustomer | null,
  resellerEnabled = true
): SkuCartLine[] {
  return cart.map(line => {
    if (line.line_id !== lineId || line.is_quick_add) return line;
    const priced = resolveLinePrice(line.sku, uom, customer, resellerEnabled);
    return {
      ...line,
      uom,
      qty_base: qtyBaseFor(uom, line.quantity),
      unit_price: priced.unitPrice,
      catalog_unit_price: priced.catalogUnitPrice,
      price_source: priced.source,
      overridden: false,
      discount_amount: 0
    };
  });
}

export function updateLineUnitPrice(cart: SkuCartLine[], lineId: string, price: number): SkuCartLine[] {
  return cart.map(line => line.line_id === lineId
    ? {
        ...line,
        unit_price: roundMoney(Math.max(0, Number(price) || 0)),
        price_source: 'MANUAL',
        overridden: true
      }
    : line);
}

export function updateLineDiscount(cart: SkuCartLine[], lineId: string, amount: number): SkuCartLine[] {
  return cart.map(line => {
    if (line.line_id !== lineId) return line;
    const gross = roundMoney(line.unit_price * line.quantity);
    return { ...line, discount_amount: roundMoney(Math.max(0, Math.min(gross, Number(amount) || 0))) };
  });
}

export function toggleLineContainerLoan(cart: SkuCartLine[], lineId: string): SkuCartLine[] {
  return cart.map(line => line.line_id === lineId
    ? { ...line, loan_container: !line.loan_container }
    : line);
}

export function removeLine(cart: SkuCartLine[], lineId: string): SkuCartLine[] {
  return cart.filter(line => line.line_id !== lineId);
}

/** Re-prices every non-overridden catalogue line for the selected customer. */
export function recalculateForCustomer(
  cart: SkuCartLine[],
  customer: PosCustomer | null,
  resellerEnabled = true
): SkuCartLine[] {
  return cart.map(line => {
    if (line.is_quick_add || line.overridden) return line;
    const priced = resolveLinePrice(line.sku, line.uom, customer, resellerEnabled);
    return {
      ...line,
      unit_price: priced.unitPrice,
      catalog_unit_price: priced.catalogUnitPrice,
      price_source: priced.source
    };
  });
}

export function lineGross(line: SkuCartLine): number {
  return roundMoney(line.unit_price * line.quantity);
}

export function lineNet(line: SkuCartLine): number {
  return roundMoney(Math.max(0, lineGross(line) - line.discount_amount));
}

export function findSaleProfile(
  catalog: PosTaxCatalog | null | undefined,
  taxProfileId: string | null | undefined,
  date = new Date().toISOString().slice(0, 10)
): PosTaxProfile | null {
  if (!catalog) return null;
  const candidates = (catalog.profiles || []).filter(profile =>
    profile.applies_to === 'SALE' && profile.active !== 0
  );
  const chosen = (taxProfileId ? candidates.find(profile => profile.id === taxProfileId) : null)
    || (catalog.default_sale_tax_profile_id
      ? candidates.find(profile => profile.id === catalog.default_sale_tax_profile_id)
      : null);
  if (!chosen) return null;
  const components = (chosen.components || []).filter(component => {
    if (component.active === 0) return false;
    if (component.effective_from && date < component.effective_from) return false;
    if (component.effective_to && date > component.effective_to) return false;
    return component.kind === 'VAT' || component.kind === 'FODEC';
  });
  return { ...chosen, components };
}

/**
 * Mirrors the server's `computeSaleTax`: line discounts are already in the TTC
 * line total, then the document discount is allocated pro rata in millimes and
 * VAT is extracted from each discounted TTC line.
 */
export function calculateCartTotals(
  cart: SkuCartLine[],
  saleDiscount: number,
  taxCatalog: PosTaxCatalog | null | undefined,
  date = new Date().toISOString().slice(0, 10)
): PosTotals {
  let rawTotalTTC = 0;
  let totalLineDiscounts = 0;
  let totalPieces = 0;
  const netLineTotals: number[] = [];

  for (const line of cart) {
    const gross = lineGross(line);
    const discount = Math.max(0, roundMoney(line.discount_amount || 0));
    rawTotalTTC = roundMoney(rawTotalTTC + gross);
    totalLineDiscounts = roundMoney(totalLineDiscounts + discount);
    totalPieces = roundMoney(totalPieces + (line.qty_base || line.quantity));
    netLineTotals.push(Math.max(0, roundMoney(gross - discount)));
  }

  const cleanSaleDiscount = Math.max(0, roundMoney(saleDiscount || 0));
  const totalDiscount = roundMoney(totalLineDiscounts + cleanSaleDiscount);
  const allocated = allocateDiscount(netLineTotals, cleanSaleDiscount);

  let subtotalHT = 0;
  let vatAmount = 0;
  let fodecAmount = 0;
  let otherTaxAmount = 0;
  let totalTTC = 0;
  const rates = new Set<number>();
  const taxLines: PosTotals['taxLines'] = [];
  const aggregate = new Map<string, PosTotals['taxBreakdown'][number]>();

  cart.forEach((line, index) => {
    const discountedTotal = roundMoney(netLineTotals[index] - allocated[index]);
    const profile = findSaleProfile(taxCatalog, line.sku.tax_profile_id, date);
    const components = profile ? profile.components : [];
    const computed = computeSaleLineTax(discountedTotal, components, date);

    subtotalHT = roundMoney(subtotalHT + computed.net);
    totalTTC = roundMoney(totalTTC + discountedTotal);
    vatAmount = roundMoney(vatAmount + computed.tva_amount);
    fodecAmount = roundMoney(fodecAmount + computed.fodec_amount);
    otherTaxAmount = roundMoney(otherTaxAmount + (computed.tax_total - computed.tva_amount - computed.fodec_amount));
    taxLines.push({
      net_total: discountedTotal,
      tax_total: computed.tax_total,
      tax_profile_id: profile?.id ?? null,
      tax_profile_code: profile?.code ?? null,
      tax_breakdown: computed.components
    });

    for (const component of computed.components) {
      const amount = roundMoney(component.amount);
      if (component.kind === 'VAT' && component.rate !== null) rates.add(component.rate);
      const key = `${component.kind}|${component.rate ?? 'fixed'}`;
      const existing = aggregate.get(key);
      if (existing) {
        existing.amount = roundMoney(existing.amount + amount);
        existing.base = roundMoney(existing.base + computed.net);
      } else {
        aggregate.set(key, {
          component_id: component.component_id,
          code: component.code,
          label: component.label,
          kind: component.kind,
          rate: component.rate,
          amount,
          base: roundMoney(computed.net)
        });
      }
    }
  });

  return {
    subtotalHT,
    tvaRate: rates.size === 1 ? [...rates][0] / 100 : 0,
    tvaAmount: vatAmount,
    fodecAmount,
    otherTaxAmount,
    totalTTC,
    rawTotalTTC,
    totalDiscount,
    itemCount: cart.length,
    totalPieces,
    taxLines,
    taxBreakdown: [...aggregate.values()]
  };
}

export function tenderedTotal(tender: Partial<PosTenderInput>): number {
  return roundMoney(
    (Number(tender.cash) || 0)
    + (Number(tender.card) || 0)
    + (Number(tender.check) || 0)
    + (Number(tender.traite) || 0)
    + (Number(tender.transfer) || 0)
    + (Number(tender.wallet) || 0)
    + (Number(tender.credit) || 0)
  );
}

export interface SplitValidationOptions {
  rawCashString?: string;
  highChangeConfirmed?: boolean;
  cashRoundingMode?: CashRoundingMode;
}

export interface SplitValidationResult {
  valid: boolean;
  error?: string;
  changeDue: number;
  requiresHighChangeConfirmation?: boolean;
}

/**
 * Client-side guard mirroring the server's payment rules. The server remains
 * authoritative; this exists so a cashier sees the error before submitting and
 * so split tenders cannot silently exceed the total.
 */
export function validateSplitTender(
  totalTTC: number,
  tender: Partial<PosTenderInput>,
  customer: PosCustomer | null,
  options: SplitValidationOptions = {}
): SplitValidationResult {
  const total = roundMoney(Math.max(0, totalTTC || 0));
  const cash = roundMoney(Math.max(0, Number(tender.cash) || 0));
  const wallet = roundMoney(Math.max(0, Number(tender.wallet) || 0));
  const credit = roundMoney(Math.max(0, Number(tender.credit) || 0));
  const check = roundMoney(Math.max(0, Number(tender.check) || 0));
  const card = roundMoney(Math.max(0, Number(tender.card) || 0));
  const traite = roundMoney(Math.max(0, Number(tender.traite) || 0));
  const transfer = roundMoney(Math.max(0, Number(tender.transfer) || 0));

  const rawCashStr = options.rawCashString !== undefined ? String(options.rawCashString).trim() : String(cash);
  const intPart = rawCashStr.split('.')[0].replace(/^[-+]/, '').replace(/^0+/, '') || '0';
  if (intPart.length > 7) {
    return { valid: false, error: 'Montant espèces invalide - code-barres scanné ?', changeDue: 0 };
  }
  if (cash > Math.max(100 * total, 1000)) {
    return { valid: false, error: 'Montant espèces invalide - code-barres scanné ?', changeDue: 0 };
  }
  if (wallet > 0) {
    if (!customer) return { valid: false, error: 'Sélectionnez un client pour utiliser le portefeuille.', changeDue: 0 };
    const available = roundMoney(customer.wallet_balance || 0);
    if (wallet > available + 0.0005) {
      return {
        valid: false,
        error: `Solde portefeuille insuffisant (disponible ${available.toFixed(3)} DT, demandé ${wallet.toFixed(3)} DT).`,
        changeDue: 0
      };
    }
  }
  if (credit > 0 && !customer) {
    return { valid: false, error: 'Sélectionnez un client pour vendre à crédit.', changeDue: 0 };
  }
  if (check > 0 && !customer) {
    return { valid: false, error: 'Un chèque nécessite un client identifié.', changeDue: 0 };
  }
  if (traite > 0 && !customer) {
    return { valid: false, error: 'Une traite nécessite un client identifié.', changeDue: 0 };
  }

  const nonCash = roundMoney(wallet + credit + check + card + traite + transfer);
  if (nonCash > total + 0.0005) {
    return {
      valid: false,
      error: 'Les paiements non-espèces ne peuvent pas dépasser le total.',
      changeDue: 0
    };
  }
  if (credit > 0 && customer && customer.credit_limit !== null && customer.credit_limit !== undefined) {
    const exposure = roundMoney((Number(customer.total_debt) || 0) + credit);
    if (exposure > Number(customer.credit_limit) + 0.0005) {
      return {
        valid: false,
        error: `Plafond de crédit dépassé (encours ${exposure.toFixed(3)} DT, plafond ${Number(customer.credit_limit).toFixed(3)} DT).`,
        changeDue: 0
      };
    }
  }

  const cashNeeded = roundMoney(total - nonCash);
  const paid = roundMoney(cash + nonCash);
  if (paid + 0.0005 < total) {
    return {
      valid: false,
      error: `Règlement insuffisant : ${paid.toFixed(3)} DT sur ${total.toFixed(3)} DT.`,
      changeDue: 0
    };
  }
  if (credit > 0 && cash > cashNeeded + 0.0005) {
    return {
      valid: false,
      error: 'Impossible de rendre de la monnaie sur une vente à crédit.',
      changeDue: 0
    };
  }

  const changeDue = roundCashChange(
    roundMoney(Math.max(0, cash - cashNeeded)),
    options.cashRoundingMode || 'NONE'
  ).rounded;
  if (changeDue > 500 && !options.highChangeConfirmed) {
    return {
      valid: false,
      error: 'Rendu monnaie supérieur à 500 DT : confirmation requise.',
      changeDue,
      requiresHighChangeConfirmation: true
    };
  }
  return { valid: true, changeDue };
}

/** Splits the tendered cash into applied cash and change, exactly like v1. */
export function buildTenderPayload(
  totalTTC: number,
  tender: Partial<PosTenderInput>
): Required<Pick<PosTenderInput, 'cash' | 'card' | 'check' | 'traite' | 'transfer' | 'wallet' | 'credit'>> & { cashTendered: number; cashPaid: number } {
  const total = roundMoney(Math.max(0, totalTTC || 0));
  const values = {
    wallet: roundMoney(Math.max(0, Number(tender.wallet) || 0)),
    credit: roundMoney(Math.max(0, Number(tender.credit) || 0)),
    check: roundMoney(Math.max(0, Number(tender.check) || 0)),
    card: roundMoney(Math.max(0, Number(tender.card) || 0)),
    traite: roundMoney(Math.max(0, Number(tender.traite) || 0)),
    transfer: roundMoney(Math.max(0, Number(tender.transfer) || 0))
  };
  const cashTendered = roundMoney(Math.max(0, Number(tender.cash) || 0));
  const nonCash = roundMoney(
    values.wallet + values.credit + values.check + values.card + values.traite + values.transfer
  );
  const applied = roundMoney(Math.max(0, total - nonCash));
  return {
    ...values,
    cash: roundMoney(Math.min(applied, cashTendered)),
    cashTendered,
    cashPaid: roundMoney(Math.min(applied, cashTendered))
  };
}

export function cartHasPriceOverride(cart: SkuCartLine[], saleDiscount: number): boolean {
  return cart.some(line => line.overridden || line.discount_amount > 0) || saleDiscount > 0;
}

export const POS_QUICK_DELIVERY_NAME = 'Frais de livraison';

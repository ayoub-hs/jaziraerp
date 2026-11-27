export type StockOrigin = 'INVOICE' | 'NO_INVOICE';
export type StockOriginRequest = 'AUTO' | StockOrigin;
export type StockOriginMode = 'LEGACY' | 'ENABLED';

export interface StockOriginAllocation {
  invoice_qty: number;
  libre_qty: number;
  invoice_qty_base: number;
  libre_qty_base: number;
}

export interface AllocateStockOriginInput {
  /** Entered quantity (packages/UoM). */
  qty: number;
  /** Quantity converted to base units. */
  qtyBase: number;
  /** UoM factor; 1 for the base unit. */
  packMultiplier: number;
  preferred: StockOrigin;
  /** Available quantity in the preferred pool, in base units. */
  availablePreferred: number;
  mode: StockOriginMode;
}

function round6(value: number): number {
  return Math.round((value + Number.EPSILON) * 1_000_000) / 1_000_000;
}

/**
 * One stock-origin allocation used by the live sale, the preview endpoint and
 * the offline mirror. LEGACY always consumes the document-backed pool. ENABLED
 * takes as much as possible from the preferred pool and puts the remainder in
 * the other pool, preserving the entered package quantity.
 */
export function allocateStockOrigin(input: AllocateStockOriginInput): StockOriginAllocation {
  const qty = Math.max(0, Number(input.qty) || 0);
  const qtyBase = Math.max(0, Number(input.qtyBase) || 0);
  const packMultiplier = Math.max(1, Number(input.packMultiplier) || 1);

  if (input.mode !== 'ENABLED') {
    return {
      invoice_qty: qty,
      libre_qty: 0,
      invoice_qty_base: qtyBase,
      libre_qty_base: 0
    };
  }

  const available = Math.max(0, Number(input.availablePreferred) || 0);
  const allocatedBase = round6(Math.min(qtyBase, available));
  let allocatedQty = allocatedBase >= qtyBase - 0.0005
    ? qty
    : round6(allocatedBase / packMultiplier);
  allocatedQty = Math.max(0, Math.min(qty, allocatedQty));
  const remainingQty = round6(qty - allocatedQty);
  const allocatedBaseFinal = remainingQty === 0
    ? qtyBase
    : round6(allocatedQty * packMultiplier);
  const remainingBase = round6(qtyBase - allocatedBaseFinal);

  if (input.preferred === 'INVOICE') {
    return {
      invoice_qty: allocatedQty,
      libre_qty: remainingQty,
      invoice_qty_base: allocatedBaseFinal,
      libre_qty_base: remainingBase
    };
  }
  return {
    invoice_qty: remainingQty,
    libre_qty: allocatedQty,
    invoice_qty_base: remainingBase,
    libre_qty_base: allocatedBaseFinal
  };
}

/** Resolves an explicit line origin, or the configured counter priority for AUTO. */
export function resolvePreferredOrigin(
  request: StockOriginRequest | string | null | undefined,
  comptoirPriority: StockOrigin
): StockOrigin {
  const normalized = String(request || 'AUTO').toUpperCase();
  if (normalized === 'INVOICE') return 'INVOICE';
  if (normalized === 'NO_INVOICE') return 'NO_INVOICE';
  return comptoirPriority;
}

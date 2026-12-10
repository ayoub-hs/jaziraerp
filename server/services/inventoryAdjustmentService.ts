import crypto from 'crypto';
import { recordStockMove, getSkuStock, StockError } from './stockLedgerService.js';

export interface InventoryAdjustmentInput {
  skuId: string;
  delta: number;
  stockOrigin: 'INVOICE' | 'NO_INVOICE';
  lotId?: string | null;
  reason: string;
  reasonCode: string;
  date: string;
}

/**
 * One manual stock adjustment: the append-only move plus its journal row, in
 * the caller's transaction. Used by the adjustment route and stocktake.
 */
export function recordInventoryAdjustment(db: any, input: InventoryAdjustmentInput) {
  const sku: any = db.prepare('SELECT id FROM skus WHERE id = ?').get(input.skuId);
  if (!sku) throw new StockError(404, `SKU introuvable : ${input.skuId}.`, 'SKU_NOT_FOUND');
  if (!Number.isFinite(input.delta) || input.delta === 0) {
    throw new StockError(400, 'quantity_delta doit être un nombre non nul.', 'INVALID_DELTA');
  }
  const adjustmentId = crypto.randomUUID();
  const now = new Date().toISOString();
  recordStockMove(db, {
    skuId: input.skuId,
    qtyBase: input.delta,
    moveType: 'ADJUSTMENT',
    sourceType: 'INVENTORY_ADJUSTMENT',
    sourceId: adjustmentId,
    lotId: input.lotId || null,
    stockOrigin: input.stockOrigin,
    idempotencyKey: `adjustment:${adjustmentId}`
  });
  db.prepare(`
    INSERT INTO inventory_adjustments (
      id, date, sku_id, quantity_delta, stock_origin, reason, reason_code, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    adjustmentId,
    input.date,
    input.skuId,
    input.delta,
    input.stockOrigin,
    input.reason,
    input.reasonCode,
    now
  );
  return { id: adjustmentId, newStock: getSkuStock(db, input.skuId) };
}

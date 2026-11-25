import crypto from 'crypto';
import { round3 } from '../utils/money.js';

export interface MaterialPriceRecordOptions {
  materialId: string;
  costPerUnit: number;
  supplierId?: string | null;
  quantityAdded?: number;
  date?: string;
  purchaseId?: string | null;
}

/**
 * Service function to update a material's stock and record price history.
 * Called directly when purchasing or adjusting materials.
 */
export function recordMaterialPriceHistory(
  db: any,
  options: MaterialPriceRecordOptions
) {
  const date = options.date || new Date().toISOString();
  const cost = round3(options.costPerUnit);
  const now = new Date().toISOString();

  const historyId = crypto.randomUUID();

  // Record price history
  db.prepare(`
    INSERT INTO material_price_history (id, material_id, supplier_id, cost_per_unit, date, purchase_id)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    historyId,
    options.materialId,
    options.supplierId || null,
    cost,
    date,
    options.purchaseId || null
  );

  // Update raw_material latest_purchase_cost, latest_supplier_id, and optionally stock_quantity
  if (options.quantityAdded !== undefined && options.quantityAdded !== 0) {
    db.prepare(`
      UPDATE raw_materials
      SET stock_quantity = stock_quantity + ?,
          latest_purchase_cost = ?,
          latest_supplier_id = COALESCE(?, latest_supplier_id),
          updated_at = ?
      WHERE id = ?
    `).run(
      options.quantityAdded,
      cost,
      options.supplierId || null,
      now,
      options.materialId
    );
  } else {
    db.prepare(`
      UPDATE raw_materials
      SET latest_purchase_cost = ?,
          latest_supplier_id = COALESCE(?, latest_supplier_id),
          updated_at = ?
      WHERE id = ?
    `).run(
      cost,
      options.supplierId || null,
      now,
      options.materialId
    );
  }
}



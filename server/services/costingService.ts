import { round3 } from '../utils/money.js';

export class ProductionValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProductionValidationError';
  }
}

/**
 * v2 BOM unit cost: weighted-average component cost at the current stock level,
 * falling back to the component reference cost when no stock is on hand.
 */
export function calculateSkuUnitCost(db: any, skuId: string, targetYear: number = new Date().getFullYear()) {
  const sku: any = db.prepare(`
    SELECT s.*, p.name as product_name, p.item_type
    FROM skus s JOIN products p ON p.id = s.product_id
    WHERE s.id = ?
  `).get(skuId);
  if (!sku) throw new ProductionValidationError(`SKU introuvable: ${skuId}`);

  const bom: any = db.prepare(`
    SELECT * FROM boms WHERE output_sku_id = ? AND active = 1 ORDER BY version DESC LIMIT 1
  `).get(skuId);
  if (!bom) throw new ProductionValidationError(`Aucune nomenclature active pour ce SKU: ${skuId}`);

  const lines = db.prepare(`
    SELECT bl.*, s.code, s.name, s.cost_reference
    FROM bom_lines bl JOIN skus s ON s.id = bl.component_sku_id
    WHERE bl.bom_id = ?
  `).all(bom.id);

  const batches = 1 / Number(bom.output_qty || 1);
  let total = 0;
  const components = (lines as any[]).map(line => {
    const qty = round3(Number(line.qty_base) * batches * (1 + Number(line.loss_pct || 0) / 100));
    const level: any = db.prepare(`
      SELECT COALESCE(SUM(qty), 0) AS qty, COALESCE(SUM(value), 0) AS value
      FROM stock_levels WHERE sku_id = ?
    `).get(line.component_sku_id);
    const onHand = Number(level?.qty) || 0;
    const unitCost = onHand > 0 ? (Number(level?.value) || 0) / onHand : (Number(line.cost_reference) || 0);
    const lineCost = round3(qty * unitCost);
    total = round3(total + lineCost);
    return {
      component_sku_id: line.component_sku_id,
      code: line.code,
      qty,
      unit_cost: round3(unitCost),
      line_cost: lineCost
    };
  });

  return {
    sku_id: sku.id,
    bom_id: bom.id,
    output_qty: Number(bom.output_qty) || 1,
    cost_per_finished_unit: total,
    components
  };
}

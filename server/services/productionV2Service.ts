import crypto from 'crypto';
import { getDb } from '../db/index.js';
import { round3 } from '../utils/money.js';
import { getSku } from './catalogV2Service.js';
import { getSkuStock, recordStockMove } from './stockLedgerService.js';
import { ensurePeriodOpen } from './fiscalPeriodService.js';
import { writeAudit } from './auditLog.js';

export class ProductionV2Error extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function createBom(
  db: any = getDb(),
  input: { output_sku_id: string; output_qty?: number; version?: number; lines: Array<{ component_sku_id: string; qty_base: number; loss_pct?: number }> }
) {
  let output: any;
  try {
    output = getSku(db, String(input.output_sku_id || ''));
  } catch {
    throw new ProductionV2Error(404, `SKU de sortie introuvable: ${input.output_sku_id}`);
  }
  const lines = Array.isArray(input.lines) ? input.lines : [];
  if (lines.length === 0) throw new ProductionV2Error(400, 'Une nomenclature doit avoir au moins un composant.');
  const version = Math.max(1, Number(input.version) || 1);
  const outputQty = Math.max(0.000001, Number(input.output_qty) || 1);
  if (db.prepare('SELECT id FROM boms WHERE output_sku_id = ? AND version = ?').get(output.id, version)) {
    throw new ProductionV2Error(409, 'Cette version de nomenclature existe déjà.', 'BOM_EXISTS');
  }
  const bomId = crypto.randomUUID();
  const now = new Date().toISOString();
  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO boms (id, output_sku_id, output_qty, version, active, created_at, updated_at)
      VALUES (?, ?, ?, ?, 1, ?, ?)
    `).run(bomId, output.id, outputQty, version, now, now);
    const seenComponents = new Set<string>();
    for (const line of lines) {
      const componentId = String(line.component_sku_id || '');
      if (seenComponents.has(componentId)) {
        throw new ProductionV2Error(409, 'Un composant ne peut apparaître qu’une fois dans la nomenclature.', 'DUPLICATE_COMPONENT');
      }
      seenComponents.add(componentId);
      let component: any;
      try {
        component = getSku(db, componentId);
      } catch {
        throw new ProductionV2Error(404, `SKU composant introuvable: ${componentId}`);
      }
      const qty = Number(line.qty_base);
      if (!Number.isFinite(qty) || qty <= 0) throw new ProductionV2Error(400, 'Quantité composant invalide.');
      const loss = Number(line.loss_pct) || 0;
      if (loss < 0 || loss >= 100) throw new ProductionV2Error(400, 'Perte composant invalide.');
      db.prepare(`
        INSERT INTO bom_lines (id, bom_id, component_sku_id, qty_base, loss_pct)
        VALUES (?, ?, ?, ?, ?)
      `).run(crypto.randomUUID(), bomId, component.id, round3(qty), round3(loss));
    }
  });
  tx();
  return getBom(db, bomId);
}

export function getBom(db: any = getDb(), id: string) {
  const bom: any = db.prepare('SELECT * FROM boms WHERE id = ?').get(id);
  if (!bom) throw new ProductionV2Error(404, 'Nomenclature introuvable.');
  const lines = db.prepare(`
    SELECT bl.*, s.code, s.name, s.base_uom
    FROM bom_lines bl JOIN skus s ON s.id = bl.component_sku_id
    WHERE bl.bom_id = ? ORDER BY bl.id
  `).all(id);
  return { ...bom, lines };
}

export type MaterialCostSource =
  | 'POOL_AVERAGE'
  | 'LAST_KNOWN_AVERAGE'
  | 'LAST_PURCHASE_COST'
  | 'COST_REFERENCE'
  | 'NONE';

export interface MaterialCostResolution {
  unitCost: number;
  source: MaterialCostSource;
  sourceDate: string | null;
  conversion?: { qty_entered: number; qty_base: number; factor: number };
}

/** Fallback freshness windows (T28): older sources are ignored, not trusted. */
export const LAST_KNOWN_AVERAGE_MAX_AGE_DAYS = 365;
export const LAST_PURCHASE_COST_MAX_AGE_DAYS = 365;

function ageInDays(fromDay: string, toDay: string): number {
  const from = new Date(`${fromDay}T00:00:00Z`).getTime();
  const to = new Date(`${toDay}T00:00:00Z`).getTime();
  return (to - from) / 86_400_000;
}

/**
 * T28/D9: resolve a material's cost per base unit without ever silently
 * valuing production at zero while any usable source exists:
 * current pool average → last known stock-move average (≤365d) → last
 * purchase cost per base unit with conversion (≤365d) → SKU cost_reference.
 */
export function resolveMaterialCost(db: any, skuId: string, dateIso: string): MaterialCostResolution {
  const productionDay = String(dateIso || new Date().toISOString()).slice(0, 10);

  const level: any = db.prepare('SELECT COALESCE(SUM(qty),0) AS qty, COALESCE(SUM(value),0) AS value FROM stock_levels WHERE sku_id = ?').get(skuId);
  const onHand = Number(level?.qty) || 0;
  if (onHand > 0) {
    const average = (Number(level?.value) || 0) / onHand;
    if (round3(average) > 0) {
      return { unitCost: average, source: 'POOL_AVERAGE', sourceDate: null };
    }
  }

  const lastMove: any = db.prepare(`
    SELECT unit_cost, created_at FROM stock_moves
    WHERE sku_id = ? AND unit_cost > 0 AND date(created_at) <= date(?)
    ORDER BY created_at DESC, rowid DESC LIMIT 1
  `).get(skuId, productionDay);
  if (lastMove && ageInDays(String(lastMove.created_at).slice(0, 10), productionDay) <= LAST_KNOWN_AVERAGE_MAX_AGE_DAYS) {
    return { unitCost: Number(lastMove.unit_cost), source: 'LAST_KNOWN_AVERAGE', sourceDate: String(lastMove.created_at) };
  }

  const purchase: any = db.prepare(`
    SELECT pi.unit_cost, pi.total_cost, pi.non_recoverable_tax_total, pi.qty_entered, pi.quantity, pi.qty_base, p.date AS purchase_date
    FROM purchase_items pi
    JOIN purchases p ON p.id = pi.purchase_id
    WHERE pi.sku_id = ? AND p.voided_at IS NULL AND date(p.date) <= date(?)
    ORDER BY p.date DESC, p.rowid DESC, pi.rowid DESC LIMIT 1
  `).get(skuId, productionDay);
  if (purchase) {
    const purchaseDay = String(purchase.purchase_date).slice(0, 10);
    const qtyBase = Number(purchase.qty_base) || 0;
    const qtyEntered = Number(purchase.qty_entered ?? purchase.quantity) || 0;
    const perBase = qtyBase > 0
      ? (Number(purchase.total_cost || 0) + Number(purchase.non_recoverable_tax_total || 0)) / qtyBase
      : Number(purchase.unit_cost || 0);
    if (round3(perBase) > 0 && ageInDays(purchaseDay, productionDay) <= LAST_PURCHASE_COST_MAX_AGE_DAYS) {
      return {
        unitCost: perBase,
        source: 'LAST_PURCHASE_COST',
        sourceDate: String(purchase.purchase_date),
        conversion: {
          qty_entered: qtyEntered,
          qty_base: qtyBase,
          factor: qtyEntered > 0 && qtyBase > 0 ? qtyBase / qtyEntered : 1
        }
      };
    }
  }

  const sku: any = db.prepare('SELECT cost_reference FROM skus WHERE id = ?').get(skuId);
  if (round3(Number(sku?.cost_reference) || 0) > 0) {
    return { unitCost: Number(sku.cost_reference), source: 'COST_REFERENCE', sourceDate: null };
  }

  return { unitCost: 0, source: 'NONE', sourceDate: null };
}

export function produce(db: any = getDb(), input: { bom_id: string; qty_planned: number; actor?: string; date?: string }) {
  const date = input.date || new Date().toISOString();
  ensurePeriodOpen(db, date);
  const bom: any = getBom(db, String(input.bom_id || ''));
  const planned = Number(input.qty_planned);
  if (!Number.isFinite(planned) || planned <= 0) throw new ProductionV2Error(400, 'Quantité à produire invalide.');
  const output = getSku(db, bom.output_sku_id);
  if (Number(output.track_stock) !== 1) throw new ProductionV2Error(400, 'Le SKU de sortie ne suit pas le stock.');
  const batches = planned / Number(bom.output_qty);
  const orderId = crypto.randomUUID();
  const now = new Date().toISOString();
  let totalInputCost = 0;

  const costDetails: Array<Record<string, unknown>> = [];
  const tx = db.transaction(() => {
    for (const line of bom.lines) {
      const qty = round3(Number(line.qty_base) * batches * (1 + Number(line.loss_pct || 0) / 100));
      if (qty <= 0) continue;
      // T28: never value goods at zero while a fallback exists. The ledger
      // is told to use the resolved cost (useProvidedCost) whenever the
      // source is not the pool average, so the order input cost and the
      // consumed ledger value agree to the millime.
      const resolution = resolveMaterialCost(db, line.component_sku_id, date);
      const ledgerAvg = round3(resolution.unitCost);
      totalInputCost = round3(totalInputCost + qty * ledgerAvg);
      costDetails.push({
        component_sku_id: line.component_sku_id,
        code: line.code,
        qty_base: qty,
        unit_cost: ledgerAvg,
        source: resolution.source,
        source_date: resolution.sourceDate,
        ...(resolution.conversion ? { conversion: resolution.conversion } : {})
      });
      recordStockMove(db, {
        skuId: line.component_sku_id,
        qtyBase: -qty,
        unitCost: resolution.unitCost,
        useProvidedCost: resolution.source !== 'POOL_AVERAGE',
        moveType: 'PRODUCTION_CONSUME',
        sourceType: 'PRODUCTION_ORDER',
        sourceId: orderId,
        idempotencyKey: `production:${orderId}:${line.component_sku_id}`,
        actor: input.actor || null
      });
      if (resolution.source !== 'POOL_AVERAGE') {
        const missing = resolution.source === 'NONE';
        writeAudit(db, { cashier_name: input.actor || 'Système', role: 'SYSTEM' }, {
          action: missing ? 'PRODUCTION_COST_MISSING' : 'PRODUCTION_INPUT_COST_FALLBACK',
          entity_type: 'PRODUCTION_ORDER',
          entity_id: orderId,
          severity: missing ? 'CRITICAL' : 'WARNING',
          exception_type: missing ? 'PRODUCTION_COST_MISSING' : 'PRODUCTION_INPUT_COST_FALLBACK',
          metadata: {
            component_sku_id: line.component_sku_id,
            code: line.code,
            qty_base: qty,
            unit_cost: ledgerAvg,
            source: resolution.source,
            source_date: resolution.sourceDate
          }
        });
      }
    }
    const distinctSources = [...new Set(costDetails.map(detail => String(detail.source)))];
    const inputCostSource = distinctSources.length === 1 ? distinctSources[0] : 'MIXED';
    const outputUnitCost = round3(totalInputCost / planned);
    recordStockMove(db, {
      skuId: output.id,
      qtyBase: planned,
      unitCost: outputUnitCost,
      moveType: 'PRODUCTION_OUTPUT',
      sourceType: 'PRODUCTION_ORDER',
      sourceId: orderId,
      idempotencyKey: `production:${orderId}:output`,
      actor: input.actor || null
    });
    db.prepare(`
      INSERT INTO production_orders (
        id, bom_id, output_sku_id, qty_planned, qty_produced, status, input_cost, input_cost_source, input_cost_details, output_lot_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'DONE', ?, ?, ?, NULL, ?, ?)
    `).run(orderId, bom.id, output.id, planned, planned, totalInputCost, distinctSources.length === 0 ? 'NONE' : inputCostSource, JSON.stringify(costDetails), now, now);
  });
  tx();
  return {
    id: orderId,
    bom_id: bom.id,
    output_sku_id: output.id,
    qty_planned: planned,
    qty_produced: planned,
    input_cost: totalInputCost,
    input_cost_source: costDetails.length === 0 ? 'NONE' : ([...new Set(costDetails.map(detail => String(detail.source)))].length === 1 ? String(costDetails[0].source) : 'MIXED'),
    input_cost_details: costDetails,
    output_stock: getSkuStock(db, output.id)
  };
}

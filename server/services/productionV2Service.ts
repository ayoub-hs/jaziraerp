import crypto from 'crypto';
import { getDb } from '../db/index.js';
import { round3 } from '../utils/money.js';
import { getSku } from './catalogV2Service.js';
import { getSkuStock, recordStockMove } from './stockLedgerService.js';
import { ensurePeriodOpen } from './fiscalPeriodService.js';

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

  const tx = db.transaction(() => {
    for (const line of bom.lines) {
      const qty = round3(Number(line.qty_base) * batches * (1 + Number(line.loss_pct || 0) / 100));
      if (qty <= 0) continue;
      const level: any = db.prepare('SELECT COALESCE(SUM(qty),0) AS qty, COALESCE(SUM(value),0) AS value FROM stock_levels WHERE sku_id = ?').get(line.component_sku_id);
      const available = Number(level?.qty) || 0;
      const avg = available > 0 ? (Number(level?.value) || 0) / available : 0;
      // The ledger values an outbound move at the rounded average it stores;
      // production must use that same millime-precision cost, otherwise the
      // finished-goods value silently drifts away from the consumed value.
      const ledgerAvg = round3(avg);
      totalInputCost = round3(totalInputCost + qty * ledgerAvg);
      recordStockMove(db, {
        skuId: line.component_sku_id,
        qtyBase: -qty,
        unitCost: avg,
        moveType: 'PRODUCTION_CONSUME',
        sourceType: 'PRODUCTION_ORDER',
        sourceId: orderId,
        idempotencyKey: `production:${orderId}:${line.component_sku_id}`,
        actor: input.actor || null
      });
    }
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
        id, bom_id, output_sku_id, qty_planned, qty_produced, status, output_lot_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'DONE', NULL, ?, ?)
    `).run(orderId, bom.id, output.id, planned, planned, now, now);
  });
  tx();
  return {
    id: orderId,
    bom_id: bom.id,
    output_sku_id: output.id,
    qty_planned: planned,
    qty_produced: planned,
    input_cost: totalInputCost,
    output_stock: getSkuStock(db, output.id)
  };
}

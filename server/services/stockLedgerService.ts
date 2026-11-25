import crypto from 'crypto';
import { getDb } from '../db/index.js';
import { round3 } from '../utils/money.js';

export const DEFAULT_LOCATION_ID = 'loc-main';

export class StockError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface StockMoveInput {
  skuId: string;
  qtyBase: number;
  unitCost?: number;
  moveType: string;
  locationId?: string;
  lotId?: string | null;
  skuUomId?: string | null;
  qtyEntered?: number | null;
  sourceType?: string | null;
  sourceId?: string | null;
  sourceLineId?: string | null;
  idempotencyKey?: string | null;
  reversalOfId?: string | null;
  actor?: string | null;
}

export interface StockMoveResult {
  id: string;
  sku_id: string;
  location_id: string;
  lot_id: string;
  qty_base: number;
  duplicate: boolean;
}

export function ensureDefaultLocation(db: any = getDb()): string {
  const existing = db.prepare('SELECT id FROM stock_locations WHERE id = ?').get(DEFAULT_LOCATION_ID);
  if (!existing) {
    db.prepare(`
      INSERT INTO stock_locations (id, name, type, parent_id, active, created_at)
      VALUES (?, 'Magasin', 'STORE', NULL, 1, ?)
    `).run(DEFAULT_LOCATION_ID, new Date().toISOString());
  }
  return DEFAULT_LOCATION_ID;
}

export function ensureDefaultLot(db: any, skuId: string): string {
  const sku: any = db.prepare('SELECT id, track_stock, track_lots FROM skus WHERE id = ?').get(skuId);
  if (!sku) throw new StockError(404, 'SKU introuvable.');
  if (sku.track_stock !== 1) throw new StockError(400, 'Ce SKU ne suit pas le stock.', 'STOCK_NOT_TRACKED');
  if (sku.track_lots === 1) {
    throw new StockError(400, 'Ce SKU exige un lot réel.', 'LOT_REQUIRED');
  }
  const existing: any = db.prepare('SELECT id FROM lots WHERE sku_id = ? AND is_default_lot = 1').get(skuId);
  if (existing) return existing.id;
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  try {
    db.prepare(`
      INSERT INTO lots (id, sku_id, lot_code, is_default_lot, expiry_date, status, created_at, updated_at)
      VALUES (?, ?, 'DEFAULT', 1, NULL, 'AVAILABLE', ?, ?)
    `).run(id, skuId, now, now);
  } catch (err: any) {
    if (!String(err?.message || '').includes('UNIQUE constraint failed: lots.sku_id, lots.lot_code')) throw err;
    const raced: any = db.prepare('SELECT id FROM lots WHERE sku_id = ? AND is_default_lot = 1').get(skuId);
    if (!raced) throw err;
    return raced.id;
  }
  return id;
}

export function getLot(db: any, skuId: string, lotId: string): any {
  const lot: any = db.prepare('SELECT * FROM lots WHERE id = ? AND sku_id = ?').get(lotId, skuId);
  if (!lot) throw new StockError(400, 'Lot introuvable pour ce SKU.', 'LOT_NOT_FOUND');
  return lot;
}

function applyLevel(db: any, move: any): void {
  const current: any = db.prepare(`
    SELECT qty, value FROM stock_levels
    WHERE sku_id = ? AND location_id = ? AND lot_id = ?
  `).get(move.sku_id, move.location_id, move.lot_id);
  const qty = round3((Number(current?.qty) || 0) + Number(move.qty_base));
  const value = round3((Number(current?.value) || 0) + Number(move.qty_base) * Number(move.unit_cost || 0));
  db.prepare(`
    INSERT INTO stock_levels (sku_id, location_id, lot_id, qty, value, last_move_id)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(sku_id, location_id, lot_id)
    DO UPDATE SET qty = excluded.qty, value = excluded.value, last_move_id = excluded.last_move_id
  `).run(
    move.sku_id,
    move.location_id,
    move.lot_id,
    qty === 0 ? 0 : qty,
    qty === 0 ? 0 : value,
    move.id
  );
}

function recordStockChange(db: any, skuId: string, locationId: string, lotId: string): void {
  const level: any = db.prepare(`
    SELECT qty, value FROM stock_levels WHERE sku_id = ? AND location_id = ? AND lot_id = ?
  `).get(skuId, locationId, lotId);
  db.prepare(`
    INSERT INTO stock_changes (sku_id, location_id, lot_id, qty, value, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(skuId, locationId, lotId, Number(level?.qty) || 0, Number(level?.value) || 0, new Date().toISOString());
  // Keep the change feed bounded. Clients older than the retained floor must
  // request a full snapshot; the API exposes that flag.
  db.prepare(`
    DELETE FROM stock_changes
    WHERE rev <= (SELECT COALESCE(MAX(rev), 0) - 10000 FROM stock_changes)
  `).run();
}

export function getStockChanges(db: any = getDb(), since = 0) {
  const bounds: any = db.prepare('SELECT COALESCE(MIN(rev), 0) AS min_rev, COALESCE(MAX(rev), 0) AS max_rev FROM stock_changes').get();
  const minRev = Number(bounds?.min_rev) || 0;
  const maxRev = Number(bounds?.max_rev) || 0;
  const requested = Math.max(0, Number(since) || 0);
  if (minRev > 0 && requested < minRev - 1) {
    return { full_resync: true, rev: maxRev, changes: [] as any[] };
  }
  const changes = db.prepare(`
    SELECT rev, sku_id, location_id, lot_id, qty, value, created_at
    FROM stock_changes WHERE rev > ? ORDER BY rev ASC
  `).all(requested);
  return { full_resync: false, rev: maxRev, changes };
}

/**
 * Append-only stock movement. The caller must pass a positive qtyBase for an
 * inbound move and a negative qtyBase for an outbound move. No stock row is
 * ever edited directly; stock_levels is a transactionally maintained cache.
 */
export function recordStockMove(db: any = getDb(), input: StockMoveInput): StockMoveResult {
  const sku: any = db.prepare('SELECT * FROM skus WHERE id = ?').get(input.skuId);
  if (!sku) throw new StockError(404, 'SKU introuvable.');
  if (sku.track_stock !== 1) throw new StockError(400, 'Ce SKU ne suit pas le stock.', 'STOCK_NOT_TRACKED');
  const qtyBase = round3(Number(input.qtyBase));
  if (!Number.isFinite(qtyBase) || qtyBase === 0) {
    throw new StockError(400, 'qty_base doit être un nombre non nul.');
  }
  const unitCost = Math.max(0, round3(Number(input.unitCost) || 0));
  const locationId = String(input.locationId || DEFAULT_LOCATION_ID);
  const location = db.prepare('SELECT id FROM stock_locations WHERE id = ? AND active = 1').get(locationId);
  if (!location) throw new StockError(400, 'Emplacement de stock introuvable.', 'LOCATION_NOT_FOUND');

  let lotId: string;
  if (sku.track_lots === 1) {
    if (!input.lotId) throw new StockError(400, 'Un lot est obligatoire pour ce SKU.', 'LOT_REQUIRED');
    const lot = getLot(db, sku.id, String(input.lotId));
    if (lot.is_default_lot === 1 || lot.status !== 'AVAILABLE') {
      throw new StockError(400, 'Le lot doit être un lot réel disponible.', 'LOT_NOT_AVAILABLE');
    }
    lotId = lot.id;
  } else {
    lotId = ensureDefaultLot(db, sku.id);
  }

  let uomFactor: number | null = null;
  if (input.skuUomId) {
    const uom: any = db.prepare('SELECT * FROM sku_uoms WHERE id = ? AND sku_id = ?').get(input.skuUomId, sku.id);
    if (!uom) throw new StockError(400, 'UoM introuvable pour ce SKU.', 'UOM_NOT_FOUND');
    uomFactor = Number(uom.factor_to_base);
    if (input.qtyEntered !== undefined && input.qtyEntered !== null) {
      const expected = round3(Number(input.qtyEntered) * uomFactor);
      if (Math.abs(expected - qtyBase) > 0.0005) {
        throw new StockError(400, 'qty_base ne correspond pas à qty_entered × facteur UoM.', 'QTY_FACTOR_MISMATCH');
      }
    }
  }

  if (input.idempotencyKey) {
    const existing: any = db.prepare('SELECT id, sku_id, location_id, lot_id, qty_base FROM stock_moves WHERE idempotency_key = ?').get(input.idempotencyKey);
    if (existing) {
      return { ...existing, duplicate: true };
    }
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const tx = db.transaction(() => {
    const current: any = db.prepare(`
      SELECT qty, value FROM stock_levels
      WHERE sku_id = ? AND location_id = ? AND lot_id = ?
    `).get(sku.id, locationId, lotId);
    const currentQty = Number(current?.qty) || 0;
    const currentValue = Number(current?.value) || 0;
    // Weighted-average costing: inbound uses the receipt cost; outbound uses
    // the current average. Negative stock is allowed and flagged by callers.
    const effectiveUnitCost = qtyBase < 0
      ? (currentQty > 0 ? round3(currentValue / currentQty) : unitCost)
      : unitCost;
    try {
      db.prepare(`
        INSERT INTO stock_moves (
          id, sku_id, location_id, lot_id, qty_base, unit_cost, total_cost,
          move_type, source_type, source_id, source_line_id,
          sku_uom_id, qty_entered, uom_factor, idempotency_key, reversal_of_id,
          created_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id, sku.id, locationId, lotId, qtyBase, effectiveUnitCost, round3(qtyBase * effectiveUnitCost),
        String(input.moveType || 'ADJUSTMENT'),
        input.sourceType ?? null,
        input.sourceId ?? null,
        input.sourceLineId ?? null,
        input.skuUomId ?? null,
        input.qtyEntered ?? null,
        uomFactor,
        input.idempotencyKey ?? null,
        input.reversalOfId ?? null,
        input.actor ?? null,
        now
      );
    } catch (err: any) {
      if (input.idempotencyKey && String(err?.message || '').includes('UNIQUE constraint failed: stock_moves.idempotency_key')) {
        const existing: any = db.prepare('SELECT id, sku_id, location_id, lot_id, qty_base FROM stock_moves WHERE idempotency_key = ?').get(input.idempotencyKey);
        if (existing) return;
      }
      throw err;
    }
    applyLevel(db, { id, sku_id: sku.id, location_id: locationId, lot_id: lotId, qty_base: qtyBase, unit_cost: effectiveUnitCost });
    recordStockChange(db, sku.id, locationId, lotId);
  });
  tx();
  const saved: any = db.prepare('SELECT id, sku_id, location_id, lot_id, qty_base FROM stock_moves WHERE id = ?').get(id);
  return { ...saved, duplicate: false };
}

export interface StockRebuildResult {
  rows: number;
  differences: Array<{ sku_id: string; location_id: string; lot_id: string; cached: number; ledger: number }>;
}

export function rebuildStockLevels(db: any = getDb(), apply = true): StockRebuildResult {
  const aggregates: any[] = db.prepare(`
    SELECT sku_id, location_id, lot_id,
           ROUND(SUM(qty_base), 3) AS qty,
           ROUND(SUM(qty_base * unit_cost), 3) AS value,
           (SELECT id FROM stock_moves sm2
             WHERE sm2.sku_id = sm.sku_id AND sm2.location_id = sm.location_id
               AND sm2.lot_id = sm.lot_id
             ORDER BY sm2.created_at DESC, sm2.id DESC LIMIT 1) AS last_move_id
    FROM stock_moves sm
    GROUP BY sku_id, location_id, lot_id
  `).all();
  const cached: any[] = db.prepare('SELECT sku_id, location_id, lot_id, qty FROM stock_levels').all();
  const cachedMap = new Map(cached.map((row: any) => [`${row.sku_id}|${row.location_id}|${row.lot_id}`, Number(row.qty) || 0]));
  const ledgerMap = new Map(aggregates.map((row: any) => [`${row.sku_id}|${row.location_id}|${row.lot_id}`, Number(row.qty) || 0]));
  const keys = new Set([...cachedMap.keys(), ...ledgerMap.keys()]);
  const differences: StockRebuildResult['differences'] = [];
  for (const key of keys) {
    const cachedQty = round3(cachedMap.get(key) || 0);
    const ledgerQty = round3(ledgerMap.get(key) || 0);
    if (Math.abs(cachedQty - ledgerQty) > 0.0005) {
      const [sku_id, location_id, lot_id] = key.split('|');
      differences.push({ sku_id, location_id, lot_id, cached: cachedQty, ledger: ledgerQty });
    }
  }
  if (apply) {
    const tx = db.transaction(() => {
      db.prepare('DELETE FROM stock_levels').run();
      const insert = db.prepare(`
        INSERT INTO stock_levels (sku_id, location_id, lot_id, qty, value, last_move_id)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      for (const row of aggregates) {
        insert.run(row.sku_id, row.location_id, row.lot_id, row.qty === 0 ? 0 : row.qty, row.value === 0 ? 0 : row.value, row.last_move_id);
      }
    });
    tx();
  }
  return { rows: aggregates.length, differences };
}

export function getSkuStock(db: any, skuId: string, locationId = DEFAULT_LOCATION_ID): number {
  const row: any = db.prepare(`
    SELECT COALESCE(SUM(qty), 0) AS qty FROM stock_levels WHERE sku_id = ? AND location_id = ?
  `).get(skuId, locationId);
  return round3(Number(row?.qty) || 0);
}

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

export type StockOrigin = 'INVOICE' | 'NO_INVOICE';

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
  /**
   * Fiscal origin of the move: INVOICE = stock facturé (document-backed),
   * NO_INVOICE = stock libre. Legacy callers default to INVOICE.
   */
  stockOrigin?: StockOrigin;
  /**
   * Use `unitCost` for an outbound move instead of the current weighted
   * average. Purchase returns reverse the original receipt cost so the stock
   * value reversed equals the supplier credit note.
   */
  useProvidedCost?: boolean;
}

export interface StockMoveResult {
  id: string;
  sku_id: string;
  location_id: string;
  lot_id: string;
  qty_base: number;
  stock_origin: StockOrigin;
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

/**
 * Creates or reuses the real lot received on a purchase line. The lot code is
 * per SKU; a received lot starts AVAILABLE and carries the printed expiry. An
 * existing lot can fill a missing expiry but never silently change one.
 */
export function resolvePurchaseLot(
  db: any,
  skuId: string,
  lotCodeRaw: string | null | undefined,
  expiryDateRaw: string | null | undefined
): string | null {
  const lotCode = lotCodeRaw === null || lotCodeRaw === undefined ? '' : String(lotCodeRaw).trim();
  if (!lotCode) return null;
  const expiryDate = expiryDateRaw === null || expiryDateRaw === undefined || String(expiryDateRaw).trim() === ''
    ? null
    : String(expiryDateRaw).trim();
  const now = new Date().toISOString();
  const existing: any = db.prepare('SELECT * FROM lots WHERE sku_id = ? AND lot_code = ?')
    .get(skuId, lotCode);
  if (existing) {
    if (Number(existing.is_default_lot) === 1 || existing.status !== 'AVAILABLE') {
      throw new StockError(409, `Le lot ${lotCode} n’est pas disponible pour une réception.`, 'LOT_NOT_AVAILABLE');
    }
    if (expiryDate && existing.expiry_date && String(existing.expiry_date) !== expiryDate) {
      throw new StockError(
        409,
        `Le lot ${lotCode} a déjà une péremption (${existing.expiry_date}).`,
        'LOT_EXPIRY_CONFLICT'
      );
    }
    if (expiryDate && !existing.expiry_date) {
      db.prepare('UPDATE lots SET expiry_date = ?, updated_at = ? WHERE id = ?')
        .run(expiryDate, now, existing.id);
    }
    return existing.id;
  }
  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO lots (id, sku_id, lot_code, is_default_lot, expiry_date, status, created_at, updated_at)
    VALUES (?, ?, ?, 0, ?, 'AVAILABLE', ?, ?)
  `).run(id, skuId, lotCode, expiryDate, now, now);
  return id;
}

function applyLevel(db: any, move: any): void {
  const current: any = db.prepare(`
    SELECT qty, value FROM stock_levels
    WHERE sku_id = ? AND location_id = ? AND lot_id = ?
  `).get(move.sku_id, move.location_id, move.lot_id);
  const qty = round3((Number(current?.qty) || 0) + Number(move.qty_base));
  // The move row is the ledger source of truth. Accumulate its rounded total
  // cost, not a re-rounded quantity × cost product, so stock_levels.value stays
  // exactly Σ stock_moves.total_cost (no cumulative millime drift).
  const value = round3((Number(current?.value) || 0) + Number(move.total_cost || 0));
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

function applyOriginLevel(db: any, move: any): void {
  const origin = String(move.stock_origin || 'INVOICE') === 'NO_INVOICE' ? 'NO_INVOICE' : 'INVOICE';
  const current: any = db.prepare(`
    SELECT qty, value FROM stock_origin_levels
    WHERE sku_id = ? AND location_id = ? AND lot_id = ? AND origin = ?
  `).get(move.sku_id, move.location_id, move.lot_id, origin);
  const qty = round3((Number(current?.qty) || 0) + Number(move.qty_base));
  const value = round3((Number(current?.value) || 0) + Number(move.total_cost || 0));
  db.prepare(`
    INSERT INTO stock_origin_levels (sku_id, location_id, lot_id, origin, qty, value, last_move_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(sku_id, location_id, lot_id, origin)
    DO UPDATE SET qty = excluded.qty, value = excluded.value, last_move_id = excluded.last_move_id
  `).run(
    move.sku_id,
    move.location_id,
    move.lot_id,
    origin,
    qty === 0 ? 0 : qty,
    qty === 0 ? 0 : value,
    move.id
  );
}

function recordStockChange(db: any, skuId: string, locationId: string, lotId: string, origin: StockOrigin): void {
  const level: any = db.prepare(`
    SELECT qty, value FROM stock_origin_levels
    WHERE sku_id = ? AND location_id = ? AND lot_id = ? AND origin = ?
  `).get(skuId, locationId, lotId, origin);
  db.prepare(`
    INSERT INTO stock_changes (sku_id, location_id, lot_id, origin, qty, value, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(skuId, locationId, lotId, origin, Number(level?.qty) || 0, Number(level?.value) || 0, new Date().toISOString());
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
    SELECT rev, sku_id, location_id, lot_id, origin, qty, value, created_at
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
  const stockOrigin: StockOrigin = input.stockOrigin === 'NO_INVOICE' ? 'NO_INVOICE' : 'INVOICE';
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

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  // T36: the duplicate check runs inside the transaction, and the unique
  // constraint catch resolves to the persisted row — both return that row.
  // Reusing the key with a different payload (sku/location/lot/qty/origin/
  // type) is a conflict, never a silent replay of the old move. Unit cost is
  // excluded from the comparison: for outbound moves the stored cost is
  // ledger-derived (pool average), not caller-supplied.
  let duplicateRow: any = null;
  const assertSamePayload = (existing: any) => {
    const differs = String(existing.sku_id) !== String(sku.id)
      || String(existing.location_id) !== String(locationId)
      || String(existing.lot_id) !== String(lotId)
      || Math.abs(round3(Number(existing.qty_base)) - qtyBase) > 0.0005
      || String(existing.stock_origin) !== stockOrigin
      || String(existing.move_type) !== String(input.moveType || 'ADJUSTMENT');
    if (differs) {
      throw new StockError(409, 'Clé d’idempotence déjà utilisée avec un contenu différent.', 'IDEMPOTENCY_KEY_CONFLICT');
    }
  };
  const tx = db.transaction(() => {
    if (input.idempotencyKey) {
      const existing: any = db.prepare('SELECT id, sku_id, location_id, lot_id, qty_base, stock_origin, move_type FROM stock_moves WHERE idempotency_key = ?').get(input.idempotencyKey);
      if (existing) {
        assertSamePayload(existing);
        duplicateRow = existing;
        return;
      }
    }
    const current: any = db.prepare(`
      SELECT qty, value FROM stock_levels
      WHERE sku_id = ? AND location_id = ? AND lot_id = ?
    `).get(sku.id, locationId, lotId);
    const currentQty = Number(current?.qty) || 0;
    const currentValue = Number(current?.value) || 0;
    const originCurrent: any = db.prepare(`
      SELECT qty, value FROM stock_origin_levels
      WHERE sku_id = ? AND location_id = ? AND lot_id = ? AND origin = ?
    `).get(sku.id, locationId, lotId, stockOrigin);
    const originQty = Number(originCurrent?.qty) || 0;
    const originValue = Number(originCurrent?.value) || 0;
    // Weighted-average costing per fiscal origin: an outbound move consumes the
    // average of the pool it is taken from (stock facturé vs stock libre). The
    // total average is only a fallback for a pool that is already negative.
    const poolUnitCost = originQty > 0
      ? round3(originValue / originQty)
      : (currentQty > 0 ? round3(currentValue / currentQty) : unitCost);
    const effectiveUnitCost = qtyBase < 0
      ? (input.useProvidedCost ? unitCost : poolUnitCost)
      : unitCost;
    try {
      db.prepare(`
        INSERT INTO stock_moves (
          id, sku_id, location_id, lot_id, qty_base, unit_cost, total_cost,
          move_type, source_type, source_id, source_line_id,
          sku_uom_id, qty_entered, uom_factor, idempotency_key, reversal_of_id,
          stock_origin, created_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        stockOrigin,
        input.actor ?? null,
        now
      );
    } catch (err: any) {
      if (input.idempotencyKey && String(err?.message || '').includes('UNIQUE constraint failed: stock_moves.idempotency_key')) {
        const existing: any = db.prepare('SELECT id, sku_id, location_id, lot_id, qty_base, stock_origin, move_type FROM stock_moves WHERE idempotency_key = ?').get(input.idempotencyKey);
        if (existing) {
          assertSamePayload(existing);
          duplicateRow = existing;
          return;
        }
      }
      throw err;
    }
    const applied = {
      id,
      sku_id: sku.id,
      location_id: locationId,
      lot_id: lotId,
      qty_base: qtyBase,
      stock_origin: stockOrigin,
      unit_cost: effectiveUnitCost,
      total_cost: round3(qtyBase * effectiveUnitCost)
    };
    applyLevel(db, applied);
    applyOriginLevel(db, applied);
    recordStockChange(db, sku.id, locationId, lotId, stockOrigin);
  });
  tx();
  if (duplicateRow) {
    return { ...duplicateRow, duplicate: true };
  }
  const saved: any = db.prepare('SELECT id, sku_id, location_id, lot_id, qty_base, stock_origin, move_type FROM stock_moves WHERE id = ?').get(id);
  return { ...saved, duplicate: false };
}

export interface StockRebuildResult {
  rows: number;
  differences: Array<{ sku_id: string; location_id: string; lot_id: string; cached: number; ledger: number }>;
  origin_rows: number;
  origin_differences: Array<{ sku_id: string; location_id: string; lot_id: string; origin: StockOrigin; cached: number; ledger: number }>;
}

export function rebuildStockLevels(db: any = getDb(), apply = true): StockRebuildResult {
  const aggregates: any[] = db.prepare(`
    SELECT sku_id, location_id, lot_id,
           ROUND(SUM(qty_base), 3) AS qty,
           ROUND(SUM(total_cost), 3) AS value,
           (SELECT id FROM stock_moves sm2
             WHERE sm2.sku_id = sm.sku_id AND sm2.location_id = sm.location_id
               AND sm2.lot_id = sm.lot_id
             ORDER BY sm2.created_at DESC, sm2.id DESC LIMIT 1) AS last_move_id
    FROM stock_moves sm
    GROUP BY sku_id, location_id, lot_id
  `).all();
  const originAggregates: any[] = db.prepare(`
    SELECT sku_id, location_id, lot_id, stock_origin AS origin,
           ROUND(SUM(qty_base), 3) AS qty,
           ROUND(SUM(total_cost), 3) AS value,
           (SELECT id FROM stock_moves sm2
             WHERE sm2.sku_id = sm.sku_id AND sm2.location_id = sm.location_id
               AND sm2.lot_id = sm.lot_id AND sm2.stock_origin = sm.stock_origin
             ORDER BY sm2.created_at DESC, sm2.id DESC LIMIT 1) AS last_move_id
    FROM stock_moves sm
    GROUP BY sku_id, location_id, lot_id, stock_origin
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
  const cachedOrigin: any[] = db.prepare('SELECT sku_id, location_id, lot_id, origin, qty FROM stock_origin_levels').all();
  const cachedOriginMap = new Map(cachedOrigin.map((row: any) => [`${row.sku_id}|${row.location_id}|${row.lot_id}|${row.origin}`, Number(row.qty) || 0]));
  const ledgerOriginMap = new Map(originAggregates.map((row: any) => [`${row.sku_id}|${row.location_id}|${row.lot_id}|${row.origin}`, Number(row.qty) || 0]));
  const originKeys = new Set([...cachedOriginMap.keys(), ...ledgerOriginMap.keys()]);
  const originDifferences: StockRebuildResult['origin_differences'] = [];
  for (const key of originKeys) {
    const cachedQty = round3(cachedOriginMap.get(key) || 0);
    const ledgerQty = round3(ledgerOriginMap.get(key) || 0);
    if (Math.abs(cachedQty - ledgerQty) > 0.0005) {
      const [sku_id, location_id, lot_id, origin] = key.split('|');
      originDifferences.push({ sku_id, location_id, lot_id, origin: origin as StockOrigin, cached: cachedQty, ledger: ledgerQty });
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
      db.prepare('DELETE FROM stock_origin_levels').run();
      const insertOrigin = db.prepare(`
        INSERT INTO stock_origin_levels (sku_id, location_id, lot_id, origin, qty, value, last_move_id)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      for (const row of originAggregates) {
        insertOrigin.run(
          row.sku_id,
          row.location_id,
          row.lot_id,
          row.origin,
          row.qty === 0 ? 0 : row.qty,
          row.value === 0 ? 0 : row.value,
          row.last_move_id
        );
      }
    });
    tx();
  }
  return {
    rows: aggregates.length,
    differences,
    origin_rows: originAggregates.length,
    origin_differences: originDifferences
  };
}

export function getSkuOriginStock(db: any, skuId: string, origin: StockOrigin, locationId?: string): number {
  const row: any = locationId
    ? db.prepare(`
        SELECT COALESCE(SUM(qty), 0) AS qty FROM stock_origin_levels
        WHERE sku_id = ? AND origin = ? AND location_id = ?
      `).get(skuId, origin, locationId)
    : db.prepare(`
        SELECT COALESCE(SUM(qty), 0) AS qty FROM stock_origin_levels
        WHERE sku_id = ? AND origin = ?
      `).get(skuId, origin);
  return round3(Number(row?.qty) || 0);
}

export function getSkuOriginLevels(db: any, skuId: string): Array<{ origin: StockOrigin; qty: number; value: number }> {
  const rows = db.prepare(`
    SELECT origin, ROUND(SUM(qty), 3) AS qty, ROUND(SUM(value), 3) AS value
    FROM stock_origin_levels WHERE sku_id = ? GROUP BY origin
  `).all(skuId) as any[];
  const byOrigin = new Map(rows.map(row => [String(row.origin), row]));
  return (['INVOICE', 'NO_INVOICE'] as StockOrigin[]).map(origin => ({
    origin,
    qty: round3(Number(byOrigin.get(origin)?.qty) || 0),
    value: round3(Number(byOrigin.get(origin)?.value) || 0)
  }));
}

/** Resolves a requested sale location, falling back to the default when stale. */
export function resolveActiveLocationId(db: any, raw: unknown): string {
  const id = String(raw || DEFAULT_LOCATION_ID);
  const row = db.prepare('SELECT id FROM stock_locations WHERE id = ? AND active = 1').get(id);
  return row ? id : DEFAULT_LOCATION_ID;
}

export function getSkuStock(db: any, skuId: string, locationId = DEFAULT_LOCATION_ID): number {
  const row: any = db.prepare(`
    SELECT COALESCE(SUM(qty), 0) AS qty FROM stock_levels WHERE sku_id = ? AND location_id = ?
  `).get(skuId, locationId);
  return round3(Number(row?.qty) || 0);
}

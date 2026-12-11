import crypto from 'crypto';
import { businessDateISO, businessDateKey } from '../utils/businessDate.js';
import { round3 } from '../utils/money.js';
import { nextDocumentNumber } from './documentNumbering.js';
import { recordInventoryAdjustment } from './inventoryAdjustmentService.js';
import { ensurePeriodOpen } from './fiscalPeriodService.js';

export class StocktakeError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'StocktakeError';
    this.status = status;
    this.code = code;
  }
}

function loadStocktake(db: any, id: string) {
  const header: any = db.prepare(`
    SELECT st.*, l.name AS location_name, l.type AS location_type
    FROM stocktakes st
    JOIN stock_locations l ON l.id = st.location_id
    WHERE st.id = ?
  `).get(id);
  if (!header) throw new StocktakeError(404, 'Inventaire introuvable.', 'STOCKTAKE_NOT_FOUND');
  const lines = db.prepare(`
    SELECT
      line.*,
      sk.code AS sku_code,
      sk.name AS sku_name,
      sk.variant_label,
      sk.track_lots,
      lot.lot_code,
      lot.expiry_date,
      COALESCE(lot.is_default_lot, 0) AS is_default_lot
    FROM stocktake_lines line
    JOIN skus sk ON sk.id = line.sku_id
    LEFT JOIN lots lot ON lot.id = line.lot_id
    WHERE line.stocktake_id = ?
    ORDER BY sk.name ASC, sk.variant_label ASC, lot.lot_code ASC
  `).all(id);
  return { ...header, lines };
}

export function createStocktake(
  db: any,
  input: { locationId: string; notes?: string | null; createdBy?: string | null; includeEmpty?: boolean }
) {
  const location: any = db.prepare(
    'SELECT id, name, active FROM stock_locations WHERE id = ?'
  ).get(input.locationId);
  if (!location) throw new StocktakeError(404, 'Emplacement introuvable.', 'LOCATION_NOT_FOUND');
  if (Number(location.active) !== 1) {
    throw new StocktakeError(400, 'Emplacement inactif.', 'LOCATION_INACTIVE');
  }

  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const number = nextDocumentNumber(db, {
    documentType: 'STOCKTAKE',
    prefix: 'INV',
    periodKey: businessDateKey(new Date(now)),
    padding: 4
  });

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO stocktakes (id, stocktake_number, location_id, status, notes, created_by, created_at)
      VALUES (?, ?, ?, 'DRAFT', ?, ?, ?)
    `).run(id, number, location.id, input.notes ? String(input.notes).trim() : null, input.createdBy || null, now);

    const rows = db.prepare(`
      SELECT
        sl.sku_id, sl.lot_id, sl.qty, sl.value,
        COALESCE(i.qty, 0) AS invoice_qty,
        COALESCE(n.qty, 0) AS libre_qty
      FROM stock_levels sl
      JOIN skus s ON s.id = sl.sku_id
      LEFT JOIN stock_origin_levels i
        ON i.sku_id = sl.sku_id AND i.location_id = sl.location_id
        AND i.lot_id = sl.lot_id AND i.origin = 'INVOICE'
      LEFT JOIN stock_origin_levels n
        ON n.sku_id = sl.sku_id AND n.location_id = sl.location_id
        AND n.lot_id = sl.lot_id AND n.origin = 'NO_INVOICE'
      WHERE sl.location_id = ? AND sl.qty != 0 AND s.track_stock = 1
      ORDER BY s.name ASC, sl.lot_id ASC
    `).all(location.id);

    const insert = db.prepare(`
      INSERT INTO stocktake_lines (
        id, stocktake_id, sku_id, lot_id, expected_qty, invoice_qty, libre_qty, cost
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const row of rows) {
      const qty = Number(row.qty) || 0;
      const value = Number(row.value) || 0;
      insert.run(
        crypto.randomUUID(),
        id,
        row.sku_id,
        row.lot_id,
        round3(qty),
        round3(Number(row.invoice_qty) || 0),
        round3(Number(row.libre_qty) || 0),
        qty > 0 ? round3(value / qty) : 0
      );
    }

    // A full inventory also lists what the location should hold but does not:
    // active non-lot SKUs with no stock line, and each active real lot of a
    // lot-tracked SKU. Counting them turns a found unit into a COUNT_ERROR
    // adjustment instead of silently leaving it off the sheet.
    if (input.includeEmpty) {
      const emptySkus = db.prepare(`
        SELECT s.id AS sku_id
        FROM skus s
        WHERE s.track_stock = 1 AND s.active = 1 AND s.track_lots = 0
          AND NOT EXISTS (
            SELECT 1 FROM stock_levels sl
            WHERE sl.sku_id = s.id AND sl.location_id = ? AND sl.qty != 0
          )
        ORDER BY s.name ASC
      `).all(location.id);
      for (const row of emptySkus) {
        insert.run(crypto.randomUUID(), id, row.sku_id, null, 0, 0, 0, 0);
      }
      const emptyLots = db.prepare(`
        SELECT s.id AS sku_id, l.id AS lot_id
        FROM skus s
        JOIN lots l ON l.sku_id = s.id
        WHERE s.track_stock = 1 AND s.active = 1 AND s.track_lots = 1
          AND l.is_default_lot = 0 AND l.status = 'AVAILABLE'
          AND NOT EXISTS (
            SELECT 1 FROM stock_levels sl
            WHERE sl.sku_id = s.id AND sl.lot_id = l.id
              AND sl.location_id = ? AND sl.qty != 0
          )
        ORDER BY s.name ASC, l.expiry_date ASC, l.lot_code ASC
      `).all(location.id);
      for (const row of emptyLots) {
        insert.run(crypto.randomUUID(), id, row.sku_id, row.lot_id, 0, 0, 0, 0);
      }
    }
  });
  tx();
  return loadStocktake(db, id);
}

export function saveStocktakeCounts(
  db: any,
  id: string,
  counts: Array<{ line_id: string; counted_qty: number }>
) {
  const header: any = db.prepare('SELECT status FROM stocktakes WHERE id = ?').get(id);
  if (!header) throw new StocktakeError(404, 'Inventaire introuvable.', 'STOCKTAKE_NOT_FOUND');
  if (header.status !== 'DRAFT') {
    throw new StocktakeError(409, 'Seul un inventaire en brouillon accepte des comptages.', 'STOCKTAKE_NOT_DRAFT');
  }
  if (!Array.isArray(counts) || counts.length === 0) {
    throw new StocktakeError(400, 'Aucun comptage fourni.', 'NO_COUNTS');
  }
  const tx = db.transaction(() => {
    for (const count of counts) {
      const counted = Number(count.counted_qty);
      if (!Number.isFinite(counted) || counted < 0) {
        throw new StocktakeError(400, 'Chaque quantité comptée doit être un nombre positif.', 'INVALID_COUNT');
      }
      const line: any = db.prepare(
        'SELECT id, expected_qty FROM stocktake_lines WHERE id = ? AND stocktake_id = ?'
      ).get(count.line_id, id);
      if (!line) throw new StocktakeError(404, 'Ligne d’inventaire introuvable.', 'LINE_NOT_FOUND');
      db.prepare(`
        UPDATE stocktake_lines SET counted_qty = ?, variance_qty = ? WHERE id = ?
      `).run(round3(counted), round3(counted - Number(line.expected_qty)), line.id);
    }
  });
  tx();
  return loadStocktake(db, id);
}

export function finalizeStocktake(db: any, id: string, actor: string | null) {
  const header: any = db.prepare('SELECT * FROM stocktakes WHERE id = ?').get(id);
  if (!header) throw new StocktakeError(404, 'Inventaire introuvable.', 'STOCKTAKE_NOT_FOUND');
  if (header.status !== 'DRAFT') {
    throw new StocktakeError(409, 'Cet inventaire est déjà clôturé.', 'STOCKTAKE_NOT_DRAFT');
  }
  const lines = db.prepare('SELECT * FROM stocktake_lines WHERE stocktake_id = ?').all(id) as any[];
  const uncounted = lines.filter(line => line.counted_qty === null || line.counted_qty === undefined);
  if (lines.length === 0 || uncounted.length > 0) {
    throw new StocktakeError(
      422,
      uncounted.length > 0
        ? `${uncounted.length} ligne(s) sans comptage.`
        : 'Aucune ligne à inventorier.',
      'STOCKTAKE_INCOMPLETE'
    );
  }

  const today = businessDateISO();
  ensurePeriodOpen(db, today);
  const now = new Date().toISOString();
  const posted: any[] = [];
  const reason = `Inventaire ${header.stocktake_number}`;

  const tx = db.transaction(() => {
    for (const line of lines) {
      // Movements after the snapshot are taken into account: the posted delta
      // makes the final stock equal the physical count, not the stale snapshot.
      const current: any = db.prepare(`
        SELECT COALESCE(SUM(qty), 0) AS qty FROM stock_levels
        WHERE sku_id = ? AND location_id = ? AND lot_id = ?
      `).get(line.sku_id, header.location_id, line.lot_id);
      const delta = round3(Number(line.counted_qty) - Number(current?.qty || 0));
      if (Math.abs(delta) <= 0.0005) {
        db.prepare('UPDATE stocktake_lines SET posted_variance_qty = 0 WHERE id = ?').run(line.id);
        continue;
      }

      const adjustmentIds: string[] = [];
      const post = (value: number, origin: 'INVOICE' | 'NO_INVOICE') => {
        const result = recordInventoryAdjustment(db, {
          skuId: line.sku_id,
          delta: round3(value),
          stockOrigin: origin,
          lotId: line.lot_id,
          reason,
          reasonCode: 'COUNT_ERROR',
          date: today
        });
        adjustmentIds.push(result.id);
        posted.push({ sku_id: line.sku_id, delta: round3(value), origin, adjustment_id: result.id });
      };

      if (delta < 0) {
        const origins: any[] = db.prepare(`
          SELECT origin, COALESCE(SUM(qty), 0) AS qty FROM stock_origin_levels
          WHERE sku_id = ? AND location_id = ? AND lot_id = ?
          GROUP BY origin
        `).all(line.sku_id, header.location_id, line.lot_id);
        const libre = Math.max(0, Number(origins.find(row => row.origin === 'NO_INVOICE')?.qty) || 0);
        const fromLibre = Math.min(Math.abs(delta), libre);
        if (fromLibre > 0.0005) post(-fromLibre, 'NO_INVOICE');
        const rest = round3(Math.abs(delta) - fromLibre);
        if (rest > 0.0005) post(-rest, 'INVOICE');
      } else {
        post(delta, 'NO_INVOICE');
      }

      db.prepare(`
        UPDATE stocktake_lines SET posted_variance_qty = ?, adjustment_ids = ? WHERE id = ?
      `).run(delta, JSON.stringify(adjustmentIds), line.id);
    }

    db.prepare(`
      UPDATE stocktakes SET status = 'FINALIZED', finalized_at = ?, finalized_by = ? WHERE id = ?
    `).run(now, actor, id);
  });
  tx();
  return { stocktake: loadStocktake(db, id), posted };
}

export function cancelStocktake(db: any, id: string) {
  const header: any = db.prepare('SELECT status FROM stocktakes WHERE id = ?').get(id);
  if (!header) throw new StocktakeError(404, 'Inventaire introuvable.', 'STOCKTAKE_NOT_FOUND');
  if (header.status !== 'DRAFT') {
    throw new StocktakeError(409, 'Seul un brouillon peut être annulé.', 'STOCKTAKE_NOT_DRAFT');
  }
  db.prepare("UPDATE stocktakes SET status = 'CANCELLED', cancelled_at = ? WHERE id = ?")
    .run(new Date().toISOString(), id);
  return loadStocktake(db, id);
}

export function getStocktake(db: any, id: string) {
  return loadStocktake(db, id);
}

export function listStocktakes(db: any, limit = 50) {
  const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50));
  return db.prepare(`
    SELECT
      st.*, l.name AS location_name, l.type AS location_type,
      (SELECT COUNT(*) FROM stocktake_lines line WHERE line.stocktake_id = st.id) AS line_count,
      (SELECT COUNT(*) FROM stocktake_lines line
        WHERE line.stocktake_id = st.id AND line.counted_qty IS NOT NULL) AS counted_count
    FROM stocktakes st
    JOIN stock_locations l ON l.id = st.location_id
    ORDER BY st.created_at DESC
    LIMIT ?
  `).all(safeLimit);
}

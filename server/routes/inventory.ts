import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { getDb } from '../db/index.js';
import { round3 } from '../utils/money.js';
import { tunisDayRangeUTC, isFilterDay, businessDateISO } from '../utils/businessDate.js';
import { requirePastTimestamp, sanitizeErrorMessage } from '../utils/validation.js';
import { ensurePeriodOpen, FiscalPeriodError } from '../services/fiscalPeriodService.js';
import { actorFromContext, writeAudit } from '../services/auditLog.js';

export const inventoryRouter = Router();

/** Same ceiling as the checkout path: a larger single movement is a keying error. */
const MAX_STOCK_MOVEMENT = 1_000_000;

/**
 * Unified stock-movement ledger. Purchases, production and sales/refunds never
 * wrote inventory_adjustments, so the adjustment journal alone cannot explain
 * a stock level. This endpoint unions every source without copying rows.
 */
inventoryRouter.get('/movements', (req: Request, res: Response) => {
  const db = getDb();
  const { item_type, item_id, source, start_date, end_date } = req.query;

  let where = 'WHERE 1=1';
  const params: any[] = [];

  if (item_type) {
    where += ' AND mov.item_type = ?';
    params.push(String(item_type));
  }
  if (item_id) {
    where += ' AND mov.item_id = ?';
    params.push(String(item_id));
  }
  if (source) {
    where += ' AND mov.source = ?';
    params.push(String(source));
  }
  if (start_date) {
    const day = String(start_date);
    if (!isFilterDay(day)) {
      res.status(400).json({ error: 'start_date must be YYYY-MM-DD' });
      return;
    }
    where += ' AND mov.date >= ?';
    params.push(tunisDayRangeUTC(day).start);
  }
  if (end_date) {
    const day = String(end_date);
    if (!isFilterDay(day)) {
      res.status(400).json({ error: 'end_date must be YYYY-MM-DD' });
      return;
    }
    where += ' AND mov.date < ?';
    params.push(tunisDayRangeUTC(day).end);
  }

  const rawLimit = Number(req.query.limit ?? 500);
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(1, Math.trunc(rawLimit)), 2000) : 500;

  const query = `
    SELECT * FROM (
      SELECT ia.id, ia.date, 'ADJUSTMENT' AS source, ia.item_type,
             COALESCE(ia.material_id, ia.product_id) AS item_id,
             COALESCE(rm.name, p.name) AS item_name,
             ia.quantity_delta AS quantity_delta,
             ia.reason AS reference,
             COALESCE(rm.unit, p.size_label) AS unit
      FROM inventory_adjustments ia
      LEFT JOIN raw_materials rm ON ia.material_id = rm.id
      LEFT JOIN products p ON ia.product_id = p.id

      UNION ALL

      SELECT pi.id, pur.date, 'PURCHASE',
             CASE WHEN pi.item_type = 'RESALE_PRODUCT' THEN 'PRODUCT' ELSE pi.item_type END,
             COALESCE(pi.material_id, pi.product_id),
             COALESCE(rm2.name, p2.name),
             pi.quantity,
             pur.purchase_number,
             COALESCE(rm2.unit, p2.size_label)
      FROM purchase_items pi
      JOIN purchases pur ON pur.id = pi.purchase_id
      LEFT JOIN raw_materials rm2 ON pi.material_id = rm2.id
      LEFT JOIN products p2 ON pi.product_id = p2.id

      UNION ALL

      SELECT pbmc.id, pb.date, 'PRODUCTION_CONSUMPTION', 'RAW_MATERIAL',
             pbmc.material_id, rm3.name,
             -pbmc.quantity_consumed,
             pb.batch_number, rm3.unit
      FROM production_batch_materials_consumed pbmc
      JOIN production_batches pb ON pb.id = pbmc.batch_id
      LEFT JOIN raw_materials rm3 ON rm3.id = pbmc.material_id

      UNION ALL

      SELECT pb.id || '-OUT', pb.date, 'PRODUCTION_OUTPUT', 'PRODUCT',
             pb.target_product_id, p3.name,
             pb.units_produced,
             pb.batch_number, p3.size_label
      FROM production_batches pb
      LEFT JOIN products p3 ON p3.id = pb.target_product_id

      UNION ALL

      SELECT si.id, s.date, 'SALE', 'PRODUCT',
             si.product_id, p4.name,
             -si.base_stock_deducted,
             s.receipt_number, p4.size_label
      FROM sale_items si
      JOIN sales s ON s.id = si.sale_id
      LEFT JOIN products p4 ON p4.id = si.product_id
      WHERE si.base_stock_deducted > 0

      UNION ALL

      SELECT ri.id, r.date, 'REFUND', 'PRODUCT',
             si2.product_id, p5.name,
             ri.quantity_refunded * COALESCE(si2.pack_multiplier, 1),
             r.refund_number, p5.size_label
      FROM refund_items ri
      JOIN refunds r ON r.id = ri.refund_id
      JOIN sale_items si2 ON si2.id = ri.sale_item_id
      LEFT JOIN products p5 ON p5.id = si2.product_id
      WHERE si2.base_stock_deducted > 0

      UNION ALL

      SELECT pri.id, pr.date, 'PURCHASE_RETURN',
             CASE WHEN pri.item_type = 'RESALE_PRODUCT' THEN 'PRODUCT' ELSE pri.item_type END,
             COALESCE(pri.material_id, pri.product_id),
             COALESCE(rm6.name, p6.name),
             -pri.quantity_returned,
             pr.return_number,
             COALESCE(rm6.unit, p6.size_label)
      FROM purchase_return_items pri
      JOIN purchase_returns pr ON pr.id = pri.return_id
      LEFT JOIN raw_materials rm6 ON pri.material_id = rm6.id
      LEFT JOIN products p6 ON pri.product_id = p6.id
    ) mov
    ${where}
    ORDER BY mov.date DESC
    LIMIT ?
  `;

  try {
    const rows = db.prepare(query).all(...params, limit);
    res.json(rows);
  } catch (err: any) {
    res.status(500).json({ error: sanitizeErrorMessage(err, 'Échec du chargement des mouvements de stock.') });
  }
});

// GET /api/inventory/adjustments - list manual stock adjustments audit log
inventoryRouter.get('/adjustments', (req: Request, res: Response) => {
  const db = getDb();
  const { item_type, date } = req.query;

  let query = `
    SELECT ia.*,
      COALESCE(rm.name, p.name) as item_name,
      COALESCE(rm.category, pf.category) as category,
      COALESCE(rm.unit, p.size_label) as unit_or_size
    FROM inventory_adjustments ia
    LEFT JOIN raw_materials rm ON ia.material_id = rm.id
    LEFT JOIN products p ON ia.product_id = p.id
    LEFT JOIN product_families pf ON p.family_id = pf.id
    WHERE 1=1
  `;
  const params: any[] = [];

  if (item_type) {
    query += ` AND ia.item_type = ?`;
    params.push(String(item_type));
  }

  if (date) {
    const day = String(date);
    if (isFilterDay(day)) {
      const range = tunisDayRangeUTC(day);
      query += ` AND ia.date >= ? AND ia.date < ?`;
      params.push(range.start, range.end);
    } else {
      query += ` AND date(ia.date) = date(?)`;
      params.push(day);
    }
  }

  query += ` ORDER BY ia.date DESC, ia.created_at DESC`;

  const rows = db.prepare(query).all(...params);
  res.json(rows);
});

// POST /api/inventory/adjust & /api/inventory/adjustment - record manual stock adjustment (shrinkage, damage, miscount)
const handleAdjust = (req: Request, res: Response) => {
  const {
    item_type, // 'RAW_MATERIAL' or 'PRODUCT'
    item_id,
    material_id,
    product_id,
    quantity_delta,
    reason,
    date = new Date().toISOString()
  } = req.body;

  const itemId = item_id || material_id || product_id;

  if (!item_type || !itemId || quantity_delta === undefined || !reason) {
    res.status(400).json({ error: 'item_type, item_id (or material_id/product_id), quantity_delta, and reason are required' });
    return;
  }

  if (item_type !== 'RAW_MATERIAL' && item_type !== 'PRODUCT') {
    res.status(400).json({ error: 'item_type must be RAW_MATERIAL or PRODUCT' });
    return;
  }

  const delta = Number(quantity_delta);
  if (!Number.isFinite(delta) || delta === 0) {
    res.status(400).json({ error: 'quantity_delta must be a non-zero number' });
    return;
  }
  if (Math.abs(delta) > MAX_STOCK_MOVEMENT) {
    res.status(400).json({
      error: `Mouvement trop élevé (${delta}) : maximum ${MAX_STOCK_MOVEMENT} par ajustement.`
    });
    return;
  }

  let validDate: string;
  try {
    validDate = requirePastTimestamp(date, "date de l'ajustement") ?? new Date().toISOString();
  } catch (err: any) {
    res.status(400).json({ error: err.message });
    return;
  }

  const db = getDb();
  try {
    ensurePeriodOpen(db, validDate);
  } catch (err) {
    if (err instanceof FiscalPeriodError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    throw err;
  }
  const adjustmentId = crypto.randomUUID();
  const now = new Date().toISOString();
  let updatedStock = 0;

  const adjustTx = db.transaction(() => {
    if (item_type === 'RAW_MATERIAL') {
      const material: any = db.prepare('SELECT stock_quantity FROM raw_materials WHERE id = ?').get(itemId);
      if (!material) {
        throw new Error(`Raw material not found: ${itemId}`);
      }

      db.prepare(`
        UPDATE raw_materials
        SET stock_quantity = stock_quantity + ?,
            updated_at = ?
        WHERE id = ?
      `).run(delta, now, itemId);

      db.prepare(`
        INSERT INTO inventory_adjustments (id, date, item_type, material_id, product_id, quantity_delta, reason, created_at)
        VALUES (?, ?, 'RAW_MATERIAL', ?, NULL, ?, ?, ?)
      `).run(adjustmentId, validDate, itemId, delta, reason.trim(), now);

      const refreshed: any = db.prepare('SELECT stock_quantity FROM raw_materials WHERE id = ?').get(itemId);
      updatedStock = refreshed.stock_quantity;
    } else {
      const product: any = db.prepare('SELECT stock_quantity FROM products WHERE id = ?').get(itemId);
      if (!product) {
        throw new Error(`Product SKU not found: ${itemId}`);
      }

      db.prepare(`
        UPDATE products
        SET stock_quantity = stock_quantity + ?,
            updated_at = ?
        WHERE id = ?
      `).run(delta, now, itemId);

      db.prepare(`
        INSERT INTO inventory_adjustments (id, date, item_type, material_id, product_id, quantity_delta, reason, created_at)
        VALUES (?, ?, 'PRODUCT', NULL, ?, ?, ?, ?)
      `).run(adjustmentId, validDate, itemId, delta, reason.trim(), now);

      const refreshed: any = db.prepare('SELECT stock_quantity FROM products WHERE id = ?').get(itemId);
      updatedStock = refreshed.stock_quantity;
    }
  });

  try {
    adjustTx();
  } catch (err: any) {
    res.status(404).json({ error: err.message });
    return;
  }

  writeAudit(db, actorFromContext(req.auth), {
    action: 'INVENTORY_ADJUSTMENT_CREATED',
    entity_type: 'INVENTORY_ADJUSTMENT',
    entity_id: adjustmentId,
    after: {
      id: adjustmentId,
      item_type,
      item_id: itemId,
      quantity_delta: delta,
      reason: reason.trim(),
      date: validDate,
      new_stock: updatedStock
    }
  });

  res.status(201).json({
    success: true,
    id: adjustmentId,
    item_type,
    item_id: itemId,
    quantity_delta: delta,
    reason: reason.trim(),
    new_stock: updatedStock,
    new_stock_quantity: updatedStock,
    date: validDate
  });
};

inventoryRouter.post('/adjust', handleAdjust);
inventoryRouter.post('/adjustment', handleAdjust);
inventoryRouter.post('/adjustments', handleAdjust);

// DELETE /api/inventory/adjustments/:id - reverse a stock adjustment without deleting history
inventoryRouter.delete('/adjustments/:id', (req: Request, res: Response) => {
  const db = getDb();
  const adj: any = db.prepare('SELECT * FROM inventory_adjustments WHERE id = ?').get(req.params.id);
  if (!adj) {
    res.status(404).json({ error: 'Inventory adjustment not found' });
    return;
  }
  if (adj.reversal_of_id) {
    res.status(400).json({ error: 'Une écriture d’annulation ne peut pas être annulée.' });
    return;
  }
  const existingReversal: any = db
    .prepare('SELECT id FROM inventory_adjustments WHERE reversal_of_id = ?')
    .get(adj.id);
  if (adj.reversed_at || existingReversal) {
    res.status(400).json({ error: 'Cet ajustement de stock a déjà été annulé.' });
    return;
  }

  const now = new Date().toISOString();
  const reversalDate = businessDateISO(new Date());
  try {
    ensurePeriodOpen(db, adj.date);
    ensurePeriodOpen(db, reversalDate);
  } catch (err) {
    if (err instanceof FiscalPeriodError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    throw err;
  }

  const reason = String(req.body?.reason || '').trim() || 'Annulation de l’ajustement';
  const reversalId = crypto.randomUUID();
  const reversalDelta = round3(-Number(adj.quantity_delta));

  const rollbackTx = db.transaction(() => {
    if (adj.item_type === 'RAW_MATERIAL' && adj.material_id) {
      db.prepare(`
        UPDATE raw_materials
        SET stock_quantity = stock_quantity + ?,
            updated_at = ?
        WHERE id = ?
      `).run(reversalDelta, now, adj.material_id);
    } else if (adj.item_type === 'PRODUCT' && adj.product_id) {
      db.prepare(`
        UPDATE products
        SET stock_quantity = stock_quantity + ?,
            updated_at = ?
        WHERE id = ?
      `).run(reversalDelta, now, adj.product_id);
    }

    db.prepare(`
      INSERT INTO inventory_adjustments (
        id, date, item_type, material_id, product_id, quantity_delta, reason,
        reversal_of_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      reversalId,
      reversalDate,
      adj.item_type,
      adj.material_id,
      adj.product_id,
      reversalDelta,
      `[ANNULATION] ${reason}`,
      adj.id,
      now
    );

    db.prepare(`
      UPDATE inventory_adjustments
      SET reversed_at = ?, reversed_by = ?, reversal_reason = ?
      WHERE id = ?
    `).run(
      now,
      req.auth?.cashier_name || req.auth?.session_id || 'SYSTEM',
      reason,
      adj.id
    );
  });

  try {
    rollbackTx();
    writeAudit(db, actorFromContext(req.auth), {
      action: 'INVENTORY_ADJUSTMENT_REVERSED',
      entity_type: 'INVENTORY_ADJUSTMENT',
      entity_id: adj.id,
      before: adj,
      after: {
        reversal_id: reversalId,
        quantity_delta: reversalDelta,
        reason
      }
    });
    res.json({
      success: true,
      id: adj.id,
      reversal_id: reversalId,
      message: 'Stock adjustment reversed; the original journal row is preserved'
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { getDb } from '../db/index.js';
import { getSkuStock, recordStockMove } from '../services/stockLedgerService.js';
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
      SELECT sm.id, sm.created_at AS date,
             CASE sm.move_type
               WHEN 'SALE' THEN 'SALE'
               WHEN 'REFUND' THEN 'REFUND'
               WHEN 'PURCHASE' THEN 'PURCHASE'
               WHEN 'PURCHASE_RETURN' THEN 'PURCHASE_RETURN'
               WHEN 'PRODUCTION_CONSUME' THEN 'PRODUCTION_CONSUMPTION'
               WHEN 'PRODUCTION_OUTPUT' THEN 'PRODUCTION_OUTPUT'
               ELSE 'ADJUSTMENT'
             END AS source,
             'PRODUCT' AS item_type,
             sm.sku_id AS item_id,
             sk.name AS item_name,
             sm.qty_base AS quantity_delta,
             sm.stock_origin,
             COALESCE(s.receipt_number, r.refund_number, pur.purchase_number, pr.return_number, sm.move_type) AS reference,
             sk.base_uom AS unit
      FROM stock_moves sm
      JOIN skus sk ON sk.id = sm.sku_id
      LEFT JOIN sales s ON sm.move_type = 'SALE' AND s.id = sm.source_id
      LEFT JOIN refunds r ON sm.move_type = 'REFUND' AND r.id = sm.source_id
      LEFT JOIN purchases pur ON sm.move_type = 'PURCHASE' AND pur.id = sm.source_id
      LEFT JOIN purchase_returns pr ON sm.move_type = 'PURCHASE_RETURN' AND pr.id = sm.source_id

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
  const { date } = req.query;

  let query = `
    SELECT ia.*,
      COALESCE(sk.name, p.name) as item_name,
      COALESCE(c.name, sk.base_uom) as category,
      sk.base_uom as unit_or_size
    FROM inventory_adjustments ia
    LEFT JOIN skus sk ON ia.sku_id = sk.id
    LEFT JOIN products p ON p.id = sk.product_id
    LEFT JOIN categories c ON c.id = p.category_id
    WHERE 1=1
  `;
  const params: any[] = [];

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
    sku_id,
    quantity_delta,
    reason,
    date = new Date().toISOString(),
    stock_origin
  } = req.body;

  const itemId = sku_id;
  const stockOrigin = stock_origin === 'NO_INVOICE' ? 'NO_INVOICE' : 'INVOICE';

  if (!itemId || quantity_delta === undefined || !reason) {
    res.status(400).json({ error: 'sku_id, quantity_delta, and reason are required' });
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
    {
      const sku: any = db.prepare('SELECT id FROM skus WHERE id = ?').get(itemId);
      if (!sku) {
        throw new Error(`Product SKU not found: ${itemId}`);
      }

      recordStockMove(db, {
        skuId: itemId,
        qtyBase: delta,
        moveType: 'ADJUSTMENT',
        sourceType: 'INVENTORY_ADJUSTMENT',
        sourceId: adjustmentId,
        stockOrigin,
        idempotencyKey: `adjustment:${adjustmentId}`
      });

      db.prepare(`
        INSERT INTO inventory_adjustments (id, date, sku_id, quantity_delta, stock_origin, reason, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(adjustmentId, validDate, itemId, delta, stockOrigin, reason.trim(), now);

      updatedStock = getSkuStock(db, itemId);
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
      sku_id: itemId,
      quantity_delta: delta,
      reason: reason.trim(),
      date: validDate,
      stock_origin: stockOrigin,
      new_stock: updatedStock
    }
  });

  res.status(201).json({
    success: true,
    id: adjustmentId,
    sku_id: itemId,
    quantity_delta: delta,
    reason: reason.trim(),
    new_stock: updatedStock,
    new_stock_quantity: updatedStock,
    date: validDate,
    stock_origin: stockOrigin
  });
};

inventoryRouter.post('/adjust', handleAdjust);
inventoryRouter.post('/adjustment', handleAdjust);
inventoryRouter.post('/adjustments', handleAdjust);

// POST /api/inventory/opening - optional one-time initial count, split by
// fiscal origin. Normal purchases create stock and origin automatically; this
// endpoint exists for a shop that starts from an existing physical inventory.
inventoryRouter.post('/opening', (req: Request, res: Response) => {
  const db = getDb();
  const date = req.body?.date ? String(req.body.date) : new Date().toISOString();
  const lines = Array.isArray(req.body?.lines) ? req.body.lines : [];
  if (lines.length === 0) {
    res.status(400).json({ error: 'Au moins une ligne de stock d’ouverture est requise.' });
    return;
  }
  try {
    ensurePeriodOpen(db, date);
  } catch (err) {
    if (err instanceof FiscalPeriodError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    throw err;
  }
  const batchId = crypto.randomUUID();
  const now = new Date().toISOString();
  try {
    const tx = db.transaction(() => {
      for (const [index, raw] of lines.entries()) {
        const skuId = String(raw?.sku_id || '').trim();
        const quantity = Number(raw?.quantity);
        const unitCost = Number(raw?.unit_cost);
        const origin = raw?.stock_origin === 'NO_INVOICE' ? 'NO_INVOICE' : 'INVOICE';
        if (!skuId) throw new Error(`Ligne ${index + 1}: sku_id requis.`);
        if (!Number.isFinite(quantity) || quantity <= 0) {
          throw new Error(`Ligne ${index + 1}: quantité strictement positive requise.`);
        }
        if (!Number.isFinite(unitCost) || unitCost < 0) {
          throw new Error(`Ligne ${index + 1}: coût unitaire invalide.`);
        }
        recordStockMove(db, {
          skuId,
          qtyBase: quantity,
          unitCost,
          moveType: 'OPENING',
          sourceType: 'STOCK_OPENING',
          sourceId: batchId,
          stockOrigin: origin,
          actor: req.auth?.cashier_name || null,
          idempotencyKey: `opening:${batchId}:${skuId}:${origin}`
        });
      }
      db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('opening_stock_recorded', '1')").run();
    });
    tx();
    writeAudit(db, actorFromContext(req.auth), {
      action: 'STOCK_OPENING_ORIGIN',
      entity_type: 'STOCK_OPENING',
      entity_id: batchId,
      metadata: {
        date,
        line_count: lines.length,
        lines: lines.map((line: any) => ({
          sku_id: line.sku_id,
          quantity: Number(line.quantity),
          unit_cost: Number(line.unit_cost),
          stock_origin: line.stock_origin === 'NO_INVOICE' ? 'NO_INVOICE' : 'INVOICE'
        }))
      }
    });
    res.status(201).json({ id: batchId, date, line_count: lines.length });
  } catch (err: any) {
    res.status(400).json({ error: sanitizeErrorMessage(err, 'Échec du stock d’ouverture.') });
  }
});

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
    if (adj.sku_id) {
      recordStockMove(db, {
        skuId: adj.sku_id,
        qtyBase: reversalDelta,
        moveType: 'ADJUSTMENT_REVERSAL',
        sourceType: 'INVENTORY_ADJUSTMENT',
        sourceId: reversalId,
        stockOrigin: adj.stock_origin === 'NO_INVOICE' ? 'NO_INVOICE' : 'INVOICE',
        idempotencyKey: `adjustment-reversal:${reversalId}`
      });
    }

    db.prepare(`
      INSERT INTO inventory_adjustments (
        id, date, sku_id, quantity_delta, stock_origin, reason,
        reversal_of_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      reversalId,
      reversalDate,
      adj.sku_id,
      reversalDelta,
      adj.stock_origin === 'NO_INVOICE' ? 'NO_INVOICE' : 'INVOICE',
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

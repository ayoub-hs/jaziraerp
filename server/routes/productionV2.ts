import { Router, type Request, type Response } from 'express';
import { getDb } from '../db/index.js';
import { actorFromContext, writeAudit } from '../services/auditLog.js';
import { createBom, getBom, produce, resolveMaterialCost, resolveProductionLocation, reverseProductionOrder, ProductionV2Error } from '../services/productionV2Service.js';
import { FiscalPeriodError } from '../services/fiscalPeriodService.js';

export const productionV2Router = Router();

function fail(res: Response, err: any): void {
  if (err instanceof FiscalPeriodError) {
    res.status(err.status).json({ error: err.message, code: err.code });
    return;
  }
  if (err instanceof ProductionV2Error) {
    res.status(err.status).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
    return;
  }
  res.status(500).json({ error: err?.message || 'Erreur de production.' });
}

productionV2Router.get('/boms', (req: Request, res: Response) => {
  try {
    const rows = getDb().prepare(`
      SELECT b.*, s.code as output_sku_code, s.name as output_sku_name, s.variant_label as output_variant_label
      FROM boms b JOIN skus s ON s.id = b.output_sku_id
      ORDER BY b.created_at DESC
    `).all();
    res.json(rows);
  } catch (err) {
    fail(res, err);
  }
});

productionV2Router.get('/boms/:id', (req: Request, res: Response) => {
  try {
    res.json(getBom(getDb(), req.params.id));
  } catch (err) {
    fail(res, err);
  }
});

productionV2Router.post('/boms', (req: Request, res: Response) => {
  try {
    const bom = createBom(getDb(), req.body);
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'PRODUCTION_BOM_CREATED',
      entity_type: 'BOM',
      entity_id: bom.id,
      metadata: { output_sku_id: bom.output_sku_id, version: bom.version }
    });
    res.status(201).json(bom);
  } catch (err) {
    fail(res, err);
  }
});

productionV2Router.get('/batches', (req: Request, res: Response) => {
  try {
    const rows = getDb().prepare(`
      SELECT po.*, b.version as bom_version, s.code as output_sku_code,
             s.name as output_sku_name, s.variant_label as output_variant_label,
             s.base_uom as output_base_uom
      FROM production_orders po
      JOIN boms b ON b.id = po.bom_id
      JOIN skus s ON s.id = po.output_sku_id
      ORDER BY po.created_at DESC
    `).all();
    res.json(rows);
  } catch (err) {
    fail(res, err);
  }
});

productionV2Router.post('/cost-preview', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const bom = getBom(db, String(req.body?.bom_id || ''));
    const planned = Number(req.body?.qty_planned);
    if (!Number.isFinite(planned) || planned <= 0) {
      res.status(400).json({ error: 'Quantité à produire invalide.' });
      return;
    }
    const batches = planned / Number(bom.output_qty);
    const locationId = resolveProductionLocation(db, req.body?.location_id ? String(req.body.location_id) : null);
    let total = 0;
    const lines = bom.lines.map((line: any) => {
      const qty = Number(line.qty_base) * batches * (1 + Number(line.loss_pct || 0) / 100);
      const resolution = resolveMaterialCost(db, line.component_sku_id, new Date().toISOString(), locationId);
      const unitCost = resolution.unitCost;
      const lineCost = Math.round(qty * unitCost * 1000) / 1000;
      total = Math.round((total + lineCost) * 1000) / 1000;
      return {
        component_sku_id: line.component_sku_id,
        code: line.code,
        qty: Math.round(qty * 1000) / 1000,
        unit_cost: Math.round(unitCost * 1000) / 1000,
        source: resolution.source,
        source_date: resolution.sourceDate,
        line_cost: lineCost
      };
    });
    res.json({
      bom_id: bom.id,
      output_sku_id: bom.output_sku_id,
      qty_planned: planned,
      input_cost: total,
      unit_cost: Math.round((total / planned) * 1000) / 1000,
      lines
    });
  } catch (err) {
    fail(res, err);
  }
});

// POST /api/production/batches/:id/reverse - undo a completed order exactly
productionV2Router.post('/batches/:id/reverse', (req: Request, res: Response) => {
  try {
    const result = reverseProductionOrder(getDb(), req.params.id, {
      actor: req.auth?.cashier_name,
      date: req.body?.date
    });
    res.json(result);
  } catch (err) {
    fail(res, err);
  }
});

productionV2Router.get('/batches/:id', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const order: any = db.prepare(`
      SELECT po.*, b.version as bom_version, b.output_qty,
             s.code as output_sku_code, s.name as output_sku_name,
             s.variant_label as output_variant_label, s.base_uom as output_base_uom
      FROM production_orders po
      JOIN boms b ON b.id = po.bom_id
      JOIN skus s ON s.id = po.output_sku_id
      WHERE po.id = ?
    `).get(req.params.id);
    if (!order) {
      res.status(404).json({ error: 'Ordre de production introuvable.' });
      return;
    }
    const moves = db.prepare(`
      SELECT sm.*, s.code, s.name, s.variant_label
      FROM stock_moves sm JOIN skus s ON s.id = sm.sku_id
      WHERE sm.source_type = 'PRODUCTION_ORDER' AND sm.source_id = ?
      ORDER BY sm.created_at ASC, sm.rowid ASC
    `).all(order.id);
    res.json({ ...order, moves });
  } catch (err) {
    fail(res, err);
  }
});

productionV2Router.post('/batches', (req: Request, res: Response) => {
  try {
    const order = produce(getDb(), {
      bom_id: req.body?.bom_id,
      qty_planned: req.body?.qty_planned,
      actor: req.auth?.cashier_name,
      date: req.body?.date,
      lot_choices: req.body?.lot_choices,
      allow_expired_lots: req.body?.allow_expired_lots,
      expired_lot_reason: req.body?.expired_lot_reason,
      output_lot_code: req.body?.output_lot_code,
      output_expiry_date: req.body?.output_expiry_date,
      location_id: req.body?.location_id
    });
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'PRODUCTION_ORDER_COMPLETED',
      entity_type: 'PRODUCTION_ORDER',
      entity_id: order.id,
      metadata: { output_sku_id: order.output_sku_id, qty_produced: order.qty_produced }
    });
    res.status(201).json(order);
  } catch (err) {
    fail(res, err);
  }
});

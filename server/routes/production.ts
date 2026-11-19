import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { getDb, isUniqueViolation } from '../db/index.js';
import { round3 } from '../utils/money.js';
import { businessDateKey } from '../utils/businessDate.js';
import { calculateBatchRequirements, ProductionValidationError } from '../services/costingService.js';
import { requireFinitePositive, requirePastTimestamp, ValidationError } from '../utils/validation.js';
import { ensurePeriodOpen, FiscalPeriodError } from '../services/fiscalPeriodService.js';
import { actorFromContext, writeAudit } from '../services/auditLog.js';

export const productionRouter = Router();

function generateBatchNumber(db: any): string {
  const dateStr = businessDateKey();
  const prefix = `BAT-${dateStr}-`;
  const countRow: any = db.prepare(`
    SELECT COUNT(*) as cnt FROM production_batches WHERE batch_number LIKE ?
  `).get(`${prefix}%`);
  const seq = ((countRow?.cnt || 0) + 1).toString().padStart(4, '0');
  return `${prefix}${seq}`;
}

// GET /api/production/batches - list production batch history
productionRouter.get('/batches', (req: Request, res: Response) => {
  const db = getDb();
  const batches = db.prepare(`
    SELECT pb.*, f.name as formulation_name, f.base_yield_unit as formulation_base_unit, p.name as target_product_name, p.size_label
    FROM production_batches pb
    JOIN formulations f ON pb.formulation_id = f.id
    JOIN products p ON pb.target_product_id = p.id
    ORDER BY pb.date DESC, pb.created_at DESC
  `).all();

  res.json(batches);
});

// GET /api/production/batches/:id - single batch details with materials consumed
productionRouter.get('/batches/:id', (req: Request, res: Response) => {
  const db = getDb();
  const batch: any = db.prepare(`
    SELECT pb.*, f.name as formulation_name, f.base_yield_unit as formulation_base_unit, p.name as target_product_name, p.size_label
    FROM production_batches pb
    JOIN formulations f ON pb.formulation_id = f.id
    JOIN products p ON pb.target_product_id = p.id
    WHERE pb.id = ?
  `).get(req.params.id);

  if (!batch) {
    res.status(404).json({ error: 'Production batch not found' });
    return;
  }

  const materials = db.prepare(`
    SELECT mc.*, rm.name as material_name, rm.category as material_category, rm.unit as material_unit
    FROM production_batch_materials_consumed mc
    JOIN raw_materials rm ON mc.material_id = rm.id
    WHERE mc.batch_id = ?
  `).all(req.params.id);

  res.json({ ...batch, materials_consumed: materials });
});

// POST /api/production/batches - execute a production run
productionRouter.post('/batches', (req: Request, res: Response) => {
  const {
    formulation_id,
    target_product_id,
    units_produced,
    batch_volume,
    batch_volume_liters,
    date: rawDate = new Date().toISOString(),
    notes = '',
    batch_number
  } = req.body;

  if (!formulation_id || !target_product_id) {
    res.status(400).json({ error: 'La formule et le produit cible sont obligatoires.' });
    return;
  }

  const rawVolume = batch_volume ?? batch_volume_liters;
  const hasUnits = units_produced !== undefined && units_produced !== null && units_produced !== '';
  const hasVolume = rawVolume !== undefined && rawVolume !== null && rawVolume !== '';

  if (!hasUnits && !hasVolume) {
    res.status(400).json({ error: "Le volume du lot ou le nombre d'unités produites doit être spécifié." });
    return;
  }

  let units: number | null = null;
  let volume: number | null = null;
  try {
    if (hasUnits) {
      units = requireFinitePositive(units_produced, 'unités produites');
    }
    if (hasVolume) {
      volume = requireFinitePositive(rawVolume, 'volume du lot');
    }
  } catch (err: any) {
    res.status(400).json({ error: err.message });
    return;
  }

  const db = getDb();
  let date: string;
  try {
    date = requirePastTimestamp(rawDate, 'date du lot') ?? new Date().toISOString();
  } catch (err: any) {
    res.status(400).json({ error: err.message });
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

  const formulation: any = db.prepare('SELECT * FROM formulations WHERE id = ?').get(formulation_id);
  if (!formulation) {
    res.status(404).json({ error: 'Formulation not found' });
    return;
  }

  const product: any = db.prepare('SELECT * FROM products WHERE id = ?').get(target_product_id);
  if (!product) {
    res.status(404).json({ error: 'Target product SKU not found' });
    return;
  }

  // Target product's family must be manufactured with this exact formulation.
  const family: any = db.prepare('SELECT * FROM product_families WHERE id = ?').get(product.family_id);
  if (!family || family.type !== 'MANUFACTURED') {
    res.status(400).json({ error: 'Target product must belong to a MANUFACTURED family to run a production batch.' });
    return;
  }
  if (family.formulation_id !== formulation_id) {
    res.status(400).json({ error: 'Chosen formulation does not match the target product family formulation.' });
    return;
  }

  let batchRequirements: any;
  try {
    batchRequirements = calculateBatchRequirements(db, formulation_id, units, {
      batchVolume: volume,
      targetProductId: target_product_id
    });
  } catch (err: any) {
    if (err instanceof ProductionValidationError || err instanceof ValidationError) {
      res.status(400).json({ error: err.message });
      return;
    }
    console.error('[Production Error in Batch Requirements]', err);
    res.status(500).json({ error: 'Une erreur interne est survenue. Veuillez réessayer.' });
    return;
  }

  const autoNumber = !batch_number || String(batch_number).trim().length === 0;
  let finalBatchNumber = autoNumber ? generateBatchNumber(db) : String(batch_number).trim();
  const batchId = crypto.randomUUID();
  const now = new Date().toISOString();

  // Track negative stock warnings without blocking
  const negativeStockWarnings: any[] = [];
  for (const ing of batchRequirements.ingredients) {
    if (ing.remaining_stock_after_batch < 0) {
      negativeStockWarnings.push({
        material_id: ing.material_id,
        material_name: ing.material_name,
        current_stock: ing.current_stock,
        quantity_required: ing.quantity_consumed,
        deficit: round3(Math.abs(ing.remaining_stock_after_batch)),
        unit: ing.material_unit
      });
    }
  }

  const executeTx = db.transaction(() => {
    // 1. Insert production batch record
    db.prepare(`
      INSERT INTO production_batches (
        id, batch_number, date, formulation_id, target_product_id,
        batch_volume, units_produced, total_batch_cost, cost_per_unit, notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      batchId,
      finalBatchNumber,
      date,
      formulation_id,
      target_product_id,
      batchRequirements.batchVolume,
      batchRequirements.targetOutputUnits,
      batchRequirements.totalBatchCost,
      batchRequirements.costPerUnit,
      notes,
      now
    );

    // 2. Deduct materials & packaging and insert consumed records
    const insertConsumed = db.prepare(`
      INSERT INTO production_batch_materials_consumed (
        id, batch_id, material_id, quantity_consumed, unit_cost, total_cost
      ) VALUES (?, ?, ?, ?, ?, ?)
    `);

    const deductMaterial = db.prepare(`
      UPDATE raw_materials
      SET stock_quantity = stock_quantity - ?,
          updated_at = ?
      WHERE id = ?
    `);

    for (const ing of batchRequirements.ingredients) {
      insertConsumed.run(
        crypto.randomUUID(),
        batchId,
        ing.material_id,
        ing.quantity_consumed,
        ing.unit_cost,
        ing.total_cost
      );

      deductMaterial.run(ing.quantity_consumed, now, ing.material_id);
    }

    // 3. Add finished goods to target product and update cost_reference
    db.prepare(`
      UPDATE products
      SET stock_quantity = stock_quantity + ?,
          cost_reference = ?,
          updated_at = ?
      WHERE id = ?
    `).run(
      batchRequirements.targetOutputUnits,
      batchRequirements.costPerUnit,
      now,
      target_product_id
    );
  });

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      executeTx();
      break;
    } catch (err: any) {
      if (isUniqueViolation(err)) {
        if (autoNumber && attempt < 2) {
          finalBatchNumber = generateBatchNumber(db);
          continue;
        }
        res.status(409).json({ error: `Batch number already exists: ${finalBatchNumber}` });
        return;
      }
      console.error('[Production Batch DB Error]', err);
      res.status(500).json({ error: 'Une erreur interne est survenue. Veuillez réessayer.' });
      return;
    }
  }

  const createdBatch: any = db.prepare(`
    SELECT pb.*, f.name as formulation_name, f.base_yield_unit as formulation_base_unit, p.name as target_product_name, p.size_label, p.stock_quantity as new_stock_quantity
    FROM production_batches pb
    JOIN formulations f ON pb.formulation_id = f.id
    JOIN products p ON pb.target_product_id = p.id
    WHERE pb.id = ?
  `).get(batchId);

  const materialsConsumed = db.prepare(`
    SELECT mc.*, rm.name as material_name, rm.category as material_category, rm.unit as material_unit
    FROM production_batch_materials_consumed mc
    JOIN raw_materials rm ON mc.material_id = rm.id
    WHERE mc.batch_id = ?
  `).all(batchId);

  writeAudit(db, actorFromContext(req.auth), {
    action: 'PRODUCTION_BATCH_CREATED',
    entity_type: 'PRODUCTION_BATCH',
    entity_id: batchId,
    after: {
      id: batchId,
      batch_number: finalBatchNumber,
      date,
      formulation_id,
      target_product_id,
      units_produced: batchRequirements.targetOutputUnits,
      batch_volume: batchRequirements.batchVolume,
      total_batch_cost: batchRequirements.totalBatchCost,
      cost_per_unit: batchRequirements.costPerUnit
    }
  });

  res.status(201).json({
    ...createdBatch,
    materials_consumed: materialsConsumed,
    negative_stock_warnings: negativeStockWarnings
  });
});

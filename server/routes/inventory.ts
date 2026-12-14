import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { getDb } from '../db/index.js';
import { getSkuStock, recordStockMove } from '../services/stockLedgerService.js';
import { recordInventoryAdjustment } from '../services/inventoryAdjustmentService.js';
import {
  ReservationError,
  cancelReservation,
  createReservation,
  fulfillReservation,
  getAvailability,
  listReservations
} from '../services/reservationService.js';
import {
  SerialRepairError,
  createSerialRepair,
  loadRepair as getSerialRepair,
  listSerialRepairs,
  updateSerialRepairStatus
} from '../services/serialRepairService.js';
import {
  StocktakeError,
  cancelStocktake,
  createStocktake,
  finalizeStocktake,
  getStocktake,
  listStocktakes,
  saveStocktakeCounts
} from '../services/stocktakeService.js';
import {
  RecallError,
  closeRecallCampaign,
  createRecallCampaign,
  getRecallCampaign,
  listRecallCampaigns,
  recallCampaignCsv,
  updateRecallTarget
} from '../services/recallService.js';
import { round3 } from '../utils/money.js';
import { tunisDayRangeUTC, isFilterDay, businessDateISO } from '../utils/businessDate.js';
import { requirePastTimestamp, sanitizeErrorMessage } from '../utils/validation.js';
import { ensurePeriodOpen, FiscalPeriodError } from '../services/fiscalPeriodService.js';
import { requireAdmin, requireSession } from '../middleware/adminGuard.js';
import { actorFromContext, writeAudit } from '../services/auditLog.js';

export const inventoryRouter = Router();

const LOCATION_TYPES = ['STORE', 'WAREHOUSE', 'SHELF', 'PRODUCTION', 'VAN', 'POP_UP', 'MARKET'] as const;
type LocationType = (typeof LOCATION_TYPES)[number];

function validLocationType(value: unknown): value is LocationType {
  return LOCATION_TYPES.includes(String(value || '').toUpperCase() as LocationType);
}

function locationParentIsCyclic(db: any, id: string, parentId: string | null): boolean {
  if (!parentId) return false;
  if (parentId === id) return true;
  let current = parentId;
  const seen = new Set<string>();
  while (current) {
    if (current === id) return true;
    if (seen.has(current)) return true;
    seen.add(current);
    const row: any = db.prepare('SELECT parent_id FROM stock_locations WHERE id = ?').get(current);
    current = row?.parent_id || '';
  }
  return false;
}

inventoryRouter.get('/locations', (req: Request, res: Response) => {
  const db = getDb();
  const activeOnly = String(req.query.active || '') !== 'all';
  const rows = db.prepare(`
    SELECT id, name, type, parent_id, active, created_at
    FROM stock_locations
    ${activeOnly ? 'WHERE active = 1' : ''}
    ORDER BY active DESC, name ASC
  `).all();
  res.json(rows);
});

inventoryRouter.post('/locations', (req: Request, res: Response) => {
  const db = getDb();
  const name = String(req.body?.name || '').trim();
  const type = String(req.body?.type || 'STORE').trim().toUpperCase();
  const parentId = req.body?.parent_id ? String(req.body.parent_id) : null;
  if (!name) {
    res.status(400).json({ error: 'Le nom de l’emplacement est obligatoire.' });
    return;
  }
  if (!validLocationType(type)) {
    res.status(400).json({ error: `Type d’emplacement invalide: ${type}.`, code: 'INVALID_LOCATION_TYPE' });
    return;
  }
  if (parentId && !db.prepare('SELECT id FROM stock_locations WHERE id = ?').get(parentId)) {
    res.status(404).json({ error: 'Emplacement parent introuvable.' });
    return;
  }
  const id = `loc-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO stock_locations (id, name, type, parent_id, active, created_at)
    VALUES (?, ?, ?, ?, 1, ?)
  `).run(id, name, type, parentId, now);
  writeAudit(db, actorFromContext(req.auth), {
    action: 'STOCK_LOCATION_CREATED',
    entity_type: 'STOCK_LOCATION',
    entity_id: id,
    after: { name, type, parent_id: parentId, active: 1 }
  });
  res.status(201).json(db.prepare('SELECT * FROM stock_locations WHERE id = ?').get(id));
});

inventoryRouter.put('/locations/:id', (req: Request, res: Response) => {
  const db = getDb();
  const existing: any = db.prepare('SELECT * FROM stock_locations WHERE id = ?').get(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'Emplacement introuvable.' });
    return;
  }
  const name = req.body?.name === undefined ? existing.name : String(req.body.name).trim();
  const type = req.body?.type === undefined ? existing.type : String(req.body.type).trim().toUpperCase();
  const parentId = req.body?.parent_id === undefined
    ? existing.parent_id
    : (req.body.parent_id ? String(req.body.parent_id) : null);
  const active = req.body?.active === undefined ? existing.active : (req.body.active ? 1 : 0);
  if (!name) {
    res.status(400).json({ error: 'Le nom de l’emplacement est obligatoire.' });
    return;
  }
  if (!validLocationType(type)) {
    res.status(400).json({ error: `Type d’emplacement invalide: ${type}.`, code: 'INVALID_LOCATION_TYPE' });
    return;
  }
  if (parentId && !db.prepare('SELECT id FROM stock_locations WHERE id = ?').get(parentId)) {
    res.status(404).json({ error: 'Emplacement parent introuvable.' });
    return;
  }
  if (locationParentIsCyclic(db, existing.id, parentId)) {
    res.status(409).json({ error: 'Un emplacement ne peut pas être son propre parent.', code: 'LOCATION_CYCLE' });
    return;
  }
  if (existing.id === 'loc-main' && active === 0) {
    res.status(409).json({ error: 'L’emplacement principal ne peut pas être désactivé.', code: 'LOCATION_DEFAULT' });
    return;
  }
  db.prepare(`
    UPDATE stock_locations SET name = ?, type = ?, parent_id = ?, active = ? WHERE id = ?
  `).run(name, type, parentId, active, existing.id);
  writeAudit(db, actorFromContext(req.auth), {
    action: 'STOCK_LOCATION_UPDATED',
    entity_type: 'STOCK_LOCATION',
    entity_id: existing.id,
    before: existing,
    after: { name, type, parent_id: parentId, active }
  });
  res.json(db.prepare('SELECT * FROM stock_locations WHERE id = ?').get(existing.id));
});

inventoryRouter.delete('/locations/:id', (req: Request, res: Response) => {
  const db = getDb();
  const existing: any = db.prepare('SELECT * FROM stock_locations WHERE id = ?').get(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'Emplacement introuvable.' });
    return;
  }
  if (existing.id === 'loc-main') {
    res.status(409).json({ error: 'L’emplacement principal ne peut pas être supprimé.', code: 'LOCATION_DEFAULT' });
    return;
  }
  const referenced = Boolean(
    db.prepare(`
      SELECT 1 FROM stock_moves WHERE location_id = ?
      UNION ALL
      SELECT 1 FROM stock_levels WHERE location_id = ?
      UNION ALL
      SELECT 1 FROM stock_origin_levels WHERE location_id = ?
      LIMIT 1
    `).get(existing.id, existing.id, existing.id)
  );
  if (referenced) {
    db.prepare('UPDATE stock_locations SET active = 0 WHERE id = ?').run(existing.id);
    writeAudit(db, actorFromContext(req.auth), {
      action: 'STOCK_LOCATION_DEACTIVATED',
      entity_type: 'STOCK_LOCATION',
      entity_id: existing.id,
      before: existing,
      after: { active: 0 }
    });
    res.json({ deactivated: true, location: db.prepare('SELECT * FROM stock_locations WHERE id = ?').get(existing.id) });
    return;
  }
  db.prepare('DELETE FROM stock_locations WHERE id = ?').run(existing.id);
  writeAudit(db, actorFromContext(req.auth), {
    action: 'STOCK_LOCATION_DELETED',
    entity_type: 'STOCK_LOCATION',
    entity_id: existing.id,
    before: existing
  });
  res.json({ deleted: true, id: existing.id });
});

// Per-location, per-lot stock for the transfer picker. Pool quantities come
// from stock_origin_levels so a transfer can never cross INVOICE/NO_INVOICE.
inventoryRouter.get('/stock-by-location', (req: Request, res: Response) => {
  const db = getDb();
  const skuId = String(req.query.sku_id || '').trim();
  if (!skuId) {
    res.status(400).json({ error: 'sku_id est obligatoire.' });
    return;
  }
  const sku: any = db.prepare('SELECT id FROM skus WHERE id = ?').get(skuId);
  if (!sku) {
    res.status(404).json({ error: 'SKU introuvable.' });
    return;
  }
  const rows = db.prepare(`
    SELECT
      sl.location_id,
      l.name AS location_name,
      l.type AS location_type,
      sl.lot_id,
      lo.lot_code,
      COALESCE(lo.is_default_lot, 0) AS is_default_lot,
      lo.expiry_date,
      ROUND(sl.qty, 3) AS qty,
      ROUND(sl.value, 3) AS value,
      ROUND(COALESCE(i.qty, 0), 3) AS invoice_qty,
      ROUND(COALESCE(n.qty, 0), 3) AS libre_qty
    FROM stock_levels sl
    JOIN stock_locations l ON l.id = sl.location_id
    LEFT JOIN lots lo ON lo.id = sl.lot_id
    LEFT JOIN stock_origin_levels i
      ON i.sku_id = sl.sku_id AND i.location_id = sl.location_id
      AND i.lot_id = sl.lot_id AND i.origin = 'INVOICE'
    LEFT JOIN stock_origin_levels n
      ON n.sku_id = sl.sku_id AND n.location_id = sl.location_id
      AND n.lot_id = sl.lot_id AND n.origin = 'NO_INVOICE'
    WHERE sl.sku_id = ? AND sl.qty != 0
    ORDER BY l.name ASC, lo.lot_code ASC
  `).all(skuId);
  res.json(rows);
});

const LOT_STATUSES = ['AVAILABLE', 'QUARANTINE', 'EXPIRED', 'CONSUMED'] as const;
/**
 * Lots are the real expiry inventory behind `skus.track_lots`. The default lot
 * for untracked SKUs is never exposed or edited.
 */
inventoryRouter.get('/lots', (req: Request, res: Response) => {
  const db = getDb();
  const skuId = String(req.query.sku_id || '').trim();
  const status = String(req.query.status || '').trim().toUpperCase();
  const clauses = ['l.is_default_lot = 0'];
  const params: any[] = [];
  if (skuId) {
    clauses.push('l.sku_id = ?');
    params.push(skuId);
  }
  if (status) {
    clauses.push('l.status = ?');
    params.push(status);
  }
  const includeEmpty = String(req.query.include_empty || '') === '1';
  const rows = db.prepare(`
    SELECT l.*, COALESCE(SUM(sl.qty), 0) AS qty_base
    FROM lots l
    LEFT JOIN stock_levels sl ON sl.lot_id = l.id
    WHERE ${clauses.join(' AND ')}
    GROUP BY l.id
    ${includeEmpty ? '' : 'HAVING COALESCE(SUM(sl.qty), 0) <> 0'}
    ORDER BY l.expiry_date ASC NULLS LAST, l.created_at ASC
  `).all(...params);
  res.json(rows);
});

inventoryRouter.post('/lots', (req: Request, res: Response) => {
  const db = getDb();
  const skuId = String(req.body?.sku_id || '').trim();
  const lotCode = String(req.body?.lot_code || '').trim();
  const expiryDate = req.body?.expiry_date ? String(req.body.expiry_date).trim() : null;
  const status = String(req.body?.status || 'AVAILABLE').trim().toUpperCase();
  if (!skuId || !lotCode) {
    res.status(400).json({ error: 'sku_id et lot_code sont obligatoires.' });
    return;
  }
  if (expiryDate && !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) {
    res.status(400).json({ error: 'expiry_date doit être YYYY-MM-DD.' });
    return;
  }
  if (!LOT_STATUSES.includes(status as any)) {
    res.status(400).json({ error: `Statut de lot invalide: ${status}.`, code: 'INVALID_LOT_STATUS' });
    return;
  }
  const sku: any = db.prepare('SELECT id, track_stock, track_lots FROM skus WHERE id = ?').get(skuId);
  if (!sku) {
    res.status(404).json({ error: 'SKU introuvable.' });
    return;
  }
  if (Number(sku.track_lots) !== 1) {
    res.status(422).json({ error: 'Ce SKU ne suit pas les lots.', code: 'LOTS_NOT_TRACKED' });
    return;
  }
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  try {
    db.prepare(`
      INSERT INTO lots (id, sku_id, lot_code, is_default_lot, expiry_date, status, created_at, updated_at)
      VALUES (?, ?, ?, 0, ?, ?, ?, ?)
    `).run(id, skuId, lotCode, expiryDate, status, now, now);
  } catch (err: any) {
    if (String(err?.message || '').includes('UNIQUE constraint failed')) {
      res.status(409).json({ error: `Le lot ${lotCode} existe déjà pour ce SKU.`, code: 'LOT_EXISTS' });
      return;
    }
    throw err;
  }
  writeAudit(db, actorFromContext(req.auth), {
    action: 'LOT_CREATED',
    entity_type: 'LOT',
    entity_id: id,
    after: { sku_id: skuId, lot_code: lotCode, expiry_date: expiryDate, status }
  });
  res.status(201).json(db.prepare('SELECT * FROM lots WHERE id = ?').get(id));
});

inventoryRouter.put('/lots/:id', (req: Request, res: Response) => {
  const db = getDb();
  const existing: any = db.prepare('SELECT * FROM lots WHERE id = ?').get(req.params.id);
  if (!existing || Number(existing.is_default_lot) === 1) {
    res.status(404).json({ error: 'Lot introuvable.' });
    return;
  }
  const expiryDate = req.body?.expiry_date === undefined
    ? existing.expiry_date
    : (req.body.expiry_date ? String(req.body.expiry_date).trim() : null);
  const status = req.body?.status === undefined
    ? existing.status
    : String(req.body.status).trim().toUpperCase();
  if (expiryDate && !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) {
    res.status(400).json({ error: 'expiry_date doit être YYYY-MM-DD.' });
    return;
  }
  if (!LOT_STATUSES.includes(status as any)) {
    res.status(400).json({ error: `Statut de lot invalide: ${status}.`, code: 'INVALID_LOT_STATUS' });
    return;
  }
  db.prepare('UPDATE lots SET expiry_date = ?, status = ?, updated_at = ? WHERE id = ?')
    .run(expiryDate, status, new Date().toISOString(), existing.id);
  writeAudit(db, actorFromContext(req.auth), {
    action: 'LOT_UPDATED',
    entity_type: 'LOT',
    entity_id: existing.id,
    before: { expiry_date: existing.expiry_date, status: existing.status },
    after: { expiry_date: expiryDate, status }
  });
  res.json(db.prepare('SELECT * FROM lots WHERE id = ?').get(existing.id));
});

const SERIAL_STATUSES = ['IN_STOCK', 'RESERVED', 'SOLD', 'RETURNED', 'IN_REPAIR', 'SCRAPPED'] as const;

inventoryRouter.get('/serials', (req: Request, res: Response) => {
  const db = getDb();
  const skuId = String(req.query.sku_id || '').trim();
  const status = String(req.query.status || '').trim().toUpperCase();
  const clauses: string[] = [];
  const params: any[] = [];
  if (skuId) {
    clauses.push('s.sku_id = ?');
    params.push(skuId);
  }
  if (status) {
    clauses.push('s.status = ?');
    params.push(status);
  }
  const rows = db.prepare(`
    SELECT s.*, sk.name AS sku_name, sk.code AS sku_code
    FROM serials s
    JOIN skus sk ON sk.id = s.sku_id
    ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''}
    ORDER BY s.created_at DESC
    LIMIT 500
  `).all(...params);
  res.json(rows);
});

inventoryRouter.post('/serials', (req: Request, res: Response) => {
  const db = getDb();
  const skuId = String(req.body?.sku_id || '').trim();
  const serialNumber = String(req.body?.serial_number || '').trim();
  const status = String(req.body?.status || 'IN_STOCK').trim().toUpperCase();
  const warrantyUntil = req.body?.warranty_until ? String(req.body.warranty_until).trim() : null;
  const notes = req.body?.notes ? String(req.body.notes).trim() : null;
  if (!skuId || !serialNumber) {
    res.status(400).json({ error: 'sku_id et serial_number sont obligatoires.' });
    return;
  }
  if (!SERIAL_STATUSES.includes(status as any)) {
    res.status(400).json({ error: `Statut de série invalide: ${status}.`, code: 'INVALID_SERIAL_STATUS' });
    return;
  }
  if (warrantyUntil && !/^\d{4}-\d{2}-\d{2}$/.test(warrantyUntil)) {
    res.status(400).json({ error: 'warranty_until doit être YYYY-MM-DD.' });
    return;
  }
  const sku: any = db.prepare('SELECT id, track_serials FROM skus WHERE id = ?').get(skuId);
  if (!sku) {
    res.status(404).json({ error: 'SKU introuvable.' });
    return;
  }
  if (Number(sku.track_serials) !== 1) {
    res.status(422).json({ error: 'Ce SKU ne suit pas les numéros de série.', code: 'SERIALS_NOT_TRACKED' });
    return;
  }
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  try {
    db.prepare(`
      INSERT INTO serials (id, sku_id, serial_number, status, warranty_until, notes, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, skuId, serialNumber, status, warrantyUntil, notes, now, now);
  } catch (err: any) {
    if (String(err?.message || '').includes('UNIQUE constraint failed')) {
      res.status(409).json({ error: `La série ${serialNumber} existe déjà pour ce SKU.`, code: 'SERIAL_EXISTS' });
      return;
    }
    throw err;
  }
  db.prepare(`
    INSERT INTO serial_movements (id, serial_id, at, action, actor_id, metadata_json)
    VALUES (?, ?, ?, 'CREATED', ?, ?)
  `).run(crypto.randomUUID(), id, now, req.auth?.cashier_id || null, JSON.stringify({ status }));
  writeAudit(db, actorFromContext(req.auth), {
    action: 'SERIAL_CREATED',
    entity_type: 'SERIAL',
    entity_id: id,
    after: { sku_id: skuId, serial_number: serialNumber, status, warranty_until: warrantyUntil }
  });
  res.status(201).json(db.prepare('SELECT * FROM serials WHERE id = ?').get(id));
});

// ==========================================
// Serial repairs (SAV / RMA)
// ==========================================

function failRepair(res: Response, err: any): void {
  if (err instanceof SerialRepairError) {
    res.status(err.status).json({ error: err.message, code: err.code });
    return;
  }
  res.status(400).json({ error: sanitizeErrorMessage(err, 'Opération SAV impossible.') });
}

inventoryRouter.post('/serials/:id/repairs', (req: Request, res: Response) => {
  try {
    const repair = createSerialRepair(getDb(), req.params.id, {
      fault: req.body?.fault,
      notes: req.body?.notes ?? null,
      actor: req.auth?.cashier_name || req.auth?.role || null
    });
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'SERIAL_REPAIR_CREATED',
      entity_type: 'SERIAL_REPAIR',
      entity_id: repair.id,
      after: {
        ticket_number: repair.ticket_number,
        serial_id: repair.serial_id,
        fault: repair.fault
      }
    });
    res.status(201).json(repair);
  } catch (err) {
    failRepair(res, err);
  }
});

inventoryRouter.get('/repairs', (req: Request, res: Response) => {
  try {
    res.json(listSerialRepairs(getDb(), {
      serialId: req.query.serial_id ? String(req.query.serial_id) : undefined,
      status: req.query.status ? String(req.query.status) : undefined,
      open: String(req.query.open || '') === '1' || String(req.query.open || '') === 'true',
      limit: Number(req.query.limit) || 100
    }));
  } catch (err) {
    failRepair(res, err);
  }
});

inventoryRouter.get('/repairs/:id', (req: Request, res: Response) => {
  try {
    res.json(getSerialRepair(getDb(), req.params.id));
  } catch (err) {
    failRepair(res, err);
  }
});

inventoryRouter.put('/repairs/:id/status', (req: Request, res: Response) => {
  try {
    const repair = updateSerialRepairStatus(getDb(), req.params.id, req.body?.status, {
      actor: req.auth?.cashier_name || req.auth?.role || null
    });
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'SERIAL_REPAIR_STATUS',
      entity_type: 'SERIAL_REPAIR',
      entity_id: repair.id,
      after: { ticket_number: repair.ticket_number, status: repair.status }
    });
    res.json(repair);
  } catch (err) {
    failRepair(res, err);
  }
});

// Serial/IMEI lookup for support and warranty checks. A serial number is
// unique per SKU, not globally, so the response is a list of matches.
inventoryRouter.get('/serials/lookup', (req: Request, res: Response) => {
  const db = getDb();
  const serialNumber = String(req.query.serial_number || '').trim();
  if (!serialNumber) {
    res.status(400).json({ error: 'serial_number est obligatoire.' });
    return;
  }
  const rows = db.prepare(`
    SELECT
      se.id, se.sku_id, se.serial_number, se.status, se.warranty_until,
      se.sold_sale_id, se.sold_at, se.created_at,
      s.code AS sku_code, s.name AS sku_name, s.variant_label,
      p.name AS product_name,
      sa.receipt_number, sa.date AS sale_date, sa.customer_id,
      COALESCE(c.name, sa.customer_name_snapshot) AS customer_name,
      c.phone AS customer_phone,
      pu.purchase_number, pu.date AS purchase_date, sup.name AS supplier_name
    FROM serials se
    JOIN skus s ON s.id = se.sku_id
    JOIN products p ON p.id = s.product_id
    LEFT JOIN sales sa ON sa.id = se.sold_sale_id
    LEFT JOIN customers c ON c.id = sa.customer_id
    LEFT JOIN purchase_items pi ON pi.id = se.purchase_item_id
    LEFT JOIN purchases pu ON pu.id = pi.purchase_id
    LEFT JOIN suppliers sup ON sup.id = pu.supplier_id
    WHERE se.serial_number = ?
    ORDER BY se.created_at DESC
    LIMIT 20
  `).all(serialNumber);
  const today = businessDateISO();
  res.json({
    serial_number: serialNumber,
    matches: rows.map((row: any) => ({
      ...row,
      warranty_status: !row.warranty_until
        ? 'NONE'
        : String(row.warranty_until) >= today
          ? 'IN_WARRANTY'
          : 'EXPIRED'
    }))
  });
});

inventoryRouter.put('/serials/:id', (req: Request, res: Response) => {
  const db = getDb();
  const existing: any = db.prepare('SELECT * FROM serials WHERE id = ?').get(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'Numéro de série introuvable.' });
    return;
  }
  const status = req.body?.status === undefined
    ? existing.status
    : String(req.body.status).trim().toUpperCase();
  const warrantyUntil = req.body?.warranty_until === undefined
    ? existing.warranty_until
    : (req.body.warranty_until ? String(req.body.warranty_until).trim() : null);
  const notes = req.body?.notes === undefined ? existing.notes : (req.body.notes ? String(req.body.notes).trim() : null);
  if (!SERIAL_STATUSES.includes(status as any)) {
    res.status(400).json({ error: `Statut de série invalide: ${status}.`, code: 'INVALID_SERIAL_STATUS' });
    return;
  }
  if (warrantyUntil && !/^\d{4}-\d{2}-\d{2}$/.test(warrantyUntil)) {
    res.status(400).json({ error: 'warranty_until doit être YYYY-MM-DD.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE serials SET status = ?, warranty_until = ?, notes = ?, updated_at = ? WHERE id = ?
  `).run(status, warrantyUntil, notes, now, existing.id);
  if (status !== existing.status) {
    db.prepare(`
      INSERT INTO serial_movements (id, serial_id, at, action, actor_id, metadata_json)
      VALUES (?, ?, ?, 'STATUS_CHANGE', ?, ?)
    `).run(
      crypto.randomUUID(),
      existing.id,
      now,
      req.auth?.cashier_id || null,
      JSON.stringify({ before: existing.status, after: status })
    );
  }
  writeAudit(db, actorFromContext(req.auth), {
    action: 'SERIAL_UPDATED',
    entity_type: 'SERIAL',
    entity_id: existing.id,
    before: { status: existing.status, warranty_until: existing.warranty_until, notes: existing.notes },
    after: { status, warranty_until: warrantyUntil, notes }
  });
  res.json(db.prepare('SELECT * FROM serials WHERE id = ?').get(existing.id));
});

/**
 * Atomic location transfer. The source leg is costed from its origin pool and
 * the destination leg reuses that exact unit cost, so a transfer never changes
 * the stock value or the INVOICE/NO_INVOICE split.
 */inventoryRouter.post('/transfers', (req: Request, res: Response) => {
  const db = getDb();
  const skuId = String(req.body?.sku_id || '').trim();
  const fromId = String(req.body?.from_location_id || '').trim();
  const toId = String(req.body?.to_location_id || '').trim();
  const qtyBase = round3(Number(req.body?.qty_base));
  const lotId = req.body?.lot_id ? String(req.body.lot_id) : null;
  const stockOrigin = String(req.body?.stock_origin || 'INVOICE').toUpperCase() === 'NO_INVOICE'
    ? 'NO_INVOICE'
    : 'INVOICE';
  const idempotencyKey = req.body?.idempotency_key ? String(req.body.idempotency_key).trim() : null;

  if (!skuId || !fromId || !toId) {
    res.status(400).json({ error: 'sku_id, from_location_id et to_location_id sont obligatoires.' });
    return;
  }
  if (fromId === toId) {
    res.status(400).json({ error: 'Les emplacements source et destination doivent être différents.', code: 'SAME_LOCATION' });
    return;
  }
  if (!Number.isFinite(qtyBase) || qtyBase <= 0) {
    res.status(400).json({ error: 'qty_base doit être strictement positif.' });
    return;
  }
  if (idempotencyKey) {
    const existing: any = db.prepare(
      "SELECT id FROM stock_moves WHERE source_type = 'TRANSFER' AND idempotency_key = ?"
    ).get(`${idempotencyKey}:out`);
    if (existing) {
      res.status(200).json({ duplicate: true, move_id: existing.id });
      return;
    }
  }
  try {
    const transferId = crypto.randomUUID();
    const result = db.transaction(() => {
      const source: any = db.prepare(`
        SELECT COALESCE(SUM(qty), 0) AS qty
        FROM stock_origin_levels
        WHERE sku_id = ? AND location_id = ? AND origin = ?
          ${lotId ? 'AND lot_id = ?' : ''}
      `).get(...(lotId ? [skuId, fromId, stockOrigin, lotId] : [skuId, fromId, stockOrigin]));
      if (Number(source?.qty || 0) + 0.0005 < qtyBase) {
        throw new Error(`INSUFFICIENT_STOCK:${round3(Number(source?.qty || 0))}`);
      }

      const out = recordStockMove(db, {
        skuId,
        locationId: fromId,
        lotId,
        qtyBase: -qtyBase,
        unitCost: 0,
        moveType: 'TRANSFER_OUT',
        stockOrigin,
        sourceType: 'TRANSFER',
        sourceId: transferId,
        idempotencyKey: idempotencyKey ? `${idempotencyKey}:out` : undefined,
        actor: req.auth?.cashier_name || undefined
      });
      const outMove: any = db.prepare('SELECT unit_cost, lot_id FROM stock_moves WHERE id = ?').get(out.id);
      const inbound = recordStockMove(db, {
        skuId,
        locationId: toId,
        lotId: outMove?.lot_id || lotId,
        qtyBase,
        unitCost: Number(outMove?.unit_cost) || 0,
        useProvidedCost: true,
        moveType: 'TRANSFER_IN',
        stockOrigin,
        sourceType: 'TRANSFER',
        sourceId: transferId,
        idempotencyKey: idempotencyKey ? `${idempotencyKey}:in` : undefined,
        actor: req.auth?.cashier_name || undefined
      });
      return { transfer_id: transferId, out, inbound };
    })();

    writeAudit(db, actorFromContext(req.auth), {
      action: 'STOCK_TRANSFERRED',
      entity_type: 'STOCK_TRANSFER',
      entity_id: result.transfer_id,
      after: {
        sku_id: skuId,
        from_location_id: fromId,
        to_location_id: toId,
        qty_base: qtyBase,
        stock_origin: stockOrigin
      }
    });
    res.status(201).json(result);
  } catch (err: any) {
    if (String(err?.message || '').startsWith('INSUFFICIENT_STOCK')) {
      const available = String(err.message).split(':')[1];
      res.status(409).json({
        error: `Stock insuffisant à l’emplacement source (${available} disponible(s)).`,
        code: 'INSUFFICIENT_STOCK'
      });
      return;
    }
    res.status(400).json({ error: sanitizeErrorMessage(err) });
  }
});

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
      res.status(400).json({ error: 'start_date doit être au format AAAA-MM-JJ' });
      return;
    }
    where += ' AND mov.date >= ?';
    params.push(tunisDayRangeUTC(day).start);
  }
  if (end_date) {
    const day = String(end_date);
    if (!isFilterDay(day)) {
      res.status(400).json({ error: 'end_date doit être au format AAAA-MM-JJ' });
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

// ==========================================
// Stock reservations / ATP
// ==========================================

function failReservation(res: Response, err: any): void {
  if (err instanceof ReservationError) {
    res.status(err.status).json({ error: err.message, code: err.code });
    return;
  }
  res.status(400).json({ error: sanitizeErrorMessage(err, 'Opération de réservation impossible.') });
}

inventoryRouter.get('/availability', requireSession, (req: Request, res: Response) => {
  try {
    const skuId = String(req.query.sku_id || '').trim();
    if (!skuId) {
      res.status(400).json({ error: 'sku_id est obligatoire.' });
      return;
    }
    res.json(getAvailability(getDb(), {
      skuId,
      locationId: req.query.location_id ? String(req.query.location_id) : undefined,
      lotId: req.query.lot_id ? String(req.query.lot_id) : undefined
    }));
  } catch (err) {
    failReservation(res, err);
  }
});

inventoryRouter.get('/reservations', requireSession, (req: Request, res: Response) => {
  try {
    res.json(listReservations(getDb(), {
      status: req.query.status ? String(req.query.status) : undefined,
      skuId: req.query.sku_id ? String(req.query.sku_id) : undefined,
      open: String(req.query.open || '') === '1' || String(req.query.open || '') === 'true',
      limit: Number(req.query.limit) || 100
    }));
  } catch (err) {
    failReservation(res, err);
  }
});

inventoryRouter.post('/reservations', (req: Request, res: Response) => {
  try {
    const reservation = createReservation(getDb(), {
      skuId: String(req.body?.sku_id || '').trim(),
      locationId: req.body?.location_id ? String(req.body.location_id) : undefined,
      lotId: req.body?.lot_id ? String(req.body.lot_id) : null,
      customerId: req.body?.customer_id ? String(req.body.customer_id) : null,
      qtyBase: Number(req.body?.qty_base),
      expiresAt: req.body?.expires_at ? String(req.body.expires_at) : null,
      notes: req.body?.notes ?? null,
      createdBy: req.auth?.cashier_name || req.auth?.role || null
    });
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'STOCK_RESERVATION_CREATED',
      entity_type: 'STOCK_RESERVATION',
      entity_id: reservation.id,
      after: {
        reservation_number: reservation.reservation_number,
        sku_id: reservation.sku_id,
        location_id: reservation.location_id,
        lot_id: reservation.lot_id,
        qty_base: reservation.qty_base,
        expires_at: reservation.expires_at
      }
    });
    res.status(201).json(reservation);
  } catch (err) {
    failReservation(res, err);
  }
});

inventoryRouter.post('/reservations/:id/cancel', (req: Request, res: Response) => {
  try {
    const reservation = cancelReservation(getDb(), req.params.id);
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'STOCK_RESERVATION_CANCELLED',
      entity_type: 'STOCK_RESERVATION',
      entity_id: reservation.id,
      metadata: { reservation_number: reservation.reservation_number }
    });
    res.json(reservation);
  } catch (err) {
    failReservation(res, err);
  }
});

inventoryRouter.post('/reservations/:id/fulfill', (req: Request, res: Response) => {
  try {
    const reservation = fulfillReservation(getDb(), req.params.id);
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'STOCK_RESERVATION_FULFILLED',
      entity_type: 'STOCK_RESERVATION',
      entity_id: reservation.id,
      metadata: { reservation_number: reservation.reservation_number }
    });
    res.json(reservation);
  } catch (err) {
    failReservation(res, err);
  }
});

// ==========================================
// Stocktakes (location + lot cycle counts)
// ==========================================

function failStocktake(res: Response, err: any): void {
  if (err instanceof StocktakeError) {
    res.status(err.status).json({ error: err.message, code: err.code });
    return;
  }
  if (err instanceof FiscalPeriodError) {
    res.status(err.status).json({ error: err.message, code: err.code });
    return;
  }
  res.status(400).json({ error: sanitizeErrorMessage(err, 'Inventaire impossible.') });
}

inventoryRouter.get('/stocktakes', (req: Request, res: Response) => {
  try {
    res.json(listStocktakes(getDb(), Number(req.query.limit) || 50));
  } catch (err) {
    failStocktake(res, err);
  }
});

inventoryRouter.post('/stocktakes', (req: Request, res: Response) => {
  try {
    const stocktake = createStocktake(getDb(), {
      locationId: String(req.body?.location_id || ''),
      notes: req.body?.notes ?? null,
      includeEmpty: req.body?.include_empty === true || req.body?.include_empty === 1,
      createdBy: req.auth?.cashier_name || req.auth?.role || null
    });
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'STOCKTAKE_CREATED',
      entity_type: 'STOCKTAKE',
      entity_id: stocktake.id,
      after: {
        stocktake_number: stocktake.stocktake_number,
        location_id: stocktake.location_id,
        line_count: stocktake.lines.length
      }
    });
    res.status(201).json(stocktake);
  } catch (err) {
    failStocktake(res, err);
  }
});

inventoryRouter.get('/stocktakes/:id', (req: Request, res: Response) => {
  try {
    res.json(getStocktake(getDb(), req.params.id));
  } catch (err) {
    failStocktake(res, err);
  }
});

inventoryRouter.put('/stocktakes/:id/counts', (req: Request, res: Response) => {
  try {
    const stocktake = saveStocktakeCounts(getDb(), req.params.id, req.body?.counts);
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'STOCKTAKE_COUNTS_SAVED',
      entity_type: 'STOCKTAKE',
      entity_id: stocktake.id,
      metadata: { counted: Array.isArray(req.body?.counts) ? req.body.counts.length : 0 }
    });
    res.json(stocktake);
  } catch (err) {
    failStocktake(res, err);
  }
});

inventoryRouter.post('/stocktakes/:id/finalize', (req: Request, res: Response) => {
  try {
    const result = finalizeStocktake(
      getDb(),
      req.params.id,
      req.auth?.cashier_name || req.auth?.role || null
    );
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'STOCKTAKE_FINALIZED',
      entity_type: 'STOCKTAKE',
      entity_id: result.stocktake.id,
      after: {
        stocktake_number: result.stocktake.stocktake_number,
        posted_adjustments: result.posted
      }
    });
    res.json(result);
  } catch (err) {
    failStocktake(res, err);
  }
});

inventoryRouter.post('/stocktakes/:id/cancel', (req: Request, res: Response) => {
  try {
    const stocktake = cancelStocktake(getDb(), req.params.id);
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'STOCKTAKE_CANCELLED',
      entity_type: 'STOCKTAKE',
      entity_id: stocktake.id
    });
    res.json(stocktake);
  } catch (err) {
    failStocktake(res, err);
  }
});

// POST /api/inventory/adjust & /api/inventory/adjustment - record manual stock adjustment (shrinkage, damage, miscount)
const SHRINKAGE_REASON_CODES = [
  'DAMAGED',
  'EXPIRED',
  'THEFT',
  'COUNT_ERROR',
  'SAMPLE',
  'SUPPLIER_ERROR',
  'OTHER'
] as const;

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
  const reasonCode = String(req.body?.reason_code || 'OTHER').trim().toUpperCase();

  if (!itemId || quantity_delta === undefined || !reason) {
    res.status(400).json({ error: 'sku_id, quantity_delta et reason sont requis' });
    return;
  }
  if (!SHRINKAGE_REASON_CODES.includes(reasonCode as any)) {
    res.status(400).json({
      error: `Motif de perte invalide: ${reasonCode}.`,
      code: 'INVALID_REASON_CODE'
    });
    return;
  }

  const delta = Number(quantity_delta);
  if (!Number.isFinite(delta) || delta === 0) {
    res.status(400).json({ error: 'quantity_delta doit être un nombre non nul' });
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
  let adjustmentId = '';
  let updatedStock = 0;

  const adjustTx = db.transaction(() => {
    const result = recordInventoryAdjustment(db, {
      skuId: itemId,
      delta,
      stockOrigin,
      lotId: req.body?.lot_id ? String(req.body.lot_id) : null,
      reason: reason.trim(),
      reasonCode,
      date: validDate
    });
    adjustmentId = result.id;
    updatedStock = result.newStock;
  });

  try {
    adjustTx();
  } catch (err: any) {
    res.status(err.status || 404).json({ error: err.message });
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
      reason_code: reasonCode,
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
    res.status(404).json({ error: 'Ajustement de stock introuvable' });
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
      message: 'Ajustement annulé ; la ligne d’origine est conservée dans le journal'
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

function failRecall(res: Response, err: any): void {
  if (err instanceof RecallError) {
    res.status(err.status).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
    return;
  }
  res.status(400).json({ error: err?.message || 'Opération de rappel impossible.' });
}

inventoryRouter.get('/recalls', requireAdmin, (_req: Request, res: Response) => {
  try {
    res.json(listRecallCampaigns(getDb()));
  } catch (err) {
    failRecall(res, err);
  }
});

inventoryRouter.post('/recalls', (req: Request, res: Response) => {
  try {
    const campaign = createRecallCampaign(getDb(), {
      targetType: req.body?.target_type === 'SERIAL' ? 'SERIAL' : 'LOT',
      targetCode: String(req.body?.target_code || ''),
      skuCode: req.body?.sku_code ? String(req.body.sku_code) : null,
      reason: String(req.body?.reason || ''),
      notes: req.body?.notes ?? null,
      createdBy: req.auth?.cashier_name || req.auth?.role || null
    });
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'RECALL_CREATED',
      entity_type: 'RECALL_CAMPAIGN',
      entity_id: campaign.id,
      after: {
        campaign_number: campaign.campaign_number,
        target_type: campaign.target_type,
        target_label: campaign.target_label,
        target_count: campaign.targets.length
      }
    });
    res.status(201).json(campaign);
  } catch (err) {
    failRecall(res, err);
  }
});

inventoryRouter.get('/recalls/:id', requireAdmin, (req: Request, res: Response) => {
  try {
    res.json(getRecallCampaign(getDb(), req.params.id));
  } catch (err) {
    failRecall(res, err);
  }
});

inventoryRouter.get('/recalls/:id/export.csv', requireAdmin, (req: Request, res: Response) => {
  try {
    const campaign = getRecallCampaign(getDb(), req.params.id);
    const csv = recallCampaignCsv(getDb(), campaign.id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${campaign.campaign_number}.csv"`
    );
    res.send(csv);
  } catch (err) {
    failRecall(res, err);
  }
});

inventoryRouter.put('/recalls/:id/targets/:targetId', (req: Request, res: Response) => {
  try {
    const campaign = updateRecallTarget(getDb(), req.params.id, req.params.targetId, {
      contactStatus: req.body?.contact_status,
      notes: req.body?.notes
    });
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'RECALL_TARGET_UPDATED',
      entity_type: 'RECALL_CAMPAIGN',
      entity_id: campaign.id,
      metadata: {
        target_id: req.params.targetId,
        contact_status: req.body?.contact_status ?? null
      }
    });
    res.json(campaign);
  } catch (err) {
    failRecall(res, err);
  }
});

inventoryRouter.post('/recalls/:id/close', (req: Request, res: Response) => {
  try {
    const campaign = closeRecallCampaign(
      getDb(),
      req.params.id,
      req.auth?.cashier_name || req.auth?.role || null
    );
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'RECALL_CLOSED',
      entity_type: 'RECALL_CAMPAIGN',
      entity_id: campaign.id,
      after: { campaign_number: campaign.campaign_number }
    });
    res.json(campaign);
  } catch (err) {
    failRecall(res, err);
  }
});

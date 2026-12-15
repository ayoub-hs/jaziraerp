import crypto from 'crypto';
import { getDb } from '../db/index.js';
import { round3 } from '../utils/money.js';
import { getSku } from './catalogV2Service.js';
import { getSkuStock, recordStockMove, ensureDefaultLocation, DEFAULT_LOCATION_ID } from './stockLedgerService.js';
import { ensurePeriodOpen } from './fiscalPeriodService.js';
import { writeAudit } from './auditLog.js';
import { businessDateKey } from '../utils/businessDate.js';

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
export function resolveMaterialCost(
  db: any,
  skuId: string,
  dateIso: string,
  locationId: string = DEFAULT_LOCATION_ID
): MaterialCostResolution {
  const productionDay = String(dateIso || new Date().toISOString()).slice(0, 10);

  // T31: the pool average and last-known average are read at the production
  // location; purchase/reference fallbacks stay global (purchases are not
  // location-scoped).
  const level: any = db.prepare('SELECT COALESCE(SUM(qty),0) AS qty, COALESCE(SUM(value),0) AS value FROM stock_levels WHERE sku_id = ? AND location_id = ?').get(skuId, locationId);
  const onHand = Number(level?.qty) || 0;
  if (onHand > 0) {
    const average = (Number(level?.value) || 0) / onHand;
    if (round3(average) > 0) {
      return { unitCost: average, source: 'POOL_AVERAGE', sourceDate: null };
    }
  }

  const lastMove: any = db.prepare(`
    SELECT unit_cost, created_at FROM stock_moves
    WHERE sku_id = ? AND unit_cost > 0 AND location_id = ? AND date(created_at) <= date(?)
    ORDER BY created_at DESC, rowid DESC LIMIT 1
  `).get(skuId, locationId, productionDay);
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

interface LotTake {
  lotId: string;
  lotCode: string;
  origin: 'INVOICE' | 'NO_INVOICE';
  qty: number;
  unitCost: number;
  source: MaterialCostSource;
  expired: boolean;
}

/**
 * T30: plan lot consumption for one material before any move is posted.
 * Order: manual choices first (given order), then FEFO (earliest expiry,
 * no-expiry last). Expired lots are excluded unless a reasoned override is
 * active, in which case they are consumed after all fresh lots. In
 * fiscal-origin mode the origin priority wraps the lot order: every lot's
 * invoiced portion (FEFO) is consumed before any non-invoiced portion.
 * Insufficient lot stock refuses the whole production (no shortfall move
 * exists for a lot-tracked SKU).
 */
function planLotConsumption(db: any, opts: {
  skuId: string;
  skuCode: string;
  need: number;
  productionDay: string;
  locationId: string;
  fiscalEnabled: boolean;
  manualLotIds: string[];
  allowExpired: boolean;
  fallbackUnitCost: number;
  fallbackSource: MaterialCostSource;
}): LotTake[] {
  const rows: any[] = db.prepare(`
    SELECT l.id, l.lot_code, l.expiry_date, l.created_at, sl.qty AS lot_qty, sl.value AS lot_value
    FROM stock_levels sl
    JOIN lots l ON l.id = sl.lot_id
    WHERE sl.sku_id = ? AND sl.location_id = ? AND l.is_default_lot = 0 AND l.status = 'AVAILABLE'
  `).all(opts.skuId, opts.locationId);
  const byId = new Map(rows.map(row => [String(row.id), row]));

  const isExpired = (row: any) => Boolean(row.expiry_date) && String(row.expiry_date).slice(0, 10) < opts.productionDay;

  const ordered: any[] = [];
  for (const lotId of opts.manualLotIds) {
    const lot: any = db.prepare('SELECT * FROM lots WHERE id = ? AND sku_id = ?').get(lotId, opts.skuId);
    if (!lot || Number(lot.is_default_lot) === 1 || lot.status !== 'AVAILABLE') {
      throw new ProductionV2Error(400, `Lot introuvable ou indisponible pour ${opts.skuCode}.`, 'LOT_NOT_FOUND');
    }
    if (isExpired(lot) && !opts.allowExpired) {
      throw new ProductionV2Error(400, `Le lot ${lot.lot_code} est périmé : override avec motif requis.`, 'LOT_EXPIRED');
    }
    const row = byId.get(String(lotId));
    if (row && !ordered.some(existing => existing.id === row.id)) ordered.push(row);
  }
  const fefo = rows
    .filter(row => !ordered.some(existing => existing.id === row.id))
    .sort((a, b) => {
      const expiryA = a.expiry_date ? String(a.expiry_date).slice(0, 10) : '9999-12-31';
      const expiryB = b.expiry_date ? String(b.expiry_date).slice(0, 10) : '9999-12-31';
      if (expiryA !== expiryB) return expiryA < expiryB ? -1 : 1;
      const createdA = String(a.created_at || '');
      const createdB = String(b.created_at || '');
      if (createdA !== createdB) return createdA < createdB ? -1 : 1;
      return String(a.lot_code) < String(b.lot_code) ? -1 : 1;
    });
  ordered.push(...fefo);

  // Fresh lots first; expired lots (override only) are consumed last.
  const pool = [
    ...ordered.filter(row => !isExpired(row)),
    ...(opts.allowExpired ? ordered.filter(row => isExpired(row)) : [])
  ];

  const originCells = new Map<string, { qty: number; value: number }>();
  if (opts.fiscalEnabled) {
    const originRows: any[] = db.prepare(`
      SELECT lot_id, origin, qty, value FROM stock_origin_levels
      WHERE sku_id = ? AND location_id = ?
    `).all(opts.skuId, opts.locationId);
    for (const row of originRows) {
      originCells.set(`${row.lot_id}:${row.origin}`, { qty: Number(row.qty) || 0, value: Number(row.value) || 0 });
    }
  }

  const takes: LotTake[] = [];
  let remaining = round3(opts.need);
  const origins: Array<'INVOICE' | 'NO_INVOICE'> = opts.fiscalEnabled ? ['INVOICE', 'NO_INVOICE'] : ['INVOICE'];
  for (const origin of origins) {
    if (remaining <= 0) break;
    for (const lot of pool) {
      if (remaining <= 0) break;
      const cell = originCells.get(`${lot.id}:${origin}`);
      const available = opts.fiscalEnabled
        ? Math.max(0, round3(cell?.qty || 0))
        : Math.max(0, round3(Number(lot.lot_qty) || 0));
      if (available <= 0) continue;
      const take = round3(Math.min(remaining, available));
      const lotAverage = opts.fiscalEnabled
        ? (available > 0 ? (cell?.value || 0) / available : 0)
        : (Number(lot.lot_qty) > 0 ? (Number(lot.lot_value) || 0) / Number(lot.lot_qty) : 0);
      const fromPool = round3(lotAverage) > 0;
      takes.push({
        lotId: String(lot.id),
        lotCode: String(lot.lot_code),
        origin,
        qty: take,
        unitCost: round3(fromPool ? lotAverage : opts.fallbackUnitCost),
        source: fromPool ? 'POOL_AVERAGE' : opts.fallbackSource,
        expired: isExpired(lot)
      });
      remaining = round3(remaining - take);
    }
  }
  if (remaining > 0) {
    const availableTotal = round3(opts.need - remaining);
    throw new ProductionV2Error(
      400,
      `Lots insuffisants pour ${opts.skuCode} : ${remaining} pièce(s) manquante(s) (${availableTotal} disponible(s) pour ${opts.need} requise(s)).`,
      'LOT_INSUFFICIENT'
    );
  }
  return takes;
}

/** T31: validate and normalize the production location (default main). */
export function resolveProductionLocation(db: any, locationIdRaw?: string | null): string {
  ensureDefaultLocation(db);
  const locationId = String(locationIdRaw || DEFAULT_LOCATION_ID).trim() || DEFAULT_LOCATION_ID;
  const row: any = db.prepare('SELECT id, active FROM stock_locations WHERE id = ?').get(locationId);
  if (!row || Number(row.active) !== 1) {
    throw new ProductionV2Error(400, 'Emplacement de production introuvable ou inactif.', 'LOCATION_NOT_FOUND');
  }
  return locationId;
}

export function produce(db: any = getDb(), input: {
  bom_id: string;
  qty_planned: number;
  actor?: string;
  date?: string;
  /** Ordered lot ids to consume first, per component SKU (T30). */
  lot_choices?: Record<string, string[]>;
  /** Expired-lot override: true requires expired_lot_reason; { reason } also accepted. */
  allow_expired_lots?: boolean | { reason?: string };
  expired_lot_reason?: string;
  output_lot_code?: string;
  output_expiry_date?: string;
  location_id?: string;
}) {
  const expiredReason = typeof input.allow_expired_lots === 'object' && input.allow_expired_lots !== null
    ? String(input.allow_expired_lots.reason || '').trim()
    : String(input.expired_lot_reason || '').trim();
  const allowExpiredLots = input.allow_expired_lots === true || Boolean(expiredReason);
  if (allowExpiredLots && !expiredReason) {
    throw new ProductionV2Error(400, 'La consommation de lots périmés exige un motif.', 'EXPIRED_LOT_OVERRIDE_REASON_REQUIRED');
  }
  const productionLocationId = resolveProductionLocation(db, input.location_id);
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
  let outputLotId: string | null = null;

  const costDetails: Array<Record<string, unknown>> = [];
  // T29: fiscal-origin mode splits consumption and output between the
  // invoiced and non-invoiced pools. LEGACY keeps the single-pool behaviour.
  const originRow: any = db.prepare("SELECT value FROM settings WHERE key = 'fiscal_origin_mode'").get();
  const fiscalOriginEnabled = String(originRow?.value || 'LEGACY').toUpperCase() === 'ENABLED';
  const valueByOrigin: Record<string, number> = { INVOICE: 0, NO_INVOICE: 0 };
  const qtyByOrigin: Record<string, number> = { INVOICE: 0, NO_INVOICE: 0 };

  const auditCostFallback = (line: any, qtyTaken: number, unitCost: number, source: string, sourceDate: string | null) => {
    if (source === 'POOL_AVERAGE') return;
    const missing = source === 'NONE';
    writeAudit(db, { cashier_name: input.actor || 'Système', role: 'SYSTEM' }, {
      action: missing ? 'PRODUCTION_COST_MISSING' : 'PRODUCTION_INPUT_COST_FALLBACK',
      entity_type: 'PRODUCTION_ORDER',
      entity_id: orderId,
      severity: missing ? 'CRITICAL' : 'WARNING',
      exception_type: missing ? 'PRODUCTION_COST_MISSING' : 'PRODUCTION_INPUT_COST_FALLBACK',
      metadata: {
        component_sku_id: line.component_sku_id,
        code: line.code,
        qty_base: qtyTaken,
        unit_cost: unitCost,
        source,
        source_date: sourceDate
      }
    });
  };

  const tx = db.transaction(() => {
    for (const line of bom.lines) {
      const qty = round3(Number(line.qty_base) * batches * (1 + Number(line.loss_pct || 0) / 100));
      if (qty <= 0) continue;
      // T28: never value goods at zero while a fallback exists. The ledger
      // is told to use the resolved cost (useProvidedCost) whenever the
      // source is not the pool average, so the order input cost and the
      // consumed ledger value agree to the millime.
      const resolution = resolveMaterialCost(db, line.component_sku_id, date, productionLocationId);

      // T30: lot-tracked materials consume real lots (FEFO/manual, expiry
      // rules in planLotConsumption) in both fiscal modes; insufficient lots
      // refuse the whole order instead of posting a lot-less shortfall.
      const trackRow: any = db.prepare('SELECT track_lots FROM skus WHERE id = ?').get(line.component_sku_id);
      if (Number(trackRow?.track_lots) === 1) {
        const takes = planLotConsumption(db, {
          skuId: line.component_sku_id,
          skuCode: String(line.code || ''),
          need: qty,
          productionDay: String(date).slice(0, 10),
          locationId: productionLocationId,
          fiscalEnabled: fiscalOriginEnabled,
          manualLotIds: Array.isArray(input.lot_choices?.[line.component_sku_id])
            ? input.lot_choices[line.component_sku_id].map(String)
            : [],
          allowExpired: allowExpiredLots,
          fallbackUnitCost: round3(resolution.unitCost),
          fallbackSource: resolution.source
        });
        let lineValue = 0;
        const lineOrigins: Array<Record<string, unknown>> = [];
        const lineLots: Array<Record<string, unknown>> = [];
        for (const take of takes) {
          const moveValue = round3(take.qty * take.unitCost);
          recordStockMove(db, {
            skuId: line.component_sku_id,
            qtyBase: -take.qty,
            unitCost: take.unitCost,
            useProvidedCost: true,
            moveType: 'PRODUCTION_CONSUME',
            sourceType: 'PRODUCTION_ORDER',
            sourceId: orderId,
            idempotencyKey: `production:${orderId}:${line.component_sku_id}:${take.origin}:${take.lotId}`,
            stockOrigin: take.origin,
            locationId: productionLocationId,
            lotId: take.lotId,
            actor: input.actor || null
          });
          lineValue = round3(lineValue + moveValue);
          if (fiscalOriginEnabled) {
            valueByOrigin[take.origin] = round3(valueByOrigin[take.origin] + moveValue);
            qtyByOrigin[take.origin] = round3(qtyByOrigin[take.origin] + take.qty);
          }
          lineOrigins.push({
            origin: take.origin, qty_base: take.qty, unit_cost: take.unitCost,
            source: take.source, lot_id: take.lotId, lot_code: take.lotCode
          });
          lineLots.push({
            lot_id: take.lotId, lot_code: take.lotCode, qty_base: take.qty,
            unit_cost: take.unitCost, origin: take.origin, expired: take.expired
          });
          auditCostFallback(line, take.qty, take.unitCost, take.source, resolution.sourceDate);
          if (take.expired) {
            writeAudit(db, { cashier_name: input.actor || 'Système', role: 'SYSTEM' }, {
              action: 'PRODUCTION_EXPIRED_LOT_CONSUMED',
              entity_type: 'PRODUCTION_ORDER',
              entity_id: orderId,
              severity: 'WARNING',
              exception_type: 'PRODUCTION_EXPIRED_LOT_CONSUMED',
              metadata: {
                component_sku_id: line.component_sku_id,
                code: line.code,
                lot_id: take.lotId,
                lot_code: take.lotCode,
                qty_base: take.qty,
                reason: expiredReason
              }
            });
          }
        }
        totalInputCost = round3(totalInputCost + lineValue);
        costDetails.push({
          component_sku_id: line.component_sku_id,
          code: line.code,
          qty_base: qty,
          unit_cost: qty > 0 ? round3(lineValue / qty) : 0,
          source: takes.every(take => take.source === 'POOL_AVERAGE') ? 'POOL_AVERAGE' : resolution.source,
          source_date: resolution.sourceDate,
          ...(fiscalOriginEnabled ? { origins: lineOrigins } : {}),
          lots: lineLots,
          shortfall_qty: 0,
          ...(resolution.conversion ? { conversion: resolution.conversion } : {})
        });
        continue;
      }

      if (!fiscalOriginEnabled) {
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
          locationId: productionLocationId,
          actor: input.actor || null
        });
        auditCostFallback(line, qty, ledgerAvg, resolution.source, resolution.sourceDate);
        continue;
      }

      // T29 ENABLED: consume only positive pool quantities, invoiced first.
      // A negative balance is a deficit, never available stock. Any
      // shortfall becomes negative non-invoiced stock at the T28 fallback
      // cost and classifies that output share as non-invoiced.
      const lineOrigins: Array<Record<string, unknown>> = [];
      let remaining = qty;
      let lineValue = 0;
      for (const origin of ['INVOICE', 'NO_INVOICE'] as const) {
        if (remaining <= 0) break;
        const pool: any = db.prepare(`
          SELECT COALESCE(SUM(qty),0) AS qty, COALESCE(SUM(value),0) AS value
          FROM stock_origin_levels
          WHERE sku_id = ? AND origin = ? AND location_id = ?
        `).get(line.component_sku_id, origin, productionLocationId);
        const available = Math.max(0, round3(Number(pool?.qty) || 0));
        const take = round3(Math.min(remaining, available));
        if (take <= 0) continue;
        const poolAverage = available > 0 ? (Number(pool?.value) || 0) / available : 0;
        const fromPool = round3(poolAverage) > 0;
        const unitCost = round3(fromPool ? poolAverage : resolution.unitCost);
        const source = fromPool ? 'POOL_AVERAGE' : resolution.source;
        const moveValue = round3(take * unitCost);
        recordStockMove(db, {
          skuId: line.component_sku_id,
          qtyBase: -take,
          unitCost,
          useProvidedCost: true,
          moveType: 'PRODUCTION_CONSUME',
          sourceType: 'PRODUCTION_ORDER',
          sourceId: orderId,
          idempotencyKey: `production:${orderId}:${line.component_sku_id}:${origin}`,
          stockOrigin: origin,
          locationId: productionLocationId,
          actor: input.actor || null
        });
        lineOrigins.push({ origin, qty_base: take, unit_cost: unitCost, source });
        lineValue = round3(lineValue + moveValue);
        valueByOrigin[origin] = round3(valueByOrigin[origin] + moveValue);
        qtyByOrigin[origin] = round3(qtyByOrigin[origin] + take);
        auditCostFallback(line, take, unitCost, source, resolution.sourceDate);
        remaining = round3(remaining - take);
      }
      let shortfallQty = 0;
      if (remaining > 0) {
        shortfallQty = remaining;
        const unitCost = round3(resolution.unitCost);
        const moveValue = round3(shortfallQty * unitCost);
        recordStockMove(db, {
          skuId: line.component_sku_id,
          qtyBase: -shortfallQty,
          unitCost,
          useProvidedCost: true,
          moveType: 'PRODUCTION_CONSUME',
          sourceType: 'PRODUCTION_ORDER',
          sourceId: orderId,
          idempotencyKey: `production:${orderId}:${line.component_sku_id}:NO_INVOICE_SHORTFALL`,
          stockOrigin: 'NO_INVOICE',
          locationId: productionLocationId,
          actor: input.actor || null
        });
        lineOrigins.push({ origin: 'NO_INVOICE', qty_base: shortfallQty, unit_cost: unitCost, source: resolution.source, shortfall: true });
        lineValue = round3(lineValue + moveValue);
        valueByOrigin.NO_INVOICE = round3(valueByOrigin.NO_INVOICE + moveValue);
        qtyByOrigin.NO_INVOICE = round3(qtyByOrigin.NO_INVOICE + shortfallQty);
        auditCostFallback(line, shortfallQty, unitCost, resolution.source, resolution.sourceDate);
        remaining = 0;
      }
      totalInputCost = round3(totalInputCost + lineValue);
      const lineSource = shortfallQty > 0
        ? resolution.source
        : (lineOrigins.every(entry => entry.source === 'POOL_AVERAGE') ? 'POOL_AVERAGE' : resolution.source);
      costDetails.push({
        component_sku_id: line.component_sku_id,
        code: line.code,
        qty_base: qty,
        unit_cost: qty > 0 ? round3(lineValue / qty) : 0,
        source: lineSource,
        source_date: resolution.sourceDate,
        origins: lineOrigins,
        shortfall_qty: shortfallQty,
        ...(resolution.conversion ? { conversion: resolution.conversion } : {})
      });
    }
    const distinctSources = [...new Set(costDetails.map(detail => String(detail.source)))];
    const inputCostSource = distinctSources.length === 1 ? distinctSources[0] : 'MIXED';
    const outputUnitCost = round3(totalInputCost / planned);

    // T30: lot-tracked outputs receive a real recorded lot. Numbering when
    // the caller does not supply output_lot_code: PROD-<business day>-<order
    // short id>, unique per order and traceable back to this production row.
    outputLotId = null;
    if (Number(output.track_lots) === 1) {
      const expiryDate = input.output_expiry_date ? String(input.output_expiry_date).trim() : null;
      if (expiryDate && !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) {
        throw new ProductionV2Error(400, 'output_expiry_date doit être au format AAAA-MM-JJ.', 'INVALID_LOT_EXPIRY');
      }
      const lotCode = String(input.output_lot_code || '').trim()
        || `PROD-${businessDateKey(new Date(date))}-${orderId.slice(0, 6).toUpperCase()}`;
      const existingLot: any = db.prepare('SELECT * FROM lots WHERE sku_id = ? AND lot_code = ?').get(output.id, lotCode);
      if (existingLot) {
        if (existingLot.status !== 'AVAILABLE' || Number(existingLot.is_default_lot) === 1) {
          throw new ProductionV2Error(409, `Le lot ${lotCode} n’est pas disponible.`, 'LOT_NOT_AVAILABLE');
        }
        outputLotId = existingLot.id;
      } else {
        outputLotId = crypto.randomUUID();
        db.prepare(`
          INSERT INTO lots (id, sku_id, lot_code, is_default_lot, expiry_date, status, created_at, updated_at)
          VALUES (?, ?, ?, 0, ?, 'AVAILABLE', ?, ?)
        `).run(outputLotId, output.id, lotCode, expiryDate, now, now);
      }
    }
    if (fiscalOriginEnabled) {
      // Split output in proportion to consumed value per origin; when the
      // aggregate consumed value is zero, consumed quantity is the basis.
      const aggregateValue = round3(valueByOrigin.INVOICE + valueByOrigin.NO_INVOICE);
      const aggregateQty = round3(qtyByOrigin.INVOICE + qtyByOrigin.NO_INVOICE);
      const invoiceShare = aggregateValue > 0
        ? valueByOrigin.INVOICE / aggregateValue
        : (aggregateQty > 0 ? qtyByOrigin.INVOICE / aggregateQty : 0);
      const invoiceQty = round3(planned * invoiceShare);
      const libreQty = round3(planned - invoiceQty);
      if (invoiceQty > 0) {
        recordStockMove(db, {
          skuId: output.id,
          qtyBase: invoiceQty,
          unitCost: outputUnitCost,
          moveType: 'PRODUCTION_OUTPUT',
          sourceType: 'PRODUCTION_ORDER',
          sourceId: orderId,
          idempotencyKey: `production:${orderId}:output:INVOICE`,
          stockOrigin: 'INVOICE',
          locationId: productionLocationId,
          lotId: outputLotId,
          actor: input.actor || null
        });
      }
      if (libreQty > 0) {
        recordStockMove(db, {
          skuId: output.id,
          qtyBase: libreQty,
          unitCost: outputUnitCost,
          moveType: 'PRODUCTION_OUTPUT',
          sourceType: 'PRODUCTION_ORDER',
          sourceId: orderId,
          idempotencyKey: `production:${orderId}:output:NO_INVOICE`,
          stockOrigin: 'NO_INVOICE',
          locationId: productionLocationId,
          lotId: outputLotId,
          actor: input.actor || null
        });
      }
    } else {
      recordStockMove(db, {
        skuId: output.id,
        qtyBase: planned,
        unitCost: outputUnitCost,
        moveType: 'PRODUCTION_OUTPUT',
        sourceType: 'PRODUCTION_ORDER',
        sourceId: orderId,
        idempotencyKey: `production:${orderId}:output`,
        locationId: productionLocationId,
        lotId: outputLotId,
        actor: input.actor || null
      });
    }
    db.prepare(`
      INSERT INTO production_orders (
        id, bom_id, output_sku_id, qty_planned, qty_produced, status, input_cost, input_cost_source, input_cost_details, output_lot_id, location_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'DONE', ?, ?, ?, ?, ?, ?, ?)
    `).run(orderId, bom.id, output.id, planned, planned, totalInputCost, distinctSources.length === 0 ? 'NONE' : inputCostSource, JSON.stringify(costDetails), outputLotId, productionLocationId, now, now);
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
    location_id: productionLocationId,
    output_lot_id: outputLotId,
    output_stock: getSkuStock(db, output.id, productionLocationId)
  };
}

/**
 * T29: reversing a production order posts the exact inverse of every
 * original consume/output move (same origin pool, location and lot), so both
 * origin pools reconcile to their pre-production balances. Append-only:
 * the order becomes CANCELLED with reversed_at/by and can be reversed once.
 */
export function reverseProductionOrder(
  db: any = getDb(),
  orderIdInput: string,
  input: { actor?: string | null; date?: string } = {}
) {
  const orderId = String(orderIdInput || '').trim();
  const order: any = db.prepare('SELECT * FROM production_orders WHERE id = ?').get(orderId);
  if (!order) throw new ProductionV2Error(404, 'Ordre de production introuvable.');
  if (order.status !== 'DONE') {
    throw new ProductionV2Error(409, 'Cet ordre de production a déjà été annulé.', 'PRODUCTION_ALREADY_REVERSED');
  }
  const date = input.date || new Date().toISOString();
  ensurePeriodOpen(db, date);
  const now = new Date().toISOString();
  const originalMoves: any[] = db.prepare(`
    SELECT * FROM stock_moves
    WHERE source_type = 'PRODUCTION_ORDER' AND source_id = ?
      AND move_type IN ('PRODUCTION_CONSUME', 'PRODUCTION_OUTPUT')
    ORDER BY rowid ASC
  `).all(orderId);

  const tx = db.transaction(() => {
    const reversalMoveIds: string[] = [];
    for (const move of originalMoves) {
      const reversal = recordStockMove(db, {
        skuId: move.sku_id,
        qtyBase: round3(-Number(move.qty_base)),
        unitCost: Math.abs(Number(move.unit_cost) || 0),
        useProvidedCost: true,
        moveType: 'PRODUCTION_REVERSAL',
        sourceType: 'PRODUCTION_ORDER',
        sourceId: orderId,
        sourceLineId: move.id,
        stockOrigin: move.stock_origin,
        locationId: move.location_id,
        lotId: move.lot_id,
        reversalOfId: move.id,
        idempotencyKey: `production-reversal:${orderId}:${move.id}`,
        actor: input.actor || null
      });
      reversalMoveIds.push(reversal.id);
    }
    const updated = db.prepare(`
      UPDATE production_orders SET status = 'CANCELLED', reversed_at = ?, reversed_by = ?, updated_at = ?
      WHERE id = ? AND status = 'DONE'
    `).run(now, input.actor || null, now, orderId);
    if (Number(updated.changes) !== 1) {
      throw new ProductionV2Error(409, 'Cet ordre de production a déjà été annulé.', 'PRODUCTION_ALREADY_REVERSED');
    }
    writeAudit(db, { cashier_name: input.actor || 'Système', role: 'SYSTEM' }, {
      action: 'PRODUCTION_ORDER_REVERSED',
      entity_type: 'PRODUCTION_ORDER',
      entity_id: orderId,
      metadata: {
        output_sku_id: order.output_sku_id,
        qty_produced: order.qty_produced,
        reversed_moves: reversalMoveIds.length
      }
    });
    return reversalMoveIds;
  });
  const reversalMoveIds = tx();
  const reversed: any = db.prepare('SELECT * FROM production_orders WHERE id = ?').get(orderId);
  return { ...reversed, reversal_move_ids: reversalMoveIds };
}

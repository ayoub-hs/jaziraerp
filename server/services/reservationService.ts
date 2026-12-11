import crypto from 'crypto';
import { businessDateKey } from '../utils/businessDate.js';
import { round3 } from '../utils/money.js';
import { nextDocumentNumber } from './documentNumbering.js';

export class ReservationError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'ReservationError';
    this.status = status;
    this.code = code;
  }
}

function expireDue(db: any, now = new Date().toISOString()): number {
  const result = db.prepare(`
    UPDATE stock_reservations
    SET status = 'EXPIRED', updated_at = ?
    WHERE status = 'ACTIVE' AND expires_at IS NOT NULL AND expires_at < ?
  `).run(now, now);
  return Number(result.changes) || 0;
}

export function getAvailability(
  db: any,
  input: { skuId: string; locationId?: string; lotId?: string | null }
) {
  const locationId = input.locationId || 'loc-main';
  const sku: any = db.prepare('SELECT id, code, name, track_stock, track_lots FROM skus WHERE id = ?')
    .get(input.skuId);
  if (!sku) throw new ReservationError(404, 'SKU introuvable.', 'SKU_NOT_FOUND');
  const location: any = db.prepare('SELECT id FROM stock_locations WHERE id = ?').get(locationId);
  if (!location) throw new ReservationError(404, 'Emplacement introuvable.', 'LOCATION_NOT_FOUND');
  expireDue(db);

  const lotClause = input.lotId ? ' AND lot_id = ?' : '';
  const stockParams = input.lotId
    ? [sku.id, locationId, input.lotId]
    : [sku.id, locationId];
  const stock: any = db.prepare(`
    SELECT COALESCE(SUM(qty), 0) AS qty FROM stock_levels
    WHERE sku_id = ? AND location_id = ?${lotClause}
  `).get(...stockParams);
  const reserved: any = db.prepare(`
    SELECT COALESCE(SUM(qty_base), 0) AS qty FROM stock_reservations
    WHERE sku_id = ? AND location_id = ? AND status = 'ACTIVE'${lotClause}
  `).get(...stockParams);
  const stockQty = round3(Number(stock?.qty) || 0);
  const reservedQty = round3(Number(reserved?.qty) || 0);
  return {
    sku_id: sku.id,
    sku_code: sku.code,
    sku_name: sku.name,
    location_id: locationId,
    lot_id: input.lotId || null,
    stock_qty: stockQty,
    reserved_qty: reservedQty,
    available_qty: round3(stockQty - reservedQty)
  };
}

function resolveLot(db: any, sku: any, lotId: string | null) {
  if (Number(sku.track_lots) !== 1) {
    if (lotId) {
      throw new ReservationError(400, 'Ce SKU ne suit pas les lots.', 'LOTS_NOT_TRACKED');
    }
    return null;
  }
  if (!lotId) {
    throw new ReservationError(400, 'Un lot est obligatoire pour ce SKU.', 'LOT_REQUIRED');
  }
  const lot: any = db.prepare('SELECT * FROM lots WHERE id = ? AND sku_id = ?').get(lotId, sku.id);
  if (!lot || Number(lot.is_default_lot) === 1 || lot.status !== 'AVAILABLE') {
    throw new ReservationError(400, 'Lot réel disponible introuvable pour ce SKU.', 'LOT_NOT_AVAILABLE');
  }
  return lot.id as string;
}

/** Active reserved quantity for a SKU (optionally one location/lot). */
export function getReservedQty(
  db: any,
  skuId: string,
  locationId = 'loc-main',
  lotId?: string | null
): number {
  expireDue(db);
  const lotClause = lotId ? ' AND lot_id = ?' : '';
  const params = lotId
    ? [skuId, locationId, lotId]
    : [skuId, locationId];
  const row: any = db.prepare(`
    SELECT COALESCE(SUM(qty_base), 0) AS qty FROM stock_reservations
    WHERE sku_id = ? AND location_id = ? AND status = 'ACTIVE'${lotClause}
  `).get(...params);
  return round3(Number(row?.qty) || 0);
}

export function createReservation(
  db: any,
  input: {
    skuId: string;
    locationId?: string;
    lotId?: string | null;
    customerId?: string | null;
    qtyBase: number;
    expiresAt?: string | null;
    notes?: string | null;
    createdBy?: string | null;
  }
) {
  const sku: any = db.prepare('SELECT * FROM skus WHERE id = ?').get(input.skuId);
  if (!sku) throw new ReservationError(404, 'SKU introuvable.', 'SKU_NOT_FOUND');
  if (Number(sku.track_stock) !== 1) {
    throw new ReservationError(400, 'Seul un SKU suivi en stock peut être réservé.', 'STOCK_NOT_TRACKED');
  }
  const locationId = input.locationId || 'loc-main';
  const location: any = db.prepare('SELECT id, active FROM stock_locations WHERE id = ?').get(locationId);
  if (!location) throw new ReservationError(404, 'Emplacement introuvable.', 'LOCATION_NOT_FOUND');
  if (Number(location.active) !== 1) throw new ReservationError(400, 'Emplacement inactif.', 'LOCATION_INACTIVE');

  const qty = round3(Number(input.qtyBase));
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new ReservationError(400, 'La quantité réservée doit être strictement positive.', 'INVALID_QUANTITY');
  }
  const lotId = resolveLot(db, sku, input.lotId ? String(input.lotId) : null);

  let expiresAt: string | null = null;
  if (input.expiresAt) {
    const raw = String(input.expiresAt).trim();
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(raw)
      ? new Date(`${raw}T23:59:59.000Z`)
      : new Date(raw);
    if (Number.isNaN(parsed.getTime())) {
      throw new ReservationError(400, 'Date d’expiration invalide.', 'INVALID_EXPIRY');
    }
    expiresAt = parsed.toISOString();
  }

  const availability = getAvailability(db, {
    skuId: sku.id,
    locationId,
    lotId: lotId || undefined
  });
  if (qty > availability.available_qty + 0.0005) {
    throw new ReservationError(
      409,
      `Disponible insuffisant : ${availability.available_qty} (stock ${availability.stock_qty}, déjà réservé ${availability.reserved_qty}).`,
      'INSUFFICIENT_AVAILABLE'
    );
  }

  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const number = nextDocumentNumber(db, {
    documentType: 'STOCK_RESERVATION',
    prefix: 'RES',
    periodKey: businessDateKey(new Date(now)),
    padding: 4
  });
  db.prepare(`
    INSERT INTO stock_reservations (
      id, reservation_number, sku_id, location_id, lot_id, customer_id,
      qty_base, status, expires_at, notes, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?)
  `).run(
    id,
    number,
    sku.id,
    locationId,
    lotId,
    input.customerId ? String(input.customerId) : null,
    qty,
    expiresAt,
    input.notes ? String(input.notes).trim() : null,
    input.createdBy || null,
    now,
    now
  );
  return getReservation(db, id);
}

export function getReservation(db: any, id: string) {
  const reservation: any = db.prepare(`
    SELECT r.*, sk.code AS sku_code, sk.name AS sku_name, sk.variant_label,
           p.name AS product_name,
           l.name AS location_name,
           lot.lot_code, lot.expiry_date AS lot_expiry,
           c.name AS customer_name
    FROM stock_reservations r
    JOIN skus sk ON sk.id = r.sku_id
    JOIN products p ON p.id = sk.product_id
    JOIN stock_locations l ON l.id = r.location_id
    LEFT JOIN lots lot ON lot.id = r.lot_id
    LEFT JOIN customers c ON c.id = r.customer_id
    WHERE r.id = ?
  `).get(id);
  if (!reservation) throw new ReservationError(404, 'Réservation introuvable.', 'RESERVATION_NOT_FOUND');
  return reservation;
}

export function listReservations(
  db: any,
  filters: { status?: string; skuId?: string; open?: boolean; limit?: number } = {}
) {
  expireDue(db);
  const where: string[] = [];
  const params: any[] = [];
  if (filters.open) {
    where.push("r.status = 'ACTIVE'");
  } else if (filters.status) {
    where.push('r.status = ?');
    params.push(String(filters.status).toUpperCase());
  }
  if (filters.skuId) {
    where.push('r.sku_id = ?');
    params.push(filters.skuId);
  }
  const limit = Math.max(1, Math.min(300, Number(filters.limit) || 100));
  return db.prepare(`
    SELECT r.*, sk.code AS sku_code, sk.name AS sku_name, sk.variant_label,
           p.name AS product_name,
           l.name AS location_name,
           lot.lot_code, lot.expiry_date AS lot_expiry,
           c.name AS customer_name
    FROM stock_reservations r
    JOIN skus sk ON sk.id = r.sku_id
    JOIN products p ON p.id = sk.product_id
    JOIN stock_locations l ON l.id = r.location_id
    LEFT JOIN lots lot ON lot.id = r.lot_id
    LEFT JOIN customers c ON c.id = r.customer_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY r.created_at DESC
    LIMIT ?
  `).all(...params, limit);
}

function closeReservation(db: any, id: string, status: 'CANCELLED' | 'FULFILLED') {
  expireDue(db);
  const reservation: any = db.prepare('SELECT * FROM stock_reservations WHERE id = ?').get(id);
  if (!reservation) throw new ReservationError(404, 'Réservation introuvable.', 'RESERVATION_NOT_FOUND');
  if (reservation.status !== 'ACTIVE') {
    throw new ReservationError(409, `Cette réservation est déjà ${reservation.status}.`, 'RESERVATION_NOT_ACTIVE');
  }
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE stock_reservations
    SET status = ?, updated_at = ?,
        ${status === 'CANCELLED' ? 'cancelled_at' : 'fulfilled_at'} = ?
    WHERE id = ?
  `).run(status, now, now, id);
  return getReservation(db, id);
}

export function cancelReservation(db: any, id: string) {
  return closeReservation(db, id, 'CANCELLED');
}

export function fulfillReservation(db: any, id: string) {
  return closeReservation(db, id, 'FULFILLED');
}

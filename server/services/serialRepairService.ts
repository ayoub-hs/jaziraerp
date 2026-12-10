import crypto from 'crypto';
import { businessDateKey } from '../utils/businessDate.js';
import { nextDocumentNumber } from './documentNumbering.js';

export class SerialRepairError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'SerialRepairError';
    this.status = status;
    this.code = code;
  }
}

const OPEN_STATUSES = ['RECEIVED', 'IN_REPAIR', 'READY'];
const TRANSITIONS: Record<string, string[]> = {
  RECEIVED: ['IN_REPAIR', 'READY', 'CANCELLED'],
  IN_REPAIR: ['READY', 'CANCELLED'],
  READY: ['RETURNED', 'CANCELLED'],
  RETURNED: [],
  CANCELLED: []
};

export function loadRepair(db: any, id: string) {
  const repair: any = db.prepare(`
    SELECT
      r.*, se.serial_number, se.status AS serial_status, se.warranty_until,
      sk.code AS sku_code, sk.name AS sku_name, sk.variant_label,
      p.name AS product_name,
      COALESCE(c.name, s.customer_name_snapshot) AS customer_name,
      c.phone AS customer_phone,
      s.receipt_number, s.date AS sale_date
    FROM serial_repairs r
    JOIN serials se ON se.id = r.serial_id
    JOIN skus sk ON sk.id = r.sku_id
    JOIN products p ON p.id = sk.product_id
    LEFT JOIN sales s ON s.id = r.sale_id
    LEFT JOIN customers c ON c.id = r.customer_id
    WHERE r.id = ?
  `).get(id);
  if (!repair) throw new SerialRepairError(404, 'Ticket SAV introuvable.', 'REPAIR_NOT_FOUND');
  return repair;
}

export function createSerialRepair(
  db: any,
  serialId: string,
  input: { fault: string; notes?: string | null; actor?: string | null }
) {
  const fault = String(input.fault || '').trim();
  if (!fault) {
    throw new SerialRepairError(400, 'La panne ou le motif du SAV est obligatoire.', 'FAULT_REQUIRED');
  }
  const serial: any = db.prepare('SELECT * FROM serials WHERE id = ?').get(serialId);
  if (!serial) throw new SerialRepairError(404, 'Numéro de série introuvable.', 'SERIAL_NOT_FOUND');
  const open: any = db.prepare(`
    SELECT ticket_number FROM serial_repairs
    WHERE serial_id = ? AND status IN ('RECEIVED','IN_REPAIR','READY')
    LIMIT 1
  `).get(serialId);
  if (open) {
    throw new SerialRepairError(409, `Un SAV est déjà ouvert pour cette série (${open.ticket_number}).`, 'REPAIR_OPEN');
  }
  if (serial.status !== 'SOLD') {
    throw new SerialRepairError(
      409,
      `La série doit être vendue pour ouvrir un SAV (statut ${serial.status}).`,
      'SERIAL_NOT_SOLD'
    );
  }

  const sale: any = serial.sold_sale_id
    ? db.prepare('SELECT id, customer_id FROM sales WHERE id = ?').get(serial.sold_sale_id)
    : null;
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const ticketNumber = nextDocumentNumber(db, {
    documentType: 'SERIAL_REPAIR',
    prefix: 'SAV',
    periodKey: businessDateKey(new Date(now)),
    padding: 4
  });

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO serial_repairs (
        id, ticket_number, serial_id, sku_id, sale_id, customer_id, status,
        fault, notes, received_at, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'RECEIVED', ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      ticketNumber,
      serial.id,
      serial.sku_id,
      sale?.id || null,
      sale?.customer_id || null,
      fault,
      input.notes ? String(input.notes).trim() : null,
      now,
      input.actor || null,
      now,
      now
    );
    db.prepare("UPDATE serials SET status = 'IN_REPAIR', updated_at = ? WHERE id = ?")
      .run(now, serial.id);
    db.prepare(`
      INSERT INTO serial_movements (id, serial_id, at, action, sale_id, actor_id, metadata_json)
      VALUES (?, ?, ?, 'REPAIR_RECEIVED', ?, ?, ?)
    `).run(
      crypto.randomUUID(),
      serial.id,
      now,
      serial.sold_sale_id || null,
      input.actor || null,
      JSON.stringify({ repair_id: id, ticket_number: ticketNumber })
    );
  });
  tx();
  return loadRepair(db, id);
}

export function updateSerialRepairStatus(
  db: any,
  repairId: string,
  targetStatus: string,
  input: { actor?: string | null } = {}
) {
  const repair: any = db.prepare('SELECT * FROM serial_repairs WHERE id = ?').get(repairId);
  if (!repair) throw new SerialRepairError(404, 'Ticket SAV introuvable.', 'REPAIR_NOT_FOUND');
  const status = String(targetStatus || '').trim().toUpperCase();
  const allowed = TRANSITIONS[repair.status] || [];
  if (!allowed.includes(status)) {
    throw new SerialRepairError(
      409,
      `Transition SAV invalide : ${repair.status} → ${status}.`,
      'INVALID_REPAIR_TRANSITION'
    );
  }
  const now = new Date().toISOString();
  const tx = db.transaction(() => {
    db.prepare('UPDATE serial_repairs SET status = ?, updated_at = ? WHERE id = ?')
      .run(status, now, repairId);

    if (status === 'IN_REPAIR') {
      db.prepare(`
        INSERT INTO serial_movements (id, serial_id, at, action, actor_id, metadata_json)
        VALUES (?, ?, ?, 'REPAIR_STARTED', ?, ?)
      `).run(
        crypto.randomUUID(),
        repair.serial_id,
        now,
        input.actor || null,
        JSON.stringify({ repair_id: repairId, ticket_number: repair.ticket_number })
      );
    } else if (status === 'READY') {
      db.prepare('UPDATE serial_repairs SET ready_at = ? WHERE id = ?').run(now, repairId);
    } else if (status === 'RETURNED' || status === 'CANCELLED') {
      db.prepare("UPDATE serials SET status = 'SOLD', updated_at = ? WHERE id = ?")
        .run(now, repair.serial_id);
      db.prepare(`
        INSERT INTO serial_movements (id, serial_id, at, action, actor_id, metadata_json)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        crypto.randomUUID(),
        repair.serial_id,
        now,
        status === 'RETURNED' ? 'REPAIR_RETURNED' : 'REPAIR_CANCELLED',
        input.actor || null,
        JSON.stringify({ repair_id: repairId, ticket_number: repair.ticket_number })
      );
      db.prepare(
        `UPDATE serial_repairs SET ${status === 'RETURNED' ? 'returned_at' : 'cancelled_at'} = ? WHERE id = ?`
      ).run(now, repairId);
    }
  });
  tx();
  return loadRepair(db, repairId);
}

export function listSerialRepairs(
  db: any,
  filters: { serialId?: string; status?: string; open?: boolean; limit?: number } = {}
) {
  const where: string[] = [];
  const params: any[] = [];
  if (filters.serialId) {
    where.push('r.serial_id = ?');
    params.push(filters.serialId);
  }
  if (filters.open) {
    where.push("r.status IN ('RECEIVED','IN_REPAIR','READY')");
  } else if (filters.status) {
    where.push('r.status = ?');
    params.push(String(filters.status).toUpperCase());
  }
  const limit = Math.max(1, Math.min(200, Number(filters.limit) || 100));
  return db.prepare(`
    SELECT
      r.*, se.serial_number, se.status AS serial_status, se.warranty_until,
      sk.code AS sku_code, sk.name AS sku_name, sk.variant_label,
      p.name AS product_name,
      COALESCE(c.name, s.customer_name_snapshot) AS customer_name,
      c.phone AS customer_phone,
      s.receipt_number, s.date AS sale_date
    FROM serial_repairs r
    JOIN serials se ON se.id = r.serial_id
    JOIN skus sk ON sk.id = r.sku_id
    JOIN products p ON p.id = sk.product_id
    LEFT JOIN sales s ON s.id = r.sale_id
    LEFT JOIN customers c ON c.id = r.customer_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY r.received_at DESC
    LIMIT ?
  `).all(...params, limit);
}

export { OPEN_STATUSES };

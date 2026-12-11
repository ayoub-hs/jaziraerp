import crypto from 'crypto';
import { businessDateKey } from '../utils/businessDate.js';
import { nextDocumentNumber } from './documentNumbering.js';

export class RecallError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'RecallError';
    this.status = status;
    this.code = code;
  }
}

const CONTACT_STATUSES = new Set(['PENDING', 'CONTACTED', 'RETURNED', 'DISMISSED']);

function text(value: unknown): string {
  return String(value ?? '').trim();
}

function loadCampaign(db: any, id: string) {
  const header: any = db.prepare('SELECT * FROM recall_campaigns WHERE id = ?').get(id);
  if (!header) throw new RecallError(404, 'Campagne de rappel introuvable.', 'RECALL_NOT_FOUND');
  const targets = db.prepare(`
    SELECT * FROM recall_campaign_targets
    WHERE campaign_id = ?
    ORDER BY contact_status ASC, customer_name ASC, created_at ASC
  `).all(id);
  const counts = targets.reduce((acc: Record<string, number>, target: any) => {
    acc[target.contact_status] = (acc[target.contact_status] || 0) + 1;
    return acc;
  }, {});
  return { ...header, targets, counts };
}

function resolveLot(db: any, lotCode: string, skuCode: string | null) {
  const rows: any[] = db.prepare(`
    SELECT l.*, s.code AS sku_code, s.name AS sku_name, p.name AS product_name
    FROM lots l
    JOIN skus s ON s.id = l.sku_id
    JOIN products p ON p.id = s.product_id
    WHERE l.lot_code = ? AND l.is_default_lot = 0
      ${skuCode ? 'AND s.code = ?' : ''}
  `).all(...(skuCode ? [lotCode, skuCode] : [lotCode]));
  if (rows.length === 0) {
    throw new RecallError(404, 'Lot introuvable (le lot par défaut est exclu).', 'RECALL_LOT_NOT_FOUND');
  }
  if (rows.length > 1) {
    throw new RecallError(
      409,
      'Plusieurs SKU portent ce code de lot : précisez le code SKU.',
      'RECALL_TARGET_AMBIGUOUS'
    );
  }
  return rows[0];
}

function resolveSerial(db: any, serialNumber: string) {
  const rows: any[] = db.prepare(`
    SELECT sr.*, s.code AS sku_code, s.name AS sku_name, p.name AS product_name
    FROM serials sr
    JOIN skus s ON s.id = sr.sku_id
    JOIN products p ON p.id = s.product_id
    WHERE sr.serial_number = ?
  `).all(serialNumber);
  if (rows.length === 0) {
    throw new RecallError(404, 'Numéro de série introuvable.', 'RECALL_SERIAL_NOT_FOUND');
  }
  if (rows.length > 1) {
    throw new RecallError(409, 'Numéro de série ambigu : précisez le SKU.', 'RECALL_TARGET_AMBIGUOUS');
  }
  return rows[0];
}

/**
 * Creates an ACTIVE recall campaign from a real lot code or a serial number.
 * It records who bought the affected units; it never moves stock or messages a
 * customer automatically. Built-in phone/SMS delivery is a later phase.
 */
export function createRecallCampaign(
  db: any,
  input: {
    targetType: 'LOT' | 'SERIAL';
    targetCode: string;
    skuCode?: string | null;
    reason: string;
    notes?: string | null;
    createdBy?: string | null;
  }
) {
  const targetType = input.targetType === 'SERIAL' ? 'SERIAL' : 'LOT';
  const targetCode = text(input.targetCode);
  const reason = text(input.reason);
  if (!targetCode) throw new RecallError(400, 'Code cible obligatoire.', 'RECALL_TARGET_REQUIRED');
  if (!reason) throw new RecallError(400, 'Motif de rappel obligatoire.', 'RECALL_REASON_REQUIRED');

  const now = new Date().toISOString();
  const campaignId = crypto.randomUUID();
  const targets: any[] = [];
  let targetId = '';
  let targetLabel = '';

  const tx = db.transaction(() => {
    if (targetType === 'LOT') {
      const lot = resolveLot(db, targetCode, text(input.skuCode) || null);
      targetId = lot.id;
      targetLabel = `${lot.sku_code} · ${lot.product_name} · lot ${lot.lot_code}`;
      const active: any = db.prepare(`
        SELECT id FROM recall_campaigns
        WHERE target_type = 'LOT' AND target_id = ? AND status = 'ACTIVE'
      `).get(lot.id);
      if (active) {
        throw new RecallError(409, 'Une campagne active existe déjà pour ce lot.', 'RECALL_ALREADY_ACTIVE');
      }
      const sold: any[] = db.prepare(`
        SELECT
          s.id AS sale_id,
          MIN(si.id) AS sale_item_id,
          SUM(si.quantity) AS quantity,
          s.customer_id,
          COALESCE(s.customer_name_snapshot, c.name) AS customer_name,
          COALESCE(s.customer_phone_snapshot, c.phone) AS customer_phone
        FROM sale_items si
        JOIN sales s ON s.id = si.sale_id
        LEFT JOIN customers c ON c.id = s.customer_id
        WHERE si.lot_id = ?
        GROUP BY s.id
        ORDER BY s.date ASC
      `).all(lot.id);
      for (const row of sold) {
        targets.push({
          customerId: row.customer_id || null,
          customerName: row.customer_name || null,
          customerPhone: row.customer_phone || null,
          saleId: row.sale_id,
          saleItemId: row.sale_item_id,
          serialId: null,
          lotId: lot.id,
          quantity: Number(row.quantity) || 0
        });
      }
    } else {
      const serial = resolveSerial(db, targetCode);
      targetId = serial.id;
      targetLabel = `${serial.sku_code} · ${serial.product_name} · ${serial.serial_number}`;
      const active: any = db.prepare(`
        SELECT id FROM recall_campaigns
        WHERE target_type = 'SERIAL' AND target_id = ? AND status = 'ACTIVE'
      `).get(serial.id);
      if (active) {
        throw new RecallError(409, 'Une campagne active existe déjà pour ce numéro de série.', 'RECALL_ALREADY_ACTIVE');
      }
      if (serial.sold_sale_id) {
        const sale: any = db.prepare(`
          SELECT s.id, s.customer_id, s.customer_name_snapshot, s.customer_phone_snapshot,
                 c.name AS live_name, c.phone AS live_phone
          FROM sales s LEFT JOIN customers c ON c.id = s.customer_id
          WHERE s.id = ?
        `).get(serial.sold_sale_id);
        const soldItem: any = db.prepare(
          'SELECT id FROM sale_items WHERE sale_id = ? AND serial_id = ? LIMIT 1'
        ).get(serial.sold_sale_id, serial.id);
        targets.push({
          customerId: sale?.customer_id || null,
          customerName: sale?.customer_name_snapshot || sale?.live_name || null,
          customerPhone: sale?.customer_phone_snapshot || sale?.live_phone || null,
          saleId: serial.sold_sale_id,
          saleItemId: soldItem?.id || null,
          serialId: serial.id,
          lotId: null,
          quantity: 1
        });
      }
    }

    const number = nextDocumentNumber(db, {
      documentType: 'RECALL',
      prefix: 'RCL',
      periodKey: businessDateKey(new Date(now)),
      padding: 4
    });
    db.prepare(`
      INSERT INTO recall_campaigns (
        id, campaign_number, target_type, target_id, target_label, reason,
        status, notes, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?)
    `).run(
      campaignId,
      number,
      targetType,
      targetId,
      targetLabel,
      reason,
      text(input.notes) || null,
      input.createdBy || null,
      now
    );
    const insertTarget = db.prepare(`
      INSERT INTO recall_campaign_targets (
        id, campaign_id, customer_id, customer_name, customer_phone,
        sale_id, sale_item_id, serial_id, lot_id, quantity,
        contact_status, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', NULL, ?, ?)
    `);
    for (const target of targets) {
      insertTarget.run(
        crypto.randomUUID(),
        campaignId,
        target.customerId,
        target.customerName,
        target.customerPhone,
        target.saleId,
        target.saleItemId,
        target.serialId,
        target.lotId,
        target.quantity,
        now,
        now
      );
    }
  });
  tx();
  return loadCampaign(db, campaignId);
}

export function listRecallCampaigns(db: any) {
  return db.prepare(`
    SELECT rc.*,
      (SELECT COUNT(*) FROM recall_campaign_targets t WHERE t.campaign_id = rc.id) AS target_count,
      (SELECT COUNT(*) FROM recall_campaign_targets t WHERE t.campaign_id = rc.id AND t.contact_status = 'PENDING') AS pending_count,
      (SELECT COUNT(*) FROM recall_campaign_targets t WHERE t.campaign_id = rc.id AND t.contact_status = 'RETURNED') AS returned_count
    FROM recall_campaigns rc
    ORDER BY rc.status ASC, rc.created_at DESC
  `).all();
}

export function getRecallCampaign(db: any, id: string) {
  return loadCampaign(db, id);
}

export function updateRecallTarget(
  db: any,
  campaignId: string,
  targetId: string,
  input: { contactStatus?: string; notes?: string | null }
) {
  const campaign: any = db.prepare('SELECT status FROM recall_campaigns WHERE id = ?').get(campaignId);
  if (!campaign) throw new RecallError(404, 'Campagne de rappel introuvable.', 'RECALL_NOT_FOUND');
  if (campaign.status === 'CLOSED') {
    throw new RecallError(409, 'Cette campagne est clôturée.', 'RECALL_CLOSED');
  }
  const target: any = db.prepare(
    'SELECT * FROM recall_campaign_targets WHERE id = ? AND campaign_id = ?'
  ).get(targetId, campaignId);
  if (!target) throw new RecallError(404, 'Cible de rappel introuvable.', 'RECALL_TARGET_NOT_FOUND');

  const status = input.contactStatus === undefined
    ? target.contact_status
    : text(input.contactStatus).toUpperCase();
  if (!CONTACT_STATUSES.has(status)) {
    throw new RecallError(400, 'Statut de contact invalide.', 'INVALID_RECALL_STATUS');
  }
  db.prepare(`
    UPDATE recall_campaign_targets
    SET contact_status = ?, notes = ?, updated_at = ?
    WHERE id = ?
  `).run(
    status,
    input.notes === undefined ? target.notes : (text(input.notes) || null),
    new Date().toISOString(),
    target.id
  );
  return loadCampaign(db, campaignId);
}

export function closeRecallCampaign(db: any, id: string, closedBy: string | null) {
  const campaign: any = db.prepare('SELECT status FROM recall_campaigns WHERE id = ?').get(id);
  if (!campaign) throw new RecallError(404, 'Campagne de rappel introuvable.', 'RECALL_NOT_FOUND');
  if (campaign.status === 'CLOSED') {
    throw new RecallError(409, 'Cette campagne est déjà clôturée.', 'RECALL_CLOSED');
  }
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE recall_campaigns SET status = 'CLOSED', closed_by = ?, closed_at = ? WHERE id = ?
  `).run(closedBy, now, id);
  return loadCampaign(db, id);
}

function csvCell(value: unknown): string {
  const raw = String(value ?? '');
  return /[",;\n]/.test(raw) ? `"${raw.replace(/"/g, '""')}"` : raw;
}

/** Admin contact list export; phone data never leaves through the POS. */
export function recallCampaignCsv(db: any, id: string): string {
  const campaign = loadCampaign(db, id);
  const lines = [
    ['Campagne', 'Type', 'Cible', 'Client', 'Téléphone', 'Ticket', 'Quantité', 'Statut', 'Notes'].join(';'),
    ...campaign.targets.map((target: any) => [
      campaign.campaign_number,
      campaign.target_type,
      campaign.target_label,
      target.customer_name || '',
      target.customer_phone || '',
      target.sale_id || '',
      String(target.quantity ?? ''),
      target.contact_status,
      target.notes || ''
    ].map(csvCell).join(';'))
  ];
  return lines.join('\r\n');
}

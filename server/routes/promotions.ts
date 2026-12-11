import { Router, type Request, type Response } from 'express';
import crypto from 'crypto';
import { getDb } from '../db/index.js';
import { requireAdmin, requireSession } from '../middleware/adminGuard.js';
import { actorFromContext, writeAudit } from '../services/auditLog.js';
import {
  PromotionError,
  normalizePromotionCode,
  resolvePromotion
} from '../services/promotionService.js';
import { round3 } from '../utils/money.js';

export const promotionsRouter = Router();

const CODE_PATTERN = /^[A-Z0-9_-]{3,32}$/;

function fail(res: Response, err: any): void {
  if (err instanceof PromotionError) {
    res.status(err.status).json({ error: err.message, code: err.code });
    return;
  }
  res.status(400).json({ error: err?.message || 'Opération promotionnelle impossible.' });
}

function normalizeDate(value: unknown, field: string): string | null {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  const raw = String(value).trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (!match) {
    throw new PromotionError(400, `${field} doit être une date YYYY-MM-DD.`, 'INVALID_PROMOTION_DATE');
  }
  return `${match[1]}-${match[2]}-${match[3]}`;
}

function validateFields(input: any, existing: any = null) {
  const code = normalizePromotionCode(input.code !== undefined ? input.code : existing?.code);
  if (!CODE_PATTERN.test(code)) {
    throw new PromotionError(400, 'Code promotionnel invalide (3 à 32 caractères A-Z, 0-9, _ ou -).', 'INVALID_PROMOTION_CODE');
  }
  const type = String(input.type !== undefined ? input.type : existing?.type || 'PERCENT').trim().toUpperCase();
  if (type !== 'PERCENT' && type !== 'FIXED') {
    throw new PromotionError(400, 'Le type doit être PERCENT ou FIXED.', 'INVALID_PROMOTION_TYPE');
  }
  const value = round3(Number(input.value !== undefined ? input.value : existing?.value));
  if (!Number.isFinite(value) || value <= 0) {
    throw new PromotionError(400, 'La valeur de la promotion doit être strictement positive.', 'INVALID_PROMOTION_VALUE');
  }
  if (type === 'PERCENT' && value > 100) {
    throw new PromotionError(400, 'Une remise en pourcentage ne peut dépasser 100.', 'INVALID_PROMOTION_VALUE');
  }
  const minSubtotal = round3(Number(
    input.min_subtotal !== undefined ? input.min_subtotal : existing?.min_subtotal ?? 0
  ));
  if (!Number.isFinite(minSubtotal) || minSubtotal < 0) {
    throw new PromotionError(400, 'Le montant minimum doit être positif.', 'INVALID_PROMOTION_MIN');
  }
  const startsAt = input.starts_at !== undefined
    ? normalizeDate(input.starts_at, 'starts_at')
    : (existing?.starts_at ? String(existing.starts_at).slice(0, 10) : null);
  const endsAt = input.ends_at !== undefined
    ? normalizeDate(input.ends_at, 'ends_at')
    : (existing?.ends_at ? String(existing.ends_at).slice(0, 10) : null);
  if (startsAt && endsAt && startsAt > endsAt) {
    throw new PromotionError(400, 'La date de début doit précéder la date de fin.', 'INVALID_PROMOTION_DATES');
  }
  let maxUses: number | null = null;
  if (input.max_uses !== undefined) {
    if (input.max_uses === null || String(input.max_uses).trim() === '') {
      maxUses = null;
    } else {
      const parsed = Number(input.max_uses);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new PromotionError(400, 'max_uses doit être un entier positif ou vide.', 'INVALID_PROMOTION_MAX_USES');
      }
      maxUses = parsed;
    }
  } else if (existing?.max_uses !== null && existing?.max_uses !== undefined) {
    maxUses = Number(existing.max_uses);
  }
  const active = input.active === undefined
    ? (existing?.active === undefined ? 1 : Number(existing.active))
    : (input.active === false || input.active === 0 || input.active === '0' ? 0 : 1);
  return {
    code,
    name: input.name !== undefined
      ? (String(input.name).trim() || null)
      : (existing?.name ?? null),
    type,
    value,
    minSubtotal,
    startsAt,
    endsAt,
    maxUses,
    active
  };
}

promotionsRouter.get('/', requireAdmin, (_req: Request, res: Response) => {
  try {
    const rows = getDb().prepare(`
      SELECT p.*,
        (SELECT COUNT(*) FROM promotion_redemptions r WHERE r.promotion_id = p.id) AS redemption_count,
        (SELECT COALESCE(SUM(r.discount_amount), 0) FROM promotion_redemptions r WHERE r.promotion_id = p.id) AS redeemed_value
      FROM promotions p
      ORDER BY p.active DESC, p.created_at DESC
    `).all();
    res.json(rows);
  } catch (err) {
    fail(res, err);
  }
});

promotionsRouter.post('/', requireAdmin, (req: Request, res: Response) => {
  try {
    const db = getDb();
    const fields = validateFields(req.body || {});
    if (db.prepare('SELECT 1 FROM promotions WHERE code = ?').get(fields.code)) {
      throw new PromotionError(409, `Le code ${fields.code} existe déjà.`, 'PROMOTION_CODE_EXISTS');
    }
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO promotions (
        id, code, name, type, value, min_subtotal, starts_at, ends_at,
        max_uses, used_count, active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
    `).run(
      id, fields.code, fields.name, fields.type, fields.value, fields.minSubtotal,
      fields.startsAt, fields.endsAt, fields.maxUses, fields.active, now, now
    );
    const promotion = db.prepare('SELECT * FROM promotions WHERE id = ?').get(id);
    writeAudit(db, actorFromContext(req.auth), {
      action: 'PROMOTION_CREATED',
      entity_type: 'PROMOTION',
      entity_id: id,
      after: promotion
    });
    res.status(201).json(promotion);
  } catch (err) {
    fail(res, err);
  }
});

promotionsRouter.put('/:id', requireAdmin, (req: Request, res: Response) => {
  try {
    const db = getDb();
    const existing: any = db.prepare('SELECT * FROM promotions WHERE id = ?').get(req.params.id);
    if (!existing) {
      throw new PromotionError(404, 'Promotion introuvable.', 'PROMOTION_NOT_FOUND');
    }
    const fields = validateFields(req.body || {}, existing);
    const duplicate: any = db.prepare(
      'SELECT id FROM promotions WHERE code = ? AND id != ?'
    ).get(fields.code, existing.id);
    if (duplicate) {
      throw new PromotionError(409, `Le code ${fields.code} existe déjà.`, 'PROMOTION_CODE_EXISTS');
    }
    db.prepare(`
      UPDATE promotions SET
        code = ?, name = ?, type = ?, value = ?, min_subtotal = ?,
        starts_at = ?, ends_at = ?, max_uses = ?, active = ?, updated_at = ?
      WHERE id = ?
    `).run(
      fields.code, fields.name, fields.type, fields.value, fields.minSubtotal,
      fields.startsAt, fields.endsAt, fields.maxUses, fields.active,
      new Date().toISOString(), existing.id
    );
    const promotion = db.prepare('SELECT * FROM promotions WHERE id = ?').get(existing.id);
    writeAudit(db, actorFromContext(req.auth), {
      action: 'PROMOTION_UPDATED',
      entity_type: 'PROMOTION',
      entity_id: existing.id,
      before: existing,
      after: promotion
    });
    res.json(promotion);
  } catch (err) {
    fail(res, err);
  }
});

promotionsRouter.delete('/:id', requireAdmin, (req: Request, res: Response) => {
  try {
    const db = getDb();
    const existing: any = db.prepare('SELECT * FROM promotions WHERE id = ?').get(req.params.id);
    if (!existing) {
      throw new PromotionError(404, 'Promotion introuvable.', 'PROMOTION_NOT_FOUND');
    }
    db.prepare('UPDATE promotions SET active = 0, updated_at = ? WHERE id = ?')
      .run(new Date().toISOString(), existing.id);
    const promotion = db.prepare('SELECT * FROM promotions WHERE id = ?').get(existing.id);
    writeAudit(db, actorFromContext(req.auth), {
      action: 'PROMOTION_DEACTIVATED',
      entity_type: 'PROMOTION',
      entity_id: existing.id,
      before: existing,
      after: promotion
    });
    res.json(promotion);
  } catch (err) {
    fail(res, err);
  }
});

/** Cart preview: validate a code against the current goods subtotal. */
promotionsRouter.post('/validate', requireSession, (req: Request, res: Response) => {
  try {
    const subtotal = round3(Number(req.body?.subtotal) || 0);
    const resolved = resolvePromotion(
      getDb(),
      req.body?.code,
      subtotal,
      new Date().toISOString().slice(0, 10)
    );
    res.json({
      valid: true,
      code: resolved.promotion.code,
      name: resolved.promotion.name,
      type: resolved.promotion.type,
      value: Number(resolved.promotion.value),
      discount: resolved.discount,
      snapshot: resolved.snapshot
    });
  } catch (err) {
    fail(res, err);
  }
});

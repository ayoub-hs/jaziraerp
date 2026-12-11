import crypto from 'crypto';
import { round3 } from '../utils/money.js';

export class PromotionError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'PromotionError';
    this.status = status;
    this.code = code;
  }
}

export function normalizePromotionCode(raw: unknown): string {
  return String(raw ?? '').trim().toUpperCase();
}

export interface ResolvedPromotion {
  promotion: any;
  discount: number;
  snapshot: Record<string, unknown>;
}

/**
 * Resolves and prices a coupon against the goods TTC subtotal. Read-only; the
 * redemption is confirmed inside the sale transaction.
 */
export function resolvePromotion(
  db: any,
  rawCode: unknown,
  subtotalTtc: number,
  dateISO: string
): ResolvedPromotion {
  const code = normalizePromotionCode(rawCode);
  if (!code) throw new PromotionError(400, 'Code promotionnel obligatoire.', 'PROMOTION_CODE_REQUIRED');
  const promotion: any = db.prepare('SELECT * FROM promotions WHERE code = ?').get(code);
  if (!promotion) {
    throw new PromotionError(404, 'Code promotionnel inconnu.', 'PROMOTION_NOT_FOUND');
  }
  if (Number(promotion.active) !== 1) {
    throw new PromotionError(409, 'Ce code promotionnel est désactivé.', 'PROMOTION_INACTIVE');
  }
  const today = String(dateISO).slice(0, 10);
  if (promotion.starts_at && today < String(promotion.starts_at).slice(0, 10)) {
    throw new PromotionError(409, 'Ce code promotionnel n’est pas encore actif.', 'PROMOTION_NOT_STARTED');
  }
  if (promotion.ends_at && today > String(promotion.ends_at).slice(0, 10)) {
    throw new PromotionError(409, 'Ce code promotionnel est expiré.', 'PROMOTION_EXPIRED');
  }
  if (promotion.max_uses !== null && promotion.max_uses !== undefined
    && Number(promotion.used_count) >= Number(promotion.max_uses)) {
    throw new PromotionError(409, 'Ce code promotionnel a atteint sa limite d’utilisation.', 'PROMOTION_EXHAUSTED');
  }
  const subtotal = round3(Number(subtotalTtc) || 0);
  if (subtotal + 0.0005 < Number(promotion.min_subtotal || 0)) {
    throw new PromotionError(
      409,
      `Montant minimum non atteint (${round3(Number(promotion.min_subtotal) || 0).toFixed(3)} DT).`,
      'PROMOTION_MIN_SUBTOTAL'
    );
  }
  const rawDiscount = promotion.type === 'PERCENT'
    ? round3(subtotal * (Number(promotion.value) || 0) / 100)
    : round3(Number(promotion.value) || 0);
  const discount = round3(Math.min(subtotal, Math.max(0, rawDiscount)));
  if (discount <= 0) {
    throw new PromotionError(409, 'Ce code ne produit aucune remise sur ce panier.', 'PROMOTION_NO_DISCOUNT');
  }
  return {
    promotion,
    discount,
    snapshot: {
      id: promotion.id,
      code: promotion.code,
      name: promotion.name ?? null,
      type: promotion.type,
      value: Number(promotion.value),
      min_subtotal: Number(promotion.min_subtotal) || 0,
      discount,
      applied_at: new Date().toISOString()
    }
  };
}

/** Must run inside the sale transaction; increments usage atomically. */
export function redeemPromotion(db: any, resolved: ResolvedPromotion, saleId: string): void {
  const now = new Date().toISOString();
  const result = db.prepare(`
    UPDATE promotions
    SET used_count = used_count + 1, updated_at = ?
    WHERE id = ? AND (max_uses IS NULL OR used_count < max_uses)
  `).run(now, resolved.promotion.id);
  if (Number(result.changes) === 0) {
    throw new PromotionError(409, 'Ce code promotionnel a atteint sa limite d’utilisation.', 'PROMOTION_EXHAUSTED');
  }
  db.prepare(`
    INSERT OR IGNORE INTO promotion_redemptions (
      id, promotion_id, sale_id, code, discount_amount, created_at
    ) VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    crypto.randomUUID(),
    resolved.promotion.id,
    saleId,
    resolved.promotion.code,
    resolved.discount,
    now
  );
}

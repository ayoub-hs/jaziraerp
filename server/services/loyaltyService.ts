import crypto from 'crypto';
import { round3 } from '../utils/money.js';

export class LoyaltyError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'LoyaltyError';
    this.status = status;
    this.code = code;
  }
}

export interface LoyaltyConfig {
  enabled: boolean;
  earnRate: number;
  pointValue: number;
  minRedeemPoints: number;
  maxRedeemPercent: number;
}

function numberSetting(db: any, key: string, fallback: number): number {
  const row: any = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  const parsed = Number(row?.value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function getLoyaltyConfig(db: any): LoyaltyConfig {
  const enabledRow: any = db.prepare("SELECT value FROM settings WHERE key = 'loyalty_enabled'").get();
  const pointValue = numberSetting(db, 'loyalty_point_value', 0.010);
  return {
    enabled: String(enabledRow?.value || '0') === '1',
    earnRate: Math.max(0, numberSetting(db, 'loyalty_earn_rate', 1)),
    pointValue: pointValue > 0 ? pointValue : 0.010,
    minRedeemPoints: Math.max(0, Math.trunc(numberSetting(db, 'loyalty_min_redeem_points', 100))),
    maxRedeemPercent: Math.min(100, Math.max(0, numberSetting(db, 'loyalty_max_redeem_percent', 50)))
  };
}

function accountRow(db: any, customerId: string): any {
  return db.prepare('SELECT * FROM loyalty_accounts WHERE customer_id = ?').get(customerId) || null;
}

export function getLoyaltyBalance(db: any, customerId: string): number {
  const row = accountRow(db, customerId);
  return Math.trunc(Number(row?.points_balance) || 0);
}

export function getLoyaltyAccount(db: any, customerId: string) {
  const customer: any = db.prepare('SELECT id, name FROM customers WHERE id = ?').get(customerId);
  if (!customer) throw new LoyaltyError(404, 'Client introuvable.', 'CUSTOMER_NOT_FOUND');
  const account = accountRow(db, customerId);
  const transactions = db.prepare(`
    SELECT * FROM loyalty_transactions
    WHERE customer_id = ?
    ORDER BY created_at DESC, rowid DESC
    LIMIT 100
  `).all(customerId);
  return {
    customer_id: customer.id,
    customer_name: customer.name,
    points_balance: Math.trunc(Number(account?.points_balance) || 0),
    lifetime_earned: Math.trunc(Number(account?.lifetime_earned) || 0),
    lifetime_redeemed: Math.trunc(Number(account?.lifetime_redeemed) || 0),
    configuration: getLoyaltyConfig(db),
    transactions
  };
}

export interface LoyaltyQuote {
  points: number;
  value: number;
  balance: number;
  max_points: number;
  configuration: LoyaltyConfig;
}

/**
 * Prices a redemption. Points are integers; the monetary value is exact
 * (points × point_value) and must stay under max_redeem_percent of the goods
 * subtotal, so the server and POS always agree on the discount.
 */
export function quoteLoyaltyRedemption(
  db: any,
  input: { customerId: string; subtotal: number; points: number }
): LoyaltyQuote {
  const config = getLoyaltyConfig(db);
  if (!config.enabled) {
    throw new LoyaltyError(409, 'Le programme de fidélité est désactivé.', 'LOYALTY_DISABLED');
  }
  const customerId = String(input.customerId || '').trim();
  if (!customerId) {
    throw new LoyaltyError(400, 'Sélectionnez un client pour utiliser ses points.', 'LOYALTY_CUSTOMER_REQUIRED');
  }
  const points = Math.trunc(Number(input.points) || 0);
  if (!Number.isFinite(points) || points <= 0) {
    throw new LoyaltyError(400, 'Nombre de points invalide.', 'INVALID_LOYALTY_POINTS');
  }
  if (points < config.minRedeemPoints) {
    throw new LoyaltyError(
      409,
      `Minimum ${config.minRedeemPoints} points pour une utilisation.`,
      'LOYALTY_MIN_POINTS'
    );
  }
  const balance = getLoyaltyBalance(db, customerId);
  if (points > balance) {
    throw new LoyaltyError(409, 'Solde de points insuffisant.', 'LOYALTY_INSUFFICIENT_POINTS');
  }
  const subtotal = round3(Math.max(0, Number(input.subtotal) || 0));
  const maxValue = round3(subtotal * config.maxRedeemPercent / 100);
  const maxPoints = Math.min(
    balance,
    Math.floor((maxValue + 0.0005) / config.pointValue)
  );
  if (points > maxPoints) {
    throw new LoyaltyError(
      409,
      `Ce panier accepte au maximum ${maxPoints} point(s) (${config.maxRedeemPercent} % du sous-total).`,
      'LOYALTY_LIMIT_EXCEEDED'
    );
  }
  const value = round3(points * config.pointValue);
  return { points, value, balance, max_points: maxPoints, configuration: config };
}

function ensureAccount(db: any, customerId: string, now: string): void {
  db.prepare(`
    INSERT INTO loyalty_accounts (customer_id, points_balance, lifetime_earned, lifetime_redeemed, updated_at)
    VALUES (?, 0, 0, 0, ?)
    ON CONFLICT(customer_id) DO NOTHING
  `).run(customerId, now);
}

/** Must run inside the sale transaction; deducts points atomically. */
export function redeemLoyaltyPoints(
  db: any,
  input: { customerId: string; points: number; value: number; saleId: string; actor?: string | null }
): void {
  const now = new Date().toISOString();
  ensureAccount(db, input.customerId, now);
  const result = db.prepare(`
    UPDATE loyalty_accounts
    SET points_balance = points_balance - ?,
        lifetime_redeemed = lifetime_redeemed + ?,
        updated_at = ?
    WHERE customer_id = ? AND points_balance >= ?
  `).run(input.points, input.points, now, input.customerId, input.points);
  if (Number(result.changes) === 0) {
    throw new LoyaltyError(409, 'Solde de points insuffisant.', 'LOYALTY_INSUFFICIENT_POINTS');
  }
  db.prepare(`
    INSERT INTO loyalty_transactions (
      id, customer_id, sale_id, type, points, monetary_value, note, created_by, created_at
    ) VALUES (?, ?, ?, 'REDEEM', ?, ?, NULL, ?, ?)
  `).run(
    crypto.randomUUID(),
    input.customerId,
    input.saleId,
    -Math.abs(input.points),
    round3(Math.abs(input.value)),
    input.actor || null,
    now
  );
}

/** Must run inside the sale transaction. Earns on the net goods TTC paid. */
export function earnLoyaltyPoints(
  db: any,
  input: { customerId: string | null; saleId: string; netGoodsTotal: number; actor?: string | null }
): number {
  if (!input.customerId) return 0;
  const config = getLoyaltyConfig(db);
  if (!config.enabled || config.earnRate <= 0) return 0;
  const points = Math.floor(round3(Math.max(0, Number(input.netGoodsTotal) || 0)) * config.earnRate);
  if (points <= 0) return 0;
  const now = new Date().toISOString();
  ensureAccount(db, input.customerId, now);
  db.prepare(`
    UPDATE loyalty_accounts
    SET points_balance = points_balance + ?,
        lifetime_earned = lifetime_earned + ?,
        updated_at = ?
    WHERE customer_id = ?
  `).run(points, points, now, input.customerId);
  db.prepare(`
    INSERT INTO loyalty_transactions (
      id, customer_id, sale_id, type, points, monetary_value, note, created_by, created_at
    ) VALUES (?, ?, ?, 'EARN', ?, 0, NULL, ?, ?)
  `).run(
    crypto.randomUUID(),
    input.customerId,
    input.saleId,
    points,
    input.actor || null,
    now
  );
  return points;
}

/**
 * Reverses the share of earned points attributable to a refund, capped at the
 * current balance. Redeemed points are never returned: the customer already
 * received the discounted refund amount.
 */
export function reverseLoyaltyOnRefund(
  db: any,
  input: {
    customerId: string | null;
    saleId: string;
    saleTotal: number;
    refundAmount: number;
    earnedOnSale: number;
    refundId: string;
    actor?: string | null;
  }
): number {
  if (!input.customerId || input.earnedOnSale <= 0) return 0;
  const saleTotal = round3(Math.max(0, Number(input.saleTotal) || 0));
  if (saleTotal <= 0) return 0;
  const ratio = Math.min(1, round3(Math.max(0, Number(input.refundAmount) || 0)) / saleTotal);
  const requested = Math.floor(input.earnedOnSale * ratio);
  if (requested <= 0) return 0;
  const balance = getLoyaltyBalance(db, input.customerId);
  const reversed = Math.min(balance, requested);
  if (reversed <= 0) return 0;
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE loyalty_accounts
    SET points_balance = points_balance - ?, updated_at = ?
    WHERE customer_id = ?
  `).run(reversed, now, input.customerId);
  db.prepare(`
    INSERT INTO loyalty_transactions (
      id, customer_id, sale_id, refund_id, type, points, monetary_value, note, created_by, created_at
    ) VALUES (?, ?, ?, ?, 'REFUND_REVERSAL', ?, 0, ?, ?, ?)
  `).run(
    crypto.randomUUID(),
    input.customerId,
    input.saleId,
    input.refundId,
    -reversed,
    `Reprise de ${requested} point(s) sur remboursement`,
    input.actor || null,
    now
  );
  return reversed;
}

/** ADMIN correction; cannot take the balance below zero. */
export function adjustLoyaltyPoints(
  db: any,
  input: { customerId: string; points: number; reason: string; actor?: string | null }
) {
  const points = Math.trunc(Number(input.points) || 0);
  if (!Number.isFinite(points) || points === 0) {
    throw new LoyaltyError(400, 'Ajustement de points invalide.', 'INVALID_LOYALTY_ADJUSTMENT');
  }
  const reason = String(input.reason || '').trim();
  if (!reason) {
    throw new LoyaltyError(400, 'Motif d’ajustement obligatoire.', 'LOYALTY_REASON_REQUIRED');
  }
  const customer: any = db.prepare('SELECT id FROM customers WHERE id = ?').get(input.customerId);
  if (!customer) throw new LoyaltyError(404, 'Client introuvable.', 'CUSTOMER_NOT_FOUND');
  const now = new Date().toISOString();
  ensureAccount(db, input.customerId, now);
  if (points < 0) {
    const balance = getLoyaltyBalance(db, input.customerId);
    if (balance + points < 0) {
      throw new LoyaltyError(409, 'Le solde de points ne peut pas devenir négatif.', 'LOYALTY_BALANCE_NEGATIVE');
    }
  }
  db.prepare(`
    UPDATE loyalty_accounts
    SET points_balance = points_balance + ?, updated_at = ?
    WHERE customer_id = ?
  `).run(points, now, input.customerId);
  db.prepare(`
    INSERT INTO loyalty_transactions (
      id, customer_id, type, points, monetary_value, note, created_by, created_at
    ) VALUES (?, ?, 'ADJUST', ?, 0, ?, ?, ?)
  `).run(crypto.randomUUID(), input.customerId, points, reason, input.actor || null, now);
  return getLoyaltyAccount(db, input.customerId);
}

export function loyaltyLiabilityReport(db: any) {
  const config = getLoyaltyConfig(db);
  const totals: any = db.prepare(`
    SELECT
      COALESCE(SUM(points_balance), 0) AS outstanding_points,
      COALESCE(SUM(lifetime_earned), 0) AS lifetime_earned,
      COALESCE(SUM(lifetime_redeemed), 0) AS lifetime_redeemed
    FROM loyalty_accounts
  `).get();
  const accounts = db.prepare(`
    SELECT la.customer_id, c.name AS customer_name, la.points_balance,
           la.lifetime_earned, la.lifetime_redeemed
    FROM loyalty_accounts la
    JOIN customers c ON c.id = la.customer_id
    ORDER BY la.points_balance DESC
    LIMIT 100
  `).all();
  return {
    configuration: config,
    outstanding_points: Math.trunc(Number(totals?.outstanding_points) || 0),
    outstanding_value: round3(Math.trunc(Number(totals?.outstanding_points) || 0) * config.pointValue),
    lifetime_earned: Math.trunc(Number(totals?.lifetime_earned) || 0),
    lifetime_redeemed: Math.trunc(Number(totals?.lifetime_redeemed) || 0),
    accounts
  };
}

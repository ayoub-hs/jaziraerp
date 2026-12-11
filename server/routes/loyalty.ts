import { Router, type Request, type Response } from 'express';
import { getDb } from '../db/index.js';
import { requireAdmin, requireSession } from '../middleware/adminGuard.js';
import { actorFromContext, writeAudit } from '../services/auditLog.js';
import {
  LoyaltyError,
  adjustLoyaltyPoints,
  getLoyaltyAccount,
  loyaltyLiabilityReport,
  quoteLoyaltyRedemption
} from '../services/loyaltyService.js';

export const loyaltyRouter = Router();

function fail(res: Response, err: any): void {
  if (err instanceof LoyaltyError) {
    res.status(err.status).json({ error: err.message, code: err.code });
    return;
  }
  res.status(400).json({ error: err?.message || 'Opération de fidélité impossible.' });
}

loyaltyRouter.get('/accounts/:customerId', requireSession, (req: Request, res: Response) => {
  try {
    res.json(getLoyaltyAccount(getDb(), req.params.customerId));
  } catch (err) {
    fail(res, err);
  }
});

loyaltyRouter.post('/quote', requireSession, (req: Request, res: Response) => {
  try {
    res.json(quoteLoyaltyRedemption(getDb(), {
      customerId: String(req.body?.customer_id || ''),
      subtotal: Number(req.body?.subtotal) || 0,
      points: Number(req.body?.points) || 0
    }));
  } catch (err) {
    fail(res, err);
  }
});

loyaltyRouter.post('/adjust', requireAdmin, (req: Request, res: Response) => {
  try {
    const account = adjustLoyaltyPoints(getDb(), {
      customerId: String(req.body?.customer_id || ''),
      points: Number(req.body?.points) || 0,
      reason: String(req.body?.reason || ''),
      actor: req.auth?.cashier_name || req.auth?.role || null
    });
    writeAudit(getDb(), actorFromContext(req.auth), {
      action: 'LOYALTY_ADJUSTED',
      entity_type: 'LOYALTY_ACCOUNT',
      entity_id: account.customer_id,
      metadata: {
        points: Number(req.body?.points) || 0,
        reason: String(req.body?.reason || ''),
        balance: account.points_balance
      }
    });
    res.json(account);
  } catch (err) {
    fail(res, err);
  }
});

loyaltyRouter.get('/report', requireAdmin, (_req: Request, res: Response) => {
  try {
    res.json(loyaltyLiabilityReport(getDb()));
  } catch (err) {
    fail(res, err);
  }
});

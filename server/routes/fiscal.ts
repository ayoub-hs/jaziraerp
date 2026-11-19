import { Router, Request, Response } from 'express';
import { getDb } from '../db/index.js';
import { requireAdmin } from '../middleware/adminGuard.js';
import { actorFromContext, writeAudit } from '../services/auditLog.js';
import { getShopSettingsFromDb } from './settings.js';
import {
  closeFiscalYear,
  getFiscalPeriod,
  listFiscalPeriods,
  lockFiscalPeriod,
  unlockFiscalPeriod
} from '../services/fiscalPeriodService.js';

export const fiscalRouter = Router();
fiscalRouter.use(requireAdmin);

function fiscalYearStartMonth(db = getDb()): number {
  const month = Number(getShopSettingsFromDb(db).fiscal_year_start_month);
  return Number.isInteger(month) && month >= 1 && month <= 12 ? month : 1;
}

// GET /api/fiscal/periods?year=YYYY - 12 periods with lock state
fiscalRouter.get('/periods', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const year = req.query.year ? Number(req.query.year) : new Date().getFullYear();
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      res.status(400).json({ error: 'Année invalide.' });
      return;
    }
    const startMonth = fiscalYearStartMonth(db);
    res.json({
      year,
      fiscal_year_start_month: startMonth,
      periods: listFiscalPeriods(db, year, startMonth)
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Erreur lors de la lecture des périodes fiscales.' });
  }
});

// POST /api/fiscal/periods/:key/lock
fiscalRouter.post('/periods/:key/lock', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const before = getFiscalPeriod(db, req.params.key);
    const period = lockFiscalPeriod(
      db,
      req.params.key,
      actorFromContext(req.auth),
      req.body?.notes ? String(req.body.notes).trim() : null
    );
    writeAudit(db, actorFromContext(req.auth), {
      action: 'FISCAL_PERIOD_LOCKED',
      entity_type: 'FISCAL_PERIOD',
      entity_id: period.period_key,
      before,
      after: period
    });
    res.json(period);
  } catch (err: any) {
    res.status(400).json({ error: err.message || 'Erreur lors du verrouillage de la période.' });
  }
});

// POST /api/fiscal/periods/:key/unlock - reouverture motivee
fiscalRouter.post('/periods/:key/unlock', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const before = getFiscalPeriod(db, req.params.key);
    const period = unlockFiscalPeriod(
      db,
      req.params.key,
      actorFromContext(req.auth),
      String(req.body?.reason || '')
    );
    writeAudit(db, actorFromContext(req.auth), {
      action: 'FISCAL_PERIOD_UNLOCKED',
      entity_type: 'FISCAL_PERIOD',
      entity_id: period.period_key,
      before,
      after: period
    });
    res.json(period);
  } catch (err: any) {
    res.status(400).json({ error: err.message || 'Erreur lors de la réouverture de la période.' });
  }
});

// POST /api/fiscal/close-year { year, notes }
fiscalRouter.post('/close-year', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const year = Number(req.body?.year);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      res.status(400).json({ error: 'Année invalide.' });
      return;
    }
    const startMonth = fiscalYearStartMonth(db);
    const periods = closeFiscalYear(
      db,
      year,
      startMonth,
      actorFromContext(req.auth),
      req.body?.notes ? String(req.body.notes).trim() : null
    );
    writeAudit(db, actorFromContext(req.auth), {
      action: 'FISCAL_YEAR_CLOSED',
      entity_type: 'FISCAL_YEAR',
      entity_id: String(year),
      after: { year, fiscal_year_start_month: startMonth, periods }
    });
    res.json({ year, fiscal_year_start_month: startMonth, periods });
  } catch (err: any) {
    res.status(400).json({ error: err.message || 'Erreur lors de la clôture de l’exercice.' });
  }
});

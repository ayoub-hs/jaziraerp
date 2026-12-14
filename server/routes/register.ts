import { Router, Request, Response } from 'express';
import { requireSession } from '../middleware/adminGuard.js';
import crypto from 'crypto';
import { getDb, isUniqueViolation } from '../db/index.js';
import { round3 } from '../utils/money.js';
import { calculateSessionExpectedCash, calculateSessionReportX, cashOutNeedsApproval } from '../services/registerService.js';
import { cashOutEntityHash } from '../../shared/cashOutApproval.js';
import { consumeApprovalGrant, ApprovalError } from '../services/approvalService.js';
import { calculateSessionTaxSummary } from '../services/sessionTaxService.js';
import { closeRegisterSession, RegisterCloseError } from '../services/registerCloseService.js';
import { businessDateKey, isOnOrAfterBusinessDay } from '../utils/businessDate.js';
import { beginIdempotentRequest } from '../utils/idempotency.js';
import { completeRequest } from '../services/idempotencyService.js';
import { requireFinitePositive, requireFiniteNonNegative } from '../utils/validation.js';
import { ensurePeriodOpen, FiscalPeriodError } from '../services/fiscalPeriodService.js';
import { actorFromContext, writeAudit } from '../services/auditLog.js';
import { backupService } from '../services/backupService.js';

export const registerRouter = Router();

registerRouter.use(requireSession);

/**
 * Blind count: the expected drawer amount, and every component that would let a
 * cashier compute it, must stay hidden while the session is open. It is
 * revealed only by the close response (after the cashier submitted the physical
 * count) and by CLOSED-session payloads.
 */
function redactExpectedCash(breakdown: Record<string, any>, sessionStatus: string): Record<string, any> {
  if (sessionStatus !== 'OPEN') return breakdown;
  return {
    session_id: breakdown.session_id,
    opening_cash: breakdown.opening_cash
  };
}

/** Same rule for the session row itself (the column is NULL until close). */
function redactSessionRow(session: Record<string, any>): Record<string, any> {
  if (session.status !== 'OPEN') return session;
  const { expected_cash, difference, counted_cash, ...rest } = session;
  return rest;
}

function generateSessionNumber(db: any): string {
  const dateStr = businessDateKey();
  const prefix = `SES-${dateStr}-`;
  const countRow: any = db.prepare(`
    SELECT COUNT(*) as cnt FROM register_sessions WHERE session_number LIKE ?
  `).get(`${prefix}%`);
  const seq = ((countRow?.cnt || 0) + 1).toString().padStart(4, '0');
  return `${prefix}${seq}`;
}

// ==========================================
// Counters / Registers Management
// ==========================================

// GET /api/register/counters - list all counters
registerRouter.get('/counters', (req: Request, res: Response) => {
  const db = getDb();
  const activeOnly = req.query.active !== 'all';
  let query = 'SELECT * FROM counters';
  if (activeOnly) {
    query += ' WHERE is_active = 1';
  }
  query += ' ORDER BY name ASC';
  const counters = db.prepare(query).all();
  res.json(counters);
});

// POST /api/register/counters - create or reactivate counter
registerRouter.post('/counters', (req: Request, res: Response) => {
  const { name } = req.body;
  if (!name || !name.trim()) {
    res.status(400).json({ error: 'Le nom de la caisse est requis.' });
    return;
  }
  const cleanName = name.trim();
  const db = getDb();
  const existing: any = db.prepare('SELECT * FROM counters WHERE LOWER(name) = LOWER(?)').get(cleanName);
  if (existing) {
    if (!existing.is_active) {
      db.prepare('UPDATE counters SET is_active = 1 WHERE id = ?').run(existing.id);
      const reactivated = db.prepare('SELECT * FROM counters WHERE id = ?').get(existing.id);
      res.status(200).json(reactivated);
      return;
    }
    res.status(400).json({ error: `La caisse « ${cleanName} » existe déjà.` });
    return;
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare('INSERT INTO counters (id, name, is_active, created_at) VALUES (?, ?, 1, ?)').run(id, cleanName, now);
  const created = db.prepare('SELECT * FROM counters WHERE id = ?').get(id);
  res.status(201).json(created);
});

// DELETE /api/register/counters/:id - delete or deactivate counter
registerRouter.delete('/counters/:id', (req: Request, res: Response) => {
  const db = getDb();
  const counter: any = db.prepare('SELECT * FROM counters WHERE id = ?').get(req.params.id);
  if (!counter) {
    res.status(404).json({ error: 'Caisse introuvable.' });
    return;
  }

  const sessionRef: any = db.prepare('SELECT COUNT(*) as count FROM register_sessions WHERE counter_name = ?').get(counter.name);
  if (sessionRef && sessionRef.count > 0) {
    db.prepare('UPDATE counters SET is_active = 0 WHERE id = ?').run(req.params.id);
    res.json({ message: `Caisse « ${counter.name} » désactivée car elle possède des sessions passées.`, soft_deleted: true });
    return;
  }

  db.prepare('DELETE FROM counters WHERE id = ?').run(req.params.id);
  res.json({ message: `Caisse « ${counter.name} » supprimée définitivement.`, soft_deleted: false });
});

// GET /api/register/current - get currently open session for counter
registerRouter.get('/current', (req: Request, res: Response) => {
  const db = getDb();
  const counterName = String(req.query.counter_name || 'Comptoir');

  const session: any = db.prepare(`
    SELECT * FROM register_sessions
    WHERE counter_name = ? AND status = 'OPEN'
    ORDER BY opened_at DESC LIMIT 1
  `).get(counterName);

  if (!session) {
    res.json({ active_session: null });
    return;
  }

  const safeSession = redactSessionRow(session);
  const cashBreakdown = redactExpectedCash(calculateSessionExpectedCash(db, session.id), session.status);
  res.json({
    active_session: {
      ...safeSession,
      ...cashBreakdown
    },
    ...safeSession,
    ...cashBreakdown
  });
});

// GET /api/register/open-sessions - list all currently open register sessions
registerRouter.get('/open-sessions', (req: Request, res: Response) => {
  const db = getDb();
  const sessions: any[] = db.prepare(`
    SELECT * FROM register_sessions
    WHERE status = 'OPEN'
    ORDER BY opened_at DESC
  `).all();

  const enriched = sessions.map(s => {
    const cashBreakdown = redactExpectedCash(calculateSessionExpectedCash(db, s.id), s.status);
    return {
      ...redactSessionRow(s),
      ...cashBreakdown
    };
  });

  res.json(enriched);
});

// GET /api/register/active - get any active open session directly (optional ?counter_name filter)
registerRouter.get('/active', (req: Request, res: Response) => {
  const db = getDb();
  const counterName = req.query.counter_name ? String(req.query.counter_name) : null;

  let session: any;
  if (counterName) {
    session = db.prepare(`
      SELECT * FROM register_sessions
      WHERE status = 'OPEN' AND counter_name = ?
      ORDER BY opened_at DESC LIMIT 1
    `).get(counterName);
  } else {
    session = db.prepare(`
      SELECT * FROM register_sessions
      WHERE status = 'OPEN'
      ORDER BY opened_at DESC LIMIT 1
    `).get();
  }

  if (!session) {
    res.status(404).json({ error: 'Aucune session active' });
    return;
  }

  const cashBreakdown = redactExpectedCash(calculateSessionExpectedCash(db, session.id), session.status);
  res.json({
    ...redactSessionRow(session),
    ...cashBreakdown
  });
});

// POST /api/register/open - open a new register session
registerRouter.post('/open', (req: Request, res: Response) => {
  const { counter_name = 'Comptoir', opening_cash = 0, notes = '' } = req.body;
  const db = getDb();

  // Check if counter already has an open session
  const existing: any = db.prepare(`
    SELECT id FROM register_sessions WHERE counter_name = ? AND status = 'OPEN'
  `).get(counter_name);

  if (existing) {
    res.status(400).json({
      error: `Le comptoir « ${counter_name} » a déjà une caisse ouverte. Nommez ce poste autrement (par ex. Téléphone) ou rejoignez cette caisse.`,
      code: 'COUNTER_ALREADY_OPEN'
    });
    return;
  }

  let floatCash: number;
  try {
    floatCash = round3(requireFiniteNonNegative(opening_cash, 'fond de caisse (opening_cash)', 0));
  } catch (err: any) {
    res.status(400).json({ error: err.message });
    return;
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  try {
    ensurePeriodOpen(db, now);
  } catch (err) {
    if (err instanceof FiscalPeriodError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    throw err;
  }

  // The partial unique index idx_one_open_session_per_counter makes the
  // check-then-insert above atomic: a concurrent open for the same counter
  // fails here and maps to the same 400 instead of a 500.
  let sessionNumber = generateSessionNumber(db);
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      db.prepare(`
        INSERT INTO register_sessions (id, session_number, counter_name, opened_at, opening_cash, status, notes)
        VALUES (?, ?, ?, ?, ?, 'OPEN', ?)
      `).run(id, sessionNumber, counter_name, now, floatCash, notes);
      break;
    } catch (err: any) {
      if (!isUniqueViolation(err)) throw err;
      const clash: any = db.prepare(`
        SELECT id FROM register_sessions WHERE counter_name = ? AND status = 'OPEN' AND id != ?
      `).get(counter_name, id);
      if (clash) {
        res.status(400).json({
          error: `Le comptoir « ${counter_name} » a déjà une caisse ouverte. Nommez ce poste autrement (par ex. Téléphone) ou rejoignez cette caisse.`,
          code: 'COUNTER_ALREADY_OPEN'
        });
        return;
      }
      // Session-number clash: regenerate and retry.
      sessionNumber = generateSessionNumber(db);
      if (attempt === 2) throw err;
    }
  }

  const created: any = db.prepare('SELECT * FROM register_sessions WHERE id = ?').get(id);
  writeAudit(db, actorFromContext(req.auth), {
    action: 'REGISTER_SESSION_OPENED',
    entity_type: 'REGISTER_SESSION',
    entity_id: id,
    after: created
  });
  res.status(201).json(created);
});

// Handler for cash movement
const handleCashMovement = (req: Request, res: Response) => {
  const { session_id, type, amount, reason, date = new Date().toISOString(), approval_token = null } = req.body;

  const db = getDb();
  const idem = beginIdempotentRequest(db, req, res, 'CASH_MOVEMENT');
  if (idem.kind === 'REPLAYED') return;
  const requestId = idem.kind === 'CLAIMED' ? idem.requestId : null;

  let movementAmount: number;
  try {
    if (!session_id || !type || amount === undefined || amount === null || amount === '' || !reason) {
      res.status(400).json({ error: 'session_id, type (CASH_IN/CASH_OUT), amount et reason sont requis.' });
      return;
    }
    if (type !== 'CASH_IN' && type !== 'CASH_OUT') {
      res.status(400).json({ error: 'type doit être CASH_IN ou CASH_OUT' });
      return;
    }
    movementAmount = round3(requireFinitePositive(amount, 'montant du mouvement'));
  } catch (err: any) {
    res.status(400).json({ error: err.message });
    return;
  }

  const session: any = db.prepare('SELECT * FROM register_sessions WHERE id = ?').get(session_id);
  if (!session) {
    res.status(404).json({ error: 'Session introuvable' });
    return;
  }

  if (session.status !== 'OPEN') {
    res.status(400).json({ error: 'Impossible d’enregistrer un mouvement de caisse sur une session clôturée' });
    return;
  }

  // The movement belongs to this session's drawer history, so its date must be
  // a real timestamp inside the session window.
  const CLOCK_SKEW_MS = 60 * 60 * 1000;
  const movementDateMs = new Date(date).getTime();
  if (Number.isNaN(movementDateMs)) {
    res.status(400).json({ error: `Date de mouvement invalide: ${date}` });
    return;
  }
  if (movementDateMs > Date.now() + CLOCK_SKEW_MS) {
    res.status(400).json({ error: `La date du mouvement (${date}) est dans le futur.` });
    return;
  }
  if (!isOnOrAfterBusinessDay(date, session.opened_at)) {
    res.status(400).json({
      error: `La date du mouvement (${date}) précède le jour d'ouverture de la session de caisse.`
    });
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

  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  // T4: threshold evaluation, grant consumption, the movement, the
  // idempotency completion and the overdraw flag all commit in this one
  // transaction (better-sqlite3 runs it synchronously, so simultaneous
  // cash-outs cannot interleave between the cumulative check and the insert).
  // The drawer content is never consulted for the approval decision: whether
  // expected cash would go negative only writes a manager-only exception.
  const movementTx = db.transaction(() => {
    let approvalGrant: any = null;
    const subjectCashierId = type === 'CASH_OUT' && req.auth?.role === 'CASHIER'
      ? (req.auth.cashier_id ?? null)
      : null;
    if (subjectCashierId) {
      const evaluation = cashOutNeedsApproval(db, {
        sessionId: session_id,
        cashierId: subjectCashierId,
        amount: movementAmount
      });
      if (evaluation.needed) {
        const entityHash = cashOutEntityHash({
          sessionId: session_id,
          cashierId: subjectCashierId,
          type,
          amount: movementAmount,
          requestId
        });
        if (!approval_token) {
          const denied: any = new ApprovalError(
            403,
            'Cette sortie de caisse requiert l’approbation d’un responsable ou d’un administrateur.',
            'APPROVAL_REQUIRED'
          );
          denied.threshold = evaluation.threshold;
          denied.cumulative_unapproved = evaluation.cumulativeUnapproved;
          denied.amount = movementAmount;
          denied.entity_hash = entityHash;
          throw denied;
        }
        approvalGrant = consumeApprovalGrant(db, {
          token: String(approval_token),
          scopes: ['CASH_OUT'],
          entityHash,
          cashierId: subjectCashierId
        });
      }
    }

    db.prepare(`
      INSERT INTO register_cash_movements (id, session_id, date, type, amount, reason, cashier_id, approval_grant_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, session_id, date, type, movementAmount, reason.trim(),
      req.auth?.cashier_id ?? null, approvalGrant?.id ?? null, now
    );

    const created = db.prepare('SELECT * FROM register_cash_movements WHERE id = ?').get(id);
    const cashAudit = calculateSessionExpectedCash(db, session_id);
    if (type === 'CASH_OUT' && cashAudit.expected_cash < 0) {
      writeAudit(db, actorFromContext(req.auth), {
        action: 'CASH_OUT_EXCEEDS_EXPECTED',
        entity_type: 'REGISTER_CASH_MOVEMENT',
        entity_id: id,
        severity: 'CRITICAL',
        exception_type: 'CASH_OUT_EXCEEDS_EXPECTED',
        metadata: {
          amount: movementAmount,
          expected_before: round3(cashAudit.expected_cash + movementAmount),
          expected_after: cashAudit.expected_cash,
          cashier_id: req.auth?.cashier_id ?? null,
          approved: Boolean(approvalGrant),
          approver_name: approvalGrant?.approver_name ?? null
        }
      });
    }
    const updatedCash = redactExpectedCash(cashAudit, session.status);
    const body = {
      movement: created,
      live_cash_status: updatedCash
    };
    if (requestId) {
      completeRequest(db, requestId, { statusCode: 201, resourceId: id, body });
    }
    return body;
  });

  let movementResult: any;
  try {
    movementResult = movementTx();
  } catch (err: any) {
    if (err instanceof ApprovalError) {
      const denied: any = err;
      res.status(err.status).json({
        error: err.message,
        code: err.code,
        ...(denied.threshold !== undefined ? { threshold: denied.threshold } : {}),
        ...(denied.cumulative_unapproved !== undefined ? { cumulative_unapproved: denied.cumulative_unapproved } : {}),
        ...(denied.amount !== undefined ? { amount: denied.amount } : {}),
        ...(denied.entity_hash !== undefined ? { entity_hash: denied.entity_hash } : {})
      });
      return;
    }
    throw err;
  }
  writeAudit(db, actorFromContext(req.auth), {
    action: 'REGISTER_CASH_MOVEMENT_CREATED',
    entity_type: 'REGISTER_CASH_MOVEMENT',
    entity_id: movementResult.movement?.id || null,
    after: movementResult.movement
  });
  res.status(201).json(movementResult);
};

// POST /api/register/movement & /cash-movement - log cash in or cash out during session
registerRouter.post('/movement', handleCashMovement);
registerRouter.post('/cash-movement', handleCashMovement);

const EXTERNAL_BACKUP_TIMEOUT_MS = 15_000;

/**
 * Runs the configured off-machine copy after the Z transaction commits. The
 * close must still succeed when the USB/NAS is missing; the response reports
 * the copy status so the cashier sees the failure instead of a silent log.
 */
async function runZExternalBackup(db: any): Promise<{
  status: 'OK' | 'FAILED' | 'DISABLED';
  filename?: string;
}> {
  const autoBackupRow: any = db.prepare("SELECT value FROM settings WHERE key = 'auto_backup_on_z_report'").get();
  const externalPathRow: any = db.prepare("SELECT value FROM settings WHERE key = 'external_backup_path'").get();
  const target = String(externalPathRow?.value || '').trim();
  if (autoBackupRow?.value !== '1' || !target) return { status: 'DISABLED' };

  let timer: NodeJS.Timeout | undefined;
  try {
    const result = await Promise.race([
      backupService.createExternalBackup(target).then(meta => ({ kind: 'OK' as const, meta })),
      new Promise<{ kind: 'TIMEOUT' }>(resolve => {
        timer = setTimeout(() => resolve({ kind: 'TIMEOUT' }), EXTERNAL_BACKUP_TIMEOUT_MS);
      })
    ]);
    if (result.kind === 'OK') return { status: 'OK', filename: result.meta.filename };
    console.warn('[Z-Report Auto Backup] External backup timed out.');
    return { status: 'FAILED' };
  } catch (err) {
    console.warn(
      '[Z-Report Auto Backup] External backup failed:',
      err instanceof Error ? err.message : err
    );
    return { status: 'FAILED' };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// POST /api/register/close - close register session with counted cash audit
registerRouter.post('/close', (req: Request, res: Response) => {
  void (async () => {
  const { notes = '' } = req.body;
  const session_id = req.body.session_id || req.body.sessionId;
  const counted_cash = req.body.counted_cash !== undefined
    ? req.body.counted_cash
    : req.body.closing_cash_counted;

  if (!session_id || counted_cash === undefined || counted_cash === null) {
    res.status(400).json({ error: 'session_id et counted_cash sont requis.' });
    return;
  }

  const db = getDb();
  try {
    const result = closeRegisterSession(db, {
      sessionId: String(session_id),
      countedCash: counted_cash,
      notes: String(notes || ''),
      actor: actorFromContext(req.auth)
    });

    const externalBackup = await runZExternalBackup(db);

    res.json({
      ...result.session,
      movements: result.movements,
      audit_breakdown: result.audit_breakdown,
      tax_summary: result.tax_summary,
      external_backup: externalBackup,
      payments: result.payments
    });
  } catch (err) {
    if (err instanceof RegisterCloseError) {
      res.status(err.status).json({
        error: err.message,
        ...(err.code ? { code: err.code } : {})
      });
      return;
    }
    throw err;
  }
  })().catch(err => {
    console.error('[register:close] Unexpected error:', err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Erreur interne lors de la clôture de la session de caisse.' });
    }
  });
});

// GET /api/register/sessions - list all register sessions history
registerRouter.get('/sessions', (req: Request, res: Response) => {
  const db = getDb();
  const sessions: any[] = db.prepare(`
    SELECT rs.*,
      (SELECT COUNT(*) FROM register_cash_movements rcm WHERE rcm.session_id = rs.id) as movement_count,
      (SELECT COUNT(*) FROM sales s WHERE s.session_id = rs.id) as sale_count,
      (SELECT COALESCE(SUM(total_ttc), 0) FROM sales s WHERE s.session_id = rs.id) as sales_total
    FROM register_sessions rs
    ORDER BY rs.opened_at DESC
  `).all();

  res.json(sessions.map(redactSessionRow));
});

// GET /api/register/sessions/:id & /session/:id - get session details with movements and live cash breakdown
const handleGetSessionById = (req: Request, res: Response) => {
  const db = getDb();
  const session: any = db.prepare('SELECT * FROM register_sessions WHERE id = ?').get(req.params.id);

  if (!session) {
    res.status(404).json({ error: 'Session introuvable' });
    return;
  }

  const cashBreakdown = redactExpectedCash(calculateSessionExpectedCash(db, session.id), session.status);

  const movements = session.status === 'OPEN'
    ? []
    : db.prepare(`
        SELECT * FROM register_cash_movements WHERE session_id = ? ORDER BY date ASC
      `).all(req.params.id);

  const rawSales = db.prepare(`
    SELECT id, receipt_number, date, total_ttc, cash_paid, wallet_paid, credit_amount, change_given, status
    FROM sales
    WHERE session_id = ?
    ORDER BY date DESC
  `).all(req.params.id);

  // A cashier could sum cash_paid/change_given to recover the expected drawer.
  // Hide those fields while the session is open; closed sessions keep them.
  const sales = rawSales.map((sale: any) => {
    if (session.status !== 'OPEN') return sale;
    const { cash_paid, change_given, ...rest } = sale;
    return rest;
  });

  const sessionData = {
    ...redactSessionRow(session),
    ...cashBreakdown,
    closing_cash_counted: session.counted_cash,
    variance: session.difference
  };

  // A closed session keeps its frozen Z figures for a reprint. While the
  // session is open the blind count rule forbids exposing the cash breakdown,
  // so neither payments nor the expected-cash-derived figures are returned.
  const closedExtras = session.status === 'OPEN'
    ? {}
    : {
        tax_summary: calculateSessionTaxSummary(db, session.id),
        payments: calculateSessionReportX(db, session.id).payments
      };

  res.json({
    ...sessionData,
    ...closedExtras,
    session: sessionData,
    live_cash_breakdown: cashBreakdown,
    movements,
    sales
  });
};

registerRouter.get('/sessions/:id', handleGetSessionById);
registerRouter.get('/session/:id', handleGetSessionById);

// GET /api/register/sessions/:id/report-x - interim read-only audit snapshot (Rapport X)
registerRouter.get('/sessions/:id/report-x', (req: Request, res: Response) => {
  const db = getDb();
  try {
    const reportX = calculateSessionReportX(db, req.params.id);
    if (reportX.status === 'OPEN') {
      // Interim X: keep the non-cash tender breakdown, but hide every cash
      // component and the expected drawer so the blind count cannot be
      // bypassed. `payments.cash_paid` and `cashiers[].cash_paid` are the
      // aggregated cash-sales total; omitting them is not enough because the
      // report also exposes the per-mode and per-cashier breakdown.
      reportX.cash_breakdown = redactExpectedCash(
        reportX.cash_breakdown as any,
        reportX.status
      ) as any;
      delete (reportX.payments as any).cash_paid;
      delete (reportX.payments as any).cash_rounding_total;
      reportX.cashiers = reportX.cashiers.map((cashier) => {
        const { cash_paid: _cashPaid, ...rest } = cashier as any;
        return rest;
      });
      reportX.movements = [];
      reportX.blind = true;
    }
    res.json(reportX);
  } catch (err: any) {
    res.status(404).json({ error: err.message || 'Session introuvable' });
  }
});


import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { getDb, isUniqueViolation } from '../db/index.js';
import { round3 } from '../utils/money.js';
import { calculateSessionExpectedCash, calculateSessionReportX } from '../services/registerService.js';
import { businessDateKey, isOnOrAfterBusinessDay } from '../utils/businessDate.js';
import { beginIdempotentRequest } from '../utils/idempotency.js';
import { completeRequest } from '../services/idempotencyService.js';
import { requireFinitePositive, requireFiniteNonNegative } from '../utils/validation.js';
import { ensurePeriodOpen, FiscalPeriodError } from '../services/fiscalPeriodService.js';
import { actorFromContext, writeAudit } from '../services/auditLog.js';
import { backupService } from '../services/backupService.js';

export const registerRouter = Router();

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

interface SessionTaxSummary {
  subtotal_ht: number;
  tva_amount: number;
  total_ttc: number;
  rates: Array<{ rate: number; base: number; amount: number }>;
}

function parseTaxComponents(raw: unknown): any[] {
  if (typeof raw !== 'string' || raw.trim() === '') return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Aggregates the frozen tax breakdown of the session's sales and refunds. The
 * Z report must not recompute VAT from a hardcoded rate.
 */
function aggregateSessionTax(db: any, sessionId: string): SessionTaxSummary {
  const sales = db.prepare(`
    SELECT tax_breakdown_json FROM sales
    WHERE session_id = ? AND status != 'CANCELLED'
  `).all(sessionId) as any[];
  const refunds = db.prepare(`
    SELECT tax_breakdown_json FROM refunds
    WHERE session_id = ?
  `).all(sessionId) as any[];

  const rows = new Map<number, { base: number; amount: number }>();
  const add = (components: any[], sign: 1 | -1) => {
    for (const component of components) {
      if (String(component?.kind) !== 'VAT') continue;
      const rate = Number(component.rate);
      if (!Number.isFinite(rate)) continue;
      const row = rows.get(rate) || { base: 0, amount: 0 };
      row.base = round3(row.base + sign * (Number(component.base) || 0));
      row.amount = round3(row.amount + sign * (Number(component.amount) || 0));
      rows.set(rate, row);
    }
  };

  for (const sale of sales) add(parseTaxComponents(sale.tax_breakdown_json), 1);
  for (const refund of refunds) add(parseTaxComponents(refund.tax_breakdown_json), -1);

  const rates = [...rows.entries()]
    .filter(([, row]) => Math.abs(row.base) > 0.0005 || Math.abs(row.amount) > 0.0005)
    .sort(([a], [b]) => a - b)
    .map(([rate, row]) => ({
      rate,
      base: round3(row.base),
      amount: round3(row.amount)
    }));

  return {
    subtotal_ht: round3(rates.reduce((sum, row) => sum + row.base, 0)),
    tva_amount: round3(rates.reduce((sum, row) => sum + row.amount, 0)),
    total_ttc: round3(rates.reduce((sum, row) => sum + row.base + row.amount, 0)),
    rates
  };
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
    res.status(400).json({ error: 'Counter name is required.' });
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
    res.status(400).json({ error: `Counter "${cleanName}" already exists.` });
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
    res.status(404).json({ error: 'Counter not found.' });
    return;
  }

  const sessionRef: any = db.prepare('SELECT COUNT(*) as count FROM register_sessions WHERE counter_name = ?').get(counter.name);
  if (sessionRef && sessionRef.count > 0) {
    db.prepare('UPDATE counters SET is_active = 0 WHERE id = ?').run(req.params.id);
    res.json({ message: `Counter "${counter.name}" deactivated because it has past sessions.`, soft_deleted: true });
    return;
  }

  db.prepare('DELETE FROM counters WHERE id = ?').run(req.params.id);
  res.json({ message: `Counter "${counter.name}" permanently deleted.`, soft_deleted: false });
});

// GET /api/register/current - get currently open session for counter
registerRouter.get('/current', (req: Request, res: Response) => {
  const db = getDb();
  const counterName = String(req.query.counter_name || 'Countertop');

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
    res.status(404).json({ error: 'No active session' });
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
  const { counter_name = 'Countertop', opening_cash = 0, notes = '' } = req.body;
  const db = getDb();

  // Check if counter already has an open session
  const existing: any = db.prepare(`
    SELECT id FROM register_sessions WHERE counter_name = ? AND status = 'OPEN'
  `).get(counter_name);

  if (existing) {
    res.status(400).json({
      error: `Counter "${counter_name}" already has an open session (ID: ${existing.id}). Close it first.`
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
          error: `Counter "${counter_name}" already has an open session (ID: ${clash.id}). Close it first.`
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
  const { session_id, type, amount, reason, date = new Date().toISOString() } = req.body;

  const db = getDb();
  const idem = beginIdempotentRequest(db, req, res, 'CASH_MOVEMENT');
  if (idem.kind === 'REPLAYED') return;
  const requestId = idem.kind === 'CLAIMED' ? idem.requestId : null;

  let movementAmount: number;
  try {
    if (!session_id || !type || amount === undefined || amount === null || amount === '' || !reason) {
      res.status(400).json({ error: 'session_id, type (CASH_IN/CASH_OUT), amount, and reason are required.' });
      return;
    }
    if (type !== 'CASH_IN' && type !== 'CASH_OUT') {
      res.status(400).json({ error: 'type must be CASH_IN or CASH_OUT' });
      return;
    }
    movementAmount = round3(requireFinitePositive(amount, 'montant du mouvement'));
  } catch (err: any) {
    res.status(400).json({ error: err.message });
    return;
  }

  const session: any = db.prepare('SELECT * FROM register_sessions WHERE id = ?').get(session_id);
  if (!session) {
    res.status(404).json({ error: 'Session not found' });
    return;
  }

  if (session.status !== 'OPEN') {
    res.status(400).json({ error: 'Cannot log cash movements on a closed session' });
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

  const movementTx = db.transaction(() => {
    db.prepare(`
      INSERT INTO register_cash_movements (id, session_id, date, type, amount, reason, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, session_id, date, type, movementAmount, reason.trim(), now);

    const created = db.prepare('SELECT * FROM register_cash_movements WHERE id = ?').get(id);
    const updatedCash = redactExpectedCash(calculateSessionExpectedCash(db, session_id), session.status);
    const body = {
      movement: created,
      live_cash_status: updatedCash
    };
    if (requestId) {
      completeRequest(db, requestId, { statusCode: 201, resourceId: id, body });
    }
    return body;
  });

  const movementResult: any = movementTx();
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
    res.status(400).json({ error: 'session_id and counted_cash are required.' });
    return;
  }

  const db = getDb();
  const session: any = db.prepare('SELECT * FROM register_sessions WHERE id = ?').get(session_id);
  if (!session) {
    res.status(404).json({ error: 'Session not found' });
    return;
  }

  if (session.status !== 'OPEN') {
    res.status(400).json({ error: 'Session is already closed' });
    return;
  }

  const countedRaw = Number(counted_cash);
  if (!Number.isFinite(countedRaw) || countedRaw < 0) {
    res.status(400).json({ error: 'counted_cash must be a finite non-negative number' });
    return;
  }
  const counted = round3(countedRaw);
  const now = new Date().toISOString();

  try {
    ensurePeriodOpen(db, session.opened_at);
    ensurePeriodOpen(db, now);
  } catch (err) {
    if (err instanceof FiscalPeriodError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    throw err;
  }

  // Expected cash is computed from the same state the close commits: read,
  // compute and update inside one transaction, with the status as a guard.
  let cashAudit: any = null;
  let closedConcurrently = false;
  const closeTx = db.transaction(() => {
    const current: any = db.prepare('SELECT * FROM register_sessions WHERE id = ?').get(session_id);
    if (!current || current.status !== 'OPEN') {
      closedConcurrently = true;
      return;
    }

    cashAudit = calculateSessionExpectedCash(db, session_id);
    const difference = round3(counted - cashAudit.expected_cash);

    const result = db.prepare(`
      UPDATE register_sessions
      SET closed_at = ?,
          counted_cash = ?,
          expected_cash = ?,
          difference = ?,
          status = 'CLOSED',
          notes = CASE WHEN ? != '' THEN ? ELSE notes END
      WHERE id = ? AND status = 'OPEN'
    `).run(
      now,
      counted,
      cashAudit.expected_cash,
      difference,
      notes,
      notes,
      session_id
    );

    if (result.changes === 0) {
      closedConcurrently = true;
    }
  });
  closeTx();

  if (closedConcurrently || !cashAudit) {
    res.status(400).json({ error: 'Session is already closed' });
    return;
  }

  const closedSession = db.prepare('SELECT * FROM register_sessions WHERE id = ?').get(session_id) as any;
  const movements = db.prepare('SELECT * FROM register_cash_movements WHERE session_id = ? ORDER BY date ASC').all(session_id);

  const paymentsRow: any = db.prepare(`
    SELECT
      COUNT(*) as sales_count,
      COALESCE(SUM(total_ttc), 0) as total_sales_ttc,
      COALESCE(SUM(cash_paid), 0) as total_cash_paid,
      COALESCE(SUM(check_paid), 0) as total_check_paid,
      COALESCE(SUM(traite_paid), 0) as total_traite_paid,
      COALESCE(SUM(transfer_paid), 0) as total_transfer_paid,
      COALESCE(SUM(card_paid), 0) as total_card_paid,
      COALESCE(SUM(wallet_paid), 0) as total_wallet_paid,
      COALESCE(SUM(credit_amount), 0) as total_credit_amount
    FROM sales
    WHERE session_id = ? AND status != 'CANCELLED'
  `).get(session_id);

  writeAudit(db, actorFromContext(req.auth), {
    action: 'REGISTER_SESSION_CLOSED',
    entity_type: 'REGISTER_SESSION',
    entity_id: String(session_id),
    after: {
      session_number: closedSession.session_number,
      counted_cash: closedSession.counted_cash,
      expected_cash: closedSession.expected_cash,
      difference: closedSession.difference,
      status: 'CLOSED'
    }
  });

  const externalBackup = await runZExternalBackup(db);

  res.json({
    ...closedSession,
    movements,
    audit_breakdown: cashAudit,
    tax_summary: aggregateSessionTax(db, session_id),
    external_backup: externalBackup,
    payments: {
      total_sales_ttc: round3(Number(paymentsRow?.total_sales_ttc) || 0),
      cash_paid: round3(Number(paymentsRow?.total_cash_paid) || 0),
      check_paid: round3(Number(paymentsRow?.total_check_paid) || 0),
      traite_paid: round3(Number(paymentsRow?.total_traite_paid) || 0),
      transfer_paid: round3(Number(paymentsRow?.total_transfer_paid) || 0),
      card_paid: round3(Number(paymentsRow?.total_card_paid) || 0),
      wallet_paid: round3(Number(paymentsRow?.total_wallet_paid) || 0),
      credit_amount: round3(Number(paymentsRow?.total_credit_amount) || 0),
      sales_count: Number(paymentsRow?.sales_count) || 0
    }
  });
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
    res.status(404).json({ error: 'Session not found' });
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

  res.json({
    ...sessionData,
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
      // Interim X: keep the non-cash tender breakdown, but hide the cash
      // components and expected drawer so the blind count cannot be bypassed.
      reportX.cash_breakdown = redactExpectedCash(
        reportX.cash_breakdown as any,
        reportX.status
      ) as any;
      reportX.movements = [];
      reportX.blind = true;
    }
    res.json(reportX);
  } catch (err: any) {
    res.status(404).json({ error: err.message || 'Session not found' });
  }
});


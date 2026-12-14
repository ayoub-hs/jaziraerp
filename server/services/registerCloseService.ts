import { round3 } from '../utils/money.js';
import { calculateSessionExpectedCash } from './registerService.js';
import { calculateSessionTaxSummary } from './sessionTaxService.js';
import { ensurePeriodOpen, FiscalPeriodError } from './fiscalPeriodService.js';
import { writeAudit, type AuditActor } from './auditLog.js';

export class RegisterCloseError extends Error {
  status: number;
  code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'RegisterCloseError';
    this.status = status;
    this.code = code;
  }
}

export interface RegisterCloseInput {
  sessionId: string;
  countedCash: number | string;
  notes?: string;
  /** Close timestamp; defaults to now. Offline close sends its local time. */
  date?: string;
  actor?: AuditActor;
  /** SYNC only: accept a close whose month was locked while offline. */
  allowLateClose?: boolean;
}

export interface RegisterCloseResult {
  session: any;
  movements: any[];
  audit_breakdown: any;
  tax_summary: ReturnType<typeof calculateSessionTaxSummary>;
  payments: {
    total_sales_ttc: number;
    timbre_total: number;
    vat_retention_total: number;
    cash_paid: number;
    cash_rounding_total: number;
    check_paid: number;
    traite_paid: number;
    transfer_paid: number;
    card_paid: number;
    wallet_paid: number;
    credit_amount: number;
    sales_count: number;
  };
}

/**
 * Closes an OPEN register session and returns the Z data. Used by the online
 * close route and by the offline sync replay; both share the same status guard,
 * period checks, expected-cash formula and frozen tax summary.
 */
export function closeRegisterSession(db: any, input: RegisterCloseInput): RegisterCloseResult {
  const sessionId = String(input.sessionId || '').trim();
  if (!sessionId) {
    throw new RegisterCloseError(400, 'session_id est obligatoire.');
  }

  const session: any = db.prepare('SELECT * FROM register_sessions WHERE id = ?').get(sessionId);
  if (!session) {
    throw new RegisterCloseError(404, 'Session introuvable');
  }
  if (session.status !== 'OPEN') {
    throw new RegisterCloseError(400, 'La session est déjà clôturée', 'ALREADY_CLOSED');
  }

  const countedRaw = Number(input.countedCash);
  if (!Number.isFinite(countedRaw) || countedRaw < 0) {
    throw new RegisterCloseError(400, 'counted_cash doit être un nombre fini positif ou nul');
  }
  const counted = round3(countedRaw);
  const closeDate = input.date ? new Date(input.date) : new Date();
  if (Number.isNaN(closeDate.getTime())) {
    throw new RegisterCloseError(400, 'Date de clôture invalide.');
  }
  const closeIso = closeDate.toISOString();
  const notes = input.notes ? String(input.notes) : '';

  let lateClosePeriod: string | null = null;
  try {
    ensurePeriodOpen(db, session.opened_at);
    ensurePeriodOpen(db, closeIso);
  } catch (err) {
    if (err instanceof FiscalPeriodError) {
      if (!input.allowLateClose) {
        throw new RegisterCloseError(err.status, err.message, err.code);
      }
      lateClosePeriod = err.periodKey;
    } else {
      throw err;
    }
  }

  let cashAudit: any = null;
  let closedSession: any = null;
  const closeTx = db.transaction(() => {
    const current: any = db.prepare('SELECT * FROM register_sessions WHERE id = ?').get(sessionId);
    if (!current || current.status !== 'OPEN') {
      throw new RegisterCloseError(400, 'La session est déjà clôturée', 'ALREADY_CLOSED');
    }
    cashAudit = calculateSessionExpectedCash(db, sessionId);
    const difference = round3(counted - cashAudit.expected_cash);
    const result = db.prepare(`
      UPDATE register_sessions
      SET closed_at = ?,
          counted_cash = ?,
          expected_cash = ?,
          difference = ?,
          late_close = ?,
          status = 'CLOSED',
          notes = CASE WHEN ? != '' THEN ? ELSE notes END
      WHERE id = ? AND status = 'OPEN'
    `).run(
      closeIso,
      counted,
      cashAudit.expected_cash,
      difference,
      lateClosePeriod ? 1 : 0,
      notes,
      notes,
      sessionId
    );
    if (result.changes === 0) {
      throw new RegisterCloseError(400, 'La session est déjà clôturée', 'ALREADY_CLOSED');
    }

    // T36: the close audits commit with the session update. A failed audit
    // write rolls the whole close back and the session stays OPEN.
    closedSession = db.prepare('SELECT * FROM register_sessions WHERE id = ?').get(sessionId);
    writeAudit(db, input.actor ?? { cashier_name: 'Système', role: 'SYSTEM' }, {
      action: 'REGISTER_SESSION_CLOSED',
      entity_type: 'REGISTER_SESSION',
      entity_id: sessionId,
      after: {
        session_number: closedSession.session_number,
        counted_cash: closedSession.counted_cash,
        expected_cash: closedSession.expected_cash,
        difference: closedSession.difference,
        status: 'CLOSED'
      }
    });
    if (lateClosePeriod) {
      writeAudit(db, input.actor ?? { cashier_name: 'Système', role: 'SYSTEM' }, {
        action: 'REGISTER_SESSION_CLOSED_LATE',
        entity_type: 'REGISTER_SESSION',
        entity_id: sessionId,
        metadata: {
          session_number: closedSession.session_number,
          period: lateClosePeriod,
          opened_at: closedSession.opened_at,
          closed_at: closedSession.closed_at
        }
      });
    }
  });
  closeTx();

  const movements = db.prepare('SELECT * FROM register_cash_movements WHERE session_id = ? ORDER BY date ASC').all(sessionId);
  const paymentsRow: any = db.prepare(`
    SELECT
      COUNT(*) as sales_count,
      COALESCE(SUM(total_ttc), 0) as total_sales_ttc,
      COALESCE(SUM(timbre_amount), 0) as timbre_total,
      COALESCE(SUM(vat_retention_paid), 0) as vat_retention_total,
      COALESCE(SUM(cash_paid - cash_rounding_amount), 0) as total_cash_paid,
      COALESCE(SUM(cash_rounding_amount), 0) as total_cash_rounding,
      COALESCE(SUM(check_paid), 0) as total_check_paid,
      COALESCE(SUM(traite_paid), 0) as total_traite_paid,
      COALESCE(SUM(transfer_paid), 0) as total_transfer_paid,
      COALESCE(SUM(card_paid), 0) as total_card_paid,
      COALESCE(SUM(wallet_paid), 0) as total_wallet_paid,
      COALESCE(SUM(credit_amount), 0) as total_credit_amount
    FROM sales
    WHERE session_id = ? AND status != 'CANCELLED'
  `).get(sessionId);

  return {
    session: closedSession,
    movements,
    audit_breakdown: cashAudit,
    tax_summary: calculateSessionTaxSummary(db, sessionId),
    payments: {
      total_sales_ttc: round3(Number(paymentsRow?.total_sales_ttc) || 0),
      timbre_total: round3(Number(paymentsRow?.timbre_total) || 0),
      vat_retention_total: round3(Number(paymentsRow?.vat_retention_total) || 0),
      cash_paid: round3(Number(paymentsRow?.total_cash_paid) || 0),
      cash_rounding_total: round3(Number(paymentsRow?.total_cash_rounding) || 0),
      check_paid: round3(Number(paymentsRow?.total_check_paid) || 0),
      traite_paid: round3(Number(paymentsRow?.total_traite_paid) || 0),
      transfer_paid: round3(Number(paymentsRow?.total_transfer_paid) || 0),
      card_paid: round3(Number(paymentsRow?.total_card_paid) || 0),
      wallet_paid: round3(Number(paymentsRow?.total_wallet_paid) || 0),
      credit_amount: round3(Number(paymentsRow?.total_credit_amount) || 0),
      sales_count: Number(paymentsRow?.sales_count) || 0
    }
  };
}

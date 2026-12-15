import { round3, addMoney, subtractMoney } from '../utils/money.js';
import { parseCashOutThreshold } from '../../shared/cashOutApproval.js';

export interface SessionCashBreakdown {
  session_id: string;
  opening_cash: number;
  cash_sales: number;
  cash_refunds: number;
  net_sales_cash: number;
  cash_in: number;
  cash_out: number;
  expected_cash: number;
}

/**
 * Calculates expected cash for a register session.
 * Formula: Opening + Cash from Sales (including cash split portions minus change given)
 *         - Cash Refunds + Cash In - Cash Out
 * Note: Customer wallet top-ups are explicitly excluded from register cash tracking per spec.
 */
export function calculateSessionExpectedCash(db: any, sessionId: string): SessionCashBreakdown {
  const session: any = db.prepare('SELECT * FROM register_sessions WHERE id = ?').get(sessionId);
  if (!session) {
    throw new Error(`Session de caisse introuvable : ${sessionId}`);
  }

  const openingCash = round3(session.opening_cash || 0);

  // 1. Cash received from sales (cash_paid is net applied cash; subtract the
  // internal cash-change rounding so the drawer reconciles).
  const salesCashRow: any = db.prepare(`
    SELECT COALESCE(SUM(cash_paid - cash_rounding_amount), 0) as total_cash_sales
    FROM sales
    WHERE session_id = ?
  `).get(sessionId);
  const cashSales = round3(salesCashRow?.total_cash_sales || 0);
  // 2. Cash paid out in refunds processed during this session
  const refundsCashRow: any = db.prepare(`
    SELECT COALESCE(SUM(cash_refunded), 0) as total_cash_refunds
    FROM refunds
    WHERE session_id = ?
  `).get(sessionId);
  const cashRefunds = round3(refundsCashRow?.total_cash_refunds || 0);

  const netSalesCash = subtractMoney(cashSales, cashRefunds);

  // 3. Cash In movements
  const cashInRow: any = db.prepare(`
    SELECT COALESCE(SUM(amount), 0) as total_cash_in
    FROM register_cash_movements
    WHERE session_id = ? AND type = 'CASH_IN'
  `).get(sessionId);
  const cashIn = round3(cashInRow?.total_cash_in || 0);

  // 4. Cash Out movements
  const cashOutRow: any = db.prepare(`
    SELECT COALESCE(SUM(amount), 0) as total_cash_out
    FROM register_cash_movements
    WHERE session_id = ? AND type = 'CASH_OUT'
  `).get(sessionId);
  const cashOut = round3(cashOutRow?.total_cash_out || 0);

  // Expected cash = Opening + Net Sales Cash + Cash In - Cash Out
  const expectedCash = round3(openingCash + netSalesCash + cashIn - cashOut);

  return {
    session_id: sessionId,
    opening_cash: openingCash,
    cash_sales: cashSales,
    cash_refunds: cashRefunds,
    net_sales_cash: netSalesCash,
    cash_in: cashIn,
    cash_out: cashOut,
    expected_cash: expectedCash
  };
}

export interface SessionReportX {
  session_id: string;
  session_number: string;
  counter_name: string;
  opened_at: string;
  status: string;
  blind?: boolean;
  cash_breakdown: SessionCashBreakdown;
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
  cashiers: Array<{
    cashier_name: string;
    sales_count: number;
    total_sales: number;
    cash_paid: number;
  }>;
  movements: any[];
  printed_at: string;
}

export function calculateSessionReportX(db: any, sessionId: string): SessionReportX {
  const session: any = db.prepare('SELECT * FROM register_sessions WHERE id = ?').get(sessionId);
  if (!session) {
    throw new Error(`Session de caisse introuvable : ${sessionId}`);
  }

  const cashBreakdown = calculateSessionExpectedCash(db, sessionId);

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

  const cashiersRows: any[] = db.prepare(`
    SELECT
      COALESCE(cashier_name, 'Non assigné') as cashier_name,
      COUNT(*) as sales_count,
      COALESCE(SUM(total_ttc), 0) as total_sales,
      COALESCE(SUM(cash_paid - cash_rounding_amount), 0) as cash_paid
    FROM sales
    WHERE session_id = ? AND status != 'CANCELLED'
    GROUP BY cashier_name
    ORDER BY total_sales DESC
  `).all(sessionId);

  const movements: any[] = db.prepare(`
    SELECT * FROM register_cash_movements
    WHERE session_id = ?
    ORDER BY date ASC
  `).all(sessionId);

  return {
    session_id: sessionId,
    session_number: session.session_number,
    counter_name: session.counter_name,
    opened_at: session.opened_at,
    status: session.status,
    cash_breakdown: cashBreakdown,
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
    },
    cashiers: cashiersRows.map(r => ({
      cashier_name: r.cashier_name,
      sales_count: Number(r.sales_count),
      total_sales: round3(Number(r.total_sales)),
      cash_paid: round3(Number(r.cash_paid))
    })),
    movements,
    printed_at: new Date().toISOString()
  };
}

/** T4/D3: cash-out approval threshold from settings (default 100.000 DT). */
export function getCashOutThreshold(db: any): number {
  const row: any = db.prepare("SELECT value FROM settings WHERE key = 'cash_out_approval_threshold'").get();
  return parseCashOutThreshold(row?.value);
}

/**
 * Sum of this cashier's earlier cash-outs in the session that no grant has
 * covered. Approved movements carry approval_grant_id and stop counting, so
 * splitting one large payout into small ones cannot stay under the threshold.
 */
export function sumUnapprovedCashOuts(db: any, sessionId: string, cashierId: string): number {
  const row: any = db.prepare(`
    SELECT COALESCE(SUM(amount), 0) AS total
    FROM register_cash_movements
    WHERE session_id = ? AND type = 'CASH_OUT' AND cashier_id = ? AND approval_grant_id IS NULL
  `).get(sessionId, cashierId);
  return round3(Number(row?.total || 0));
}

export function cashOutNeedsApproval(
  db: any,
  input: { sessionId: string; cashierId: string; amount: number }
): { needed: boolean; threshold: number; cumulativeUnapproved: number } {
  const threshold = getCashOutThreshold(db);
  const cumulativeUnapproved = sumUnapprovedCashOuts(db, input.sessionId, input.cashierId);
  return {
    needed: round3(cumulativeUnapproved + round3(input.amount)) > threshold,
    threshold,
    cumulativeUnapproved
  };
}

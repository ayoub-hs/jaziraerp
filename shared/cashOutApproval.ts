/**
 * Binds a CASH_OUT approval grant to one exact movement attempt (T4).
 * The server returns this string in its APPROVAL_REQUIRED response; the POS
 * hands it verbatim to the manager approval call, so both sides agree without
 * duplicating the format. Amount is rendered at millime precision.
 */
export interface CashOutEntityInput {
  sessionId: string;
  cashierId?: string | null;
  type: string;
  amount: number;
  requestId?: string | null;
}

export function cashOutEntityHash(input: CashOutEntityInput): string {
  return [
    'cash-out',
    input.sessionId,
    input.cashierId || '',
    input.type,
    Number(input.amount || 0).toFixed(3),
    input.requestId || ''
  ].join(':');
}

/** cash_out_approval_threshold setting: default 100.000 DT (owner decision D3). */
export function parseCashOutThreshold(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return 100;
  return Math.round(parsed * 1000) / 1000;
}

/**
 * Binds a WALLET_TOPUP approval grant to one exact top-up attempt (T6).
 * The server returns this string in its APPROVAL_REQUIRED response; the
 * caller hands it verbatim to the manager approval call.
 */
export interface WalletTopupEntityInput {
  customerId: string;
  amount: number;
  method: string;
  reference: string;
  requestId?: string | null;
}

export function walletTopupEntityHash(input: WalletTopupEntityInput): string {
  return [
    'wallet-topup',
    input.customerId,
    Number(input.amount || 0).toFixed(3),
    input.method,
    input.reference,
    input.requestId || ''
  ].join(':');
}

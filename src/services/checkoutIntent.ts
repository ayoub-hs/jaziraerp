import {
  clientDb,
  type CheckoutIntentStatus,
  type LocalCheckoutIntent
} from '../db/clientDb.js';
import type { SkuCartLine } from '../components/pos-v2/posTypes.js';
import { roundMoney } from '../utils/formatters.js';

export const CHECKOUT_INTENT_UNKNOWN_MESSAGE =
  'Statut inconnu — vérifier avant de recommencer.';

/**
 * Stable cart fingerprint for one checkout attempt. It is informational (the
 * server binds the grant to the client request id); no secret data is hashed.
 */
export function cartFingerprint(cart: SkuCartLine[], saleDiscount: number): string {
  const rows = (Array.isArray(cart) ? cart : [])
    .map(line => [
      line.is_quick_add ? 'Q' : line.sku?.id || '',
      line.is_quick_add ? line.quick_add_name || '' : line.uom?.id || '',
      Number(line.quantity) || 0,
      Number(line.unit_price) || 0,
      Number(line.discount_amount) || 0,
      line.stock_origin || ''
    ].join(':'))
    .sort();
  const source = `${roundMoney(Number(saleDiscount) || 0)}|${rows.join('|')}`;
  let hash = 2166136261;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export interface SaveCheckoutIntentInput {
  clientRequestId: string;
  deviceId: string;
  receiptNumber: string;
  documentType: 'TICKET' | 'FACTURE';
  cart: SkuCartLine[];
  saleDiscount: number;
  totalDue: number;
}

export async function saveCheckoutIntent(input: SaveCheckoutIntentInput): Promise<LocalCheckoutIntent> {
  const now = new Date().toISOString();
  const intent: LocalCheckoutIntent = {
    client_request_id: input.clientRequestId,
    device_id: input.deviceId,
    receipt_number: input.receiptNumber,
    document_type: input.documentType,
    cart_hash: cartFingerprint(input.cart, input.saleDiscount),
    total_due: roundMoney(input.totalDue),
    status: 'IN_FLIGHT',
    server_sale_id: null,
    created_at: now,
    updated_at: now
  };
  await clientDb.checkout_intent.put(intent);
  return intent;
}

export async function getCheckoutIntent(clientRequestId: string): Promise<LocalCheckoutIntent | null> {
  try {
    return (await clientDb.checkout_intent.get(clientRequestId)) || null;
  } catch {
    return null;
  }
}

export async function getOpenCheckoutIntent(deviceId: string): Promise<LocalCheckoutIntent | null> {
  try {
    const rows = await clientDb.checkout_intent.toArray();
    const open = rows
      .filter(row => row.device_id === deviceId && (row.status === 'IN_FLIGHT' || row.status === 'UNKNOWN'))
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    return open[0] || null;
  } catch {
    return null;
  }
}

export async function markCheckoutIntent(
  clientRequestId: string,
  status: CheckoutIntentStatus,
  serverSaleId?: string | null
): Promise<void> {
  try {
    const existing = await clientDb.checkout_intent.get(clientRequestId);
    if (!existing) return;
    await clientDb.checkout_intent.put({
      ...existing,
      status,
      server_sale_id: serverSaleId ?? existing.server_sale_id ?? null,
      updated_at: new Date().toISOString()
    });
  } catch {
    // The sale must not fail because local intent bookkeeping failed.
  }
}

export async function clearCheckoutIntent(clientRequestId: string): Promise<void> {
  try {
    await clientDb.checkout_intent.delete(clientRequestId);
  } catch {
    // Ignore local storage failures.
  }
}

/** True when the outbox already holds the completed TICKET for this intent. */
export async function isCheckoutIntentQueued(clientRequestId: string): Promise<boolean> {
  try {
    const rows = await clientDb.pending_sync_queue.toArray();
    return rows.some(row =>
      row.action_type === 'SALE'
      && String(row.payload?.client_request_id || '') === clientRequestId
    );
  } catch {
    return false;
  }
}

/**
 * Read-only reconciliation. Returns the committed sale row or null when the
 * server has no sale for this intent yet.
 */
export async function resolveCheckoutSale(
  clientRequestId: string,
  deviceId: string
): Promise<any | null> {
  let res: Response;
  try {
    const params = new URLSearchParams({ client_request_id: clientRequestId });
    if (deviceId) params.set('device_id', deviceId);
    res = await fetch(`/api/sales/resolve?${params.toString()}`);
  } catch {
    throw new Error('Vérification impossible : serveur injoignable.');
  }
  if (res.status === 404) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Vérification de la vente impossible.');
  }
  return data?.sale || data || null;
}

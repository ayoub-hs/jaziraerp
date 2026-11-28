import {
  clientDb,
  type CheckoutIntentStatus,
  type LocalCheckoutIntent,
  type PendingSyncItem
} from '../db/clientDb.js';
import type { SkuCartLine } from '../components/pos-v2/posTypes.js';
import { roundMoney } from '../utils/formatters.js';
import {
  broadcastLocalSaleSeq,
  bumpLocalSaleSeq
} from './syncMeta.js';

export const CHECKOUT_INTENT_UNKNOWN_MESSAGE =
  'Statut inconnu — vérifier avant de recommencer.';

/** An IN_FLIGHT attempt older than this is treated as UNKNOWN (lost response). */
export const IN_FLIGHT_STALE_MS = 30_000;
/** A 404 before this age keeps blocking and retries; after it, the SKUs stay stuck. */
export const UNKNOWN_TIMEOUT_MS = 60_000;
/** Minimum spacing between resolution calls for one intent. */
export const WATCHDOG_RETRY_MS = 5_000;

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

/**
 * SKUs this attempt may still change. A stuck/unknown attempt keeps its local
 * stock instead of accepting a server snapshot that predates the sale.
 */
export function stockItemsOfCart(cart: SkuCartLine[]): LocalCheckoutIntent['stock_items'] {
  const bySku = new Map<string, LocalCheckoutIntent['stock_items'][number]>();
  for (const line of Array.isArray(cart) ? cart : []) {
    if (line.is_quick_add) continue;
    const skuId = String(line.sku?.id || '');
    if (!skuId) continue;
    const qty = roundMoney(Number(line.qty_base) || 0);
    if (!(qty > 0)) continue;
    const existing = bySku.get(skuId);
    if (existing) {
      existing.qty_base = roundMoney(existing.qty_base + qty);
    } else {
      bySku.set(skuId, {
        sku_id: skuId,
        qty_base: qty,
        stock_origin: line.stock_origin === 'INVOICE' ? 'INVOICE' : 'NO_INVOICE'
      });
    }
  }
  return [...bySku.values()];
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

/**
 * Persists the intent and bumps `local_sale_seq` in one IndexedDB transaction.
 * The bump marks every snapshot already in flight as stock-stale.
 */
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
    stock_items: stockItemsOfCart(input.cart),
    created_at: now,
    updated_at: now
  };
  let seq = 0;
  const write = async () => {
    await clientDb.checkout_intent.put(intent);
    seq = await bumpLocalSaleSeq();
  };
  if (typeof indexedDB === 'undefined') {
    await write();
  } else {
    await clientDb.transaction('rw', clientDb.checkout_intent, clientDb.sync_meta, write);
  }
  broadcastLocalSaleSeq(seq);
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
  serverSaleId?: string | null,
  patch: Partial<Pick<LocalCheckoutIntent, 'not_found_after_timeout' | 'last_resolve_at'>> = {}
): Promise<void> {
  try {
    const existing = await clientDb.checkout_intent.get(clientRequestId);
    if (!existing) return;
    await clientDb.checkout_intent.put({
      ...existing,
      ...patch,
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

/**
 * Closes an intent whose sale the server confirmed but whose response never
 * reached the device. There is no local patch (the next snapshot carries the
 * committed stock), but the sequence bump invalidates in-flight snapshots.
 * Bump + mark + clear commit atomically before the broadcast.
 */
export async function completeResolvedCheckoutIntent(
  clientRequestId: string,
  serverSaleId?: string | null
): Promise<number> {
  const now = new Date().toISOString();
  let seq = 0;
  const write = async () => {
    seq = await bumpLocalSaleSeq();
    const existing = await clientDb.checkout_intent.get(clientRequestId);
    if (existing) {
      await clientDb.checkout_intent.put({
        ...existing,
        status: 'COMPLETED',
        server_sale_id: serverSaleId ?? existing.server_sale_id ?? null,
        updated_at: now
      });
      await clientDb.checkout_intent.delete(clientRequestId);
    }
  };
  try {
    if (typeof indexedDB === 'undefined') {
      await write();
    } else {
      await clientDb.transaction('rw', clientDb.checkout_intent, clientDb.sync_meta, write);
    }
  } catch {
    // Recovery must not crash the POS if local bookkeeping fails.
  }
  broadcastLocalSaleSeq(seq);
  return seq;
}

export type BlockingIntent = Pick<LocalCheckoutIntent, 'status' | 'not_found_after_timeout'>;

/**
 * IN_FLIGHT always blocks a stock apply. UNKNOWN blocks only until the 60 s
 * timeout proves the server has no such sale; then its SKUs stay stuck locally.
 */
export function isBlockingCheckoutIntent(intent: BlockingIntent): boolean {
  return intent.status === 'IN_FLIGHT'
    || (intent.status === 'UNKNOWN' && intent.not_found_after_timeout !== true);
}

export async function hasBlockingCheckoutIntents(
  rows?: Array<Pick<LocalCheckoutIntent, 'status' | 'not_found_after_timeout'>>
): Promise<boolean> {
  try {
    const intents = rows || await clientDb.checkout_intent.toArray();
    return intents.some(isBlockingCheckoutIntent);
  } catch {
    return false;
  }
}

export interface CheckoutWatchdogOutcome {
  checked: number;
  queued: string[];
  resolved: string[];
  timedOut: string[];
  stillBlocking: number;
}

export interface CheckoutWatchdogOptions {
  now?: number;
  resolve?: (clientRequestId: string, deviceId: string) => Promise<any | null>;
}

/**
 * Resolves lost checkout intents without ever resubmitting a sale.
 *
 * 1. Any intent whose sale is already in the outbox is QUEUED (durable).
 * 2. IN_FLIGHT older than 30 s becomes UNKNOWN and is resolved by request id.
 * 3. Found -> COMPLETED + clear + seq bump (no local patch).
 * 4. 404 before 60 s -> stays UNKNOWN and blocking, retried later.
 * 5. 404 after 60 s -> `not_found_after_timeout`, no longer blocks, its
 *    `stock_items` keep local stock, stays in the cashier recovery list.
 */
export async function runCheckoutIntentWatchdog(
  options: CheckoutWatchdogOptions = {}
): Promise<CheckoutWatchdogOutcome> {
  const outcome: CheckoutWatchdogOutcome = {
    checked: 0,
    queued: [],
    resolved: [],
    timedOut: [],
    stillBlocking: 0
  };
  let intents: LocalCheckoutIntent[] = [];
  try {
    intents = await clientDb.checkout_intent.toArray();
  } catch {
    return outcome;
  }
  if (intents.length === 0) return outcome;

  const now = Number.isFinite(Number(options.now)) ? Number(options.now) : Date.now();
  const resolve = options.resolve || resolveCheckoutSale;

  let queuedRows: PendingSyncItem[] = [];
  try {
    queuedRows = await clientDb.pending_sync_queue.toArray();
  } catch {
    queuedRows = [];
  }
  const queuedRequestIds = new Set(
    queuedRows
      .filter(row => row.action_type === 'SALE')
      .map(row => String(row.payload?.client_request_id || ''))
  );

  for (const intent of intents) {
    if (intent.status !== 'IN_FLIGHT' && intent.status !== 'UNKNOWN') continue;
    outcome.checked += 1;

    if (queuedRequestIds.has(intent.client_request_id)) {
      await markCheckoutIntent(intent.client_request_id, 'QUEUED', intent.server_sale_id ?? null);
      await clearCheckoutIntent(intent.client_request_id);
      outcome.queued.push(intent.client_request_id);
      continue;
    }

    // Already proven absent after the timeout: keep it in the recovery list,
    // stop blocking the catalogue, and never auto-resubmit.
    if (intent.status === 'UNKNOWN' && intent.not_found_after_timeout) {
      continue;
    }

    const created = Date.parse(String(intent.created_at || ''));
    const age = Number.isFinite(created) ? Math.max(0, now - created) : UNKNOWN_TIMEOUT_MS;
    if (intent.status === 'IN_FLIGHT' && age < IN_FLIGHT_STALE_MS) {
      outcome.stillBlocking += 1;
      continue;
    }

    const lastResolve = Date.parse(String(intent.last_resolve_at || ''));
    if (Number.isFinite(lastResolve) && now - lastResolve < WATCHDOG_RETRY_MS) {
      outcome.stillBlocking += 1;
      continue;
    }

    const stamp = new Date(now).toISOString();
    await markCheckoutIntent(intent.client_request_id, 'UNKNOWN', intent.server_sale_id ?? null, {
      last_resolve_at: stamp
    });

    let sale: any | null = null;
    try {
      sale = await resolve(intent.client_request_id, intent.device_id);
    } catch {
      // Network/5xx: keep blocking and retry on the next tick.
      outcome.stillBlocking += 1;
      continue;
    }

    if (sale) {
      await completeResolvedCheckoutIntent(
        intent.client_request_id,
        sale.id || sale.sale_id || intent.server_sale_id || null
      );
      outcome.resolved.push(intent.client_request_id);
      continue;
    }

    if (age >= UNKNOWN_TIMEOUT_MS) {
      await markCheckoutIntent(intent.client_request_id, 'UNKNOWN', intent.server_sale_id ?? null, {
        not_found_after_timeout: true,
        last_resolve_at: stamp
      });
      outcome.timedOut.push(intent.client_request_id);
    } else {
      outcome.stillBlocking += 1;
    }
  }

  return outcome;
}

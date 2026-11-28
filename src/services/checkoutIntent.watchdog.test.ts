import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { clientDb, type LocalCheckoutIntent } from '../db/clientDb.js';
import {
  hasBlockingCheckoutIntents,
  isBlockingCheckoutIntent,
  runCheckoutIntentWatchdog
} from './checkoutIntent.js';

function intent(overrides: Partial<LocalCheckoutIntent> = {}): LocalCheckoutIntent {
  const createdAt = overrides.created_at || '2026-11-28T10:00:00.000Z';
  return {
    client_request_id: 'req-1',
    device_id: 'DEV-1',
    receipt_number: 'REC-DEV-1-0001',
    document_type: 'TICKET',
    cart_hash: 'hash',
    total_due: 10,
    status: 'UNKNOWN',
    server_sale_id: null,
    stock_items: [{ sku_id: 'sku-1', qty_base: 1, stock_origin: 'NO_INVOICE' }],
    created_at: createdAt,
    updated_at: createdAt,
    ...overrides
  };
}

function installIntentStore(rows: LocalCheckoutIntent[]): Map<string, LocalCheckoutIntent> {
  const store = new Map(rows.map(row => [row.client_request_id, { ...row }]));
  vi.spyOn(clientDb.checkout_intent, 'toArray').mockImplementation((async () => [...store.values()]) as any);
  vi.spyOn(clientDb.checkout_intent, 'get').mockImplementation((async (id: string) => store.get(id)) as any);
  vi.spyOn(clientDb.checkout_intent, 'put').mockImplementation((async (row: LocalCheckoutIntent) => {
    store.set(row.client_request_id, { ...row });
    return row.client_request_id;
  }) as any);
  vi.spyOn(clientDb.checkout_intent, 'delete').mockImplementation((async (id: string) => {
    store.delete(id);
  }) as any);
  return store;
}

const AT_70S = Date.parse('2026-11-28T10:01:10.000Z');

describe('checkout intent watchdog', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(clientDb.pending_sync_queue, 'toArray').mockResolvedValue([] as any);
    vi.spyOn(clientDb.sync_meta, 'get').mockResolvedValue({ key: 'local_sale_seq', value: 4 } as any);
    vi.spyOn(clientDb.sync_meta, 'put').mockResolvedValue('local_sale_seq' as any);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('resolves a crashed IN_FLIGHT intent found on the server and clears it without resubmitting', async () => {
    const store = installIntentStore([intent({ status: 'IN_FLIGHT' })]);
    const resolve = vi.fn(async () => ({ id: 'sale-1', sale_id: 'sale-1' }));
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const outcome = await runCheckoutIntentWatchdog({ now: AT_70S, resolve });

    expect(outcome.resolved).toEqual(['req-1']);
    expect(resolve).toHaveBeenCalledWith('req-1', 'DEV-1');
    expect(store.has('req-1')).toBe(false);
    // No auto-resubmit: only the read-only resolver can have been called.
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('leaves an IN_FLIGHT intent younger than 30 s blocking', async () => {
    installIntentStore([intent({
      status: 'IN_FLIGHT',
      created_at: '2026-11-28T10:01:05.000Z'
    })]);
    const resolve = vi.fn(async () => null);

    const outcome = await runCheckoutIntentWatchdog({ now: AT_70S, resolve });

    expect(resolve).not.toHaveBeenCalled();
    expect(outcome.stillBlocking).toBe(1);
  });

  it('treats a sale already in the outbox as QUEUED and clears the intent', async () => {
    const store = installIntentStore([intent({ status: 'IN_FLIGHT' })]);
    vi.spyOn(clientDb.pending_sync_queue, 'toArray').mockResolvedValue([{
      queue_id: 1,
      temp_client_id: 'temp_req-1',
      action_type: 'SALE',
      payload: { client_request_id: 'req-1', temp_client_id: 'temp_req-1' },
      created_at: '2026-11-28T10:00:00.000Z'
    }] as any);
    const resolve = vi.fn(async () => ({ id: 'not-used' }));

    const outcome = await runCheckoutIntentWatchdog({ now: AT_70S, resolve });

    expect(outcome.queued).toEqual(['req-1']);
    expect(resolve).not.toHaveBeenCalled();
    expect(store.has('req-1')).toBe(false);
  });

  it('keeps blocking and retries a 404 before 60 s', async () => {
    const createdAt = '2026-11-28T10:00:30.000Z'; // 40 s old at AT_70S
    const store = installIntentStore([intent({ status: 'UNKNOWN', created_at: createdAt })]);
    const resolve = vi.fn(async () => null);

    const outcome = await runCheckoutIntentWatchdog({ now: AT_70S, resolve });

    expect(outcome.stillBlocking).toBe(1);
    expect(outcome.timedOut).toEqual([]);
    const row = store.get('req-1')!;
    expect(row.status).toBe('UNKNOWN');
    expect(row.not_found_after_timeout).toBeUndefined();
    expect(isBlockingCheckoutIntent(row)).toBe(true);

    // The 5 s retry window suppresses a second call.
    const early = vi.fn(async () => null);
    await runCheckoutIntentWatchdog({ now: AT_70S + 1000, resolve: early });
    expect(early).not.toHaveBeenCalled();

    const later = vi.fn(async () => null);
    await runCheckoutIntentWatchdog({ now: AT_70S + 6000, resolve: later });
    expect(later).toHaveBeenCalledTimes(1);
  });

  it('stops blocking a 404 after 60 s, keeps the intent in recovery and its SKUs stuck', async () => {
    // 70 s old: past the timeout by the time the 404 is received.
    const store = installIntentStore([intent({ status: 'UNKNOWN', created_at: '2026-11-28T10:00:00.000Z' })]);
    const resolve = vi.fn(async () => null);

    const outcome = await runCheckoutIntentWatchdog({ now: AT_70S, resolve });

    expect(outcome.timedOut).toEqual(['req-1']);
    const row = store.get('req-1')!;
    expect(row.not_found_after_timeout).toBe(true);
    expect(row.stock_items).toEqual([{ sku_id: 'sku-1', qty_base: 1, stock_origin: 'NO_INVOICE' }]);
    expect(isBlockingCheckoutIntent(row)).toBe(false);

    const blocking = await hasBlockingCheckoutIntents();
    expect(blocking).toBe(false);
  });

  it('keeps blocking and retries after a network/server failure', async () => {
    const store = installIntentStore([intent({ status: 'UNKNOWN' })]);
    const resolve = vi.fn(async () => { throw new Error('offline'); });

    const outcome = await runCheckoutIntentWatchdog({ now: AT_70S, resolve });

    expect(outcome.stillBlocking).toBe(1);
    expect(outcome.timedOut).toEqual([]);
    expect(store.get('req-1')!.not_found_after_timeout).toBeUndefined();
    expect(isBlockingCheckoutIntent(store.get('req-1')!)).toBe(true);
  });
});

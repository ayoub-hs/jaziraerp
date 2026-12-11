import { useCallback, useEffect, useRef, useState } from 'react';
import { syncManager, type SyncState } from '../../services/syncManager.js';
import { groupCachedSkus, applySaleStockToGroups, normalizePosCatalogue } from './posCatalog.js';
import type {
  PosContainerType,
  PosCounter,
  PosCustomer,
  PosProductGroup,
  PosSession,
  PosTaxCatalog
} from './posTypes.js';
import { normalizeStoredPaymentMethods, type PaymentMethod } from '../../../shared/paymentMethods.js';
import {
  SERVICE_KINDS,
  parseServiceTiers,
  serviceFallbackPrice,
  type ServiceKind,
  type ServiceTier
} from '../../../shared/servicePricing.js';
import { runCheckoutIntentWatchdog } from '../../services/checkoutIntent.js';
import { getLocalSaleSeq, subscribeSyncBroadcast } from '../../services/syncMeta.js';
import { runPosSnapshotCycle } from '../../services/posSnapshot.js';
import { clientDb } from '../../db/clientDb.js';
import {
  readCatalogEtag,
  takePosBootstrapPrefetch,
  writeCatalogEtag
} from '../../services/posPrefetch.js';
import { readPosCounter, writePosCounter } from '../../services/posCounter.js';
import { getPosLocationId } from '../../services/posLocation.js';
import {
  normalizeCashRoundingMode,
  type CashRoundingMode
} from '../../../shared/cashRounding.js';

export type { PosSession, PosCounter } from './posTypes.js';

export interface PosSettings {
  enabledPaymentMethods: PaymentMethod[];
  deliveryEnabled: boolean;
  deliveryFee: number;
  priceApprovalEnabled: boolean;
  saleTimbreMode: 'NONE' | 'STANDARD' | 'LARGE_SURFACE';
  largeSurfaceTicketTimbre: boolean;
  vatRetentionRate: number;
  fiscalOriginMode: 'LEGACY' | 'ENABLED';
  servicePricingTiers: ServiceTier[];
  serviceFallbackPrices: Record<ServiceKind, number>;
  cashRoundingMode: CashRoundingMode;
}

const SESSION_CACHE_KEY = 'jazira_pos_active_session';
const SERVER_OUTDATED_MESSAGE =
  'Le serveur ERP n’est pas à jour : l’API catalogue SKU v2 est indisponible. Redémarrez le serveur puis rechargez.';

function readCachedSession(): PosSession | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(SESSION_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.status !== 'OPEN' || !parsed.id) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function cacheSession(session: PosSession | null): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (session) localStorage.setItem(SESSION_CACHE_KEY, JSON.stringify(session));
    else localStorage.removeItem(SESSION_CACHE_KEY);
  } catch {
    // Storage failure must not block the POS.
  }
}

function normalizeSession(raw: any): PosSession | null {
  if (!raw || !raw.id) return null;
  return {
    id: String(raw.id),
    session_number: String(raw.session_number || raw.id),
    counter_name: String(raw.counter_name || 'Comptoir'),
    status: raw.status === 'CLOSED' ? 'CLOSED' : 'OPEN',
    opened_at: String(raw.opened_at || new Date().toISOString()),
    opening_cash: Number(raw.opening_cash) || 0,
    cashier_name: raw.cashier_name ?? null
  };
}

/**
 * The session this device may adopt. A device already bound to a counter only
 * accepts that counter's session; the open-session fallback is reserved for a
 * fresh browser that has not chosen a counter yet (upgrade path).
 */
function resolveActiveSession(snapshot: PosSnapshotPayload): PosSession | null {
  const own = normalizeSession(snapshot.activeSessionRaw);
  if (own) return own;
  if (readPosCounter()) return null;
  return normalizeSession(snapshot.openSessions[0]);
}

function parseSettings(raw: any): PosSettings {
  const methods = (() => {
    const value = raw?.enabled_payment_methods;
    if (value === undefined || value === null) return normalizeStoredPaymentMethods(undefined);
    try {
      return normalizeStoredPaymentMethods(typeof value === 'string' ? value : JSON.stringify(value));
    } catch {
      return normalizeStoredPaymentMethods('[]');
    }
  })();
  const fee = Number(raw?.default_delivery_fee);
  const timbre = String(raw?.sale_timbre_mode || 'NONE').toUpperCase();
  const parsedTiers = parseServiceTiers(raw?.service_pricing_tiers);
  const serviceFallbackPrices = Object.fromEntries(
    SERVICE_KINDS.map(kind => [kind, serviceFallbackPrice(raw || {}, kind)])
  ) as Record<ServiceKind, number>;
  return {
    enabledPaymentMethods: methods,
    deliveryEnabled: String(raw?.pos_delivery_enabled ?? '0') === '1',
    deliveryFee: Number.isFinite(fee) && fee >= 0 ? fee : 5,
    priceApprovalEnabled: String(raw?.pos_price_approval_enabled ?? '0') === '1',
    saleTimbreMode: timbre === 'STANDARD' || timbre === 'LARGE_SURFACE' ? timbre : 'NONE',
    largeSurfaceTicketTimbre: String(raw?.large_surface_ticket_timbre ?? '0') === '1',
    vatRetentionRate: Number.isFinite(Number(raw?.vat_retention_rate)) ? Number(raw.vat_retention_rate) : 25,
    fiscalOriginMode: String(raw?.fiscal_origin_mode || 'LEGACY').toUpperCase() === 'ENABLED' ? 'ENABLED' : 'LEGACY',
    servicePricingTiers: parsedTiers.ok ? parsedTiers.tiers : [],
    serviceFallbackPrices,
    cashRoundingMode: normalizeCashRoundingMode(raw?.cash_rounding_mode)
  };
}

interface PosSnapshotPayload {
  /** True when the server answered 304: the local catalogue/customers are current. */
  notModified: boolean;
  products: any[] | null;
  groups: PosProductGroup[] | null;
  customers: PosCustomer[] | null;
  containerTypes: PosContainerType[];
  openSessions: any[];
  activeSessionRaw: any | null;
  activeOk: boolean;
  taxCatalog: PosTaxCatalog | null;
  settingsRows: Record<string, unknown> | null;
  counters: PosCounter[] | null;
  /** Content-hash ETag from the bootstrap response, stored only after a successful apply. */
  etag: string | null;
  /** Prefetch counters captured before the request; null for a fresh fetch. */
  baseline: { generation: number; seq: number } | null;
}

/**
 * One network read. It is deliberately outside the sync lock; the apply step
 * in `runPosSnapshotCycle` revalidates generations before writing.
 */
async function fetchPosSnapshot(options: { force?: boolean } = {}): Promise<PosSnapshotPayload> {
  if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
    performance.mark('pos-snapshot-fetch-start');
  }
  // One authenticated bootstrap replaces the two full catalogue pulls. The
  // content-hash ETag lets an unchanged warm start skip the 5k writes entirely.
  const prefetched = takePosBootstrapPrefetch();
  const etag = readCatalogEtag();
  let bootstrapRes: Response | null = null;
  let prefetchBaseline: { generation: number; seq: number } | null = null;
  if (prefetched) {
    const pref = await prefetched;
    bootstrapRes = pref.response;
    prefetchBaseline = { generation: pref.generation, seq: pref.seq };
  }
  // A prefetch made before login can be a 401. Ignore any non-200/304 response
  // and retry with the session that exists when the POS actually mounts.
  if (bootstrapRes && !bootstrapRes.ok && bootstrapRes.status !== 304) {
    bootstrapRes = null;
    prefetchBaseline = null;
  }
  if (!bootstrapRes) {
    const conditional = options.force ? null : etag;
    if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
      performance.mark('pos-bootstrap-fetch-start');
    }
    const locationId = getPosLocationId();
    bootstrapRes = await fetch(`/api/pos/bootstrap?location_id=${encodeURIComponent(locationId)}`, {
      headers: conditional ? { 'If-None-Match': conditional } : undefined
    }).catch(() => null);
    if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
      performance.mark('pos-bootstrap-fetch-end');
    }
  }
  const notModified = bootstrapRes?.status === 304;
  if (notModified) {
    // A cleared local mirror must not accept a 304 from a stale stored ETag.
    let hasCache = false;
    try {
      hasCache = (await clientDb.skus.count()) > 0;
    } catch {
      hasCache = false;
    }
    if (!hasCache) {
      writeCatalogEtag(null);
      return fetchPosSnapshot({ force: true });
    }
  }
  const bootstrap = bootstrapRes?.ok ? await bootstrapRes.json() : null;
  const nextEtag = bootstrapRes?.ok ? (bootstrapRes.headers?.get?.('etag') ?? null) : etag;
  const skipFallback = Boolean(bootstrap) || notModified;

  if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
    performance.mark('pos-aux-fetch-start');
  }
  const [catalogRes, activeRes, pullRes, taxRes, containersRes, settingsRes, countersRes] = await Promise.all([
    skipFallback ? Promise.resolve(null) : fetch('/api/catalog-v2/bootstrap').catch(() => null),
    (() => {
      const counterName = readPosCounter();
      // A device with a counter asks only for that counter. /current answers
      // 200 with `active_session: null`, so an empty counter is not a 404.
      const url = counterName
        ? `/api/register/current?counter_name=${encodeURIComponent(counterName)}`
        : '/api/register/active';
      return fetch(url).catch(() => null);
    })(),
    skipFallback ? Promise.resolve(null) : fetch(`/api/sync/pull?location_id=${encodeURIComponent(getPosLocationId())}`).catch(() => null),
    fetch('/api/tax/catalog').catch(() => null),
    skipFallback ? Promise.resolve(null) : fetch('/api/containers').catch(() => null),
    fetch('/api/settings').catch(() => null),
    fetch('/api/register/counters').catch(() => null)
  ]);
  if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
    performance.mark('pos-aux-fetch-end');
  }

  const catalog = catalogRes?.ok ? await catalogRes.json() : null;
  const active = activeRes?.ok ? await activeRes.json() : null;
  const pull = pullRes?.ok ? await pullRes.json() : null;
  const serverTax = taxRes?.ok ? await taxRes.json() : null;
  const containerRows = bootstrap?.container_types
    ?? (containersRes?.ok ? await containersRes.json() : null);
  const settingsRows = settingsRes?.ok ? await settingsRes.json() : null;
  const counterRows = countersRes?.ok ? await countersRes.json() : null;
  const shared = {
    activeSessionRaw: active?.active_session || active || null,
    // A 404 is a valid "no session on this counter", not a failed read.
    activeOk: Boolean(activeRes && (activeRes.ok || activeRes.status === 404)),
    taxCatalog: serverTax && Array.isArray(serverTax.profiles)
      ? {
          default_sale_tax_profile_id: serverTax.default_sale_tax_profile_id ?? null,
          profiles: serverTax.profiles
        }
      : null,
    settingsRows: settingsRows && typeof settingsRows === 'object'
      ? settingsRows as Record<string, unknown>
      : null,
    counters: Array.isArray(counterRows) ? counterRows : null,
    etag: nextEtag,
    baseline: prefetchBaseline
  };

  if (notModified) {
    if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
      performance.mark('pos-snapshot-fetch-end');
    }
    return {
      notModified: true,
      products: null,
      groups: null,
      customers: null,
      containerTypes: [],
      openSessions: [],
      ...shared
    };
  }

  const rawModels = Array.isArray(bootstrap?.products)
    ? bootstrap.products
    : Array.isArray(pull?.products)
      ? pull.products
      : catalog?.products;
  if (!Array.isArray(rawModels)) {
    throw new Error('CATALOGUE_UNAVAILABLE');
  }

  const groups = normalizePosCatalogue(rawModels);
  if (rawModels.length > 0 && groups.every(group => group.skus.length === 0)) {
    throw new Error('SERVER_OUTDATED');
  }

  if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
    performance.mark('pos-snapshot-fetch-end');
  }
  return {
    notModified: false,
    products: rawModels,
    groups,
    customers: Array.isArray(bootstrap?.customers)
      ? bootstrap.customers
      : Array.isArray(pull?.customers)
        ? pull.customers
        : null,
    containerTypes: Array.isArray(containerRows) ? containerRows : [],
    openSessions: Array.isArray(bootstrap?.open_sessions)
      ? bootstrap.open_sessions
      : Array.isArray(pull?.open_sessions)
        ? pull.open_sessions
        : [],
    ...shared
  };
}

/** Catalogue-only fallback keeps every locally known stock value. */
function mergeCatalogueKeepingStock(
  current: PosProductGroup[],
  next: PosProductGroup[]
): PosProductGroup[] {
  const localStock = new Map<string, {
    stock_quantity: number;
    stock_invoice_quantity?: number;
    stock_libre_quantity?: number;
  }>();
  for (const group of current) {
    for (const sku of group.skus) {
      localStock.set(sku.id, {
        stock_quantity: sku.stock_quantity,
        stock_invoice_quantity: sku.stock_invoice_quantity,
        stock_libre_quantity: sku.stock_libre_quantity
      });
    }
  }
  return next.map(group => ({
    ...group,
    skus: group.skus.map(sku => {
      const local = localStock.get(sku.id);
      if (!local) return sku;
      return {
        ...sku,
        stock_quantity: local.stock_quantity,
        stock_invoice_quantity: local.stock_invoice_quantity,
        stock_libre_quantity: local.stock_libre_quantity
      };
    })
  }));
}

export interface PosDataState {
  groups: PosProductGroup[];
  customers: PosCustomer[];
  containers: PosContainerType[];
  taxCatalog: PosTaxCatalog | null;
  session: PosSession | null;
  counters: PosCounter[];
  settings: PosSettings;
  offline: boolean;
  offlineReady: boolean;
  loading: boolean;
  error: string | null;
  syncState: SyncState;
  pendingSync: number;
  reviewSync: number;
  refresh: (options?: { silent?: boolean; keepSession?: boolean }) => Promise<void>;
  applyCompletedSale: (sale: any, clientRequestId?: string) => Promise<void>;
  setSession: (session: PosSession | null) => void;
  clearError: () => void;
}

/**
 * Owns the POS catalogue/session/settings load. The cached IndexedDB mirror is
 * painted first; the network snapshot is a background reconciliation guarded by
 * flush generation, local sale sequence and the in-flight checkout intent.
 */
export function usePosData(): PosDataState {
  const [groups, setGroups] = useState<PosProductGroup[]>([]);
  const [customers, setCustomers] = useState<PosCustomer[]>([]);
  const [containers, setContainers] = useState<PosContainerType[]>([]);
  const [taxCatalog, setTaxCatalog] = useState<PosTaxCatalog | null>(null);
  const [session, setSessionState] = useState<PosSession | null>(() => readCachedSession());
  const [counters, setCounters] = useState<PosCounter[]>([]);
  const [settings, setSettings] = useState<PosSettings>(() => parseSettings({}));
  const [offline, setOffline] = useState(false);
  const [offlineReady, setOfflineReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [syncState, setSyncState] = useState<SyncState>('ONLINE_SYNCED');
  const [pendingSync, setPendingSync] = useState(0);
  const [reviewSync, setReviewSync] = useState(0);
  const alive = useRef(true);
  const hasPainted = useRef(false);
  const networkApplied = useRef(false);
  const refreshRef = useRef<(options?: { silent?: boolean; keepSession?: boolean }) => Promise<void>>(
    async () => {}
  );
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryDelay = useRef(3000);

  useEffect(() => {
    alive.current = true;
    const unsubscribe = syncManager.subscribe((state, pending, review) => {
      setSyncState(state);
      setPendingSync(pending);
      setReviewSync(review);
    });
    const updateNetwork = () => {
      if (!alive.current || typeof navigator === 'undefined') return;
      setOffline(navigator.onLine === false);
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('offline', updateNetwork);
      window.addEventListener('online', updateNetwork);
    }
    return () => {
      alive.current = false;
      unsubscribe();
      if (typeof window !== 'undefined') {
        window.removeEventListener('offline', updateNetwork);
        window.removeEventListener('online', updateNetwork);
      }
    };
  }, []);

  const setSession = useCallback((next: PosSession | null) => {
    setSessionState(next);
    cacheSession(next);
    if (next?.counter_name) writePosCounter(next.counter_name);
  }, []);

  // A session cached before this device stored a counter still binds it.
  useEffect(() => {
    const cachedCounter = session?.counter_name;
    if (cachedCounter && !readPosCounter()) writePosCounter(cachedCounter);
    // Mount only; later sessions go through setSession.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const applyCompletedSale = useCallback(async (sale: any, clientRequestId?: string) => {
    if (!sale) return;
    let patchUi = true;
    if (!sale.offline) {
      try {
        const outcome = await syncManager.applyCompletedSale(
          sale,
          clientRequestId || sale.client_request_id || ''
        );
        patchUi = outcome.applied;
      } catch {
        // Local bookkeeping must never hide a server-confirmed sale.
        patchUi = true;
      }
    }
    if (!patchUi) return;
    setGroups(prev => applySaleStockToGroups(prev, sale.items || []));
    if (sale.customer_id) {
      const walletPaid = Number(sale.wallet_paid) || 0;
      const credit = Number(sale.credit_amount) || 0;
      if (walletPaid > 0 || credit > 0) {
        setCustomers(prev => prev.map(customer => {
          if (customer.id !== sale.customer_id) return customer;
          return {
            ...customer,
            wallet_balance: Math.max(0, Number(customer.wallet_balance || 0) - walletPaid),
            total_debt: Number(customer.total_debt || 0) + credit
          };
        }));
      }
    }
  }, []);

  const loadCached = useCallback(async (preserveError: boolean): Promise<boolean> => {
    if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
      performance.mark('pos-cache-read-start');
    }
    const [skus, cachedCustomers, cachedTax] = await Promise.all([
      syncManager.getCachedCatalog(),
      syncManager.getCachedCustomers(),
      syncManager.getCachedTaxCatalog()
    ]);
    if (!alive.current) return false;
    if (networkApplied.current) return true;
    if (cachedTax) setTaxCatalog(cachedTax);
    if (cachedCustomers.length > 0) setCustomers(cachedCustomers);
    if (skus.length > 0) {
      if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
        performance.mark('pos-cache-read');
      }
      const cachedGroups = groupCachedSkus(skus);
      if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
        performance.mark('pos-cache-grouped');
      }
      if (networkApplied.current) return true;
      setGroups(cachedGroups);
      if (cachedTax) setOfflineReady(true);
      if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
        performance.mark('pos-cache-ready');
      }
      hasPainted.current = true;
      if (import.meta.env.DEV && typeof window !== 'undefined') (window as any).__jaziraPosCacheReady = true;
      setOffline(typeof navigator !== 'undefined' && navigator.onLine === false);
      setError(null);
      return true;
    }
    if (!preserveError) {
      setError('Catalogue indisponible hors-ligne : aucune copie locale.');
    }
    return false;
  }, []);

  const clearRetry = useCallback(() => {
    if (retryTimer.current) {
      clearTimeout(retryTimer.current);
      retryTimer.current = null;
    }
  }, []);

  const scheduleRetry = useCallback(() => {
    if (!alive.current || retryTimer.current) return;
    const delay = retryDelay.current;
    retryDelay.current = Math.min(30_000, Math.round(delay * 1.6));
    retryTimer.current = setTimeout(() => {
      retryTimer.current = null;
      void refreshRef.current({ silent: true, keepSession: true });
    }, delay);
  }, []);

  const refresh = useCallback(async (options: { silent?: boolean; keepSession?: boolean } = {}) => {
    if (!options.silent && !hasPainted.current) setLoading(true);
    try {
      // Startup order: stale-intent watchdog, outbox flush, then snapshot read.
      if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
        performance.mark('pos-background-sync-start');
      }
      await runCheckoutIntentWatchdog().catch(() => null);
      await syncManager.flushSyncQueue().catch(() => null);
      if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
        performance.mark('pos-background-sync-end');
      }
      if (!alive.current) return;

      const cycle = await runPosSnapshotCycle<PosSnapshotPayload>({
        load: fetchPosSnapshot,
        onValidated: snapshot => {
          // Release the first paint before the 5k bulk cache write. The guards
          // already passed under the same lock.
          if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
            performance.mark('pos-snapshot-validated');
          }
          if (!snapshot.groups) return;
          networkApplied.current = true;
          setGroups(snapshot.groups);
          if (snapshot.customers !== null) setCustomers(snapshot.customers);
          setLoading(false);
          hasPainted.current = true;
        },
        apply: snapshot => snapshot.products
          ? syncManager.cacheCatalog(snapshot.products, snapshot.customers ?? undefined)
          : Promise.resolve(),
        applyCatalogueOnly: snapshot => snapshot.products
          ? syncManager.applyCatalogueOnly(snapshot.products)
          : Promise.resolve(),
        isUnchanged: snapshot => snapshot.notModified,
        baselineOf: snapshot => snapshot.baseline,
        maxAttempts: 2,
        isAlive: () => alive.current
      });
      if (!alive.current || !cycle.snapshot) return;
      const snapshot = cycle.snapshot;

      if (cycle.outcome === 'APPLIED') {
        if (!snapshot.groups) return;
        if (import.meta.env.DEV && typeof window !== 'undefined') (window as any).__jaziraPosCacheReady = true;
        const seqNow = await getLocalSaleSeq();
        if (!alive.current) return;
        if (cycle.seqAtApply !== null && seqNow !== cycle.seqAtApply) {
          // A sale completed between the guarded cache write and this render.
          // Do not overwrite its in-memory stock; fetch again shortly.
          scheduleRetry();
          return;
        }
        setGroups(snapshot.groups);
        if (snapshot.customers !== null) setCustomers(snapshot.customers);
        setContainers(snapshot.containerTypes);
        if (snapshot.settingsRows) setSettings(parseSettings(snapshot.settingsRows));
        if (snapshot.counters) setCounters(snapshot.counters);
        if (snapshot.taxCatalog) {
          setTaxCatalog(snapshot.taxCatalog);
          await syncManager.cacheTaxCatalog(snapshot.taxCatalog).catch(() => {});
          setOfflineReady(true);
        } else {
          const cachedTax = await syncManager.getCachedTaxCatalog().catch(() => null);
          if (cachedTax) setOfflineReady(true);
        }
        if (!options.keepSession) {
          const activeSession = resolveActiveSession(snapshot);
          if (activeSession) setSession(activeSession);
          else if (snapshot.activeOk) setSession(null);
        }
        writeCatalogEtag(snapshot.etag);
        setOffline(false);
        setError(null);
        hasPainted.current = true;
        retryDelay.current = 3000;
        clearRetry();
      } else if (cycle.outcome === 'UNCHANGED') {
        if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
          performance.mark('pos-snapshot-not-modified');
        }
        // 304: no catalogue/customer/stock write. Session, settings, tax and
        // counters are small independent reads and still refresh.
        if (snapshot.settingsRows) setSettings(parseSettings(snapshot.settingsRows));
        if (snapshot.counters) setCounters(snapshot.counters);
        if (snapshot.taxCatalog) {
          setTaxCatalog(snapshot.taxCatalog);
          await syncManager.cacheTaxCatalog(snapshot.taxCatalog).catch(() => {});
          setOfflineReady(true);
        } else {
          const cachedTax = await syncManager.getCachedTaxCatalog().catch(() => null);
          if (cachedTax) setOfflineReady(true);
        }
        if (!options.keepSession) {
          const activeSession = resolveActiveSession(snapshot);
          if (activeSession) setSession(activeSession);
          else if (snapshot.activeOk) setSession(null);
        }
        setOffline(false);
        setError(null);
        retryDelay.current = 3000;
        clearRetry();
      } else if (cycle.outcome === 'CATALOGUE_ONLY') {
        if (!snapshot.groups) return;
        networkApplied.current = true;
        if (import.meta.env.DEV && typeof window !== 'undefined') (window as any).__jaziraPosCacheReady = true;
        setGroups(prev => mergeCatalogueKeepingStock(prev, snapshot.groups!));
        if (snapshot.settingsRows) setSettings(parseSettings(snapshot.settingsRows));
        setOffline(typeof navigator !== 'undefined' && navigator.onLine === false);
        hasPainted.current = true;
        scheduleRetry();
      }
    } catch (err: any) {
      const cacheLoaded = await loadCached(true).catch(() => false);
      if (err?.message === 'SERVER_OUTDATED') {
        setError(SERVER_OUTDATED_MESSAGE);
      } else if (!cacheLoaded && !hasPainted.current) {
        setError('Catalogue indisponible hors-ligne : aucune copie locale.');
      }
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [clearRetry, loadCached, scheduleRetry, setSession]);

  refreshRef.current = refresh;

  // Cache-first startup: start the guarded network cycle and the IndexedDB
  // read together; whichever paints first wins, and a network snapshot that
  // wins makes the cache read skip its stale write.
  useEffect(() => {
    let cancelled = false;
    // Start the background flush/fetch and the cached read in parallel. The
    // cached mirror paints first; a network snapshot that wins the race keeps
    // its groups and loadCached skips the stale write.
    void refreshRef.current({ silent: true });
    void (async () => {
      const hasCache = await loadCached(true).catch(() => false);
      if (cancelled || !alive.current) return;
      if (hasCache) setLoading(false);
    })();
    return () => {
      cancelled = true;
      clearRetry();
    };
  }, [clearRetry, loadCached]);

  // Another tab's sale or flush invalidates this tab's background snapshot.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = subscribeSyncBroadcast(event => {
      if (event.type !== 'local_sale_seq' && event.type !== 'flush_generation') return;
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        void refreshRef.current({ silent: true, keepSession: true });
      }, 800);
    });
    return () => {
      unsubscribe();
      if (timer) clearTimeout(timer);
    };
  }, []);

  // Periodic watchdog: resolves a lost checkout without resubmitting it.
  useEffect(() => {
    let stopped = false;
    const tick = async () => {
      const outcome = await runCheckoutIntentWatchdog().catch(() => null);
      if (stopped || !outcome) return;
      if (outcome.resolved.length > 0 || outcome.timedOut.length > 0 || outcome.queued.length > 0) {
        void refreshRef.current({ silent: true, keepSession: true });
      }
    };
    const timer = setInterval(() => { void tick(); }, 15_000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, []);

  return {
    groups,
    customers,
    containers,
    taxCatalog,
    session,
    counters,
    settings,
    offline,
    offlineReady,
    loading,
    error,
    syncState,
    pendingSync,
    reviewSync,
    refresh,
    applyCompletedSale,
    setSession,
    clearError: () => setError(null)
  };
}

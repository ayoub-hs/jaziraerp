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
  comptoirStockPriority: 'INVOICE' | 'NO_INVOICE';
}

const SESSION_CACHE_KEY = 'jazira_pos_active_session';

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
  return {
    enabledPaymentMethods: methods,
    deliveryEnabled: String(raw?.pos_delivery_enabled ?? '0') === '1',
    deliveryFee: Number.isFinite(fee) && fee >= 0 ? fee : 5,
    priceApprovalEnabled: String(raw?.pos_price_approval_enabled ?? '0') === '1',
    saleTimbreMode: timbre === 'STANDARD' || timbre === 'LARGE_SURFACE' ? timbre : 'NONE',
    largeSurfaceTicketTimbre: String(raw?.large_surface_ticket_timbre ?? '0') === '1',
    vatRetentionRate: Number.isFinite(Number(raw?.vat_retention_rate)) ? Number(raw.vat_retention_rate) : 25,
    fiscalOriginMode: String(raw?.fiscal_origin_mode || 'LEGACY').toUpperCase() === 'ENABLED' ? 'ENABLED' : 'LEGACY',
    comptoirStockPriority: String(raw?.comptoir_stock_priority || 'LIBRE').toUpperCase() === 'FACTURE'
      ? 'INVOICE'
      : 'NO_INVOICE'
  };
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
  loading: boolean;
  error: string | null;
  syncState: SyncState;
  pendingSync: number;
  reviewSync: number;
  refresh: (options?: { silent?: boolean; keepSession?: boolean }) => Promise<void>;
  applyCompletedSale: (sale: any) => void;
  setSession: (session: PosSession | null) => void;
  clearError: () => void;
}

/**
 * Owns the POS catalogue/session/settings load. Online it refreshes the v2
 * bootstrap + sync pull and mirrors them into IndexedDB; offline it hydrates the
 * same SKU/UoM/tax/customer cache so checkout keeps working.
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
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [syncState, setSyncState] = useState<SyncState>('ONLINE_SYNCED');
  const [pendingSync, setPendingSync] = useState(0);
  const [reviewSync, setReviewSync] = useState(0);
  const alive = useRef(true);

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
  }, []);

  const applyCompletedSale = useCallback((sale: any) => {
    if (!sale) return;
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

  const loadCached = useCallback(async (preserveError: boolean) => {
    const [skus, cachedCustomers, cachedTax] = await Promise.all([
      syncManager.getCachedCatalog(),
      syncManager.getCachedCustomers(),
      syncManager.getCachedTaxCatalog()
    ]);
    if (!alive.current) return;
    if (skus.length > 0) {
      setGroups(groupCachedSkus(skus));
      setCustomers(cachedCustomers);
      if (cachedTax) setTaxCatalog(cachedTax);
      setOffline(true);
      setError(null);
    } else if (!preserveError) {
      setError('Catalogue indisponible hors-ligne : aucune copie locale.');
    }
  }, []);

  const refresh = useCallback(async (options: { silent?: boolean; keepSession?: boolean } = {}) => {
    if (!options.silent) setLoading(true);
    try {
      // One authenticated bootstrap replaces the two full catalogue pulls. If
      // the server predates the endpoint, fall back to the legacy pair.
      const bootstrapRes = await fetch('/api/pos/bootstrap').catch(() => null);
      const bootstrap = bootstrapRes?.ok ? await bootstrapRes.json() : null;

      const [catalogRes, activeRes, pullRes, taxRes, containersRes, settingsRes, countersRes] = await Promise.all([
        bootstrap ? Promise.resolve(null) : fetch('/api/catalog-v2/bootstrap').catch(() => null),
        fetch('/api/register/active').catch(() => null),
        bootstrap ? Promise.resolve(null) : fetch('/api/sync/pull').catch(() => null),
        fetch('/api/tax/catalog').catch(() => null),
        bootstrap ? Promise.resolve(null) : fetch('/api/containers').catch(() => null),
        fetch('/api/settings').catch(() => null),
        fetch('/api/register/counters').catch(() => null)
      ]);
      if (!alive.current) return;

      const catalog = catalogRes?.ok ? await catalogRes.json() : null;
      const active = activeRes?.ok ? await activeRes.json() : null;
      const pull = pullRes?.ok ? await pullRes.json() : null;
      const serverTax = taxRes?.ok ? await taxRes.json() : null;
      const containerRows = bootstrap?.container_types
        ?? (containersRes?.ok ? await containersRes.json() : null);
      const settingsRows = settingsRes?.ok ? await settingsRes.json() : null;
      const counterRows = countersRes?.ok ? await countersRes.json() : null;

      const rawModels = Array.isArray(bootstrap?.products)
        ? bootstrap.products
        : Array.isArray(pull?.products)
          ? pull.products
          : catalog?.products;
      if (!Array.isArray(rawModels)) {
        await loadCached(false);
        return;
      }

      const normalized = normalizePosCatalogue(rawModels);
      if (rawModels.length > 0 && normalized.every(group => group.skus.length === 0)) {
        setError('Le serveur ERP n’est pas à jour : l’API catalogue SKU v2 est indisponible. Redémarrez le serveur puis rechargez.');
        await loadCached(true);
        return;
      }

      setGroups(normalized);
      const serverCustomers = Array.isArray(bootstrap?.customers)
        ? bootstrap.customers
        : Array.isArray(pull?.customers)
          ? pull.customers
          : await syncManager.getCachedCustomers();
      setCustomers(serverCustomers);
      if (containerRows) setContainers(Array.isArray(containerRows) ? containerRows : []);
      if (settingsRows) setSettings(parseSettings(settingsRows));
      if (Array.isArray(counterRows)) setCounters(counterRows);

      if (serverTax && Array.isArray(serverTax.profiles)) {
        const cachedTax: PosTaxCatalog = {
          default_sale_tax_profile_id: serverTax.default_sale_tax_profile_id ?? null,
          profiles: serverTax.profiles
        };
        setTaxCatalog(cachedTax);
        await syncManager.cacheTaxCatalog(serverTax);
      } else {
        const cachedTax = await syncManager.getCachedTaxCatalog();
        if (cachedTax) setTaxCatalog(cachedTax);
      }

      setOffline(false);
      setError(null);
      if (!options.keepSession) {
        const openSessions = Array.isArray(bootstrap?.open_sessions)
          ? bootstrap.open_sessions
          : Array.isArray(pull?.open_sessions)
            ? pull.open_sessions
            : [];
        const activeSession = normalizeSession(active?.active_session || active)
          || normalizeSession(openSessions[0])
          || null;
        if (activeSession) setSession(activeSession);
        else if (activeRes?.ok) setSession(null);
      }
      await syncManager.cacheCatalog(rawModels, serverCustomers);
    } catch {
      await loadCached(false);
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [loadCached, setSession]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return {
    groups,
    customers,
    containers,
    taxCatalog,
    session,
    counters,
    settings,
    offline,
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

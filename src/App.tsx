import React, { useState, useEffect, useRef } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import type {
  Product,
  ProductFamily,
  Customer,
  ContainerType,
  RegisterSession,
  Cashier,
  NegativeStockItem
} from './types/index.js';
import { syncManager, type SyncState } from './services/syncManager.js';
import { newRequestId } from './services/idempotency.js';
import { getDeviceId, reserveReceiptNumber, rememberReceiptNumber } from './services/deviceIdentity.js';
import { clientDb } from './db/clientDb.js';
import { Header } from './components/shared/Header.js';
const DesktopPos = React.lazy(() =>
  import('./components/desktop/DesktopPos.js').then(module => ({ default: module.DesktopPos }))
);
const MobileRegister = React.lazy(() =>
  import('./components/mobile/MobileRegister.js').then(module => ({ default: module.MobileRegister }))
);
const Backoffice = React.lazy(() =>
  import('./components/backoffice/Backoffice.js').then(module => ({ default: module.Backoffice }))
);
import { SessionModal } from './components/shared/SessionModal.js';
import { CashierSwitchModal } from './components/shared/CashierSwitchModal.js';
import { CashMovementModal } from './components/shared/CashMovementModal.js';
import { ReceiptPrintModal } from './components/shared/ReceiptPrintModal.js';
import { InvoicePrintModal } from './components/shared/InvoicePrintModal.js';
import { DeliveryNotePrintModal } from './components/shared/DeliveryNotePrintModal.js';
import { LockScreenModal } from './components/shared/LockScreenModal.js';
import { BusinessPresetWizard } from './components/shared/BusinessPresetWizard.js';
import { webUsbPrinter } from './services/hardware/webusb.js';
import { webBluetoothPrinter } from './services/hardware/webbluetooth.js';
import { webSerialDrawer } from './services/hardware/webserial.js';
import { authService } from './services/authService.js';
import { fetchShopInfo } from './services/shopInfo.js';
import { refreshTaxCatalog } from './services/taxCatalog.js';
import { getCashierSession } from './services/adminSession.js';
import { getShopInfo } from './services/shopInfo.js';
import { getServerUrl, isNativeApp } from './services/serverUrl.js';
import { ServerSetup } from './components/shared/ServerSetup.js';
import { updateRegisterSessionState } from './utils/keepScreen.js';
import { useBackButton } from './utils/backButton.js';
import { UpdateBanner } from './components/shared/UpdateBanner.js';
import { DebugOverlay } from './components/shared/DebugOverlay.js';
import { AppErrorBoundary } from './components/shared/AppErrorBoundary.js';
import {
  backofficeTabPath,
  isBackofficePath,
  readBackofficeTabFromPath
} from './utils/backofficeRoute.js';

export default function App() {
  const [workspace, setWorkspace] = useState<'POS' | 'BACKOFFICE'>(() => {
    if (typeof window !== 'undefined' && isBackofficePath(window.location.pathname)) return 'BACKOFFICE';
    return 'POS';
  });
  const [posLayout, setPosLayout] = useState<'DESKTOP_POS' | 'MOBILE_REGISTER'>(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 768) return 'MOBILE_REGISTER';
    return 'DESKTOP_POS';
  });
  const [activeSession, setActiveSession] = useState<RegisterSession | null>(null);
  const [syncState, setSyncState] = useState<SyncState>('ONLINE_SYNCED');
  const [pendingSyncCount, setPendingSyncCount] = useState<number>(0);
  const [reviewSyncCount, setReviewSyncCount] = useState<number>(0);
  const [dataWarning, setDataWarning] = useState<string | null>(null);

  // Core Data
  const [products, setProducts] = useState<Product[]>([]);
  const [families, setFamilies] = useState<ProductFamily[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [containerTypes, setContainerTypes] = useState<ContainerType[]>([]);
  const [openSessions, setOpenSessions] = useState<RegisterSession[]>([]);

  // Modals
  const [isSessionModalOpen, setIsSessionModalOpen] = useState(false);
  const [sessionModalMode, setSessionModalMode] = useState<'OPEN' | 'CLOSE'>('OPEN');
  const [isCashMovementOpen, setIsCashMovementOpen] = useState(false);
  const [printReceiptSaleId, setPrintReceiptSaleId] = useState<string | null>(null);
  const [printInvoiceSaleId, setPrintInvoiceSaleId] = useState<string | null>(null);
  const [printDeliveryNoteSaleId, setPrintDeliveryNoteSaleId] = useState<string | null>(null);
  const [isLocked, setIsLocked] = useState<boolean>(authService.isLocked());
  const [currentCashier, setCurrentCashier] = useState<Cashier | null>(() => {
    try {
      const saved = localStorage.getItem('aljazira_current_cashier');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [isCashierSwitchOpen, setIsCashierSwitchOpen] = useState(false);
  const [needsCashierIdentity, setNeedsCashierIdentity] = useState(false);
  const [isShopInfoLoaded, setIsShopInfoLoaded] = useState(false);
  const [isAuthStatusLoaded, setIsAuthStatusLoaded] = useState(false);
  const [needsModuleSetup, setNeedsModuleSetup] = useState(false);
  const [pwaUpdateReload, setPwaUpdateReload] = useState<(() => void) | null>(null);
  // Native mobile only: no same-origin server until the cashier saves its URL.
  const [serverUrl, setServerUrl] = useState<string>(() => getServerUrl());
  const prevSyncStateRef = useRef<SyncState>('ONLINE_SYNCED');

  /**
   * Workspace navigation owns the URL: the POS stays at "/", the back-office
   * uses /backoffice/<tab> deep links. Desktop vs compact is a layout, not a
   * workspace: it follows the viewport and never changes the URL.
   */
  const selectWorkspace = (next: 'POS' | 'BACKOFFICE') => {
    setWorkspace(next);
    if (typeof window === 'undefined' || !window.history?.pushState) return;
    const nextPath = next === 'BACKOFFICE'
      ? (readBackofficeTabFromPath(window.location.pathname) ? window.location.pathname : backofficeTabPath('CATALOG'))
      : '/';
    if (window.location.pathname !== nextPath) {
      window.history.pushState({ workspace: next }, '', nextPath);
    }
  };

  // The POS shell is chosen from the viewport, never from a header tab.
  useEffect(() => {
    const media = window.matchMedia('(max-width: 767px)');
    const syncLayout = () => setPosLayout(media.matches ? 'MOBILE_REGISTER' : 'DESKTOP_POS');
    syncLayout();
    media.addEventListener('change', syncLayout);
    return () => media.removeEventListener('change', syncLayout);
  }, []);

  // Browser back/forward: a back-office path restores the back-office; a POS
  // path restores the responsive POS workspace.
  useEffect(() => {
    const onPopState = () => {
      setWorkspace(isBackofficePath(window.location.pathname) ? 'BACKOFFICE' : 'POS');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // PWA update banner: a new deploy is cached and waits until the user reloads.
  useEffect(() => {
    const onUpdate = (e: Event) => {
      const reload = (e as CustomEvent<{ reload: () => void }>).detail.reload;
      setPwaUpdateReload(() => reload);
    };
    window.addEventListener('pwa-update-available', onUpdate);
    return () => window.removeEventListener('pwa-update-available', onUpdate);
  }, []);

  // Subscribe to sync manager events & auth status
  useEffect(() => {
    const unsubscribe = syncManager.subscribe((state, count, reviewCount) => {
      setSyncState(state);
      setPendingSyncCount(count);
      setReviewSyncCount(reviewCount);
      if (state === 'ONLINE_SYNCED' && prevSyncStateRef.current !== 'ONLINE_SYNCED') {
        loadAllData();
      }
      prevSyncStateRef.current = state;
    });
    const unsubAuth = authService.subscribeLockState(setIsLocked);
    authService.syncStatus().finally(() => setIsAuthStatusLoaded(true));

    return () => {
      unsubscribe();
      unsubAuth();
    };
  }, []);

  // Cashier identity gate: POS needs a cashier-bound session. Backoffice may
  // stay on an ADMIN session; switching to the POS re-checks.
  useEffect(() => {
    if (isLocked || workspace === 'BACKOFFICE') {
      setNeedsCashierIdentity(false);
      return;
    }
    setNeedsCashierIdentity(!getCashierSession());
  }, [isLocked, workspace]);

  // Initial load
  useEffect(() => {
    loadAllData();
    fetchShopInfo()
      .then(info => {
        setNeedsModuleSetup(info.modules_configured === '0');
        setIsShopInfoLoaded(true);
      })
      .catch(() => setIsShopInfoLoaded(true));
    refreshTaxCatalog().catch(() => {
      // Offline: keep the cached catalogue or fall back to 19%.
    });

    // Another device may have changed modules while this tab was hidden.
    const refreshShopInfoOnReturn = () => {
      if (document.visibilityState === 'visible') {
        void fetchShopInfo();
      }
    };
    document.addEventListener('visibilitychange', refreshShopInfoOnReturn);
    window.addEventListener('focus', refreshShopInfoOnReturn);

    const checkScheduledCashier = () => {
      fetch('/api/cashiers/active-scheduled')
        .then(r => r.json())
        .then(data => {
          if (data?.scheduled && data.cashier) {
            setCurrentCashier(prev => {
              if (prev?.id === data.cashier.id) return prev;
              try {
                localStorage.setItem('aljazira_current_cashier', JSON.stringify(data.cashier));
              } catch {}
              return data.cashier;
            });
          }
        })
        .catch(() => {});
    };

    checkScheduledCashier();

    fetch('/api/cashiers')
      .then(r => r.json())
      .then(cashiers => {
        if (Array.isArray(cashiers) && cashiers.length > 0) {
          setCurrentCashier(prev => {
            if (prev) return prev;
            const active = cashiers.find((c: any) => c.active !== 0) || cashiers[0];
            try {
              localStorage.setItem('aljazira_current_cashier', JSON.stringify(active));
            } catch {}
            return active;
          });
        }
      })
      .catch(() => {});

    // Periodic check every 60 seconds to switch when an automatic shift begins
    const cashierShiftInterval = setInterval(checkScheduledCashier, 60000);
    return () => {
      clearInterval(cashierShiftInterval);
      document.removeEventListener('visibilitychange', refreshShopInfoOnReturn);
      window.removeEventListener('focus', refreshShopInfoOnReturn);
    };
  }, []);

  // Responsive default view is chosen in the currentView initializer so a phone
  // never renders (and downloads) the desktop POS chunk first.


  const loadAllData = async () => {
    const warnings: string[] = [];
    try {
      // 1. Fetch active and open register sessions. A failed session endpoint
      // must not prevent fresh catalogue data from being displayed.
      const [sessResult, openResult] = await Promise.allSettled([
        fetch('/api/register/active'),
        fetch('/api/register/open-sessions')
      ]);

      let allOpen: RegisterSession[] = [];
      if (openResult.status === 'fulfilled' && openResult.value.ok) {
        try {
          allOpen = await openResult.value.json();
          setOpenSessions(allOpen);
        } catch {
          warnings.push('sessions');
        }
      } else {
        warnings.push('sessions');
        const localSessions = await clientDb.active_session.toArray().catch(() => []);
        allOpen = localSessions.filter(s => s.status === 'OPEN') as any;
        if (allOpen.length > 0) setOpenSessions(allOpen);
      }

      if (sessResult.status === 'fulfilled' && sessResult.value.ok) {
        try {
          const sess = await sessResult.value.json();
          setActiveSession(prev => {
            if (prev && allOpen.some(s => s.id === prev.id)) {
              const updated = allOpen.find(s => s.id === prev.id);
              return updated || prev;
            }
            return sess;
          });
        } catch {
          warnings.push('session courante');
        }
      } else if (allOpen.length > 0) {
        setActiveSession(allOpen[0]);
      } else {
        setActiveSession(null);
      }

      // 2. Fetch catalogue data with per-resource fallback. One slow/broken
      // endpoint must not discard the other fresh responses.
      const catalogue = await Promise.allSettled([
        fetch('/api/catalog-v2/products?active=all&limit=10000'),
        fetch('/api/customers'),
        fetch('/api/containers')
      ]);

      const applyResult = async <T,>(
        result: PromiseSettledResult<Response>,
        label: string,
        apply: (rows: T[]) => void,
        local: () => Promise<T[]>
      ): Promise<void> => {
        if (result.status === 'fulfilled' && result.value.ok) {
          try {
            apply(await result.value.json());
            return;
          } catch {
            // Fall through to the local cache.
          }
        }
        warnings.push(label);
        try {
          const rows = await local();
          if (rows.length > 0) apply(rows);
        } catch {
          // The warning already tells the operator this resource is stale.
        }
      };

      const mapModels = (models: any[]): { products: Product[]; families: ProductFamily[] } => {
        const families: ProductFamily[] = [];
        const products: Product[] = [];
        for (const model of models) {
          const isRaw = model.stock_role === 'RAW_MATERIAL';
          families.push({
            id: model.id,
            name: model.name,
            category: model.category_name || 'Général',
            type: isRaw ? 'RESALE' : 'MANUFACTURED',
            active: model.active ?? 1
          });
          for (const sku of model.skus || []) {
            const barcode = (sku.barcodes || []).find((b: any) => b.is_primary)?.barcode
              || (sku.barcodes || [])[0]?.barcode
              || null;
            products.push({
              id: sku.id,
              family_id: model.id,
              family_name: model.name,
              category: model.category_name || 'Général',
              type: isRaw ? 'RESALE' : 'MANUFACTURED',
              product_type: isRaw ? 'RESALE' : 'MANUFACTURED',
              name: model.name,
              size_label: sku.variant_label || null,
              tax_profile_id: sku.tax_profile_id || null,
              purchase_tax_profile_id: sku.purchase_tax_profile_id || null,
              barcode,
              is_service: model.item_type === 'SERVICE' ? 1 : 0,
              stock_quantity: sku.stock_quantity ?? 0,
              low_stock_threshold: sku.min_stock ?? 0,
              stock_policy: sku.stock_policy,
              cost_reference: sku.cost_reference ?? 0,
              retail_price: sku.retail_price ?? 0,
              wholesale_price: sku.wholesale_price ?? 0,
              container_type_id: sku.container_type_id || null,
              image_url: sku.image_url || null,
              active: sku.active ?? 1,
              is_low_stock: sku.is_low_stock ?? 0,
              pack_sizes: (sku.uoms || []).filter((u: any) => u.factor_to_base !== 1).map((u: any) => ({
                id: u.id,
                product_id: sku.id,
                pack_label: u.uom,
                multiplier: u.factor_to_base,
                price_override: u.retail_price_override,
                barcode: null
              })),
              packaging_items: []
            });
          }
        }
        return { products, families };
      };

      await Promise.all([
        applyResult<any>(catalogue[0], 'articles', rows => {
          const mapped = mapModels(rows);
          setProducts(mapped.products);
          setFamilies(mapped.families);
        }, async () => (await clientDb.products.toArray()) as any),
        applyResult<Customer>(catalogue[1], 'clients', rows => setCustomers(rows), () => clientDb.customers.toArray() as any),
        applyResult<ContainerType>(catalogue[2], 'consignes', rows => setContainerTypes(rows), () => clientDb.container_types.toArray() as any)
      ]);

      setDataWarning(warnings.length > 0
        ? `Données partielles : ${Array.from(new Set(warnings)).join(', ')}. Les valeurs disponibles en cache sont utilisées.`
        : null);

      // Pull into Dexie IndexedDB for offline capability
      await syncManager.pullMasterCatalog();
    } catch (err) {
      console.warn('Backend unreachable, falling back to local Dexie IndexedDB cache:', err);
      setDataWarning('Serveur temporairement indisponible. Les données locales sont utilisées.');
      // A total failure still needs the local catalogue. Per-resource fallback
      // above handles partial failures; this is the last-resort path.
      const [localProducts, localCustomers, localContainers, localFamilies, localSessions] = await Promise.all([
        clientDb.products.toArray().catch(() => []),
        clientDb.customers.toArray().catch(() => []),
        clientDb.container_types.toArray().catch(() => []),
        clientDb.product_families.toArray().catch(() => []),
        clientDb.active_session.toArray().catch(() => [])
      ]);

      if (localProducts.length > 0) setProducts(localProducts as any);
      if (localFamilies.length > 0) setFamilies(localFamilies as any);
      if (localCustomers.length > 0) setCustomers(localCustomers as any);
      if (localContainers.length > 0) setContainerTypes(localContainers as any);

      if (localSessions.length > 0) {
        const openLocal = localSessions.filter(s => s.status === 'OPEN');
        if (openLocal.length > 0) {
          setOpenSessions(openLocal as any);
          setActiveSession(openLocal[0] as any);
        }
      }
    }
  };


  // Keep screen awake natively only while a register session is open
  useEffect(() => {
    const isOpen = Boolean(activeSession && activeSession.status === 'OPEN');
    updateRegisterSessionState(isOpen);
  }, [activeSession]);

  // Window Close Guard: Prevent accidental window/tab closing while a cashier session is open
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      const hasOpenSession =
        Boolean(activeSession && activeSession.status === 'OPEN') ||
        (Array.isArray(openSessions) && openSessions.some(s => s.status === 'OPEN'));
      if (hasOpenSession) {
        e.preventDefault();
        e.returnValue = 'Attention : Une session de caisse est toujours ouverte. Veuillez clôturer la caisse avant de quitter l\'application.';
        return e.returnValue;
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [openSessions, activeSession]);

  // Handle hardware / gesture back button for App-level modals
  useBackButton(() => {
    if (isSessionModalOpen) {
      setIsSessionModalOpen(false);
      return true;
    }
    if (isCashMovementOpen) {
      setIsCashMovementOpen(false);
      return true;
    }
    if (printReceiptSaleId) {
      setPrintReceiptSaleId(null);
      return true;
    }
    if (printInvoiceSaleId) {
      setPrintInvoiceSaleId(null);
      return true;
    }
    if (printDeliveryNoteSaleId) {
      setPrintDeliveryNoteSaleId(null);
      return true;
    }
    if (workspace === 'BACKOFFICE') {
      selectWorkspace('POS');
      return true;
    }
    return false;
  }, workspace === 'BACKOFFICE' || isSessionModalOpen || isCashMovementOpen || Boolean(printReceiptSaleId) || Boolean(printInvoiceSaleId) || Boolean(printDeliveryNoteSaleId));

  const triggerDrawerIfCash = (cashPaid: number, sourceView = posLayout) => {
    if (cashPaid > 0) {
      // ONLY trigger physical countertop cash drawer if sale originated from Desktop Countertop POS
      if (sourceView === 'DESKTOP_POS') {
        console.log('[Cash Drawer] Countertop cash sale — firing countertop USB drawer...');
        webSerialDrawer.kickDrawer().catch(err => console.warn('USB serial drawer kick error:', err));
        if (webUsbPrinter.getStatus().isConnected) {
          webUsbPrinter.kickDrawer().catch(err => console.warn('USB drawer kick error:', err));
        }
      } else {
        console.log('[Cash Drawer] Mobile cash sale — suppressing countertop drawer kick.');
        // If mobile device is paired via Bluetooth to a mobile printer with cash drawer, kick it
        if (webBluetoothPrinter.getStatus().isConnected) {
          webBluetoothPrinter.kickDrawer().catch(err => console.warn('BT drawer kick error:', err));
        }
      }
    }
  };

  const handleProcessSale = async (saleData: any): Promise<{
    sale_id: string;
    receipt_number: string;
    negative_stock_items?: NegativeStockItem[];
  } | null> => {
    if (!getCashierSession()) {
      setNeedsCashierIdentity(true);
      throw new Error('Identifiez le caissier avec son code PIN avant de finaliser la vente.');
    }

    if (!activeSession || activeSession.status !== 'OPEN') {
      setSessionModalMode('OPEN');
      setIsSessionModalOpen(true);
      throw new Error('La caisse est fermée. Veuillez ouvrir une session de caisse avant de finaliser la vente.');
    }

    const priceApprovalRequired = getShopInfo().pos_price_approval_enabled === '1'
      && getCashierSession()?.role !== 'ADMIN'
      && (
        Number(saleData.total_discount || 0) > 0 ||
        (Array.isArray(saleData.items) && saleData.items.some((item: any) =>
          Boolean(item.price_overridden) || Number(item.discount_amount || 0) > 0
        ))
      );
    if (priceApprovalRequired) {
      throw new Error('Un remise ou une modification de prix requiert l’approbation d’un administrateur.');
    }

    // One key for the online attempt and any offline fallback of this sale.
    const clientRequestId = newRequestId();
    // The device counter is shared by online and offline sales, so the receipt
    // sequence never restarts when connectivity drops.
    const deviceId = getDeviceId();
    const receiptNumber = await reserveReceiptNumber();

    // Add active register session
    const fullPayload = {
      ...saleData,
      session_id: activeSession.id,
      register_session_id: activeSession.id,
      cashier_id: currentCashier?.id || null,
      client_request_id: clientRequestId,
      device_id: deviceId,
      receipt_number: receiptNumber
    };

    if (navigator.onLine) {
      let res: Response;
      try {
        res = await fetch('/api/sales', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(fullPayload)
        });
      } catch (networkErr: any) {
        console.warn('Network error during sale, falling back to offline outbox queue:', networkErr);
        const tempId = await syncManager.queueOfflineSale(fullPayload, clientRequestId);
        triggerDrawerIfCash(Number(fullPayload.cash_paid || 0), posLayout);
        return {
          sale_id: tempId,
          receipt_number: receiptNumber
        };
      }

      if (!res.ok) {
        let errorMsg = 'Sale failed';
        try {
          const errData = await res.json();
          errorMsg = errData.error || errorMsg;
        } catch {
          errorMsg = `Server error (${res.status})`;
        }
        throw new Error(errorMsg);
      }

      const data = await res.json();
      rememberReceiptNumber(data.receipt_number);
      triggerDrawerIfCash(Number(fullPayload.cash_paid || 0), posLayout);
      return {
        sale_id: data.sale_id || data.id,
        receipt_number: data.receipt_number || receiptNumber,
        negative_stock_items: Array.isArray(data.negative_stock_items) ? data.negative_stock_items : []
      };
    } else {
      // Offline mode: queue in IndexedDB
      const tempId = await syncManager.queueOfflineSale(fullPayload, clientRequestId);
      triggerDrawerIfCash(Number(fullPayload.cash_paid || 0), posLayout);
      return {
        sale_id: tempId,
        receipt_number: receiptNumber
      };
    }
  };

  const handlePopDrawer = async () => {
    console.log('[Cash Drawer] Manual drawer kick triggered.');
    // 1. USB Serial cash drawer (direct WebSerial & Linux /dev/ttyUSB0 trigger)
    await webSerialDrawer.kickDrawer().catch(err => console.warn('Serial drawer kick error:', err));

    // 2. Thermal printer DK port if connected
    if (webUsbPrinter.getStatus().isConnected) {
      await webUsbPrinter.kickDrawer().catch(err => console.warn('USB printer drawer kick error:', err));
    } else if (webBluetoothPrinter.getStatus().isConnected) {
      await webBluetoothPrinter.kickDrawer().catch(err => console.warn('BT printer drawer kick error:', err));
    }
  };

  const handleManualSync = async () => {
    try {
      await syncManager.flushSyncQueue();
      await loadAllData();
    } catch (err) {
      console.warn('Manual sync failed:', err);
    }
  };

  const cashierGateOpen =
    isShopInfoLoaded &&
    !needsModuleSetup &&
    !isLocked &&
    workspace !== 'BACKOFFICE' &&
    needsCashierIdentity;

  return (
    <div className="h-dvh flex flex-col bg-surface text-on-surface font-sans select-none antialiased print:h-auto print:overflow-visible">
      {/* Diagnostics overlay (?debug=1) */}
      <DebugOverlay />
      {/* Native mobile first-launch: server URL required before anything else */}
      {isNativeApp() && !serverUrl && (
        <ServerSetup onSaved={url => setServerUrl(url)} />
      )}
      {!(isNativeApp() && !serverUrl) && (<>
      {/* Server Build / APK version check banner */}
      <UpdateBanner />
      {dataWarning && (
        <div
          role="status"
          className="bg-tertiary-container/20 border-b border-tertiary/40 text-tertiary text-xs font-semibold px-4 py-2 flex items-center gap-2 print:hidden"
        >
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span className="flex-1">{dataWarning}</span>
          <button
            type="button"
            onClick={() => void loadAllData()}
            className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-tertiary/40 px-2 min-h-[32px] hover:bg-tertiary/10"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Réessayer
          </button>
        </div>
      )}
      {/* PWA update banner: new version cached, reload to apply */}
      {pwaUpdateReload && (
        <div className="bg-emerald-700 text-white text-xs font-semibold px-4 py-2 flex items-center justify-center gap-3 print:hidden">
          <span>Une nouvelle version est disponible.</span>
          <button
            type="button"
            onClick={() => pwaUpdateReload()}
            className="bg-white text-emerald-800 font-bold px-3 py-1 rounded-lg"
          >
            Recharger
          </button>
        </div>
      )}
      {/* Shared App Header */}
      <Header
        workspace={workspace}
        onSelectWorkspace={selectWorkspace}
        activeSession={activeSession}
        currentCashier={currentCashier}
        onOpenCashierSwitch={() => setIsCashierSwitchOpen(true)}
        openSessions={openSessions}
        onSelectSession={sess => setActiveSession(sess)}
        syncState={syncState}
        pendingSyncCount={pendingSyncCount}
        reviewSyncCount={reviewSyncCount}
        onManualSync={handleManualSync}
        onOpenCashMovement={() => setIsCashMovementOpen(true)}
        onOpenSessionModal={() => {
          setSessionModalMode('OPEN');
          setIsSessionModalOpen(true);
        }}
        onCloseSessionModal={() => {
          setSessionModalMode('CLOSE');
          setIsSessionModalOpen(true);
        }}
        onLockSession={() => authService.lock()}
      />

      {/* Main View Area */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <AppErrorBoundary variant="view" resetKey={`${workspace}:${posLayout}`}>
          {workspace === 'POS' && posLayout === 'DESKTOP_POS' && (
            <React.Suspense
              fallback={
                <div className="flex-1 min-h-0 flex items-center justify-center bg-surface">
                  <RefreshCw className="w-6 h-6 text-primary animate-spin" />
                </div>
              }
            >
            <DesktopPos
              products={products}
              families={families}
              customers={customers}
              containerTypes={containerTypes}
              activeSession={activeSession}
              onOpenSessionModal={() => {
                setSessionModalMode('OPEN');
                setIsSessionModalOpen(true);
              }}
              onRefreshData={loadAllData}
              onPopDrawer={handlePopDrawer}
              onProcessSale={handleProcessSale}
              onPrintReceipt={saleId => setPrintReceiptSaleId(saleId)}
              onPrintInvoice={saleId => setPrintInvoiceSaleId(saleId)}
              onPrintDeliveryNote={saleId => setPrintDeliveryNoteSaleId(saleId)}
            />
            </React.Suspense>
          )}

          {workspace === 'POS' && posLayout === 'MOBILE_REGISTER' && (
            <React.Suspense
              fallback={
                <div className="flex-1 min-h-0 flex items-center justify-center bg-surface">
                  <RefreshCw className="w-6 h-6 text-primary animate-spin" />
                </div>
              }
            >
            <MobileRegister
              products={products}
              families={families}
              customers={customers}
              containerTypes={containerTypes}
              activeSession={activeSession}
              onOpenSessionModal={() => {
                setSessionModalMode('OPEN');
                setIsSessionModalOpen(true);
              }}
              onRefreshData={loadAllData}
              onPopDrawer={handlePopDrawer}
              onProcessSale={handleProcessSale}
              onPrintReceipt={saleId => setPrintReceiptSaleId(saleId)}
              onPrintInvoice={saleId => setPrintInvoiceSaleId(saleId)}
              onPrintDeliveryNote={saleId => setPrintDeliveryNoteSaleId(saleId)}
            />
            </React.Suspense>
          )}

        {workspace === 'BACKOFFICE' && (
          <React.Suspense
            fallback={
              <div className="flex-1 min-h-0 flex items-center justify-center bg-surface p-6">
                <div className="text-center space-y-2">
                  <RefreshCw className="w-6 h-6 text-primary animate-spin mx-auto" />
                  <p className="text-xs font-semibold text-on-surface-variant">Chargement du back-office…</p>
                </div>
              </div>
            }
          >
          <div className="flex-1 min-h-0 flex flex-col overflow-y-auto">
            <Backoffice
              products={products}
              families={families}
              customers={customers}
              containerTypes={containerTypes}
              activeSession={activeSession}
              onRefreshData={loadAllData}
              onPrintReceipt={saleId => setPrintReceiptSaleId(saleId)}
              onPrintInvoice={saleId => setPrintInvoiceSaleId(saleId)}
              onPrintDeliveryNote={saleId => setPrintDeliveryNoteSaleId(saleId)}
            />
          </div>
          </React.Suspense>
        )}
        </AppErrorBoundary>
      </div>

      <AppErrorBoundary
        variant="modal"
        resetKey={[
          isSessionModalOpen,
          isCashMovementOpen,
          isCashierSwitchOpen,
          isLocked,
          needsModuleSetup,
          printReceiptSaleId,
          printInvoiceSaleId,
          printDeliveryNoteSaleId
        ].join('|')}
      >
      {/* Session Modal (Open / Close Session) */}
      <SessionModal
        isOpen={isSessionModalOpen}
        onClose={() => {
          setIsSessionModalOpen(false);
          loadAllData();
        }}
        mode={sessionModalMode}
        activeSession={activeSession}
        onSessionUpdated={loadAllData}
        currentView={posLayout}
        onSelectSession={sess => {
          setActiveSession(sess);
          loadAllData();
        }}
      />

      {/* Cashier Quick Switch Modal (PIN profile switcher) */}
      <CashierSwitchModal
        isOpen={isCashierSwitchOpen || cashierGateOpen}
        dismissible={!cashierGateOpen}
        onClose={() => setIsCashierSwitchOpen(false)}
        currentCashier={currentCashier}
        onSelectCashier={c => {
          setNeedsCashierIdentity(false);
          setIsCashierSwitchOpen(false);
          setCurrentCashier(c);
          try {
            localStorage.setItem('aljazira_current_cashier', JSON.stringify(c));
          } catch {}
        }}
      />

      {/* Cash Movement Modal (Float / Expense) */}
      <CashMovementModal
        isOpen={isCashMovementOpen}
        onClose={() => setIsCashMovementOpen(false)}
        activeSession={activeSession}
        onSuccess={loadAllData}
      />

      {/* Thermal Receipt Print Modal (58mm) */}
      <ReceiptPrintModal
        isOpen={Boolean(printReceiptSaleId)}
        onClose={() => setPrintReceiptSaleId(null)}
        saleId={printReceiptSaleId}
      />

      {/* A4 Invoice Print Modal */}
      <InvoicePrintModal
        isOpen={Boolean(printInvoiceSaleId)}
        onClose={() => setPrintInvoiceSaleId(null)}
        saleId={printInvoiceSaleId}
      />

      {/* Delivery Note Print Modal (Bon de Livraison) */}
      <DeliveryNotePrintModal
        isOpen={Boolean(printDeliveryNoteSaleId)}
        onClose={() => setPrintDeliveryNoteSaleId(null)}
        saleId={printDeliveryNoteSaleId}
      />

      {/* First-run module setup */}
      <BusinessPresetWizard
        isOpen={
          isShopInfoLoaded &&
          isAuthStatusLoaded &&
          authService.isConfigured() &&
          needsModuleSetup &&
          !isLocked
        }
        onComplete={() => {
          setNeedsModuleSetup(false);
          loadAllData();
        }}
      />

      {/* Lock Screen & PIN Unlock Modal */}
      <LockScreenModal
        isLocked={isLocked}
        onUnlocked={() => setIsLocked(false)}
      />
      </AppErrorBoundary>
      </>)}
    </div>
  );
}

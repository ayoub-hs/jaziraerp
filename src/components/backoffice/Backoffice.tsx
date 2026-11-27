import React, { useState, useEffect } from 'react';
import { RefreshCw } from 'lucide-react';
import type { 
  SkuCatalogItem,
  Customer, 
  Supplier, 
  ContainerType, 
  RegisterSession, 
  ClientOrder
} from '../../types/index.js';
import { BackofficeNav } from './BackofficeNav.js';
import { InventoryAdjustmentModal } from './InventoryAdjustmentModal.js';
import { ManageCategoriesModal } from './ManageCategoriesModal.js';
import { PreparationSlipModal } from './PreparationSlipModal.js';
import { OrderConversionModal } from './OrderConversionModal.js';
import { getShopInfo, subscribeShopInfo } from '../../services/shopInfo.js';
import { DEFAULT_SHOP_NAME, shopInitial } from '../../../shared/branding.js';
import { isModuleEnabled } from '../../services/modules.js';
import {
  ADMIN_LOGIN_REQUIRED_EVENT,
  getAdminSession,
  logoutAdmin,
  subscribeAdminSession,
  type AdminSessionInfo
} from '../../services/adminSession.js';
import { capabilitiesForAdmin, type Capabilities } from '../../services/capabilities.js';
import { AdminLoginModal } from '../shared/AdminLoginModal.js';
import { SupportModal } from './SupportModal.js';
import {
  backofficeTabPath,
  readBackofficeTabFromPath,
  type BackofficeTab
} from '../../utils/backofficeRoute.js';

const CatalogV2Tab = React.lazy(() =>
  import('./tabs/CatalogV2Tab.js').then(module => ({ default: module.CatalogV2Tab }))
);
const DashboardTab = React.lazy(() =>
  import('./tabs/DashboardTab.js').then(module => ({ default: module.DashboardTab }))
);
const ProductionV2Tab = React.lazy(() =>
  import('./tabs/ProductionV2Tab.js').then(module => ({ default: module.ProductionV2Tab }))
);
const CustomersTab = React.lazy(() =>
  import('./tabs/CustomersTab.js').then(module => ({ default: module.CustomersTab }))
);
const SuppliersTab = React.lazy(() =>
  import('./tabs/SuppliersTab.js').then(module => ({ default: module.SuppliersTab }))
);
const ContainersTab = React.lazy(() =>
  import('./tabs/ContainersTab.js').then(module => ({ default: module.ContainersTab }))
);
const SessionsTab = React.lazy(() =>
  import('./tabs/SessionsTab.js').then(module => ({ default: module.SessionsTab }))
);
const SecurityTab = React.lazy(() =>
  import('./tabs/SecurityTab.js').then(module => ({ default: module.SecurityTab }))
);
const AccountingTab = React.lazy(() =>
  import('./tabs/AccountingTab.js').then(module => ({ default: module.AccountingTab }))
);
const SettingsTab = React.lazy(() =>
  import('./tabs/SettingsTab.js').then(module => ({ default: module.SettingsTab }))
);
const ReportsTab = React.lazy(() =>
  import('./ReportsTab.js').then(module => ({ default: module.ReportsTab }))
);
const SalesHistoryTab = React.lazy(() =>
  import('./SalesHistoryTab.js').then(module => ({ default: module.SalesHistoryTab }))
);
const OrdersTab = React.lazy(() =>
  import('./OrdersTab.js').then(module => ({ default: module.OrdersTab }))
);
const CommercialPaperView = React.lazy(() =>
  import('./CommercialPaperView.js').then(module => ({ default: module.CommercialPaperView }))
);
const WithholdingView = React.lazy(() =>
  import('./WithholdingView.js').then(module => ({ default: module.WithholdingView }))
);
const ModuleArchivesView = React.lazy(() =>
  import('./ModuleArchivesView.js').then(module => ({ default: module.ModuleArchivesView }))
);
const CashiersView = React.lazy(() =>
  import('./CashiersView.js').then(module => ({ default: module.CashiersView }))
);
const BackupManager = React.lazy(() =>
  import('./BackupManager.js').then(module => ({ default: module.BackupManager }))
);

interface BackofficeProps {
  skus: SkuCatalogItem[];
  customers: Customer[];
  containerTypes: ContainerType[];
  onRefreshData: () => void;
  activeSession?: RegisterSession | null;
  capabilities?: Capabilities | null;
  onPrintReceipt?: (saleId: string) => void;
  onPrintInvoice?: (saleId: string) => void;
  onPrintDeliveryNote?: (saleId: string) => void;
}

const ADMIN_ONLY_TABS = new Set<BackofficeTab>([
  'DASHBOARD',
  'SUPPLIERS',
  'COMMERCIAL_PAPER',
  'ACCOUNTING',
  'MATERIALS',
  'PRODUCTION',
  'CONTAINERS',
  'WITHHOLDING',
  'CASHIERS',
  'SESSIONS',
  'SECURITY',
  'REPORTS',
  'BACKUPS',
  'SETTINGS',
  'ARCHIVES'
]);


export const Backoffice: React.FC<BackofficeProps> = ({
  skus,
  customers,
  containerTypes,
  onRefreshData,
  activeSession,
  capabilities,
  onPrintReceipt,
  onPrintInvoice,
  onPrintDeliveryNote
}) => {
  const [shopName, setShopName] = useState(() => getShopInfo().shop_name || DEFAULT_SHOP_NAME);
  useEffect(() => subscribeShopInfo(info => {
    setShopName(info.shop_name || DEFAULT_SHOP_NAME);
  }), []);
  useEffect(() => {
    document.title = `${shopName} — Back-office`;
  }, [shopName]);
  const brandInitial = shopInitial(shopName);
  const [activeTab, setActiveTab] = useState<BackofficeTab>(() => {
    if (typeof window !== 'undefined') {
      return readBackofficeTabFromPath(window.location.pathname) || 'DASHBOARD';
    }
    return 'DASHBOARD';
  });

  const selectTab = (tab: BackofficeTab) => {
    setActiveTab(tab);
    if (typeof window !== 'undefined' && window.history?.pushState) {
      const path = backofficeTabPath(tab);
      if (window.location.pathname !== path) {
        window.history.pushState({ view: 'BACKOFFICE', tab }, '', path);
      }
    }
  };

  // Permission/module fallbacks change the tab programmatically: keep the URL
  // in step without adding a history entry the cashier never asked for.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const path = backofficeTabPath(activeTab);
    if (window.location.pathname !== path) {
      window.history.replaceState({ view: 'BACKOFFICE', tab: activeTab }, '', path);
    }
  }, [activeTab]);

  // Browser back/forward between back-office tabs.
  useEffect(() => {
    const onPopState = () => {
      const tab = readBackofficeTabFromPath(window.location.pathname);
      if (tab) setActiveTab(tab);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const [adminSession, setAdminSession] = useState<AdminSessionInfo | null>(() => getAdminSession());
  const [isAdminLoginOpen, setIsAdminLoginOpen] = useState(false);
  const [isSupportOpen, setIsSupportOpen] = useState(false);
  const isAdmin = adminSession?.role === 'ADMIN';
  const caps = capabilities || capabilitiesForAdmin(isAdmin);
  const canManageOrders = Boolean(adminSession);

  useEffect(() => {
    if (!canManageOrders && activeTab === 'ORDERS') {
      setActiveTab('CATALOG');
    }
  }, [canManageOrders, activeTab]);

  useEffect(() => {
    return subscribeAdminSession(setAdminSession);
  }, []);

  useEffect(() => {
    const openLogin = () => setIsAdminLoginOpen(true);
    window.addEventListener(ADMIN_LOGIN_REQUIRED_EVENT, openLogin);
    return () => window.removeEventListener(ADMIN_LOGIN_REQUIRED_EVENT, openLogin);
  }, []);

  useEffect(() => {
    if (!isAdmin && (activeTab === 'DASHBOARD' || activeTab === 'SECURITY')) setActiveTab('SALES');
  }, [isAdmin, activeTab]);

  useEffect(() => {
    return subscribeShopInfo(() => {
      const manufacturingTab =
        activeTab === 'MATERIALS' || activeTab === 'PRODUCTION' || activeTab === 'CONTAINERS';
      if (manufacturingTab && !isModuleEnabled('manufacturing')) {
        setActiveTab('CATALOG');
      } else if (activeTab === 'ACCOUNTING' && !isModuleEnabled('management_reporting')) {
        setActiveTab('CATALOG');
      } else if (
        activeTab === 'ARCHIVES' &&
        isModuleEnabled('manufacturing') &&
        isModuleEnabled('management_reporting')
      ) {
        setActiveTab('CATALOG');
      }
    });
  }, [activeTab]);

  // Module states
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);

  // New Creation & Adjustment Modals
  const [isInventoryAdjustmentOpen, setIsInventoryAdjustmentOpen] = useState(false);
  const [isCategoriesModalOpen, setIsCategoriesModalOpen] = useState(false);

  // Client Orders Modals
  const [orderForPreparationSlip, setOrderForPreparationSlip] = useState<ClientOrder | null>(null);
  const [orderToConvert, setOrderToConvert] = useState<ClientOrder | null>(null);

  // Modals & Wizards

  // History / Audit states (Section D)
  const [inventoryAdjustments, setInventoryAdjustments] = useState<any[]>([]);
  const [stockMovements, setStockMovements] = useState<any[]>([]);

  useEffect(() => {
    loadBackofficeData();
  }, [activeTab]);

  // Initial preload of reference data for modal pickers. A cashier has no
  // purchasing read access, so do not fire a forbidden request.
  useEffect(() => {
    if (!isAdmin) return;
    const fetchCommon = async () => {
      try {
        const supRes = await fetch('/api/suppliers');
        if (supRes.ok) setSuppliers(await supRes.json());
      } catch (err) {
        console.warn('Failed to preload reference data:', err);
      }
    };
    fetchCommon();
  }, [isAdmin]);

  const loadBackofficeData = async () => {
    try {
      if (activeTab === 'SUPPLIERS') {
        const supRes = await fetch('/api/suppliers');
        if (supRes.ok) setSuppliers(await supRes.json());
      }
    } catch (err) {
      console.warn('Error loading backoffice data:', err);
    }
  };

  if (!isAdmin && ADMIN_ONLY_TABS.has(activeTab)) {
    return (
      <div className="min-h-screen bg-surface text-on-surface flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl border border-warning/30 bg-warning/10 p-5 space-y-3">
          <h1 className="text-lg font-black">Accès administrateur requis</h1>
          <p className="text-sm text-on-surface-variant">
            Cette section est réservée à un administrateur. Votre session caissier reste active.
          </p>
          <div className="flex flex-wrap gap-2">
            <a
              href="/backoffice/sales"
              className="min-h-[44px] px-4 rounded-xl bg-primary-container text-on-primary-container font-bold flex items-center"
            >
              Retour aux ventes
            </a>
            <a
              href="/"
              className="min-h-[44px] px-4 rounded-xl border border-surface-container-highest/60 font-bold flex items-center"
            >
              Retour à la caisse
            </a>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col md:flex-row bg-surface overflow-hidden">
      <BackofficeNav
        shopName={shopName}
        brandInitial={brandInitial}
        activeTab={activeTab}
        onSelectTab={selectTab}
        isAdmin={isAdmin}
        capabilities={caps}
        canManageOrders={canManageOrders}
        adminName={adminSession?.name}
        onLogout={async () => {
          await logoutAdmin();
          setAdminSession(null);
          if (
            activeTab === 'SALES' ||
            activeTab === 'ORDERS' ||
            activeTab === 'CASHIERS' ||
            activeTab === 'SESSIONS' ||
            activeTab === 'SECURITY' ||
            activeTab === 'SETTINGS' ||
            activeTab === 'BACKUPS' ||
            activeTab === 'REPORTS' ||
            activeTab === 'WITHHOLDING'
          ) {
            selectTab('CATALOG');
          }
        }}
        onOpenAdminLogin={() => setIsAdminLoginOpen(true)}
        onOpenSupport={() => setIsSupportOpen(true)}
      />

      {/* Main Content Pane */}
      <main className="flex-1 p-4 md:p-6 overflow-y-auto">
        <React.Suspense
          fallback={
            <div className="flex items-center justify-center py-24 text-on-surface-variant">
              <RefreshCw className="w-6 h-6 animate-spin text-primary" />
            </div>
          }
        >
        {/* Dashboard */}
        {activeTab === 'DASHBOARD' && <DashboardTab />}

        {/* 0. SALES TAB */}
        {activeTab === 'SALES' && (
          <SalesHistoryTab
            onPrintReceipt={onPrintReceipt || (() => {})}
            onPrintInvoice={onPrintInvoice || (() => {})}
            onPrintDeliveryNote={onPrintDeliveryNote}
          />
        )}

        {/* 0b. ORDERS TAB */}
        {activeTab === 'ORDERS' && canManageOrders && (
          <OrdersTab
            skus={skus}
            customers={customers}
            containerTypes={containerTypes}
            onConvertOrder={setOrderToConvert}
            onPrintPreparationSlip={setOrderForPreparationSlip}
            readOnly={!isModuleEnabled('online_ordering')}
            canCancel={isAdmin}
            canManagePortalToken={isAdmin}
          />
        )}

        {/* 1. CATALOG TAB */}
        {activeTab === 'CATALOG' && (
          <CatalogV2Tab isAdmin={isAdmin} />
        )}

        {/* 2. MATERIALS TAB */}
        {activeTab === 'MATERIALS' && (
          <CatalogV2Tab isAdmin={isAdmin} mode="MATERIALS" />
        )}

        {/* 3. PRODUCTION TAB */}
        {activeTab === 'PRODUCTION' && (
          <ProductionV2Tab isAdmin={isAdmin} />
        )}

        {/* 4. CUSTOMERS TAB */}
        {activeTab === 'CUSTOMERS' && (
          <CustomersTab
            customers={customers}
            onRefreshData={onRefreshData}
            onRefresh={loadBackofficeData}
          />
        )}

        {/* 5. SUPPLIERS TAB */}
        {activeTab === 'SUPPLIERS' && (
          <SuppliersTab
            suppliers={suppliers}
            skus={skus}
            onRefreshData={onRefreshData}
            onRefresh={loadBackofficeData}
          />
        )}

        {/* 6. CONTAINERS TAB */}
        {activeTab === 'CONTAINERS' && (
          <ContainersTab
            containerTypes={containerTypes}
            customers={customers}
            onRefreshData={onRefreshData}
          />
        )}

        {/* 7. REGISTER SESSIONS TAB */}
        {activeTab === 'SESSIONS' && isAdmin && <SessionsTab />}

        {/* 8. ACCOUNTING TAB */}
        {activeTab === 'ACCOUNTING' && (
          <AccountingTab
            activeSessionId={activeSession?.id}
            onRefreshData={onRefreshData}
            onRefresh={loadBackofficeData}
            onOpenInventoryAdjustment={() => setIsInventoryAdjustmentOpen(true)}
          />
        )}

        {/* 8b. COMMERCIAL_PAPER TAB */}
        {activeTab === 'COMMERCIAL_PAPER' && (
          <CommercialPaperView
            customers={customers}
            suppliers={suppliers}
            onRefreshData={onRefreshData}
            readOnly={!isModuleEnabled('commercial_paper')}
          />
        )}

        {/* 8c. TEJ & WITHHOLDING TAB */}
        {activeTab === 'WITHHOLDING' && isAdmin && (
          <WithholdingView
            customers={customers}
            suppliers={suppliers}
            onRefreshData={onRefreshData}
            readOnly={!isModuleEnabled('tej_withholding')}
          />
        )}

        {/* 8d. CASHIERS TAB */}
        {activeTab === 'CASHIERS' && isAdmin && <CashiersView />}

        {/* 8d-bis. SECURITY & AUDIT TAB */}
        {activeTab === 'SECURITY' && isAdmin && <SecurityTab />}

        {/* 8e. READ-ONLY MODULE ARCHIVES */}
        {activeTab === 'ARCHIVES' && isAdmin && (
          <ModuleArchivesView
            showManufacturing={!isModuleEnabled('manufacturing')}
            showAccounting={!isModuleEnabled('management_reporting')}
          />
        )}

        {/* 9. REPORTS TAB */}
        {activeTab === 'REPORTS' && <ReportsTab />}

        {/* 10. BACKUPS TAB */}
        {activeTab === 'BACKUPS' && isAdmin && <BackupManager />}

        {/* 11. SETTINGS TAB */}
        {activeTab === 'SETTINGS' && isAdmin && <SettingsTab />}
        </React.Suspense>
      </main>

      <AdminLoginModal
        isOpen={isAdminLoginOpen}
        onClose={() => setIsAdminLoginOpen(false)}
        onSuccess={session => {
          setAdminSession(session);
          setIsAdminLoginOpen(false);
        }}
      />
      <SupportModal isOpen={isSupportOpen} onClose={() => setIsSupportOpen(false)} />

      {/* 7. Inventory Stock Adjustment Modal */}
      <InventoryAdjustmentModal
        isOpen={isInventoryAdjustmentOpen}
        onClose={() => setIsInventoryAdjustmentOpen(false)}
        onSuccess={() => {
          onRefreshData();
          loadBackofficeData();
        }}
        skus={skus}
      />

      {/* Central Category Management Modal */}
      <ManageCategoriesModal
        isOpen={isCategoriesModalOpen}
        onClose={() => setIsCategoriesModalOpen(false)}
        onSuccess={() => {
          onRefreshData();
          loadBackofficeData();
        }}
      />

      {/* Batch Cost & Size Volume Backfill Modal */}


      {/* Preparation Slip Print Modal */}
      <PreparationSlipModal
        isOpen={Boolean(orderForPreparationSlip)}
        onClose={() => setOrderForPreparationSlip(null)}
        order={orderForPreparationSlip}
      />

      {/* Order Conversion Modal */}
      <OrderConversionModal
        isOpen={Boolean(orderToConvert)}
        onClose={() => {
          setOrderToConvert(null);
          onRefreshData();
          loadBackofficeData();
        }}
        order={orderToConvert}
        containerTypes={containerTypes}
        onSuccess={() => {
          onRefreshData();
          loadBackofficeData();
        }}
        onPrintDeliveryNote={onPrintDeliveryNote}
      />

    </div>
  );
};

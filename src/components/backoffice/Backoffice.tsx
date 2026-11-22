import React, { useState, useEffect, useRef } from 'react';
import { 
  Package, 
  FlaskConical, 
  Layers, 
  Users, 
  Truck, 
  Box, 
  History, 
  TrendingUp, 
  TrendingDown,
  PieChart,
  Plus, 
  AlertTriangle, 
  Check, 
  Search, 
  DollarSign, 
  Printer, 
  Download,
  Calendar,
  CreditCard,
  Wallet,
  Database,
  Scale,
  Receipt,
  ArrowUpRight,
  Edit2,
  Eye,
  FileText,
  Trash2,
  Settings,
  BarChart3,
  Calculator,
  ShoppingBag,
  X,
  Landmark,
  FileCheck,
  UserCheck,
  ShieldCheck,
  Archive
} from 'lucide-react';
import type { 
  Product, 
  ProductFamily, 
  Customer, 
  Supplier, 
  ContainerType, 
  RawMaterial, 
  Formulation, 
  RegisterSession, 
  DebtTicket, 
  SupplierDebtTicket,
  ClientOrder
} from '../../types/index.js';
import { formatMoney, formatDate, formatDateTime } from '../../utils/formatters.js';
import { BackupManager } from './BackupManager.js';
import { BatchCostBackfillModal } from './BatchCostBackfillModal.js';
import { CatalogTab } from './tabs/CatalogTab.js';
import { SuppliersTab } from './tabs/SuppliersTab.js';
import { CustomersTab } from './tabs/CustomersTab.js';
import { MaterialsTab } from './tabs/MaterialsTab.js';
import { ProductionTab } from './tabs/ProductionTab.js';
import { ContainersTab } from './tabs/ContainersTab.js';
import { SessionsTab } from './tabs/SessionsTab.js';
import { InventoryAdjustmentModal } from './InventoryAdjustmentModal.js';
import { CreateExpenseModal } from './CreateExpenseModal.js';
import { ManageCategoriesModal } from './ManageCategoriesModal.js';
import { ReportsTab } from './ReportsTab.js';
import { ShopSettingsPanel } from './ShopSettingsPanel.js';
import { TaxSettingsPanel } from './TaxSettingsPanel.js';
import { FiscalPeriodsPanel } from './FiscalPeriodsPanel.js';
import { SalesHistoryTab } from './SalesHistoryTab.js';
import { BatchDetailModal } from './BatchDetailModal.js';
import { OrdersTab } from './OrdersTab.js';
import { PreparationSlipModal } from './PreparationSlipModal.js';
import { OrderConversionModal } from './OrderConversionModal.js';
import { CommercialPaperView } from './CommercialPaperView.js';
import { WithholdingView } from './WithholdingView.js';
import { ModuleArchivesView } from './ModuleArchivesView.js';
import { CashiersView } from './CashiersView.js';
import { useRequestKey } from '../../hooks/useRequestKey.js';
import { useConfirmDelete } from '../../hooks/useConfirmDelete.js';
import { getShopInfo, subscribeShopInfo } from '../../services/shopInfo.js';
import { DEFAULT_SHOP_NAME, shopInitial } from '../../../shared/branding.js';
import { isModuleEnabled } from '../../services/modules.js';
import {
  getAdminSession,
  logoutAdmin,
  subscribeAdminSession,
  type AdminSessionInfo
} from '../../services/adminSession.js';
import { AdminLoginModal } from '../shared/AdminLoginModal.js';
import {
  backofficeTabPath,
  readBackofficeTabFromPath,
  type BackofficeTab
} from '../../utils/backofficeRoute.js';

interface BackofficeProps {
  products: Product[];
  families: ProductFamily[];
  customers: Customer[];
  containerTypes: ContainerType[];
  onRefreshData: () => void;
  activeSession?: RegisterSession | null;
  onPrintReceipt?: (saleId: string) => void;
  onPrintInvoice?: (saleId: string) => void;
  onPrintDeliveryNote?: (saleId: string) => void;
}

export const Backoffice: React.FC<BackofficeProps> = ({
  products,
  families,
  customers,
  containerTypes,
  onRefreshData,
  activeSession,
  onPrintReceipt,
  onPrintInvoice,
  onPrintDeliveryNote
}) => {
  const [shopName, setShopName] = useState(() => getShopInfo().shop_name || DEFAULT_SHOP_NAME);
  useEffect(() => subscribeShopInfo(info => {
    setShopName(info.shop_name || DEFAULT_SHOP_NAME);
  }), []);
  const brandInitial = shopInitial(shopName);
  const [activeTab, setActiveTab] = useState<BackofficeTab>(() => {
    if (typeof window !== 'undefined') {
      return readBackofficeTabFromPath(window.location.pathname) || 'CATALOG';
    }
    return 'CATALOG';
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
  const isAdmin = adminSession?.role === 'ADMIN';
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
    if (
      !isAdmin &&
      (activeTab === 'ARCHIVES' ||
        activeTab === 'CASHIERS' ||
        activeTab === 'SESSIONS' ||
        activeTab === 'SETTINGS' ||
        activeTab === 'BACKUPS' ||
        activeTab === 'REPORTS' ||
        activeTab === 'WITHHOLDING')
    ) {
      setActiveTab('CATALOG');
    }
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
  const [materials, setMaterials] = useState<RawMaterial[]>([]);
  const [formulations, setFormulations] = useState<Formulation[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [accountingData, setAccountingData] = useState<any>(null);

  // New Creation & Adjustment Modals
  const [isInventoryAdjustmentOpen, setIsInventoryAdjustmentOpen] = useState(false);
  const [inventoryAdjDefaultType, setInventoryAdjDefaultType] = useState<'PRODUCT' | 'RAW_MATERIAL'>('PRODUCT');
  const [isCreateExpenseOpen, setIsCreateExpenseOpen] = useState(false);
  const [isCategoriesModalOpen, setIsCategoriesModalOpen] = useState(false);

  // Client Orders Modals
  const [orderForPreparationSlip, setOrderForPreparationSlip] = useState<ClientOrder | null>(null);
  const [orderToConvert, setOrderToConvert] = useState<ClientOrder | null>(null);

  // Modals & Wizards
  const [isBatchCostModalOpen, setIsBatchCostModalOpen] = useState(false);

  // Supplier Payment / Purchase state

  // Customer debt payment & top-up

  // Supplier ledger drill-down & debt payment

  // Batch Wizard state

  // Edit states for CRUD modals (Section C)

  // History / Audit states (Section D)
  const [batchDetailId, setBatchDetailId] = useState<string | null>(null);
  const [expensesHistory, setExpensesHistory] = useState<any[]>([]);
  const [inventoryAdjustments, setInventoryAdjustments] = useState<any[]>([]);
  const [stockMovements, setStockMovements] = useState<any[]>([]);

  // Search & Low Stock Filter States (Item 4)
  const [expenseSearch, setExpenseSearch] = useState('');
  const [expenseCategoryFilter, setExpenseCategoryFilter] = useState('ALL');

  // Persistent Counters Management

  useEffect(() => {
    loadBackofficeData();
  }, [activeTab]);

  // Initial preload of reference data for modal pickers
  useEffect(() => {
    const fetchCommon = async () => {
      try {
        const [matRes, formRes, supRes] = await Promise.all([
          fetch('/api/materials'),
          fetch('/api/formulations'),
          fetch('/api/suppliers')
        ]);
        if (matRes.ok) setMaterials(await matRes.json());
        if (formRes.ok) setFormulations(await formRes.json());
        if (supRes.ok) setSuppliers(await supRes.json());
      } catch (err) {
        console.warn('Failed to preload reference data:', err);
      }
    };
    fetchCommon();
  }, []);

  const loadBackofficeData = async () => {
    try {
      if (activeTab === 'MATERIALS' || activeTab === 'PRODUCTION') {
        const [matRes, formRes, supRes, adjRes, movRes] = await Promise.all([
          fetch('/api/materials'),
          fetch('/api/formulations'),
          fetch('/api/suppliers'),
          fetch('/api/inventory/adjustments'),
          fetch('/api/inventory/movements?limit=200')
        ]);
        if (matRes.ok) setMaterials(await matRes.json());
        if (formRes.ok) setFormulations(await formRes.json());
        if (supRes.ok) setSuppliers(await supRes.json());
        if (adjRes.ok) setInventoryAdjustments(await adjRes.json());
        if (movRes.ok) setStockMovements(await movRes.json());
      }
      if (activeTab === 'PRODUCTION') {
        const formRes = await fetch('/api/formulations');
        if (formRes.ok) setFormulations(await formRes.json());
      }
      if (activeTab === 'SUPPLIERS') {
        const [supRes, matRes] = await Promise.all([
          fetch('/api/suppliers'),
          fetch('/api/materials')
        ]);
        if (supRes.ok) setSuppliers(await supRes.json());
        if (matRes.ok) setMaterials(await matRes.json());
      }
      if (activeTab === 'ACCOUNTING') {
        const [cfRes, svRes, matRes, expRes] = await Promise.all([
          fetch('/api/accounting/cash-flow'),
          fetch('/api/accounting/stock-valuation'),
          fetch('/api/materials'),
          fetch('/api/accounting/expenses')
        ]);
        const cf = cfRes.ok ? await cfRes.json() : null;
        const sv = svRes.ok ? await svRes.json() : null;
        if (matRes.ok) setMaterials(await matRes.json());
        if (expRes.ok) setExpensesHistory(await expRes.json());
        setAccountingData({ cashFlow: cf, stockValuation: sv });
      }
    } catch (err) {
      console.warn('Error loading backoffice data:', err);
    }
  };

  // Delete Confirmation State & Handlers
  const { confirmDelete, confirmDeleteModal } = useConfirmDelete();

  const handleDeleteExpense = (exp: any) => {
    confirmDelete({
      title: 'Supprimer la Dépense',
      itemName: `${exp.category} (${formatMoney(exp.amount)})`,
      message: `Êtes-vous sûr de vouloir supprimer cette dépense de ${formatMoney(exp.amount)} ?`,
      onConfirm: async () => {
        const res = await fetch(`/api/accounting/expenses/${exp.id}`, { method: 'DELETE' });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Échec de la suppression de la dépense');
        }
        loadBackofficeData();
      }
    });
  };

  const getNavTabClass = (tab: BackofficeTab) =>
    `flex items-center gap-2.5 px-3 py-2 rounded-xl transition-all whitespace-nowrap text-xs font-semibold ${
      activeTab === tab
        ? 'bg-primary-container text-on-primary-container shadow-[0_0_20px_0_rgba(16,185,129,0.25)] font-bold'
        : 'text-on-surface-variant hover:bg-surface-container hover:text-on-surface'
    }`;

  return (
    <div className="flex-1 flex flex-col md:flex-row bg-surface overflow-hidden">
      {/* Sidebar Navigation */}
      <aside className="w-full md:w-60 bg-surface-container-low text-on-surface flex md:flex-col shrink-0 overflow-x-auto border-r border-surface-container-high/80">
        <div className="p-3.5 border-b border-surface-container-high/60 hidden md:flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-primary-container flex items-center justify-center text-on-primary-container font-black text-sm shadow-[0_0_15px_rgba(16,185,129,0.3)]">
            {brandInitial}
          </div>
          <div className="flex flex-col">
            <span className="font-headline font-bold text-sm text-on-surface leading-tight">{shopName}</span>
            <span className="text-[10px] font-bold text-primary uppercase tracking-widest">Back-Office ERP</span>
          </div>
        </div>
        <nav className="flex md:flex-col p-2 gap-1 text-xs font-semibold">
          <button
            onClick={() => selectTab('SALES')}
            className={getNavTabClass('SALES')}
          >
            <Receipt className="w-4 h-4" />
            <span>Ventes</span>
          </button>
          {canManageOrders && (
            <button
              onClick={() => selectTab('ORDERS')}
              className={getNavTabClass('ORDERS')}
            >
              <ShoppingBag className="w-4 h-4" />
              <span>Commandes</span>
            </button>
          )}
          <button
            onClick={() => selectTab('CATALOG')}
            className={getNavTabClass('CATALOG')}
          >
            <Package className="w-4 h-4" />
            <span>Catalogue & Articles</span>
          </button>
          {isModuleEnabled('manufacturing') && (
            <>
              <button
                onClick={() => selectTab('MATERIALS')}
                className={getNavTabClass('MATERIALS')}
              >
                <FlaskConical className="w-4 h-4" />
                <span>Matières Premières</span>
              </button>
              <button
                onClick={() => selectTab('PRODUCTION')}
                className={getNavTabClass('PRODUCTION')}
              >
                <Layers className="w-4 h-4" />
                <span>Production</span>
              </button>
            </>
          )}
          <button
            onClick={() => selectTab('CUSTOMERS')}
            className={getNavTabClass('CUSTOMERS')}
          >
            <Users className="w-4 h-4" />
            <span>Clients & Créances</span>
          </button>
          <button
            onClick={() => selectTab('SUPPLIERS')}
            className={getNavTabClass('SUPPLIERS')}
          >
            <Truck className="w-4 h-4" />
            <span>Fournisseurs & Achats</span>
          </button>
          {isModuleEnabled('manufacturing') && (
            <button
              onClick={() => selectTab('CONTAINERS')}
              className={getNavTabClass('CONTAINERS')}
            >
              <Box className="w-4 h-4" />
              <span>Consignes</span>
            </button>
          )}
          <button
            onClick={() => selectTab('COMMERCIAL_PAPER')}
            className={getNavTabClass('COMMERCIAL_PAPER')}
          >
            <Landmark className="w-4 h-4" />
            <span>Effets (Chèques/Traites)</span>
          </button>
          {isAdmin && (
            <button
              onClick={() => selectTab('WITHHOLDING')}
              className={getNavTabClass('WITHHOLDING')}
            >
              <Receipt className="w-4 h-4" />
              <span>TEJ & Retenues</span>
            </button>
          )}
          {isAdmin && (
            <>
              <button
                onClick={() => selectTab('CASHIERS')}
                className={getNavTabClass('CASHIERS')}
              >
                <UserCheck className="w-4 h-4" />
                <span>Caissiers</span>
              </button>
              <button
                onClick={() => selectTab('SESSIONS')}
                className={getNavTabClass('SESSIONS')}
              >
                <History className="w-4 h-4" />
                <span>Clôtures de Caisse</span>
              </button>
            </>
          )}
          {isModuleEnabled('management_reporting') && (
            <button
              onClick={() => selectTab('ACCOUNTING')}
              className={getNavTabClass('ACCOUNTING')}
            >
              <TrendingUp className="w-4 h-4" />
              <span>Grand Livre</span>
            </button>
          )}
          {isAdmin && (!isModuleEnabled('manufacturing') || !isModuleEnabled('management_reporting')) && (
            <button
              onClick={() => selectTab('ARCHIVES')}
              className={getNavTabClass('ARCHIVES')}
            >
              <Archive className="w-4 h-4" />
              <span>Archives Modules</span>
            </button>
          )}
          {isAdmin && (
            <button
              onClick={() => selectTab('REPORTS')}
              className={getNavTabClass('REPORTS')}
            >
              <BarChart3 className="w-4 h-4" />
              <span>Rapports</span>
            </button>
          )}
          {isAdmin && (
            <>
              <button
                onClick={() => selectTab('BACKUPS')}
                className={getNavTabClass('BACKUPS')}
              >
                <Database className="w-4 h-4" />
                <span>Sauvegardes</span>
              </button>
              <button
                onClick={() => selectTab('SETTINGS')}
                className={getNavTabClass('SETTINGS')}
              >
                <Settings className="w-4 h-4" />
                <span>Paramètres</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => {
              if (isAdmin) {
                void logoutAdmin().then(() => {
                  setAdminSession(null);
                  if (
                    activeTab === 'ORDERS' ||
                    activeTab === 'CASHIERS' ||
                    activeTab === 'SESSIONS' ||
                    activeTab === 'SETTINGS' ||
                    activeTab === 'BACKUPS' ||
                    activeTab === 'REPORTS' ||
                    activeTab === 'WITHHOLDING'
                  ) {
                    setActiveTab('CATALOG');
                  }
                });
              } else {
                setIsAdminLoginOpen(true);
              }
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-bold text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high border border-surface-container-highest/60 transition-colors cursor-pointer mt-2"
          >
            <ShieldCheck className="w-4 h-4" />
            <span>
              {isAdmin
                ? `Admin · ${adminSession?.name || 'Connecté'}`
                : 'Connexion administrateur'}
            </span>
          </button>
        </nav>
      </aside>

      {/* Main Content Pane */}
      <main className="flex-1 p-4 md:p-6 overflow-y-auto">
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
            products={products}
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
          <CatalogTab
            shopName={shopName}
            products={products}
            families={families}
            formulations={formulations}
            containerTypes={containerTypes}
            onRefreshData={onRefreshData}
            onOpenCategories={() => setIsCategoriesModalOpen(true)}
            onOpenBatchCost={() => setIsBatchCostModalOpen(true)}
            onOpenInventoryAdjustment={type => {
              setInventoryAdjDefaultType(type);
              setIsInventoryAdjustmentOpen(true);
            }}
          />
        )}

        {/* 2. MATERIALS TAB */}
        {activeTab === 'MATERIALS' && (
          <MaterialsTab
            materials={materials}
            suppliers={suppliers}
            inventoryAdjustments={inventoryAdjustments}
            stockMovements={stockMovements}
            onRefreshData={onRefreshData}
            onRefresh={loadBackofficeData}
            onOpenCategories={() => setIsCategoriesModalOpen(true)}
            onOpenInventoryAdjustment={type => {
              setInventoryAdjDefaultType(type);
              setIsInventoryAdjustmentOpen(true);
            }}
          />
        )}

        {/* 3. PRODUCTION WIZARD TAB */}
        {activeTab === 'PRODUCTION' && (
          <ProductionTab
            products={products}
            families={families}
            formulations={formulations}
            materials={materials}
            onRefreshData={onRefreshData}
            onRefresh={loadBackofficeData}
            onOpenBatchCost={() => setIsBatchCostModalOpen(true)}
            onOpenBatchDetail={setBatchDetailId}
          />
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
            products={products}
            materials={materials}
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
          <div className="space-y-6">
            <div className="flex flex-wrap justify-between items-center gap-3">
              <div>
                <h2 className="text-lg font-black text-on-surface flex items-center gap-2">
                  <Calculator className="w-5 h-5 text-indigo-400" />
                  Grand Livre & Flux Financiers
                </h2>
                <p className="text-xs text-on-surface-variant">Flux de trésorerie réels, analyse des dépenses d'exploitation et valorisation des stocks au coût d'achat</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    setInventoryAdjDefaultType('PRODUCT');
                    setIsInventoryAdjustmentOpen(true);
                  }}
                  className="flex items-center gap-1.5 bg-surface-container-high hover:bg-surface-container-highest text-on-surface text-xs font-bold px-3 py-2 rounded-xl transition-colors border border-surface-container-highest/60"
                >
                  <Scale className="w-4 h-4 text-on-surface-variant" />
                  Ajustement de Stock
                </button>
                <button
                  onClick={() => setIsCreateExpenseOpen(true)}
                  className="flex items-center gap-1.5 bg-rose-700 hover:bg-rose-800 text-white font-bold px-3.5 py-2 rounded-xl text-xs shadow transition-colors"
                >
                  <Receipt className="w-4 h-4" />
                  + Nouvelle Dépense
                </button>
              </div>
            </div>

            {accountingData && (() => {
              const cf = accountingData.cashFlow || {};
              const sv = accountingData.stockValuation || {};
              const totalIn = cf.total_inflow || 0;
              const totalOut = cf.total_outflow || 0;
              const netFlow = cf.net_cash_flow ?? (totalIn - totalOut);
              const cashSales = cf.money_in?.sales_cash || 0;
              const debtCollections = cf.money_in?.customer_debt_repayments || 0;
              const walletTopUps = cf.money_in?.wallet_top_ups || 0;

              const paidPurchases = cf.money_out?.paid_purchases || 0;
              const supplierDebtPaid = cf.money_out?.supplier_debt_repayments || 0;
              const generalExpenses = cf.money_out?.general_expenses || 0;
              const cashRefunds = cf.money_out?.cash_refunds || 0;

              const rawStock = sv.raw_materials_valuation || 0;
              const finishedStock = sv.finished_goods_valuation || 0;
              const totalStock = sv.total_stock_valuation || (rawStock + finishedStock);

              // Proportions
              const inPct = Math.round((totalIn / (totalIn + totalOut || 1)) * 100);
              const outPct = 100 - inPct;

              // Expense categorization breakdown from expensesHistory
              const catTotals: Record<string, number> = {};
              expensesHistory.forEach((exp: any) => {
                const cat = (exp.category || 'AUTRE').toUpperCase();
                catTotals[cat] = (catTotals[cat] || 0) + Number(exp.amount || 0);
              });
              const sortedCats = Object.entries(catTotals).sort((a, b) => b[1] - a[1]);
              const totalExpenseAmt = sortedCats.reduce((sum, [, amt]) => sum + amt, 0);

              // Filtered expenses for the log table
              const filteredExpenses = expensesHistory.filter((exp: any) => {
                const matchesSearch = !expenseSearch.trim() || 
                  (exp.description && exp.description.toLowerCase().includes(expenseSearch.toLowerCase())) ||
                  (exp.category && exp.category.toLowerCase().includes(expenseSearch.toLowerCase())) ||
                  (exp.payment_source && exp.payment_source.toLowerCase().includes(expenseSearch.toLowerCase()));
                const matchesCategory = expenseCategoryFilter === 'ALL' || (exp.category || '').toUpperCase() === expenseCategoryFilter;
                return matchesSearch && matchesCategory;
              });
              const filteredTotalAmt = filteredExpenses.reduce((sum: number, exp: any) => sum + Number(exp.amount || 0), 0);

              return (
                <div className="space-y-6">
                  {/* Executive KPI Ribbon */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    {/* Card 1: Encaissements Totaux */}
                    <div className="bg-surface-container p-4 rounded-2xl shadow-sm border border-emerald-500/30">
                      <div className="flex items-center justify-between">
                        <span className="text-pos-badge font-black text-emerald-400 uppercase tracking-wider">Total Encaissements</span>
                        <div className="w-8 h-8 rounded-xl bg-emerald-500/20 flex items-center justify-center text-emerald-300">
                          <TrendingUp className="w-4 h-4" />
                        </div>
                      </div>
                      <div className="font-mono font-black text-2xl text-emerald-300 mt-2 tabular-nums">
                        {formatMoney(totalIn)}
                      </div>
                      <div className="mt-2.5 pt-2 border-t border-surface-container-highest/60 space-y-1 text-pos-badge text-on-surface-variant">
                        <div className="flex justify-between">
                          <span>Ventes directes espèces :</span>
                          <span className="font-mono font-bold text-on-surface">{formatMoney(cashSales)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span>Recouvrement créances :</span>
                          <span className="font-mono font-bold text-on-surface">{formatMoney(debtCollections)}</span>
                        </div>
                        {walletTopUps > 0 && (
                          <div className="flex justify-between">
                            <span>Recharges portefeuille :</span>
                            <span className="font-mono font-bold text-on-surface">{formatMoney(walletTopUps)}</span>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Card 2: Décaissements Totaux */}
                    <div className="bg-surface-container p-4 rounded-2xl shadow-sm border border-rose-500/30">
                      <div className="flex items-center justify-between">
                        <span className="text-pos-badge font-black text-rose-400 uppercase tracking-wider">Total Décaissements</span>
                        <div className="w-8 h-8 rounded-xl bg-rose-500/20 flex items-center justify-center text-rose-300">
                          <TrendingDown className="w-4 h-4" />
                        </div>
                      </div>
                      <div className="font-mono font-black text-2xl text-rose-300 mt-2 tabular-nums">
                        {formatMoney(totalOut)}
                      </div>
                      <div className="mt-2.5 pt-2 border-t border-surface-container-highest/60 space-y-1 text-pos-badge text-on-surface-variant">
                        <div className="flex justify-between">
                          <span>Fournisseurs & Achats :</span>
                          <span className="font-mono font-bold text-on-surface">{formatMoney(paidPurchases + supplierDebtPaid)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span>Dépenses d'exploitation :</span>
                          <span className="font-mono font-bold text-on-surface">{formatMoney(generalExpenses)}</span>
                        </div>
                        {cashRefunds > 0 && (
                          <div className="flex justify-between">
                            <span>Remboursements espèces :</span>
                            <span className="font-mono font-bold text-rose-400">{formatMoney(cashRefunds)}</span>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Card 3: Position Nette de Trésorerie */}
                    <div className={`bg-surface-container p-4 rounded-2xl shadow-sm border ${
                      netFlow >= 0 ? 'border-blue-500/30' : 'border-amber-500/30'
                    }`}>
                      <div className="flex items-center justify-between">
                        <span className={`text-pos-badge font-black uppercase tracking-wider ${netFlow >= 0 ? 'text-blue-300' : 'text-amber-300'}`}>
                          Solde Net de Trésorerie
                        </span>
                        <span className={`px-2 py-0.5 rounded-full text-pos-badge font-black ${
                          netFlow >= 0 ? 'bg-blue-500/20 text-blue-300' : 'bg-rose-500/20 text-rose-300'
                        }`}>
                          {totalOut > 0 ? `${Math.round((totalIn / totalOut) * 100)}% Couverture` : 'Positif'}
                        </span>
                      </div>
                      <div className={`font-mono font-black text-2xl mt-2 tabular-nums ${
                        netFlow >= 0 ? 'text-blue-300' : 'text-rose-400'
                      }`}>
                        {formatMoney(netFlow)}
                      </div>
                      <div className="mt-2.5 pt-2 border-t border-surface-container-highest/60 space-y-1 text-pos-badge text-on-surface-variant">
                        <div className="flex justify-between">
                          <span>Statut :</span>
                          <span className={`font-bold ${netFlow >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {netFlow >= 0 ? 'Excédentaire (+)' : 'Déficitaire (-)'}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span>Rétention nette :</span>
                          <span className="font-mono font-bold text-on-surface">
                            {totalIn > 0 ? `${Math.round((netFlow / totalIn) * 100)}% du flux entrant` : '0%'}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Card 4: Actifs Stock au Coût */}
                    <div className="bg-surface-container p-4 rounded-2xl shadow-sm border border-indigo-500/30">
                      <div className="flex items-center justify-between">
                        <span className="text-pos-badge font-black text-indigo-300 uppercase tracking-wider">Actifs Stocks au Coût</span>
                        <div className="w-8 h-8 rounded-xl bg-indigo-500/20 flex items-center justify-center text-indigo-300">
                          <Layers className="w-4 h-4" />
                        </div>
                      </div>
                      <div className="font-mono font-black text-2xl text-indigo-200 mt-2 tabular-nums">
                        {formatMoney(totalStock)}
                      </div>
                      <div className="mt-2.5 pt-2 border-t border-surface-container-highest/60 space-y-1 text-pos-badge text-on-surface-variant">
                        <div className="flex justify-between">
                          <span>Matières premières :</span>
                          <span className="font-mono font-bold text-on-surface">{formatMoney(rawStock)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span>Produits finis (SKU) :</span>
                          <span className="font-mono font-bold text-on-surface">{formatMoney(finishedStock)}</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Visual Analytics & Financial Gauges */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                    {/* Visual Gauge 1: Cash Flow In vs Out Balance */}
                    <div className="lg:col-span-6 bg-surface-container p-5 rounded-2xl shadow-sm border border-surface-container-highest/60 space-y-4">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <div className="w-8 h-8 rounded-xl bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-300">
                            <PieChart className="w-4 h-4" />
                          </div>
                          <div>
                            <h3 className="text-xs font-black text-on-surface uppercase tracking-wider">Équilibre Flux Financiers</h3>
                            <p className="text-pos-badge text-on-surface-variant">Encaissements vs Décaissements (TND)</p>
                          </div>
                        </div>
                        <span className="text-pos-badge font-bold px-2.5 py-0.5 rounded-full bg-surface-container-highest text-on-surface-variant">
                          {totalIn + totalOut > 0 ? `${inPct}% In / ${outPct}% Out` : '0%'}
                        </span>
                      </div>

                      {/* Proportional Split Bar */}
                      <div className="space-y-1.5">
                        <div className="h-4 w-full bg-surface-container-highest rounded-full overflow-hidden flex shadow-inner">
                          {inPct > 0 && (
                            <div
                              style={{ width: `${inPct}%` }}
                              className="bg-emerald-500 hover:bg-emerald-400 transition-all cursor-pointer"
                              title={`Encaissements: ${formatMoney(totalIn)} (${inPct}%)`}
                            />
                          )}
                          {outPct > 0 && (
                            <div
                              style={{ width: `${outPct}%` }}
                              className="bg-rose-500 hover:bg-rose-400 transition-all cursor-pointer"
                              title={`Décaissements: ${formatMoney(totalOut)} (${outPct}%)`}
                            />
                          )}
                        </div>
                        <div className="flex items-center justify-between text-pos-badge text-on-surface-variant font-medium">
                          <span className="flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                            Encaissements : <strong className="text-on-surface">{formatMoney(totalIn)}</strong>
                          </span>
                          <span className="flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full bg-rose-500"></span>
                            Décaissements : <strong className="text-on-surface">{formatMoney(totalOut)}</strong>
                          </span>
                        </div>
                      </div>

                      {/* Detail mini-grid */}
                      <div className="grid grid-cols-2 gap-3 pt-2">
                        <div className="p-3 rounded-xl bg-surface-container-high border border-surface-container-highest/60">
                          <span className="text-pos-badge text-emerald-400 font-bold block uppercase">Entrées Net Ventes</span>
                          <span className="font-mono font-bold text-on-surface text-sm">{formatMoney(cashSales)}</span>
                          <span className="text-pos-badge text-on-surface-variant block mt-0.5">Ventes au comptoir</span>
                        </div>
                        <div className="p-3 rounded-xl bg-surface-container-high border border-surface-container-highest/60">
                          <span className="text-pos-badge text-rose-400 font-bold block uppercase">Sorties Fournisseurs</span>
                          <span className="font-mono font-bold text-on-surface text-sm">{formatMoney(paidPurchases + supplierDebtPaid)}</span>
                          <span className="text-pos-badge text-on-surface-variant block mt-0.5">Achats comptant & dettes</span>
                        </div>
                      </div>
                    </div>

                    {/* Visual Gauge 2: Structure des Dépenses par Catégorie */}
                    <div className="lg:col-span-6 bg-surface-container p-5 rounded-2xl shadow-sm border border-surface-container-highest/60 space-y-4">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <div className="w-8 h-8 rounded-xl bg-rose-500/20 border border-rose-500/30 flex items-center justify-center text-rose-300">
                            <TrendingDown className="w-4 h-4" />
                          </div>
                          <div>
                            <h3 className="text-xs font-black text-on-surface uppercase tracking-wider">Structure des Dépenses</h3>
                            <p className="text-pos-badge text-on-surface-variant">Répartition par poste de charge ({sortedCats.length} catégories)</p>
                          </div>
                        </div>
                        <span className="font-mono font-black text-rose-400 text-xs">
                          Total: {formatMoney(totalExpenseAmt)}
                        </span>
                      </div>

                      {/* Breakdown Bars */}
                      <div className="space-y-2.5 max-h-48 overflow-y-auto pr-1">
                        {sortedCats.map(([cat, amt]) => {
                          const catPct = totalExpenseAmt > 0 ? Math.round((amt / totalExpenseAmt) * 100) : 0;
                          return (
                            <div key={cat} className="space-y-1">
                              <div className="flex items-center justify-between text-xs">
                                <span className="font-bold text-on-surface">{cat}</span>
                                <div className="flex items-center gap-2">
                                  <span className="font-mono font-bold text-on-surface">{formatMoney(amt)}</span>
                                  <span className="text-pos-badge text-on-surface-variant font-semibold w-8 text-right">{catPct}%</span>
                                </div>
                              </div>
                              <div className="h-2 w-full bg-surface-container-highest rounded-full overflow-hidden">
                                <div
                                  style={{ width: `${Math.max(4, catPct)}%` }}
                                  className="h-full bg-gradient-to-r from-rose-500 to-amber-500 rounded-full transition-all duration-300"
                                />
                              </div>
                            </div>
                          );
                        })}

                        {sortedCats.length === 0 && (
                          <div className="p-6 text-center text-on-surface-variant text-xs font-medium">
                            Aucune dépense générale enregistrée pour le moment.
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* General Expenses Log Table with Search & Category Filter */}
                  <div className="bg-surface-container rounded-2xl shadow-sm border border-surface-container-highest/60 overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-surface-container-highest/60 bg-surface-container-high flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <Receipt className="w-4 h-4 text-rose-400" />
                        <h3 className="font-bold text-xs text-on-surface uppercase tracking-wider">
                          Journal des Dépenses Générales ({filteredExpenses.length}/{expensesHistory.length})
                        </h3>
                        {filteredTotalAmt > 0 && (
                          <span className="ml-2 px-2 py-0.5 rounded-full text-pos-badge font-black bg-rose-500/20 text-rose-300 font-mono">
                            {formatMoney(filteredTotalAmt)}
                          </span>
                        )}
                      </div>

                      {/* Filter controls */}
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="relative">
                          <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-on-surface-variant/60" />
                          <input
                            type="text"
                            placeholder="Filtrer les dépenses..."
                            value={expenseSearch}
                            onChange={e => setExpenseSearch(e.target.value)}
                            className="pl-8 pr-3 py-1.5 bg-surface-container border border-surface-container-highest/60 text-on-surface placeholder:text-on-surface-variant/60 rounded-lg text-xs font-semibold outline-none focus:ring-2 focus:ring-primary w-44"
                          />
                        </div>

                        <select
                          value={expenseCategoryFilter}
                          onChange={e => setExpenseCategoryFilter(e.target.value)}
                          className="px-2.5 py-1.5 bg-surface-container border border-surface-container-highest/60 text-on-surface rounded-lg text-xs font-semibold outline-none focus:ring-2 focus:ring-primary"
                        >
                          <option value="ALL">Toutes Catégories</option>
                          {sortedCats.map(([cat]) => (
                            <option key={cat} value={cat}>{cat}</option>
                          ))}
                        </select>

                        <button
                          onClick={() => setIsCreateExpenseOpen(true)}
                          className="px-3 py-1.5 bg-rose-700 hover:bg-rose-800 text-white font-bold rounded-lg text-xs inline-flex items-center gap-1 transition-colors shadow-xs"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>+ Nouvelle Dépense</span>
                        </button>
                      </div>
                    </div>

                    <div className="overflow-x-auto max-h-80 overflow-y-auto">
                      <table className="w-full text-left text-pos-body border-collapse min-w-[650px]">
                        <thead className="sticky top-0 bg-surface-container-high z-10 shadow-xs">
                          <tr className="bg-surface-container-high border-b border-surface-container-highest/60 text-on-surface-variant font-bold text-pos-caption uppercase">
                            <th className="py-2.5 px-3">Date</th>
                            <th className="py-2.5 px-3">Catégorie</th>
                            <th className="py-2.5 px-3">Description</th>
                            <th className="py-2.5 px-3">Mode de Règlement</th>
                            <th className="py-2.5 px-3 text-right">Montant</th>
                            <th className="py-2.5 px-3 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-surface-container-highest/40">
                          {filteredExpenses.map((exp: any) => (
                            <tr key={exp.id} className="hover:bg-surface-container-high/40 transition-colors">
                              <td className="py-2.5 px-3 text-on-surface-variant font-mono text-pos-badge">{formatDateTime(exp.date || exp.created_at)}</td>
                              <td className="py-2.5 px-3">
                                <span className="px-2 py-0.5 rounded-md text-pos-badge font-bold bg-surface-container-highest text-on-surface-variant border border-surface-container-highest/60">
                                  {exp.category}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 text-on-surface font-medium">{exp.description || '—'}</td>
                              <td className="py-2.5 px-3 text-on-surface-variant font-mono text-pos-badge">
                                <span className={`px-2 py-0.5 rounded text-pos-badge font-semibold ${
                                  exp.payment_source === 'REGISTER_CASH' ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30' : 'bg-surface-container-highest text-on-surface-variant border border-surface-container-highest/60'
                                }`}>
                                  {exp.payment_source}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono font-bold text-rose-400 tabular-nums">{formatMoney(exp.amount)}</td>
                              <td className="py-2.5 px-3 text-right">
                                <button
                                  onClick={() => handleDeleteExpense(exp)}
                                  className="p-1.5 text-on-surface-variant hover:text-rose-400 rounded-lg hover:bg-rose-500/10 transition-colors inline-flex items-center"
                                  title="Supprimer la dépense"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </td>
                            </tr>
                          ))}
                          {filteredExpenses.length === 0 && (
                            <tr>
                              <td colSpan={6} className="p-8 text-center text-slate-500 text-xs">
                                {expensesHistory.length === 0
                                  ? "Aucune dépense générale enregistrée pour le moment. Cliquez sur « + Nouvelle Dépense » pour enregistrer le loyer, l'électricité ou les fournitures."
                                  : "Aucune dépense ne correspond aux critères de recherche actuels."}
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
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
        {activeTab === 'SETTINGS' && isAdmin && (
          <div className="space-y-6">
            <ShopSettingsPanel />
            <TaxSettingsPanel />
            <FiscalPeriodsPanel />
          </div>
        )}
      </main>

      <AdminLoginModal
        isOpen={isAdminLoginOpen}
        onClose={() => setIsAdminLoginOpen(false)}
        onSuccess={session => {
          setAdminSession(session);
          setIsAdminLoginOpen(false);
        }}
      />

      {/* 7. Inventory Stock Adjustment Modal */}
      <InventoryAdjustmentModal
        isOpen={isInventoryAdjustmentOpen}
        onClose={() => setIsInventoryAdjustmentOpen(false)}
        onSuccess={() => {
          onRefreshData();
          loadBackofficeData();
        }}
        products={products}
        materials={materials}
        initialType={inventoryAdjDefaultType}
      />

      {/* 8. Record General Expense Modal */}
      <CreateExpenseModal
        isOpen={isCreateExpenseOpen}
        onClose={() => setIsCreateExpenseOpen(false)}
        onSuccess={() => {
          onRefreshData();
          loadBackofficeData();
        }}
        activeSessionId={activeSession?.id}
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
      <BatchCostBackfillModal
        isOpen={isBatchCostModalOpen}
        onClose={() => setIsBatchCostModalOpen(false)}
        onSuccess={() => {
          onRefreshData();
          loadBackofficeData();
        }}
      />

      <BatchDetailModal
        isOpen={Boolean(batchDetailId)}
        onClose={() => setBatchDetailId(null)}
        batchId={batchDetailId}
      />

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

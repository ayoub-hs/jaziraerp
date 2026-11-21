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
  ArrowDownLeft,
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
  CustomerContainerLoan, 
  ContainerTransaction, 
  RawMaterial, 
  Formulation, 
  RegisterSession, 
  DebtTicket, 
  SupplierDebtTicket,
  ClientOrder
} from '../../types/index.js';
import { formatMoney, formatDate, formatDateTime } from '../../utils/formatters.js';
import { BarcodeLabelPrinter } from './BarcodeLabelPrinter.js';
import { BackupManager } from './BackupManager.js';
import { CreateProductModal } from './CreateProductModal.js';
import { BatchCostBackfillModal } from './BatchCostBackfillModal.js';
import { CreateMaterialModal } from './CreateMaterialModal.js';
import { MaterialPriceHistoryModal } from './MaterialPriceHistoryModal.js';
import { CreateFormulationModal } from './CreateFormulationModal.js';
import { CreateCustomerModal } from './CreateCustomerModal.js';
import { CreateSupplierModal } from './CreateSupplierModal.js';
import { CreateContainerModal } from './CreateContainerModal.js';
import { ContainerTransactionModal } from './ContainerTransactionModal.js';
import { InventoryAdjustmentModal } from './InventoryAdjustmentModal.js';
import { CreateExpenseModal } from './CreateExpenseModal.js';
import { CreatePurchaseModal } from './CreatePurchaseModal.js';
import { ConfirmDeleteModal } from './ConfirmDeleteModal.js';
import { ManageCategoriesModal } from './ManageCategoriesModal.js';
import { ReportsTab } from './ReportsTab.js';
import { ShopSettingsPanel } from './ShopSettingsPanel.js';
import { TaxSettingsPanel } from './TaxSettingsPanel.js';
import { FiscalPeriodsPanel } from './FiscalPeriodsPanel.js';
import { SalesHistoryTab } from './SalesHistoryTab.js';
import { CustomerStatementModal } from './CustomerStatementModal.js';
import { PurchaseDetailModal } from './PurchaseDetailModal.js';
import { SupplierCreditModal } from './SupplierCreditModal.js';
import { SupplierStatementModal } from './SupplierStatementModal.js';
import { BatchDetailModal } from './BatchDetailModal.js';
import { OrdersTab } from './OrdersTab.js';
import { PreparationSlipModal } from './PreparationSlipModal.js';
import { OrderConversionModal } from './OrderConversionModal.js';
import { CommercialPaperView } from './CommercialPaperView.js';
import { WithholdingView } from './WithholdingView.js';
import { ModuleArchivesView } from './ModuleArchivesView.js';
import { CashiersView } from './CashiersView.js';
import { printZReportThermal } from '../../services/hardware/zReportPrinter.js';
import { useRequestKey } from '../../hooks/useRequestKey.js';
import type { ZReportSessionData } from '../../services/hardware/escpos.js';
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
  const customerPaymentKey = useRequestKey();
  const supplierPaymentKey = useRequestKey();
  const walletTopUpKey = useRequestKey();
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
  const [sessions, setSessions] = useState<RegisterSession[]>([]);
  const [accountingData, setAccountingData] = useState<any>(null);

  // New Creation & Adjustment Modals
  const [isCreateProductOpen, setIsCreateProductOpen] = useState(false);
  const [isCreateMaterialOpen, setIsCreateMaterialOpen] = useState(false);
  const [isCreateFormulationOpen, setIsCreateFormulationOpen] = useState(false);
  const [isCreateCustomerOpen, setIsCreateCustomerOpen] = useState(false);
  const [isCreateSupplierOpen, setIsCreateSupplierOpen] = useState(false);
  const [isCreateContainerOpen, setIsCreateContainerOpen] = useState(false);
  const [isContainerTxOpen, setIsContainerTxOpen] = useState(false);
  const [containerTxInitialAction, setContainerTxInitialAction] = useState<'GIVE' | 'RETURN'>('GIVE');
  const [containerTxInitialCustomerId, setContainerTxInitialCustomerId] = useState<string | null>(null);
  const [containerTxInitialContainerTypeId, setContainerTxInitialContainerTypeId] = useState<string | null>(null);
  const [customerContainerLoans, setCustomerContainerLoans] = useState<CustomerContainerLoan[]>([]);
  const [containerTransactions, setContainerTransactions] = useState<ContainerTransaction[]>([]);
  const [isInventoryAdjustmentOpen, setIsInventoryAdjustmentOpen] = useState(false);
  const [inventoryAdjDefaultType, setInventoryAdjDefaultType] = useState<'PRODUCT' | 'RAW_MATERIAL'>('PRODUCT');
  const [isCreateExpenseOpen, setIsCreateExpenseOpen] = useState(false);
  const [isCategoriesModalOpen, setIsCategoriesModalOpen] = useState(false);

  // Client Orders Modals
  const [orderForPreparationSlip, setOrderForPreparationSlip] = useState<ClientOrder | null>(null);
  const [orderToConvert, setOrderToConvert] = useState<ClientOrder | null>(null);

  // Modals & Wizards
  const [isBarcodeLabelModalOpen, setIsBarcodeLabelModalOpen] = useState(false);
  const [isBatchCostModalOpen, setIsBatchCostModalOpen] = useState(false);
  const [selectedFormulationId, setSelectedFormulationId] = useState('');
  const [batchVolume, setBatchVolume] = useState('100');
  const [targetProductId, setTargetProductId] = useState('');
  const [unitsProduced, setUnitsProduced] = useState('100');
  const [batchResult, setBatchResult] = useState<any>(null);

  // Supplier Payment / Purchase state
  const [isPurchaseModalOpen, setIsPurchaseModalOpen] = useState(false);
  const [purchaseDetailId, setPurchaseDetailId] = useState<string | null>(null);

  // Customer debt payment & top-up
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [customerTickets, setCustomerTickets] = useState<DebtTicket[]>([]);
  const [debtPayAmount, setDebtPayAmount] = useState('');
  const [walletTopUpAmount, setWalletTopUpAmount] = useState('');
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [isPayingCustomerDebt, setIsPayingCustomerDebt] = useState(false);
  const isPayingCustomerDebtRef = useRef(false);
  const [isToppingUpWallet, setIsToppingUpWallet] = useState(false);
  const isToppingUpWalletRef = useRef(false);
  const [isCustomerStatementOpen, setIsCustomerStatementOpen] = useState(false);

  // Supplier ledger drill-down & debt payment
  const [selectedSupplier, setSelectedSupplier] = useState<Supplier | null>(null);
  const [supplierTickets, setSupplierTickets] = useState<SupplierDebtTicket[]>([]);
  const [creditSupplier, setCreditSupplier] = useState<Supplier | null>(null);
  const [statementSupplier, setStatementSupplier] = useState<Supplier | null>(null);
  const [supplierDebtPayAmount, setSupplierDebtPayAmount] = useState('');
  const [supplierActionNotice, setSupplierActionNotice] = useState<string | null>(null);
  const [isPayingSupplierDebt, setIsPayingSupplierDebt] = useState(false);
  const isPayingSupplierDebtRef = useRef(false);
  const [selectedPurchaseId, setSelectedPurchaseId] = useState<string | null>(null);

  // Batch Wizard state
  const [isExecutingBatch, setIsExecutingBatch] = useState(false);
  const isExecutingBatchRef = useRef(false);

  // Edit states for CRUD modals (Section C)
  const [materialToEdit, setMaterialToEdit] = useState<RawMaterial | null>(null);
  const [materialForPriceHistory, setMaterialForPriceHistory] = useState<RawMaterial | null>(null);
  const [familyToEdit, setFamilyToEdit] = useState<ProductFamily | null>(null);
  const [productToEdit, setProductToEdit] = useState<Product | null>(null);
  const [customerToEdit, setCustomerToEdit] = useState<Customer | null>(null);
  const [supplierToEdit, setSupplierToEdit] = useState<Supplier | null>(null);
  const [containerTypeToEdit, setContainerTypeToEdit] = useState<ContainerType | null>(null);
  const [formulationToEdit, setFormulationToEdit] = useState<Formulation | null>(null);

  // History / Audit states (Section D)
  const [productionBatches, setProductionBatches] = useState<any[]>([]);
  const [batchDetailId, setBatchDetailId] = useState<string | null>(null);
  const [purchasesHistory, setPurchasesHistory] = useState<any[]>([]);
  const [expensesHistory, setExpensesHistory] = useState<any[]>([]);
  const [inventoryAdjustments, setInventoryAdjustments] = useState<any[]>([]);
  const [stockMovements, setStockMovements] = useState<any[]>([]);
  const [selectedSessionDetail, setSelectedSessionDetail] = useState<any | null>(null);
  const [isSessionDetailOpen, setIsSessionDetailOpen] = useState(false);

  // Inactive Catalog toggle
  const [showInactiveCatalog, setShowInactiveCatalog] = useState(false);
  const [allProducts, setAllProducts] = useState<Product[] | null>(null);
  const [allFamilies, setAllFamilies] = useState<ProductFamily[] | null>(null);

  const fetchCatalogAll = async () => {
    try {
      const [pRes, fRes] = await Promise.all([
        fetch('/api/products?active=all'),
        fetch('/api/products/families?active=all')
      ]);
      if (pRes.ok) setAllProducts(await pRes.json());
      if (fRes.ok) setAllFamilies(await fRes.json());
    } catch (e) {
      console.error(e);
    }
  };

  useEffect(() => {
    if (showInactiveCatalog) {
      fetchCatalogAll();
    } else {
      setAllProducts(null);
      setAllFamilies(null);
    }
  }, [showInactiveCatalog]);

  // Search & Low Stock Filter States (Item 4)
  const [catalogSearch, setCatalogSearch] = useState('');
  const [catalogLowStockOnly, setCatalogLowStockOnly] = useState(false);
  const [materialsSearch, setMaterialsSearch] = useState('');
  const [materialsLowStockOnly, setMaterialsLowStockOnly] = useState(false);
  const [customersSearch, setCustomersSearch] = useState('');
  const [customersOverdueOnly, setCustomersOverdueOnly] = useState(false);
  const [suppliersSearch, setSuppliersSearch] = useState('');
  const [purchasesSearch, setPurchasesSearch] = useState('');
  const [expenseSearch, setExpenseSearch] = useState('');
  const [expenseCategoryFilter, setExpenseCategoryFilter] = useState('ALL');
  const [loadingSessionDetail, setLoadingSessionDetail] = useState(false);

  // Persistent Counters Management
  const [counters, setCounters] = useState<{ id: string; name: string; is_active: number; created_at: string }[]>([]);
  const [isCountersModalOpen, setIsCountersModalOpen] = useState(false);
  const [newCounterName, setNewCounterName] = useState('');
  const [counterError, setCounterError] = useState<string | null>(null);

  const loadCounters = async () => {
    try {
      const res = await fetch('/api/register/counters?active=all');
      if (res.ok) {
        setCounters(await res.json());
      }
    } catch (err) {
      console.warn('Failed to load counters:', err);
    }
  };

  useEffect(() => {
    loadBackofficeData();
  }, [activeTab]);

  // Synchronize selected customer when customers list is refreshed
  useEffect(() => {
    if (selectedCustomer) {
      const fresh = customers.find(c => c.id === selectedCustomer.id);
      if (fresh) {
        setSelectedCustomer(fresh);
      }
    }
  }, [customers]);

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
      if (activeTab === 'MATERIALS' || activeTab === 'PRODUCTION' || activeTab === 'CATALOG') {
        if (showInactiveCatalog) {
          fetchCatalogAll();
        }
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
        const [batchRes, formRes] = await Promise.all([
          fetch('/api/production/batches'),
          fetch('/api/formulations')
        ]);
        if (batchRes.ok) setProductionBatches(await batchRes.json());
        if (formRes.ok) setFormulations(await formRes.json());
      }
      if (activeTab === 'SUPPLIERS') {
        const [supRes, purRes, matRes] = await Promise.all([
          fetch('/api/suppliers'),
          fetch('/api/purchases'),
          fetch('/api/materials')
        ]);
        if (supRes.ok) {
          const loadedSuppliers = await supRes.json();
          setSuppliers(loadedSuppliers);
          if (selectedSupplier) {
            const updated = loadedSuppliers.find((s: Supplier) => s.id === selectedSupplier.id);
            if (updated) setSelectedSupplier(updated);
          }
        }
        if (purRes.ok) setPurchasesHistory(await purRes.json());
        if (matRes.ok) setMaterials(await matRes.json());
      }
      if (activeTab === 'CONTAINERS') {
        const [loansRes, txsRes] = await Promise.all([
          fetch('/api/containers/loans'),
          fetch('/api/containers/transactions')
        ]);
        if (loansRes.ok) setCustomerContainerLoans(await loansRes.json());
        if (txsRes.ok) setContainerTransactions(await txsRes.json());
      }
      if (activeTab === 'SESSIONS') {
        const sesRes = await fetch('/api/register/sessions');
        if (sesRes.ok) setSessions(await sesRes.json());
        loadCounters();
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

  const handleOpenSessionDetail = async (session: RegisterSession) => {
    setLoadingSessionDetail(true);
    setIsSessionDetailOpen(true);
    setSelectedSessionDetail(null);
    try {
      const res = await fetch(`/api/register/sessions/${session.id}`);
      if (res.ok) {
        const data = await res.json();
        setSelectedSessionDetail(data);
      }
    } catch (err) {
      console.warn('Failed to load session detail:', err);
    } finally {
      setLoadingSessionDetail(false);
    }
  };

  const handlePrintZReport = async (session: any) => {
    if (!session || !session.id) return;
    try {
      const res = await fetch(`/api/register/sessions/${session.id}`);
      if (res.ok) {
        const data = await res.json();
        const zData: ZReportSessionData = {
          session_number: data.session?.session_number || data.session_number,
          counter_name: data.session?.counter_name || data.counter_name,
          opened_at: data.session?.opened_at || data.opened_at,
          closed_at: data.session?.closed_at || data.closed_at,
          opening_cash: data.live_cash_breakdown?.opening_cash ?? data.session?.opening_cash ?? data.opening_cash ?? 0,
          cash_sales: data.live_cash_breakdown?.cash_sales ?? data.cash_sales ?? 0,
          cash_refunds: data.live_cash_breakdown?.cash_refunds ?? data.cash_refunds ?? 0,
          net_sales_cash: data.live_cash_breakdown?.net_sales_cash,
          cash_in: data.live_cash_breakdown?.cash_in ?? data.cash_in ?? 0,
          cash_out: data.live_cash_breakdown?.cash_out ?? data.cash_out ?? 0,
          expected_cash: data.live_cash_breakdown?.expected_cash ?? data.session?.expected_cash ?? data.expected_cash ?? 0,
          closing_cash_counted: data.session?.closing_cash_counted ?? data.closing_cash_counted ?? data.session?.counted_cash ?? data.counted_cash,
          counted_cash: data.session?.closing_cash_counted ?? data.closing_cash_counted ?? data.session?.counted_cash ?? data.counted_cash,
          variance: data.session?.variance ?? data.variance ?? data.session?.difference ?? data.difference,
          difference: data.session?.variance ?? data.variance ?? data.session?.difference ?? data.difference,
          movements: data.movements || []
        };
        await printZReportThermal(zData);
      }
    } catch (err) {
      console.warn('Failed to print Z-report:', err);
    }
  };

  const handleSelectSupplierForTickets = async (supplier: Supplier) => {
    setSelectedSupplier(supplier);
    setSupplierActionNotice(null);
    try {
      const res = await fetch(`/api/suppliers/${supplier.id}/tickets`);
      if (res.ok) {
        setSupplierTickets(await res.json());
      }
    } catch (err) {
      console.warn('Failed to load supplier tickets:', err);
    }
  };

  const handlePaySupplierDebt = async () => {
    if (isPayingSupplierDebtRef.current) return;
    if (!selectedSupplier) return;
    const amount = parseFloat(supplierDebtPayAmount);
    if (isNaN(amount) || amount <= 0) return;

    isPayingSupplierDebtRef.current = true;
    setIsPayingSupplierDebt(true);
    setSupplierActionNotice(null);
    try {
      const clientRequestId = supplierPaymentKey.keyFor(JSON.stringify({
        supplier_id: selectedSupplier.id,
        amount
      }));
      const res = await fetch(`/api/suppliers/${selectedSupplier.id}/debt/repay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount, client_request_id: clientRequestId })
      });
      if (res.ok) {
        supplierPaymentKey.clear();
        setSupplierActionNotice(`Paiement de dette de ${formatMoney(amount)} enregistré pour ${selectedSupplier.name}.`);
        setSupplierDebtPayAmount('');
        handleSelectSupplierForTickets(selectedSupplier);
        const supRes = await fetch('/api/suppliers');
        if (supRes.ok) {
          const supList = await supRes.json();
          setSuppliers(supList);
          const updated = supList.find((s: Supplier) => s.id === selectedSupplier.id);
          if (updated) setSelectedSupplier(updated);
        }
        onRefreshData();
      } else {
        const data = await res.json().catch(() => ({}));
        setSupplierActionNotice(`Erreur : ${data.error || `Échec du paiement (${res.status})`}`);
      }
    } catch (err: any) {
      console.warn('Supplier debt payment failed:', err);
      setSupplierActionNotice(`Erreur : ${err.message || 'Échec du paiement'}`);
    } finally {
      isPayingSupplierDebtRef.current = false;
      setIsPayingSupplierDebt(false);
    }
  };

  const handleSelectCustomerForTickets = async (customer: Customer) => {
    setSelectedCustomer(customer);
    try {
      const res = await fetch(`/api/customers/${customer.id}/tickets`);
      if (res.ok) {
        setCustomerTickets(await res.json());
      }
    } catch (err) {
      console.warn('Failed to load customer tickets:', err);
    }
  };

  const handlePayCustomerDebt = async () => {
    if (isPayingCustomerDebtRef.current) return;
    if (!selectedCustomer) return;
    const amount = parseFloat(debtPayAmount);
    if (isNaN(amount) || amount <= 0) return;

    isPayingCustomerDebtRef.current = true;
    setIsPayingCustomerDebt(true);
    setActionNotice(null);
    try {
      const clientRequestId = customerPaymentKey.keyFor(JSON.stringify({
        customer_id: selectedCustomer.id,
        amount
      }));
      const res = await fetch(`/api/customers/${selectedCustomer.id}/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount, client_request_id: clientRequestId })
      });
      if (res.ok) {
        customerPaymentKey.clear();
        setActionNotice(`Règlement de dette de ${formatMoney(amount)} enregistré.`);
        setDebtPayAmount('');
        handleSelectCustomerForTickets(selectedCustomer);
        onRefreshData();
      } else {
        const data = await res.json().catch(() => ({}));
        setActionNotice(`Erreur : ${data.error || `Échec du paiement (${res.status})`}`);
      }
    } catch (err: any) {
      console.warn('Payment failed:', err);
      setActionNotice(`Erreur : ${err.message || 'Échec du paiement'}`);
    } finally {
      isPayingCustomerDebtRef.current = false;
      setIsPayingCustomerDebt(false);
    }
  };

  const handleTopUpWallet = async () => {
    if (isToppingUpWalletRef.current) return;
    if (!selectedCustomer) return;
    const amount = parseFloat(walletTopUpAmount);
    if (isNaN(amount) || amount <= 0) return;

    isToppingUpWalletRef.current = true;
    setIsToppingUpWallet(true);
    setActionNotice(null);
    try {
      const clientRequestId = walletTopUpKey.keyFor(JSON.stringify({
        customer_id: selectedCustomer.id,
        amount
      }));
      const res = await fetch(`/api/customers/${selectedCustomer.id}/wallet/top-up`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount, client_request_id: clientRequestId })
      });
      if (res.ok) {
        walletTopUpKey.clear();
        setActionNotice(`Portefeuille rechargé de ${formatMoney(amount)}.`);
        setWalletTopUpAmount('');
        onRefreshData();
      } else {
        const data = await res.json().catch(() => ({}));
        setActionNotice(`Erreur : ${data.error || `Échec de la recharge (${res.status})`}`);
      }
    } catch (err: any) {
      console.warn('Topup failed:', err);
      setActionNotice(`Erreur : ${err.message || 'Échec de la recharge'}`);
    } finally {
      isToppingUpWalletRef.current = false;
      setIsToppingUpWallet(false);
    }
  };

  const handleRunBatchWizard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isExecutingBatchRef.current) return;
    if (!selectedFormulationId || !targetProductId) return;

    isExecutingBatchRef.current = true;
    setIsExecutingBatch(true);
    try {
      const res = await fetch('/api/production/batches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          formulation_id: selectedFormulationId,
          target_product_id: targetProductId,
          batch_volume: parseFloat(batchVolume),
          batch_volume_liters: parseFloat(batchVolume),
          units_produced: parseFloat(unitsProduced)
        })
      });
      if (res.ok) {
        const data = await res.json();
        setBatchResult(data);
        onRefreshData();
        loadBackofficeData();
      } else {
        const data = await res.json().catch(() => ({}));
        setBatchResult({ error: data.error || `Échec de l'exécution du lot (${res.status})` });
      }
    } catch (err: any) {
      console.warn('Batch wizard failed:', err);
      setBatchResult({ error: err.message || "Échec de l'exécution du lot" });
    } finally {
      isExecutingBatchRef.current = false;
      setIsExecutingBatch(false);
    }
  };

  // Delete Confirmation State & Handlers
  const [deleteModalState, setDeleteModalState] = useState<{
    isOpen: boolean;
    title: string;
    message?: string;
    itemName?: string;
    onConfirm: () => Promise<void>;
  }>({
    isOpen: false,
    title: '',
    onConfirm: async () => {}
  });

  const confirmDelete = (opts: {
    title: string;
    itemName: string;
    message?: string;
    onConfirm: () => Promise<void>;
  }) => {
    setDeleteModalState({
      isOpen: true,
      title: opts.title,
      itemName: opts.itemName,
      message: opts.message,
      onConfirm: opts.onConfirm
    });
  };

  const handleDeleteProduct = (prod: Product) => {
    confirmDelete({
      title: 'Supprimer l\'Article',
      itemName: prod.name,
      message: `Êtes-vous sûr de vouloir supprimer "${prod.name}" ? S'il est référencé dans des ventes, lots, achats ou ajustements passés, la suppression sera refusée.`,
      onConfirm: async () => {
        const res = await fetch(`/api/products/${prod.id}`, { method: 'DELETE' });
        if (!res.ok) {
          if (res.status === 409) {
            throw new Error('Impossible de supprimer: déjà référencé. Désactivez-le plutôt.');
          }
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Échec de la suppression de l\'article');
        }
        onRefreshData();
        loadBackofficeData();
      }
    });
  };

  const handleDeleteFamily = (fam: ProductFamily) => {
    confirmDelete({
      title: 'Supprimer la Famille de Produits',
      itemName: fam.name,
      message: `Êtes-vous sûr de vouloir supprimer la famille "${fam.name}" ? Une famille contenant des articles existants ne peut pas être supprimée (désactivez-la plutôt).`,
      onConfirm: async () => {
        const res = await fetch(`/api/products/families/${fam.id}`, { method: 'DELETE' });
        if (!res.ok) {
          if (res.status === 409) {
            throw new Error('Impossible de supprimer: cette famille contient des articles existants. Désactivez-la plutôt.');
          }
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Échec de la suppression de la famille');
        }
        onRefreshData();
        loadBackofficeData();
      }
    });
  };

  const handleDeleteMaterial = (mat: RawMaterial) => {
    confirmDelete({
      title: 'Supprimer la Matière Première',
      itemName: mat.name,
      message: `Êtes-vous sûr de vouloir supprimer "${mat.name}" ? Si elle est utilisée dans des formulations, lots, achats ou ajustements, la suppression sera refusée.`,
      onConfirm: async () => {
        const res = await fetch(`/api/materials/${mat.id}`, { method: 'DELETE' });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Échec de la suppression de la matière première');
        }
        onRefreshData();
        loadBackofficeData();
      }
    });
  };

  const handleDeleteCustomer = (cust: Customer) => {
    confirmDelete({
      title: 'Supprimer le Client',
      itemName: cust.name,
      message: `Êtes-vous sûr de vouloir supprimer le client "${cust.name}" ? S'il a des ventes, billets de dette ou consignes passés, il sera désactivé en toute sécurité.`,
      onConfirm: async () => {
        const res = await fetch(`/api/customers/${cust.id}`, { method: 'DELETE' });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Échec de la suppression du client');
        }
        if (selectedCustomer?.id === cust.id) setSelectedCustomer(null);
        onRefreshData();
        loadBackofficeData();
      }
    });
  };

  const handleDeleteSupplier = (sup: Supplier) => {
    confirmDelete({
      title: 'Supprimer le Fournisseur',
      itemName: sup.name,
      message: `Êtes-vous sûr de vouloir supprimer le fournisseur "${sup.name}" ? S'il a des factures d'achat ou des dettes ouvertes, il sera désactivé en toute sécurité.`,
      onConfirm: async () => {
        const res = await fetch(`/api/suppliers/${sup.id}`, { method: 'DELETE' });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Échec de la suppression du fournisseur');
        }
        if (selectedSupplier?.id === sup.id) setSelectedSupplier(null);
        onRefreshData();
        loadBackofficeData();
      }
    });
  };

  const handleDeleteContainerType = (ct: ContainerType) => {
    confirmDelete({
      title: 'Supprimer le Type de Contenant',
      itemName: ct.name,
      message: `Êtes-vous sûr de vouloir supprimer "${ct.name}" ? S'il est actuellement prêté ou lié à des produits, il sera désactivé en toute sécurité.`,
      onConfirm: async () => {
        const res = await fetch(`/api/containers/types/${ct.id}`, { method: 'DELETE' });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Échec de la suppression du type de contenant');
        }
        onRefreshData();
        loadBackofficeData();
      }
    });
  };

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

  const handleDeleteAdjustment = (adj: any) => {
    confirmDelete({
      title: 'Annuler & Supprimer l\'Ajustement de Stock',
      itemName: `${adj.item_name} (${adj.quantity_delta > 0 ? `+${adj.quantity_delta}` : adj.quantity_delta})`,
      message: `Êtes-vous sûr de vouloir annuler et supprimer cet ajustement de stock ? La quantité en stock sera inversée de ${adj.quantity_delta > 0 ? `-${adj.quantity_delta}` : `+${Math.abs(adj.quantity_delta)}`}.`,
      onConfirm: async () => {
        const res = await fetch(`/api/inventory/adjustments/${adj.id}`, { method: 'DELETE' });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Échec de l\'annulation de l\'ajustement');
        }
        onRefreshData();
        loadBackofficeData();
      }
    });
  };

  const handleDeleteCounter = (counter: { id: string; name: string }) => {
    confirmDelete({
      title: 'Supprimer / Désactiver la Caisse',
      itemName: counter.name,
      message: `Êtes-vous sûr de vouloir retirer la caisse "${counter.name}" ? Si elle possède un historique de sessions, elle sera désactivée pour préserver les tickets.`,
      onConfirm: async () => {
        const res = await fetch(`/api/register/counters/${counter.id}`, { method: 'DELETE' });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Échec de la suppression de la caisse');
        }
        await loadCounters();
      }
    });
  };

  const handleCreateCounter = async (e: React.FormEvent) => {
    e.preventDefault();
    setCounterError(null);
    const clean = newCounterName.trim();
    if (!clean) return;
    try {
      const res = await fetch('/api/register/counters', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: clean })
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setCounterError(data.error || 'Échec de l\'ajout de la caisse');
        return;
      }
      setNewCounterName('');
      await loadCounters();
    } catch (err: any) {
      setCounterError(err.message || 'Erreur lors de la création de la caisse');
    }
  };

  const displayedFamilies: ProductFamily[] = (showInactiveCatalog && allFamilies) ? allFamilies : families;
  const displayedProducts: Product[] = (showInactiveCatalog && allProducts) ? allProducts : products;

  // Filtered lists and counts (Item 4)
  const catalogLowStockCount = displayedProducts.filter(p => p.stock_quantity <= p.low_stock_threshold).length;
  const totalStockValuation = displayedProducts.reduce((acc, p) => acc + (p.stock_quantity * (p.cost_reference || 0)), 0);
  const activeProductsCount = displayedProducts.filter(p => p.active !== 0).length;
  const outOfStockCount = displayedProducts.filter(p => p.stock_quantity <= 0).length;
  const filteredProducts = displayedProducts.filter(p => {
    if (catalogLowStockOnly && p.stock_quantity > p.low_stock_threshold) return false;
    if (catalogSearch.trim()) {
      const q = catalogSearch.toLowerCase().trim();
      const matchName = p.name?.toLowerCase().includes(q);
      const matchBarcode = p.barcode?.toLowerCase().includes(q);
      const matchCat = p.category?.toLowerCase().includes(q);
      if (!matchName && !matchBarcode && !matchCat) return false;
    }
    return true;
  });

  const materialsLowStockCount = materials.filter(m => m.stock_quantity <= (m.low_stock_threshold || 0)).length;
  const filteredMaterials = materials.filter(m => {
    if (materialsLowStockOnly && m.stock_quantity > (m.low_stock_threshold || 0)) return false;
    if (materialsSearch.trim()) {
      const q = materialsSearch.toLowerCase().trim();
      const cat = (m.category || m.type || '').toLowerCase();
      const matchName = m.name?.toLowerCase().includes(q);
      const matchCat = cat.includes(q);
      if (!matchName && !matchCat) return false;
    }
    return true;
  });

  const overdueCustomersCount = customers.filter(c => !!c.has_overdue_tickets).length;
  const filteredCustomers = customers.filter(c => {
    if (customersOverdueOnly && !c.has_overdue_tickets) return false;
    if (customersSearch.trim()) {
      const q = customersSearch.toLowerCase().trim();
      const matchName = c.name?.toLowerCase().includes(q);
      const matchPhone = c.phone?.toLowerCase().includes(q);
      if (!matchName && !matchPhone) return false;
    }
    return true;
  });

  const filteredSuppliers = suppliers.filter(s => {
    if (suppliersSearch.trim()) {
      const q = suppliersSearch.toLowerCase().trim();
      if (!s.name?.toLowerCase().includes(q)) return false;
    }
    return true;
  });

  const filteredPurchases = purchasesHistory.filter(p => {
    if (purchasesSearch.trim()) {
      const q = purchasesSearch.toLowerCase().trim();
      const matchSupplier = p.supplier_name?.toLowerCase().includes(q);
      const matchNumber = p.purchase_number?.toLowerCase().includes(q);
      const matchInv = (p as any).supplier_invoice_number?.toLowerCase().includes(q);
      if (!matchSupplier && !matchNumber && !matchInv) return false;
    }
    return true;
  });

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
          <div className="space-y-5">
            {/* Top Action Bar & Page Context */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-2 text-on-surface-variant text-xs font-semibold uppercase tracking-wider">
                  <span>Lumina Suite</span>
                  <span>/</span>
                  <span className="text-primary font-bold">Gestion des Stocks</span>
                  <span>/</span>
                  <span>{shopName}</span>
                </div>
                <div className="flex items-center gap-3">
                  <h1 className="font-headline text-2xl font-bold text-on-surface tracking-tight">Inventaire &amp; Catalogue</h1>
                  <span className="px-2.5 py-0.5 rounded-full bg-surface-container-high text-primary text-xs font-semibold flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-primary animate-pulse"></span>
                    Synchronisé
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => setIsBarcodeLabelModalOpen(true)}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-surface-container hover:bg-surface-container-high text-on-surface text-xs font-semibold border border-surface-container-highest/60 transition-all shadow-xs"
                >
                  <Printer className="w-4 h-4 text-emerald-400" />
                  <span>Imprimer Étiquettes</span>
                </button>
                <button
                  onClick={() => {
                    setInventoryAdjDefaultType('PRODUCT');
                    setIsInventoryAdjustmentOpen(true);
                  }}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-surface-container hover:bg-surface-container-high text-on-surface text-xs font-semibold border border-surface-container-highest/60 transition-all shadow-xs"
                >
                  <Scale className="w-4 h-4 text-on-surface-variant" />
                  <span>Ajustement Stock</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsCategoriesModalOpen(true)}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-surface-container hover:bg-surface-container-high text-secondary text-xs font-semibold border border-surface-container-highest/60 transition-all shadow-xs"
                >
                  <Layers className="w-4 h-4 text-secondary" />
                  <span>Catégories</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsBatchCostModalOpen(true)}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-surface-container hover:bg-surface-container-high text-tertiary text-xs font-semibold border border-surface-container-highest/60 transition-all shadow-xs"
                >
                  <Calculator className="w-4 h-4 text-tertiary" />
                  <span>Tailles &amp; Coûts</span>
                </button>
                <button
                  onClick={() => {
                    setFamilyToEdit(null);
                    setProductToEdit(null);
                    setIsCreateProductOpen(true);
                  }}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-primary-container hover:bg-primary text-on-primary-container text-xs font-bold shadow-[0_0_24px_0_rgba(16,185,129,0.35)] transition-all"
                >
                  <Plus className="w-4 h-4 stroke-[3]" />
                  <span>+ Nouvel Article</span>
                </button>
              </div>
            </div>

            {/* KPI Metric Cards Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              {/* Card 1: Valeur Totale */}
              <div className="relative overflow-hidden rounded-xl bg-surface-container p-4 flex flex-col justify-between gap-3 shadow-md border border-surface-container-highest/50">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-on-surface-variant uppercase tracking-wider">Valeur totale du stock</span>
                  <div className="p-2 rounded-lg bg-surface-container-high text-primary">
                    <Wallet className="w-4 h-4" />
                  </div>
                </div>
                <div>
                  <div className="font-headline text-2xl font-bold text-on-surface tracking-tight">
                    {formatMoney(totalStockValuation)}
                  </div>
                  <div className="flex items-center text-xs text-primary gap-1 mt-0.5">
                    <ArrowUpRight className="w-3.5 h-3.5" />
                    <span>Calculé au coût référence</span>
                  </div>
                </div>
                <div className="w-full bg-surface-container-highest rounded-full h-1.5 overflow-hidden">
                  <div className="bg-primary h-1.5 rounded-full" style={{ width: '82%' }}></div>
                </div>
              </div>

              {/* Card 2: Références Actives */}
              <div className="relative overflow-hidden rounded-xl bg-surface-container p-4 flex flex-col justify-between gap-3 shadow-md border border-surface-container-highest/50">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-on-surface-variant uppercase tracking-wider">Références actives</span>
                  <div className="p-2 rounded-lg bg-surface-container-high text-secondary">
                    <Package className="w-4 h-4" />
                  </div>
                </div>
                <div>
                  <div className="font-headline text-2xl font-bold text-on-surface tracking-tight">
                    {activeProductsCount}
                  </div>
                  <span className="text-xs text-on-surface-variant">sur {displayedProducts.length} cataloguées</span>
                </div>
                <div className="flex items-center gap-1.5 text-on-surface-variant text-xs">
                  <span className="w-2 h-2 rounded-full bg-primary-container"></span>
                  <span>{displayedProducts.length > 0 ? Math.round((activeProductsCount / displayedProducts.length) * 100) : 100}% d'activité</span>
                </div>
              </div>

              {/* Card 3: Alertes Rupture / Stock Bas */}
              <div className="relative overflow-hidden rounded-xl bg-surface-container p-4 flex flex-col justify-between gap-3 shadow-md border border-surface-container-highest/50">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-on-surface-variant uppercase tracking-wider">Stock Critique</span>
                  <div className={`p-2 rounded-lg ${catalogLowStockCount > 0 ? 'bg-error-container text-error animate-pulse' : 'bg-surface-container-high text-on-surface-variant'}`}>
                    <AlertTriangle className="w-4 h-4" />
                  </div>
                </div>
                <div className="flex items-baseline justify-between">
                  <div className={`font-headline text-2xl font-bold tracking-tight ${catalogLowStockCount > 0 ? 'text-error' : 'text-on-surface'}`}>
                    {catalogLowStockCount}
                  </div>
                  {catalogLowStockCount > 0 && (
                    <span className="px-2 py-0.5 rounded bg-error-container text-on-error-container text-[11px] font-bold">
                      Action requise
                    </span>
                  )}
                </div>
                <div className="flex items-center justify-between text-on-surface-variant text-xs">
                  <span>En dessous du seuil min</span>
                  <span className={outOfStockCount > 0 ? 'text-error font-semibold' : 'text-on-surface-variant'}>
                    {outOfStockCount} rupture(s)
                  </span>
                </div>
              </div>

              {/* Card 4: Familles & Recettes */}
              <div className="relative overflow-hidden rounded-xl bg-surface-container p-4 flex flex-col justify-between gap-3 shadow-md border border-surface-container-highest/50">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-on-surface-variant uppercase tracking-wider">Familles de Produits</span>
                  <div className="p-2 rounded-lg bg-surface-container-high text-tertiary">
                    <Layers className="w-4 h-4" />
                  </div>
                </div>
                <div>
                  <div className="font-headline text-2xl font-bold text-on-surface tracking-tight">
                    {displayedFamilies.length}
                  </div>
                  <span className="text-xs text-on-surface-variant">Familles actives configurées</span>
                </div>
                <div className="flex items-center gap-1.5 text-on-surface-variant text-xs">
                  <span className="w-2 h-2 rounded-full bg-tertiary"></span>
                  <span>Articles fabriqués &amp; revente</span>
                </div>
              </div>
            </div>

            {/* Filter Controls Bar */}
            <div className="p-3 rounded-xl bg-surface-container flex flex-col md:flex-row items-center justify-between gap-3 border border-surface-container-highest/60 shadow-sm">
              <div className="relative w-full md:w-96">
                <Search className="w-4 h-4 text-on-surface-variant absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Rechercher produit, code-barres, catégorie..."
                  value={catalogSearch}
                  onChange={e => setCatalogSearch(e.target.value)}
                  className="w-full pl-9 pr-8 py-2 bg-surface-container-lowest rounded-xl text-xs text-on-surface placeholder:text-on-surface-variant border border-surface-container-highest/50 focus:outline-none focus:ring-1 focus:ring-primary transition-all font-medium"
                />
                {catalogSearch && (
                  <button
                    type="button"
                    onClick={() => setCatalogSearch('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-on-surface-variant hover:text-on-surface p-0.5"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Status Toggle Filter Pills */}
              <div className="flex items-center gap-1.5 overflow-x-auto w-full md:w-auto pb-1 md:pb-0">
                <button
                  type="button"
                  onClick={() => {
                    setCatalogLowStockOnly(false);
                    setShowInactiveCatalog(false);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${
                    !catalogLowStockOnly && !showInactiveCatalog
                      ? 'bg-primary-container text-on-primary-container font-bold shadow-sm'
                      : 'bg-surface-container-high hover:bg-surface-bright text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  Tous ({products.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCatalogLowStockOnly(false);
                    setShowInactiveCatalog(false);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${
                    !catalogLowStockOnly && !showInactiveCatalog && catalogSearch === ''
                      ? 'bg-surface-container-high text-on-surface-variant'
                      : 'bg-surface-container-high hover:bg-surface-bright text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  En stock ({products.length - catalogLowStockCount})
                </button>
                <button
                  type="button"
                  onClick={() => setCatalogLowStockOnly(prev => !prev)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap flex items-center gap-1.5 transition-all ${
                    catalogLowStockOnly
                      ? 'bg-amber-500 text-slate-950 font-bold shadow-sm'
                      : 'bg-surface-container-high hover:bg-surface-bright text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  <span className="w-2 h-2 rounded-full bg-amber-400"></span>
                  <span>Stock bas ({catalogLowStockCount})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowInactiveCatalog(prev => !prev)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap flex items-center gap-1.5 transition-all ${
                    showInactiveCatalog
                      ? 'bg-secondary text-on-secondary font-bold shadow-sm'
                      : 'bg-surface-container-high hover:bg-surface-bright text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>Inactifs</span>
                </button>
              </div>
            </div>

            {/* Product Families Section */}
            {displayedFamilies.length > 0 && (
              <div className="bg-surface-container rounded-xl p-4 space-y-3 border border-surface-container-highest/60 shadow-sm">
                <div className="flex justify-between items-center">
                  <h3 className="text-xs font-bold text-on-surface uppercase tracking-wider flex items-center gap-2">
                    <Layers className="w-4 h-4 text-tertiary" />
                    <span>Familles de Produits ({displayedFamilies.length})</span>
                  </h3>
                  <span className="text-xs text-on-surface-variant">Catégorie, type et recette</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {displayedFamilies.map(f => (
                    <div key={f.id} className={`p-3 rounded-xl flex items-center justify-between border ${
                      f.active === 0 
                        ? 'bg-surface-container-low/60 border-surface-container-highest/40 opacity-70' 
                        : 'bg-surface-container-high/50 border-surface-container-highest/60 hover:border-primary/50 transition-colors'
                    }`}>
                      <div>
                        <div className="font-bold text-xs text-on-surface flex items-center gap-1.5">
                          <span>{f.name}</span>
                          {f.active === 0 && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-surface-container-highest text-on-surface-variant uppercase">
                              Inactif
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-on-surface-variant mt-0.5">
                          {f.category} • <span className={f.type === 'MANUFACTURED' ? 'text-primary font-semibold' : 'text-secondary font-semibold'}>{f.type}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => {
                            setProductToEdit(null);
                            setFamilyToEdit(f);
                            setIsCreateProductOpen(true);
                          }}
                          className="px-2 py-1 bg-surface-container hover:bg-surface-bright text-on-surface font-semibold rounded-lg border border-surface-container-highest/60 text-xs flex items-center gap-1 transition-colors"
                        >
                          <Edit2 className="w-3 h-3 text-on-surface-variant" />
                          Modifier
                        </button>
                        <button
                          onClick={() => handleDeleteFamily(f)}
                          className="p-1.5 bg-surface-container hover:bg-error-container text-on-surface-variant hover:text-error rounded-lg border border-surface-container-highest/60 transition-colors"
                          title="Supprimer la famille"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* High Polish Dark Data Table */}
            <div className="rounded-xl bg-surface-container border border-surface-container-highest/60 shadow-xl overflow-hidden flex flex-col max-h-[calc(100vh-300px)]">
              <div className="overflow-x-auto overflow-y-auto flex-1">
                <table className="w-full text-left border-collapse text-xs min-w-[750px]">
                  <thead className="sticky top-0 bg-surface-container-high text-on-surface-variant font-semibold uppercase tracking-wider text-[11px] z-10 select-none border-b border-surface-container-highest/80">
                    <tr>
                      <th className="py-3 px-3.5">Désignation</th>
                      <th className="py-3 px-3">Catégorie</th>
                      <th className="py-3 px-3">Format</th>
                      <th className="py-3 px-3">Code-barres</th>
                      <th className="py-3 px-3 text-right">Coût Réf.</th>
                      <th className="py-3 px-3 text-right">Prix Détail (TTC)</th>
                      <th className="py-3 px-3 text-right">Prix Gros (TTC)</th>
                      <th className="py-3 px-3 text-center">Stock</th>
                      <th className="py-3 px-3.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-container-highest/40 text-on-surface">
                    {filteredProducts.map(p => (
                      <tr 
                        key={p.id} 
                        className={`hover:bg-surface-container-high/40 transition-colors ${
                          p.active === 0 ? "opacity-60 bg-surface-container-low/40" : ""
                        }`}
                      >
                        <td className="py-2.5 px-3.5 font-bold text-on-surface">
                          <div className="flex items-center gap-2">
                            {p.image_url ? (
                              <img
                                src={p.image_url}
                                alt={p.name}
                                className="w-8 h-8 rounded-lg object-cover border border-surface-container-highest shrink-0"
                              />
                            ) : null}
                            <div className="flex items-center gap-1.5">
                              <span>{p.name}</span>
                              {p.active === 0 && (
                                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-surface-container-highest text-on-surface-variant uppercase">
                                  Inactif
                                </span>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-on-surface-variant">{p.category}</td>
                        <td className="py-2.5 px-3">
                          <span className="bg-surface-container-high/60 text-on-surface px-2 py-0.5 rounded text-[11px] font-semibold border border-surface-container-highest/40">
                            {p.size_label || 'Pièce'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-on-surface-variant">{p.barcode || '—'}</td>
                        <td className="py-2.5 px-3 text-right font-mono text-on-surface-variant tabular-nums">{formatMoney(p.cost_reference)}</td>
                        <td className="py-2.5 px-3 text-right font-headline font-bold text-primary tabular-nums">{formatMoney(p.retail_price)}</td>
                        <td className="py-2.5 px-3 text-right font-headline font-bold text-secondary tabular-nums">{formatMoney(p.wholesale_price)}</td>
                        <td className="py-2.5 px-3 text-center">
                          <span className={`px-2 py-0.5 rounded-full font-bold font-mono text-xs ${
                            p.stock_quantity <= 0
                              ? 'bg-error-container text-on-error-container'
                              : p.stock_quantity <= p.low_stock_threshold
                              ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                              : 'bg-primary/10 text-primary border border-primary/20'
                          }`}>
                            {p.stock_quantity}
                          </span>
                        </td>
                        <td className="py-2.5 px-3.5 text-right whitespace-nowrap space-x-1.5">
                          <button
                            onClick={() => {
                              setFamilyToEdit(null);
                              setProductToEdit(p);
                              setIsCreateProductOpen(true);
                            }}
                            className="px-2.5 py-1 bg-surface-container-high hover:bg-surface-bright text-on-surface font-semibold rounded-lg text-xs inline-flex items-center gap-1 transition-colors border border-surface-container-highest/60"
                          >
                            <Edit2 className="w-3 h-3 text-on-surface-variant" />
                            Modifier
                          </button>
                          <button
                            onClick={() => handleDeleteProduct(p)}
                            className="p-1.5 text-on-surface-variant hover:text-error hover:bg-error-container/40 rounded-lg transition-colors inline-flex items-center"
                            title="Supprimer l'article"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                    {products.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="p-8 text-center text-on-surface-variant">
                          Aucun produit dans le catalogue. Cliquez sur « + Nouvel Article » ci-dessus pour en créer un.
                        </td>
                      </tr>
                    ) : filteredProducts.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="p-8 text-center text-on-surface-variant">
                          Aucun résultat pour cette recherche
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Batch Detail Modal (row click) */}
            <BatchDetailModal
              isOpen={Boolean(batchDetailId)}
              onClose={() => setBatchDetailId(null)}
              batchId={batchDetailId}
            />
          </div>
        )}

        {/* 2. MATERIALS TAB */}
        {activeTab === 'MATERIALS' && (
          <div className="space-y-6">
            <div className="flex flex-wrap justify-between items-center gap-3">
              <div>
                <h2 className="text-lg font-black text-on-surface">Matières Premières & Emballages</h2>
                <p className="text-xs text-on-surface-variant">Suivi des produits chimiques, emballages, coûts unitaires et stocks</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    setInventoryAdjDefaultType('RAW_MATERIAL');
                    setIsInventoryAdjustmentOpen(true);
                  }}
                  className="flex items-center gap-1.5 bg-surface-container hover:bg-surface-bright text-on-surface text-xs font-bold px-3 py-2 rounded-xl transition-colors border border-surface-container-highest/60"
                >
                  <Scale className="w-4 h-4 text-on-surface-variant" />
                  Ajustement de Stock
                </button>
                <button
                  type="button"
                  onClick={() => setIsCategoriesModalOpen(true)}
                  className="flex items-center gap-1.5 bg-secondary/10 hover:bg-secondary/20 text-secondary text-xs font-bold px-3 py-2 rounded-xl transition-colors border border-secondary/30"
                >
                  <Layers className="w-4 h-4 text-secondary" />
                  Gérer Catégories
                </button>
                <button
                  onClick={() => {
                    setMaterialToEdit(null);
                    setIsCreateMaterialOpen(true);
                  }}
                  className="flex items-center gap-1.5 bg-primary hover:bg-primary/90 text-on-primary text-xs font-bold px-3.5 py-2 rounded-xl shadow-[0_0_15px_rgba(78,222,163,0.25)] transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  + Nouvelle Matière
                </button>
              </div>
            </div>

            {/* Filter Bar (Search, Low Stock) */}
            <div className="flex flex-wrap items-center justify-between gap-3 bg-surface-container p-3 rounded-2xl border border-surface-container-highest/60">
              <div className="relative flex-1 min-w-[220px] max-w-sm">
                <Search className="w-4 h-4 text-on-surface-variant absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Rechercher matière première, catégorie..."
                  value={materialsSearch}
                  onChange={e => setMaterialsSearch(e.target.value)}
                  className="w-full pl-9 pr-8 py-2 bg-surface-container-lowest border border-surface-container-highest/60 text-on-surface rounded-xl text-xs outline-none focus:ring-1 focus:ring-primary"
                />
                {materialsSearch && (
                  <button
                    type="button"
                    onClick={() => setMaterialsSearch('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-on-surface-variant hover:text-on-surface p-0.5"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMaterialsLowStockOnly(prev => !prev)}
                  className={`flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-xl transition-colors border ${
                    materialsLowStockOnly
                      ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                      : 'bg-surface-container-high hover:bg-surface-bright text-on-surface border-surface-container-highest/60'
                  }`}
                >
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>Stock bas ({materialsLowStockCount})</span>
                </button>
              </div>
            </div>

            <div className="rounded-xl bg-surface-container border border-surface-container-highest/60 shadow-xl overflow-hidden flex flex-col max-h-[calc(100vh-280px)]">
              <div className="overflow-x-auto overflow-y-auto flex-1">
                <table className="w-full text-left border-collapse text-xs min-w-[700px]">
                <thead className="sticky top-0 bg-surface-container-high text-on-surface-variant font-semibold uppercase tracking-wider text-[11px] z-10 select-none border-b border-surface-container-highest/80">
                  <tr>
                    <th className="py-2.5 px-3">Matière Première</th>
                    <th className="py-2.5 px-3">Catégorie</th>
                    <th className="py-2.5 px-3">Unité</th>
                    <th className="py-2.5 px-3 text-right">Coût / Unité</th>
                    <th className="py-2.5 px-3 text-center">Stock</th>
                    <th className="py-2.5 px-3">Dernier Fournisseur</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-container-highest/40 text-on-surface">
                  {filteredMaterials.map(m => {
                    const cat = m.category || m.type || 'General';
                    const cost = m.current_cost_per_unit ?? m.latest_purchase_cost ?? 0;
                    return (
                      <tr key={m.id} className="hover:bg-surface-container-high/40 transition-colors">
                        <td className="py-2 px-3 font-bold text-on-surface">{m.name}</td>
                        <td className="py-2 px-3">
                          <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-surface-container-high/60 text-on-surface border border-surface-container-highest/40 uppercase">
                            {cat}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-on-surface-variant font-semibold">{m.unit}</td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-primary tabular-nums">{formatMoney(cost)}</td>
                        <td className="py-2 px-3 text-center">
                          <span className={`px-2 py-0.5 rounded-full font-bold font-mono text-xs ${
                            m.stock_quantity <= (m.low_stock_threshold || 0) ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30' : 'bg-primary/10 text-primary border border-primary/20'
                          }`}>
                            {m.stock_quantity}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-on-surface-variant">{m.latest_supplier_name || '—'}</td>
                        <td className="py-2 px-3 text-right space-x-1.5 whitespace-nowrap">
                          <button
                            onClick={() => {
                              setMaterialToEdit(m);
                              setIsCreateMaterialOpen(true);
                            }}
                            className="px-2.5 py-1 bg-surface-container-high hover:bg-surface-bright text-on-surface font-semibold rounded-lg text-xs inline-flex items-center gap-1 transition-colors border border-surface-container-highest/60"
                          >
                            <Edit2 className="w-3 h-3 text-on-surface-variant" />
                            Modifier
                          </button>
                          <button
                            onClick={() => setMaterialForPriceHistory(m)}
                            className="px-2.5 py-1 bg-secondary/10 hover:bg-secondary/20 text-secondary font-semibold rounded-lg text-xs inline-flex items-center gap-1 transition-colors border border-secondary/30"
                          >
                            <TrendingUp className="w-3 h-3 text-secondary" />
                            Historique Prix
                          </button>
                          <button
                            onClick={() => handleDeleteMaterial(m)}
                            className="p-1.5 text-on-surface-variant hover:text-error hover:bg-error-container/40 rounded-lg transition-colors inline-flex items-center"
                            title="Supprimer la matière"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {materials.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-on-surface-variant">
                        Aucune matière première enregistrée. Cliquez sur « + Nouvelle Matière » pour en ajouter une.
                      </td>
                    </tr>
                  ) : filteredMaterials.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-on-surface-variant">
                        Aucun résultat pour cette recherche
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
              </div>
            </div>

            {/* Inventory Adjustments Audit Log */}
            <div className="rounded-xl bg-surface-container border border-surface-container-highest/60 shadow-xl overflow-hidden mt-6">
              <div className="px-5 py-3.5 border-b border-surface-container-highest/80 bg-surface-container-high flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Scale className="w-4 h-4 text-on-surface-variant" />
                  <h3 className="font-bold text-xs text-on-surface uppercase tracking-wider">
                    Journal des Ajustements de Stock ({inventoryAdjustments.length})
                  </h3>
                </div>
              </div>
              <div className="overflow-x-auto max-h-72 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs min-w-[650px]">
                  <thead className="sticky top-0 bg-surface-container-high text-on-surface-variant font-semibold uppercase tracking-wider text-[11px] z-10 select-none border-b border-surface-container-highest/80">
                    <tr>
                      <th className="py-2.5 px-3">Date</th>
                      <th className="py-2.5 px-3">Type</th>
                      <th className="py-2.5 px-3">Article / Matière</th>
                      <th className="py-2.5 px-3">Motif</th>
                      <th className="py-2.5 px-3 text-center">Écart</th>
                      <th className="py-2.5 px-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-container-highest/40 text-on-surface">
                    {inventoryAdjustments.map(adj => (
                      <tr key={adj.id} className="hover:bg-surface-container-high/40 transition-colors">
                        <td className="py-2 px-3 text-on-surface-variant font-mono text-[11px]">{formatDateTime(adj.date || adj.created_at)}</td>
                        <td className="py-2 px-3">
                          <span className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${
                            adj.item_type === 'RAW_MATERIAL' ? 'bg-amber-500/10 text-amber-300 border-amber-500/30' : 'bg-primary/10 text-primary border border-primary/20'
                          }`}>
                            {adj.item_type}
                          </span>
                        </td>
                        <td className="py-2 px-3 font-bold text-on-surface">{adj.item_name || '—'}</td>
                        <td className="py-2 px-3 text-on-surface-variant">{adj.reason}</td>
                        <td className="py-2 px-3 text-center font-mono font-bold tabular-nums">
                          <span className={adj.quantity_delta >= 0 ? 'text-primary' : 'text-rose-400'}>
                            {adj.quantity_delta > 0 ? `+${adj.quantity_delta}` : adj.quantity_delta} {adj.unit_or_size || ''}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right">
                          <button
                            onClick={() => handleDeleteAdjustment(adj)}
                            className="p-1.5 text-on-surface-variant hover:text-error hover:bg-error-container/40 rounded-lg transition-colors inline-flex items-center"
                            title="Annuler & supprimer l'ajustement"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                    {inventoryAdjustments.length === 0 && (
                      <tr>
                        <td colSpan={6} className="p-6 text-center text-on-surface-variant">
                          Aucun ajustement de stock enregistré.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Unified stock movement ledger: every source that changes stock */}
            <div className="rounded-xl bg-surface-container border border-surface-container-highest/60 shadow-xl overflow-hidden mt-6">
              <div className="px-5 py-3.5 border-b border-surface-container-highest/80 bg-surface-container-high flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Scale className="w-4 h-4 text-on-surface-variant" />
                  <h3 className="font-bold text-xs text-on-surface uppercase tracking-wider">
                    Mouvements de Stock — Toutes Sources ({stockMovements.length})
                  </h3>
                </div>
              </div>
              <div className="overflow-x-auto max-h-72 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs min-w-[650px]">
                  <thead className="sticky top-0 bg-surface-container-high text-on-surface-variant font-semibold uppercase tracking-wider text-[11px] z-10 select-none border-b border-surface-container-highest/80">
                    <tr>
                      <th className="py-2.5 px-3">Date</th>
                      <th className="py-2.5 px-3">Source</th>
                      <th className="py-2.5 px-3">Article / Matière</th>
                      <th className="py-2.5 px-3">Référence</th>
                      <th className="py-2.5 px-3 text-center">Écart</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-container-highest/40 text-on-surface">
                    {stockMovements.map(mov => (
                      <tr key={`${mov.source}-${mov.id}`} className="hover:bg-surface-container-high/40 transition-colors">
                        <td className="py-2 px-3 text-on-surface-variant font-mono text-[11px]">{formatDateTime(mov.date)}</td>
                        <td className="py-2 px-3">
                          <span className="px-2 py-0.5 rounded text-[11px] font-semibold border bg-surface-container-high text-on-surface-variant border-surface-container-highest/60">
                            {mov.source}
                          </span>
                        </td>
                        <td className="py-2 px-3 font-bold text-on-surface">{mov.item_name || '—'}</td>
                        <td className="py-2 px-3 text-on-surface-variant">{mov.reference || '—'}</td>
                        <td className="py-2 px-3 text-center font-mono font-bold tabular-nums">
                          <span className={mov.quantity_delta >= 0 ? 'text-primary' : 'text-rose-400'}>
                            {mov.quantity_delta > 0 ? `+${mov.quantity_delta}` : mov.quantity_delta} {mov.unit || ''}
                          </span>
                        </td>
                      </tr>
                    ))}
                    {stockMovements.length === 0 && (
                      <tr>
                        <td colSpan={5} className="p-6 text-center text-on-surface-variant">
                          Aucun mouvement de stock enregistré.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* 3. PRODUCTION WIZARD TAB */}
        {activeTab === 'PRODUCTION' && (
          <div className="space-y-6">
            <div className="flex flex-wrap justify-between items-center gap-3">
              <div>
                <h2 className="text-lg font-black text-on-surface">Assistant de Production par Lots</h2>
                <p className="text-xs text-on-surface-variant">
                  Fabriquez des articles finis avec déduction automatique des matières premières et calcul du coût unitaire
                </p>
              </div>
              <button
                onClick={() => setIsCreateFormulationOpen(true)}
                className="flex items-center gap-1.5 bg-primary hover:bg-primary/90 text-on-primary text-xs font-bold px-3.5 py-2 rounded-xl shadow-[0_0_15px_rgba(78,222,163,0.25)] transition-colors"
              >
                <Plus className="w-4 h-4" />
                + Nouvelle Recette
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Production Form */}
              <div className="rounded-xl bg-surface-container border border-surface-container-highest/60 p-5 shadow-xl">
                <form onSubmit={handleRunBatchWizard} className="space-y-4">
                  {/* 1. Recipe Selection */}
                  <div>
                    <label htmlFor="wizard-recipe-select" className="block text-xs font-bold text-on-surface-variant mb-1 uppercase tracking-wider">
                      1. Sélectionner la Recette *
                    </label>
                    <select
                      id="wizard-recipe-select"
                      value={selectedFormulationId}
                      onChange={e => {
                        setSelectedFormulationId(e.target.value);
                        setTargetProductId('');
                      }}
                      required
                      className="w-full text-xs font-semibold px-3 py-2 bg-surface-container-lowest text-on-surface border border-surface-container-highest/60 rounded-xl focus:ring-1 focus:ring-primary focus:outline-none"
                    >
                      <option value="" className="bg-surface-container text-on-surface">Choisir une recette...</option>
                      {formulations.map(f => (
                        <option key={f.id} value={f.id} className="bg-surface-container text-on-surface">
                          {f.name} (Est. {formatMoney(f.cost_per_liter)} / L)
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* 2. Target Product Selection */}
                  <div>
                    <label htmlFor="wizard-product-select" className="block text-xs font-bold text-on-surface-variant mb-1 uppercase tracking-wider">
                      2. Article Produit à Réapprovisionner *
                    </label>
                    <select
                      id="wizard-product-select"
                      value={targetProductId}
                      onChange={e => {
                        const newId = e.target.value;
                        setTargetProductId(newId);
                        const prod = products.find(p => p.id === newId);
                        const selForm = formulations.find(f => f.id === selectedFormulationId);
                        const yUnit = (selForm as any)?.base_yield_unit || 'L';
                        const isPiece = ['pcs', 'piece', 'pieces', 'unit', 'unite', 'unites'].includes(String(yUnit).toLowerCase());
                        const effectiveSize = (prod?.size_volume && prod.size_volume > 0)
                          ? prod.size_volume
                          : (isPiece ? 1 : null);
                        if (effectiveSize) {
                          const v = parseFloat(batchVolume);
                          if (!isNaN(v) && v > 0) {
                            const u = Math.round((v / effectiveSize) * 1000) / 1000;
                            setUnitsProduced(String(u));
                          }
                        }
                      }}
                      required
                      className="w-full text-xs font-semibold px-3 py-2 bg-surface-container-lowest text-on-surface border border-surface-container-highest/60 rounded-xl focus:ring-1 focus:ring-primary focus:outline-none"
                    >
                      <option value="" className="bg-surface-container text-on-surface">Choisir l'article fini à réapprovisionner...</option>
                      {(() => {
                        const familyById = new Map((families || []).map(f => [f.id, f]));
                        const linkedProducts = products.filter(p => {
                          const fam = p.family_id ? familyById.get(p.family_id) : undefined;
                          const isMfg = fam ? fam.type === 'MANUFACTURED' : (p.product_type === 'MANUFACTURED' || !p.product_type);
                          return isMfg && Boolean(selectedFormulationId && fam?.formulation_id === selectedFormulationId);
                        });
                        const otherMfgProducts = products.filter(p => {
                          const fam = p.family_id ? familyById.get(p.family_id) : undefined;
                          const isMfg = fam ? fam.type === 'MANUFACTURED' : (p.product_type === 'MANUFACTURED' || !p.product_type);
                          return isMfg && (!selectedFormulationId || fam?.formulation_id !== selectedFormulationId);
                        });

                        return (
                          <>
                            {linkedProducts.length > 0 && (
                              <optgroup label="Produits liés à cette recette" className="bg-surface-container text-on-surface">
                                {linkedProducts.map(p => (
                                  <option key={p.id} value={p.id} className="bg-surface-container text-on-surface">
                                    {p.name} ({p.size_label || 'Pièce'}) — Stock: {p.stock_quantity}
                                  </option>
                                ))}
                              </optgroup>
                            )}
                            {otherMfgProducts.length > 0 && (
                              <optgroup label={linkedProducts.length > 0 ? "Autres produits fabriqués" : "Tous les produits fabriqués"} className="bg-surface-container text-on-surface">
                                {otherMfgProducts.map(p => (
                                  <option key={p.id} value={p.id} className="bg-surface-container text-on-surface">
                                    {p.name} ({p.size_label || 'Pièce'}) — Stock: {p.stock_quantity}
                                  </option>
                                ))}
                              </optgroup>
                            )}
                          </>
                        );
                      })()}
                    </select>

                    {/* Missing size warning or size volume used */}
                    {(() => {
                      const selectedTargetProduct = products.find(p => p.id === targetProductId);
                      const selectedFormulation = formulations.find(f => f.id === selectedFormulationId);
                      const yieldUnit = (selectedFormulation as any)?.base_yield_unit || 'L';
                      const isPieceUnit = ['pcs', 'piece', 'pieces', 'unit', 'unite', 'unites'].includes(String(yieldUnit).toLowerCase());

                      if (selectedTargetProduct) {
                        if (selectedTargetProduct.size_volume !== null && selectedTargetProduct.size_volume !== undefined && selectedTargetProduct.size_volume > 0) {
                          return (
                            <div className="text-[11px] text-primary font-bold bg-primary/10 px-2.5 py-1 rounded-lg border border-primary/20 inline-flex items-center gap-1.5 mt-1.5">
                              Format unitaire utilisé : {selectedTargetProduct.size_volume} {yieldUnit}
                            </div>
                          );
                        } else if (isPieceUnit) {
                          return (
                            <div className="text-[11px] text-primary font-bold bg-primary/10 px-2.5 py-1 rounded-lg border border-primary/20 inline-flex items-center gap-1.5 mt-1.5">
                              Format unitaire utilisé : 1
                            </div>
                          );
                        } else {
                          return (
                            <div className="p-3 bg-amber-500/10 border border-amber-500/30 text-amber-200 rounded-xl text-xs flex items-center justify-between mt-2">
                              <span className="flex items-center gap-1.5 font-semibold">
                                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                                Format manquant : cet article n'a aucun volume unitaire configuré.
                              </span>
                              <button
                                type="button"
                                onClick={() => setIsBatchCostModalOpen(true)}
                                className="font-bold underline text-secondary hover:text-secondary-bright ml-2 shrink-0 text-xs"
                              >
                                Tailles & Coûts
                              </button>
                            </div>
                          );
                        }
                      }

                      if (selectedFormulationId) {
                        const familyById = new Map((families || []).map(f => [f.id, f]));
                        const hasLinked = products.some(p => {
                          const fam = p.family_id ? familyById.get(p.family_id) : undefined;
                          return fam && fam.type === 'MANUFACTURED' && fam.formulation_id === selectedFormulationId;
                        });
                        if (!hasLinked) {
                          return (
                            <p className="text-[11px] text-amber-300 font-semibold mt-1">
                              ℹ️ Cette formule n'est pas encore liée à une famille spécifique. Vous pouvez choisir n'importe quel produit fabriqué ci-dessus.
                            </p>
                          );
                        }
                      }
                      return null;
                    })()}
                  </div>

                  {/* 3. Batch Volume & Units Produced with Bi-Directional Derivation */}
                  {(() => {
                    const selectedFormulation = formulations.find(f => f.id === selectedFormulationId);
                    const selectedTargetProduct = products.find(p => p.id === targetProductId);
                    const yieldUnit = (selectedFormulation as any)?.base_yield_unit || 'L';
                    const isPieceUnit = ['pcs', 'piece', 'pieces', 'unit', 'unite', 'unites'].includes(String(yieldUnit).toLowerCase());
                    const effectiveSize = (selectedTargetProduct?.size_volume && selectedTargetProduct.size_volume > 0)
                      ? selectedTargetProduct.size_volume
                      : (isPieceUnit ? 1 : null);
                    const volumeUnitLabel = isPieceUnit ? 'Pièces' : yieldUnit === 'kg' ? 'Kilogrammes' : 'Litres';

                    return (
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label htmlFor="wizard-batch-volume" className="block text-xs font-bold text-on-surface-variant mb-1 uppercase tracking-wider">
                            Volume du Lot ({volumeUnitLabel}) *
                          </label>
                          <input
                            id="wizard-batch-volume"
                            type="number"
                            step="any"
                            min="0.001"
                            required
                            value={batchVolume}
                            onChange={e => {
                              const newVol = e.target.value;
                              setBatchVolume(newVol);
                              if (effectiveSize && effectiveSize > 0) {
                                const v = parseFloat(newVol);
                                if (!isNaN(v) && v > 0) {
                                  const u = Math.round((v / effectiveSize) * 1000) / 1000;
                                  setUnitsProduced(String(u));
                                }
                              }
                            }}
                            className="w-full text-xs font-bold font-mono px-3 py-2 bg-surface-container-lowest text-on-surface border border-surface-container-highest/60 rounded-xl focus:ring-1 focus:ring-primary focus:outline-none"
                          />
                        </div>
                        <div>
                          <label htmlFor="wizard-units-produced" className="block text-xs font-bold text-on-surface-variant mb-1 uppercase tracking-wider">
                            Unités Produites *
                          </label>
                          <input
                            id="wizard-units-produced"
                            type="number"
                            step="any"
                            min="0.001"
                            required
                            value={unitsProduced}
                            onChange={e => {
                              const newUnits = e.target.value;
                              setUnitsProduced(newUnits);
                              if (effectiveSize && effectiveSize > 0) {
                                const u = parseFloat(newUnits);
                                if (!isNaN(u) && u > 0) {
                                  const v = Math.round((u * effectiveSize) * 1000) / 1000;
                                  setBatchVolume(String(v));
                                }
                              }
                            }}
                            className="w-full text-xs font-bold font-mono px-3 py-2 bg-surface-container-lowest text-on-surface border border-surface-container-highest/60 rounded-xl focus:ring-1 focus:ring-primary focus:outline-none"
                          />
                        </div>
                      </div>
                    );
                  })()}

                  <button
                    type="submit"
                    disabled={isExecutingBatch || (() => {
                      const p = products.find(x => x.id === targetProductId);
                      const f = formulations.find(x => x.id === selectedFormulationId);
                      const unit = (f as any)?.base_yield_unit || 'L';
                      const isPiece = ['pcs', 'piece', 'pieces', 'unit', 'unite', 'unites'].includes(String(unit).toLowerCase());
                      if (isPiece) return false;
                      return Boolean(p && (p.size_volume === null || p.size_volume === undefined || p.size_volume <= 0));
                    })()}
                    className="w-full py-3 bg-primary hover:bg-primary/90 disabled:opacity-50 text-on-primary font-bold rounded-xl shadow-[0_0_15px_rgba(78,222,163,0.25)] text-xs transition-colors flex items-center justify-center gap-1.5"
                  >
                    <FlaskConical className="w-4 h-4" />
                    {isExecutingBatch ? 'Production en cours...' : 'Lancer la Production du Lot'}
                  </button>
                </form>
              </div>

              {/* Batch Execution Results */}
              <div className="rounded-xl bg-surface-container border border-surface-container-highest/60 p-5 shadow-xl flex flex-col justify-center">
                {batchResult ? (
                  batchResult.error ? (
                    <div className="p-3 bg-error-container text-on-error-container rounded-xl text-xs flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 text-error" />
                      <span>{batchResult.error}</span>
                    </div>
                  ) : (
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 text-primary font-bold text-sm">
                      <Check className="w-5 h-5" />
                      <span>Lot fabriqué avec succès !</span>
                    </div>
                    <div className="bg-surface-container-lowest p-3 rounded-xl border border-surface-container-highest/60 text-xs space-y-1 font-mono text-on-surface">
                      <div>Numéro de Lot : <span className="font-bold text-primary">{batchResult.batch_number}</span></div>
                      <div>Coût Total : <span className="font-bold tabular-nums">{formatMoney(batchResult.total_batch_cost)}</span></div>
                      <div>Coût / Unité : <span className="font-bold text-primary tabular-nums">{formatMoney(batchResult.cost_per_unit)}</span></div>
                    </div>
                    {((batchResult.negative_stock_warnings && batchResult.negative_stock_warnings.length > 0) ||
                      (batchResult.warnings && batchResult.warnings.length > 0)) && (
                      <div className="bg-amber-500/10 border border-amber-500/30 p-3.5 rounded-xl text-xs text-amber-200 space-y-2">
                        <span className="font-bold block flex items-center gap-1.5 text-amber-400">
                          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                          Avertissements de déficit de stock (passé en négatif) :
                        </span>
                        <div className="space-y-1 pl-1">
                          {(batchResult.negative_stock_warnings || []).map((w: any, i: number) => (
                            <div key={i} className="text-pos-badge font-mono text-on-surface">
                              • <span className="font-sans font-bold text-on-surface">{w.material_name}</span> : Requis {w.quantity_required} {w.unit}, Disponible {w.current_stock} {w.unit} (Déficit : <span className="text-rose-400 font-bold">{w.deficit} {w.unit}</span>)
                            </div>
                          ))}
                          {(!batchResult.negative_stock_warnings && batchResult.warnings) &&
                            batchResult.warnings.map((w: string, i: number) => (
                              <div key={i} className="text-pos-badge text-on-surface">• {w}</div>
                            ))}
                        </div>
                      </div>
                    )}
                  </div>
                )) : (
                  <div className="text-center text-on-surface-variant text-xs py-12">
                    Remplissez le formulaire à gauche pour lancer une production.
                  </div>
                )}
              </div>
            </div>

            {/* Saved Formulations / Recipes */}
            <div className="rounded-xl bg-surface-container border border-surface-container-highest/60 p-5 shadow-xl space-y-3">
              <div className="flex justify-between items-center">
                <h3 className="text-xs font-bold text-on-surface uppercase tracking-wider">
                  Formulations & Recettes Configurées ({formulations.length})
                </h3>
                <span className="text-[11px] text-on-surface-variant">Modifier les composants, proportions ou prévisualiser les coûts de revient</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {formulations.map(f => (
                  <div key={f.id} className="p-3 bg-surface-container-high/60 border border-surface-container-highest/40 rounded-xl flex items-center justify-between">
                    <div>
                      <h4 className="font-bold text-xs text-on-surface">{f.name}</h4>
                      <p className="text-[11px] text-on-surface-variant">
                        Base: <span className="font-semibold text-on-surface">{f.base_volume || (f as any).base_volume_liters || 100}L</span> • Est: <span className="font-bold font-mono text-primary tabular-nums">{formatMoney(f.cost_per_liter)}/L</span>
                      </p>
                    </div>
                    <button
                      onClick={() => {
                        setFormulationToEdit(f);
                        setIsCreateFormulationOpen(true);
                      }}
                      className="px-2.5 py-1 bg-surface-container hover:bg-surface-bright text-on-surface font-semibold rounded-lg border border-surface-container-highest/60 text-xs flex items-center gap-1 transition-colors"
                    >
                      <Edit2 className="w-3 h-3 text-on-surface-variant" />
                      Consulter / Modifier
                    </button>
                  </div>
                ))}
                {formulations.length === 0 && (
                  <div className="col-span-3 text-center py-6 text-on-surface-variant text-xs">
                    Aucune recette configurée. Cliquez sur « + Nouvelle Recette » pour en créer une.
                  </div>
                )}
              </div>
            </div>

            {/* Production Batch History Table */}
            <div className="rounded-xl bg-surface-container border border-surface-container-highest/60 shadow-xl overflow-hidden flex flex-col max-h-[calc(100vh-280px)]">
              <div className="px-5 py-3.5 border-b border-surface-container-highest/80 bg-surface-container-high flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2">
                  <History className="w-4 h-4 text-primary" />
                  <h3 className="font-bold text-xs text-on-surface uppercase tracking-wider">
                    Historique des Lots de Production ({productionBatches.length})
                  </h3>
                </div>
              </div>
              <div className="overflow-x-auto overflow-y-auto flex-1">
                <table className="w-full text-left border-collapse text-xs min-w-[700px]">
                  <thead className="sticky top-0 bg-surface-container-high text-on-surface-variant font-semibold uppercase tracking-wider text-[11px] z-10 select-none border-b border-surface-container-highest/80">
                    <tr>
                      <th className="py-2.5 px-3">N° Lot</th>
                      <th className="py-2.5 px-3">Date</th>
                      <th className="py-2.5 px-3">Recette</th>
                      <th className="py-2.5 px-3">Article Réapprovisionné</th>
                      <th className="py-2.5 px-3 text-center">Volume Lot</th>
                      <th className="py-2.5 px-3 text-center">Unités Produites</th>
                      <th className="py-2.5 px-3 text-right">Coût / Unité</th>
                      <th className="py-2.5 px-3 text-right">Coût Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-container-highest/40 text-on-surface">
                    {productionBatches.map(b => (
                      <tr
                        key={b.id}
                        className="hover:bg-surface-container-high/40 transition-colors cursor-pointer"
                        onClick={() => setBatchDetailId(b.id)}
                        title="Voir le détail du lot"
                      >
                        <td className="py-2 px-3 font-mono font-bold text-primary">{b.batch_number}</td>
                        <td className="py-2 px-3 text-on-surface-variant font-mono text-[11px]">{formatDateTime(b.date || b.created_at)}</td>
                        <td className="py-2 px-3 font-semibold text-on-surface">{b.formulation_name}</td>
                        <td className="py-2 px-3 font-bold text-on-surface">{b.target_product_name} {b.size_label ? `(${b.size_label})` : ''}</td>
                        <td className="py-2 px-3 text-center font-mono font-bold text-on-surface tabular-nums">
                          {b.batch_volume !== null && b.batch_volume !== undefined
                            ? `${b.batch_volume} ${b.formulation_base_unit || (b as any).base_yield_unit || 'L'}`
                            : '—'}
                        </td>
                        <td className="py-2 px-3 text-center font-mono font-bold text-on-surface tabular-nums">{b.units_produced}</td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-primary tabular-nums">{formatMoney(b.cost_per_unit)}</td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-on-surface tabular-nums">{formatMoney(b.total_batch_cost)}</td>
                      </tr>
                    ))}
                    {productionBatches.length === 0 && (
                      <tr>
                        <td colSpan={8} className="p-8 text-center text-on-surface-variant">
                          Aucun lot de production enregistré. Lancez un lot via l'assistant ci-dessus.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* 4. CUSTOMERS TAB */}
        {activeTab === 'CUSTOMERS' && (
          <div className="space-y-6">
            <div className="flex flex-wrap justify-between items-center gap-3">
              <div>
                <h2 className="text-lg font-black text-on-surface">Comptes Clients & Billets de Dette</h2>
                <p className="text-xs text-on-surface-variant">Gestion des comptes clients, recharges de portefeuille et suivi des créances</p>
              </div>
              <button
                onClick={() => {
                  setCustomerToEdit(null);
                  setIsCreateCustomerOpen(true);
                }}
                className="flex items-center gap-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold px-3.5 py-2 rounded-xl shadow-sm transition-colors"
              >
                <Plus className="w-4 h-4" />
                + Nouveau Client
              </button>
            </div>

            {actionNotice && (
              <div className="p-3 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-xl text-xs font-bold">
                {actionNotice}
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Customer Directory */}
              <div className="lg:col-span-1 bg-surface-container rounded-2xl shadow-sm border border-surface-container-highest/60 p-3 space-y-2 max-h-96 overflow-y-auto">
                <h3 className="text-xs font-bold text-on-surface-variant uppercase tracking-wide px-1">
                  Répertoire Clients
                </h3>
                <div className="flex items-center gap-2 mb-2">
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-on-surface-variant/60 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      placeholder="Rechercher client, tél..."
                      value={customersSearch}
                      onChange={e => setCustomersSearch(e.target.value)}
                      className="w-full pl-8 pr-7 py-1.5 bg-surface-container-high border border-surface-container-highest/60 rounded-xl text-xs text-on-surface placeholder:text-on-surface-variant/60 outline-none focus:ring-2 focus:ring-primary"
                    />
                    {customersSearch && (
                      <button
                        type="button"
                        onClick={() => setCustomersSearch('')}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-on-surface-variant hover:text-on-surface"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setCustomersOverdueOnly(prev => !prev)}
                    className={`flex items-center gap-1 text-pos-badge font-bold px-2.5 py-1.5 rounded-xl transition-colors border shrink-0 ${
                      customersOverdueOnly
                        ? 'bg-rose-700 text-white border-rose-700 shadow-xs'
                        : 'bg-surface-container-high hover:bg-rose-950/40 text-rose-400 border-rose-500/40'
                    }`}
                    title="Afficher uniquement les clients avec dettes en retard"
                  >
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>En retard ({overdueCustomersCount})</span>
                  </button>
                </div>
                {filteredCustomers.map(c => (
                  <div
                    key={c.id}
                    onClick={() => handleSelectCustomerForTickets(c)}
                    className={`p-3 rounded-xl border cursor-pointer transition-all ${
                      selectedCustomer?.id === c.id
                        ? 'border-primary bg-primary/10 shadow-sm'
                        : 'border-surface-container-highest/60 hover:bg-surface-container-high/60'
                    }`}
                  >
                    <div className="flex justify-between items-start">
                      <div>
                        <h4 className="font-bold text-xs text-on-surface">{c.name}</h4>
                        <div className="flex items-center gap-1.5 mt-0.5">
                          <span className="text-pos-badge font-bold px-1.5 py-0.5 rounded bg-surface-container-highest text-on-surface-variant">
                            {c.type}
                          </span>
                          {c.has_overdue_tickets && (
                            <span className="text-pos-badge font-bold px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 uppercase">
                              En retard
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setCustomerToEdit(c);
                            setIsCreateCustomerOpen(true);
                          }}
                          className="p-1 text-on-surface-variant hover:text-on-surface hover:bg-surface-container-highest rounded-lg transition-colors"
                          title="Modifier le client"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteCustomer(c);
                          }}
                          className="p-1 text-on-surface-variant/60 hover:text-rose-400 hover:bg-rose-500/10 rounded-lg transition-colors"
                          title="Supprimer le client"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="flex justify-between items-center mt-2 text-pos-badge">
                      <span className="text-on-surface-variant">Portefeuille : {formatMoney(c.wallet_balance)}</span>
                      <span className={`font-bold font-mono ${c.has_overdue_tickets ? 'text-rose-400 font-black' : c.total_debt ? 'text-amber-400' : 'text-on-surface-variant'}`}>
                        Dette : {formatMoney(c.total_debt)}
                      </span>
                    </div>
                  </div>
                ))}
                {filteredCustomers.length === 0 && (
                  <div className="p-6 text-center text-on-surface-variant text-xs">
                    Aucun résultat pour cette recherche
                  </div>
                )}
              </div>

              {/* Customer Detail & Actions */}
              <div className="lg:col-span-2 bg-surface-container rounded-2xl shadow-sm border border-surface-container-highest/60 p-5 space-y-4">
                {selectedCustomer ? (
                  <>
                    <div className="flex justify-between items-center border-b border-surface-container-highest/60 pb-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-base font-black text-on-surface">{selectedCustomer.name}</h3>
                          <button
                            type="button"
                            onClick={() => setIsCustomerStatementOpen(true)}
                            className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-500/10 hover:bg-blue-500/20 text-blue-400 border border-blue-500/30 text-xs font-bold transition-colors cursor-pointer"
                            title="Consulter et imprimer le relevé de compte complet (A4 / PDF)"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            <span>Imprimer / PDF</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setIsCustomerStatementOpen(true)}
                            className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-surface-container-high hover:bg-surface-container-highest text-on-surface-variant border border-surface-container-highest/60 text-xs font-bold transition-colors cursor-pointer"
                            title="Exporter le relevé au format CSV"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Exporter CSV</span>
                          </button>
                        </div>
                        <p className="text-xs text-on-surface-variant">{selectedCustomer.phone || 'Sans téléphone'} • {selectedCustomer.address || 'Sans adresse'}</p>
                      </div>
                      <div className="text-right">
                        <span className="text-xs text-on-surface-variant block">Dette Totale Ouverte :</span>
                        <span className="text-lg font-black text-amber-400 font-mono tabular-nums">
                          {formatMoney(selectedCustomer.total_debt)}
                        </span>
                      </div>
                    </div>

                    {/* Debt & Wallet Operations */}
                    <div className="grid grid-cols-2 gap-4">
                      {/* FIFO Debt Repayment */}
                      <div className="bg-amber-950/20 p-3 rounded-xl border border-amber-500/30 space-y-2">
                        <span className="text-xs font-bold text-amber-300 block flex items-center gap-1">
                          <CreditCard className="w-3.5 h-3.5" />
                          Règlement de Dette (FIFO)
                        </span>
                        <div className="flex gap-2">
                          <input
                            type="number"
                            step="0.001"
                            placeholder="Montant DT"
                            value={debtPayAmount}
                            onChange={e => setDebtPayAmount(e.target.value)}
                            className="w-full text-xs font-bold font-mono px-2 py-1.5 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-lg outline-none focus:ring-2 focus:ring-primary"
                          />
                          <button
                            type="button"
                            disabled={isPayingCustomerDebt}
                            onClick={handlePayCustomerDebt}
                            className="bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-bold px-3 py-1.5 rounded-lg text-xs shrink-0 transition-colors"
                          >
                            {isPayingCustomerDebt ? 'Règlement...' : 'Régler'}
                          </button>
                        </div>
                        <p className="text-[10px] text-amber-200/70 leading-snug">
                          Paiement en espèces : enregistrez aussi une entrée de caisse pour équilibrer le tiroir.
                        </p>
                      </div>

                      {/* Wallet Top-up */}
                      <div className="bg-purple-950/20 p-3 rounded-xl border border-purple-500/30 space-y-2">
                        <span className="text-xs font-bold text-purple-300 block flex items-center gap-1">
                          <Wallet className="w-3.5 h-3.5" />
                          Recharger le Portefeuille Client
                        </span>
                        <div className="flex gap-2">
                          <input
                            type="number"
                            step="0.001"
                            placeholder="Montant DT"
                            value={walletTopUpAmount}
                            onChange={e => setWalletTopUpAmount(e.target.value)}
                            className="w-full text-xs font-bold font-mono px-2 py-1.5 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-lg outline-none focus:ring-2 focus:ring-primary"
                          />
                          <button
                            type="button"
                            disabled={isToppingUpWallet}
                            onClick={handleTopUpWallet}
                            className="bg-purple-600 hover:bg-purple-700 disabled:opacity-50 text-white font-bold px-3 py-1.5 rounded-lg text-xs shrink-0 transition-colors"
                          >
                            {isToppingUpWallet ? 'Recharge...' : 'Recharger'}
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Open Debt Tickets Table */}
                    <div className="space-y-2">
                      <h4 className="text-xs font-bold text-on-surface-variant uppercase tracking-wide">
                        Billets de Dette en Cours
                      </h4>
                      <div className="border border-surface-container-highest/60 rounded-xl max-h-48 overflow-y-auto overflow-x-auto">
                        <table className="w-full text-left border-collapse text-pos-body min-w-[500px]">
                          <thead className="sticky top-0 bg-surface-container-high z-10 shadow-xs">
                            <tr className="bg-surface-container-high border-b border-surface-container-highest/60 font-bold text-on-surface-variant uppercase text-pos-caption">
                              <th className="py-2.5 px-3">N° Billet</th>
                              <th className="py-2.5 px-3">Date</th>
                              <th className="py-2.5 px-3 text-right">Total Initial</th>
                              <th className="py-2.5 px-3 text-right">Reste Dû</th>
                              <th className="py-2.5 px-3 text-center">Statut</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-surface-container-highest/40">
                            {customerTickets.map(t => (
                              <tr key={t.id} className="hover:bg-surface-container-high/40 transition-colors">
                                <td className="py-2 px-3 font-mono font-bold text-on-surface">{t.ticket_number}</td>
                                <td className="py-2 px-3 text-on-surface-variant font-mono text-pos-badge">{formatDate(t.date)}</td>
                                <td className="py-2 px-3 text-right font-mono tabular-nums text-on-surface">{formatMoney(t.total_amount)}</td>
                                <td className="py-2 px-3 text-right font-mono font-bold text-amber-400 tabular-nums">{formatMoney(t.remaining_amount)}</td>
                                <td className="py-2 px-3 text-center">
                                  <span className={`px-1.5 py-0.5 rounded text-pos-badge font-bold ${
                                    t.is_overdue ? 'bg-rose-500/20 text-rose-300' : 'bg-amber-500/20 text-amber-300'
                                  }`}>
                                    {t.is_overdue ? 'En retard (>30j)' : t.status}
                                  </span>
                                </td>
                              </tr>
                            ))}
                            {customerTickets.length === 0 && (
                              <tr>
                                <td colSpan={5} className="p-4 text-center text-on-surface-variant">
                                  Aucun billet de dette ouvert pour ce client.
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="py-24 text-center text-on-surface-variant text-xs">
                    Sélectionnez un client à gauche pour consulter ses billets et enregistrer des règlements.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* 5. SUPPLIERS TAB */}
        {activeTab === 'SUPPLIERS' && (
          <div className="space-y-6">
            <div className="flex flex-wrap justify-between items-center gap-3">
              <div>
                <h2 className="text-lg font-black text-on-surface">Fournisseurs & Achats</h2>
                <p className="text-xs text-on-surface-variant">Enregistrer les réceptions d'achats, gérer les fournisseurs et suivre les règlements de dettes</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    setSupplierToEdit(null);
                    setIsCreateSupplierOpen(true);
                  }}
                  className="flex items-center gap-1.5 bg-emerald-700 hover:bg-emerald-800 text-white font-bold px-3.5 py-2 rounded-xl text-xs shadow transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  + Nouveau Fournisseur
                </button>
                <button
                  onClick={() => setIsPurchaseModalOpen(true)}
                  className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-900 text-white font-bold px-3.5 py-2 rounded-xl text-xs shadow transition-colors"
                >
                  <Truck className="w-4 h-4 text-emerald-400" />
                  + Nouvel Achat
                </button>
              </div>
            </div>

            {supplierActionNotice && (
              <div className="p-3 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-xl text-xs font-bold">
                {supplierActionNotice}
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Supplier Directory */}
              <div className="lg:col-span-1 bg-surface-container rounded-2xl shadow-sm border border-surface-container-highest/60 p-3 space-y-2 max-h-96 overflow-y-auto">
                <h3 className="text-xs font-bold text-on-surface-variant uppercase tracking-wide px-1">
                  Répertoire Fournisseurs
                </h3>
                <div className="relative mb-2">
                  <Search className="w-3.5 h-3.5 text-on-surface-variant/60 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Rechercher fournisseur..."
                    value={suppliersSearch}
                    onChange={e => setSuppliersSearch(e.target.value)}
                    className="w-full pl-8 pr-7 py-1.5 bg-surface-container-high border border-surface-container-highest/60 rounded-xl text-xs text-on-surface placeholder:text-on-surface-variant/60 outline-none focus:ring-2 focus:ring-primary"
                  />
                  {suppliersSearch && (
                    <button
                      type="button"
                      onClick={() => setSuppliersSearch('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-on-surface-variant hover:text-on-surface"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
                {filteredSuppliers.map(s => (
                  <div
                    key={s.id}
                    onClick={() => handleSelectSupplierForTickets(s)}
                    className={`p-3 rounded-xl border cursor-pointer transition-all ${
                      selectedSupplier?.id === s.id
                        ? 'border-primary bg-primary/10 shadow-sm'
                        : 'border-surface-container-highest/60 hover:bg-surface-container-high/60'
                    }`}
                  >
                    <div className="flex justify-between items-start">
                      <div>
                        <h4 className="font-bold text-xs text-on-surface">{s.name}</h4>
                        {s.phone && (
                          <span className="text-pos-badge font-mono text-on-surface-variant">
                            {s.phone}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSupplierToEdit(s);
                            setIsCreateSupplierOpen(true);
                          }}
                          className="p-1 text-on-surface-variant hover:text-on-surface hover:bg-surface-container-highest rounded-lg transition-colors"
                          title="Modifier le fournisseur"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteSupplier(s);
                          }}
                          className="p-1 text-on-surface-variant/60 hover:text-rose-400 hover:bg-rose-500/10 rounded-lg transition-colors"
                          title="Supprimer le fournisseur"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="flex justify-between items-center mt-2 text-pos-badge">
                      <span className="text-on-surface-variant">{s.address || 'Sans adresse'}</span>
                      <div className="text-right">
                        <span className={`font-bold font-mono ${s.total_debt ? 'text-rose-400' : 'text-on-surface-variant'}`}>
                          Dette : {formatMoney(s.total_debt)}
                        </span>
                        {Number(s.credit_balance) > 0 && (
                          <span className="block font-bold font-mono text-emerald-400">
                            Crédit : {formatMoney(s.credit_balance)}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
                {suppliers.length === 0 ? (
                  <div className="p-4 text-center text-on-surface-variant text-xs">
                    Aucun fournisseur enregistré. Cliquez sur « + Nouveau Fournisseur » pour en créer un.
                  </div>
                ) : filteredSuppliers.length === 0 ? (
                  <div className="p-6 text-center text-on-surface-variant text-xs">
                    Aucun résultat pour cette recherche
                  </div>
                ) : null}
              </div>

              {/* Supplier Detail & Debt Ledger */}
              <div className="lg:col-span-2 bg-surface-container rounded-2xl shadow-sm border border-surface-container-highest/60 p-5 space-y-4">
                {selectedSupplier ? (
                  <>
                    <div className="flex justify-between items-center border-b border-surface-container-highest/60 pb-3">
                      <div>
                        <h3 className="text-base font-black text-on-surface">{selectedSupplier.name}</h3>
                        <p className="text-xs text-on-surface-variant">{selectedSupplier.phone || 'Sans téléphone'} • {selectedSupplier.address || 'Sans adresse'}</p>
                      </div>
                      <div className="text-right">
                        <span className="text-xs text-on-surface-variant block">Total Dette Fournisseur :</span>
                        <span className="text-lg font-black text-rose-400 font-mono tabular-nums">
                          {formatMoney(selectedSupplier.total_debt)}
                        </span>
                        {Number(selectedSupplier.credit_balance) > 0 && (
                          <span className="text-xs font-bold text-emerald-400 font-mono block">
                            Crédit disponible : {formatMoney(selectedSupplier.credit_balance)}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setCreditSupplier(selectedSupplier)}
                        disabled={Number(selectedSupplier.credit_balance) <= 0 || Number(selectedSupplier.total_debt) <= 0}
                        className="min-h-[40px] px-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs font-bold inline-flex items-center gap-1.5 hover:bg-emerald-500/20 disabled:opacity-40"
                      >
                        <Wallet className="w-3.5 h-3.5" />
                        Appliquer le crédit
                      </button>
                      <button
                        type="button"
                        onClick={() => setStatementSupplier(selectedSupplier)}
                        className="min-h-[40px] px-3 rounded-xl bg-surface-container-high border border-surface-container-highest/60 text-on-surface text-xs font-bold inline-flex items-center gap-1.5 hover:bg-surface-container-highest"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        Relevé fournisseur
                      </button>
                    </div>

                    {/* FIFO Debt Repayment */}
                    <div className="bg-rose-950/20 p-3.5 rounded-xl border border-rose-500/30 space-y-2">
                      <span className="text-xs font-bold text-rose-300 block flex items-center gap-1.5">
                        <CreditCard className="w-3.5 h-3.5" />
                        Règlement Dette Fournisseur (FIFO)
                      </span>
                      <div className="flex gap-2">
                        <input
                          type="number"
                          step="0.001"
                          placeholder="Montant DT à payer"
                          value={supplierDebtPayAmount}
                          onChange={e => setSupplierDebtPayAmount(e.target.value)}
                          className="w-full text-xs font-bold font-mono px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-lg outline-none focus:ring-2 focus:ring-primary"
                        />
                        <button
                          type="button"
                          disabled={isPayingSupplierDebt}
                          onClick={handlePaySupplierDebt}
                          className="bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-bold px-4 py-2 rounded-lg text-xs shrink-0 transition-colors shadow-sm"
                        >
                          {isPayingSupplierDebt ? 'Paiement en cours...' : 'Payer Fournisseur'}
                        </button>
                      </div>
                    </div>

                    {/* Open Debt Tickets Table */}
                    <div className="space-y-2">
                      <h4 className="text-xs font-bold text-on-surface-variant uppercase tracking-wide">
                        Billets de Dette Fournisseur en Cours
                      </h4>
                      <div className="border border-surface-container-highest/60 rounded-xl max-h-48 overflow-y-auto overflow-x-auto">
                        <table className="w-full text-left border-collapse text-pos-body min-w-[500px]">
                          <thead className="sticky top-0 bg-surface-container-high z-10 shadow-xs">
                            <tr className="bg-surface-container-high border-b border-surface-container-highest/60 font-bold text-on-surface-variant uppercase text-pos-caption">
                              <th className="py-2.5 px-3">N° Billet</th>
                              <th className="py-2.5 px-3">Date</th>
                              <th className="py-2.5 px-3">N° Achat</th>
                              <th className="py-2.5 px-3 text-right">Total Initial</th>
                              <th className="py-2.5 px-3 text-right">Reste Dû</th>
                              <th className="py-2.5 px-3 text-center">Statut</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-surface-container-highest/40">
                            {supplierTickets.map(t => (
                              <tr key={t.id} className="hover:bg-surface-container-high/40 transition-colors">
                                <td className="py-2 px-3 font-mono font-bold text-on-surface">{t.ticket_number}</td>
                                <td className="py-2 px-3 text-on-surface-variant font-mono text-pos-badge">{formatDate(t.date)}</td>
                                <td className="py-2 px-3 text-on-surface-variant font-mono text-pos-badge">{(t as any).purchase_number || '—'}</td>
                                <td className="py-2 px-3 text-right font-mono tabular-nums text-on-surface">{formatMoney(t.total_amount)}</td>
                                <td className="py-2 px-3 text-right font-mono font-bold text-rose-400 tabular-nums">{formatMoney(t.remaining_amount)}</td>
                                <td className="py-2 px-3 text-center">
                                  <span className={`px-1.5 py-0.5 rounded text-pos-badge font-bold ${
                                    t.status === 'PAID' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'
                                  }`}>
                                    {t.status}
                                  </span>
                                </td>
                              </tr>
                            ))}
                            {supplierTickets.length === 0 && (
                              <tr>
                                <td colSpan={6} className="p-4 text-center text-on-surface-variant">
                                  Aucun billet de dette ouvert pour ce fournisseur.
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="py-24 text-center text-on-surface-variant text-xs">
                    Sélectionnez un fournisseur à gauche pour consulter son grand livre et enregistrer des paiements.
                  </div>
                )}
              </div>
            </div>

            {/* Purchase History Table */}
            <div className="bg-surface-container rounded-2xl shadow-sm border border-surface-container-highest/60 overflow-hidden flex flex-col max-h-[calc(100vh-280px)]">
              <div className="px-5 py-3.5 border-b border-surface-container-highest/60 bg-surface-container-high flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2">
                  <Truck className="w-4 h-4 text-emerald-400" />
                  <h3 className="font-bold text-xs text-on-surface uppercase tracking-wider">
                    Historique des Achats & Réceptions ({filteredPurchases.length})
                  </h3>
                </div>
                <div className="relative w-64">
                  <Search className="w-3.5 h-3.5 text-on-surface-variant/60 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Rechercher fournisseur, n°..."
                    value={purchasesSearch}
                    onChange={e => setPurchasesSearch(e.target.value)}
                    className="w-full pl-8 pr-7 py-1.5 bg-surface-container border border-surface-container-highest/60 text-on-surface placeholder:text-on-surface-variant/60 rounded-xl text-xs outline-none focus:ring-2 focus:ring-primary"
                  />
                  {purchasesSearch && (
                    <button
                      type="button"
                      onClick={() => setPurchasesSearch('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-on-surface-variant hover:text-on-surface"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
              <div className="overflow-x-auto overflow-y-auto flex-1">
                <table className="w-full text-left text-pos-body border-collapse min-w-[700px]">
                  <thead className="sticky top-0 bg-surface-container-high z-10 shadow-xs">
                    <tr className="bg-surface-container-high border-b border-surface-container-highest/60 text-on-surface-variant font-bold text-pos-caption uppercase">
                      <th className="py-2.5 px-3">N° Achat</th>
                      <th className="py-2.5 px-3">Date</th>
                      <th className="py-2.5 px-3">Fournisseur</th>
                      <th className="py-2.5 px-3 text-center">Articles</th>
                      <th className="py-2.5 px-3 text-right">Total TTC</th>
                      <th className="py-2.5 px-3 text-right">Payé</th>
                      <th className="py-2.5 px-3 text-right">Dette Ajoutée</th>
                      <th className="py-2.5 px-3 text-center">Statut</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-container-highest/40">
                    {filteredPurchases.map(p => (
                      <tr
                        key={p.id}
                        className="hover:bg-surface-container-high/40 transition-colors cursor-pointer"
                        onClick={() => setPurchaseDetailId(p.id)}
                        title="Voir le détail de l'achat"
                      >
                        <td className="py-2 px-3 font-mono font-bold text-on-surface">{p.purchase_number}</td>
                        <td className="py-2 px-3 text-on-surface-variant font-mono text-pos-badge">{formatDate(p.date)}</td>
                        <td className="py-2 px-3 font-bold text-on-surface">{p.supplier_name}</td>
                        <td className="py-2 px-3 text-center font-mono font-semibold tabular-nums text-on-surface">{p.item_count || 1}</td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-on-surface tabular-nums">{formatMoney(p.total_amount)}</td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-emerald-400 tabular-nums">{formatMoney(p.cash_paid)}</td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-rose-400 tabular-nums">{formatMoney(p.debt_amount)}</td>
                        <td className="py-2 px-3 text-center">
                          <span className={`px-2 py-0.5 rounded text-pos-badge font-bold ${
                            p.payment_status === 'PAID' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'
                          }`}>
                            {p.payment_status}
                          </span>
                        </td>
                      </tr>
                    ))}
                    {purchasesHistory.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="p-8 text-center text-on-surface-variant">
                          Aucun achat enregistré. Cliquez sur « + Nouvel Achat » ci-dessus pour saisir une facture.
                        </td>
                      </tr>
                    ) : filteredPurchases.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="p-8 text-center text-on-surface-variant">
                          Aucun résultat pour cette recherche
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </div>

            {/* New Purchase Modal */}
            <CreatePurchaseModal
              isOpen={isPurchaseModalOpen}
              onClose={() => setIsPurchaseModalOpen(false)}
              onSuccess={() => {
                loadBackofficeData();
                onRefreshData();
              }}
              suppliers={suppliers}
              materials={materials}
              products={products}
              initialSupplierId={selectedSupplier?.id}
            />

            {/* Purchase Detail Modal (row click) */}
            <PurchaseDetailModal
              isOpen={Boolean(purchaseDetailId)}
              onClose={() => setPurchaseDetailId(null)}
              purchaseId={purchaseDetailId}
            />
          </div>
        )}

        {/* 6. CONTAINERS TAB */}
        {activeTab === 'CONTAINERS' && (
          <div className="space-y-6">
            <div className="flex flex-wrap justify-between items-center gap-3">
              <div>
                <h2 className="text-lg font-black text-on-surface">Suivi des Consignes & Emballages</h2>
                <p className="text-xs text-on-surface-variant">Suivi des consignes, prêts de contenants aux clients et retours</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    setContainerTxInitialAction('GIVE');
                    setContainerTxInitialCustomerId(null);
                    setContainerTxInitialContainerTypeId(null);
                    setIsContainerTxOpen(true);
                  }}
                  className="flex items-center gap-1.5 bg-amber-700 hover:bg-amber-800 text-white font-bold px-3.5 py-2 rounded-xl text-xs shadow transition-colors"
                >
                  <ArrowUpRight className="w-4 h-4" />
                  Prêter / Retourner
                </button>
                <button
                  onClick={() => {
                    setContainerTypeToEdit(null);
                    setIsCreateContainerOpen(true);
                  }}
                  className="flex items-center gap-1.5 bg-emerald-700 hover:bg-emerald-800 text-white font-bold px-3.5 py-2 rounded-xl text-xs shadow transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  + Nouveau Type de Contenant
                </button>
              </div>
            </div>

            {/* Container Types Stock Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              {containerTypes.map(ct => (
                <div key={ct.id} className="bg-surface-container p-4 rounded-2xl shadow-sm border border-surface-container-highest/60 flex flex-col justify-between">
                  <div>
                    <div className="flex justify-between items-start">
                      <div>
                        <span className="text-pos-badge font-bold text-on-surface-variant uppercase tracking-tight">Type de Contenant</span>
                        <h3 className="font-bold text-on-surface text-sm mt-0.5">{ct.name}</h3>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => {
                            setContainerTypeToEdit(ct);
                            setIsCreateContainerOpen(true);
                          }}
                          className="p-1 text-on-surface-variant hover:text-on-surface hover:bg-surface-container-highest rounded-lg transition-colors"
                          title="Modifier le type de contenant"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleDeleteContainerType(ct)}
                          className="p-1 text-on-surface-variant/60 hover:text-rose-400 hover:bg-rose-500/10 rounded-lg transition-colors"
                          title="Supprimer le type de contenant"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="mt-3 flex justify-between items-center text-xs">
                      <span className="text-on-surface-variant">Stock en Boutique (Vide) :</span>
                      <span className="font-black font-mono text-emerald-400 tabular-nums">{ct.stock_quantity}</span>
                    </div>
                    <div className="mt-1 flex justify-between items-center text-xs">
                      <span className="text-on-surface-variant">Prêté aux Clients :</span>
                      <span className="font-black font-mono text-amber-400 tabular-nums">{ct.total_loaned_out || 0}</span>
                    </div>
                  </div>
                  <div className="mt-4 pt-2.5 border-t border-surface-container-highest/40 flex items-center gap-2">
                    <button
                      onClick={() => {
                        setContainerTxInitialAction('GIVE');
                        setContainerTxInitialContainerTypeId(ct.id);
                        setIsContainerTxOpen(true);
                      }}
                      className="flex-1 py-1.5 px-2 bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 font-bold text-pos-badge rounded-lg transition-colors flex items-center justify-center gap-1 border border-amber-500/30"
                    >
                      <ArrowUpRight className="w-3 h-3" />
                      Prêter
                    </button>
                    <button
                      onClick={() => {
                        setContainerTxInitialAction('RETURN');
                        setContainerTxInitialContainerTypeId(ct.id);
                        setIsContainerTxOpen(true);
                      }}
                      className="flex-1 py-1.5 px-2 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 font-bold text-pos-badge rounded-lg transition-colors flex items-center justify-center gap-1 border border-emerald-500/30"
                    >
                      <ArrowDownLeft className="w-3 h-3" />
                      Retour
                    </button>
                  </div>
                </div>
              ))}
              {containerTypes.length === 0 && (
                <div className="sm:col-span-3 p-8 text-center text-on-surface-variant text-xs bg-surface-container rounded-2xl border border-surface-container-highest/60">
                  Aucun type de contenant défini. Cliquez sur « + Nouveau Type de Contenant » ci-dessus pour en ajouter un.
                </div>
              )}
            </div>

            {/* Active Customer Loans Table */}
            <div className="bg-surface-container rounded-2xl shadow-sm border border-surface-container-highest/60 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-surface-container-highest/60 bg-surface-container-high flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-emerald-400" />
                  <h3 className="font-bold text-xs text-on-surface uppercase tracking-wider">
                    Prêts de Contenants en Cours ({customerContainerLoans.length})
                  </h3>
                </div>
              </div>
              {customerContainerLoans.length === 0 ? (
                <div className="p-6 text-center text-xs text-on-surface-variant">
                  Aucun prêt de contenant en cours. Tous les contenants sont restitués.
                </div>
              ) : (
                <div className="overflow-x-auto max-h-72 overflow-y-auto">
                  <table className="w-full text-left text-pos-body border-collapse min-w-[500px]">
                    <thead className="sticky top-0 bg-surface-container-high z-10 shadow-xs">
                      <tr className="bg-surface-container-high border-b border-surface-container-highest/60 text-on-surface-variant font-bold text-pos-caption uppercase">
                        <th className="py-2.5 px-3">Client</th>
                        <th className="py-2.5 px-3">Type de Contenant</th>
                        <th className="py-2.5 px-3 text-center">Quantité Due</th>
                        <th className="py-2.5 px-3 text-right">Action Rapide</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-surface-container-highest/40">
                      {customerContainerLoans.map(loan => (
                        <tr key={`${loan.customer_id}-${loan.container_type_id}`} className="hover:bg-surface-container-high/40 transition-colors">
                          <td className="py-2 px-3 font-bold text-on-surface">{loan.customer_name}</td>
                          <td className="py-2 px-3 text-on-surface-variant">{loan.container_type_name || loan.container_name}</td>
                          <td className="py-2 px-3 text-center font-bold font-mono text-amber-400 tabular-nums">{loan.quantity_owed}</td>
                          <td className="py-2 px-3 text-right">
                            <button
                              onClick={() => {
                                setContainerTxInitialAction('RETURN');
                                setContainerTxInitialCustomerId(loan.customer_id);
                                setContainerTxInitialContainerTypeId(loan.container_type_id);
                                setIsContainerTxOpen(true);
                              }}
                              className="py-1 px-3 bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-pos-badge rounded-lg transition-colors inline-flex items-center gap-1"
                            >
                              <ArrowDownLeft className="w-3 h-3" />
                              Retourner
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Recent Container Movement History */}
            <div className="bg-surface-container rounded-2xl shadow-sm border border-surface-container-highest/60 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-surface-container-highest/60 bg-surface-container-high flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <History className="w-4 h-4 text-on-surface-variant" />
                  <h3 className="font-bold text-xs text-on-surface uppercase tracking-wider">
                    Journal des Mouvements de Consignes ({containerTransactions.length})
                  </h3>
                </div>
              </div>
              {containerTransactions.length === 0 ? (
                <div className="p-6 text-center text-xs text-on-surface-variant">
                  Aucun mouvement de consigne enregistré.
                </div>
              ) : (
                <div className="max-h-72 overflow-y-auto overflow-x-auto">
                  <table className="w-full text-left text-pos-body border-collapse min-w-[500px]">
                    <thead className="sticky top-0 bg-surface-container-high z-10 shadow-xs">
                      <tr className="bg-surface-container-high border-b border-surface-container-highest/60 text-on-surface-variant font-bold text-pos-caption uppercase">
                        <th className="py-2.5 px-3">Date</th>
                        <th className="py-2.5 px-3">Client</th>
                        <th className="py-2.5 px-3">Contenant</th>
                        <th className="py-2.5 px-3 text-center">Opération</th>
                        <th className="py-2.5 px-3 text-center">Quantité</th>
                        <th className="py-2.5 px-3">Note</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-surface-container-highest/40">
                      {containerTransactions.map(tx => (
                        <tr key={tx.id} className="hover:bg-surface-container-high/40 transition-colors">
                          <td className="py-2 px-3 text-on-surface-variant font-mono text-pos-badge">{formatDateTime(tx.date || tx.created_at)}</td>
                          <td className="py-2 px-3 font-bold text-on-surface">{tx.customer_name}</td>
                          <td className="py-2 px-3 text-on-surface-variant">{tx.container_type_name}</td>
                          <td className="py-2 px-3 text-center">
                            <span className={`px-2 py-0.5 rounded text-pos-badge font-bold ${
                              tx.action === 'GIVE'
                                ? 'bg-amber-500/20 text-amber-300'
                                : 'bg-emerald-500/20 text-emerald-300'
                            }`}>
                              {tx.action === 'GIVE' ? 'PRÊT (GIVE)' : 'RETOUR (RETURN)'}
                            </span>
                          </td>
                          <td className="py-2 px-3 text-center font-bold font-mono text-on-surface tabular-nums">{tx.quantity}</td>
                          <td className="py-2 px-3 text-on-surface-variant text-pos-badge">{tx.notes || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* 7. REGISTER SESSIONS TAB */}
        {activeTab === 'SESSIONS' && isAdmin && (
          <div className="space-y-4">
            <div className="flex justify-between items-center">
              <div>
                <h2 className="text-lg font-black text-on-surface">Historique des Clôtures de Caisse</h2>
                <p className="text-xs text-on-surface-variant">Suivi des fonds de caisse, ventes espèces, écarts et tickets</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  loadCounters();
                  setIsCountersModalOpen(true);
                }}
                className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white font-bold rounded-xl text-xs flex items-center gap-1.5 transition-colors shadow-sm"
              >
                <Settings className="w-3.5 h-3.5" />
                <span>Gérer les Caisses ({counters.filter(c => c.is_active).length} Actives)</span>
              </button>
            </div>
            <div className="bg-surface-container rounded-2xl shadow-sm border border-surface-container-highest/60 overflow-hidden flex flex-col max-h-[calc(100vh-280px)]">
              <div className="overflow-x-auto overflow-y-auto flex-1">
                <table className="w-full text-left text-pos-body border-collapse min-w-[850px]">
                <thead className="sticky top-0 bg-surface-container-high z-10 shadow-xs">
                  <tr className="bg-surface-container-high border-b border-surface-container-highest/60 font-bold text-on-surface-variant uppercase text-pos-caption">
                    <th className="py-2.5 px-3">N° Session</th>
                    <th className="py-2.5 px-3">Caisse</th>
                    <th className="py-2.5 px-3">Ouverture</th>
                    <th className="py-2.5 px-3">Clôture</th>
                    <th className="py-2.5 px-3 text-center">Nbre Ventes</th>
                    <th className="py-2.5 px-3 text-right">Total Ventes</th>
                    <th className="py-2.5 px-3 text-right">Fond Initial</th>
                    <th className="py-2.5 px-3 text-right">Espèces Comptées</th>
                    <th className="py-2.5 px-3 text-right">Écart</th>
                    <th className="py-2.5 px-3 text-center">Statut</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-container-highest/40">
                  {sessions.map(s => (
                    <tr key={s.id} className="hover:bg-surface-container-high/40 transition-colors">
                      <td className="py-2 px-3 font-mono font-bold text-on-surface">{s.session_number}</td>
                      <td className="py-2 px-3 text-on-surface-variant">{s.counter_name}</td>
                      <td className="py-2 px-3 text-on-surface-variant font-mono text-pos-badge">{formatDateTime(s.opened_at)}</td>
                      <td className="py-2 px-3 text-on-surface-variant font-mono text-pos-badge">{formatDateTime(s.closed_at) || 'En cours'}</td>
                      <td className="py-2 px-3 text-center font-mono font-bold text-on-surface tabular-nums">{(s as any).sale_count ?? 0}</td>
                      <td className="py-2 px-3 text-right font-mono font-bold text-on-surface tabular-nums">{formatMoney((s as any).sales_total ?? 0)}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-on-surface-variant">{formatMoney(s.opening_cash)}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-on-surface-variant">{formatMoney(s.closing_cash_counted)}</td>
                      <td className="py-2 px-3 text-right font-mono font-bold tabular-nums">
                        {s.variance !== null && s.variance !== undefined ? (
                          <span className={s.variance === 0 ? 'text-emerald-400' : s.variance > 0 ? 'text-blue-400' : 'text-rose-400'}>
                            {formatMoney(s.variance)}
                          </span>
                        ) : '—'}
                      </td>
                      <td className="py-2 px-3 text-center">
                        <span className={`px-2 py-0.5 rounded text-pos-badge font-bold ${
                          s.status === 'OPEN' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-surface-container-highest text-on-surface-variant'
                        }`}>
                          {s.status}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {s.status === 'CLOSED' && (
                            <button
                              onClick={() => handlePrintZReport(s)}
                              className="px-2.5 py-1 bg-surface-container-high hover:bg-surface-container-highest text-on-surface font-bold rounded-lg text-pos-badge inline-flex items-center gap-1 transition-colors border border-surface-container-highest/60"
                              title="Imprimer / Réimprimer Rapport Z"
                            >
                              <Printer className="w-3.5 h-3.5 text-on-surface-variant" />
                              Rapport Z
                            </button>
                          )}
                          <button
                            onClick={() => handleOpenSessionDetail(s)}
                            className="px-2.5 py-1 bg-surface-container-high hover:bg-surface-container-highest text-on-surface font-bold rounded-lg text-pos-badge inline-flex items-center gap-1 transition-colors border border-surface-container-highest/60"
                          >
                            <Eye className="w-3.5 h-3.5 text-on-surface-variant" />
                            Détails
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {sessions.length === 0 && (
                    <tr>
                      <td colSpan={11} className="p-8 text-center text-on-surface-variant">
                        Aucune session de caisse enregistrée pour le moment.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
              </div>
            </div>

            {/* Session Drill-down Modal */}
            {isSessionDetailOpen && (
              <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4">
                <div className="bg-surface-container rounded-2xl shadow-2xl max-w-3xl w-full max-h-[calc(100dvh-1rem)] sm:max-h-[85vh] overflow-hidden flex flex-col border border-surface-container-highest/60">
                  <div className="p-3 sm:p-4 border-b border-surface-container-highest/60 bg-surface-container-high flex items-center justify-between shrink-0">
                    <div>
                      <h3 className="text-sm font-black text-on-surface">
                        Détail de la Session : {selectedSessionDetail?.session?.session_number || selectedSessionDetail?.session_number || 'Chargement...'}
                      </h3>
                      <p className="text-pos-badge text-on-surface-variant">
                        {selectedSessionDetail?.session?.counter_name || selectedSessionDetail?.counter_name} • Ouverte le : {formatDateTime(selectedSessionDetail?.session?.opened_at || selectedSessionDetail?.opened_at)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {(selectedSessionDetail?.session?.status ?? selectedSessionDetail?.status) === 'CLOSED' && (
                        <button
                          onClick={() => handlePrintZReport(selectedSessionDetail?.session || selectedSessionDetail)}
                          className="px-2.5 py-1.5 bg-surface-container-highest hover:bg-surface-container text-on-surface rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors border border-surface-container-highest/60"
                        >
                          <Printer className="w-3.5 h-3.5 text-emerald-400" />
                          Réimprimer Rapport Z
                        </button>
                      )}
                      <button
                        onClick={() => setIsSessionDetailOpen(false)}
                        className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg hover:bg-surface-container-highest text-on-surface-variant hover:text-on-surface transition-colors"
                        aria-label="Fermer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div className="p-3 sm:p-5 overflow-y-auto min-h-0 flex-1 space-y-4">
                    {loadingSessionDetail ? (
                      <div className="text-center py-12 text-on-surface-variant text-xs">Chargement des données de session...</div>
                    ) : selectedSessionDetail ? (
                      <>
                        {/* Live Cash Breakdown Cards */}
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                          <div className="bg-surface-container-high p-3 rounded-xl border border-surface-container-highest/60">
                            <span className="text-on-surface-variant text-pos-badge uppercase font-bold block">Fond Initial</span>
                            <span className="font-mono font-bold text-on-surface text-sm tabular-nums">
                              {formatMoney(selectedSessionDetail?.session?.opening_cash ?? selectedSessionDetail?.opening_cash ?? 0)}
                            </span>
                          </div>
                          <div className="bg-emerald-950/20 p-3 rounded-xl border border-emerald-500/30">
                            <span className="text-emerald-300 text-pos-badge uppercase font-bold block">Encaissements Espèces</span>
                            <span className="font-mono font-bold text-emerald-400 text-sm tabular-nums">
                              {formatMoney(selectedSessionDetail?.live_cash_breakdown?.cash_sales ?? selectedSessionDetail?.cash_sales ?? 0)}
                            </span>
                          </div>
                          <div className="bg-blue-950/20 p-3 rounded-xl border border-blue-500/30">
                            <span className="text-blue-300 text-pos-badge uppercase font-bold block">Espèces Attendues</span>
                            <span className="font-mono font-bold text-blue-400 text-sm tabular-nums">
                              {selectedSessionDetail?.session?.status === 'CLOSED'
                                ? formatMoney(selectedSessionDetail?.session?.expected_cash ?? selectedSessionDetail?.expected_cash ?? 0)
                                : '—'}
                            </span>
                          </div>
                          <div className="bg-surface-container-high p-3 rounded-xl border border-surface-container-highest/60">
                            <span className="text-on-surface-variant text-pos-badge uppercase font-bold block">Compté / Écart</span>
                            <span className="font-mono font-bold text-on-surface text-sm tabular-nums">
                              {(selectedSessionDetail?.session?.closing_cash_counted !== null && selectedSessionDetail?.session?.closing_cash_counted !== undefined)
                                ? `${formatMoney(selectedSessionDetail.session.closing_cash_counted)} (${formatMoney(selectedSessionDetail.session.variance || 0)})`
                                : (selectedSessionDetail?.closing_cash_counted !== null && selectedSessionDetail?.closing_cash_counted !== undefined)
                                ? `${formatMoney(selectedSessionDetail.closing_cash_counted)} (${formatMoney(selectedSessionDetail.variance || 0)})`
                                : 'Session en cours'}
                            </span>
                          </div>
                        </div>

                        {/* Sales List Table */}
                        <div className="bg-surface-container rounded-xl border border-surface-container-highest/60 overflow-hidden">
                          <div className="px-4 py-2.5 bg-surface-container-high border-b border-surface-container-highest/60 font-bold text-xs text-on-surface-variant uppercase tracking-wide">
                            Tickets de Vente de la Session ({selectedSessionDetail.sales?.length || 0})
                          </div>
                          <div className="max-h-56 overflow-y-auto overflow-x-auto">
                            <table className="w-full text-left text-pos-body border-collapse min-w-[550px]">
                              <thead className="sticky top-0 bg-surface-container-high z-10 shadow-xs">
                                <tr className="bg-surface-container-high text-on-surface-variant font-bold text-pos-caption uppercase border-b border-surface-container-highest/60">
                                  <th className="py-2.5 px-3">N° Ticket</th>
                                  <th className="py-2.5 px-3">Heure</th>
                                  <th className="py-2.5 px-3">Client</th>
                                  <th className="py-2.5 px-3 text-right">Total TTC</th>
                                  <th className="py-2.5 px-3 text-right">Espèces Payées</th>
                                  <th className="py-2.5 px-3 text-center">Statut</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-surface-container-highest/40">
                                {selectedSessionDetail.sales?.map((sale: any) => (
                                  <tr key={sale.id} className="hover:bg-surface-container-high/40 transition-colors">
                                    <td className="py-2 px-3 font-mono font-bold text-on-surface">{sale.receipt_number}</td>
                                    <td className="py-2 px-3 text-on-surface-variant font-mono text-pos-badge">{formatDateTime(sale.date)}</td>
                                    <td className="py-2 px-3 text-on-surface">{sale.customer_name || 'Client Comptoir'}</td>
                                    <td className="py-2 px-3 text-right font-mono font-bold text-on-surface tabular-nums">{formatMoney(sale.total_ttc)}</td>
                                    <td className="py-2 px-3 text-right font-mono text-emerald-400 font-bold tabular-nums">{formatMoney(sale.cash_paid)}</td>
                                    <td className="py-2 px-3 text-center">
                                      <span className={`px-1.5 py-0.5 rounded text-pos-badge font-bold ${
                                        sale.status === 'COMPLETED' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'
                                      }`}>
                                        {sale.status}
                                      </span>
                                    </td>
                                  </tr>
                                ))}
                                {(!selectedSessionDetail.sales || selectedSessionDetail.sales.length === 0) && (
                                  <tr>
                                    <td colSpan={6} className="p-4 text-center text-on-surface-variant text-xs">
                                      Aucune vente enregistrée durant cette session.
                                    </td>
                                  </tr>
                                )}
                              </tbody>
                            </table>
                          </div>
                        </div>

                        {/* Cash Movements Table */}
                        {selectedSessionDetail.movements && selectedSessionDetail.movements.length > 0 && (
                          <div className="bg-surface-container rounded-xl border border-surface-container-highest/60 overflow-hidden">
                            <div className="px-4 py-2 bg-surface-container-high border-b border-surface-container-highest/60 font-bold text-xs text-on-surface-variant uppercase tracking-wide">
                              Mouvements d'Espèces ({selectedSessionDetail.movements.length})
                            </div>
                            <div className="overflow-x-auto max-h-56 overflow-y-auto">
                              <table className="w-full text-left text-pos-body border-collapse min-w-[400px]">
                                <thead className="sticky top-0 bg-surface-container-high z-10 shadow-xs">
                                  <tr className="bg-surface-container-high text-on-surface-variant font-bold text-pos-caption uppercase border-b border-surface-container-highest/60">
                                    <th className="py-2.5 px-3">Type</th>
                                    <th className="py-2.5 px-3 text-right">Montant</th>
                                    <th className="py-2.5 px-3">Motif</th>
                                    <th className="py-2.5 px-3">Date & Heure</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-surface-container-highest/40">
                                  {selectedSessionDetail.movements.map((m: any) => (
                                    <tr key={m.id} className="hover:bg-surface-container-high/40 transition-colors">
                                      <td className="py-2 px-3 font-bold">
                                        <span className={`px-1.5 py-0.5 rounded text-pos-badge ${
                                          m.type === 'CASH_IN' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'
                                        }`}>
                                          {m.type}
                                        </span>
                                      </td>
                                      <td className="py-2 px-3 text-right font-mono font-bold tabular-nums text-on-surface">{formatMoney(m.amount)}</td>
                                      <td className="py-2 px-3 text-on-surface-variant">{m.reason}</td>
                                      <td className="py-2 px-3 text-on-surface-variant font-mono text-pos-badge">{formatDateTime(m.created_at || m.date)}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        )}
                      </>
                    ) : null}
                  </div>
                </div>
              </div>
            )}

            {/* Counters Management Modal */}
            {isCountersModalOpen && (
              <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4">
                <div className="bg-surface-container rounded-2xl shadow-2xl max-w-lg w-full max-h-[calc(100dvh-1rem)] sm:max-h-[85vh] overflow-hidden flex flex-col border border-surface-container-highest/60 animate-in fade-in zoom-in-95 duration-150">
                  <div className="p-3 sm:p-4 border-b border-surface-container-highest/60 bg-surface-container-high flex items-center justify-between shrink-0">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-xl bg-surface-container-highest text-on-surface flex items-center justify-center">
                        <Settings className="w-4 h-4" />
                      </div>
                      <div>
                        <h3 className="text-sm font-black text-on-surface">Gestion des Caisses & Terminaux</h3>
                        <p className="text-pos-badge text-on-surface-variant">Configuration des postes d'encaissement et caisses physiques</p>
                      </div>
                    </div>
                    <button
                      onClick={() => setIsCountersModalOpen(false)}
                      className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg hover:bg-surface-container-highest text-on-surface-variant hover:text-on-surface transition-colors"
                      aria-label="Fermer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="p-3 sm:p-5 space-y-4 overflow-y-auto min-h-0 flex-1">
                    {/* Add Counter Form */}
                    <form onSubmit={handleCreateCounter} className="flex gap-2">
                      <input
                        type="text"
                        placeholder="Nom de la nouvelle caisse (ex. Caisse 2, Caisse Mobile)..."
                        value={newCounterName}
                        onChange={e => setNewCounterName(e.target.value)}
                        className="flex-1 text-xs font-semibold px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface placeholder:text-on-surface-variant/60 rounded-xl focus:ring-2 focus:ring-primary outline-none"
                      />
                      <button
                        type="submit"
                        className="px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-xl text-xs flex items-center gap-1 shadow-sm transition-colors"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Ajouter</span>
                      </button>
                    </form>
                    {counterError && (
                      <p className="text-xs text-rose-400 font-semibold">{counterError}</p>
                    )}

                    {/* Counters Table */}
                    <div className="border border-surface-container-highest/60 rounded-xl overflow-hidden max-h-60 overflow-y-auto">
                      <table className="w-full text-left border-collapse text-pos-body">
                        <thead className="sticky top-0 bg-surface-container-high z-10 shadow-xs">
                          <tr className="bg-surface-container-high border-b border-surface-container-highest/60 font-bold text-on-surface-variant uppercase text-pos-caption">
                            <th className="py-2.5 px-3">Nom de la Caisse</th>
                            <th className="py-2.5 px-3 text-center">Statut</th>
                            <th className="py-2.5 px-3 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-surface-container-highest/40">
                          {counters.map(c => (
                            <tr key={c.id} className="hover:bg-surface-container-high/40 transition-colors">
                              <td className="py-2 px-3 font-bold text-on-surface">{c.name}</td>
                              <td className="py-2 px-3 text-center">
                                <span className={`px-2 py-0.5 rounded text-pos-badge font-bold ${
                                  c.is_active ? 'bg-emerald-500/20 text-emerald-300' : 'bg-surface-container-highest text-on-surface-variant'
                                }`}>
                                  {c.is_active ? 'Active' : 'Inactive'}
                                </span>
                              </td>
                              <td className="py-2 px-3 text-right">
                                {c.is_active ? (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteCounter(c)}
                                    className="p-1 hover:bg-rose-500/10 text-on-surface-variant hover:text-rose-400 rounded-lg transition-colors"
                                    title="Désactiver / Supprimer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                ) : (
                                  <span className="text-pos-badge text-on-surface-variant italic">Désactivée</span>
                                )}
                              </td>
                            </tr>
                          ))}
                          {counters.length === 0 && (
                            <tr>
                              <td colSpan={3} className="p-4 text-center text-on-surface-variant">
                                Aucune caisse configurée.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="p-3 bg-surface-container-high border-t border-surface-container-highest/60 flex justify-end shrink-0">
                    <button
                      type="button"
                      onClick={() => setIsCountersModalOpen(false)}
                      className="px-4 py-2 bg-surface-container border border-surface-container-highest/60 text-on-surface font-bold rounded-xl text-xs hover:bg-surface-container-highest transition-colors min-h-[44px]"
                    >
                      Fermer
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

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

      {/* 1. Create Product / SKU Modal */}
      <CreateProductModal
        isOpen={isCreateProductOpen}
        onClose={() => {
          setIsCreateProductOpen(false);
          setFamilyToEdit(null);
          setProductToEdit(null);
        }}
        onSuccess={() => {
          onRefreshData();
          loadBackofficeData();
        }}
        families={families}
        formulations={formulations}
        containerTypes={containerTypes}
        familyToEdit={familyToEdit}
        productToEdit={productToEdit}
        onSwitchToEdit={setProductToEdit}
      />

      {/* 2. Create Raw Material Modal */}
      <CreateMaterialModal
        isOpen={isCreateMaterialOpen}
        onClose={() => {
          setIsCreateMaterialOpen(false);
          setMaterialToEdit(null);
        }}
        onSuccess={() => {
          onRefreshData();
          loadBackofficeData();
        }}
        suppliers={suppliers}
        materialToEdit={materialToEdit}
      />

      {/* 2b. Material Price History Modal */}
      <MaterialPriceHistoryModal
        isOpen={Boolean(materialForPriceHistory)}
        material={materialForPriceHistory}
        onClose={() => setMaterialForPriceHistory(null)}
      />

      {/* 3. Create Formulation Modal */}
      <CreateFormulationModal
        isOpen={isCreateFormulationOpen}
        onClose={() => {
          setIsCreateFormulationOpen(false);
          setFormulationToEdit(null);
        }}
        onSuccess={() => {
          onRefreshData();
          loadBackofficeData();
        }}
        materials={materials}
        formulationToEdit={formulationToEdit}
      />

      {/* 4. Create Customer Modal */}
      <CreateCustomerModal
        isOpen={isCreateCustomerOpen}
        onClose={() => {
          setIsCreateCustomerOpen(false);
          setCustomerToEdit(null);
        }}
        onSuccess={() => {
          onRefreshData();
          loadBackofficeData();
        }}
        customerToEdit={customerToEdit}
      />

      {/* 5. Create Supplier Modal */}
      <CreateSupplierModal
        isOpen={isCreateSupplierOpen}
        onClose={() => {
          setIsCreateSupplierOpen(false);
          setSupplierToEdit(null);
        }}
        onSuccess={() => {
          onRefreshData();
          loadBackofficeData();
        }}
        supplierToEdit={supplierToEdit}
      />

      {/* 6. Create Container Type Modal */}
      <CreateContainerModal
        isOpen={isCreateContainerOpen}
        onClose={() => {
          setIsCreateContainerOpen(false);
          setContainerTypeToEdit(null);
        }}
        onSuccess={() => {
          onRefreshData();
          loadBackofficeData();
        }}
        containerTypeToEdit={containerTypeToEdit}
      />

      {/* 6b. Container Give / Return Transaction Modal */}
      <ContainerTransactionModal
        isOpen={isContainerTxOpen}
        onClose={() => setIsContainerTxOpen(false)}
        onSuccess={() => {
          onRefreshData();
          loadBackofficeData();
        }}
        customers={customers}
        containerTypes={containerTypes}
        initialAction={containerTxInitialAction}
        initialCustomerId={containerTxInitialCustomerId}
        initialContainerTypeId={containerTxInitialContainerTypeId}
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

      {/* Printable Shelf Barcode Sticker Modal */}
      <BarcodeLabelPrinter
        isOpen={isBarcodeLabelModalOpen}
        onClose={() => setIsBarcodeLabelModalOpen(false)}
        products={products}
      />

      {/* Confirm Delete Confirmation Dialog */}
      <ConfirmDeleteModal
        isOpen={deleteModalState.isOpen}
        onClose={() => setDeleteModalState(prev => ({ ...prev, isOpen: false }))}
        onConfirm={deleteModalState.onConfirm}
        title={deleteModalState.title}
        itemName={deleteModalState.itemName}
        message={deleteModalState.message}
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

      {/* Customer Statement & Ledger Modal */}
      <CustomerStatementModal
        isOpen={isCustomerStatementOpen}
        onClose={() => setIsCustomerStatementOpen(false)}
        customer={selectedCustomer}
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

      <SupplierCreditModal
        isOpen={Boolean(creditSupplier)}
        supplier={creditSupplier}
        onClose={() => setCreditSupplier(null)}
        onApplied={() => {
          const supplier = creditSupplier;
          if (!supplier) return;
          void (async () => {
            try {
              const supRes = await fetch('/api/suppliers');
              if (supRes.ok) {
                const list = await supRes.json();
                setSuppliers(list);
                const updated = list.find((s: Supplier) => s.id === supplier.id);
                if (updated) setSelectedSupplier(updated);
              }
              const ticketRes = await fetch(`/api/suppliers/${supplier.id}/tickets`);
              if (ticketRes.ok) setSupplierTickets(await ticketRes.json());
              onRefreshData();
            } catch {
              // The modal already shows the server error; keep the last list.
            }
          })();
        }}
      />

      <SupplierStatementModal
        isOpen={Boolean(statementSupplier)}
        supplierId={statementSupplier?.id || null}
        onClose={() => setStatementSupplier(null)}
      />
    </div>
  );
};

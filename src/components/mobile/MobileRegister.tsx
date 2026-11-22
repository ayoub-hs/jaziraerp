import React, { useState, useEffect, useRef } from 'react';
import { useRequestKey } from '../../hooks/useRequestKey.js';
import { 
  ShoppingCart, 
  Search, 
  Edit3, 
  Users, 
  Camera, 
  ChevronUp, 
  X, 
  Plus, 
  Minus, 
  Trash2, 
  AlertTriangle, 
  DollarSign, 
  CheckCircle, 
  CreditCard, 
  ArrowRight,
  RefreshCw,
  Box,
  Tag,
  AlertCircle,
  RotateCcw,
  UserPlus,
  Clock,
  PauseCircle,
  MoreHorizontal,
  Copy,
  Package
} from 'lucide-react';
import type { 
  Product, 
  ProductFamily, 
  Customer, 
  RegisterSession,
  ContainerType,
  PackSize,
  NegativeStockItem
} from '../../types/index.js';
import { calculateCartTotals, getProductPackPrice, calculateContainersNeeded, recalculateCartForCustomer, getPriceSourceLabel } from '../../utils/cart.js';
import { filterPosProducts, groupPosFamilies } from '../../utils/posCatalog.js';
import { PosCategoryTabs } from '../pos/catalog/PosCategoryTabs.js';
import { PosFamilyTile } from '../pos/catalog/PosFamilyTile.js';
import { MobileCatalog } from './MobileCatalog.js';
import { MobileCartDrawer } from './MobileCartDrawer.js';
import { useHeldCarts } from '../../hooks/pos/useHeldCarts.js';
import { usePosScanner } from '../../hooks/pos/usePosScanner.js';
import {
  addProductToCartLine,
  findProductByBarcode,
  removeCartItem,
  toggleCartItemContainerLoan,
  updateCartItemDiscount,
  updateCartItemQuantity,
  updateCartItemUnitPrice
} from '../../utils/posCart.js';
import { buildSaleRequestPayload } from '../../utils/saleRequest.js';
import { formatMoney } from '../../utils/formatters.js';
import { playBeep, playErrorBeep, vibrateError } from '../../utils/audio.js';
import { CheckoutModal } from '../shared/CheckoutModal.js';
import { FamilySizesModal } from '../shared/FamilySizesModal.js';
import { QuickAddModal } from '../shared/QuickAddModal.js';
import { QuickCopyModal } from '../shared/QuickCopyModal.js';
import { SchoolBundleModal } from '../shared/SchoolBundleModal.js';
import { CameraScannerModal } from '../shared/CameraScannerModal.js';
import { RefundModal } from '../shared/RefundModal.js';
import { CreateCustomerModal } from '../backoffice/CreateCustomerModal.js';
import { HeldCartsModal } from '../shared/HeldCartsModal.js';
import type { HeldCart, PriceDiscrepancy } from '../../services/heldCartsService.js';
import { usePersistentCart } from '../../hooks/usePersistentCart.js';
import { validateBarcode } from '../../utils/barcodeValidator.js';
import { syncManager } from '../../services/syncManager.js';
import { clientDb } from '../../db/clientDb.js';
import { BufferedNumberInput } from '../shared/BufferedNumberInput.js';
import { NumericInput } from '../shared/NumericInput.js';
import { useBackButton } from '../../utils/backButton.js';
import { isFetchNetworkError } from '../../utils/networkError.js';
import { isModuleEnabled } from '../../services/modules.js';

interface MobileRegisterProps {
  products: Product[];
  families: ProductFamily[];
  customers: Customer[];
  containerTypes: ContainerType[];
  activeSession: RegisterSession | null;
  onOpenSessionModal?: () => void;
  onRefreshData: () => void;
  onProcessSale: (saleData: any) => Promise<{
    sale_id: string;
    receipt_number: string;
    negative_stock_items?: NegativeStockItem[];
  } | null>;
  onPrintReceipt: (saleId: string) => void;
  onPrintInvoice: (saleId: string) => void;
  onPrintDeliveryNote?: (saleId: string) => void;
}

export const MobileRegister: React.FC<MobileRegisterProps> = ({
  products,
  families,
  customers,
  containerTypes,
  activeSession,
  onOpenSessionModal,
  onRefreshData,
  onProcessSale,
  onPrintReceipt,
  onPrintInvoice,
  onPrintDeliveryNote
}) => {
  const customerPaymentKey = useRequestKey();
  const containerTxnKey = useRequestKey();
  const [activeTab, setActiveTab] = useState<'REGISTER' | 'LOOKUP' | 'QUICK_EDIT' | 'CUSTOMERS'>('REGISTER');

  // Cart & Customer state. The draft survives a view switch and a reload for
  // the same register session.
  const {
    cart,
    setCart,
    customer: selectedCustomer,
    setCustomer: setSelectedCustomer,
    saleDiscount,
    setSaleDiscount,
    clearCart
  } = usePersistentCart({
    view: 'MOBILE_REGISTER',
    sessionId: activeSession?.id ?? null
  });
  const [editingDiscountItemId, setEditingDiscountItemId] = useState<string | null>(null);
  const [editingOptionsItemId, setEditingOptionsItemId] = useState<string | null>(null);
  const [isCartDrawerOpen, setIsCartDrawerOpen] = useState(false);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [isRefundOpen, setIsRefundOpen] = useState(false);
  const [isCreateCustomerOpen, setIsCreateCustomerOpen] = useState(false);
  const [isHeldCartsModalOpen, setIsHeldCartsModalOpen] = useState(false);
  const { count: heldCartCount, holdCart } = useHeldCarts();
  const [priceWarning, setPriceWarning] = useState<string | null>(null);

  const handleHoldCart = () => {
    if (cart.length === 0) return;
    try {
      holdCart(cart, selectedCustomer, saleDiscount);
      clearCart();
      setIsCartDrawerOpen(false);
      setPriceWarning(null);
    } catch (err: any) {
      alert(err.message || 'Erreur lors de la mise en attente');
    }
  };

  const handleResumeCart = (resumed: HeldCart, discrepancies: PriceDiscrepancy[]) => {
    setCart(resumed.items);
    setSelectedCustomer(resumed.customer);
    setSaleDiscount(resumed.saleDiscount);
    if (discrepancies.length > 0) {
      const itemsList = discrepancies.map(d => `${d.productName} (${formatMoney(d.oldPrice)} → ${formatMoney(d.newPrice)})`).join(', ');
      setPriceWarning(`Attention : Le prix catalogue a changé pour : ${itemsList}`);
    } else {
      setPriceWarning(null);
    }
    setIsCartDrawerOpen(true);
  };
  const [familyModalData, setFamilyModalData] = useState<{
    isOpen: boolean;
    familyName: string;
    products: Product[];
  }>({ isOpen: false, familyName: '', products: [] });

  // Search & Filter
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('ALL');

  // Price Lookup State
  const [lookupQuery, setLookupQuery] = useState('');
  const [lookupProduct, setLookupProduct] = useState<Product | null>(null);

  // Quick Edit State
  const [editQuery, setEditQuery] = useState('');
  const [editProduct, setEditProduct] = useState<Product | null>(null);
  const [editRetailPrice, setEditRetailPrice] = useState('');
  const [editWholesalePrice, setEditWholesalePrice] = useState('');
  const [editStock, setEditStock] = useState('');
  const [editSuccessMsg, setEditSuccessMsg] = useState<string | null>(null);
  const [editErrorMsg, setEditErrorMsg] = useState<string | null>(null);
  const [isSubmittingQuickEdit, setIsSubmittingQuickEdit] = useState(false);
  const isSubmittingQuickEditRef = useRef(false);

  // Customer Tab State
  const [custSearch, setCustSearch] = useState('');
  const [selectedCustDetails, setSelectedCustDetails] = useState<Customer | null>(null);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMsg, setPaymentMsg] = useState<string | null>(null);
  const [isSubmittingPayment, setIsSubmittingPayment] = useState(false);
  const isSubmittingPaymentRef = useRef(false);

  // Container give/return in customer view
  const [isContainerModalOpen, setIsContainerModalOpen] = useState(false);
  const [containerAction, setContainerAction] = useState<'GIVE' | 'RETURN'>('GIVE');
  const [selectedContainerTypeId, setSelectedContainerTypeId] = useState<string>('');
  const [containerQty, setContainerQty] = useState('1');
  const [isSubmittingContainer, setIsSubmittingContainer] = useState(false);
  const [containerError, setContainerError] = useState<string | null>(null);
  const isSubmittingContainerRef = useRef(false);

  // Camera & Scanner State
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [cameraMode, setCameraMode] = useState<'REGISTER' | 'LOOKUP' | 'QUICK_EDIT'>('REGISTER');

  // Quick-add uncataloged item & library services
  const [isQuickAddOpen, setIsQuickAddOpen] = useState(false);
  const [isQuickCopyOpen, setIsQuickCopyOpen] = useState(false);
  const [isSchoolBundleOpen, setIsSchoolBundleOpen] = useState(false);

  const totals = calculateCartTotals(cart, saleDiscount);
  const categories = ['ALL', ...Array.from(new Set(families.map(f => f.category || 'Other')))];

  // Android back button: close topmost drawer/modal
  useBackButton(() => {
    if (isCameraOpen) {
      setIsCameraOpen(false);
      return true;
    }
    if (isContainerModalOpen) {
      setIsContainerModalOpen(false);
      return true;
    }
    if (familyModalData.isOpen) {
      setFamilyModalData({ isOpen: false, familyName: '', products: [] });
      return true;
    }
    if (isRefundOpen) {
      setIsRefundOpen(false);
      return true;
    }
    if (isCreateCustomerOpen) {
      setIsCreateCustomerOpen(false);
      return true;
    }
    if (isQuickAddOpen) {
      setIsQuickAddOpen(false);
      return true;
    }
    if (isQuickCopyOpen) {
      setIsQuickCopyOpen(false);
      return true;
    }
    if (isSchoolBundleOpen) {
      setIsSchoolBundleOpen(false);
      return true;
    }
    if (isHeldCartsModalOpen) {
      setIsHeldCartsModalOpen(false);
      return true;
    }
    if (isCartDrawerOpen) {
      setIsCartDrawerOpen(false);
      return true;
    }
    return false;
  }, isCameraOpen || isContainerModalOpen || familyModalData.isOpen || isRefundOpen || isCreateCustomerOpen || isQuickAddOpen || isHeldCartsModalOpen || isCartDrawerOpen);

  // Scanner ownership is scoped to the register view.
  usePosScanner(
    {
      onScan: barcode => handleBarcodeScanned(barcode),
      onInvalid: ({ barcode, error }) => {
        playErrorBeep();
        vibrateError();
        setScanAlert({
          type: 'error',
          barcode,
          message: error || `Code-barres invalide : "${barcode}"`
        });
      }
    },
    [products, selectedCustomer, activeTab]
  );

  // Recalculate customer tier prices on cart when customer changes
  React.useEffect(() => {
    setCart(prev => recalculateCartForCustomer(prev, selectedCustomer, products));
  }, [selectedCustomer, products]);

  const [scanAlert, setScanAlert] = useState<{ type: 'error' | 'success'; message: string; barcode?: string } | null>(null);

  React.useEffect(() => {
    if (scanAlert) {
      const timer = setTimeout(() => setScanAlert(null), 4000);
      return () => clearTimeout(timer);
    }
  }, [scanAlert]);

  const handleBarcodeScanned = (scannedCode: string) => {
    const cleanCode = scannedCode.trim();
    if (!cleanCode) return;

    if (activeTab === 'REGISTER') {
      const match = findProductByBarcode(products, cleanCode);

      if (match) {
        playBeep();
        addProductToCart(match.product, match.packMultiplier, match.packLabel, match.packSize);
        setScanAlert({
          type: 'success',
          message: `Ajouté : ${match.product.name}${match.packMultiplier > 1 ? ` (${match.packLabel || `Pack x${match.packMultiplier}`})` : ''}`
        });
      } else {
        playErrorBeep();
        vibrateError();
        const validation = validateBarcode(cleanCode);
        if (!validation.isValid) {
          setScanAlert({
            type: 'error',
            barcode: cleanCode,
            message: validation.error || `Code-barres invalide : "${cleanCode}"`
          });
        } else if (validation.isGs1 && validation.checksumValid === false) {
          setScanAlert({
            type: 'error',
            barcode: cleanCode,
            message: `Code ${validation.format} invalide (clé de contrôle erronée ou lecture incomplète)`
          });
        } else {
          setScanAlert({
            type: 'error',
            barcode: cleanCode,
            message: `Code-barres introuvable : "${cleanCode}"`
          });
        }
      }
    } else if (activeTab === 'LOOKUP') {
      handleLookupSearch(cleanCode);
    } else if (activeTab === 'QUICK_EDIT') {
      handleEditSearch(cleanCode);
    }
  };

  const handleCameraScan = (code: string) => {
    handleBarcodeScanned(code);
  };

  const addProductToCart = (
    product: Product,
    packMultiplier = 1,
    packLabel?: string,
    packSize?: PackSize | null
  ) => {
    setCart(prev =>
      addProductToCartLine(prev, product, selectedCustomer, containerTypes, {
        packMultiplier,
        packLabel,
        packSize,
        idPrefix: 'mob'
      })
    );
  };

  const handleToggleContainerLoan = (cartItemId: string) => {
    setCart(prev => toggleCartItemContainerLoan(prev, cartItemId));
  };

  const handleUpdateUnitPrice = (cartItemId: string, newPrice: number) => {
    setCart(prev => updateCartItemUnitPrice(prev, cartItemId, newPrice));
  };

  const handleUpdateItemDiscount = (cartItemId: string, amount: number) => {
    setCart(prev => updateCartItemDiscount(prev, cartItemId, amount));
  };

  const handleUpdateQuantity = (cartItemId: string, newQty: number) => {
    setCart(prev => updateCartItemQuantity(prev, cartItemId, newQty));
  };

  const handleRemoveItem = (cartItemId: string) => {
    setCart(prev => removeCartItem(prev, cartItemId));
  };

  const handleChangePack = (cartItemId: string, packSize: PackSize | null) => {
    setCart(prev => prev.map(item => {
      if (item.cart_item_id !== cartItemId) return item;
      const product = item.product_id ? products.find(p => p.id === item.product_id) : undefined;
      if (!product) return item;
      if (!packSize) {
        return {
          ...item,
          pack_multiplier: 1,
          selected_pack_size_id: undefined,
          pack_label: undefined,
          unit_price: getProductPackPrice(product, selectedCustomer, null, 1)
        };
      }
      return {
        ...item,
        pack_multiplier: packSize.multiplier,
        selected_pack_size_id: packSize.id,
        pack_label: packSize.pack_label,
        unit_price: getProductPackPrice(product, selectedCustomer, packSize, packSize.multiplier)
      };
    }));
  };

  // Filter products for Register tab
  const filteredProducts = filterPosProducts(products, families, searchQuery, selectedCategory);

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      const q = searchQuery.trim();
      if (!q) return;

      const match = findProductByBarcode(products, q);

      if (match) {
        playBeep();
        addProductToCart(match.product, match.packMultiplier, match.packLabel, match.packSize);
        setSearchQuery('');
        setScanAlert({
          type: 'success',
          message: `Ajouté au panier : ${match.product.name}${match.packLabel ? ` (${match.packLabel})` : ''}`
        });
        e.preventDefault();
        return;
      }

      if (filteredProducts.length === 1) {
        playBeep();
        addProductToCart(filteredProducts[0]);
        setSearchQuery('');
        e.preventDefault();
        return;
      }
    }
  };

  // Group products by family for grid display — deduplicate filteredProducts by family_id
  const familyGroups = React.useMemo(
    () => groupPosFamilies(filteredProducts, products, families, selectedCustomer),
    [filteredProducts, products, families, selectedCustomer]
  );

  const handleFamilyTileClick = (group: { familyName: string; products: Product[] }) => {
    setFamilyModalData({
      isOpen: true,
      familyName: group.familyName,
      products: group.products
    });
  };

  const [lookupNotFound, setLookupNotFound] = useState(false);

  const handleLookupSearch = (term: string) => {
    const cleanTerm = term.trim();
    setLookupQuery(term);
    if (!cleanTerm) {
      setLookupProduct(null);
      setLookupNotFound(false);
      return;
    }
    const q = cleanTerm.toLowerCase();
    let found: Product | undefined;
    for (const p of products) {
      if (p.barcode?.toLowerCase() === q || p.name.toLowerCase().includes(q)) {
        found = p;
        break;
      }
      const ps = p.pack_sizes?.find(s => s.barcode?.toLowerCase() === q);
      if (ps) {
        found = p;
        break;
      }
    }
    if (found) {
      playBeep();
      setLookupProduct(found);
      setLookupNotFound(false);
    } else {
      playErrorBeep();
      vibrateError();
      setLookupProduct(null);
      setLookupNotFound(true);
    }
  };

  const handleEditSearch = (term: string) => {
    setEditQuery(term);
    if (!term.trim()) {
      setEditProduct(null);
      return;
    }
    const q = term.toLowerCase();
    const found = products.find(
      p => p.barcode?.toLowerCase() === q || p.name.toLowerCase().includes(q) || p.pack_sizes?.some(s => s.barcode?.toLowerCase() === q)
    );
    if (found) {
      setEditProduct(found);
      setEditRetailPrice(Number(found.retail_price || 0).toFixed(3));
      setEditWholesalePrice(Number(found.wholesale_price || 0).toFixed(3));
      setEditStock(found.stock_quantity.toString());
      setEditSuccessMsg(null);
      setEditErrorMsg(null);
    } else {
      setEditProduct(null);
      setEditSuccessMsg(null);
      setEditErrorMsg(null);
    }
  };

  const handleSaveQuickEdit = async () => {
    if (!editProduct || isSubmittingQuickEditRef.current) return;
    isSubmittingQuickEditRef.current = true;
    setIsSubmittingQuickEdit(true);
    setEditSuccessMsg(null);
    setEditErrorMsg(null);

    const parsedRetail = parseFloat(editRetailPrice) || 0;
    const parsedWholesale = parseFloat(editWholesalePrice) || 0;
    const origStock = Number(editProduct.stock_quantity ?? 0);
    const parsedStock = parseFloat(editStock);
    const hasStock = !isNaN(parsedStock);
    const stockChanged = hasStock && parsedStock !== origStock;
    const stockDelta = stockChanged ? (parsedStock - origStock) : null;

    try {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        throw new Error('OFFLINE_FALLBACK');
      }
      const putBody: any = {
        retail_price: parsedRetail,
        wholesale_price: parsedWholesale
      };
      if (stockChanged) {
        putBody.stock_quantity = parsedStock;
      }
      const res = await fetch(`/api/products/${editProduct.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(putBody)
      });
      if (res.ok) {
        setEditSuccessMsg('Prix et stock mis à jour avec succès !');
        setEditErrorMsg(null);
        const updateFields: any = {
          retail_price: parsedRetail,
          wholesale_price: parsedWholesale
        };
        if (stockChanged) {
          updateFields.stock_quantity = parsedStock;
        }
        await clientDb.products.update(editProduct.id, updateFields).catch(() => {});
        onRefreshData();
      } else {
        const data = await res.json().catch(() => ({}));
        setEditErrorMsg(data.error || `Erreur mise à jour (${res.status})`);
        setEditSuccessMsg(null);
      }
    } catch (err: any) {
      if (isFetchNetworkError(err)) {
        try {
          const payload: any = {
            product_id: editProduct.id,
            retail_price: parsedRetail,
            wholesale_price: parsedWholesale,
            base_retail_price: editProduct.retail_price,
            base_wholesale_price: editProduct.wholesale_price,
            date: new Date().toISOString()
          };
          if (stockChanged && stockDelta !== null) {
            payload.stock_delta = stockDelta;
          }
          await syncManager.queueOfflineAction('PRICE_STOCK_EDIT', payload);

          const updateFields: any = {
            retail_price: parsedRetail,
            wholesale_price: parsedWholesale
          };
          if (stockChanged) {
            updateFields.stock_quantity = parsedStock;
          }
          await clientDb.products.update(editProduct.id, updateFields).catch(() => {});
          setEditSuccessMsg('Modifié hors ligne (en attente de synchronisation)');
          setEditErrorMsg(null);
          onRefreshData();
        } catch (queueErr: any) {
          setEditErrorMsg(queueErr?.message || 'Erreur enregistrement hors ligne');
          setEditSuccessMsg(null);
        }
      } else {
        setEditErrorMsg(err.message || 'Échec de la modification rapide');
        setEditSuccessMsg(null);
      }
    } finally {
      isSubmittingQuickEditRef.current = false;
      setIsSubmittingQuickEdit(false);
    }
  };

  const handleRecordCustomerPayment = async (customer: Customer) => {
    if (isSubmittingPaymentRef.current) return;
    const val = parseFloat(paymentAmount);
    if (isNaN(val) || val <= 0) return;

    isSubmittingPaymentRef.current = true;
    setIsSubmittingPayment(true);
    setPaymentMsg(null);
    try {
      const clientRequestId = customerPaymentKey.keyFor(JSON.stringify({
        amount: val,
        customer_id: customer.id,
        session_id: activeSession?.id
      }));
      const res = await fetch(`/api/customers/${customer.id}/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: val,
          session_id: activeSession?.id,
          client_request_id: clientRequestId
        })
      });
      if (res.ok) {
        customerPaymentKey.clear();
        await res.json();
        setPaymentMsg(`Paiement de ${formatMoney(val)} enregistré (règlement dette FIFO).`);
        setPaymentAmount('');
        onRefreshData();
      } else {
        const data = await res.json().catch(() => ({}));
        setPaymentMsg(data.error || `Erreur paiement (${res.status})`);
      }
    } catch (err: any) {
      setPaymentMsg(err.message || 'Erreur lors du traitement du paiement');
    } finally {
      isSubmittingPaymentRef.current = false;
      setIsSubmittingPayment(false);
    }
  };

  const handleContainerTransaction = async () => {
    if (isSubmittingContainerRef.current) return;
    if (!selectedCustDetails || !selectedContainerTypeId) return;
    const qty = parseInt(containerQty);
    if (isNaN(qty) || qty <= 0) return;

    isSubmittingContainerRef.current = true;
    setIsSubmittingContainer(true);
    setContainerError(null);
    const containerRequestId = containerTxnKey.keyFor(JSON.stringify({
      customer_id: selectedCustDetails.id,
      container_type_id: selectedContainerTypeId,
      action: containerAction,
      quantity: qty
    }));
    try {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        throw new Error('OFFLINE_FALLBACK');
      }
      const res = await fetch('/api/containers/transactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer_id: selectedCustDetails.id,
          container_type_id: selectedContainerTypeId,
          action: containerAction,
          quantity: qty,
          client_request_id: containerRequestId
        })
      });
      if (res.ok) {
        containerTxnKey.clear();
        setIsContainerModalOpen(false);
        setContainerQty('1');
        onRefreshData();
      } else {
        const data = await res.json().catch(() => ({}));
        setContainerError(data.error || `Erreur contenant (${res.status})`);
      }
    } catch (err: any) {
      if (isFetchNetworkError(err)) {
        try {
          await syncManager.queueOfflineAction('CONTAINER_TRANSACTION', {
            customer_id: selectedCustDetails.id,
            container_type_id: selectedContainerTypeId,
            action: containerAction,
            quantity: qty,
            date: new Date().toISOString()
          }, containerRequestId);
          setIsContainerModalOpen(false);
          setContainerQty('1');
          onRefreshData();
        } catch (queueErr: any) {
          setContainerError(queueErr?.message || 'Erreur enregistrement contenant hors ligne');
        }
      } else {
        setContainerError(err.message || 'Container error');
      }
    } finally {
      isSubmittingContainerRef.current = false;
      setIsSubmittingContainer(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col bg-background text-on-surface overflow-hidden relative pb-[calc(var(--nav-h)+var(--sab))]">
      {/* Barcode Scan Notification Alert Toast */}
      {scanAlert && (
        <div
          className={`fixed top-14 inset-x-3 z-50 flex items-center justify-between p-3.5 rounded-2xl shadow-2xl border text-xs font-bold animate-in fade-in slide-in-from-top-3 duration-200 ${
            scanAlert.type === 'error'
              ? 'bg-rose-600 text-white border-rose-400'
              : 'bg-emerald-700 text-white border-emerald-500'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {scanAlert.type === 'error' ? (
              <AlertCircle className="w-5 h-5 flex-shrink-0 text-white animate-pulse" />
            ) : (
              <CheckCircle className="w-5 h-5 flex-shrink-0 text-white" />
            )}
            <div className="flex flex-col">
              <span>{scanAlert.message}</span>
              {scanAlert.barcode && (
                <span className="text-xs font-mono opacity-90">Vérifiez le rayon ou l'étiquette</span>
              )}
            </div>
          </div>
          <button
            onClick={() => setScanAlert(null)}
            aria-label="Fermer"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center p-1 hover:bg-black/20 text-white rounded-lg transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 1. REGISTER TAB */}
      {activeTab === 'REGISTER' && (
        <MobileCatalog
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onSearchKeyDown={handleSearchKeyDown}
          onOpenCamera={() => {
            setCameraMode('REGISTER');
            setIsCameraOpen(true);
          }}
          bookshopEnabled={isModuleEnabled('bookshop')}
          onOpenCopies={() => setIsQuickCopyOpen(true)}
          onOpenPacks={() => setIsSchoolBundleOpen(true)}
          onOpenQuickAdd={() => setIsQuickAddOpen(true)}
          onOpenRefunds={() => setIsRefundOpen(true)}
          customers={customers}
          selectedCustomer={selectedCustomer}
          onSelectCustomer={setSelectedCustomer}
          onCreateCustomer={() => setIsCreateCustomerOpen(true)}
          categories={categories}
          selectedCategory={selectedCategory}
          onSelectCategory={setSelectedCategory}
          familyGroups={familyGroups}
          onSelectFamily={handleFamilyTileClick}
          cartLength={cart.length}
          totals={totals}
          heldCartCount={heldCartCount}
          onOpenCart={() => setIsCartDrawerOpen(true)}
          onOpenHeldCarts={() => setIsHeldCartsModalOpen(true)}
        />
      )}

      {/* 2. PRICE LOOKUP TAB */}
      {activeTab === 'LOOKUP' && (
        <div className="flex-1 p-4 overflow-y-auto space-y-4">
          <div className="bg-surface-container p-4 rounded-2xl shadow-sm border border-surface-container-highest/60">
            <h2 className="text-sm font-bold text-on-surface mb-2">Price & Aisle Lookup</h2>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-on-surface-variant absolute left-3 top-3" />
                <input
                  type="text"
                  placeholder="Scan barcode or type name..."
                  value={lookupQuery}
                  onChange={e => handleLookupSearch(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 text-sm border border-surface-container-highest/60 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none bg-surface-container-high text-on-surface"
                />
              </div>
              <button
                onClick={() => {
                  setCameraMode('LOOKUP');
                  setIsCameraOpen(true);
                }}
                className="px-3 bg-surface-container-high hover:bg-surface-container-highest border border-surface-container-highest/60 rounded-xl flex items-center justify-center shrink-0 text-on-surface"
                title="Scan Barcode with Camera"
              >
                <Camera className="w-5 h-5" />
              </button>
            </div>
          </div>

          {lookupProduct ? (
            <div className="bg-surface-container p-5 rounded-2xl shadow-md border border-emerald-500/50 space-y-4">
              <div className="flex justify-between items-start">
                <div>
                  <span className="text-xs font-bold text-on-surface-variant uppercase">
                    {lookupProduct.category}
                  </span>
                  <h3 className="text-lg font-black text-on-surface mt-0.5">
                    {lookupProduct.name}
                  </h3>
                  <p className="text-xs text-on-surface-variant font-mono mt-1">
                    Barcode: {lookupProduct.barcode || 'N/A'}
                  </p>
                </div>
                {lookupProduct.size_label && (
                  <span className="bg-surface-container-high text-on-surface text-xs font-extrabold px-2 py-1 rounded-lg">
                    {lookupProduct.size_label}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 pt-2">
                <div className="bg-surface-container-high p-3 rounded-xl border border-surface-container-highest/60">
                  <span className="text-xs text-on-surface-variant font-bold uppercase">Prix Détail (TTC)</span>
                  <div className="text-xl font-black text-emerald-400 font-mono mt-0.5">
                    {formatMoney(lookupProduct.retail_price)}
                  </div>
                </div>

                <div className="bg-surface-container-high p-3 rounded-xl border border-surface-container-highest/60">
                  <span className="text-xs text-on-surface-variant font-bold uppercase">Prix Gros (TTC)</span>
                  <div className="text-xl font-black text-blue-400 font-mono mt-0.5">
                    {formatMoney(lookupProduct.wholesale_price)}
                  </div>
                </div>
              </div>

              <div className="bg-surface-container-high p-3 rounded-xl border border-surface-container-highest/60 flex justify-between items-center text-xs">
                <span className="font-bold text-on-surface">Stock en Rayon / Magasin:</span>
                <span className={`font-black font-mono px-2 py-0.5 rounded ${
                  lookupProduct.stock_quantity <= lookupProduct.low_stock_threshold
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'bg-emerald-500/20 text-emerald-300'
                }`}>
                  {lookupProduct.stock_quantity} {lookupProduct.size_label || 'unités'}
                </span>
              </div>

              <button
                type="button"
                onClick={() => {
                  addProductToCart(lookupProduct);
                  setActiveTab('REGISTER');
                  setIsCartDrawerOpen(true);
                }}
                className="w-full py-3 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl flex items-center justify-center gap-2 shadow-sm transition-colors text-sm"
              >
                <Plus className="w-4 h-4" />
                Ajouter au Panier & Voir Caisse
              </button>
            </div>
          ) : lookupNotFound && lookupQuery ? (
            <div className="bg-rose-500/10 border-2 border-rose-500/20 p-6 rounded-2xl text-center space-y-2 animate-in fade-in">
              <AlertCircle className="w-8 h-8 text-rose-400 mx-auto" />
              <h3 className="font-bold text-sm text-rose-300">Produit introuvable</h3>
              <p className="text-xs text-rose-400/90 font-mono">
                "{lookupQuery}" ne correspond à aucun code-barres ou article du catalogue
              </p>
            </div>
          ) : (
            <div className="py-16 text-center text-on-surface-variant text-xs">
              Scan barcode to view product details instantly without touching cart.
            </div>
          )}
        </div>
      )}

      {/* 3. QUICK-EDIT TAB */}
      {activeTab === 'QUICK_EDIT' && (
        <div className="flex-1 p-4 overflow-y-auto space-y-4">
          <div className="bg-surface-container p-4 rounded-2xl shadow-sm border border-surface-container-highest/60">
            <h2 className="text-sm font-bold text-on-surface mb-2">In-Aisle Price & Stock Quick-Edit</h2>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-on-surface-variant absolute left-3 top-3" />
                <input
                  type="text"
                  placeholder="Scan barcode to edit..."
                  value={editQuery}
                  onChange={e => handleEditSearch(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 text-sm border border-surface-container-highest/60 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none bg-surface-container-high text-on-surface"
                />
              </div>
              <button
                onClick={() => {
                  setCameraMode('QUICK_EDIT');
                  setIsCameraOpen(true);
                }}
                className="px-3 bg-surface-container-high hover:bg-surface-container-highest border border-surface-container-highest/60 rounded-xl flex items-center justify-center shrink-0 text-on-surface"
                title="Scan Barcode with Camera"
              >
                <Camera className="w-5 h-5" />
              </button>
            </div>
          </div>

          {editProduct && (
            <div className="bg-surface-container p-5 rounded-2xl shadow-md border border-surface-container-highest/60 space-y-4">
              <h3 className="font-bold text-on-surface text-sm">{editProduct.name}</h3>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-bold text-on-surface-variant mb-1">
                    Prix Détail (TTC en DT)
                  </label>
                  <input
                    type="number"
                    step="0.001"
                    value={editRetailPrice}
                    onChange={e => setEditRetailPrice(e.target.value)}
                    className="w-full text-base font-bold font-mono px-3 py-2 border border-surface-container-highest/60 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none bg-surface-container-high text-on-surface"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-on-surface-variant mb-1">
                    Prix Gros (TTC en DT)
                  </label>
                  <input
                    type="number"
                    step="0.001"
                    value={editWholesalePrice}
                    onChange={e => setEditWholesalePrice(e.target.value)}
                    className="w-full text-base font-bold font-mono px-3 py-2 border border-surface-container-highest/60 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none bg-surface-container-high text-on-surface"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-on-surface-variant mb-1">
                    Stock en Magasin
                  </label>
                  <input
                    type="number"
                    step="1"
                    value={editStock}
                    onChange={e => setEditStock(e.target.value)}
                    className="w-full text-base font-bold font-mono px-3 py-2 border border-surface-container-highest/60 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none bg-surface-container-high text-on-surface"
                  />
                </div>
              </div>

              {editSuccessMsg && (
                <div className="p-2.5 bg-emerald-500/10 text-emerald-300 border border-emerald-500/20 rounded-xl text-xs font-bold flex items-center gap-2">
                  <CheckCircle className="w-4 h-4 shrink-0 text-emerald-400" />
                  <span>{editSuccessMsg}</span>
                </div>
              )}

              {editErrorMsg && (
                <div className="p-2.5 bg-rose-500/10 text-rose-300 border border-rose-500/20 rounded-xl text-xs font-bold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
                  <span>{editErrorMsg}</span>
                </div>
              )}

              <button
                onClick={handleSaveQuickEdit}
                disabled={isSubmittingQuickEdit}
                className="w-full py-3 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold rounded-xl shadow text-sm transition-colors"
              >
                {isSubmittingQuickEdit ? 'Saving...' : 'Save & Update'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* 4. CUSTOMERS & DEBT TAB */}
      {activeTab === 'CUSTOMERS' && (
        <div className="flex-1 p-4 overflow-y-auto space-y-4">
          <div className="bg-surface-container p-4 rounded-2xl shadow-sm border border-surface-container-highest/60">
            <div className="flex items-center justify-between mb-2">
              <h2 className="text-sm font-bold text-on-surface">Clients & Registre des Dettes</h2>
              <button
                onClick={() => setIsCreateCustomerOpen(true)}
                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold flex items-center gap-1 shadow-sm transition-colors"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>+ Client</span>
              </button>
            </div>
            <div className="relative">
              <Search className="w-4 h-4 text-on-surface-variant absolute left-3 top-3" />
              <input
                type="text"
                placeholder="Rechercher un client..."
                value={custSearch}
                onChange={e => setCustSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-sm border border-surface-container-highest/60 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none bg-surface-container-high text-on-surface"
              />
            </div>
          </div>

          <div className="space-y-2.5">
            {customers
              .filter(c => c.name.toLowerCase().includes(custSearch.toLowerCase()))
              .map(customer => {
                const hasDebt = (customer.total_debt || 0) > 0;
                return (
                  <div
                    key={customer.id}
                    className="bg-surface-container p-4 rounded-2xl border border-surface-container-highest/60 shadow-sm space-y-3"
                  >
                    <div className="flex justify-between items-start">
                      <div>
                        <h3 className="font-bold text-on-surface text-sm">{customer.name}</h3>
                        <span className="text-xs font-bold text-on-surface-variant uppercase">
                          Tier: {customer.type}
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="text-xs text-on-surface-variant block font-semibold">Total Dû:</span>
                        <span className={`text-base font-black font-mono ${hasDebt ? 'text-amber-400' : 'text-on-surface-variant'}`}>
                          {formatMoney(customer.total_debt)}
                        </span>
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="flex gap-2 pt-2 border-t border-surface-container-highest/60">
                      <div className="flex-1 flex gap-1">
                        <input
                          type="number"
                          step="0.001"
                          placeholder="Montant DT"
                          value={selectedCustDetails?.id === customer.id ? paymentAmount : ''}
                          onChange={e => {
                            setSelectedCustDetails(customer);
                            setPaymentAmount(e.target.value);
                          }}
                          className="w-full text-xs font-mono font-bold px-2 py-1.5 border border-surface-container-highest/60 rounded-lg focus:outline-none bg-surface-container-high text-on-surface"
                        />
                        <button
                          disabled={isSubmittingPayment}
                          onClick={() => handleRecordCustomerPayment(customer)}
                          className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold px-3 py-1.5 rounded-lg text-xs shrink-0 transition-colors"
                        >
                          {isSubmittingPayment && selectedCustDetails?.id === customer.id ? 'Paiement...' : 'Payer (FIFO)'}
                        </button>
                      </div>

                      {isModuleEnabled('manufacturing') && (
                        <button
                          onClick={() => {
                            setSelectedCustDetails(customer);
                            setIsContainerModalOpen(true);
                          }}
                          className="bg-surface-container-high hover:bg-surface-container-highest text-on-surface font-bold px-2.5 py-1.5 rounded-lg text-xs shrink-0"
                        >
                          Bidons
                        </button>
                      )}
                    </div>

                    {paymentMsg && selectedCustDetails?.id === customer.id && (
                      <p className="text-xs font-semibold text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 p-2 rounded-lg">
                        {paymentMsg}
                      </p>
                    )}
                  </div>
                );
              })}
          </div>
        </div>
      )}

      {/* PULL-UP BOTTOM SHEET CART DRAWER */}
      <MobileCartDrawer
        isOpen={isCartDrawerOpen}
        cart={cart}
        products={products}
        customer={selectedCustomer}
        totals={totals}
        heldCartCount={heldCartCount}
        priceWarning={priceWarning}
        onDismissPriceWarning={() => setPriceWarning(null)}
        editingOptionsItemId={editingOptionsItemId}
        onToggleOptions={cartItemId => setEditingOptionsItemId(
          editingOptionsItemId === cartItemId ? null : cartItemId
        )}
        onUpdateQuantity={handleUpdateQuantity}
        onRemoveItem={handleRemoveItem}
        onUpdateUnitPrice={handleUpdateUnitPrice}
        onUpdateItemDiscount={handleUpdateItemDiscount}
        onToggleContainerLoan={handleToggleContainerLoan}
        onChangePack={handleChangePack}
        saleDiscount={saleDiscount}
        onSaleDiscountChange={setSaleDiscount}
        activeSession={activeSession}
        onOpenSessionModal={onOpenSessionModal}
        onClose={() => setIsCartDrawerOpen(false)}
        onHoldCart={handleHoldCart}
        onOpenHeldCarts={() => setIsHeldCartsModalOpen(true)}
        onCheckout={() => {
          if (!activeSession || activeSession.status !== 'OPEN') {
            setIsCartDrawerOpen(false);
            if (onOpenSessionModal) onOpenSessionModal();
            return;
          }
          setIsCartDrawerOpen(false);
          setIsCheckoutOpen(true);
        }}
      />

      {/* Container Loan Give/Return Modal */}
      {isContainerModalOpen && selectedCustDetails && (
        <div className="fixed inset-0 z-50 bg-background/80 backdrop-blur-md flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-surface-container rounded-2xl shadow-2xl max-w-sm w-full p-5 space-y-4 border border-surface-container-highest/60 text-on-surface">
            <h3 className="text-sm font-headline font-bold text-on-surface">
              Gestion des Consignes — {selectedCustDetails.name}
            </h3>

            <div className="grid grid-cols-2 gap-2 p-1 bg-surface-container-low border border-surface-container-highest/40 rounded-xl">
              <button
                type="button"
                onClick={() => setContainerAction('GIVE')}
                className={`py-1.5 rounded-lg text-xs font-bold transition-all ${
                  containerAction === 'GIVE'
                    ? 'bg-tertiary/20 text-tertiary border border-tertiary/40 shadow-xs'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                Prêt de consigne
              </button>
              <button
                type="button"
                onClick={() => setContainerAction('RETURN')}
                className={`py-1.5 rounded-lg text-xs font-bold transition-all ${
                  containerAction === 'RETURN'
                    ? 'bg-primary/20 text-primary border border-primary/40 shadow-xs'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                Retour de consigne
              </button>
            </div>

            <div>
              <label className="block text-xs font-bold text-on-surface-variant mb-1">Type d'emballage / consigne</label>
              <select
                value={selectedContainerTypeId}
                onChange={e => setSelectedContainerTypeId(e.target.value)}
                className="w-full text-xs font-semibold px-2.5 py-2 bg-surface-container-lowest border border-surface-container-highest text-on-surface rounded-xl focus:border-primary focus:outline-none"
              >
                <option value="" className="bg-surface-container text-on-surface">Sélectionner le type...</option>
                {containerTypes.map(ct => (
                  <option key={ct.id} value={ct.id} className="bg-surface-container text-on-surface">
                    {ct.name} (Stock magasin : {ct.stock_quantity})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-on-surface-variant mb-1">Quantité</label>
              <input
                type="number"
                min="1"
                value={containerQty}
                onChange={e => setContainerQty(e.target.value)}
                className="w-full text-sm font-bold font-mono px-3 py-2 bg-surface-container-lowest border border-surface-container-highest text-on-surface rounded-xl focus:border-primary focus:outline-none"
              />
            </div>

            {containerError && (
              <div className="p-2.5 bg-error-container/20 border border-error/30 text-error rounded-xl text-xs font-semibold">
                {containerError}
              </div>
            )}

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setIsContainerModalOpen(false);
                  setContainerError(null);
                }}
                className="flex-1 py-2 bg-surface-container-high font-bold rounded-xl text-xs text-on-surface hover:bg-surface-container-highest min-h-[44px] transition-colors"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={isSubmittingContainer}
                onClick={handleContainerTransaction}
                className="flex-1 py-2 bg-primary hover:opacity-90 disabled:opacity-50 font-bold rounded-xl text-xs text-slate-950 min-h-[44px] shadow transition-colors"
              >
                {isSubmittingContainer ? 'Enregistrement...' : 'Enregistrer'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Checkout Modal */}
      <CheckoutModal
        isOpen={isCheckoutOpen}
        activeSession={activeSession}
        onOpenSessionModal={onOpenSessionModal}
        onClose={() => {
          setIsCheckoutOpen(false);
          onRefreshData();
        }}
        onSaleDone={() => {
          clearCart();
          setSelectedCustDetails(null);
          setSearchQuery('');
          setPriceWarning(null);
          onRefreshData();
        }}
        items={cart}
        customer={selectedCustomer}
        saleDiscount={saleDiscount}
        onCompleteSale={async tender => {
          const payload = buildSaleRequestPayload({
            cart,
            customer: selectedCustomer,
            totals,
            saleDiscount,
            tender
          });
          const result = await onProcessSale(payload);
          onRefreshData();
          return result;
        }}
        onPrintReceipt={onPrintReceipt}
        onPrintInvoice={onPrintInvoice}
        onPrintDeliveryNote={onPrintDeliveryNote}
      />

      {/* Family Sizes Selection Modal */}
      <FamilySizesModal
        isOpen={familyModalData.isOpen}
        onClose={() => setFamilyModalData({ isOpen: false, familyName: '', products: [] })}
        familyName={familyModalData.familyName}
        products={familyModalData.products}
        customer={selectedCustomer}
        onSelectProduct={(prod, mult, lbl, ps) => addProductToCart(prod, mult, lbl, ps)}
      />

      {/* Camera Barcode Scanner Viewfinder Modal */}
      <CameraScannerModal
        isOpen={isCameraOpen}
        onClose={() => setIsCameraOpen(false)}
        onScan={handleCameraScan}
      />

      {/* Quick-Add Uncataloged Item */}
      <QuickAddModal
        isOpen={isQuickAddOpen}
        onClose={() => setIsQuickAddOpen(false)}
        onAddItem={item => setCart(prev => [...prev, item])}
      />

      {/* Quick Photocopies & Prints */}
      {isModuleEnabled('bookshop') && (
        <QuickCopyModal
          isOpen={isQuickCopyOpen}
          onClose={() => setIsQuickCopyOpen(false)}
          onAddItem={item => setCart(prev => [...prev, item])}
        />
      )}

      {/* School Bundles & Supply Packs */}
      <SchoolBundleModal
        isOpen={isSchoolBundleOpen}
        onClose={() => setIsSchoolBundleOpen(false)}
        products={products}
        onAddCartItems={items => setCart(prev => [...prev, ...items])}
      />

      {/* Refund and Returns Modal */}
      <RefundModal
        isOpen={isRefundOpen}
        onClose={() => setIsRefundOpen(false)}
        onRefundCompleted={onRefreshData}
        activeSessionId={activeSession?.id || null}
      />

      {/* Create Customer Modal */}
      <CreateCustomerModal
        isOpen={isCreateCustomerOpen}
        onClose={() => setIsCreateCustomerOpen(false)}
        onSuccess={() => {
          setIsCreateCustomerOpen(false);
          onRefreshData();
        }}
      />

      {/* Held Carts Modal */}
      <HeldCartsModal
        isOpen={isHeldCartsModalOpen}
        onClose={() => setIsHeldCartsModalOpen(false)}
        products={products}
        currentCartItems={cart}
        currentCustomer={selectedCustomer}
        currentSaleDiscount={saleDiscount}
        onResumeCart={handleResumeCart}
        onHoldCurrentCart={handleHoldCart}
      />

      {/* FIXED BOTTOM NAVIGATION BAR (4 TABS) */}
      <nav className="fixed bottom-0 inset-x-0 bg-surface-container-low border-t border-surface-container-highest/60 grid grid-cols-4 h-[calc(var(--nav-h)+var(--sab))] pb-[var(--sab)] z-30 select-none">
        <button
          onClick={() => setActiveTab('REGISTER')}
          className={`flex flex-col items-center justify-center gap-1 min-h-[48px] py-1.5 w-full transition-colors border-t-2 ${
            activeTab === 'REGISTER'
              ? 'border-primary text-primary font-black'
              : 'border-transparent text-on-surface-variant hover:text-on-surface font-bold'
          }`}
        >
          <ShoppingCart className="w-4 h-4 shrink-0" />
          <span className="text-xs">Register</span>
        </button>

        <button
          onClick={() => setActiveTab('LOOKUP')}
          className={`flex flex-col items-center justify-center gap-1 min-h-[48px] py-1.5 w-full transition-colors border-t-2 ${
            activeTab === 'LOOKUP'
              ? 'border-primary text-primary font-black'
              : 'border-transparent text-on-surface-variant hover:text-on-surface font-bold'
          }`}
        >
          <Search className="w-4 h-4 shrink-0" />
          <span className="text-xs">Lookup</span>
        </button>

        <button
          onClick={() => setActiveTab('QUICK_EDIT')}
          className={`flex flex-col items-center justify-center gap-1 min-h-[48px] py-1.5 w-full transition-colors border-t-2 ${
            activeTab === 'QUICK_EDIT'
              ? 'border-primary text-primary font-black'
              : 'border-transparent text-on-surface-variant hover:text-on-surface font-bold'
          }`}
        >
          <Edit3 className="w-4 h-4 shrink-0" />
          <span className="text-xs">Quick-Edit</span>
        </button>

        <button
          onClick={() => setActiveTab('CUSTOMERS')}
          className={`flex flex-col items-center justify-center gap-1 min-h-[48px] py-1.5 w-full transition-colors border-t-2 ${
            activeTab === 'CUSTOMERS'
              ? 'border-primary text-primary font-black'
              : 'border-transparent text-on-surface-variant hover:text-on-surface font-bold'
          }`}
        >
          <Users className="w-4 h-4 shrink-0" />
          <span className="text-xs">Customers</span>
        </button>
      </nav>
    </div>
  );
};

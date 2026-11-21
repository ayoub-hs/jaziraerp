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
  CartItem, 
  RegisterSession,
  ContainerType,
  PackSize,
  NegativeStockItem
} from '../../types/index.js';
import { calculateCartTotals, getProductPriceForCustomer, getProductPackPrice, calculateContainersNeeded, recalculateCartForCustomer, getPriceSourceLabel } from '../../utils/cart.js';
import { formatMoney, roundMoney } from '../../utils/formatters.js';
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
import { heldCartsService, type HeldCart, type PriceDiscrepancy } from '../../services/heldCartsService.js';
import { scannerService } from '../../services/hardware/scanner.js';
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
  const [heldCartCount, setHeldCartCount] = useState<number>(() => heldCartsService.getHeldCartCount());
  const [priceWarning, setPriceWarning] = useState<string | null>(null);

  useEffect(() => {
    const handleHeldChanged = () => setHeldCartCount(heldCartsService.getHeldCartCount());
    window.addEventListener('held-carts-changed', handleHeldChanged);
    return () => window.removeEventListener('held-carts-changed', handleHeldChanged);
  }, []);

  const handleHoldCart = () => {
    if (cart.length === 0) return;
    try {
      heldCartsService.holdCart(cart, selectedCustomer, saleDiscount);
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

  // Scanner ownership is scoped to the register view: the global key listener
  // must not stay attached while another view (e.g. back-office) is open.
  React.useEffect(() => {
    scannerService.start();
    return () => scannerService.stop();
  }, []);

  // Global Keyboard Wedge Scanner Listener
  React.useEffect(() => {
    const unsubscribeScan = scannerService.onScan(barcode => {
      handleBarcodeScanned(barcode);
    });
    const unsubscribeInvalid = scannerService.onInvalidScan(({ barcode, error }) => {
      playErrorBeep();
      vibrateError();
      setScanAlert({
        type: 'error',
        barcode,
        message: error || `Code-barres invalide : "${barcode}"`
      });
    });
    return () => {
      unsubscribeScan();
      unsubscribeInvalid();
    };
  }, [products, selectedCustomer, activeTab]);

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
      let matchedProduct: Product | undefined;
      let matchedPackSize: PackSize | undefined;
      let packMultiplier = 1;
      let packLabel: string | undefined;

      for (const p of products) {
        if (p.barcode && p.barcode.toLowerCase() === cleanCode.toLowerCase()) {
          matchedProduct = p;
          break;
        }
        const ps = p.pack_sizes?.find(s => s.barcode && s.barcode.toLowerCase() === cleanCode.toLowerCase());
        if (ps) {
          matchedProduct = p;
          matchedPackSize = ps;
          packMultiplier = ps.multiplier;
          packLabel = ps.pack_label;
          break;
        }
      }

      if (matchedProduct) {
        playBeep();
        addProductToCart(matchedProduct, packMultiplier, packLabel, matchedPackSize);
        setScanAlert({
          type: 'success',
          message: `Ajouté : ${matchedProduct.name}${packMultiplier > 1 ? ` (${packLabel || `Pack x${packMultiplier}`})` : ''}`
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
    const resolvedPackSize =
      packSize ??
      (packMultiplier > 1
        ? product.pack_sizes?.find(s => s.multiplier === packMultiplier && (!packLabel || s.pack_label === packLabel))
        : undefined);
    const unitPrice = getProductPackPrice(product, selectedCustomer, resolvedPackSize, packMultiplier);

    setCart(prev => {
      const idx = prev.findIndex(
        i =>
          i.product_id === product.id &&
          i.pack_multiplier === packMultiplier &&
          i.selected_pack_size_id === resolvedPackSize?.id
      );
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = { ...copy[idx], quantity: copy[idx].quantity + 1 };
        return copy;
      }
      const container = containerTypes.find(c => c.id === product.container_type_id);
      return [
        ...prev,
        {
          cart_item_id: 'mob_' + Date.now() + '_' + Math.random(),
          product_id: product.id,
          tax_profile_id: product.tax_profile_id || null,
          name: product.name,
          size_label: product.size_label,
          barcode: product.barcode,
          unit_price: unitPrice,
          quantity: 1,
          pack_multiplier: packMultiplier,
          pack_label: packLabel || resolvedPackSize?.pack_label,
          selected_pack_size_id: resolvedPackSize?.id,
          discount_amount: 0,
          container_type_id: product.container_type_id || null,
          container_capacity_liters: container?.capacity_liters ?? null,
          loan_container: Boolean(selectedCustomer && product.container_type_id)
        }
      ];
    });
  };

  const handleToggleContainerLoan = (cartItemId: string) => {
    setCart(prev =>
      prev.map(item =>
        item.cart_item_id === cartItemId
          ? { ...item, loan_container: !item.loan_container }
          : item
      )
    );
  };

  const handleUpdateUnitPrice = (cartItemId: string, newPrice: number) => {
    setCart(prev =>
      prev.map(item =>
        item.cart_item_id === cartItemId
          ? { ...item, unit_price: Math.max(0, roundMoney(newPrice)), price_overridden: true }
          : item
      )
    );
  };

  const handleUpdateItemDiscount = (cartItemId: string, amount: number) => {
    setCart(prev =>
      prev.map(item =>
        item.cart_item_id === cartItemId
          ? { ...item, discount_amount: Math.max(0, roundMoney(amount)) }
          : item
      )
    );
  };

  const handleUpdateQuantity = (cartItemId: string, newQty: number) => {
    if (newQty <= 0) {
      setCart(prev => prev.filter(i => i.cart_item_id !== cartItemId));
      return;
    }
    setCart(prev =>
      prev.map(i => (i.cart_item_id === cartItemId ? { ...i, quantity: newQty } : i))
    );
  };

  // Filter products for Register tab
  const filteredProducts = products.filter(p => {
    if (selectedCategory !== 'ALL') {
      const fam = families.find(f => f.id === p.family_id);
      if (fam?.category !== selectedCategory && p.category !== selectedCategory) {
        return false;
      }
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const rawQ = q.replace(/[-\s]/g, '');
      const matchName = p.name.toLowerCase().includes(q);
      const matchBarcode = p.barcode?.toLowerCase().includes(q);
      const matchIsbn = (p.isbn && (p.isbn.toLowerCase().includes(q) || p.isbn.replace(/[-\s]/g, '').includes(rawQ)));
      const matchAuthor = p.author?.toLowerCase().includes(q);
      return matchName || matchBarcode || Boolean(matchIsbn) || Boolean(matchAuthor);
    }
    return true;
  });

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      const q = searchQuery.trim();
      if (!q) return;
      const rawQ = q.replace(/[-\s]/g, '').toLowerCase();

      let matchedProduct: Product | undefined;
      let matchedPackSize: PackSize | undefined;
      let packMultiplier = 1;
      let packLabel: string | undefined;

      for (const p of products) {
        const rawBarcode = p.barcode?.replace(/[-\s]/g, '').toLowerCase();
        const rawIsbn = p.isbn?.replace(/[-\s]/g, '').toLowerCase();
        if ((rawBarcode && rawBarcode === rawQ) || (rawIsbn && rawIsbn === rawQ)) {
          matchedProduct = p;
          break;
        }
        const ps = p.pack_sizes?.find(s => s.barcode && s.barcode.replace(/[-\s]/g, '').toLowerCase() === rawQ);
        if (ps) {
          matchedProduct = p;
          matchedPackSize = ps;
          packMultiplier = ps.multiplier;
          packLabel = ps.pack_label;
          break;
        }
      }

      if (matchedProduct) {
        playBeep();
        addProductToCart(matchedProduct, packMultiplier, packLabel, matchedPackSize);
        setSearchQuery('');
        setScanAlert({
          type: 'success',
          message: `Ajouté au panier : ${matchedProduct.name}${packLabel ? ` (${packLabel})` : ''}`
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
  const familyGroups = React.useMemo(() => {
    const map = new Map<string, {
      familyKey: string;
      familyName: string;
      category: string;
      matchedProducts: Product[];
    }>();

    for (const p of filteredProducts) {
      const key = p.family_id || p.id;
      const fam = p.family_id ? families.find(f => f.id === p.family_id) : null;
      const name = fam?.name || p.name;
      const cat = fam?.category || p.category || 'General';

      if (!map.has(key)) {
        map.set(key, {
          familyKey: key,
          familyName: name,
          category: cat,
          matchedProducts: []
        });
      }
      map.get(key)!.matchedProducts.push(p);
    }

    return Array.from(map.values()).map(group => {
      const allFamilyProducts = products.filter(p => (p.family_id ? p.family_id === group.familyKey : p.id === group.familyKey));
      const productsToShow = allFamilyProducts.length > 0 ? allFamilyProducts : group.matchedProducts;
      const prices = productsToShow.map(p => getProductPriceForCustomer(p, selectedCustomer));
      const minPrice = prices.length > 0 ? Math.min(...prices) : 0;
      const totalStock = productsToShow.reduce((sum, p) => sum + (p.stock_quantity || 0), 0);
      const hasLowStock = productsToShow.some(p => p.stock_quantity <= p.low_stock_threshold);

      return {
        familyKey: group.familyKey,
        familyName: group.familyName,
        category: group.category,
        minPrice,
        totalStock,
        hasLowStock,
        products: productsToShow
      };
    });
  }, [filteredProducts, families, products, selectedCustomer]);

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
        <div className="flex-1 flex flex-col overflow-hidden">
          {/* Top Filter Bar */}
          <div className="p-3 bg-surface-container border-b border-surface-container-highest/60 space-y-2">
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-on-surface-variant absolute left-3 top-2.5" />
                <input
                  type="text"
                  placeholder="Rechercher des produits..."
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  onKeyDown={handleSearchKeyDown}
                  data-scanner-input="true"
                  className="w-full pl-9 pr-3 py-1.5 text-xs border border-surface-container-highest/60 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none bg-surface-container-high text-on-surface"
                />
              </div>
              <button
                onClick={() => {
                  setCameraMode('REGISTER');
                  setIsCameraOpen(true);
                }}
                className="px-2.5 py-1.5 bg-surface-container-high hover:bg-surface-container-highest border border-surface-container-highest/60 rounded-xl flex items-center justify-center shrink-0 text-on-surface min-h-[44px] min-w-[44px]"
                title="Scanner code-barres caméra"
              >
                <Camera className="w-4 h-4" />
              </button>
              {isModuleEnabled('bookshop') && (
                <button
                  onClick={() => setIsQuickCopyOpen(true)}
                  className="px-2.5 py-1.5 bg-indigo-500/10 hover:bg-indigo-500/20 border border-indigo-500/20 text-indigo-400 rounded-xl flex items-center justify-center shrink-0 min-h-[44px] min-w-[44px]"
                  title="Photocopies & Tirages"
                >
                  <Copy className="w-4 h-4" />
                </button>
              )}
              <button
                onClick={() => setIsSchoolBundleOpen(true)}
                className="px-2.5 py-1.5 bg-surface-container hover:bg-surface-container-high border border-surface-container-highest/60 text-primary rounded-xl flex items-center justify-center shrink-0 min-h-[44px] min-w-[44px]"
                title="Packs & Lots Promotionnels"
              >
                <Package className="w-4 h-4" />
              </button>
              <button
                onClick={() => setIsQuickAddOpen(true)}
                className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-white rounded-xl flex items-center justify-center shrink-0 min-h-[44px] min-w-[44px]"
                title="Quick-add uncataloged product"
              >
                <Tag className="w-4 h-4 text-emerald-400" />
              </button>
              <button
                onClick={() => setIsRefundOpen(true)}
                className="px-2.5 py-1.5 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 text-rose-400 rounded-xl flex items-center justify-center shrink-0 min-h-[44px] min-w-[44px]"
                title="Remboursement / Retour"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            </div>

            {/* Customer Selector & Quick Add Customer Row */}
            <div className="flex items-center gap-2">
              <div className="flex-1 relative">
                <select
                  value={selectedCustomer?.id || ''}
                  onChange={e => {
                    const c = customers.find(c => c.id === e.target.value) || null;
                    setSelectedCustomer(c);
                  }}
                  className="w-full text-xs font-semibold px-2.5 py-1.5 border border-surface-container-highest/60 rounded-xl bg-surface-container-high text-on-surface focus:ring-2 focus:ring-emerald-500 focus:outline-none truncate"
                >
                  <option value="">Client : Passager (Comptant)</option>
                  {customers.map(c => (
                    <option key={c.id} value={c.id}>
                      {c.name} {c.total_debt && c.total_debt > 0 ? `(Dette: ${c.total_debt.toFixed(1)} DT)` : ''} [{c.type}]
                    </option>
                  ))}
                </select>
              </div>
              <button
                onClick={() => setIsCreateCustomerOpen(true)}
                className="px-2.5 py-1.5 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-400 rounded-xl text-xs font-bold flex items-center gap-1 shrink-0 transition-colors"
                title="Créer un nouveau client"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>+ Client</span>
              </button>
            </div>

            {/* Category Pills */}
            <div className="flex gap-1.5 overflow-x-auto pb-1 scrollbar-none text-xs">
              {categories.map(cat => (
                <button
                  key={cat}
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-3 py-1 rounded-lg font-semibold whitespace-nowrap text-xs transition-colors ${
                    selectedCategory === cat
                      ? 'bg-primary text-on-primary shadow-sm'
                      : 'bg-surface-container-high text-on-surface-variant'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {/* Product Grid Grouped by Family */}
          <div
            className="flex-1 p-3 overflow-y-auto grid grid-cols-2 gap-2 content-start"
            style={{ paddingBottom: 'calc(var(--nav-h) + var(--sab) + 80px)' }}
          >
            {familyGroups.map(group => (
              <div
                key={group.familyKey}
                onClick={() => handleFamilyTileClick(group)}
                className="bg-surface-container p-3 rounded-xl border border-surface-container-highest/60 flex flex-col justify-between shadow-sm active:bg-surface-container-high transition-colors cursor-pointer"
              >
                <div>
                  <div className="flex items-center justify-end gap-1 mb-1 min-h-[20px]">
                    {group.products.length > 1 ? (
                      <span className="text-pos-badge font-extrabold bg-emerald-500/10 text-emerald-400 px-1.5 py-0.5 rounded border border-emerald-500/20">
                        {group.products.length} tailles
                      </span>
                    ) : (
                      group.products[0]?.size_label && (
                        <span className="text-pos-badge font-bold bg-surface-container-high text-on-surface-variant px-1.5 py-0.5 rounded">
                          {group.products[0].size_label}
                        </span>
                      )
                    )}
                  </div>
                  <h3 className="text-sm font-bold text-on-surface line-clamp-2">
                    {group.familyName}
                  </h3>
                </div>

                <div className="mt-2.5 pt-2 border-t border-surface-container-highest/60 flex items-center justify-between">
                  <span className="text-pos-price font-bold text-emerald-400 font-mono">
                    {group.products.length > 1 ? `dès ${formatMoney(group.minPrice)}` : formatMoney(group.minPrice)}
                  </span>
                  <span
                    className={`text-pos-badge font-bold px-1.5 py-0.5 rounded flex items-center gap-0.5 ${
                      group.hasLowStock
                        ? 'bg-amber-500/20 text-amber-300'
                        : 'bg-surface-container-high text-on-surface-variant'
                    }`}
                  >
                    {group.hasLowStock && <AlertTriangle className="w-2.5 h-2.5" />}
                    {group.totalStock}
                  </span>
                </div>
              </div>
            ))}

            {familyGroups.length === 0 && (
              <div className="col-span-full py-16 text-center text-slate-600 text-xs">
                Aucun produit trouvé.
              </div>
            )}
          </div>

          {/* Floating Camera Barcode Scan FAB */}
          <button
            onClick={() => {
              setCameraMode('REGISTER');
              setIsCameraOpen(true);
            }}
            className="absolute right-4 z-20 bg-emerald-700 hover:bg-emerald-800 active:scale-95 text-white p-3.5 rounded-full shadow-2xl flex items-center justify-center transition-all border-2 border-white"
            style={{
              bottom: cart.length > 0
                ? 'calc(var(--nav-h) + var(--sab) + 76px)'
                : 'calc(var(--nav-h) + var(--sab) + 8px)'
            }}
            title="Scanner code-barres caméra"
          >
            <Camera className="w-5 h-5" />
          </button>

          {/* Sticky Bottom Cart Pill (Tap to open full sheet) */}
          {cart.length > 0 && (
            <div
              onClick={() => setIsCartDrawerOpen(true)}
              className="absolute inset-x-3 min-h-[60px] bg-slate-900 text-white p-3.5 rounded-2xl shadow-xl flex items-center justify-between cursor-pointer active:scale-[0.99] transition-transform z-20"
              style={{
                bottom: 'calc(var(--nav-h) + var(--sab) + 8px)'
              }}
            >
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-emerald-700 flex items-center justify-center font-bold text-xs">
                  {totals.totalPieces}
                </div>
                <div>
                  <span className="text-xs font-bold block">
                    {totals.itemCount} article(s) au panier
                  </span>
                  <span className="text-xs text-slate-400">Appuyer pour voir & encaisser</span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-base font-black text-emerald-400 font-mono">
                  {formatMoney(totals.totalTTC)}
                </span>
                <ChevronUp className="w-5 h-5 text-slate-400" />
              </div>
            </div>
          )}

          {cart.length === 0 && heldCartCount > 0 && (
            <div
              onClick={() => setIsHeldCartsModalOpen(true)}
              className="absolute inset-x-3 min-h-[60px] bg-amber-500 hover:bg-amber-600 text-slate-950 p-3.5 rounded-2xl shadow-xl flex items-center justify-between cursor-pointer active:scale-[0.99] transition-transform z-20 font-bold"
              style={{
                bottom: 'calc(var(--nav-h) + var(--sab) + 8px)'
              }}
            >
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-amber-900 text-white flex items-center justify-center font-bold text-xs">
                  {heldCartCount}
                </div>
                <div>
                  <span className="text-xs font-bold block">
                    {heldCartCount} panier(s) en attente
                  </span>
                  <span className="text-xs text-amber-950/80">Appuyer pour reprendre un panier</span>
                </div>
              </div>
              <Clock className="w-5 h-5 text-slate-950" />
            </div>
          )}
        </div>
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
      {isCartDrawerOpen && (
        <div className="fixed inset-0 z-40 bg-background/80 backdrop-blur-md flex flex-col justify-end">
          <div className="bg-surface-container border-t border-surface-container-highest/60 rounded-t-3xl shadow-2xl max-h-[92dvh] flex flex-col overflow-hidden animate-in slide-in-from-bottom duration-200 text-on-surface">
            {/* Drawer Header */}
            <div className="px-4 py-2.5 bg-surface-container-low text-on-surface flex items-center justify-between shrink-0 border-b border-surface-container-highest/60">
              <div>
                <h3 className="font-headline font-bold text-sm text-on-surface">Panier d'achat ({totals.itemCount} articles)</h3>
                <p className="text-[11px] text-on-surface-variant">
                  {selectedCustomer ? selectedCustomer.name : 'Client Passager'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {cart.length > 0 && (
                  <button
                    type="button"
                    onClick={handleHoldCart}
                    className="min-h-[44px] text-xs font-bold text-tertiary bg-tertiary/15 hover:bg-tertiary/25 border border-tertiary/30 px-2.5 py-1 rounded-xl flex items-center gap-1 transition-colors"
                    title="Mettre en attente"
                  >
                    <PauseCircle className="w-4 h-4 text-tertiary" />
                    <span>Attente</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsHeldCartsModalOpen(true)}
                  className={`min-h-[44px] text-xs font-bold px-2.5 py-1 rounded-xl flex items-center gap-1 transition-colors border ${
                    heldCartCount > 0
                      ? 'bg-primary text-slate-950 border-primary font-extrabold shadow-[0_0_12px_rgba(78,222,163,0.25)]'
                      : 'bg-surface-container-high text-on-surface-variant border-surface-container-highest hover:text-on-surface'
                  }`}
                  title="Paniers en attente"
                >
                  <Clock className="w-4 h-4" />
                  <span>({heldCartCount})</span>
                </button>
                <button
                  onClick={() => setIsCartDrawerOpen(false)}
                  aria-label="Fermer"
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center text-slate-300 hover:text-white rounded-lg hover:bg-surface-container-high transition-colors"
                  title="Fermer le panier"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {priceWarning && (
              <div className="mx-3 my-1.5 p-2 bg-tertiary/15 border border-tertiary/30 rounded-xl flex items-center justify-between gap-2 text-xs text-tertiary font-semibold shadow-xs shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <AlertCircle className="w-4 h-4 text-tertiary shrink-0" />
                  <span className="truncate">{priceWarning}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setPriceWarning(null)}
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center hover:bg-tertiary/20 rounded text-tertiary"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Cart Items List */}
            <div className="p-2 flex-1 min-h-0 overflow-y-auto divide-y divide-surface-container-highest/40">
              {cart.map(item => (
                <div key={item.cart_item_id} className="cart-row py-1.5 space-y-1">
                  {/* Line 1: Name + inline size/pack/loan/discount badges */}
                  <div className="flex items-start justify-between gap-1.5">
                    <h4 className="text-pos-name font-bold text-on-surface line-clamp-2 leading-snug flex-1" title={item.name}>
                      {item.name}
                      {item.size_label && (
                        <span className="inline-block text-pos-badge font-bold bg-surface-container-high text-on-surface-variant px-1.5 py-0.5 rounded ml-1.5 align-middle shrink-0 border border-surface-container-highest/60">
                          {item.size_label}
                        </span>
                      )}
                      {item.pack_multiplier > 1 && (
                        <span className="inline-block text-pos-badge font-bold bg-secondary/15 text-secondary border border-secondary/30 px-1.5 py-0.5 rounded ml-1.5 align-middle shrink-0">
                          {item.pack_label || `x${item.pack_multiplier}`}
                        </span>
                      )}
                      {item.container_type_id && item.loan_container && (
                        <span className="inline-block text-pos-badge font-bold bg-tertiary/15 text-tertiary border border-tertiary/30 px-1.5 py-0.5 rounded ml-1.5 align-middle shrink-0" title="Consigne prêtée">
                          Consigne
                        </span>
                      )}
                      {(item.discount_amount || 0) > 0 && (
                        <span className="inline-block text-pos-badge font-bold bg-error-container/20 text-[#ffb4ab] border border-error/30 px-1.5 py-0.5 rounded font-mono ml-1.5 align-middle shrink-0" title={`Remise: -${formatMoney(item.discount_amount)}`}>
                          -{formatMoney(item.discount_amount)}
                        </span>
                      )}
                    </h4>
                    {(() => {
                      if (!item.product_id) return null;
                      const prod = products.find(p => p.id === item.product_id);
                      if (!prod) return null;
                      const totalUnitsOrdered = item.quantity * (item.pack_multiplier || 1);
                      if (prod.stock_quantity <= 0) {
                        return (
                          <span className="text-pos-badge font-bold text-error bg-error-container/20 border border-error/30 px-1.5 py-0.5 rounded shrink-0" title="Rupture de stock en magasin">
                            Rupture
                          </span>
                        );
                      }
                      if (totalUnitsOrdered > prod.stock_quantity) {
                        return (
                          <span className="text-pos-badge font-bold text-tertiary bg-tertiary/15 border border-tertiary/30 px-1.5 py-0.5 rounded shrink-0" title="Quantité supérieure au stock disponible">
                            Dispo: {prod.stock_quantity}
                          </span>
                        );
                      }
                      return null;
                    })()}
                  </div>

                  {/* Line 2: Stepper, unit price, line total, options "...", delete */}
                  <div className="flex items-center justify-between gap-2">
                    {/* Stepper with min 44x44 targets */}
                    <div className="flex items-center border border-surface-container-highest rounded-xl overflow-hidden bg-surface-container-lowest shrink-0">
                      <button
                        type="button"
                        onClick={() => handleUpdateQuantity(item.cart_item_id, Math.max(0, item.quantity - 1))}
                        className="min-w-[44px] min-h-[44px] w-11 h-11 flex items-center justify-center hover:bg-surface-container-high text-on-surface font-bold text-lg select-none transition-colors"
                      >
                        -
                      </button>
                      <BufferedNumberInput
                        step="0.001"
                        min={0.001}
                        disallowZero={true}
                        value={item.quantity}
                        onCommit={val => handleUpdateQuantity(item.cart_item_id, val)}
                        title="Modifier la quantité"
                        className="w-12 qty-input text-center text-pos-qty font-bold font-mono bg-surface-container-low border-x border-surface-container-highest min-h-[44px] py-1 text-on-surface focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => handleUpdateQuantity(item.cart_item_id, item.quantity + 1)}
                        className="min-w-[44px] min-h-[44px] w-11 h-11 flex items-center justify-center hover:bg-surface-container-high text-on-surface font-bold text-lg select-none transition-colors"
                      >
                        +
                      </button>
                    </div>

                    {/* Unit price & line total (both 16px mono) */}
                    <div className="flex flex-col items-end min-w-[65px] shrink-0 leading-tight">
                      {(item.discount_amount || 0) > 0 && (
                        <span className="text-pos-badge line-through text-on-surface-variant font-mono">
                          {formatMoney(item.unit_price * item.quantity)}
                        </span>
                      )}
                      <span className="cart-line-total text-pos-price font-bold text-primary font-mono">
                        {formatMoney(Math.max(0, (item.unit_price * item.quantity) - (item.discount_amount || 0)))}
                      </span>
                      <span className="cart-unit-price text-pos-price font-medium text-on-surface-variant font-mono" title="Prix unitaire">
                        {formatMoney(item.unit_price)}
                      </span>
                    </div>

                    {/* Action buttons: Options "..." and Delete (Trash2) */}
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setEditingOptionsItemId(editingOptionsItemId === item.cart_item_id ? null : item.cart_item_id)
                        }
                        className={`min-w-[44px] min-h-[44px] w-11 h-11 flex items-center justify-center rounded-xl border transition-colors ${
                          editingOptionsItemId === item.cart_item_id
                            ? 'bg-surface-container-highest text-on-surface border-surface-container-highest'
                            : 'text-on-surface-variant hover:text-on-surface bg-surface-container-high hover:bg-surface-container-highest border-surface-container-highest/60'
                        }`}
                        title="Options article (consigne, remise, prix unitaire)"
                      >
                        <MoreHorizontal className="w-5 h-5" />
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setCart(prev => prev.filter(i => i.cart_item_id !== item.cart_item_id))
                        }
                        className="min-w-[44px] min-h-[44px] w-11 h-11 flex items-center justify-center text-on-surface-variant/60 hover:text-error rounded-xl hover:bg-error-container/20 transition-colors"
                        title="Supprimer la ligne"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Expanded Options Menu (behind "...") */}
                  {editingOptionsItemId === item.cart_item_id && (
                    <div className="mt-1 p-2.5 bg-surface-container-low rounded-xl border border-surface-container-highest/60 space-y-2 text-xs text-on-surface">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        {item.container_type_id && (
                          <button
                            type="button"
                            onClick={() => handleToggleContainerLoan(item.cart_item_id)}
                            className={`min-h-[44px] px-3 py-1.5 rounded-xl flex items-center gap-1.5 transition-colors border text-xs font-bold ${
                              item.loan_container
                                ? 'bg-tertiary/20 text-tertiary border-tertiary/40 shadow-xs'
                                : 'bg-surface-container-high text-on-surface border-surface-container-highest hover:bg-surface-container-highest'
                            }`}
                            title={item.loan_container ? "Consigne prêtée (enregistrée au compte client)" : "Emballage client (pas de prêt consigne)"}
                          >
                            <Box className="w-4 h-4 text-tertiary" />
                            <span>
                              {item.loan_container
                                ? `Prêt consigne (${calculateContainersNeeded(item.quantity, item.pack_multiplier, item.size_label, item.container_capacity_liters, item.name)} pcs)`
                                : 'Emballage client'}
                            </span>
                          </button>
                        )}

                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-bold text-on-surface-variant">Remise (DT):</span>
                          <NumericInput
                            step="0.1"
                            min={0}
                            hideZero
                            value={item.discount_amount || 0}
                            onValueChange={n => handleUpdateItemDiscount(item.cart_item_id, n)}
                            placeholder="0.000"
                            className="w-20 px-2 py-1 text-xs font-mono font-bold border border-surface-container-highest rounded-lg focus:outline-none focus:border-primary bg-surface-container-lowest text-on-surface"
                          />
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-surface-container-highest/60 flex-wrap">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-bold text-on-surface-variant">P.U (DT):</span>
                          <BufferedNumberInput
                            step="0.001"
                            min={0}
                            displayDecimals={3}
                            value={item.unit_price}
                            onCommit={val => handleUpdateUnitPrice(item.cart_item_id, val)}
                            className="w-24 px-2 py-1 text-xs font-mono font-bold text-primary bg-surface-container-lowest border border-surface-container-highest rounded-lg focus:border-primary focus:outline-none"
                            title="Modifier le prix unitaire"
                          />
                        </div>

                        {(() => {
                          const prod = products.find(p => p.id === item.product_id);
                          if (!prod?.pack_sizes || prod.pack_sizes.length === 0) return null;
                          return (
                            <select
                              value={item.selected_pack_size_id || 'base'}
                              onChange={e => {
                                const selectedId = e.target.value;
                                if (selectedId === 'base') {
                                  const unitPrice = getProductPackPrice(prod, selectedCustomer, null, 1);
                                  setCart(prev => prev.map(i => i.cart_item_id === item.cart_item_id ? {
                                    ...i,
                                    pack_multiplier: 1,
                                    selected_pack_size_id: undefined,
                                    pack_label: undefined,
                                    unit_price: unitPrice
                                  } : i));
                                } else {
                                  const ps = prod.pack_sizes?.find(s => s.id === selectedId);
                                  if (ps) {
                                    const unitPrice = getProductPackPrice(prod, selectedCustomer, ps, ps.multiplier);
                                    setCart(prev => prev.map(i => i.cart_item_id === item.cart_item_id ? {
                                      ...i,
                                      pack_multiplier: ps.multiplier,
                                      selected_pack_size_id: ps.id,
                                      pack_label: ps.pack_label,
                                      unit_price: unitPrice
                                    } : i));
                                  }
                                }
                              }}
                              className="text-xs font-bold text-secondary bg-secondary/15 border border-secondary/30 rounded-lg px-2 py-1 outline-none cursor-pointer"
                            >
                              <option value="base" className="bg-surface-container text-on-surface">Unité (1 pc)</option>
                              {prod.pack_sizes.map(ps => (
                                <option key={ps.id} value={ps.id} className="bg-surface-container text-on-surface">
                                  {ps.pack_label || `Pack x${ps.multiplier}`}
                                </option>
                              ))}
                            </select>
                          );
                        })()}
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* Drawer Footer & Checkout */}
            <div className="p-3 bg-surface-container-low border-t border-surface-container-highest/60 shrink-0 space-y-2">
              {/* Sale Discount & Subtotals Line */}
              <div className="flex items-center justify-between gap-2 text-xs text-on-surface-variant flex-wrap">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="font-semibold text-on-surface">Articles ({totals.itemCount} / {totals.totalPieces} pcs):</span>
                  <span className="font-mono text-on-surface">{formatMoney(totals.rawTotalTTC)}</span>
                  {totals.totalDiscount > 0 && (
                    <>
                      <span className="text-on-surface-variant">|</span>
                      <span className="text-error font-semibold font-mono">-{formatMoney(totals.totalDiscount)}</span>
                    </>
                  )}
                </div>

                {/* Sale Discount Input */}
                <div className="flex items-center gap-1 shrink-0">
                  <Tag className="w-3.5 h-3.5 text-primary" />
                  <NumericInput
                    step="0.5"
                    min={0}
                    hideZero
                    value={saleDiscount}
                    onValueChange={setSaleDiscount}
                    placeholder="Remise DT"
                    className="w-20 px-1.5 py-0.5 text-xs text-right font-mono font-bold border border-surface-container-highest rounded focus:outline-none focus:border-primary bg-surface-container-lowest text-on-surface"
                    title="Remise globale en Dinars"
                  />
                </div>
              </div>

              {/* Closed Register Notice */}
              {!activeSession && (
                <div className="p-2 bg-tertiary/15 border border-tertiary/30 rounded-xl flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-1.5 text-tertiary font-semibold">
                    <AlertCircle className="w-4 h-4 text-tertiary shrink-0" />
                    <span>Caisse fermée — Session requise</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setIsCartDrawerOpen(false);
                      if (onOpenSessionModal) onOpenSessionModal();
                    }}
                    className="bg-primary hover:opacity-90 text-slate-950 font-bold px-2.5 py-1 rounded-lg text-xs transition-colors shadow-xs"
                  >
                    Ouvrir
                  </button>
                </div>
              )}

              {/* Compact Two-Row: TOTAL TTC Left, Encaisser Button Right */}
              <div className="flex items-center justify-between gap-3 pt-1 border-t border-surface-container-highest/60">
                <div className="flex flex-col">
                  <span className="text-xs font-extrabold text-on-surface-variant uppercase tracking-wider">TOTAL TTC</span>
                  <span className="cart-grand-total text-pos-total font-mono tabular-nums text-primary font-black leading-none">
                    {formatMoney(totals.totalTTC)}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    if (!activeSession || activeSession.status !== 'OPEN') {
                      setIsCartDrawerOpen(false);
                      if (onOpenSessionModal) onOpenSessionModal();
                      return;
                    }
                    setIsCartDrawerOpen(false);
                    setIsCheckoutOpen(true);
                  }}
                  className={`flex-1 min-h-[52px] py-2.5 px-4 text-slate-950 font-headline font-black rounded-2xl text-lg shadow-lg flex items-center justify-center transition-all btn-tactile ${
                    !activeSession
                      ? 'bg-tertiary hover:opacity-90'
                      : 'bg-primary hover:opacity-90 shadow-[0_0_20px_rgba(78,222,163,0.3)]'
                  }`}
                >
                  {!activeSession ? 'Ouvrir la caisse' : 'Encaisser'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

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
          const payload = {
            customer_id: selectedCustomer?.id || null,
            items: cart.map(item => ({
              product_id: item.product_id || null,
              pack_size_id: item.selected_pack_size_id || null,
              description: item.name,
              quantity: item.quantity,
              unit_price: item.unit_price,
              pack_multiplier: item.pack_multiplier || 1,
              discount_amount: item.discount_amount || 0,
              container_type_id: item.container_type_id || null,
              container_capacity_liters: item.container_capacity_liters || null,
              loan_container: Boolean(item.loan_container)
            })),
            total_discount: tender.total_discount !== undefined ? tender.total_discount : saleDiscount,
            subtotal_ht: totals.subtotalHT,
            tva_rate: totals.tvaRate,
            tva_amount: totals.tvaAmount,
            tax_breakdown: totals.taxBreakdown,
            total_ttc: totals.totalTTC,
            cash_paid: tender.cash_paid,
            cash_tendered: tender.cash_tendered !== undefined ? tender.cash_tendered : tender.cash_paid,
            wallet_paid: tender.wallet_paid,
            credit_amount: tender.credit_amount,
            check_paid: tender.check_paid || 0,
            card_paid: tender.card_paid || 0,
            traite_paid: tender.traite_paid || 0,
            transfer_paid: tender.transfer_paid || 0,
            check_number: tender.check_number || null,
            check_bank: tender.check_bank || null,
            check_due_date: tender.check_due_date || null,
            traite_number: tender.traite_number || null,
            traite_bank: tender.traite_bank || null,
            traite_due_date: tender.traite_due_date || null,
            transfer_reference: tender.transfer_reference || null,
            transfer_bank: tender.transfer_bank || null,
            card_reference: tender.card_reference || null
          };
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

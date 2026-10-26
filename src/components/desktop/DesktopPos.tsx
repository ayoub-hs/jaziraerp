import React, { useState, useEffect, useRef } from 'react';
import { 
  Search, 
  Plus, 
  Trash2, 
  AlertTriangle, 
  Tag, 
  Layers, 
  RotateCcw, 
  User, 
  UserPlus,
  Wallet, 
  CreditCard, 
  Check, 
  Barcode as BarcodeIcon,
  ChevronRight,
  Package,
  Camera,
  Box,
  AlertCircle,
  CheckCircle2,
  X,
  Clock,
  PauseCircle,
  HelpCircle,
  Copy,
  BookOpen
} from 'lucide-react';
import type { 
  Product, 
  ProductFamily, 
  Customer, 
  ContainerType,
  CartItem, 
  RegisterSession,
  PackSize
} from '../../types/index.js';
import { calculateCartTotals, getProductPriceForCustomer, getProductPackPrice, calculateContainersNeeded, recalculateCartForCustomer, getPriceSourceLabel } from '../../utils/cart.js';
import { formatMoney, roundMoney } from '../../utils/formatters.js';
import { playBeep, playErrorBeep, vibrateError } from '../../utils/audio.js';
import { QuickAddModal } from '../shared/QuickAddModal.js';
import { QuickCopyModal } from '../shared/QuickCopyModal.js';
import { SchoolBundleModal } from '../shared/SchoolBundleModal.js';
import { FamilySizesModal } from '../shared/FamilySizesModal.js';
import { CheckoutModal } from '../shared/CheckoutModal.js';
import { RefundModal } from '../shared/RefundModal.js';
import { CameraScannerModal } from '../shared/CameraScannerModal.js';
import { ContainerTransactionModal } from '../backoffice/ContainerTransactionModal.js';
import { HeldCartsModal } from '../shared/HeldCartsModal.js';
import { QuickPriceLookupModal } from '../shared/QuickPriceLookupModal.js';
import { heldCartsService, type HeldCart, type PriceDiscrepancy } from '../../services/heldCartsService.js';

import { scannerService } from '../../services/hardware/scanner.js';
import { BufferedNumberInput } from '../shared/BufferedNumberInput.js';
import { CreateCustomerModal } from '../backoffice/CreateCustomerModal.js';

interface DesktopPosProps {
  products: Product[];
  families: ProductFamily[];
  customers: Customer[];
  containerTypes?: ContainerType[];
  activeSession: RegisterSession | null;
  onOpenSessionModal?: () => void;
  onRefreshData: () => void;
  onPopDrawer: () => void;
  onProcessSale: (saleData: any) => Promise<{ sale_id: string; receipt_number: string } | null>;
  onPrintReceipt: (saleId: string) => void;
  onPrintInvoice: (saleId: string) => void;
  onPrintDeliveryNote?: (saleId: string) => void;
}

export const DesktopPos: React.FC<DesktopPosProps> = ({
  products,
  families,
  customers,
  containerTypes = [],
  activeSession,
  onOpenSessionModal,
  onRefreshData,
  onPopDrawer,
  onProcessSale,
  onPrintReceipt,
  onPrintInvoice,
  onPrintDeliveryNote
}) => {
  // Cart state
  const [cart, setCart] = useState<CartItem[]>([]);
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [saleDiscount, setSaleDiscount] = useState<number>(0);
  const [editingOptionsItemId, setEditingOptionsItemId] = useState<string | null>(null);

  // Search & Filter
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');

  // Modals
  const [isQuickAddOpen, setIsQuickAddOpen] = useState(false);
  const [isQuickCopyOpen, setIsQuickCopyOpen] = useState(false);
  const [isSchoolBundleOpen, setIsSchoolBundleOpen] = useState(false);
  const [isPriceLookupOpen, setIsPriceLookupOpen] = useState(false);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [isRefundOpen, setIsRefundOpen] = useState(false);
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [isContainerTxOpen, setIsContainerTxOpen] = useState(false);
  const [familyModalData, setFamilyModalData] = useState<{
    isOpen: boolean;
    familyName: string;
    products: Product[];
  }>({ isOpen: false, familyName: '', products: [] });
  const [scanAlert, setScanAlert] = useState<{ type: 'error' | 'success'; message: string; barcode?: string } | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Customer Search & Quick Create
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
      setCart([]);
      setSelectedCustomer(null);
      setSaleDiscount(0);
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
  };
  const [customerSearchTerm, setCustomerSearchTerm] = useState('');
  const [isCustomerDropdownOpen, setIsCustomerDropdownOpen] = useState(false);
  const customerDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (customerDropdownRef.current && !customerDropdownRef.current.contains(event.target as Node)) {
        setIsCustomerDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const filteredCustomers = customers.filter(c => {
    if (!customerSearchTerm.trim()) return true;
    const term = customerSearchTerm.toLowerCase();
    return (
      c.name.toLowerCase().includes(term) ||
      (c.phone && c.phone.toLowerCase().includes(term)) ||
      c.type.toLowerCase().includes(term)
    );
  });

  useEffect(() => {
    if (scanAlert) {
      const timer = setTimeout(() => setScanAlert(null), 4000);
      return () => clearTimeout(timer);
    }
  }, [scanAlert]);

  // Global POS Hotkeys (F1: Search, F2: Quick Add, F3: Price Lookup, F4: Refund, Space / F9: Checkout)
  useEffect(() => {
    const handlePosHotkeys = (e: KeyboardEvent) => {
      if (
        isCheckoutOpen ||
        isRefundOpen ||
        isQuickAddOpen ||
        isPriceLookupOpen ||
        isCameraOpen ||
        isContainerTxOpen ||
        familyModalData.isOpen ||
        isHeldCartsModalOpen ||
        isCreateCustomerOpen
      ) {
        return;
      }

      const activeEl = document.activeElement;
      const isInput = activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'SELECT');

      if (e.key === 'F1') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      } else if (e.key === 'F2') {
        e.preventDefault();
        setIsQuickAddOpen(true);
      } else if (e.key === 'F3' || ((e.ctrlKey || e.metaKey) && (e.key === 'l' || e.key === 'L'))) {
        e.preventDefault();
        setIsPriceLookupOpen(true);
      } else if (e.key === 'F4') {
        e.preventDefault();
        setIsRefundOpen(true);
      } else if (e.key === 'F6') {
        e.preventDefault();
        setIsQuickCopyOpen(true);
      } else if (e.key === 'F7') {
        e.preventDefault();
        setIsSchoolBundleOpen(true);
      } else if ((e.key === 'F9' || (e.key === ' ' && !isInput)) && cart.length > 0) {
        e.preventDefault();
        setIsCheckoutOpen(true);
      } else if (e.key === '/' && !isInput) {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };

    window.addEventListener('keydown', handlePosHotkeys);
    return () => window.removeEventListener('keydown', handlePosHotkeys);
  }, [
    cart.length,
    isCheckoutOpen,
    isRefundOpen,
    isQuickAddOpen,
    isQuickCopyOpen,
    isSchoolBundleOpen,
    isPriceLookupOpen,
    isCameraOpen,
    isContainerTxOpen,
    familyModalData.isOpen,
    isHeldCartsModalOpen,
    isCreateCustomerOpen
  ]);

  // Extract unique categories
  const categories = ['ALL', ...Array.from(new Set(families.map(f => f.category || 'Other')))];

  // Totals taking into account line discounts and global sale discount
  const totals = calculateCartTotals(cart, saleDiscount);

  // Global Keyboard Wedge Scanner Listener
  useEffect(() => {
    scannerService.start();
    const unsubscribe = scannerService.onScan((scannedCode) => {
      handleBarcodeScanned(scannedCode);
    });
    return () => {
      unsubscribe();
    };
  }, [products, selectedCustomer]);

  const handleBarcodeScanned = (scannedCode: string) => {
    const cleanCode = scannedCode.trim();
    if (!cleanCode) return;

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
        message: `Ajouté au panier : ${matchedProduct.name}${packLabel ? ` (${packLabel})` : ''}`
      });
    } else {
      playErrorBeep();
      vibrateError();
      setScanAlert({
        type: 'error',
        barcode: cleanCode,
        message: `Code-barres introuvable : "${cleanCode}"`
      });
    }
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
      const existingIdx = prev.findIndex(
        i =>
          i.product_id === product.id &&
          i.pack_multiplier === packMultiplier &&
          i.selected_pack_size_id === resolvedPackSize?.id
      );
      if (existingIdx >= 0) {
        const updated = [...prev];
        updated[existingIdx] = {
          ...updated[existingIdx],
          quantity: updated[existingIdx].quantity + 1
        };
        return updated;
      } else {
        const container = containerTypes.find(c => c.id === product.container_type_id);
        const newItem: CartItem = {
          cart_item_id: 'cart_' + Date.now() + '_' + Math.random(),
          product_id: product.id,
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
        };
        return [...prev, newItem];
      }
    });
  };

  const handleClosePriceLookup = () => {
    setIsPriceLookupOpen(false);
    setTimeout(() => {
      searchInputRef.current?.focus();
    }, 50);
  };

  const handleAddToCartFromLookup = (
    product: Product,
    multiplier = 1,
    label?: string,
    packSize?: PackSize | null
  ) => {
    addProductToCart(product, multiplier, label, packSize);
    handleClosePriceLookup();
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
      handleRemoveItem(cartItemId);
      return;
    }
    setCart(prev =>
      prev.map(i => (i.cart_item_id === cartItemId ? { ...i, quantity: newQty } : i))
    );
  };

  const handleRemoveItem = (cartItemId: string) => {
    setCart(prev => prev.filter(i => i.cart_item_id !== cartItemId));
  };

  const handleClearCart = () => {
    if (cart.length === 0) return;
    if (window.confirm('Voulez-vous vraiment vider tout le panier ?')) {
      setCart([]);
      setSaleDiscount(0);
    }
  };

  // Recalculate customer tier prices on cart when customer changes
  useEffect(() => {
    setCart(prev => recalculateCartForCustomer(prev, selectedCustomer, products));
  }, [selectedCustomer, products]);

  // Filter products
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

      // 1. Check exact barcode or ISBN match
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

      // 2. If filtered search has exactly 1 match, add to cart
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
      // Find all sizes in catalog for this family so modal lists all available sizes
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
    if (group.products.length === 1 && (!group.products[0].pack_sizes || group.products[0].pack_sizes.length === 0)) {
      addProductToCart(group.products[0]);
      return;
    }
    setFamilyModalData({
      isOpen: true,
      familyName: group.familyName,
      products: group.products
    });
  };

  return (
    <div className="flex-1 min-h-0 flex overflow-hidden bg-slate-100 relative">
      {/* Barcode Scan Notification Alert */}
      {scanAlert && (
        <div
          className={`fixed top-14 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 px-5 py-3 rounded-2xl shadow-2xl border text-xs sm:text-sm font-bold animate-in fade-in slide-in-from-top-3 duration-200 ${
            scanAlert.type === 'error'
              ? 'bg-rose-600 text-white border-rose-400'
              : 'bg-emerald-700 text-white border-emerald-500'
          }`}
        >
          {scanAlert.type === 'error' ? (
            <AlertCircle className="w-5 h-5 flex-shrink-0 text-white animate-pulse" />
          ) : (
            <CheckCircle2 className="w-5 h-5 flex-shrink-0 text-white" />
          )}
          <div className="flex flex-col">
            <span>{scanAlert.message}</span>
            {scanAlert.barcode && (
              <span className="text-xs font-mono opacity-90">Produit introuvable dans le catalogue</span>
            )}
          </div>
          <button
            onClick={() => setScanAlert(null)}
            className="ml-3 p-1 rounded-lg hover:bg-black/20 text-white transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* LEFT COLUMN: Products Browser (60% width) */}
      <div className="w-7/12 flex flex-col border-r border-slate-200 bg-white overflow-hidden">
        {/* Top Filter Bar */}
        <div className="p-3 border-b border-slate-200 space-y-2 bg-slate-50/50">
          <div className="flex items-center gap-2">
            {/* Search Input */}
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                ref={searchInputRef}
                data-scanner-input="true"
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder="Rechercher des produits ou scanner code-barres... (F1 / /)"
                className="w-full pl-9 pr-3 py-1.5 text-xs sm:text-sm border border-slate-300 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              />
            </div>

            {/* Camera Scan Button */}
            <button
              onClick={() => setIsCameraOpen(true)}
              title="Scanner code-barres caméra"
              className="flex items-center gap-1 bg-white hover:bg-slate-50 text-slate-700 font-bold px-3 py-1.5 rounded-xl text-xs border border-slate-300 transition-colors shrink-0"
            >
              <Camera className="w-3.5 h-3.5 text-slate-600" />
              Scanner
            </button>

            {/* Quick Price/Stock Lookup Button */}
            <button
              onClick={() => setIsPriceLookupOpen(true)}
              title="Vérifier prix et stock [F3 / Ctrl+L]"
              className="flex items-center gap-1 bg-cyan-50 hover:bg-cyan-100 text-cyan-800 font-bold px-3 py-1.5 rounded-xl text-xs border border-cyan-200 transition-colors shrink-0"
            >
              <HelpCircle className="w-3.5 h-3.5 text-cyan-700" />
              Vérif Prix [F3]
            </button>

            {/* Quick Photocopies / Print Button */}
            <button
              onClick={() => setIsQuickCopyOpen(true)}
              title="Photocopies & Tirages [F6]"
              className="flex items-center gap-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 font-bold px-3 py-1.5 rounded-xl text-xs border border-indigo-200 transition-colors shrink-0"
            >
              <Copy className="w-3.5 h-3.5 text-indigo-600" />
              Photocopies [F6]
            </button>

            {/* School Bundles Button */}
            <button
              onClick={() => setIsSchoolBundleOpen(true)}
              title="Packs & Fournitures Scolaires [F7]"
              className="flex items-center gap-1 bg-amber-50 hover:bg-amber-100 text-amber-800 font-bold px-3 py-1.5 rounded-xl text-xs border border-amber-200 transition-colors shrink-0"
            >
              <BookOpen className="w-3.5 h-3.5 text-amber-600" />
              Packs Scolaires [F7]
            </button>

            {/* Quick Add Button */}
            <button
              onClick={() => setIsQuickAddOpen(true)}
              className="flex items-center gap-1 bg-slate-800 hover:bg-slate-900 text-white font-bold px-3 py-1.5 rounded-xl text-xs transition-colors shrink-0"
            >
              <Tag className="w-3.5 h-3.5 text-emerald-400" />
              Ajout Rapide
            </button>

            {/* Returns / Refund Button */}
            <button
              onClick={() => setIsRefundOpen(true)}
              className="flex items-center gap-1 bg-amber-50 hover:bg-amber-100 text-amber-800 font-bold px-3 py-1.5 rounded-xl text-xs border border-amber-200 transition-colors shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Retours
            </button>
          </div>

          {/* Category Tabs */}
          <div className="flex gap-1.5 overflow-x-auto pb-0.5 scrollbar-none text-xs">
            {categories.map(cat => (
              <button
                key={cat}
                onClick={() => setSelectedCategory(cat)}
                className={`px-3 py-1 rounded-lg font-semibold whitespace-nowrap transition-colors ${
                  selectedCategory === cat
                    ? 'bg-emerald-700 text-white shadow-sm'
                    : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {/* Products Grid (Grouped by Family) */}
        <div className="flex-1 p-3 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 content-start">
          {familyGroups.map(group => {
            return (
              <div
                key={group.familyKey}
                onClick={() => handleFamilyTileClick(group)}
                className="bg-white border border-slate-200 hover:border-emerald-500 hover:shadow-md p-2.5 rounded-xl cursor-pointer flex flex-col justify-between transition-all group"
              >
                <div>
                  <div className="flex items-start justify-end gap-1 min-h-[20px]">
                    {group.products.length > 1 ? (
                      <span className="text-pos-badge font-extrabold bg-emerald-50 text-emerald-800 border border-emerald-200 px-1.5 py-0.5 rounded">
                        {group.products.length} tailles
                      </span>
                    ) : (
                      group.products[0]?.size_label && (
                        <span className="text-pos-badge font-extrabold bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded">
                          {group.products[0].size_label}
                        </span>
                      )
                    )}
                  </div>
                  <h3 className="text-sm font-bold text-slate-900 line-clamp-2 mt-1 group-hover:text-emerald-700 transition-colors">
                    {group.familyName}
                  </h3>
                </div>

                <div className="mt-3 pt-2 border-t border-slate-100 flex items-center justify-between">
                  <div>
                    <span className="text-pos-price font-bold text-emerald-700 font-mono">
                      {group.products.length > 1 ? `dès ${formatMoney(group.minPrice)}` : formatMoney(group.minPrice)}
                    </span>
                  </div>

                  <span
                    className={`text-pos-badge font-bold px-1.5 py-0.5 rounded flex items-center gap-0.5 ${
                      group.hasLowStock
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                    title="Stock total disponible"
                  >
                    {group.hasLowStock && <AlertTriangle className="w-2.5 h-2.5" />}
                    {group.totalStock}
                  </span>
                </div>
              </div>
            );
          })}

          {familyGroups.length === 0 && (
            <div className="col-span-full py-16 text-center text-slate-600 text-xs">
              Aucun produit correspondant trouvé.
            </div>
          )}
        </div>
      </div>

      {/* RIGHT COLUMN: Persistent Cart & Terminal (40% width) */}
      <div className="w-5/12 flex flex-col min-h-0 bg-white overflow-hidden shadow-lg border-l border-slate-200">
        {/* Customer Header Bar */}
        <div className="px-3 py-1 border-b border-slate-200 bg-slate-50/80 shrink-0">
          <div className="flex items-center justify-between gap-1.5">
            {selectedCustomer ? (
              <div className="flex items-center gap-1.5 min-w-0 flex-1 bg-white border border-emerald-300 rounded-lg px-2 py-0.5 shadow-xs">
                <span className="text-xs font-bold text-slate-900 truncate max-w-[120px]" title={selectedCustomer.name}>
                  {selectedCustomer.name}
                </span>
                <span className="text-xs font-bold bg-emerald-100 text-emerald-800 px-1 py-0.2 rounded shrink-0">
                  {selectedCustomer.type}
                </span>
                <span className="text-xs font-semibold text-purple-700 bg-purple-50 px-1 py-0.2 rounded shrink-0">
                  Solde: {formatMoney(selectedCustomer.wallet_balance)}
                </span>
                {(selectedCustomer.total_debt || 0) > 0 && (
                  <span className="text-xs font-bold text-amber-800 bg-amber-50 px-1 py-0.2 rounded shrink-0">
                    D: {formatMoney(selectedCustomer.total_debt)}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCustomer(null);
                    setCustomerSearchTerm('');
                  }}
                  className="text-slate-400 hover:text-rose-600 hover:bg-rose-50 p-0.5 rounded ml-auto transition-colors shrink-0"
                  title="Désélectionner le client (passer en Passager)"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <div className="relative flex-1 min-w-[160px]" ref={customerDropdownRef}>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Rechercher client (nom, tél...)"
                    value={customerSearchTerm}
                    onChange={e => {
                      setCustomerSearchTerm(e.target.value);
                      setIsCustomerDropdownOpen(true);
                    }}
                    onFocus={() => setIsCustomerDropdownOpen(true)}
                    className="w-full text-xs pl-8 pr-2.5 py-1 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:outline-none bg-white font-medium text-slate-800 placeholder-slate-400"
                  />
                </div>

                {isCustomerDropdownOpen && (
                  <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-slate-200 rounded-lg shadow-xl z-50 max-h-64 overflow-y-auto divide-y divide-slate-100">
                    <div
                      onClick={() => {
                        setSelectedCustomer(null);
                        setIsCustomerDropdownOpen(false);
                        setCustomerSearchTerm('');
                      }}
                      className="p-2.5 text-xs font-semibold hover:bg-slate-50 cursor-pointer flex items-center justify-between text-slate-600 bg-slate-50/50"
                    >
                      <span>Passager / Vente au détail</span>
                      <span className="text-xs text-slate-600">Sans compte</span>
                    </div>
                    {filteredCustomers.length === 0 ? (
                      <div className="p-4 text-xs text-slate-600 text-center">
                        Aucun client trouvé
                      </div>
                    ) : (
                      filteredCustomers.map(c => (
                        <div
                          key={c.id}
                          onClick={() => {
                            setSelectedCustomer(c);
                            setIsCustomerDropdownOpen(false);
                            setCustomerSearchTerm('');
                          }}
                          className="p-2 hover:bg-emerald-50/70 cursor-pointer transition-colors"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-slate-800 truncate">{c.name}</span>
                            <span className="text-xs font-semibold bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded shrink-0">
                              {c.type}{c.reseller_discount_percent ? ` -${c.reseller_discount_percent}%` : ''}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 mt-0.5 text-xs text-slate-500">
                            {c.phone && <span>{c.phone}</span>}
                            {(c.total_debt || 0) > 0 && (
                              <span className="text-amber-700 font-bold">Dette: {formatMoney(c.total_debt)}</span>
                            )}
                            {(c.wallet_balance || 0) > 0 && (
                              <span className="text-purple-700 font-semibold">Solde: {formatMoney(c.wallet_balance)}</span>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Action buttons */}
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setIsCreateCustomerOpen(true)}
                className="text-xs font-bold text-emerald-800 hover:text-emerald-900 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 p-1.5 rounded-lg transition-colors flex items-center gap-1"
                title="Créer un nouveau client"
              >
                <UserPlus className="w-3.5 h-3.5 text-emerald-600" />
                <span className="hidden 2xl:inline">+ Client</span>
              </button>
              <button
                type="button"
                onClick={() => setIsContainerTxOpen(true)}
                className="text-xs font-bold text-amber-800 hover:text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-200 p-1.5 rounded-lg transition-colors flex items-center gap-1"
                title="Enregistrer un prêt ou retour de consigne"
              >
                <Box className="w-3.5 h-3.5 text-amber-600" />
                <span className="hidden 2xl:inline">Consignes</span>
              </button>
              {cart.length > 0 && (
                <button
                  type="button"
                  onClick={handleHoldCart}
                  className="text-xs font-bold text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 border border-slate-300 p-1.5 rounded-lg transition-colors flex items-center gap-1 shadow-xs"
                  title="Mettre ce panier en attente pour servir un autre client"
                >
                  <PauseCircle className="w-3.5 h-3.5 text-amber-600" />
                  <span className="hidden 2xl:inline">En attente</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsHeldCartsModalOpen(true)}
                className={`text-xs font-bold px-2 py-1 rounded-lg transition-colors flex items-center gap-1 border shadow-xs ${
                  heldCartCount > 0
                    ? 'bg-amber-100 text-amber-900 border-amber-300 hover:bg-amber-200'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
                title="Afficher les paniers mis en attente"
              >
                <Clock className="w-3.5 h-3.5 text-amber-600" />
                <span>Paniers ({heldCartCount})</span>
              </button>
              {cart.length > 0 && (
                <button
                  onClick={handleClearCart}
                  className="text-xs font-semibold text-rose-600 hover:text-rose-800 p-1.5 rounded-lg hover:bg-rose-50 transition-colors"
                  title="Vider le panier"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Cart Item Rows */}
        <div className="flex-1 min-h-0 p-2 overflow-y-auto divide-y divide-slate-100">
          {cart.map(item => (
            <div key={item.cart_item_id} className="cart-row py-0.5 space-y-0.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex-1 min-w-0 flex items-center gap-1.5">
                  <h4 className="text-pos-name font-bold text-slate-900 truncate" title={item.name}>
                    {item.name}
                  </h4>
                  {item.size_label && (
                    <span className="text-pos-badge font-bold bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded shrink-0">
                      {item.size_label}
                    </span>
                  )}
                  {(() => {
                    if (!item.product_id) return null;
                    const prod = products.find(p => p.id === item.product_id);
                    if (!prod) return null;
                    const totalUnitsOrdered = item.quantity * (item.pack_multiplier || 1);
                    if (prod.stock_quantity <= 0) {
                      return (
                        <span className="text-pos-badge font-bold text-rose-700 bg-rose-50 border border-rose-200 px-1.5 py-0.5 rounded shrink-0" title="Rupture de stock en magasin">
                          Rupture (0 dispo)
                        </span>
                      );
                    }
                    if (totalUnitsOrdered > prod.stock_quantity) {
                      return (
                        <span className="text-pos-badge font-bold text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded shrink-0" title="Quantité supérieure au stock disponible">
                          Dispo: {prod.stock_quantity}
                        </span>
                      );
                    }
                    return null;
                  })()}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {/* Quantity Stepper */}
                  <div className="flex items-center border border-slate-300 rounded-lg overflow-hidden bg-slate-50">
                    <button
                      type="button"
                      onClick={() => handleUpdateQuantity(item.cart_item_id, Math.max(0, item.quantity - 1))}
                      className="min-w-[36px] min-h-[36px] flex items-center justify-center hover:bg-slate-200 text-slate-700 font-bold text-sm"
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
                      className="w-16 qty-input text-center text-pos-qty font-bold font-mono bg-white border-x border-slate-300 py-1 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => handleUpdateQuantity(item.cart_item_id, item.quantity + 1)}
                      className="min-w-[36px] min-h-[36px] flex items-center justify-center hover:bg-slate-200 text-slate-700 font-bold text-sm"
                    >
                      +
                    </button>
                  </div>

                  {/* Total Line & Remove */}
                  <div className="text-right flex items-center gap-1.5">
                    <div className="flex flex-col items-end min-w-[65px]">
                      {(item.discount_amount || 0) > 0 && (
                        <span className="text-pos-badge line-through text-slate-600 font-mono">
                          {formatMoney(item.unit_price * item.quantity)}
                        </span>
                      )}
                      <span className="text-pos-price font-black text-slate-900 font-mono">
                        {formatMoney(Math.max(0, (item.unit_price * item.quantity) - (item.discount_amount || 0)))}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveItem(item.cart_item_id)}
                      className="text-slate-400 hover:text-rose-600 min-w-[36px] min-h-[36px] flex items-center justify-center p-1 rounded-lg hover:bg-rose-50 transition-colors"
                      title="Supprimer la ligne"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Row Line 2: P.U input, Price Source, Pack Selector, Container Loan & Remise buttons */}
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-pos-badge font-semibold text-slate-500">P.U:</span>
                  <BufferedNumberInput
                    step="0.001"
                    min={0}
                    displayDecimals={3}
                    value={item.unit_price}
                    onCommit={val => handleUpdateUnitPrice(item.cart_item_id, val)}
                    className="w-24 px-1.5 py-0.5 text-pos-price font-mono font-bold text-emerald-700 bg-white border border-slate-200 rounded focus:border-emerald-500 focus:outline-none"
                    title="Modifier le prix unitaire"
                  />
                  <span className="text-pos-badge font-mono text-slate-600">DT</span>
                  <span
                    className={`text-pos-badge font-bold px-1.5 py-0.5 rounded border ${
                      item.price_overridden
                        ? 'bg-amber-100 text-amber-800 border-amber-200'
                        : selectedCustomer?.type === 'RESELLER'
                        ? 'bg-purple-100 text-purple-800 border-purple-200'
                        : selectedCustomer?.type === 'WHOLESALE'
                        ? 'bg-blue-100 text-blue-800 border-blue-200'
                        : 'bg-slate-100 text-slate-700 border-slate-200'
                    }`}
                    title={`Tarification : ${getPriceSourceLabel(item, selectedCustomer)}`}
                  >
                    {getPriceSourceLabel(item, selectedCustomer)}
                  </span>
                  {(() => {
                    const prod = products.find(p => p.id === item.product_id);
                    if (!prod?.pack_sizes || prod.pack_sizes.length === 0) {
                      return item.pack_multiplier > 1 ? (
                        <span className="text-pos-badge text-blue-600 font-bold">{item.pack_label || `x${item.pack_multiplier} pcs`}</span>
                      ) : null;
                    }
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
                        className="text-pos-badge font-bold text-blue-700 bg-blue-50 border border-blue-200 rounded px-1.5 py-0.5 outline-none cursor-pointer"
                      >
                        <option value="base">Unité (1 pc)</option>
                        {prod.pack_sizes.map(ps => (
                          <option key={ps.id} value={ps.id}>
                            {ps.pack_label || `Pack x${ps.multiplier}`}
                          </option>
                        ))}
                      </select>
                    );
                  })()}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {item.container_type_id && item.loan_container && (
                    <span className="text-pos-badge font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300" title="Consigne prêtée">
                      Consigne
                    </span>
                  )}
                  {(item.discount_amount || 0) > 0 && (
                    <span className="text-pos-badge font-bold px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 border border-rose-200 font-mono" title={`Remise: -${formatMoney(item.discount_amount)}`}>
                      -{formatMoney(item.discount_amount)}
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={() => setEditingOptionsItemId(editingOptionsItemId === item.cart_item_id ? null : item.cart_item_id)}
                    className={`text-pos-badge font-bold px-2 py-0.5 min-h-[32px] min-w-[36px] flex items-center justify-center rounded transition-colors border ${
                      editingOptionsItemId === item.cart_item_id
                        ? 'bg-slate-800 text-white border-slate-800'
                        : 'text-slate-600 hover:text-slate-800 bg-slate-100 hover:bg-slate-200 border-slate-200'
                    }`}
                    title="Options article (consigne, remise)"
                  >
                    ...
                  </button>
                </div>
              </div>

              {/* Toggle 2b: Expanded options panel for container & discount */}
              {editingOptionsItemId === item.cart_item_id && (
                <div className="mt-1 flex items-center justify-between gap-2 bg-slate-50 p-1.5 rounded-lg border border-slate-200 text-xs">
                  <div className="flex items-center gap-2 flex-wrap">
                    {item.container_type_id && (
                      <button
                        type="button"
                        onClick={() => handleToggleContainerLoan(item.cart_item_id)}
                        className={`text-pos-badge font-bold px-2 py-0.5 rounded-full flex items-center gap-1 transition-colors border ${
                          item.loan_container
                            ? 'bg-amber-100 text-amber-900 border-amber-300 shadow-xs'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                        title={item.loan_container ? "Consigne prêtée (enregistrée au compte client)" : "Emballage client (pas de consigne prêtée)"}
                      >
                        <Box className="w-3 h-3 text-amber-600" />
                        <span>{item.loan_container ? `Prêt consigne (${calculateContainersNeeded(item.quantity, item.pack_multiplier, item.size_label, item.container_capacity_liters, item.name)} pcs)` : 'Emballage client'}</span>
                      </button>
                    )}
                    <div className="flex items-center gap-1">
                      <span className="text-pos-badge font-bold text-slate-600">Remise (DT):</span>
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        value={item.discount_amount || ''}
                        onChange={e => handleUpdateItemDiscount(item.cart_item_id, parseFloat(e.target.value) || 0)}
                        placeholder="0.000"
                        className="w-16 px-1.5 py-0.5 text-xs font-mono font-bold border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-emerald-500 bg-white"
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingOptionsItemId(null)}
                    className="text-pos-badge font-bold text-slate-600 bg-white hover:bg-slate-100 border border-slate-200 px-2 py-0.5 rounded"
                  >
                    OK
                  </button>
                </div>
              )}
            </div>
          ))}

          {cart.length === 0 && (
            <div className="h-full flex flex-col items-center justify-center text-slate-600 py-12">
              <Package className="w-8 h-8 stroke-1 text-slate-300 mb-2" />
              <p className="text-xs font-medium">Le panier est vide</p>
              <p className="text-xs text-slate-600">Scannez un code-barres ou sélectionnez un article</p>
            </div>
          )}
        </div>

        {/* Totals & Checkout Box */}
        <div className="px-3 py-1.5 border-t border-slate-200 bg-slate-50 space-y-1 shrink-0">
          {/* Sale Discount Input */}
          <div className="flex items-center justify-between pb-1 border-b border-slate-200">
            <span className="text-xs font-semibold text-slate-600 flex items-center gap-1">
              <Tag className="w-3.5 h-3.5 text-emerald-600" />
              Remise globale (DT):
            </span>
            <input
              type="number"
              step="0.5"
              min="0"
              value={saleDiscount || ''}
              onChange={e => setSaleDiscount(Math.max(0, parseFloat(e.target.value) || 0))}
              placeholder="0.000"
              className="w-24 px-2 py-0.5 text-xs text-right font-mono font-bold border border-slate-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-emerald-500 bg-white"
            />
          </div>

          {/* Subtotals & Taxes */}
          <div className="space-y-0.5 text-xs text-slate-600">
            <div className="flex justify-between items-center">
              <span>Articles ({totals.itemCount} items / {totals.totalPieces} pcs): <span className="font-mono text-slate-800">{formatMoney(totals.subtotalHT)} HT</span></span>
              <span>TVA (19%): <span className="font-mono text-slate-800">{formatMoney(totals.tvaAmount)}</span></span>
            </div>
            {totals.totalDiscount > 0 && (
              <div className="flex justify-between text-rose-600 font-semibold">
                <span>Total Remises:</span>
                <span className="font-mono">-{formatMoney(totals.totalDiscount)}</span>
              </div>
            )}
            <div className="flex justify-between items-baseline pt-1.5 border-t border-slate-200">
              <span className="text-sm font-extrabold text-slate-900 tracking-tight">TOTAL TTC:</span>
              <span className="cart-grand-total font-mono tabular-nums text-pos-total text-emerald-600 font-black">
                {formatMoney(totals.totalTTC)}
              </span>
            </div>
          </div>

          {/* Closed Register Notice */}
          {!activeSession && (
            <div className="mb-1 p-2 bg-amber-50/90 border border-amber-300 rounded-xl flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1.5 text-amber-900 font-semibold">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>Caisse fermée — Session requise</span>
              </div>
              <button
                type="button"
                onClick={onOpenSessionModal}
                className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold px-2.5 py-1 rounded-lg text-xs transition-colors shadow-xs btn-tactile"
              >
                Ouvrir la caisse
              </button>
            </div>
          )}

          {/* Checkout Button */}
          <button
            disabled={cart.length === 0}
            onClick={() => {
              if (!activeSession || activeSession.status !== 'OPEN') {
                if (onOpenSessionModal) onOpenSessionModal();
                return;
              }
              setIsCheckoutOpen(true);
            }}
            className={`w-full py-2.5 min-h-[50px] text-white font-black rounded-2xl shadow-lg transition-all text-lg flex items-center justify-center gap-2 btn-tactile ${
              cart.length === 0
                ? 'bg-slate-200 text-slate-400 cursor-not-allowed shadow-none'
                : !activeSession
                ? 'bg-amber-500 hover:bg-amber-600 shadow-amber-500/20'
                : 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-600/25'
            }`}
          >
            <span>{!activeSession ? 'Ouvrir la caisse pour encaisser' : 'Encaisser'}</span>
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Shared Modals */}
      <QuickAddModal
        isOpen={isQuickAddOpen}
        onClose={() => setIsQuickAddOpen(false)}
        onAddItem={item => setCart(prev => [...prev, item])}
      />

      <QuickCopyModal
        isOpen={isQuickCopyOpen}
        onClose={() => setIsQuickCopyOpen(false)}
        onAddItem={item => setCart(prev => [...prev, item])}
      />

      <SchoolBundleModal
        isOpen={isSchoolBundleOpen}
        onClose={() => setIsSchoolBundleOpen(false)}
        products={products}
        onAddCartItems={items => setCart(prev => [...prev, ...items])}
      />

      <FamilySizesModal
        isOpen={familyModalData.isOpen}
        onClose={() => setFamilyModalData({ isOpen: false, familyName: '', products: [] })}
        familyName={familyModalData.familyName}
        products={familyModalData.products}
        customer={selectedCustomer}
        onSelectProduct={(prod, mult, lbl, ps) => addProductToCart(prod, mult, lbl, ps)}
      />

      <CheckoutModal
        isOpen={isCheckoutOpen}
        activeSession={activeSession}
        onOpenSessionModal={onOpenSessionModal}
        onClose={() => {
          setIsCheckoutOpen(false);
          onRefreshData();
        }}
        onSaleDone={() => {
          setCart([]);
          setSaleDiscount(0);
          onRefreshData();
        }}
        items={cart}
        customer={selectedCustomer}
        saleDiscount={saleDiscount}
        onCompleteSale={async tender => {
          const salePayload = {
            customer_id: selectedCustomer?.id || null,
            items: cart.map(item => ({
              product_id: item.product_id || null,
              pack_size_id: item.selected_pack_size_id || null,
              description: item.name,
              quantity: item.quantity,
              unit_price: item.unit_price,
              pack_multiplier: item.pack_multiplier || 1,
              is_quick_add: Boolean(item.is_quick_add),
              discount_amount: item.discount_amount || 0,
              container_type_id: item.container_type_id || null,
              container_capacity_liters: item.container_capacity_liters || null,
              loan_container: Boolean(item.loan_container)
            })),
            total_discount: tender.total_discount !== undefined ? tender.total_discount : saleDiscount,
            subtotal_ht: totals.subtotalHT,
            tva_amount: totals.tvaAmount,
            total_ttc: totals.totalTTC,
            cash_paid: tender.cash_paid,
            cash_tendered: tender.cash_tendered !== undefined ? tender.cash_tendered : tender.cash_paid,
            wallet_paid: tender.wallet_paid,
            credit_amount: tender.credit_amount,
            check_paid: tender.check_paid || 0,
            card_paid: tender.card_paid || 0,
            check_number: tender.check_number || null,
            check_bank: tender.check_bank || null,
            check_due_date: tender.check_due_date || null,
            card_reference: tender.card_reference || null
          };
          const result = await onProcessSale(salePayload);
          onRefreshData();
          return result;
        }}
        onPrintReceipt={onPrintReceipt}
        onPrintInvoice={onPrintInvoice}
        onPrintDeliveryNote={onPrintDeliveryNote}
      />

      <RefundModal
        isOpen={isRefundOpen}
        onClose={() => setIsRefundOpen(false)}
        onRefundCompleted={onRefreshData}
        activeSessionId={activeSession?.id || null}
      />

      <CameraScannerModal
        isOpen={isCameraOpen}
        onClose={() => setIsCameraOpen(false)}
        onScan={code => {
          handleBarcodeScanned(code);
        }}
      />

      <ContainerTransactionModal
        isOpen={isContainerTxOpen}
        onClose={() => setIsContainerTxOpen(false)}
        containerTypes={containerTypes}
        customers={customers}
        initialCustomerId={selectedCustomer?.id || null}
        onSuccess={() => {
          onRefreshData();
        }}
      />

      <CreateCustomerModal
        isOpen={isCreateCustomerOpen}
        onClose={() => setIsCreateCustomerOpen(false)}
        onSuccess={() => {
          setIsCreateCustomerOpen(false);
          onRefreshData();
        }}
      />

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

      <QuickPriceLookupModal
        isOpen={isPriceLookupOpen}
        onClose={handleClosePriceLookup}
        products={products}
        families={families}
        customer={selectedCustomer}
        onAddToCart={handleAddToCartFromLookup}
      />
    </div>
  );
};

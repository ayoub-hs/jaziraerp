import React, { useState, useEffect, useRef, useMemo } from 'react';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';
import type { 
  Product, 
  ProductFamily, 
  Customer, 
  ContainerType,
  CartItem, 
  RegisterSession,
  PackSize,
  NegativeStockItem
} from '../../types/index.js';
import { calculateCartTotals, buildPaymentPayload, getProductPackPrice, recalculateCartForCustomer } from '../../utils/cart.js';
import { filterPosProducts, groupPosFamilies } from '../../utils/posCatalog.js';
import { PosCategoryTabs } from '../pos/catalog/PosCategoryTabs.js';
import { PosFamilyTile } from '../pos/catalog/PosFamilyTile.js';
import { DesktopCartLine } from './DesktopCartLine.js';
import { DesktopInlineTender } from './DesktopInlineTender.js';
import { DesktopCartTotals } from './DesktopCartTotals.js';
import { DesktopCatalog } from './DesktopCatalog.js';
import { DesktopHardwareRibbon } from './DesktopHardwareRibbon.js';
import { DesktopCartPanel } from './DesktopCartPanel.js';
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
import { formatMoney, roundMoney, sanitizeNumericInput } from '../../utils/formatters.js';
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
import type { HeldCart, PriceDiscrepancy } from '../../services/heldCartsService.js';
import { scannerService } from '../../services/hardware/scanner.js';
import { isModuleEnabled } from '../../services/modules.js';
import { getEnabledPaymentMethods } from '../../services/paymentMethods.js';
import type { PaymentMethod } from '../../../shared/paymentMethods.js';

import { usePersistentCart } from '../../hooks/usePersistentCart.js';
import { validateBarcode } from '../../utils/barcodeValidator.js';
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
  onProcessSale: (saleData: any) => Promise<{
    sale_id: string;
    receipt_number: string;
    negative_stock_items?: NegativeStockItem[];
  } | null>;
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
  // Cart state. The draft survives a view switch and a reload for the same
  // register session.
  const [saleDiscountInput, setSaleDiscountInput] = useState<string>('');
  const {
    cart,
    setCart,
    customer: selectedCustomer,
    setCustomer: setSelectedCustomer,
    saleDiscount,
    setSaleDiscount,
    clearCart
  } = usePersistentCart({
    view: 'DESKTOP_POS',
    sessionId: activeSession?.id ?? null,
    onRestore: draft => setSaleDiscountInput(draft.sale_discount ? String(draft.sale_discount) : '')
  });
  const [editingOptionsItemId, setEditingOptionsItemId] = useState<string | null>(null);

  const [defaultDeliveryFee, setDefaultDeliveryFee] = useState<number>(7.0);

  // Live Hardware State
  const [printerConnected, setPrinterConnected] = useState<boolean | null>(null);
  const [drawerConnected, setDrawerConnected] = useState<boolean | null>(null);
  const [scannerHardwareConnected, setScannerHardwareConnected] = useState<boolean | null>(null);
  const [isScannerPaused, setIsScannerPaused] = useState<boolean>(scannerService.isPaused());

  useEffect(() => {
    fetch('/api/settings')
      .then(res => res.json())
      .then(data => {
        if (data?.default_delivery_fee) {
          const parsed = parseFloat(data.default_delivery_fee);
          if (!isNaN(parsed) && parsed >= 0) {
            setDefaultDeliveryFee(parsed);
          }
        }
      })
      .catch(() => {});

    const checkHardware = () => {
      fetch('/api/hardware/printer/status')
        .then(res => res.json())
        .then(d => setPrinterConnected(!!d?.connected))
        .catch(() => setPrinterConnected(false));

      fetch('/api/hardware/drawer/status')
        .then(res => res.json())
        .then(d => setDrawerConnected(!!d?.connected))
        .catch(() => setDrawerConnected(false));

      fetch('/api/hardware/scanner/status')
        .then(res => res.json())
        .then(d => setScannerHardwareConnected(!!d?.connected))
        .catch(() => setScannerHardwareConnected(false));

      setIsScannerPaused(scannerService.isPaused());
    };

    checkHardware();
    const interval = setInterval(checkHardware, 8000);
    return () => clearInterval(interval);
  }, []);

  // Delivery fee helpers
  const deliveryItem = cart.find(i => i.name === 'Frais de livraison' || (i as any).is_delivery_fee);
  const isDeliveryActive = !!deliveryItem;
  const deliveryFeeInput = deliveryItem ? deliveryItem.unit_price : defaultDeliveryFee;

  const handleToggleDelivery = (checked: boolean) => {
    if (checked) {
      const fee = defaultDeliveryFee > 0 ? defaultDeliveryFee : 7.0;
      const newDeliveryItem: CartItem = {
        cart_item_id: `delivery-${Date.now()}`,
        product_id: 'quick-delivery-fee',
        name: 'Frais de livraison',
        size_label: '',
        barcode: '',
        quantity: 1,
        unit_price: fee,
        is_quick_add: true,
        pack_multiplier: 1
      };
      setCart(prev => [...prev.filter(i => i.name !== 'Frais de livraison'), newDeliveryItem]);
    } else {
      setCart(prev => prev.filter(i => i.name !== 'Frais de livraison'));
    }
  };

  const handleUpdateDeliveryFee = (fee: number) => {
    setCart(prev => prev.map(i => i.name === 'Frais de livraison' ? { ...i, unit_price: fee } : i));
  };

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
  const { count: heldCartCount, holdCart } = useHeldCarts();
  const [priceWarning, setPriceWarning] = useState<string | null>(null);

  const [showImages, setShowImages] = useState<boolean>(() => {
    return localStorage.getItem('jazira_pos_show_images') !== 'false';
  });
  const [simplePosMode, setSimplePosMode] = useState<boolean>(() => {
    return localStorage.getItem('jazira_simple_pos_mode') === 'true';
  });

  const toggleShowImages = () => {
    setShowImages(prev => {
      const next = !prev;
      localStorage.setItem('jazira_pos_show_images', String(next));
      return next;
    });
  };

  const toggleSimplePosMode = () => {
    setSimplePosMode(prev => {
      const next = !prev;
      localStorage.setItem('jazira_simple_pos_mode', String(next));
      return next;
    });
  };

  const handleHoldCart = () => {
    if (cart.length === 0) return;
    try {
      holdCart(cart, selectedCustomer, saleDiscount);
      clearCart();
      setSaleDiscountInput('');
      setPriceWarning(null);
    } catch (err: any) {
      alert(err.message || 'Erreur lors de la mise en attente');
    }
  };

  const handleResumeCart = (resumed: HeldCart, discrepancies: PriceDiscrepancy[]) => {
    setCart(resumed.items);
    setSelectedCustomer(resumed.customer);
    setSaleDiscount(resumed.saleDiscount);
    setSaleDiscountInput(resumed.saleDiscount ? String(resumed.saleDiscount) : '');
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
  const customerSearchInputRef = useRef<HTMLInputElement>(null);

  // Inline Fast Checkout State (OmniPOS Hypermarket Model)
  const [inlinePaymentMode, setInlinePaymentMode] = useState<'CASH' | 'CARD' | 'CREDIT'>('CASH');
  const enabledPaymentMethods = getEnabledPaymentMethods();
  const paymentMethodsKey = enabledPaymentMethods.join('|');
  const hasPaymentMethod = (method: PaymentMethod) => enabledPaymentMethods.includes(method);
  const hasExtendedTender = (['CHECK', 'TRAITE', 'TRANSFER', 'WALLET'] as const).some(hasPaymentMethod);

  useEffect(() => {
    if (inlinePaymentMode !== 'CASH' && !hasPaymentMethod(inlinePaymentMode)) {
      setInlinePaymentMode('CASH');
    }
  }, [inlinePaymentMode, paymentMethodsKey]);
  const [cashTenderedInput, setCashTenderedInput] = useState<string>('');
  const [isDirectSubmitting, setIsDirectSubmitting] = useState<boolean>(false);
  const isDirectSubmittingRef = useRef<boolean>(false);
  const [lastSaleNotification, setLastSaleNotification] = useState<{
    receiptNumber: string;
    totalTTC: number;
    changeDue: number;
    paymentMode: string;
    negativeStockItems?: NegativeStockItem[];
  } | null>(null);
  const negativeStockNotification = lastSaleNotification?.negativeStockItems || [];

  // Live scale weight & stability
  const [scaleNetWeight, setScaleNetWeight] = useState<number>(0.000);
  const [isScaleStable, setIsScaleStable] = useState<boolean>(true);

  useEffect(() => {
    if (lastSaleNotification) {
      const timer = setTimeout(() => setLastSaleNotification(null), 6000);
      return () => clearTimeout(timer);
    }
  }, [lastSaleNotification]);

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

  // Totals taking into account line discounts and global sale discount
  const totals = calculateCartTotals(cart, saleDiscount);
  const rawVatPercent = totals.tvaRate * 100;
  const vatPercentLabel =
    Math.abs(rawVatPercent - Math.round(rawVatPercent)) < 1e-6
      ? String(Math.round(rawVatPercent))
      : rawVatPercent.toFixed(2);

  const effectiveTendered = cashTenderedInput.trim() !== '' ? (parseFloat(cashTenderedInput) || 0) : totals.totalTTC;
  const liveChangeDue = Math.max(0, roundMoney(effectiveTendered - totals.totalTTC));
  const liveRemainingDue = Math.max(0, roundMoney(totals.totalTTC - effectiveTendered));

  const quickCashOptions = useMemo(() => {
    if (totals.totalTTC <= 0) return [];
    const total = totals.totalTTC;
    const options: { label: string; amount: number; change: number }[] = [];

    // 1. Exact
    options.push({
      label: `Exact (${formatMoney(total)})`,
      amount: total,
      change: 0
    });

    // 2. Next whole Dinar if fractional
    const ceilDinar = Math.ceil(total);
    if (ceilDinar > total && ceilDinar <= total + 1) {
      options.push({
        label: `${ceilDinar.toFixed(3)} DT`,
        amount: ceilDinar,
        change: roundMoney(ceilDinar - total)
      });
    }

    // 3. Next 5 Dinar step
    const next5 = Math.ceil(total / 5) * 5;
    if (next5 > total && !options.some(o => Math.abs(o.amount - next5) < 0.001)) {
      options.push({
        label: `${next5.toFixed(3)} DT`,
        amount: next5,
        change: roundMoney(next5 - total)
      });
    }

    // 4. Next 10 Dinar step
    const next10 = Math.ceil(total / 10) * 10;
    if (next10 > total && !options.some(o => Math.abs(o.amount - next10) < 0.001) && options.length < 4) {
      options.push({
        label: `${next10.toFixed(3)} DT`,
        amount: next10,
        change: roundMoney(next10 - total)
      });
    }

    // Common banknotes: 20, 50, 100
    const notes = [20, 50, 100];
    for (const n of notes) {
      if (n > total && !options.some(o => Math.abs(o.amount - n) < 0.001) && options.length < 4) {
        options.push({
          label: `${n}.000 DT`,
          amount: n,
          change: roundMoney(n - total)
        });
      }
    }

    return options.slice(0, 4);
  }, [totals.totalTTC]);

  const handleDirectValidateSale = async () => {
    if (isDirectSubmittingRef.current) return;
    if (cart.length === 0) return;
    if (inlinePaymentMode !== 'CASH' && !hasPaymentMethod(inlinePaymentMode)) {
      setInlinePaymentMode('CASH');
      return;
    }

    if (!activeSession || activeSession.status !== 'OPEN') {
      if (onOpenSessionModal) onOpenSessionModal();
      return;
    }

    const total = totals.totalTTC;
    let tenderPayload: any;

    if (inlinePaymentMode === 'CASH') {
      const cashGiven = cashTenderedInput.trim() !== '' ? (parseFloat(cashTenderedInput) || 0) : total;
      if (cashGiven < total) {
        setScanAlert({
          type: 'error',
          message: `Montant espèces insuffisant : ${formatMoney(cashGiven)} reçu pour un total de ${formatMoney(total)}.`
        });
        playErrorBeep();
        return;
      }
      tenderPayload = buildPaymentPayload(total, cashGiven, 0, 0);
    } else if (inlinePaymentMode === 'CARD') {
      tenderPayload = buildPaymentPayload(total, 0, 0, 0, 0, total);
    } else if (inlinePaymentMode === 'CREDIT') {
      if (!selectedCustomer) {
        setScanAlert({
          type: 'error',
          message: 'Veuillez sélectionner un client avec compte avant de valider une vente à crédit.'
        });
        playErrorBeep();
        return;
      }
      tenderPayload = buildPaymentPayload(total, 0, 0, total);
    }

    isDirectSubmittingRef.current = true;
    setIsDirectSubmitting(true);

    try {
      const salePayload = buildSaleRequestPayload({
        cart,
        customer: selectedCustomer,
        totals,
        saleDiscount,
        tender: tenderPayload
      });

      const result = await onProcessSale(salePayload);
      if (result) {
        playBeep();
        const change = Math.max(0, roundMoney((tenderPayload.cash_tendered || 0) - total));

        // Auto pop cash drawer if cash
        if (tenderPayload.cash_paid > 0) {
          onPopDrawer();
        }

        // Print receipt
        onPrintReceipt(result.sale_id);

        // Notify cashier of completion with clear change
        setLastSaleNotification({
          receiptNumber: result.receipt_number,
          totalTTC: total,
          changeDue: change,
          paymentMode: inlinePaymentMode,
          negativeStockItems: result.negative_stock_items
        });

        // Clear cart and reset state. The stored draft is cleared synchronously
        // so a crash right after payment cannot restore an already-sold cart.
        clearCart();
        setSaleDiscountInput('');
        setCashTenderedInput('');
        setPriceWarning(null);
        onRefreshData();

        setTimeout(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        }, 80);
      }
    } catch (err: any) {
      playErrorBeep();
      setScanAlert({
        type: 'error',
        message: err.message || 'Erreur lors de la validation directe de la vente'
      });
    } finally {
      isDirectSubmittingRef.current = false;
      setIsDirectSubmitting(false);
    }
  };

  // Global POS Hotkeys (F1: Search, F2: Quick Add, F3: Price Lookup, F4: Client, F5: Refund, F8: Cash, F9: Card, F12 / Space: Checkout)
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
        setIsCustomerDropdownOpen(true);
        customerSearchInputRef.current?.focus();
        customerSearchInputRef.current?.select();
      } else if (e.key === 'F5') {
        e.preventDefault();
        setIsRefundOpen(true);
      } else if (e.key === 'F6' && isModuleEnabled('bookshop')) {
        e.preventDefault();
        setIsQuickCopyOpen(true);
      } else if (e.key === 'F7') {
        e.preventDefault();
        setIsSchoolBundleOpen(true);
      } else if (e.key === 'F8') {
        e.preventDefault();
        setInlinePaymentMode('CASH');
      } else if (e.key === 'F9' && hasPaymentMethod('CARD')) {
        e.preventDefault();
        setInlinePaymentMode('CARD');
      } else if (e.key === 'F10' && hasPaymentMethod('CREDIT')) {
        e.preventDefault();
        if (selectedCustomer) {
          setInlinePaymentMode('CREDIT');
        } else {
          setIsCustomerDropdownOpen(true);
          customerSearchInputRef.current?.focus();
        }
      } else if (e.key === 'F11') {
        e.preventDefault();
        if (cart.length > 0) {
          setIsCheckoutOpen(true);
        }
      } else if (e.key === 'F12') {
        e.preventDefault();
        handleDirectValidateSale();
      } else if ((e.key === ' ' && !isInput) && cart.length > 0) {
        e.preventDefault();
        handleDirectValidateSale();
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
    isCreateCustomerOpen,
    selectedCustomer,
    inlinePaymentMode,
    paymentMethodsKey,
    cashTenderedInput,
    totals.totalTTC,
    activeSession
  ]);

  // Extract unique categories
  const categories = ['ALL', ...Array.from(new Set(families.map(f => f.category || 'Other')))];

  // Scanner ownership is scoped to the POS view.
  usePosScanner(
    {
      onScan: scannedCode => handleBarcodeScanned(scannedCode),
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
    [products, selectedCustomer]
  );

  const handleBarcodeScanned = (scannedCode: string) => {
    const cleanCode = scannedCode.trim();
    if (!cleanCode) return;

    const match = findProductByBarcode(products, cleanCode);

    if (match) {
      playBeep();
      addProductToCart(match.product, match.packMultiplier, match.packLabel, match.packSize);
      setScanAlert({
        type: 'success',
        message: `Ajouté au panier : ${match.product.name}${match.packLabel ? ` (${match.packLabel})` : ''}`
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
        idPrefix: 'cart'
      })
    );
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

  const handleClearCart = () => {
    if (cart.length === 0) return;
    if (window.confirm('Voulez-vous vraiment vider tout le panier ?')) {
      setCart([]);
      setSaleDiscount(0);
      setSaleDiscountInput('');
    }
  };


  // Recalculate customer tier prices on cart when customer changes
  useEffect(() => {
    setCart(prev => recalculateCartForCustomer(prev, selectedCustomer, products));
  }, [selectedCustomer, products]);

  // Filter products
  const filteredProducts = filterPosProducts(products, families, searchQuery, selectedCategory);

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      const q = searchQuery.trim();
      if (!q) return;
      // 1. Check exact barcode / ISBN / pack-size match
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

  const familyGroups = useMemo(
    () => groupPosFamilies(filteredProducts, products, families, selectedCustomer),
    [filteredProducts, products, families, selectedCustomer]
  );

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
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-surface text-on-surface relative">
      {/* Barcode Scan Notification Alert */}
      {scanAlert && (
        <div
          className={`fixed top-14 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 px-5 py-3 rounded-2xl shadow-2xl border text-xs sm:text-sm font-bold animate-in fade-in slide-in-from-top-3 duration-200 ${
            scanAlert.type === 'error'
              ? 'bg-error-container text-on-error-container border-error/40'
              : 'bg-primary-container text-on-primary-container border-primary/40 shadow-[0_0_20px_rgba(16,185,129,0.3)]'
          }`}
        >
          {scanAlert.type === 'error' ? (
            <AlertCircle className="w-5 h-5 flex-shrink-0 text-error animate-pulse" />
          ) : (
            <CheckCircle2 className="w-5 h-5 flex-shrink-0 text-on-primary-container" />
          )}
          <div className="flex flex-col">
            <span>{scanAlert.message}</span>
            {scanAlert.barcode && (
              <span className="text-xs font-mono opacity-90">Produit introuvable dans le catalogue</span>
            )}
          </div>
          <button
            onClick={() => setScanAlert(null)}
            className="ml-3 p-1 rounded-lg hover:bg-black/20 text-on-surface transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* TOP HARDWARE & FUNCTIONAL SHORTCUTS RIBBON (OmniPOS Hypermarket Model) */}
      <DesktopHardwareRibbon
        isScaleStable={isScaleStable}
        scaleNetWeight={scaleNetWeight}
        scannerHardwareConnected={Boolean(scannerHardwareConnected)}
        isScannerPaused={isScannerPaused}
        printerConnected={Boolean(printerConnected)}
        drawerConnected={Boolean(drawerConnected)}
        onPopDrawer={onPopDrawer}
        onFocusSearch={() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        }}
        onOpenQuickAdd={() => setIsQuickAddOpen(true)}
        onOpenPriceLookup={() => setIsPriceLookupOpen(true)}
        onOpenCustomer={() => {
          setIsCustomerDropdownOpen(true);
          customerSearchInputRef.current?.focus();
        }}
        onSelectCash={() => setInlinePaymentMode('CASH')}
        onSelectCard={() => setInlinePaymentMode('CARD')}
        onValidate={handleDirectValidateSale}
        inlinePaymentMode={inlinePaymentMode}
        cardEnabled={hasPaymentMethod('CARD')}
        cartLength={cart.length}
      />

      {/* MAIN TWO-COLUMN BODY */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* LEFT COLUMN: Products Browser (60% width) */}
        <DesktopCatalog
          searchInputRef={searchInputRef}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onSearchKeyDown={handleSearchKeyDown}
          scannerHardwareConnected={Boolean(scannerHardwareConnected)}
          isScannerPaused={isScannerPaused}
          simplePosMode={simplePosMode}
          onToggleSimpleMode={toggleSimplePosMode}
          showImages={showImages}
          onToggleImages={toggleShowImages}
          bookshopEnabled={isModuleEnabled('bookshop')}
          onOpenCamera={() => setIsCameraOpen(true)}
          onOpenPriceLookup={() => setIsPriceLookupOpen(true)}
          onOpenCopies={() => setIsQuickCopyOpen(true)}
          onOpenPacks={() => setIsSchoolBundleOpen(true)}
          onOpenQuickAdd={() => setIsQuickAddOpen(true)}
          onOpenRefunds={() => setIsRefundOpen(true)}
          categories={categories}
          selectedCategory={selectedCategory}
          onSelectCategory={setSelectedCategory}
          familyGroups={familyGroups}
          onSelectFamily={handleFamilyTileClick}
          drawerConnected={Boolean(drawerConnected)}
          printerConnected={Boolean(printerConnected)}
          onPopDrawer={onPopDrawer}
          onRefreshData={onRefreshData}
        />

      {/* RIGHT COLUMN: Persistent Cart & Terminal (40% width) */}
      <DesktopCartPanel
        activeSession={activeSession}
        cart={cart}
        products={products}
        selectedCustomer={selectedCustomer}
        heldCartCount={heldCartCount}
        manufacturingEnabled={isModuleEnabled('manufacturing')}
        onOpenContainerTransactions={() => setIsContainerTxOpen(true)}
        onHoldCart={handleHoldCart}
        onOpenHeldCarts={() => setIsHeldCartsModalOpen(true)}
        onClearCart={handleClearCart}
        customerDropdownRef={customerDropdownRef}
        customerSearchInputRef={customerSearchInputRef}
        customerSearchTerm={customerSearchTerm}
        onCustomerSearchTermChange={value => {
          setCustomerSearchTerm(value);
          setIsCustomerDropdownOpen(true);
        }}
        isCustomerDropdownOpen={isCustomerDropdownOpen}
        onOpenCustomerDropdown={() => setIsCustomerDropdownOpen(true)}
        onSelectCustomer={customer => {
          setSelectedCustomer(customer);
          setIsCustomerDropdownOpen(false);
          setCustomerSearchTerm('');
        }}
        filteredCustomers={filteredCustomers}
        onCreateCustomer={() => setIsCreateCustomerOpen(true)}
        lastSaleNotification={lastSaleNotification}
        negativeStockNotification={negativeStockNotification}
        onDismissNotification={() => setLastSaleNotification(null)}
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
        totals={totals}
        saleDiscountInput={saleDiscountInput}
        onSaleDiscountChange={value => {
          setSaleDiscountInput(value);
          setSaleDiscount(Math.max(0, parseFloat(value) || 0));
        }}
        isDeliveryActive={isDeliveryActive}
        onToggleDelivery={handleToggleDelivery}
        deliveryFeeInput={deliveryFeeInput}
        onUpdateDeliveryFee={handleUpdateDeliveryFee}
        vatPercentLabel={vatPercentLabel}
        isDirectSubmitting={isDirectSubmitting}
        inlinePaymentMode={inlinePaymentMode}
        onSelectPaymentMode={setInlinePaymentMode}
        cardEnabled={hasPaymentMethod('CARD')}
        creditEnabled={hasPaymentMethod('CREDIT')}
        extendedTenderEnabled={hasExtendedTender}
        onRequestCustomer={() => {
          setIsCustomerDropdownOpen(true);
          customerSearchInputRef.current?.focus();
        }}
        quickCashOptions={quickCashOptions}
        effectiveTendered={effectiveTendered}
        liveChangeDue={liveChangeDue}
        liveRemainingDue={liveRemainingDue}
        cashTenderedInput={cashTenderedInput}
        onCashTenderedChange={setCashTenderedInput}
        onValidate={handleDirectValidateSale}
        onOpenCheckout={() => {
          if (cart.length > 0 && activeSession?.status === 'OPEN') {
            setIsCheckoutOpen(true);
          }
        }}
        onOpenSessionModal={onOpenSessionModal}
      />
      </div>

      {/* Shared Modals */}
      <QuickAddModal
        isOpen={isQuickAddOpen}
        onClose={() => setIsQuickAddOpen(false)}
        onAddItem={item => setCart(prev => [...prev, item])}
      />

      {isModuleEnabled('bookshop') && (
        <QuickCopyModal
          isOpen={isQuickCopyOpen}
          onClose={() => setIsQuickCopyOpen(false)}
          onAddItem={item => setCart(prev => [...prev, item])}
        />
      )}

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
          clearCart();
          setSaleDiscountInput('');
          setSearchQuery('');
          setPriceWarning(null);
          onRefreshData();

          setTimeout(() => {
            searchInputRef.current?.focus();
            searchInputRef.current?.select();
          }, 60);
        }}
        items={cart}
        customer={selectedCustomer}
        saleDiscount={saleDiscount}
        onCompleteSale={async tender => {
          const salePayload = buildSaleRequestPayload({
            cart,
            customer: selectedCustomer,
            totals,
            saleDiscount,
            tender
          });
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

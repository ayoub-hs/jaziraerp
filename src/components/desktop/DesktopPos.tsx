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
import { DesktopCartLine } from './DesktopCartLine.js';
import { DesktopCartTotals } from './DesktopCartTotals.js';
import { DesktopCatalog } from './DesktopCatalog.js';
import { DesktopCartPanel } from './DesktopCartPanel.js';
import { useHeldCarts } from '../../hooks/pos/useHeldCarts.js';
import { useHardwareStatus } from '../../hooks/pos/useHardwareStatus.js';
import { usePosCapabilities } from '../../hooks/pos/usePosCapabilities.js';
import { HardwareStatusModal } from '../pos/HardwareStatusModal.js';
import { PosUndoToast } from '../pos/PosUndoToast.js';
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
import { formatMoney, sanitizeNumericInput } from '../../utils/formatters.js';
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

import { usePersistentCart } from '../../hooks/usePersistentCart.js';
import { buildReceiptSalePayload, printReceiptSilently } from '../../services/receiptPrinting.js';
import { validateBarcode } from '../../utils/barcodeValidator.js';
import { CreateCustomerModal } from '../backoffice/CreateCustomerModal.js';

const DELIVERY_ENABLED_CACHE_KEY = 'jazira_pos_delivery_enabled';
const DELIVERY_FEE_CACHE_KEY = 'jazira_pos_default_delivery_fee';

function isDeliveryLine(item: CartItem): boolean {
  return item.name === 'Frais de livraison' || Boolean((item as any).is_delivery_fee);
}

function readCachedDeliveryEnabled(): boolean {
  try {
    return localStorage.getItem(DELIVERY_ENABLED_CACHE_KEY) === '1';
  } catch {
    return false;
  }
}

function readCachedDeliveryFee(): number {
  try {
    const cached = parseFloat(localStorage.getItem(DELIVERY_FEE_CACHE_KEY) || '');
    return Number.isFinite(cached) && cached >= 0 ? cached : 7.0;
  } catch {
    return 7.0;
  }
}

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

  const [deliveryEnabled, setDeliveryEnabled] = useState<boolean>(readCachedDeliveryEnabled);
  const [deliverySettingsLoaded, setDeliverySettingsLoaded] = useState<boolean>(false);
  const [defaultDeliveryFee, setDefaultDeliveryFee] = useState<number>(readCachedDeliveryFee);

  const capabilities = usePosCapabilities();
  const hardware = useHardwareStatus(onPopDrawer);
  const [isHardwareOpen, setIsHardwareOpen] = useState(false);
  const [isScannerPaused, setIsScannerPaused] = useState<boolean>(scannerService.isPaused());

  useEffect(() => {
    let cancelled = false;

    fetch('/api/settings')
      .then(res => {
        if (!res.ok) throw new Error(`Settings unavailable (${res.status})`);
        return res.json();
      })
      .then(data => {
        if (cancelled) return;
        const enabled = String(data?.pos_delivery_enabled ?? '0') === '1';
        setDeliveryEnabled(enabled);
        try {
          localStorage.setItem(DELIVERY_ENABLED_CACHE_KEY, enabled ? '1' : '0');
        } catch {
          // localStorage can be unavailable; the in-memory value still applies.
        }

        const parsed = parseFloat(data?.default_delivery_fee || '');
        if (Number.isFinite(parsed) && parsed >= 0) {
          setDefaultDeliveryFee(parsed);
          try {
            localStorage.setItem(DELIVERY_FEE_CACHE_KEY, String(parsed));
          } catch {
            // Ignore cache write failures.
          }
        }
        setDeliverySettingsLoaded(true);
      })
      .catch(() => {
        if (!cancelled) setDeliverySettingsLoaded(true);
      });

    const interval = setInterval(() => setIsScannerPaused(scannerService.isPaused()), 8000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  // Delivery fee helpers. The per-sale checkbox only exists when the shop
  // setting is on; a restored draft must never keep a hidden delivery line.
  const deliveryItem = deliveryEnabled ? cart.find(isDeliveryLine) : undefined;
  const isDeliveryActive = !!deliveryItem;
  const deliveryFeeInput = deliveryItem ? deliveryItem.unit_price : defaultDeliveryFee;

  useEffect(() => {
    if (!deliverySettingsLoaded || deliveryEnabled) return;
    setCart(prev => prev.some(isDeliveryLine) ? prev.filter(item => !isDeliveryLine(item)) : prev);
  }, [deliverySettingsLoaded, deliveryEnabled, cart, setCart]);

  const handleToggleDelivery = (checked: boolean) => {
    if (!deliveryEnabled) return;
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
      setCart(prev => [...prev.filter(item => !isDeliveryLine(item)), newDeliveryItem]);
    } else {
      setCart(prev => prev.filter(item => !isDeliveryLine(item)));
    }
  };

  const handleUpdateDeliveryFee = (fee: number) => {
    if (!deliveryEnabled) return;
    setCart(prev => prev.map(item => isDeliveryLine(item) ? { ...item, unit_price: fee } : item));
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
  const previousCartLengthRef = useRef(0);

  // Customer Search & Quick Create
  const [isCreateCustomerOpen, setIsCreateCustomerOpen] = useState(false);
  const [isHeldCartsModalOpen, setIsHeldCartsModalOpen] = useState(false);
  const { count: heldCartCount, holdCart } = useHeldCarts();
  const [priceWarning, setPriceWarning] = useState<string | null>(null);

  const [showImages, setShowImages] = useState<boolean>(() => {
    return localStorage.getItem('jazira_pos_show_images') !== 'false';
  });
  const toggleShowImages = () => {
    setShowImages(prev => {
      const next = !prev;
      localStorage.setItem('jazira_pos_show_images', String(next));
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

  // Desktop checkout: one fast exact-cash path, one detailed modal path.
  const [isDirectSubmitting, setIsDirectSubmitting] = useState<boolean>(false);
  const isDirectSubmittingRef = useRef<boolean>(false);
  const fastCashCheckoutRef = useRef<() => void>(() => {});
  const [lastSaleNotification, setLastSaleNotification] = useState<{
    saleId: string;
    receiptNumber: string;
    totalTTC: number;
    changeDue: number;
    paymentMode: string;
    printStatus?: 'PENDING' | 'PRINTED' | 'FAILED';
    negativeStockItems?: NegativeStockItem[];
  } | null>(null);
  const negativeStockNotification = lastSaleNotification?.negativeStockItems || [];
  const [clearedCartSnapshot, setClearedCartSnapshot] = useState<{
    items: CartItem[];
    saleDiscount: number;
    saleDiscountInput: string;
  } | null>(null);
  const undoTimerRef = useRef<number | null>(null);

  // Live scale weight & stability
  useEffect(() => {
    if (lastSaleNotification) {
      const timer = setTimeout(() => setLastSaleNotification(null), 10000);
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

  // The countertop flow starts and continues at the search field: type or scan,
  // add items, and keep the keyboard focus ready for the next code.
  useEffect(() => {
    const timer = setTimeout(() => searchInputRef.current?.focus(), 80);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const grew = cart.length > previousCartLengthRef.current;
    previousCartLengthRef.current = cart.length;
    if (!grew) return;
    const timer = setTimeout(() => searchInputRef.current?.focus(), 80);
    return () => clearTimeout(timer);
  }, [cart.length]);

  const handleFastCashCheckout = async () => {
    if (isDirectSubmittingRef.current) return;
    if (cart.length === 0) return;

    if (!activeSession || activeSession.status !== 'OPEN') {
      if (onOpenSessionModal) onOpenSessionModal();
      return;
    }

    const total = totals.totalTTC;
    const tenderPayload = buildPaymentPayload(total, total, 0, 0);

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

        // Exact cash always opens the drawer. Printing is hardware-only and
        // must never open a blocking receipt modal during fast checkout.
        onPopDrawer();

        const printPayload = buildReceiptSalePayload({
          saleId: result.sale_id,
          receiptNumber: result.receipt_number,
          cart,
          customer: selectedCustomer,
          totals,
          saleDiscount,
          tender: tenderPayload,
          changeDue: 0,
          sessionId: activeSession.id
        });

        setLastSaleNotification({
          saleId: result.sale_id,
          receiptNumber: result.receipt_number,
          totalTTC: total,
          changeDue: 0,
          paymentMode: 'CASH',
          printStatus: 'PENDING',
          negativeStockItems: result.negative_stock_items
        });

        void printReceiptSilently(printPayload).then(printResult => {
          setLastSaleNotification(prev => (
            prev && prev.receiptNumber === result.receipt_number
              ? { ...prev, printStatus: printResult.ok ? 'PRINTED' : 'FAILED' }
              : prev
          ));
        });

        // Clear cart and the persisted draft synchronously.
        clearCart();
        setSaleDiscountInput('');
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

  // The global key listener reads the latest cart/totals through this ref;
  // reattaching the listener on every quantity edit is unnecessary.
  fastCashCheckoutRef.current = handleFastCashCheckout;

  // Global POS Hotkeys (F1: Search, F2: Quick Add, F3: Price Lookup, F4: Client, F5: Refund, F11: Detailed checkout, F12: Fast cash)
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
      } else if (e.key === 'F6' && capabilities.bookshop) {
        e.preventDefault();
        setIsQuickCopyOpen(true);
      } else if (e.key === 'F7') {
        e.preventDefault();
        setIsSchoolBundleOpen(true);
      } else if (e.key === 'F11') {
        e.preventDefault();
        if (cart.length > 0) {
          setIsCheckoutOpen(true);
        }
      } else if (e.key === 'F12') {
        e.preventDefault();
        void fastCashCheckoutRef.current();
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
    setClearedCartSnapshot({
      items: cart,
      saleDiscount,
      saleDiscountInput
    });
    setCart([]);
    setSaleDiscount(0);
    setSaleDiscountInput('');

    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
    }
    undoTimerRef.current = window.setTimeout(() => {
      setClearedCartSnapshot(null);
      undoTimerRef.current = null;
    }, 8000);
  };

  const handleUndoClearCart = () => {
    if (!clearedCartSnapshot) return;
    if (cart.length > 0) {
      setClearedCartSnapshot(null);
      return;
    }
    setCart(clearedCartSnapshot.items);
    setSaleDiscount(clearedCartSnapshot.saleDiscount);
    setSaleDiscountInput(clearedCartSnapshot.saleDiscountInput);
    setClearedCartSnapshot(null);
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
  };

  useEffect(() => {
    if (!clearedCartSnapshot || cart.length === 0) return;
    setClearedCartSnapshot(null);
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
  }, [cart.length, clearedCartSnapshot]);

  useEffect(() => () => {
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
    }
  }, []);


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

      {/* MAIN TWO-COLUMN BODY */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* LEFT COLUMN: Products Browser (60% width) */}
        <DesktopCatalog
          searchInputRef={searchInputRef}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onSearchKeyDown={handleSearchKeyDown}
          scannerHardwareConnected={hardware.scannerConnected}
          isScannerPaused={isScannerPaused}
          showImages={showImages}
          onToggleImages={toggleShowImages}
          capabilities={capabilities}
          onOpenCamera={() => setIsCameraOpen(true)}
          onOpenPriceLookup={() => setIsPriceLookupOpen(true)}
          onOpenCopies={() => setIsQuickCopyOpen(true)}
          onOpenPacks={() => setIsSchoolBundleOpen(true)}
          onOpenQuickAdd={() => setIsQuickAddOpen(true)}
          onOpenRefunds={() => setIsRefundOpen(true)}
          onOpenHardware={() => setIsHardwareOpen(true)}
          onRefreshData={onRefreshData}
          categories={categories}
          selectedCategory={selectedCategory}
          onSelectCategory={setSelectedCategory}
          familyGroups={familyGroups}
          onSelectFamily={handleFamilyTileClick}
        />

      {/* RIGHT COLUMN: Persistent Cart & Terminal (40% width) */}
      <DesktopCartPanel
        activeSession={activeSession}
        cart={cart}
        products={products}
        selectedCustomer={selectedCustomer}
        heldCartCount={heldCartCount}
        manufacturingEnabled={capabilities.manufacturing}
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
        onCloseCustomerDropdown={() => setIsCustomerDropdownOpen(false)}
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
        onReprintReceipt={onPrintReceipt}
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
        deliveryEnabled={deliveryEnabled}
        isDeliveryActive={isDeliveryActive}
        onToggleDelivery={handleToggleDelivery}
        deliveryFeeInput={deliveryFeeInput}
        onUpdateDeliveryFee={handleUpdateDeliveryFee}
        vatPercentLabel={vatPercentLabel}
        isDirectSubmitting={isDirectSubmitting}
        onFastCash={handleFastCashCheckout}
        onOpenCheckout={() => {
          if (cart.length > 0) {
            setIsCheckoutOpen(true);
          }
        }}
      />
      </div>

      {clearedCartSnapshot && (
        <PosUndoToast
          message="Panier vidé"
          actionLabel="Annuler"
          onUndo={handleUndoClearCart}
          onDismiss={() => setClearedCartSnapshot(null)}
        />
      )}

      {/* Shared Modals */}
      <QuickAddModal
        isOpen={isQuickAddOpen}
        onClose={() => setIsQuickAddOpen(false)}
        onAddItem={item => setCart(prev => [...prev, item])}
      />

      {capabilities.bookshop && (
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

      <HardwareStatusModal
        isOpen={isHardwareOpen}
        onClose={() => setIsHardwareOpen(false)}
        hardware={hardware}
      />
    </div>
  );
};

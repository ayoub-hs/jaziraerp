import React, { useState, useEffect, useRef, useMemo } from 'react';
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
  BookOpen,
  Banknote,
  Printer,
  RefreshCw,
  Truck,
  Image as ImageIcon,
  Sparkles,
  FileText
} from 'lucide-react';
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
import { calculateCartTotals, buildPaymentPayload, getProductPriceForCustomer, getProductPackPrice, calculateContainersNeeded, recalculateCartForCustomer, getPriceSourceLabel } from '../../utils/cart.js';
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
import { heldCartsService, type HeldCart, type PriceDiscrepancy } from '../../services/heldCartsService.js';
import { isModuleEnabled } from '../../services/modules.js';
import { getEnabledPaymentMethods } from '../../services/paymentMethods.js';
import type { PaymentMethod } from '../../../shared/paymentMethods.js';

import { scannerService } from '../../services/hardware/scanner.js';
import { usePersistentCart } from '../../hooks/usePersistentCart.js';
import { validateBarcode } from '../../utils/barcodeValidator.js';
import { BufferedNumberInput } from '../shared/BufferedNumberInput.js';
import { CreateCustomerModal } from '../backoffice/CreateCustomerModal.js';

const ScaleIcon: React.FC<{ className?: string }> = ({ className = 'w-3.5 h-3.5' }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 3v18" />
    <path d="M6 7l6-4 6 4" />
    <path d="M3 13l3-6 3 6a3 3 0 0 1-6 0z" />
    <path d="M15 13l3-6 3 6a3 3 0 0 1-6 0z" />
  </svg>
);

const ItemDiscountInput: React.FC<{
  currentDiscount: number;
  onUpdate: (amount: number) => void;
}> = ({ currentDiscount, onUpdate }) => {
  const [val, setVal] = useState<string>(currentDiscount > 0 ? String(currentDiscount) : '');

  useEffect(() => {
    setVal(currentDiscount > 0 ? String(currentDiscount) : '');
  }, [currentDiscount]);

  return (
    <input
      type="number"
      step="0.1"
      min="0"
      value={val}
      onFocus={e => e.target.select()}
      onChange={e => {
        const sanitized = sanitizeNumericInput(e.target.value);
        setVal(sanitized);
        onUpdate(Math.max(0, parseFloat(sanitized) || 0));
      }}
      placeholder="0.000"
      className="w-16 px-1.5 py-0.5 text-xs font-mono font-bold border border-surface-container-highest rounded focus:outline-none focus:border-primary bg-surface-container text-on-surface"
    />
  );
};

const DeliveryFeeInput: React.FC<{
  currentFee: number;
  onUpdate: (fee: number) => void;
}> = ({ currentFee, onUpdate }) => {
  const [val, setVal] = useState<string>(currentFee > 0 ? String(currentFee) : '');

  useEffect(() => {
    setVal(currentFee > 0 ? String(currentFee) : '');
  }, [currentFee]);

  return (
    <input
      type="number"
      step="0.5"
      min="0"
      value={val}
      onFocus={e => e.target.select()}
      onChange={e => {
        const sanitized = sanitizeNumericInput(e.target.value);
        setVal(sanitized);
        onUpdate(Math.max(0, parseFloat(sanitized) || 0));
      }}
      placeholder="7.000"
      className="w-20 px-2 py-0.5 text-xs text-right font-mono font-bold border border-surface-container-high rounded-lg focus:outline-none focus:border-primary bg-surface-container text-on-surface"
    />
  );
};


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
  const [heldCartCount, setHeldCartCount] = useState<number>(() => heldCartsService.getHeldCartCount());
  const [priceWarning, setPriceWarning] = useState<string | null>(null);

  useEffect(() => {
    const handleHeldChanged = () => setHeldCartCount(heldCartsService.getHeldCartCount());
    window.addEventListener('held-carts-changed', handleHeldChanged);
    return () => window.removeEventListener('held-carts-changed', handleHeldChanged);
  }, []);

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
      heldCartsService.holdCart(cart, selectedCustomer, saleDiscount);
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
        total_discount: saleDiscount,
        subtotal_ht: totals.subtotalHT,
        tva_rate: totals.tvaRate,
        tva_amount: totals.tvaAmount,
        tax_breakdown: totals.taxBreakdown,
        total_ttc: totals.totalTTC,
        cash_paid: tenderPayload.cash_paid,
        cash_tendered: tenderPayload.cash_tendered !== undefined ? tenderPayload.cash_tendered : tenderPayload.cash_paid,
        wallet_paid: tenderPayload.wallet_paid || 0,
        credit_amount: tenderPayload.credit_amount || 0,
        check_paid: tenderPayload.check_paid || 0,
        card_paid: tenderPayload.card_paid || 0,
        traite_paid: tenderPayload.traite_paid || 0,
        transfer_paid: tenderPayload.transfer_paid || 0
      };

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

  // Scanner ownership is scoped to the POS view: the global key listener must
  // not stay attached while the back-office (or another view) is open.
  useEffect(() => {
    scannerService.start();
    return () => scannerService.stop();
  }, []);

  // Global Keyboard Wedge Scanner Listener
  useEffect(() => {
    const unsubscribeScan = scannerService.onScan((scannedCode) => {
      handleBarcodeScanned(scannedCode);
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
      setSaleDiscountInput('');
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
      <div className="px-3 py-1.5 bg-surface-container border-b border-surface-container-high flex items-center justify-between gap-2 shrink-0 select-none overflow-x-auto text-xs">
        {/* Left: Hardware Peripherals & Live Scale */}
        <div className="flex items-center gap-3 shrink-0">
          {/* Mettler Toledo CS300 Live Scale Indicator */}
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-surface-container-lowest border border-surface-container-highest/60 font-mono text-pos-caption shadow-xs">
            <ScaleIcon className="w-3.5 h-3.5 text-secondary shrink-0" />
            <span className="font-bold text-secondary">CS300</span>
            <span className="text-on-surface-variant/60">•</span>
            <span className="font-bold text-primary">{isScaleStable ? 'STABLE' : 'PESÉE'} : {scaleNetWeight.toFixed(3)} kg</span>
            <span className="text-pos-badge text-on-surface-variant hidden sm:inline">(Tare: 0.000)</span>
          </div>

          {/* Peripherals Status Badges */}
          <div className="flex items-center gap-2 text-pos-caption">
            {/* Scanner Status */}
            <div
              className={`flex items-center gap-1 px-2 py-0.5 rounded font-semibold border ${
                scannerHardwareConnected
                  ? !isScannerPaused
                    ? 'bg-primary/10 text-primary border-primary/30'
                    : 'bg-amber-500/10 text-amber-400 border-amber-500/20'
                  : 'bg-surface-container-high text-on-surface-variant border-surface-container-highest'
              }`}
              title={scannerHardwareConnected ? (!isScannerPaused ? 'Scanner USB branché' : 'Scanner en pause') : 'Scanner déconnecté'}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${scannerHardwareConnected && !isScannerPaused ? 'bg-primary animate-pulse' : 'bg-on-surface-variant/50'}`} />
              <span>SCAN: {scannerHardwareConnected ? (!isScannerPaused ? 'OK' : 'PAUSE') : 'DISPO'}</span>
            </div>

            {/* Printer 80mm Status */}
            <div
              className={`flex items-center gap-1 px-2 py-0.5 rounded font-semibold border ${
                printerConnected
                  ? 'bg-secondary/10 text-secondary border-secondary/30'
                  : 'bg-surface-container-high text-on-surface-variant border-surface-container-highest'
              }`}
              title={printerConnected ? 'Imprimante thermique 80mm prête' : 'Imprimante non détectée'}
            >
              <Printer className="w-3 h-3 text-secondary" />
              <span>TICKET 80 mm</span>
            </div>

            {/* Cash Drawer Status */}
            <div
              onClick={onPopDrawer}
              className={`flex items-center gap-1 px-2 py-0.5 rounded font-semibold border cursor-pointer hover:bg-surface-container-highest transition-colors ${
                drawerConnected
                  ? 'bg-primary/10 text-primary border-primary/30'
                  : 'bg-surface-container-high text-on-surface-variant border-surface-container-highest'
              }`}
              title="Cliquer pour éjecter le tiroir-caisse"
            >
              <span className={`w-1.5 h-1.5 rounded-full ${drawerConnected ? 'bg-primary' : 'bg-on-surface-variant/50'}`} />
              <span>TIROIR</span>
            </div>
          </div>
        </div>

        {/* Right: Tactile Function Key Chips */}
        <div className="flex items-center gap-1 text-pos-caption shrink-0 font-medium">
          <button
            type="button"
            onClick={() => {
              searchInputRef.current?.focus();
              searchInputRef.current?.select();
            }}
            className="px-2 py-0.5 rounded bg-surface-container-high hover:bg-surface-bright text-on-surface border border-surface-container-highest transition-colors"
          >
            <strong className="text-primary font-mono">[F1]</strong> Vente
          </button>
          <button
            type="button"
            onClick={() => setIsQuickAddOpen(true)}
            className="px-2 py-0.5 rounded bg-surface-container-high hover:bg-surface-bright text-on-surface border border-surface-container-highest transition-colors"
          >
            <strong className="text-primary font-mono">[F2]</strong> Ajout
          </button>
          <button
            type="button"
            onClick={() => setIsPriceLookupOpen(true)}
            className="px-2 py-0.5 rounded bg-surface-container-high hover:bg-surface-bright text-on-surface border border-surface-container-highest transition-colors"
          >
            <strong className="text-secondary font-mono">[F3]</strong> Vérif
          </button>
          <button
            type="button"
            onClick={() => {
              setIsCustomerDropdownOpen(true);
              customerSearchInputRef.current?.focus();
            }}
            className="px-2 py-0.5 rounded bg-surface-container-high hover:bg-surface-bright text-on-surface border border-surface-container-highest transition-colors"
          >
            <strong className="text-primary font-mono">[F4]</strong> Client
          </button>
          <button
            type="button"
            onClick={() => setInlinePaymentMode('CASH')}
            className={`px-2 py-0.5 rounded border transition-colors ${
              inlinePaymentMode === 'CASH'
                ? 'bg-primary/20 text-primary border-primary font-bold'
                : 'bg-surface-container-high hover:bg-surface-bright text-on-surface border-surface-container-highest'
            }`}
          >
            <strong className="font-mono">[F8]</strong> Espèces
          </button>
          {hasPaymentMethod('CARD') && (
            <button
              type="button"
              onClick={() => setInlinePaymentMode('CARD')}
              className={`px-2 py-0.5 rounded border transition-colors ${
                inlinePaymentMode === 'CARD'
                  ? 'bg-secondary/20 text-secondary border-secondary font-bold'
                  : 'bg-surface-container-high hover:bg-surface-bright text-on-surface border-surface-container-highest'
              }`}
            >
              <strong className="font-mono">[F9]</strong> Carte
            </button>
          )}
          <button
            type="button"
            onClick={handleDirectValidateSale}
            disabled={cart.length === 0}
            className="px-2.5 py-0.5 rounded bg-primary-container text-on-primary-container hover:bg-primary border border-primary/40 font-bold transition-all shadow-xs disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <strong className="font-mono">[F12/↵]</strong> Valider
          </button>
        </div>
      </div>

      {/* MAIN TWO-COLUMN BODY */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* LEFT COLUMN: Products Browser (60% width) */}
        <div className="w-7/12 flex flex-col border-r border-surface-container-high bg-surface-container-low overflow-hidden">
        {/* Top Filter Bar */}
        <div className="p-3 border-b border-surface-container-high space-y-2.5 bg-surface-container/60">
          <div className="flex items-center gap-2">
            {/* Search Input with Shortcut badge */}
            <div className="relative flex-1 flex items-center">
              <Search className="w-4 h-4 text-on-surface-variant absolute left-3 pointer-events-none" />
              <input
                ref={searchInputRef}
                data-scanner-input="true"
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder="Rechercher des produits ou scanner code-barres... (F1 / /)"
                className="w-full pl-9 pr-14 py-2 text-xs sm:text-sm bg-surface-container-lowest border border-surface-container-high rounded-xl text-on-surface placeholder:text-on-surface-variant/50 focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none transition-all"
              />
              <div className="absolute right-2.5 flex items-center pointer-events-none">
                <kbd className="px-2 py-0.5 text-pos-badge font-semibold text-on-surface-variant bg-surface-container-high border border-surface-container-highest rounded shadow-xs font-mono">/</kbd>
              </div>
            </div>

            {/* Laser Scanner Active Badge */}
            <div
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl border shadow-xs shrink-0 ${
                scannerHardwareConnected
                  ? !isScannerPaused
                    ? 'bg-surface-container-lowest text-primary border-surface-container-high'
                    : 'bg-amber-500/10 text-amber-400 border-amber-500/20'
                  : 'bg-surface-container text-on-surface-variant border-surface-container-high'
              }`}
              title={
                scannerHardwareConnected
                  ? !isScannerPaused
                    ? 'Scanner code-barres USB matériel branché et actif'
                    : 'Scanner code-barres en pause'
                  : 'Scanner USB non branché (saisie manuelle ou caméra active)'
              }
            >
              <BarcodeIcon
                className={`w-4 h-4 ${
                  scannerHardwareConnected
                    ? !isScannerPaused
                      ? 'animate-pulse text-primary'
                      : 'text-amber-400'
                    : 'text-on-surface-variant/60'
                }`}
              />
              <span className="text-pos-badge uppercase tracking-wider font-bold">
                {scannerHardwareConnected
                  ? !isScannerPaused
                    ? 'Scanner Branché'
                    : 'Scanner en Pause'
                  : 'Scanner Non Branché'}
              </span>
            </div>

            {/* Mode Simple Toggle Button */}
            <button
              onClick={toggleSimplePosMode}
              title={simplePosMode ? "Désactiver le mode caisse simplifiée" : "Activer le mode caisse simplifiée (ultra-rapide)"}
              className={`flex items-center gap-1 font-semibold px-2.5 py-2 rounded-xl text-xs border transition-colors shrink-0 ${
                simplePosMode
                  ? 'bg-primary/20 text-primary border-primary/40 shadow-[0_0_12px_rgba(78,222,163,0.25)]'
                  : 'bg-surface-container hover:bg-surface-container-high text-on-surface border-surface-container-high'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-primary" />
              <span className="hidden xl:inline">{simplePosMode ? 'Simple [Actif]' : 'Mode Simple'}</span>
            </button>

            {/* Thumbnail Image Toggle Button */}
            <button
              onClick={toggleShowImages}
              title={showImages ? "Masquer les images des produits" : "Afficher les images des produits"}
              className={`flex items-center gap-1 font-semibold px-2.5 py-2 rounded-xl text-xs border transition-colors shrink-0 ${
                showImages
                  ? 'bg-surface-container hover:bg-surface-container-high text-primary border-surface-container-high'
                  : 'bg-surface-container hover:bg-surface-container-high text-on-surface-variant border-surface-container-high opacity-70'
              }`}
            >
              <ImageIcon className="w-3.5 h-3.5 text-on-surface-variant" />
              <span className="hidden xl:inline">{showImages ? 'Photos ON' : 'Photos OFF'}</span>
            </button>

            {!simplePosMode && (
              <>
                {/* Camera Scan Button */}
                <button
                  onClick={() => setIsCameraOpen(true)}
                  title="Scanner code-barres caméra"
                  className="flex items-center gap-1 bg-surface-container hover:bg-surface-container-high text-on-surface font-semibold px-2.5 py-2 rounded-xl text-xs border border-surface-container-high transition-colors shrink-0"
                >
                  <Camera className="w-3.5 h-3.5 text-on-surface-variant" />
                  <span className="hidden xl:inline">Caméra</span>
                </button>

                {/* Quick Price/Stock Lookup Button */}
                <button
                  onClick={() => setIsPriceLookupOpen(true)}
                  title="Vérifier prix et stock [F3 / Ctrl+L]"
                  className="flex items-center gap-1 bg-surface-container hover:bg-surface-container-high text-secondary font-semibold px-2.5 py-2 rounded-xl text-xs border border-surface-container-high transition-colors shrink-0"
                >
                  <HelpCircle className="w-3.5 h-3.5 text-secondary" />
                  <span className="hidden xl:inline">Vérif Prix [F3]</span>
                </button>

                {/* Quick Photocopies / Print Button */}
                {isModuleEnabled('bookshop') && (
                  <button
                    onClick={() => setIsQuickCopyOpen(true)}
                    title="Photocopies & Tirages [F6]"
                    className="flex items-center gap-1 bg-surface-container hover:bg-surface-container-high text-tertiary font-semibold px-2.5 py-2 rounded-xl text-xs border border-surface-container-high transition-colors shrink-0"
                  >
                    <Copy className="w-3.5 h-3.5 text-tertiary" />
                    <span className="hidden xl:inline">Copies [F6]</span>
                  </button>
                )}

                {/* Quick Packs / Lots Promotionnels Button */}
                <button
                  onClick={() => setIsSchoolBundleOpen(true)}
                  title="Packs & Lots Promotionnels [F7]"
                  className="flex items-center gap-1 bg-surface-container hover:bg-surface-container-high text-primary font-semibold px-2.5 py-2 rounded-xl text-xs border border-surface-container-high transition-colors shrink-0"
                >
                  <Package className="w-3.5 h-3.5 text-primary" />
                  <span className="hidden xl:inline">Packs [F7]</span>
                </button>
              </>
            )}

            {/* Quick Add Button */}
            <button
              onClick={() => setIsQuickAddOpen(true)}
              className="flex items-center gap-1 bg-primary-container hover:bg-primary text-on-primary-container font-bold px-3 py-2 rounded-xl text-xs transition-colors shrink-0 shadow-[0_0_12px_rgba(16,185,129,0.25)]"
            >
              <Tag className="w-3.5 h-3.5" />
              <span>Ajout Rapide</span>
            </button>

            {!simplePosMode && (
              /* Returns / Refund Button */
              <button
                onClick={() => setIsRefundOpen(true)}
                className="flex items-center gap-1 bg-surface-container hover:bg-surface-container-high text-tertiary font-semibold px-2.5 py-2 rounded-xl text-xs border border-surface-container-high transition-colors shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5 text-tertiary" />
                <span className="hidden xl:inline">Retours</span>
              </button>
            )}
          </div>

          {/* Category Tabs (Tactile Pills) */}
          <div className="flex gap-1.5 overflow-x-auto pb-0.5 scrollbar-none text-xs">
            {categories.map(cat => (
              <button
                key={cat}
                onClick={() => setSelectedCategory(cat)}
                className={`px-3.5 py-1.5 rounded-lg font-semibold whitespace-nowrap transition-all ${
                  selectedCategory === cat
                    ? 'bg-primary-container text-on-primary-container shadow-[0_0_16px_rgba(16,185,129,0.25)] font-bold'
                    : 'bg-surface-container border border-surface-container-high text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high'
                }`}
              >
                {cat === 'ALL' ? 'Tous les articles' : cat}
              </button>
            ))}
          </div>
        </div>

        {/* Products Grid (Grouped by Family) */}
        <div className="flex-1 p-3 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3 content-start">
          {familyGroups.map(group => {
            return (
              <div
                key={group.familyKey}
                onClick={() => handleFamilyTileClick(group)}
                className="product-card group relative flex flex-col justify-between bg-surface-container border border-surface-container-high hover:border-primary/50 hover:bg-surface-container-high hover:shadow-lg p-3 rounded-xl cursor-pointer active:scale-[0.98] transition-all overflow-hidden"
              >
                <div>
                  {/* Visual card header */}
                  {showImages ? (
                    <div className="relative w-full h-24 rounded-lg overflow-hidden mb-2.5 bg-surface-container-lowest flex items-center justify-center border border-surface-container-highest/40">
                      {group.products.find(p => p.image_url)?.image_url ? (
                        <img
                          src={group.products.find(p => p.image_url)!.image_url!}
                          alt={group.familyName}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                          loading="lazy"
                        />
                      ) : (
                        <Package className="w-8 h-8 text-on-surface-variant/30 group-hover:scale-110 group-hover:text-primary transition-all duration-300" />
                      )}
                      <span
                        className={`absolute top-1.5 right-1.5 text-pos-badge font-bold px-2 py-0.5 rounded-full flex items-center gap-1 backdrop-blur-md ${
                          group.totalStock <= 0
                            ? 'bg-error-container/80 text-error border border-error/30'
                            : group.hasLowStock
                            ? 'bg-tertiary-container/40 text-tertiary border border-tertiary/30'
                            : 'bg-surface-container-lowest/80 text-primary border border-primary/20'
                        }`}
                        title="Stock disponible"
                      >
                        {group.hasLowStock && group.totalStock > 0 && <span className="w-1.5 h-1.5 rounded-full bg-tertiary animate-ping" />}
                        {group.totalStock <= 0 ? 'Rupture' : `Stock: ${group.totalStock}`}
                      </span>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-pos-badge text-primary uppercase font-bold tracking-wider truncate max-w-[100px]">
                        {group.category || 'Général'}
                      </span>
                      <span
                        className={`text-pos-badge font-bold px-1.5 py-0.5 rounded ${
                          group.totalStock <= 0
                            ? 'bg-error-container/80 text-error border border-error/30'
                            : group.hasLowStock
                            ? 'bg-tertiary-container/40 text-tertiary border border-tertiary/30'
                            : 'bg-surface-container-lowest text-primary border border-primary/20'
                        }`}
                      >
                        {group.totalStock <= 0 ? 'Rupture' : `Stock: ${group.totalStock}`}
                      </span>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-1 mb-1">
                    <div className="flex items-center gap-1 min-w-0">
                      {group.products.length === 1 && group.products[0]?.barcode && (
                        <span className="text-pos-badge font-mono font-bold bg-surface-container-highest text-on-surface-variant px-1 py-0.2 rounded border border-surface-container-high shrink-0">
                          PLU {group.products[0].barcode.slice(-4)}
                        </span>
                      )}
                      <span className="text-pos-badge text-primary uppercase font-bold tracking-wider truncate">
                        {group.category || 'Général'}
                      </span>
                    </div>
                    {group.products.length > 1 ? (
                      <span className="text-pos-badge font-extrabold bg-primary/10 text-primary border border-primary/30 px-1.5 py-0.5 rounded shrink-0">
                        {group.products.length} tailles
                      </span>
                    ) : (
                      group.products[0]?.size_label && (
                        <span className="text-pos-badge font-extrabold bg-surface-container-high text-on-surface-variant px-1.5 py-0.5 rounded shrink-0">
                          {group.products[0].size_label}
                        </span>
                      )
                    )}
                  </div>
                  <h3 className="text-xs font-bold text-on-surface line-clamp-2 group-hover:text-primary transition-colors">
                    {group.familyName}
                  </h3>
                </div>

                <div className="mt-3 pt-2 border-t border-surface-container-highest/40 flex items-center justify-between">
                  <div>
                    <span className="font-headline font-bold text-sm text-on-surface font-mono tabular-nums">
                      {group.products.length > 1 ? `dès ${formatMoney(group.minPrice)}` : formatMoney(group.minPrice)}
                    </span>
                  </div>

                  <span className="w-7 h-7 rounded-lg bg-surface-container-high group-hover:bg-primary-container group-hover:text-on-primary-container flex items-center justify-center text-on-surface transition-colors shadow-sm">
                    <Plus className="w-4 h-4" />
                  </span>
                </div>
              </div>
            );
          })}

          {familyGroups.length === 0 && (
            <div className="col-span-full py-16 text-center text-on-surface-variant text-xs">
              <Package className="w-8 h-8 stroke-1 text-on-surface-variant/40 mx-auto mb-2" />
              <p>Aucun produit correspondant trouvé.</p>
            </div>
          )}
        </div>

        {/* Bottom Status strip */}
        <div className="flex items-center justify-between px-3.5 py-2 bg-surface-container border-t border-surface-container-high text-on-surface-variant text-pos-caption shrink-0">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onPopDrawer}
              className="flex items-center gap-1.5 hover:text-on-surface transition-colors cursor-pointer"
              title={drawerConnected ? "Cliquer pour éjecter le tiroir-caisse (ou F8)" : "Tiroir-caisse non branché"}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  drawerConnected ? 'bg-primary animate-pulse' : 'bg-surface-container-highest border border-on-surface-variant/40'
                }`}
              ></span>
              <span className={drawerConnected ? 'text-on-surface font-medium' : 'text-on-surface-variant'}>
                {drawerConnected ? 'Tiroir caisse prêt' : 'Tiroir caisse non branché'}
              </span>
            </button>
            <span>•</span>
            <span
              className="flex items-center gap-1.5"
              title={printerConnected ? 'Imprimante thermique connectée' : 'Imprimante thermique non branchée'}
            >
              <Printer
                className={`w-3.5 h-3.5 ${
                  printerConnected ? 'text-secondary' : 'text-on-surface-variant/60'
                }`}
              />
              <span className={printerConnected ? 'text-on-surface font-medium' : 'text-on-surface-variant'}>
                {printerConnected ? 'Imprimante prête' : 'Imprimante non branchée'}
              </span>
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span>Catalogue v4.28</span>
            <span className="text-on-surface-variant/40">|</span>
            <button onClick={onRefreshData} className="hover:text-primary transition-colors flex items-center gap-1">
              <RefreshCw className="w-3 h-3" />
              <span>Rafraîchir stocks</span>
            </button>
          </div>
        </div>
      </div>

      {/* RIGHT COLUMN: Persistent Cart & Terminal (40% width) */}
      <div className="w-5/12 flex flex-col min-h-0 bg-surface-container-low overflow-hidden shadow-2xl border-l border-surface-container-high">
        {/* Ticket & Customer Header Bar */}
        <div className="p-3 bg-surface-container border-b border-surface-container-high shrink-0 space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-1 rounded-lg bg-surface-container-high font-headline text-xs font-bold text-primary border border-surface-container-highest">
                #{activeSession?.session_number?.slice(-4) || '1084'}
              </span>
              <div className="flex flex-col">
                <span className="font-bold text-xs text-on-surface">Vente Comptoir</span>
                <span className="text-pos-badge text-on-surface-variant">Ticket direct • Caisse</span>
              </div>
            </div>

            {/* Hold, Pending Carts & Clear Action Buttons */}
            <div className="flex items-center gap-1.5 shrink-0">
              {isModuleEnabled('manufacturing') && (
                <button
                  type="button"
                  onClick={() => setIsContainerTxOpen(true)}
                  className="text-xs font-semibold text-tertiary hover:text-on-surface bg-surface-container-high hover:bg-surface-bright border border-surface-container-highest p-1.5 rounded-lg transition-colors flex items-center gap-1"
                  title="Consignes (prêts & retours)"
                >
                  <Box className="w-3.5 h-3.5 text-tertiary" />
                  <span className="hidden 2xl:inline">Consignes</span>
                </button>
              )}
              {cart.length > 0 && (
                <button
                  type="button"
                  onClick={handleHoldCart}
                  aria-label="En attente"
                  className="text-xs font-semibold text-on-surface hover:text-primary bg-surface-container-high hover:bg-surface-bright border border-surface-container-highest p-1.5 rounded-lg transition-colors flex items-center gap-1 shadow-xs"
                  title="Mettre ce panier en attente pour servir un autre client"
                >
                  <PauseCircle className="w-3.5 h-3.5 text-tertiary" />
                  <span className="hidden 2xl:inline">En attente</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsHeldCartsModalOpen(true)}
                className={`text-xs font-bold px-2 py-1.5 rounded-lg transition-colors flex items-center gap-1 border shadow-xs ${
                  heldCartCount > 0
                    ? 'bg-tertiary-container text-on-tertiary border-tertiary'
                    : 'bg-surface-container-high text-on-surface-variant border-surface-container-highest hover:text-on-surface'
                }`}
                title="Paniers en attente"
              >
                <Clock className="w-3.5 h-3.5" />
                <span>Paniers ({heldCartCount})</span>
              </button>
              {cart.length > 0 && (
                <button
                  onClick={handleClearCart}
                  className="text-xs font-semibold text-error hover:bg-error-container/30 border border-transparent hover:border-error/30 p-1.5 rounded-lg transition-colors"
                  title="Vider le panier"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Customer Selection Card */}
          <div className="flex items-center justify-between p-2 rounded-lg bg-surface-container-lowest text-on-surface border border-surface-container-high">
            {selectedCustomer ? (
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <div className="w-7 h-7 rounded-full bg-secondary-container text-secondary flex items-center justify-center font-bold text-xs shrink-0 ring-1 ring-secondary/30">
                  {selectedCustomer.name.slice(0, 2).toUpperCase()}
                </div>
                <div className="flex flex-col min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-bold text-on-surface truncate" title={selectedCustomer.name}>
                      {selectedCustomer.name}
                    </span>
                    <span className="text-pos-badge font-bold bg-secondary/15 text-secondary px-1.5 py-0.2 rounded border border-secondary/30 shrink-0">
                      {selectedCustomer.type}{selectedCustomer.reseller_discount_percent ? ` -${selectedCustomer.reseller_discount_percent}%` : ''}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-pos-badge text-on-surface-variant">
                    {(selectedCustomer.wallet_balance || 0) > 0 && (
                      <span className="text-secondary font-semibold">Solde: {formatMoney(selectedCustomer.wallet_balance)}</span>
                    )}
                    {(selectedCustomer.total_debt || 0) > 0 && (
                      <span className="text-tertiary font-bold">Dette: {formatMoney(selectedCustomer.total_debt)}</span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCustomer(null);
                    setCustomerSearchTerm('');
                  }}
                  className="text-on-surface-variant hover:text-error p-1 rounded-lg hover:bg-surface-container transition-colors shrink-0"
                  title="Désélectionner le client"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <div className="relative flex-1 flex items-center justify-between gap-2" ref={customerDropdownRef}>
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface-variant pointer-events-none" />
                  <input
                    ref={customerSearchInputRef}
                    type="text"
                    placeholder="Rechercher client (nom, tél... [F4])"
                    value={customerSearchTerm}
                    onChange={e => {
                      setCustomerSearchTerm(e.target.value);
                      setIsCustomerDropdownOpen(true);
                    }}
                    onFocus={() => setIsCustomerDropdownOpen(true)}
                    className="w-full text-xs pl-8 pr-2.5 py-1.5 border border-surface-container-high rounded-lg focus:border-primary focus:outline-none bg-surface-container font-medium text-on-surface placeholder:text-on-surface-variant/50"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => setIsCreateCustomerOpen(true)}
                  className="text-xs font-semibold text-primary hover:text-on-primary-container bg-primary/10 hover:bg-primary/20 border border-primary/30 px-2.5 py-1.5 rounded-lg transition-colors flex items-center gap-1 shrink-0"
                  title="Créer un nouveau client"
                >
                  <UserPlus className="w-3.5 h-3.5 text-primary" />
                  <span className="hidden sm:inline">+ Client</span>
                </button>

                {isCustomerDropdownOpen && (
                  <div className="absolute top-full left-0 right-0 mt-1 bg-surface-container-high border border-surface-container-highest rounded-xl shadow-2xl z-50 max-h-64 overflow-y-auto divide-y divide-surface-container-highest">
                    <div
                      onClick={() => {
                        setSelectedCustomer(null);
                        setIsCustomerDropdownOpen(false);
                        setCustomerSearchTerm('');
                      }}
                      className="p-2.5 text-xs font-semibold hover:bg-surface-container cursor-pointer flex items-center justify-between text-on-surface-variant"
                    >
                      <span>Passager / Vente au détail</span>
                      <span className="text-pos-badge text-on-surface-variant/60">Sans compte</span>
                    </div>
                    {filteredCustomers.length === 0 ? (
                      <div className="p-4 text-xs text-on-surface-variant text-center">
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
                          className="p-2.5 hover:bg-surface-container cursor-pointer transition-colors"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-on-surface truncate">{c.name}</span>
                            <span className="text-pos-badge font-semibold bg-surface-container text-on-surface-variant px-1.5 py-0.5 rounded border border-surface-container-highest shrink-0">
                              {c.type}{c.reseller_discount_percent ? ` -${c.reseller_discount_percent}%` : ''}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 mt-0.5 text-pos-caption text-on-surface-variant">
                            {c.phone && <span>{c.phone}</span>}
                            {(c.total_debt || 0) > 0 && (
                              <span className="text-tertiary font-bold">Dette: {formatMoney(c.total_debt)}</span>
                            )}
                            {(c.wallet_balance || 0) > 0 && (
                              <span className="text-secondary font-semibold">Solde: {formatMoney(c.wallet_balance)}</span>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Sale Completion Notification Toast */}
        {lastSaleNotification && (
          <div className={`mx-3 mt-2 p-3 rounded-xl border shadow-xl flex items-center justify-between gap-2 animate-in fade-in slide-in-from-top-2 duration-200 ${
            negativeStockNotification.length > 0
              ? 'bg-tertiary-container/30 text-tertiary border-tertiary/50'
              : 'bg-primary-container text-on-primary-container border-primary/40'
          }`}>
            <div className="flex items-center gap-2">
              {negativeStockNotification.length > 0 ? (
                <AlertTriangle className="w-5 h-5 shrink-0" />
              ) : (
                <CheckCircle2 className="w-5 h-5 text-on-primary-container shrink-0" />
              )}
              <div>
                <div className="text-xs font-bold">
                  Vente #{lastSaleNotification.receiptNumber} validée
                  {negativeStockNotification.length > 0 ? ' — stock négatif' : ' !'}
                </div>
                <div className="text-pos-caption opacity-90">
                  Total : {formatMoney(lastSaleNotification.totalTTC)}
                  {lastSaleNotification.changeDue > 0 && (
                    <span className="font-extrabold underline ml-1.5">
                      • RENDU : {formatMoney(lastSaleNotification.changeDue)}
                    </span>
                  )}
                </div>
                {negativeStockNotification.length > 0 && (
                  <div className="text-pos-caption font-semibold mt-0.5">
                    {negativeStockNotification
                      .map(item => `${item.name} (reste ${item.stock_after.toFixed(3)})`)
                      .join(' · ')}
                  </div>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setLastSaleNotification(null)}
              className="p-1 rounded-lg hover:bg-black/20"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Cart Item Column Headers */}
        <div className="grid grid-cols-12 gap-1 px-3 py-1.5 text-pos-badge font-bold uppercase tracking-wider text-on-surface-variant border-b border-surface-container-high bg-surface-container/60 shrink-0 select-none">
          <span className="col-span-6">Désignation</span>
          <span className="col-span-3 text-center">Quantité</span>
          <span className="col-span-3 text-right">P.U / Total</span>
        </div>

        {/* Cart Item Rows */}
        <div className="flex-1 min-h-0 p-2.5 overflow-y-auto space-y-2">
          {cart.map(item => (
            <div key={item.cart_item_id} className="cart-row p-2.5 rounded-xl bg-surface-container border border-surface-container-high/60 hover:border-surface-container-highest transition-colors space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex-1 min-w-0 flex items-center gap-1.5">
                  <h4 className="text-pos-name font-bold text-on-surface line-clamp-2 leading-snug" title={item.name}>
                    {item.name}
                  </h4>
                  {item.size_label && (
                    <span className="text-pos-badge font-bold bg-surface-container-high text-on-surface-variant px-1.5 py-0.5 rounded border border-surface-container-highest shrink-0">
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
                        <span className="text-pos-badge font-bold text-error bg-error-container/30 border border-error/40 px-1.5 py-0.5 rounded shrink-0" title="Rupture de stock en magasin">
                          Rupture
                        </span>
                      );
                    }
                    if (totalUnitsOrdered > prod.stock_quantity) {
                      return (
                        <span className="text-pos-badge font-bold text-tertiary bg-tertiary-container/30 border border-tertiary/40 px-1.5 py-0.5 rounded shrink-0" title="Quantité supérieure au stock disponible">
                          Dispo: {prod.stock_quantity}
                        </span>
                      );
                    }
                    return null;
                  })()}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {/* Quantity Stepper */}
                  <div className="flex items-center border border-surface-container-highest rounded-lg overflow-hidden bg-surface-container-lowest">
                    <button
                      type="button"
                      onClick={() => handleUpdateQuantity(item.cart_item_id, Math.max(0, item.quantity - 1))}
                      className="min-w-[30px] min-h-[30px] flex items-center justify-center hover:bg-surface-container-high text-on-surface font-bold text-xs transition-colors"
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
                      className="w-16 qty-input text-center text-pos-qty font-bold font-mono bg-surface-container-lowest text-on-surface border-x border-surface-container-highest py-1 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => handleUpdateQuantity(item.cart_item_id, item.quantity + 1)}
                      className="min-w-[30px] min-h-[30px] flex items-center justify-center hover:bg-surface-container-high text-on-surface font-bold text-xs transition-colors"
                    >
                      +
                    </button>
                  </div>

                  {/* Total Line & Remove */}
                  <div className="text-right flex items-center gap-1.5">
                    <div className="flex flex-col items-end min-w-[65px]">
                      {(item.discount_amount || 0) > 0 && (
                        <span className="text-pos-badge line-through text-on-surface-variant font-mono">
                          {formatMoney(item.unit_price * item.quantity)}
                        </span>
                      )}
                      <span className="font-headline font-bold text-sm text-on-surface font-mono tabular-nums">
                        {formatMoney(Math.max(0, (item.unit_price * item.quantity) - (item.discount_amount || 0)))}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveItem(item.cart_item_id)}
                      className="text-on-surface-variant hover:text-error min-w-[30px] min-h-[30px] flex items-center justify-center p-1 rounded-lg hover:bg-surface-container-high transition-colors"
                      title="Supprimer la ligne"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Row Line 2: P.U input, Price Source, Pack Selector, Container Loan & Remise buttons */}
              <div className="flex items-center justify-between gap-2 flex-wrap text-xs">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-pos-badge font-semibold text-on-surface-variant">P.U:</span>
                  <BufferedNumberInput
                    step="0.001"
                    min={0}
                    displayDecimals={3}
                    value={item.unit_price}
                    onCommit={val => handleUpdateUnitPrice(item.cart_item_id, val)}
                    className="w-24 px-1.5 py-0.5 text-pos-price font-mono font-bold text-primary bg-surface-container-lowest border border-surface-container-highest rounded focus:border-primary focus:outline-none"
                    title="Modifier le prix unitaire"
                  />
                  <span className="text-pos-badge font-mono text-on-surface-variant">DT</span>
                  <span
                    className={`text-pos-badge font-bold px-1.5 py-0.5 rounded border ${
                      item.price_overridden
                        ? 'bg-tertiary-container/30 text-tertiary border-tertiary/40'
                        : selectedCustomer?.type === 'RESELLER'
                        ? 'bg-secondary-container/30 text-secondary border-secondary/40'
                        : selectedCustomer?.type === 'WHOLESALE'
                        ? 'bg-primary-container/20 text-primary border-primary/40'
                        : 'bg-surface-container-high text-on-surface-variant border-surface-container-highest'
                    }`}
                    title={`Tarification : ${getPriceSourceLabel(item, selectedCustomer)}`}
                  >
                    {getPriceSourceLabel(item, selectedCustomer)}
                  </span>
                  {(() => {
                    const prod = products.find(p => p.id === item.product_id);
                    if (!prod?.pack_sizes || prod.pack_sizes.length === 0) {
                      return item.pack_multiplier > 1 ? (
                        <span className="text-pos-badge text-secondary font-bold">{item.pack_label || `x${item.pack_multiplier} pcs`}</span>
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
                        className="text-pos-badge font-bold text-secondary bg-surface-container-lowest border border-surface-container-highest rounded px-1.5 py-0.5 outline-none cursor-pointer"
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

                <div className="flex items-center gap-1.5 shrink-0">
                  {item.container_type_id && item.loan_container && (
                    <span className="text-pos-badge font-bold px-1.5 py-0.5 rounded bg-tertiary-container/30 text-tertiary border border-tertiary/40" title="Consigne prêtée">
                      Consigne
                    </span>
                  )}
                  {(item.discount_amount || 0) > 0 && (
                    <span className="text-pos-badge font-bold px-1.5 py-0.5 rounded bg-error-container/30 text-error border border-error/40 font-mono" title={`Remise: -${formatMoney(item.discount_amount)}`}>
                      -{formatMoney(item.discount_amount)}
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={() => setEditingOptionsItemId(editingOptionsItemId === item.cart_item_id ? null : item.cart_item_id)}
                    className={`text-pos-badge font-bold px-2 py-0.5 min-h-[28px] min-w-[32px] flex items-center justify-center rounded transition-colors border ${
                      editingOptionsItemId === item.cart_item_id
                        ? 'bg-primary-container text-on-primary-container border-primary'
                        : 'text-on-surface-variant hover:text-on-surface bg-surface-container-high hover:bg-surface-bright border-surface-container-highest'
                    }`}
                    title="Options article (consigne, remise)"
                  >
                    ...
                  </button>
                </div>
              </div>

              {/* Options panel */}
              {editingOptionsItemId === item.cart_item_id && (
                <div className="mt-1 flex items-center justify-between gap-2 bg-surface-container-lowest p-2 rounded-lg border border-surface-container-highest text-xs">
                  <div className="flex items-center gap-2 flex-wrap">
                    {item.container_type_id && (
                      <button
                        type="button"
                        onClick={() => handleToggleContainerLoan(item.cart_item_id)}
                        className={`text-pos-badge font-bold px-2 py-0.5 rounded-full flex items-center gap-1 transition-colors border ${
                          item.loan_container
                            ? 'bg-tertiary-container/40 text-tertiary border-tertiary'
                            : 'bg-surface-container text-on-surface-variant border-surface-container-highest hover:text-on-surface'
                        }`}
                        title={item.loan_container ? "Consigne prêtée (au compte client)" : "Emballage client (pas de consigne prêtée)"}
                      >
                        <Box className="w-3 h-3 text-tertiary" />
                        <span>{item.loan_container ? `Prêt consigne (${calculateContainersNeeded(item.quantity, item.pack_multiplier, item.size_label, item.container_capacity_liters, item.name)} pcs)` : 'Emballage client'}</span>
                      </button>
                    )}
                    <div className="flex items-center gap-1">
                      <span className="text-pos-badge font-bold text-on-surface-variant">Remise (DT):</span>
                      <ItemDiscountInput
                        currentDiscount={item.discount_amount || 0}
                        onUpdate={amount => handleUpdateItemDiscount(item.cart_item_id, amount)}
                      />
                    </div>

                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingOptionsItemId(null)}
                    className="text-pos-badge font-bold text-on-surface-variant hover:text-on-surface bg-surface-container border border-surface-container-highest px-2 py-0.5 rounded"
                  >
                    OK
                  </button>
                </div>
              )}
            </div>
          ))}

          {cart.length === 0 && (
            <div className="h-full flex flex-col items-center justify-center text-on-surface-variant py-12">
              <Package className="w-10 h-10 stroke-1 text-on-surface-variant/30 mb-2" />
              <p className="text-xs font-semibold">Le ticket est vide</p>
              <p className="text-pos-caption text-on-surface-variant/60">Scannez un code-barres ou sélectionnez un article</p>
            </div>
          )}
        </div>

        {/* Totals & Checkout Box */}
        <div className="p-3.5 border-t border-surface-container-high bg-surface-container-lowest space-y-2 shrink-0">
          {/* Global Discount Row */}
          <div className="flex items-center justify-between pb-1.5 border-b border-surface-container-high/60 text-xs">
            <span className="font-semibold text-on-surface-variant flex items-center gap-1">
              <Tag className="w-3.5 h-3.5 text-primary" />
              Remise globale (DT):
            </span>
            <input
              type="number"
              step="0.5"
              min="0"
              value={saleDiscountInput}
              onFocus={e => e.target.select()}
              onChange={e => {
                const sanitized = sanitizeNumericInput(e.target.value);
                setSaleDiscountInput(sanitized);
                setSaleDiscount(Math.max(0, parseFloat(sanitized) || 0));
              }}
              placeholder="0.000"
              className="w-24 px-2 py-0.5 text-xs text-right font-mono font-bold border border-surface-container-high rounded-lg focus:outline-none focus:border-primary bg-surface-container text-on-surface"
            />
          </div>

          {/* Delivery Fee Row */}
          <div className="flex items-center justify-between pb-1.5 border-b border-surface-container-high/60 text-xs">
            <label className="font-semibold text-on-surface-variant flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={isDeliveryActive}
                onChange={e => handleToggleDelivery(e.target.checked)}
                className="w-4 h-4 rounded border-surface-container-highest text-primary focus:ring-primary accent-primary cursor-pointer"
              />
              <Truck className={`w-3.5 h-3.5 ${isDeliveryActive ? 'text-primary' : 'text-on-surface-variant'}`} />
              <span>Livraison</span>
            </label>
            {isDeliveryActive && (
              <div className="flex items-center gap-1">
                <span className="text-pos-badge text-on-surface-variant">Frais:</span>
                <DeliveryFeeInput
                  currentFee={deliveryFeeInput}
                  onUpdate={handleUpdateDeliveryFee}
                />
                <span className="text-pos-badge font-mono text-on-surface-variant">DT</span>
              </div>
            )}
          </div>

          {/* Subtotals & Taxes Breakdown (OmniPOS Tax Ribbon) */}
          <div className="space-y-1.5 text-xs text-on-surface-variant border-t border-surface-container-high/60 pt-2">
            <div className="flex justify-between items-center text-pos-caption pb-1 border-b border-surface-container-high/40">
              <span>Articles ({totals.itemCount} items / {totals.totalPieces} pcs)</span>
              <span className="font-mono text-on-surface font-semibold">{formatMoney(totals.rawTotalTTC)}</span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-pos-caption pb-1 border-b border-surface-container-high/40">
              <div className="flex justify-between items-center">
                <span>Sous-total HT :</span>
                <span className="font-mono text-on-surface font-semibold">{formatMoney(totals.subtotalHT)}</span>
              </div>
              <div className="flex justify-between items-center">
                <span>
                  TVA
                  {totals.tvaRate > 0
                    ? ` (${vatPercentLabel}%)`
                    : totals.tvaAmount > 0
                    ? ' (multi-taux)'
                    : ''}{' '}
                  :
                </span>
                <span className="font-mono text-on-surface font-semibold">{formatMoney(totals.tvaAmount)}</span>
              </div>
            </div>

            {totals.totalDiscount > 0 && (
              <div className="flex justify-between text-primary font-semibold text-pos-caption">
                <span>Total Remises appliquées :</span>
                <span className="font-mono">-{formatMoney(totals.totalDiscount)}</span>
              </div>
            )}

            <div className="flex justify-between items-baseline pt-1">
              <div>
                <span className="text-xs font-extrabold text-on-surface-variant block uppercase tracking-wider">
                  Total Net TTC à Payer
                </span>
                <span className="text-pos-badge text-primary font-medium">
                  {totals.itemCount} articles • {totals.totalPieces} pièces
                </span>
              </div>
              <span className="cart-grand-total font-headline text-3xl font-extrabold text-primary font-mono tabular-nums tracking-tight">
                {formatMoney(totals.totalTTC)}
              </span>
            </div>
          </div>

          {/* INLINE PAYMENT TENDER PANEL (Direct Hypermarket Fast Checkout) */}
          <div className="space-y-2 pt-1 border-t border-surface-container-high/80">
            {/* Payment Mode Selector Tabs */}
            <div className="grid grid-cols-4 gap-1.5">
              <button
                type="button"
                onClick={() => setInlinePaymentMode('CASH')}
                className={`flex flex-col items-center justify-center py-2 px-1 rounded-xl transition-all border shadow-xs btn-tactile ${
                  inlinePaymentMode === 'CASH'
                    ? 'bg-primary-container text-on-primary-container border-primary font-bold shadow-[0_0_12px_rgba(16,185,129,0.25)]'
                    : 'bg-surface-container text-on-surface hover:bg-surface-container-high border-surface-container-high'
                }`}
              >
                <Banknote className="w-4 h-4 mb-0.5 text-primary" />
                <span className="text-pos-badge font-semibold">Espèces [F8]</span>
              </button>

              {hasPaymentMethod('CARD') && (
                <button
                  type="button"
                  onClick={() => setInlinePaymentMode('CARD')}
                  className={`flex flex-col items-center justify-center py-2 px-1 rounded-xl transition-all border shadow-xs btn-tactile ${
                    inlinePaymentMode === 'CARD'
                      ? 'bg-primary-container text-on-primary-container border-primary font-bold shadow-[0_0_12px_rgba(16,185,129,0.25)]'
                      : 'bg-surface-container text-on-surface hover:bg-surface-container-high border-surface-container-high'
                  }`}
                >
                  <CreditCard className="w-4 h-4 mb-0.5 text-secondary" />
                  <span className="text-pos-badge font-semibold">Carte [F9]</span>
                </button>
              )}

              {hasPaymentMethod('CREDIT') && (
                <button
                  type="button"
                  onClick={() => {
                    if (selectedCustomer) {
                      setInlinePaymentMode('CREDIT');
                    } else {
                      setIsCustomerDropdownOpen(true);
                      customerSearchInputRef.current?.focus();
                    }
                  }}
                  className={`flex flex-col items-center justify-center py-2 px-1 rounded-xl transition-all border shadow-xs btn-tactile ${
                    inlinePaymentMode === 'CREDIT'
                      ? 'bg-tertiary-container text-on-tertiary border-tertiary font-bold shadow-[0_0_12px_rgba(245,158,11,0.25)]'
                      : 'bg-surface-container text-on-surface hover:bg-surface-container-high border-surface-container-high'
                  }`}
                  title={selectedCustomer ? "Vente à crédit sur le compte client [F10]" : "Sélectionner d'abord un client pour le crédit"}
                >
                  <Wallet className="w-4 h-4 mb-0.5 text-tertiary" />
                  <span className="text-pos-badge font-semibold">Crédit [F10]</span>
                </button>
              )}

              {hasExtendedTender && (
                <button
                  type="button"
                  aria-label="Chèque/Traite..."
                  onClick={() => {
                    if (cart.length > 0 && activeSession?.status === 'OPEN') {
                      setIsCheckoutOpen(true);
                    }
                  }}
                  className="flex flex-col items-center justify-center py-2 px-1 rounded-xl bg-surface-container text-on-surface hover:bg-surface-container-high border border-surface-container-high transition-all shadow-xs btn-tactile"
                  title="Ouvrir le formulaire complet pour Chèques, Traites, Virements ou règlements mixtes [F11]"
                >
                  <FileText className="w-4 h-4 mb-0.5 text-on-surface-variant" />
                  <span className="text-pos-badge font-semibold">Chèque/Traite...</span>
                </button>
              )}
            </div>

            {/* CONDITIONAL TENDER INPUTS BASED ON INLINE PAYMENT MODE */}
            {inlinePaymentMode === 'CASH' && (
              <div className="space-y-1.5">
                {/* Fast Tender Shortcut Buttons */}
                <div className="grid grid-cols-4 gap-1.5">
                  {quickCashOptions.map((opt, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setCashTenderedInput(opt.amount.toFixed(3))}
                      className={`py-1.5 px-1 rounded-lg text-xs font-mono font-bold border transition-all text-center flex flex-col items-center justify-center btn-tactile ${
                        Math.abs(effectiveTendered - opt.amount) < 0.001
                          ? 'bg-primary/25 text-primary border-primary shadow-xs'
                          : 'bg-surface-container text-on-surface hover:bg-surface-container-high border-surface-container-high'
                      }`}
                    >
                      <span className="truncate w-full">{opt.label}</span>
                      {opt.change > 0 && (
                        <span className="text-pos-badge text-primary/80 font-normal">
                          Rendu: {formatMoney(opt.change)}
                        </span>
                      )}
                    </button>
                  ))}
                </div>

                {/* Custom Tender Input & Real-Time Change / Remaining Display */}
                <div className="flex items-center gap-2">
                  <div className="flex-1 flex items-center gap-1.5 bg-surface-container border border-surface-container-high rounded-xl px-2.5 py-1.5">
                    <span className="text-pos-caption font-bold text-on-surface-variant shrink-0">Reçu:</span>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      value={cashTenderedInput}
                      onFocus={e => e.target.select()}
                      onChange={e => setCashTenderedInput(sanitizeNumericInput(e.target.value))}
                      onKeyDown={e => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleDirectValidateSale();
                        }
                      }}
                      placeholder={totals.totalTTC.toFixed(3)}
                      className="w-full text-xl font-mono font-black text-on-surface bg-transparent focus:outline-none text-right"
                    />
                    <span className="text-pos-badge font-mono text-on-surface-variant shrink-0">DT</span>
                  </div>

                  <div className={`flex-1 flex items-center justify-between px-3 py-1.5 rounded-xl border font-mono text-xs font-bold ${
                    effectiveTendered >= totals.totalTTC
                      ? 'bg-primary-container/20 text-primary border-primary/40'
                      : 'bg-tertiary-container/20 text-tertiary border-tertiary/40'
                  }`}>
                    <span className="text-pos-badge font-sans uppercase font-bold">
                      {effectiveTendered >= totals.totalTTC ? 'Rendu:' : 'Reste:'}
                    </span>
                    <span className="text-xl tabular-nums font-black">
                      {formatMoney(effectiveTendered >= totals.totalTTC ? liveChangeDue : liveRemainingDue)}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {inlinePaymentMode === 'CARD' && (
              <div className="p-2.5 rounded-xl bg-surface-container border border-surface-container-high flex items-center justify-between text-xs">
                <div className="flex items-center gap-2 text-secondary font-semibold">
                  <CreditCard className="w-4 h-4 text-secondary" />
                  <span>Terminal TPE / Carte Bancaire (Paiement direct)</span>
                </div>
                <span className="font-mono font-bold text-on-surface">{formatMoney(totals.totalTTC)}</span>
              </div>
            )}

            {inlinePaymentMode === 'CREDIT' && (
              <div className="p-2.5 rounded-xl bg-tertiary-container/20 border border-tertiary-container/40 flex items-center justify-between text-xs">
                <div className="flex items-center gap-2 text-tertiary font-semibold">
                  <Wallet className="w-4 h-4 text-tertiary" />
                  <span>Crédit sur compte : {selectedCustomer?.name || 'Client requis'}</span>
                </div>
                <span className="font-mono font-bold text-tertiary">{formatMoney(totals.totalTTC)}</span>
              </div>
            )}
          </div>

          {/* Closed Register Notice */}
          {!activeSession && (
            <div className="p-2 bg-tertiary-container/20 border border-tertiary-container/40 rounded-xl flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1.5 text-tertiary font-semibold">
                <AlertCircle className="w-4 h-4 text-tertiary shrink-0" />
                <span>Caisse fermée — Session requise</span>
              </div>
              <button
                type="button"
                onClick={onOpenSessionModal}
                className="bg-tertiary-container hover:bg-tertiary text-on-tertiary font-bold px-2.5 py-1 rounded-lg text-xs transition-colors shadow-xs btn-tactile"
              >
                Ouvrir
              </button>
            </div>
          )}

          {/* GIANT DIRECT CHECKOUT BUTTON (VALIDER & ENCAISSER) */}
          <button
            disabled={cart.length === 0 || isDirectSubmitting}
            onClick={handleDirectValidateSale}
            className={`group relative w-full h-14 font-headline font-bold rounded-xl transition-all flex items-center justify-between px-4 btn-tactile shadow-lg ${
              cart.length === 0
                ? 'bg-surface-container-high text-on-surface-variant/40 cursor-not-allowed shadow-none'
                : !activeSession || activeSession.status !== 'OPEN'
                ? 'bg-tertiary-container hover:bg-tertiary text-on-tertiary shadow-[0_0_20px_rgba(245,158,11,0.25)]'
                : 'bg-primary-container hover:bg-primary active:scale-[0.99] text-on-primary-container shadow-[0_0_24px_rgba(16,185,129,0.35)]'
            }`}
          >
            <div className="flex items-center gap-2.5">
              {isDirectSubmitting ? (
                <RefreshCw className="w-5 h-5 animate-spin" />
              ) : (
                <Check className="w-5 h-5 group-hover:scale-110 transition-transform" />
              )}
              <div className="flex flex-col text-left">
                <span className="text-sm font-bold leading-tight">
                  {!activeSession || activeSession.status !== 'OPEN'
                    ? 'Ouvrir la caisse pour encaisser'
                    : isDirectSubmitting
                    ? 'Encaissement en cours...'
                    : 'Valider & Encaisser [Entrée / F12]'}
                </span>
                <span className="text-pos-badge opacity-80 font-normal">
                  {inlinePaymentMode === 'CASH'
                    ? `Espèces • ${effectiveTendered >= totals.totalTTC ? `Rendu: ${formatMoney(liveChangeDue)}` : 'Montant incomplet'}`
                    : inlinePaymentMode === 'CARD'
                    ? 'Carte bancaire / TPE sans rendu'
                    : `Crédit au compte • ${selectedCustomer?.name || 'Sans client'}`}
                </span>
              </div>
            </div>
            <span className="font-headline font-bold text-xl tabular-nums">
              {formatMoney(totals.totalTTC)}
            </span>
          </button>
        </div>
      </div>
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

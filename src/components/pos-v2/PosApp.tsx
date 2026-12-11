import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BadgeCheck,
  CheckCircle2,
  CircleUserRound,
  Copy,
  Keyboard,
  LayoutDashboard,
  MapPin,
  RotateCcw,
  WifiOff,
  Wrench,
  X
} from 'lucide-react';
import { formatMoney, roundMoney } from '../../utils/formatters.js';
import { computeSaleTimbre } from '../../../shared/tax.js';
import { playBeep, playErrorBeep } from '../../utils/audio.js';
import { getDeviceId, reserveReceiptNumber } from '../../services/deviceIdentity.js';
import { getShopInfo } from '../../services/shopInfo.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';
import { usePosTheme } from '../../hooks/usePosTheme.js';
import { PosThemeToggle } from './PosThemeToggle.js';
import { newRequestId } from '../../services/idempotency.js';
import { getAdminSession, isAdminAuthenticated, requestApprovalGrant, subscribeAdminSession, type AdminSessionInfo, type ApprovalGrant, getCashierSession } from '../../services/adminSession.js';
import {
  CHECKOUT_INTENT_UNKNOWN_MESSAGE,
  clearCheckoutIntent,
  completeResolvedCheckoutIntent,
  getOpenCheckoutIntent,
  isCheckoutIntentQueued,
  markCheckoutIntent,
  resolveCheckoutSale
} from '../../services/checkoutIntent.js';
import type { LocalCheckoutIntent } from '../../db/clientDb.js';
import { syncManager } from '../../services/syncManager.js';
import { RefundModal, type ExchangeStartInfo } from '../shared/RefundModal.js';
import { ReceiptPrintModal } from '../shared/ReceiptPrintModal.js';
import { InvoicePrintModal } from '../shared/InvoicePrintModal.js';
import { DeliveryNotePrintModal } from '../shared/DeliveryNotePrintModal.js';
import { FiscalInvoiceModal } from '../backoffice/FiscalInvoiceModal.js';
import { FiscalInvoicePrintModal } from '../shared/FiscalInvoicePrintModal.js';
import { CreateCustomerModal } from '../backoffice/CreateCustomerModal.js';
import { ContainerTransactionModal } from '../backoffice/ContainerTransactionModal.js';
import { PosCatalog, PosProductPicker } from './PosCatalog.js';
import { PosLotPicker, type PosLot } from './PosLotPicker.js';
import { PosSerialPicker, type PosSerial } from './PosSerialPicker.js';
import { PosCartPanel } from './PosCartPanel.js';
import { PosCartOptions } from './PosCartOptions.js';
import type { PosCartPanelProps } from './PosCartPanel.js';
import { PosCenterDock } from './PosCenterDock.js';
import { PosCustomerPicker } from './PosCustomerPicker.js';
import { PosCheckoutModal } from './PosCheckoutModal.js';
import { PosRegisterModal } from './PosRegisterModal.js';
import { PosHeldCartsModal } from './PosHeldCartsModal.js';
import { PosQuickAddModal } from './PosQuickAddModal.js';
import { PosCameraScanner } from './PosCameraScanner.js';
import { PosOfflineReview } from './PosOfflineReview.js';
import { PosHardwareModal } from './PosHardwareModal.js';
import { PosShortcutsModal } from './PosShortcutsModal.js';
import { PosCouponDialog, type AppliedCoupon } from './PosCouponDialog.js';
import { PosLoyaltyDialog, type AppliedLoyalty } from './PosLoyaltyDialog.js';
import { PosLocationPicker, type PosStockLocation } from './PosLocationPicker.js';
import { getPosLocationId, setPosLocationId } from '../../services/posLocation.js';
import { PosSaleSuccessModal } from './PosSaleSuccessModal.js';
import { PosPriceLookup } from './PosPriceLookup.js';
import { PosServiceModal } from './PosServiceModal.js';
import { PosCashierModal } from './PosCashierModal.js';
import { usePosData } from './usePosData.js';
import { useEnabledModules } from '../../hooks/useEnabledModules.js';
import { usePosHardware } from './usePosHardware.js';
import { usePosScanner } from './usePosScanner.js';
import {
  addQuickAddLine,
  addSkuToCart,
  calculateCartTotals,
  cartHasPriceOverride,
  changeLineUom,
  findUomConflict,
  lineGross,
  POS_QUICK_DELIVERY_NAME,
  recalculateForCustomer,
  serializedUnitOnlyError,
  removeLine,
  toggleLineContainerLoan,
  updateLineDiscount,
  updateLineQuantity,
  updateLineUnitPrice
} from './posCart.js';
import {
  checkHeldCartPrices,
  clearDraft,
  getHeldCarts,
  holdCart,
  loadDraft,
  isDiscoveredSessionTransition,
  refreshCartAgainstCatalogue,
  saveDraft
} from './posDraft.js';
import { findBarcodeMatch, findSearchMatch, filterPosGroups, categoriesOf, sellableSkus, buildPosSearchIndex, normalizePosCode } from './posCatalog.js';
import type { PosBarcodeMatch } from './posCatalog.js';
import { searchPosCatalogue } from './posCatalogueSearch.js';
import { PosUomPrompt, type PosUomPromptState } from './PosUomPrompt.js';
import { PosSaleError, mapCompletedSale, submitPosSale } from './posSale.js';
import type { ApprovalReason } from '../../../shared/approvalReasons.js';
import { getFavoriteProductIds, recordFavoriteProduct } from './posFavorites.js';
import {
  baseUom,
  sellableUoms,
  type PosCustomer,
  type PosProductGroup,
  type PosSku,
  type PosTenderInput,
  type PosUom,
  type SkuCartLine
} from './posTypes.js';
import type { PosCompletedSale } from './posTypes.js';

function isDeliveryLine(line: SkuCartLine): boolean {
  return Boolean(line.is_quick_add && line.quick_add_name === POS_QUICK_DELIVERY_NAME);
}

export const PosApp: React.FC = () => {
  const data = usePosData();
  const { theme: posTheme, setTheme: setPosTheme } = usePosTheme();
  const [enabledModules] = useEnabledModules();
  const resellerEnabled = enabledModules.includes('reseller');
  const containersEnabled = enabledModules.includes('containers');
  const instrumentsEnabled = enabledModules.includes('commercial_paper');
  const servicePricingEnabled = enabledModules.includes('bookshop');
  useEffect(() => {
    if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
      performance.mark('pos-react-mounted');
    }
  }, []);
  const hardware = usePosHardware();
  const [search, setSearch] = useState('');
  const [searchDebounced, setSearchDebounced] = useState('');
  const [serverCatalogue, setServerCatalogue] = useState<{ term: string; groups: PosProductGroup[] } | null>(null);
  const [uomPrompt, setUomPrompt] = useState<PosUomPromptState | null>(null);
  const [lotPrompt, setLotPrompt] = useState<{
    sku: PosSku;
    uom: PosUom;
    source: 'catalog' | 'scan';
    quantity: number;
  } | null>(null);
  const [serialPrompt, setSerialPrompt] = useState<{
    sku: PosSku;
    uom: PosUom;
    source: 'catalog' | 'scan';
    quantity: number;
    lot: { id: string; code: string } | null;
  } | null>(null);
  const [displayLimit, setDisplayLimit] = useState(100);
  const [category, setCategory] = useState('ALL');
  const [favoritesVersion, setFavoritesVersion] = useState(0);
  const [cart, setCart] = useState<SkuCartLine[]>([]);
  const [customerId, setCustomerId] = useState('');
  const [customerSnapshot, setCustomerSnapshot] = useState<PosCustomer | null>(null);
  const [saleDiscountInput, setSaleDiscountInput] = useState('');
  const [coupon, setCoupon] = useState<AppliedCoupon | null>(null);
  const [exchange, setExchange] = useState<ExchangeStartInfo | null>(null);
  const [saleLocationId, setSaleLocationId] = useState(getPosLocationId);
  const [stockLocations, setStockLocations] = useState<PosStockLocation[]>([]);
  const [locationOpen, setLocationOpen] = useState(false);
  const [couponOpen, setCouponOpen] = useState(false);
  const [loyalty, setLoyalty] = useState<AppliedLoyalty | null>(null);
  const [loyaltyOpen, setLoyaltyOpen] = useState(false);
  const [pickerGroup, setPickerGroup] = useState<PosProductGroup | null>(null);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  useDialogA11y<HTMLDivElement>(mobileCartOpen, () => setMobileCartOpen(false), '[data-dialog="pos-mobile-cart"]');
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  useDialogA11y<HTMLDivElement>(mobileToolsOpen, () => setMobileToolsOpen(false), '[data-dialog="pos-mobile-tools"]');
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [registerOpen, setRegisterOpen] = useState(false);
  const [heldOpen, setHeldOpen] = useState(false);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [lookupOpen, setLookupOpen] = useState(false);
  const [serviceOpen, setServiceOpen] = useState(false);
  const [hardwareOpen, setHardwareOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [customerPickerOpen, setCustomerPickerOpen] = useState(false);
  const [cashierOpen, setCashierOpen] = useState(false);
  const [offlineReviewOpen, setOfflineReviewOpen] = useState(false);
  const [refundOpen, setRefundOpen] = useState(false);
  const [createCustomerOpen, setCreateCustomerOpen] = useState(false);
  const [containerOpen, setContainerOpen] = useState(false);
  const [receiptSale, setReceiptSale] = useState<PosCompletedSale | null>(null);
  const [printReceiptId, setPrintReceiptId] = useState<string | null>(null);
  const [printInvoiceId, setPrintInvoiceId] = useState<string | null>(null);
  const [printDeliveryId, setPrintDeliveryId] = useState<string | null>(null);
  const [deferredInvoiceSaleId, setDeferredInvoiceSaleId] = useState<string | null>(null);
  const [deferredInvoicePrintId, setDeferredInvoicePrintId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dismissedDataError, setDismissedDataError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [priceWarning, setPriceWarning] = useState<string | null>(null);
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [checkoutRecovery, setCheckoutRecovery] = useState<LocalCheckoutIntent | null>(null);
  const [checkoutRecoveryBusy, setCheckoutRecoveryBusy] = useState(false);
  // A double click / double shortcut / double Enter must not create two receipts.
  // The server is idempotent only per client_request_id, which is generated
  // inside completeSale, so guard the whole in-flight window here.
  const saleInFlight = useRef(false);
  const loyaltyBaseRef = useRef(0);
  const [cashier, setCashier] = useState<AdminSessionInfo | null>(() => getAdminSession() || getCashierSession());
  const cashierIdRef = useRef<string | null>(cashier?.cashier_id || null);
  const cashierSessionSeenRef = useRef(false);
  const [heldCount, setHeldCount] = useState(0);
  const [undoSnapshot, setUndoSnapshot] = useState<{ items: SkuCartLine[]; customer: PosCustomer | null; discount: string } | null>(null);
  const [undoRemovedLine, setUndoRemovedLine] = useState<{ line: SkuCartLine; index: number } | null>(null);
  const [deliveryFee, setDeliveryFee] = useState(0);
  const [documentType, setDocumentType] = useState<'TICKET' | 'FACTURE'>('TICKET');
  const [catalogView, setCatalogView] = useState<'cards' | 'list'>(() => {
    try {
      return localStorage.getItem('jazira_pos_catalog_view') === 'list' ? 'list' : 'cards';
    } catch {
      return 'cards';
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('jazira_pos_catalog_view', catalogView);
    } catch {
      // A read-only storage must not block the catalogue.
    }
  }, [catalogView]);
  const [isExport, setIsExport] = useState(false);
  const [exportReference, setExportReference] = useState('');
  const [vatRetentionOverride, setVatRetentionOverride] = useState<'AUTO' | 'NONE'>('AUTO');
  const [activeLineId, setActiveLineId] = useState<string | null>(null);
  // The active-line keypad is controlled here so a scanned barcode can consume
  // the quantity that was typed before the scan.
  const [keypadMode, setKeypadMode] = useState<'QUANTITY' | 'AMOUNT' | 'DISCOUNT'>('QUANTITY');
  const [keypadBuffer, setKeypadBuffer] = useState('');
  const [scanFlashSkuId, setScanFlashSkuId] = useState<string | null>(null);
  const scanFlashTimer = useRef<number | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const centerSearchRef = useRef<HTMLInputElement>(null);
  const lastAddedSkuRef = useRef<string | null>(null);
  const activateLastLineRef = useRef(false);
  const focusSearch = useCallback((select = false) => {
    const candidates = [centerSearchRef.current, searchRef.current];
    const target = candidates.find(element => element && element.offsetParent !== null)
      ?? searchRef.current
      ?? centerSearchRef.current;
    if (!target) return;
    target.focus();
    if (select) target.select();
  }, []);

  const scrollLineIntoView = useCallback((lineId: string) => {
    window.setTimeout(() => {
      const nodes = Array.from(document.querySelectorAll<HTMLElement>('[data-line-id]'));
      const target = nodes.find(node => node.dataset.lineId === lineId && node.offsetParent !== null)
        ?? nodes.find(node => node.dataset.lineId === lineId);
      target?.scrollIntoView?.({ block: 'nearest' });
    }, 0);
  }, []);
  const undoTimer = useRef<number | null>(null);
  const removeUndoTimer = useRef<number | null>(null);
  const draftKeyRef = useRef<string | null>(null);
  const restoreStartedRef = useRef(false);
  const checkoutRecoveryStartedRef = useRef(false);
  const recoveredDraftCleanupRef = useRef(false);
  const skipSaveRef = useRef(false);

  const deviceId = getDeviceId();
  const shopName = getShopInfo().shop_name;
  useEffect(() => {
    document.title = `${shopName || 'Caisse'} — Caisse`;
  }, [shopName]);
  const session = data.session;
  const selectedCustomer = customerId
    ? data.customers.find(customer => customer.id === customerId) || customerSnapshot
    : null;
  useEffect(() => {
    if (cart.length === 0) {
      setActiveLineId(null);
      lastAddedSkuRef.current = null;
      activateLastLineRef.current = false;
      return;
    }
    if (lastAddedSkuRef.current) {
      const addedSku = lastAddedSkuRef.current;
      const added = [...cart].reverse().find(line => !line.is_quick_add && line.sku.id === addedSku);
      lastAddedSkuRef.current = null;
      if (added) {
        setActiveLineId(added.line_id);
        scrollLineIntoView(added.line_id);
        return;
      }
    }
    if (activateLastLineRef.current) {
      const last = cart[cart.length - 1];
      activateLastLineRef.current = false;
      setActiveLineId(last.line_id);
      scrollLineIntoView(last.line_id);
      return;
    }
    setActiveLineId(current => current && cart.some(line => line.line_id === current) ? current : cart[0].line_id);
  }, [cart, scrollLineIntoView]);
  const favoriteIds = useMemo(() => {
    const stored = new Set(getFavoriteProductIds());
    return new Set(
      data.groups
        .filter(group => stored.has(group.id) && sellableSkus(group).length > 0)
        .map(group => group.id)
    );
  }, [data.groups, favoritesVersion]);
  const inCartQuantities = useMemo(() => {
    const quantities = new Map<string, number>();
    for (const line of cart) {
      if (line.is_quick_add) continue;
      quantities.set(line.sku.id, (quantities.get(line.sku.id) ?? 0) + line.quantity);
    }
    return quantities;
  }, [cart]);
  const saleDiscount = Math.max(0, Number(String(saleDiscountInput).replace(',', '.')) || 0);
  const couponDiscount = coupon?.discount || 0;
  const loyaltyDiscount = loyalty?.value || 0;
  // Goods subtotal TTC after line discounts, before the manual sale discount.
  // A coupon is priced on this base and retires as soon as the cart changes.
  const couponBase = useMemo(
    () => roundMoney(cart.reduce(
      (sum, line) => sum + Math.max(0, roundMoney(lineGross(line) - (line.discount_amount || 0))),
      0
    )),
    [cart]
  );
  useEffect(() => {
    if (!coupon) return;
    if (Math.abs(coupon.base - couponBase) <= 0.0005) return;
    setCoupon(null);
    setNotice(`Code ${coupon.code} retiré : le panier a changé, vérifiez-le à nouveau.`);
  }, [coupon, couponBase]);
  useEffect(() => {
    if (!loyalty) return;
    // The server caps points at a share of the goods subtotal; a cart change
    // must revalidate rather than send a stale discount.
    if (Math.abs(loyaltyBaseRef.current - couponBase) <= 0.0005) return;
    setLoyalty(null);
    loyaltyBaseRef.current = couponBase;
    setNotice('Points de fidélité retirés : le panier a changé, vérifiez-les à nouveau.');
  }, [loyalty, couponBase]);
  const totals = useMemo(
    () => calculateCartTotals(cart, saleDiscount + couponDiscount + loyaltyDiscount, data.taxCatalog),
    [cart, saleDiscount, couponDiscount, loyaltyDiscount, data.taxCatalog]
  );
  const approvalBeforeTotal = useMemo(
    () => cart.reduce(
      (sum, line) => sum + (Number(line.catalog_unit_price ?? line.unit_price) || 0) * line.quantity,
      0
    ),
    [cart]
  );
  const totalsWithTimbre = useMemo(() => {
    const timbreAmount = computeSaleTimbre(totals.totalTTC, data.settings.saleTimbreMode, {
      documentType,
      largeSurfaceTicket: data.settings.largeSurfaceTicketTimbre,
      isExport
    });
    const totalDue = roundMoney(totals.totalTTC + timbreAmount);
    const retentionRate = data.settings.vatRetentionRate;
    const publicEntity = Number(selectedCustomer?.public_entity) === 1;
    const vatRetentionAmount = (
      vatRetentionOverride !== 'NONE' &&
      retentionRate > 0 &&
      publicEntity &&
      totals.totalTTC >= 1000
    )
      ? roundMoney(totals.tvaAmount * retentionRate / 100)
      : 0;
    return {
      ...totals,
      timbreAmount,
      totalDue,
      vatRetentionAmount,
      amountToCollect: roundMoney(totalDue - vatRetentionAmount)
    };
  }, [
    totals,
    data.settings.saleTimbreMode,
    data.settings.largeSurfaceTicketTimbre,
    data.settings.vatRetentionRate,
    documentType,
    vatRetentionOverride,
    selectedCustomer
  ]);
  const searchGroups = useMemo(() => {
    if (!serverCatalogue || serverCatalogue.term !== searchDebounced) return data.groups;
    const localStock = new Map<string, PosSku>();
    for (const group of data.groups) {
      for (const sku of group.skus) localStock.set(sku.id, sku);
    }
    return serverCatalogue.groups.map(group => ({
      ...group,
      skus: group.skus.map(sku => {
        const local = localStock.get(sku.id);
        return local
          ? {
              ...sku,
              stock_quantity: local.stock_quantity,
              stock_invoice_quantity: local.stock_invoice_quantity,
              stock_libre_quantity: local.stock_libre_quantity
            }
          : sku;
      })
    }));
  }, [serverCatalogue, searchDebounced, data.groups]);
  const filteredGroups = useMemo(
    () => filterPosGroups(searchGroups, searchDebounced, category, favoriteIds),
    [searchGroups, searchDebounced, category, favoriteIds]
  );
  const visibleGroups = useMemo(
    () => filteredGroups.slice(0, displayLimit),
    [filteredGroups, displayLimit]
  );
  const remainingGroups = Math.max(0, filteredGroups.length - visibleGroups.length);
  const categories = useMemo(() => categoriesOf(data.groups), [data.groups]);
  const firstCardMarkedRef = useRef(false);
  useEffect(() => {
    if (firstCardMarkedRef.current || visibleGroups.length === 0) return;
    firstCardMarkedRef.current = true;
    if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
      performance.mark('pos-first-card');
    }
  }, [visibleGroups.length]);
  const posSearchIndexRef = useRef<ReturnType<typeof buildPosSearchIndex> | null>(null);
  const getPosSearchIndex = useCallback(() => {
    if (!posSearchIndexRef.current) {
      posSearchIndexRef.current = buildPosSearchIndex(data.groups);
    }
    return posSearchIndexRef.current;
  }, [data.groups]);
  useEffect(() => {
    posSearchIndexRef.current = null;
  }, [data.groups]);
  const deliveryLine = cart.find(isDeliveryLine);
  const deliveryActive = Boolean(deliveryLine);
  const exportVatError = isExport && totals.taxBreakdown.some(
    component => component.kind === 'VAT' && Number(component.rate) > 0
  );
  const factureStockError = useMemo(() => {
    if (documentType !== 'FACTURE') return null;
    for (const line of cart) {
      if (line.is_quick_add || line.sku.track_stock !== 1) continue;
      const available = Number(line.sku.stock_invoice_quantity ?? line.sku.stock_quantity ?? 0) || 0;
      if (line.qty_base > available + 0.0005) {
        return `Stock facturé insuffisant pour ${line.sku.name} : ${available.toFixed(3)} disponible(s), ${line.qty_base.toFixed(3)} demandé(s).`;
      }
    }
    return null;
  }, [cart, documentType]);

  const verifyCheckoutIntent = useCallback(async (intent: LocalCheckoutIntent) => {
    setCheckoutRecoveryBusy(true);
    try {
      if (await isCheckoutIntentQueued(intent.client_request_id)) {
        await clearCheckoutIntent(intent.client_request_id);
        setCheckoutRecovery(null);
        setCart([]);
        setSaleDiscountInput('');
        setCoupon(null);
        setLoyalty(null);
        setExchange(null);
        setCustomerId('');
        setCustomerSnapshot(null);
        recoveredDraftCleanupRef.current = true;
        clearDraft(deviceId, session?.id || null);
        setNotice('Vente déjà enregistrée hors-ligne : synchronisation en attente.');
        return;
      }

      const sale = await resolveCheckoutSale(intent.client_request_id, intent.device_id);
      if (sale) {
        await completeResolvedCheckoutIntent(
          intent.client_request_id,
          sale.id || sale.sale_id || null
        );
        setCheckoutRecovery(null);
        setCart([]);
        setSaleDiscountInput('');
        setCoupon(null);
        setLoyalty(null);
        setExchange(null);
        setCustomerId('');
        setCustomerSnapshot(null);
        setDocumentType('TICKET');
        setIsExport(false);
        setVatRetentionOverride('AUTO');
        setDeliveryFee(data.settings.deliveryFee);
        recoveredDraftCleanupRef.current = true;
        clearDraft(deviceId, session?.id || null);
        setCheckoutOpen(false);
        setMobileCartOpen(false);
        setReceiptSale(mapCompletedSale(sale, {
          receipt_number: intent.receipt_number,
          device_id: intent.device_id,
          document_type: intent.document_type
        }));
        setNotice(`Vente ${sale.receipt_number || intent.receipt_number} retrouvée et vérifiée.`);
        void data.refresh({ silent: true, keepSession: true });
        return;
      }

      await markCheckoutIntent(intent.client_request_id, 'UNKNOWN');
      setCheckoutRecovery({ ...intent, status: 'UNKNOWN' });
      setError(CHECKOUT_INTENT_UNKNOWN_MESSAGE);
    } catch (err: any) {
      setCheckoutRecovery(intent);
      setError(err?.message || CHECKOUT_INTENT_UNKNOWN_MESSAGE);
    } finally {
      setCheckoutRecoveryBusy(false);
    }
  }, [deviceId, session?.id, data.settings.deliveryFee, data.refresh]);

  useEffect(() => {
    if (checkoutRecoveryStartedRef.current) return;
    checkoutRecoveryStartedRef.current = true;
    let cancelled = false;
    void getOpenCheckoutIntent(deviceId).then(intent => {
      if (!cancelled && intent) void verifyCheckoutIntent(intent);
    });
    return () => {
      cancelled = true;
    };
  }, [deviceId, verifyCheckoutIntent]);

  useEffect(() => {
    const unsubscribe = subscribeAdminSession(setCashier);
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!search.trim()) {
      setSearchDebounced('');
      return;
    }
    const timer = setTimeout(() => setSearchDebounced(search), 150);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    const term = searchDebounced.trim();
    const online = typeof navigator === 'undefined' || navigator.onLine !== false;
    if (term.length < 2 || data.offline || !online) {
      setServerCatalogue(null);
      return;
    }
    const controller = new AbortController();
    void searchPosCatalogue(term, { limit: 100, signal: controller.signal })
      .then(result => {
        if (!controller.signal.aborted) {
          setServerCatalogue({ term, groups: result.groups });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setServerCatalogue(null);
      });
    return () => controller.abort();
  }, [searchDebounced, data.offline]);

  useEffect(() => {
    setDisplayLimit(100);
  }, [searchDebounced, category]);

  // Switching to another cashier must not leave the previous cashier's cart
  // and customer attached to the new identity.
  useEffect(() => {
    const next = cashier?.cashier_id || null;
    const previous = cashierIdRef.current;
    cashierIdRef.current = next;
    if (!cashierSessionSeenRef.current) {
      cashierSessionSeenRef.current = true;
      return;
    }
    if (previous === next) return;
    setCart([]);
    setCustomerId('');
    setCustomerSnapshot(null);
    setSaleDiscountInput('');
    setCoupon(null);
    setLoyalty(null);
    setExchange(null);
    setUndoSnapshot(null);
    clearDraft(deviceId, session?.id || null);
    setNotice('Panier vidé après changement de caissier.');
  }, [cashier?.cashier_id, deviceId, session?.id]);

  useEffect(() => {
    let alive = true;
    fetch('/api/inventory/locations')
      .then(res => res.ok ? res.json() : [])
      .then(rows => {
        if (!alive || !Array.isArray(rows)) return;
        setStockLocations(rows.filter((row: PosStockLocation) => Number(row.active) !== 0));
      })
      .catch(() => {
        // The header falls back to the stored id until the next refresh.
      });
    return () => {
      alive = false;
    };
  }, []);

  const locationName = stockLocations.find(row => row.id === saleLocationId)?.name
    || (saleLocationId === 'loc-main' ? 'Magasin' : saleLocationId);

  const changeLocation = (location: PosStockLocation) => {
    if (data.pendingSync > 0) {
      flashError('Synchronisez les ventes en attente avant de changer d’emplacement.');
      return;
    }
    if (cart.length > 0) {
      flashError('Videz le panier avant de changer d’emplacement.');
      return;
    }
    setPosLocationId(location.id);
    setSaleLocationId(location.id);
    setLocationOpen(false);
    setNotice(`Emplacement de vente : ${location.name}.`);
    void data.refresh({ silent: true, keepSession: true });
  };

  useEffect(() => {
    setHeldCount(getHeldCarts().length);
    const update = () => setHeldCount(getHeldCarts().length);
    window.addEventListener('pos-held-carts-changed', update);
    return () => window.removeEventListener('pos-held-carts-changed', update);
  }, []);

  useEffect(() => {
    if (!data.loading) {
      setDeliveryFee(current => current || data.settings.deliveryFee);
    }
  }, [data.loading, data.settings.deliveryFee]);

  useEffect(() => {
    if (deliveryActive) {
      setCart(prev => prev.map(line => isDeliveryLine(line) ? { ...line, unit_price: deliveryFee } : line));
    }
  }, [deliveryFee, deliveryActive]);

  // A recovered sale must not be restored from an old draft when the session
  // arrives after the recovery check completed.
  useEffect(() => {
    if (!recoveredDraftCleanupRef.current) return;
    recoveredDraftCleanupRef.current = false;
    clearDraft(deviceId, session?.id || null);
  }, [deviceId, session?.id]);

  // Restore the active-cart draft once per session, then persist every change.
  useEffect(() => {
    if (data.loading) return;
    const key = `${deviceId}:${session?.id || 'no-session'}`;
    if (!restoreStartedRef.current) {
      restoreStartedRef.current = true;
      skipSaveRef.current = true;
      const draft = loadDraft(deviceId, session?.id || null);
      if (draft) {
        setCart(draft.items);
        setCustomerId(draft.customer?.id || '');
        setCustomerSnapshot(draft.customer);
        setSaleDiscountInput(draft.sale_discount ? String(draft.sale_discount) : '');
      }
      draftKeyRef.current = key;
      return;
    }
    if (draftKeyRef.current === key) return;
    const previousKey = draftKeyRef.current;
    draftKeyRef.current = key;
    // Cache-first can paint before the active session is known. A cart started
    // under the temporary no-session key belongs to the session that appears
    // right after; never replace a non-empty in-progress cart with an empty
    // session draft, and never clear it in the session-change render.
    if (isDiscoveredSessionTransition(previousKey, key)) {
      skipSaveRef.current = false;
      const draft = loadDraft(deviceId, session?.id || null);
      setCart(prev => prev.length > 0 ? prev : (draft?.items || []));
      setCustomerId(prev => prev || draft?.customer?.id || '');
      setCustomerSnapshot(prev => prev || draft?.customer || null);
      setSaleDiscountInput(prev => prev || (draft?.sale_discount ? String(draft.sale_discount) : ''));
      return;
    }
    // A different register session must never inherit the previous cart.
    skipSaveRef.current = true;
    const draft = loadDraft(deviceId, session?.id || null);
    setCart(draft?.items || []);
    setCustomerId(draft?.customer?.id || '');
    setCustomerSnapshot(draft?.customer || null);
    setSaleDiscountInput(draft?.sale_discount ? String(draft.sale_discount) : '');
  }, [data.loading, session?.id, deviceId, cart]);

  useEffect(() => {
    if (!draftKeyRef.current) return;
    if (skipSaveRef.current) {
      skipSaveRef.current = false;
      // The restore pass must not overwrite a draft with the empty initial
      // cart. A non-empty cart means the cashier already added lines while the
      // catalogue was still loading, so persist it instead of dropping it.
      if (!cart.length) return;
    }
    saveDraft({
      device_id: deviceId,
      session_id: session?.id || null,
      items: cart,
      customer: selectedCustomer,
      sale_discount: saleDiscount
    });
  }, [cart, selectedCustomer, saleDiscount, session?.id, deviceId, data.loading]);

  useEffect(() => {
    if (!data.groups.length || !cart.length) return;
    setCart(prev => refreshCartAgainstCatalogue(prev, data.groups));
    // Only when the catalogue is (re)loaded; a price edit must not be undone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.groups]);

  useEffect(() => {
    const timer = setTimeout(() => focusSearch(), 60);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!data.error) setDismissedDataError(null);
  }, [data.error]);

  useEffect(() => () => {
    if (undoTimer.current) window.clearTimeout(undoTimer.current);
    if (removeUndoTimer.current) window.clearTimeout(removeUndoTimer.current);
    if (scanFlashTimer.current) window.clearTimeout(scanFlashTimer.current);
  }, []);

  const flashError = (message: string) => {
    setError(message);
    playErrorBeep();
  };

  const pendingScanQuantity = useCallback((): number => {
    if (keypadMode !== 'QUANTITY') return 1;
    const value = Number(keypadBuffer);
    return Number.isFinite(value) && value > 0 ? value : 1;
  }, [keypadMode, keypadBuffer]);

  const addSku = useCallback((
    sku: PosSku,
    uom: PosUom,
    source: 'catalog' | 'scan' = 'catalog',
    quantity = 1,
    lot: { id: string; code: string } | null = null,
    serial: { id: string; number: string } | null = null
  ) => {
    const addQuantity = Math.max(0, Number(quantity) || 0);
    if (addQuantity <= 0) return;
    if (Number(sku.track_serials) === 1 && addQuantity !== 1) {
      flashError(`Un article sérialisé se vend à l’unité : ${sku.name}.`);
      return;
    }
    if (Number(sku.track_lots) === 1 && !lot?.id) {
      setLotPrompt({ sku, uom, source, quantity: addQuantity });
      return;
    }
    if (Number(sku.track_serials) === 1 && !serial?.id) {
      setSerialPrompt({ sku, uom, source, quantity: addQuantity, lot });
      return;
    }
    if (serial?.id && cart.some(line => line.serial_id === serial.id)) {
      flashError(`La série ${serial.number} est déjà au panier.`);
      return;
    }
    const inCartBase = cart
      .filter(line => !line.is_quick_add && line.sku.id === sku.id)
      .reduce((sum, line) => sum + line.qty_base, 0);
    const nextBase = inCartBase + uom.factor_to_base * addQuantity;
    if (sku.track_stock === 1 && sku.stock_policy === 'BLOCK' && nextBase > sku.stock_quantity + 0.0001) {
      flashError(`Stock insuffisant pour ${sku.name} : ${sku.stock_quantity} disponible(s).`);
      return;
    }
    if (sku.track_stock === 1 && nextBase > sku.stock_quantity + 0.0001) {
      setPriceWarning(`Attention : ${sku.name} passera en stock négatif (${(nextBase - sku.stock_quantity).toFixed(3)} ${sku.base_uom}).`);
    } else {
      setPriceWarning(null);
    }
    if (source === 'catalog') {
      recordFavoriteProduct(sku.product_model_id);
      setFavoritesVersion(version => version + 1);
    }
    lastAddedSkuRef.current = sku.id;
    setCart(prev => addSkuToCart(prev, sku, uom, selectedCustomer, {
      resellerEnabled,
      containersEnabled,
      quantity: addQuantity,
      lotId: lot?.id || null,
      lotCode: lot?.code || null,
      serialId: serial?.id || null,
      serialNumber: serial?.number || null
    }));
    if (source === 'scan') {
      setScanFlashSkuId(sku.id);
      if (scanFlashTimer.current) window.clearTimeout(scanFlashTimer.current);
      scanFlashTimer.current = window.setTimeout(() => setScanFlashSkuId(null), 650);
    }
    playBeep();
    setPickerGroup(null);
    setSearch('');
    setTimeout(() => focusSearch(), 30);
  }, [cart, selectedCustomer, resellerEnabled, containersEnabled]);

  const addScannedMatch = useCallback((
    match: PosBarcodeMatch,
    quantity: number,
    source: 'catalog' | 'scan' = 'scan'
  ) => {
    const conflict = findUomConflict(cart, match.sku.id, match.uom.id);
    if (conflict) {
      setUomPrompt({ match, quantity, existingUom: conflict.uom });
      setKeypadBuffer('');
      return;
    }
    addSku(match.sku, match.uom, source, quantity);
    setKeypadBuffer('');
    setNotice(`Ajouté : ${quantity !== 1 ? `${quantity} × ` : ''}${match.sku.name}${match.uom.factor_to_base !== 1 ? ` (${match.uom.uom})` : ''}`);
  }, [addSku, cart]);

  const confirmUomPrompt = () => {
    if (!uomPrompt) return;
    addSku(uomPrompt.match.sku, uomPrompt.match.uom, 'scan', uomPrompt.quantity);
    setKeypadBuffer('');
    setNotice(`Ajouté : ${uomPrompt.quantity !== 1 ? `${uomPrompt.quantity} × ` : ''}${uomPrompt.match.sku.name} (${uomPrompt.match.uom.uom})`);
    setUomPrompt(null);
  };

  const confirmLotPrompt = (lot: PosLot) => {
    if (!lotPrompt) return;
    addSku(lotPrompt.sku, lotPrompt.uom, lotPrompt.source, lotPrompt.quantity, {
      id: lot.id,
      code: lot.lot_code
    });
    setKeypadBuffer('');
    setNotice(`Ajouté : ${lotPrompt.quantity !== 1 ? `${lotPrompt.quantity} × ` : ''}${lotPrompt.sku.name} · lot ${lot.lot_code}`);
    setLotPrompt(null);
  };

  const confirmSerialPrompt = (serial: PosSerial) => {
    if (!serialPrompt) return;
    addSku(
      serialPrompt.sku,
      serialPrompt.uom,
      serialPrompt.source,
      serialPrompt.quantity,
      serialPrompt.lot,
      { id: serial.id, number: serial.serial_number }
    );
    setKeypadBuffer('');
    setNotice(`Ajouté : ${serialPrompt.sku.name} · série ${serial.serial_number}`);
    setSerialPrompt(null);
  };

  const handleBarcode = useCallback((code: string) => {
    const normalized = normalizePosCode(code);
    const searchIndex = getPosSearchIndex();
    const match = searchIndex.byBarcode.get(normalized)
      || searchIndex.bySkuCode.get(normalized)
      || findBarcodeMatch(data.groups, code);
    if (!match) {
      flashError(`Code-barres introuvable : ${code}`);
      return;
    }
    addScannedMatch(match, pendingScanQuantity(), 'scan');
  }, [addScannedMatch, getPosSearchIndex, pendingScanQuantity]);

  usePosScanner({
    onScan: handleBarcode,
    onInvalid: ({ barcode, error: message }) => flashError(message || `Code-barres invalide : ${barcode}`)
  }, [handleBarcode]);

  const handleSearchChange = (value: string) => {
    setSearch(value);
    // A typed search is global: switch back to Tout so the active tab matches
    // the result set. Scanning exact codes still uses the global index below.
    if (value.trim() && category !== 'ALL') setCategory('ALL');
  };

  const selectCategory = (next: string) => {
    setCategory(next);
    setSearch('');
    setSearchDebounced('');
  };

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    // Read the DOM value: a scanner can press Enter in the same tick as the
    // input change, before React's debounced state update reaches this closure.
    const term = String(event.currentTarget.value ?? search).trim();
    if (!term) return;
    const normalizedTerm = normalizePosCode(term);
    const searchIndex = getPosSearchIndex();
    const exact = searchIndex.byBarcode.get(normalizedTerm)
      || searchIndex.bySkuCode.get(normalizedTerm)
      || findBarcodeMatch(data.groups, term);
    const quantity = pendingScanQuantity();
    if (exact) {
      event.preventDefault();
      addScannedMatch(exact, quantity, 'scan');
      return;
    }
    const current = filterPosGroups(data.groups, term, 'ALL');
    const only = current.length === 1 ? findSearchMatch(data.groups, term) : null;
    if (only) {
      event.preventDefault();
      addScannedMatch(only, quantity, 'catalog');
      return;
    }
    if (current.length === 1) {
      const skus = sellableSkus(current[0]);
      if (skus.length === 1 && skus[0].uoms.length === 1) {
        event.preventDefault();
        addScannedMatch({
          group: current[0],
          sku: skus[0],
          uom: skus[0].uoms[0],
          barcode: skus[0].code
        }, quantity, 'catalog');
      }
    }
  };

  const openProduct = (group: PosProductGroup) => {
    const skus = sellableSkus(group);
    if (skus.length === 1) {
      const uoms = sellableUoms(skus[0]);
      if (uoms.length <= 1) {
        addSku(skus[0], uoms[0] || baseUom(skus[0]));
        return;
      }
    }
    setPickerGroup(group);
  };

  const selectCustomer = (customer: PosCustomer | null) => {
    setCustomerId(customer?.id || '');
    setCustomerSnapshot(customer);
    setCart(prev => recalculateForCustomer(prev, customer, resellerEnabled));
    setCustomerPickerOpen(false);
  };

  const clearCart = () => {
    if (!cart.length) return;
    setUndoSnapshot({ items: cart, customer: selectedCustomer, discount: saleDiscountInput });
    setCart([]);
    setSaleDiscountInput('');
    setCoupon(null);
    setLoyalty(null);
    setExchange(null);
    clearDraft(deviceId, session?.id || null);
    if (undoTimer.current) window.clearTimeout(undoTimer.current);
    undoTimer.current = window.setTimeout(() => setUndoSnapshot(null), 8000);
  };

  const undoClear = () => {
    if (!undoSnapshot || cart.length > 0) {
      setUndoSnapshot(null);
      return;
    }
    setCart(undoSnapshot.items);
    setCustomerId(undoSnapshot.customer?.id || '');
    setCustomerSnapshot(undoSnapshot.customer);
    setSaleDiscountInput(undoSnapshot.discount);
    setUndoSnapshot(null);
    if (undoTimer.current) {
      window.clearTimeout(undoTimer.current);
      undoTimer.current = null;
    }
  };

  const removeLineWithUndo = (lineId: string) => {
    const index = cart.findIndex(line => line.line_id === lineId);
    if (index < 0) return;
    setUndoRemovedLine({ line: cart[index], index });
    setCart(prev => removeLine(prev, lineId));
    if (removeUndoTimer.current) window.clearTimeout(removeUndoTimer.current);
    removeUndoTimer.current = window.setTimeout(() => setUndoRemovedLine(null), 8000);
  };

  const undoRemoveLine = () => {
    if (!undoRemovedLine) return;
    const removed = undoRemovedLine;
    setCart(prev => {
      if (prev.some(line => line.line_id === removed.line.line_id)) return prev;
      const next = [...prev];
      next.splice(Math.min(removed.index, next.length), 0, removed.line);
      return next;
    });
    setUndoRemovedLine(null);
    if (removeUndoTimer.current) {
      window.clearTimeout(removeUndoTimer.current);
      removeUndoTimer.current = null;
    }
  };

  const holdCurrent = () => {
    if (!cart.length) return;
    try {
      holdCart(cart, selectedCustomer, saleDiscount);
      setCart([]);
      setSaleDiscountInput('');
      setCoupon(null);
      setLoyalty(null);
      setExchange(null);
      setHeldCount(getHeldCarts().length);
      setNotice('Panier mis en attente.');
    } catch (err: any) {
      flashError(err.message || 'Impossible de mettre en attente.');
    }
  };

  const resumeHeld = (resumed: any, discrepancies: any[]) => {
    setCart(resumed.items);
    setCustomerId(resumed.customer?.id || '');
    setCustomerSnapshot(resumed.customer || null);
    setSaleDiscountInput(resumed.sale_discount ? String(resumed.sale_discount) : '');
    setHeldCount(getHeldCarts().length);
    if (discrepancies.length > 0) {
      setPriceWarning(`Prix catalogue modifié : ${discrepancies.map(d => `${d.productName} (${formatMoney(d.oldPrice)} → ${formatMoney(d.newPrice)})`).join(', ')}`);
    } else {
      setPriceWarning(null);
    }
  };

  const toggleDelivery = (enabled: boolean) => {
    if (!data.settings.deliveryEnabled) return;
    if (enabled) {
      const fee = deliveryFee > 0 ? deliveryFee : data.settings.deliveryFee;
      activateLastLineRef.current = true;
      setCart(prev => [...prev.filter(line => !isDeliveryLine(line)), ...addQuickAddLine([], POS_QUICK_DELIVERY_NAME, fee)]);
    } else {
      setCart(prev => prev.filter(line => !isDeliveryLine(line)));
    }
  };

  const completeSaleInner = async (
    tender: Partial<PosTenderInput>,
    approvalPassword?: string,
    approvalReason?: ApprovalReason
  ) => {
    if (!session || session.status !== 'OPEN') {
      throw new PosSaleError({ message: 'La caisse est fermée. Ouvrez une session avant d’encaisser.' });
    }
    if (checkoutRecovery) {
      throw new PosSaleError({
        message: CHECKOUT_INTENT_UNKNOWN_MESSAGE,
        code: 'CHECKOUT_UNKNOWN',
        status: 409
      });
    }
    const cashierIsSupervisor = cashier?.role === 'ADMIN' || cashier?.role === 'MANAGER';
    const needsApproval = data.settings.priceApprovalEnabled && cartHasPriceOverride(cart, saleDiscount) && !cashierIsSupervisor;
    const offlineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (needsApproval && offlineNow) {
      throw new PosSaleError({
        message: 'Une remise ou une modification de prix hors-ligne requiert une session responsable ou administrateur. Reconnectez-vous pour faire approuver cette vente.',
        code: 'APPROVAL_OFFLINE'
      });
    }

    // Approval is a scoped grant, not a login: the cashier identity never
    // changes and the server records the approver separately.
    const clientRequestId = newRequestId();
    let approvalGrant: ApprovalGrant | null = null;
    if (approvalPassword && !cashierIsSupervisor) {
      approvalGrant = await requestApprovalGrant(
        approvalPassword,
        'PRICE_OVERRIDE',
        clientRequestId,
        {
          device_id: getDeviceId(),
          ...(data.session?.counter_name ? { counter_name: data.session.counter_name } : {}),
          ...(data.session?.id ? { register_session_id: data.session.id } : {}),
          ...(approvalReason ? { reason_code: approvalReason } : {})
        }
      );
    }
    if (needsApproval && !approvalGrant) {
      throw new PosSaleError({
        message: 'Une remise ou une modification de prix requiert l’approbation d’un responsable ou d’un administrateur.',
        code: 'APPROVAL_REQUIRED',
        status: 403
      });
    }

    const receiptNumber = await reserveReceiptNumber();
    let result: Awaited<ReturnType<typeof submitPosSale>>;
    try {
      result = await submitPosSale({
        session_id: session.id,
        customer: selectedCustomer,
        cart,
        saleDiscount,
        promotionCode: coupon?.code || null,
        promotionDiscount: couponDiscount,
        exchangeRefundId: exchange?.refundId || null,
        locationId: saleLocationId,
        loyaltyPointsRedeemed: loyalty?.points || 0,
        tender,
        taxCatalog: data.taxCatalog,
        date: new Date().toISOString(),
        device_id: deviceId,
        receipt_number: receiptNumber,
        client_request_id: clientRequestId,
        cashier_id: cashier?.cashier_id || null,
        timbre_amount: totalsWithTimbre.timbreAmount || 0,
        total_due: totalsWithTimbre.amountToCollect ?? totalsWithTimbre.totalDue ?? totalsWithTimbre.totalTTC,
        document_type: documentType,
        fiscal_origin_mode: data.settings.fiscalOriginMode,
        cash_rounding_mode: data.settings.cashRoundingMode,
        is_export: isExport,
        export_reference: isExport ? (exportReference.trim() || null) : null,
        vat_retention_paid: totalsWithTimbre.vatRetentionAmount || 0,
        vat_retention_override: vatRetentionOverride,
        approval_token: approvalGrant?.approval_token
      });
    } catch (err) {
      if (err instanceof PosSaleError && err.code === 'CHECKOUT_UNKNOWN') {
        const pending = await getOpenCheckoutIntent(deviceId);
        if (pending) setCheckoutRecovery(pending);
      }
      throw err;
    }

    setCheckoutRecovery(null);

    playBeep();
    setCart([]);
    setSaleDiscountInput('');
    setCoupon(null);
    setLoyalty(null);
    setExchange(null);
    setCustomerId('');
    setCustomerSnapshot(null);
    setDocumentType('TICKET');
    setIsExport(false);
    setExportReference('');
    setVatRetentionOverride('AUTO');
    setDeliveryFee(data.settings.deliveryFee);
    clearDraft(deviceId, session.id);
    setCheckoutOpen(false);
    setMobileCartOpen(false);
    setReceiptSale(result);
    if (result.loyalty_balance !== undefined && result.loyalty_balance !== null) {
      setCustomerSnapshot(prev => prev ? { ...prev, loyalty_points: result.loyalty_balance as number } : prev);
    }
    const approvalNote = approvalGrant ? ` · Approuvé par ${approvalGrant.approver_name}` : '';
    setNotice(result.offline
      ? `Vente ${result.receipt_number} enregistrée hors-ligne.${approvalNote}`
      : `Vente ${result.receipt_number} enregistrée.${approvalNote}`);
    if (Number(result.change_given) > 0) {
      setNotice(`Vente ${result.receipt_number} enregistrée · Rendu ${formatMoney(result.change_given)}.${approvalNote}`);
    }
    await data.applyCompletedSale(result, clientRequestId);
    if (Number(tender.cash) > 0 || Number(result.change_given) > 0) {
      fetch('/api/hardware/drawer/kick', { method: 'POST' }).catch(() => {});
    }
    setTimeout(() => focusSearch(), 80);
  };

  const completeSale = async (
    tender: Partial<PosTenderInput>,
    approvalPassword?: string,
    approvalReason?: ApprovalReason
  ) => {
    if (saleInFlight.current) return;
    saleInFlight.current = true;
    try {
      await completeSaleInner(tender, approvalPassword, approvalReason);
    } finally {
      saleInFlight.current = false;
    }
  };

  const runCheckout = async (
    tender: Partial<PosTenderInput>,
    approvalPassword?: string,
    approvalReason?: ApprovalReason
  ) => {
    setCheckoutBusy(true);
    try {
      await completeSale(tender, approvalPassword, approvalReason);
    } finally {
      setCheckoutBusy(false);
    }
  };

  const startExchange = (info: ExchangeStartInfo) => {
    const customer = info.customerId
      ? data.customers.find(row => row.id === info.customerId) || null
      : null;
    setRefundOpen(false);
    setCart([]);
    setSaleDiscountInput('');
    setCoupon(null);
    setDocumentType('TICKET');
    setExchange(info);
    setCustomerId(customer?.id || '');
    setCustomerSnapshot(customer);
    setNotice(
      `Échange lié au remboursement ${formatMoney(info.refundTotal)} (${info.receiptNumber}). Ajoutez les articles de remplacement.`
    );
    window.setTimeout(() => focusSearch(), 80);
  };

  const openCheckout = () => {
    if (!cart.length) return;
    if (factureStockError) {
      flashError(factureStockError);
      return;
    }
    if (exportVatError) {
      flashError('Une vente à l’exportation doit utiliser un profil TVA à 0 %.');
      return;
    }
    if (checkoutRecovery) {
      flashError(CHECKOUT_INTENT_UNKNOWN_MESSAGE);
      return;
    }
    if (!session) {
      setRegisterOpen(true);
      return;
    }
    setCheckoutOpen(true);
  };

  const fastCash = async () => {
    if (!cart.length) return;
    if (factureStockError) {
      flashError(factureStockError);
      return;
    }
    if (exportVatError) {
      flashError('Une vente à l’exportation doit utiliser un profil TVA à 0 %.');
      return;
    }
    if (checkoutRecovery) {
      flashError(CHECKOUT_INTENT_UNKNOWN_MESSAGE);
      return;
    }
    if (!session) {
      setRegisterOpen(true);
      return;
    }
    if (data.settings.priceApprovalEnabled && cartHasPriceOverride(cart, saleDiscount) && cashier?.role !== 'ADMIN' && cashier?.role !== 'MANAGER') {
      setCheckoutOpen(true);
      return;
    }
    setCheckoutBusy(true);
    try {
      await completeSale({
        cash: totalsWithTimbre.amountToCollect ?? totalsWithTimbre.totalDue ?? totalsWithTimbre.totalTTC,
        card: 0,
        check: 0,
        traite: 0,
        transfer: 0,
        wallet: 0,
        credit: 0
      });
    } catch (err: any) {
      if (err instanceof PosSaleError && err.code === 'APPROVAL_REQUIRED') {
        setCheckoutOpen(true);
      } else {
        flashError(err.message || 'Échec de l’encaissement rapide.');
      }
    } finally {
      setCheckoutBusy(false);
    }
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Never fire POS shortcuts behind an open dialog (F-keys belong to the
      // browser when the cashier is not in the catalogue).
      if (document.querySelector('[role="dialog"]')) return;
      if (event.key === 'F1') {
        event.preventDefault();
        focusSearch(true);
      } else if (event.key === 'F2') {
        event.preventDefault();
        setQuickAddOpen(true);
      } else if (event.key === 'F3' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'l')) {
        event.preventDefault();
        setLookupOpen(true);
      } else if (event.key === 'F4') {
        event.preventDefault();
        setCustomerPickerOpen(true);
      } else if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        if (event.shiftKey) void fastCash();
        else openCheckout();
      } else if (event.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes((document.activeElement as HTMLElement)?.tagName || '')) {
        event.preventDefault();
        focusSearch();
      } else if (event.key === '?' && !['INPUT', 'TEXTAREA', 'SELECT'].includes((document.activeElement as HTMLElement)?.tagName || '')) {
        event.preventDefault();
        setShortcutsOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openCheckout, fastCash]);

  const updateQuantity = (lineId: string, quantity: number) => {
    const line = cart.find(row => row.line_id === lineId);
    const serialError = line && !line.is_quick_add ? serializedUnitOnlyError(line.sku, quantity) : null;
    if (serialError) {
      flashError(serialError);
      return;
    }
    setCart(prev => updateLineQuantity(prev, lineId, quantity));
  };
  const changeUom = (lineId: string, uom: PosUom) => {
    const line = cart.find(row => row.line_id === lineId);
    if (line && Number(line.sku.track_serials) === 1 && uom.id !== line.uom.id) {
      flashError(`La série ${line.serial_number || ''} est liée au conditionnement ${line.uom.uom}. Retirez la ligne et rescannez-la.`);
      return;
    }
    setCart(prev => changeLineUom(prev, lineId, uom, selectedCustomer, resellerEnabled));
  };
  const canCheckoutNow = Boolean(session) && !factureStockError && !exportVatError;

  const cartPanelProps: PosCartPanelProps = {
    cart,
    totals: totalsWithTimbre,
    customer: selectedCustomer,
    session,
    saleDiscountInput,
    onSaleDiscountChange: setSaleDiscountInput,
    onUpdateQuantity: updateQuantity,
    onRemoveLine: removeLineWithUndo,
    onUpdatePrice: (lineId, price) => setCart(prev => updateLineUnitPrice(prev, lineId, price)),
    onUpdateDiscount: (lineId, discount) => setCart(prev => updateLineDiscount(prev, lineId, discount)),
    onChangeUom: changeUom,
    onToggleLoan: lineId => setCart(prev => toggleLineContainerLoan(prev, lineId)),
    onHold: holdCurrent,
    onOpenHeld: () => setHeldOpen(true),
    heldCount,
    onClear: clearCart,
    onOpenCustomer: () => setCustomerPickerOpen(true),
    onOpenRegister: () => setRegisterOpen(true),
    onOpenContainers: () => setContainerOpen(true),
    containersEnabled,
    onCheckout: openCheckout,
    onFastCash: () => void fastCash(),
    canCheckout: canCheckoutNow,
    checkoutBusy,
    deliveryEnabled: data.settings.deliveryEnabled,
    isDeliveryActive: deliveryActive,
    onToggleDelivery: toggleDelivery,
    deliveryFee,
    onDeliveryFeeChange: setDeliveryFee,
    mobile: mobileCartOpen,
    onCloseMobile: () => setMobileCartOpen(false),
    priceApprovalEnabled: data.settings.priceApprovalEnabled,
    documentType,
    onDocumentTypeChange: setDocumentType,
    stockOriginEnabled: data.settings.fiscalOriginMode === 'ENABLED',
    flashSkuId: scanFlashSkuId,
    vatRetentionAmount: totalsWithTimbre.vatRetentionAmount || 0,
    vatRetentionRate: data.settings.vatRetentionRate,
    vatRetentionEligible: Number(selectedCustomer?.public_entity) === 1 && totals.totalTTC >= 1000,
    vatRetentionOverride,
    onVatRetentionOverrideChange: setVatRetentionOverride
  };

  const cartPanel = <PosCartPanel {...cartPanelProps} />;

  const centerSearch = posTheme === 'keycap' ? (
    <input
      ref={centerSearchRef}
      data-scanner-input="true"
      value={search}
      onChange={event => setSearch(event.target.value)}
      onKeyDown={handleSearchKeyDown}
      placeholder="Scanner code-barres ou rechercher… (F1)"
      aria-label="Rechercher un produit ou scanner un code-barres"
      className="w-full min-h-[44px] rounded-lg border border-surface-container-highest/60 bg-surface-container-lowest px-3 font-mono text-xs text-on-surface placeholder:text-on-surface-variant"
    />
  ) : null;

  const centerCartPanel = (
    <PosCartPanel
      {...cartPanelProps}
      variant="center"
      centerSearch={centerSearch}
      centerSummary={posTheme === 'keycap'}
      activeLineId={activeLineId}
      onActivateLine={setActiveLineId}
      mobile={false}
    />
  );

  const centerOptionsContent = (
    <PosCartOptions
      cart={cart}
      saleDiscountInput={saleDiscountInput}
      onSaleDiscountChange={setSaleDiscountInput}
      coupon={coupon}
      onOpenCoupon={() => setCouponOpen(true)}
      loyaltyPoints={selectedCustomer?.loyalty_points || 0}
      loyaltyValue={loyaltyDiscount}
      onOpenLoyalty={selectedCustomer ? () => setLoyaltyOpen(true) : undefined}
      deliveryEnabled={data.settings.deliveryEnabled}
      isDeliveryActive={deliveryActive}
      onToggleDelivery={toggleDelivery}
      deliveryFee={deliveryFee}
      onDeliveryFeeChange={setDeliveryFee}
      vatRetentionEligible={Number(selectedCustomer?.public_entity) === 1 && totals.totalTTC >= 1000}
      vatRetentionRate={data.settings.vatRetentionRate}
      vatRetentionOverride={vatRetentionOverride}
      onVatRetentionOverrideChange={setVatRetentionOverride}
      priceApprovalEnabled={data.settings.priceApprovalEnabled}
      showDiscount={false}
    />
  );

  const centerDock = (
    <PosCenterDock
      theme={posTheme}
      shopName={shopName}
      session={session}
      offlineReady={data.offlineReady}
      offline={data.offline || (typeof navigator !== 'undefined' && navigator.onLine === false)}
      pendingSync={data.pendingSync}
      reviewSync={data.reviewSync}
      documentType={documentType}
      onDocumentTypeChange={setDocumentType}
      heldCount={heldCount}
      onOpenHeld={() => setHeldOpen(true)}
      saleDiscountInput={saleDiscountInput}
      onSaleDiscountChange={setSaleDiscountInput}
      coupon={coupon}
      onOpenCoupon={() => setCouponOpen(true)}
      onRemoveCoupon={() => setCoupon(null)}
      loyaltyPoints={selectedCustomer?.loyalty_points || 0}
      loyaltyValue={loyaltyDiscount}
      onOpenLoyalty={selectedCustomer ? () => setLoyaltyOpen(true) : undefined}
      cart={cart}
      totals={totalsWithTimbre}
      activeLineId={activeLineId}
      customer={selectedCustomer}
      onOpenCustomer={() => setCustomerPickerOpen(true)}
      optionsContent={centerOptionsContent}
      priceApprovalEnabled={data.settings.priceApprovalEnabled}
      stockOriginEnabled={data.settings.fiscalOriginMode === 'ENABLED'}
      stockError={factureStockError}
      vatRetentionAmount={totalsWithTimbre.vatRetentionAmount || 0}
      vatRetentionRate={data.settings.vatRetentionRate}
      canCheckout={canCheckoutNow}
      checkoutBusy={checkoutBusy}
      onUpdateQuantity={updateQuantity}
      onUpdatePrice={(lineId, price) => setCart(prev => updateLineUnitPrice(prev, lineId, price))}
      onUpdateDiscount={(lineId, discount) => setCart(prev => updateLineDiscount(prev, lineId, discount))}
      keypadMode={keypadMode}
      keypadBuffer={keypadBuffer}
      onKeypadModeChange={setKeypadMode}
      onKeypadBufferChange={setKeypadBuffer}
      onCheckout={openCheckout}
      onFastCash={() => void fastCash()}
      onOpenRegister={() => setRegisterOpen(true)}
      onOpenTools={() => setMobileToolsOpen(true)}
      onSelectTheme={setPosTheme}
    />
  );

  if (data.loading && data.groups.length === 0) {
    return <div data-pos-theme={posTheme} className="h-dvh bg-surface text-on-surface flex items-center justify-center text-sm">Chargement de la caisse…</div>;
  }

  return (
    <div data-pos-theme={posTheme} className="h-dvh bg-surface text-on-surface flex flex-col overflow-hidden">
      {exchange && (
        <div className="shrink-0 flex items-center justify-between gap-2 bg-info/10 border-b border-info/30 px-3 py-1.5 text-[11px] text-info">
          <span className="min-w-0 truncate">
            Échange · remboursement {formatMoney(exchange.refundTotal)} ({exchange.receiptNumber}) — ajoutez les articles de remplacement.
          </span>
          <button
            type="button"
            aria-label="Annuler le lien d’échange"
            onClick={() => { setExchange(null); setNotice('Lien d’échange annulé : la vente sera une vente normale.'); }}
            className="min-h-[28px] min-w-[28px] inline-flex items-center justify-center rounded-lg hover:bg-info/20"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
      <header className="pos-main-header shrink-0 bg-surface-container-low border-b border-surface-container-highest/60 px-2.5 sm:px-4 py-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-primary-container text-on-primary-container flex items-center justify-center font-black shrink-0">C</div>
          <div className="min-w-0">
            <div className="font-headline font-bold text-sm leading-tight truncate">{shopName || 'Caisse'}</div>
            <div className="hidden sm:block text-[10px] text-on-surface-variant truncate">Caisse</div>
          </div>
        </div>
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={() => setCashierOpen(true)}
            className="hidden md:flex max-w-[190px] min-h-[36px] items-center gap-1.5 rounded-lg bg-surface-container px-2 text-[11px] font-bold text-on-surface-variant truncate"
            aria-label="Changer de caissier"
          >
            <CircleUserRound className="w-4 h-4 shrink-0" />
            <span className="truncate">{cashier?.name || 'Caissier'}</span>
            {(cashier?.role === 'ADMIN' || cashier?.role === 'MANAGER') && <BadgeCheck className="w-3.5 h-3.5 text-primary shrink-0" />}
          </button>
          {session ? (
            <button
              type="button"
              onClick={() => setRegisterOpen(true)}
              className="min-h-[44px] px-2 rounded-lg bg-primary/10 border border-primary/30 text-primary text-[11px] font-mono font-bold max-w-[150px] truncate"
            >
              {session.session_number}
            </button>
          ) : (
            <button type="button" onClick={() => setRegisterOpen(true)} className="min-h-[44px] px-2.5 rounded-lg bg-warning text-on-warning text-[11px] font-bold">
              Ouvrir la caisse
            </button>
          )}
          <button
            type="button"
            onClick={() => setLocationOpen(true)}
            aria-label={`Emplacement de vente : ${locationName}`}
            className="flex min-h-[36px] max-w-[140px] items-center gap-1 rounded-lg bg-surface-container px-2 text-[11px] font-bold text-on-surface-variant"
          >
            <MapPin className="h-4 w-4 shrink-0" />
            <span className="hidden sm:inline truncate">{locationName}</span>
          </button>
          {data.offlineReady && (
            <span
              data-testid="pos-offline-ready"
              title="Catalogue et fiscalité disponibles hors-ligne"
              aria-label="Prêt hors-ligne"
              className="flex min-h-[36px] items-center gap-1 rounded-lg bg-success/10 border border-success/30 px-1.5 sm:px-2 text-[10px] font-bold text-success"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Prêt hors-ligne</span>
            </span>
          )}
          {(data.offline || data.pendingSync > 0 || data.reviewSync > 0) && (
            <button type="button" onClick={() => setOfflineReviewOpen(true)} className="min-h-[44px] px-2 rounded-lg bg-warning/15 text-warning border border-warning/30 text-[10px] font-bold flex items-center gap-1" data-testid="pos-offline-badge">
              <WifiOff className="w-3 h-3" />
              {data.reviewSync > 0 ? `${data.reviewSync} revue` : data.pendingSync > 0 ? `${data.pendingSync}` : 'Hors-ligne'}
            </button>
          )}
          {servicePricingEnabled && (
            <button type="button" onClick={() => setServiceOpen(true)} className="hidden md:flex min-h-[36px] items-center gap-1.5 rounded-lg bg-surface-container px-2.5 text-[11px] font-bold text-on-surface-variant" aria-label="Services copie et impression">
              <Copy className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Services</span>
            </button>
          )}
          <button type="button" onClick={() => setRefundOpen(true)} className="hidden md:flex min-h-[36px] items-center gap-1.5 rounded-lg bg-surface-container px-2.5 text-[11px] font-bold text-on-surface-variant" aria-label="Remboursement">
            <RotateCcw className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">Remboursement</span>
          </button>
          <button type="button" onClick={() => setHardwareOpen(true)} aria-label="Périphériques" className="hidden sm:flex min-w-[36px] min-h-[36px] rounded-lg bg-surface-container items-center justify-center text-on-surface-variant">
            <Wrench className="w-4 h-4" />
          </button>
          <button type="button" onClick={() => setShortcutsOpen(true)} aria-label="Raccourcis clavier" className="hidden md:flex min-w-[36px] min-h-[36px] rounded-lg bg-surface-container items-center justify-center text-on-surface-variant">
            <Keyboard className="w-4 h-4" />
          </button>
          <PosThemeToggle theme={posTheme} onSelect={setPosTheme} />
          <a
            href="/backoffice"
            aria-label="Back-office"
            title="Back-office"
            className="hidden md:flex min-w-[36px] min-h-[36px] rounded-lg bg-surface-container items-center justify-center text-on-surface-variant"
          >
            <LayoutDashboard className="w-4 h-4" />
          </a>
          <button type="button" onClick={() => setCashierOpen(true)} aria-label="Caissier" className="md:hidden min-w-[44px] min-h-[44px] rounded-lg bg-surface-container flex items-center justify-center text-on-surface-variant">
            <CircleUserRound className="w-5 h-5" />
          </button>
        </div>
      </header>

      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {(priceWarning || error || notice || (data.error && data.error !== dismissedDataError) || checkoutRecovery) && (
          <div aria-live="polite" className="shrink-0 px-2.5 pt-2 z-30 space-y-1 max-h-[140px] overflow-y-auto">
            {checkoutRecovery && (
              <div role="alert" className="pointer-events-auto rounded-xl bg-warning/15 border border-warning/30 text-warning text-xs font-bold px-3 py-2 flex items-center justify-between gap-2">
                <span>{CHECKOUT_INTENT_UNKNOWN_MESSAGE}</span>
                <button
                  type="button"
                  disabled={checkoutRecoveryBusy}
                  onClick={() => void verifyCheckoutIntent(checkoutRecovery)}
                  className="min-h-[32px] px-3 rounded-lg bg-warning text-on-warning font-bold disabled:opacity-50"
                >
                  {checkoutRecoveryBusy ? 'Vérification…' : 'Vérifier'}
                </button>
              </div>
            )}
            {data.error && data.error !== dismissedDataError && (
              <div role="alert" className="pointer-events-auto rounded-xl bg-error/15 border border-error/30 text-error text-xs font-bold px-3 py-2 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" /> <span className="min-w-0 flex-1">{data.error}</span>
                <button
                  type="button"
                  onClick={() => {
                    setDismissedDataError(data.error);
                    void data.refresh({ silent: true, keepSession: true });
                  }}
                  className="min-h-[32px] px-2 rounded-lg border border-error/30 hover:bg-error/10"
                >
                  Réessayer
                </button>
                <button type="button" onClick={() => setDismissedDataError(data.error)} aria-label="Fermer l'alerte" className="min-w-[32px] min-h-[32px] rounded-lg hover:bg-error/10 flex items-center justify-center"><X className="w-4 h-4" /></button>
              </div>
            )}
            {error && (
              <div role="alert" className="pointer-events-auto rounded-xl bg-error/15 border border-error/30 text-error text-xs font-bold px-3 py-2 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" /> <span className="min-w-0 flex-1">{error}</span>
                <button type="button" onClick={() => setError(null)} aria-label="Fermer l'erreur" className="min-w-[32px] min-h-[32px] rounded-lg hover:bg-error/10 flex items-center justify-center"><X className="w-4 h-4" /></button>
              </div>
            )}
            {notice && <div className="rounded-xl bg-primary/15 border border-primary/30 text-primary text-xs font-bold px-3 py-2">{notice}</div>}
            {priceWarning && (
              <div className="pointer-events-auto rounded-xl bg-warning/15 border border-warning/30 text-warning text-xs font-bold px-3 py-2 flex items-center gap-2">
                <span className="min-w-0 flex-1">{priceWarning}</span>
                <button type="button" onClick={() => setPriceWarning(null)} aria-label="Fermer l'avertissement" className="min-w-[32px] min-h-[32px] rounded-lg hover:bg-warning/10 flex items-center justify-center"><X className="w-4 h-4" /></button>
              </div>
            )}
          </div>
        )}
        <div className="flex-1 min-h-0 relative overflow-hidden">

        <div className={`pos-center-layout h-full min-h-0 lg:grid lg:p-2.5 xl:p-3 lg:gap-2 xl:gap-3 ${
          posTheme === 'keycap'
            ? 'lg:grid-cols-[minmax(0,1fr)_380px_290px] xl:grid-cols-[minmax(0,1fr)_460px_330px]'
            : catalogView === 'list'
              ? 'lg:grid-cols-[minmax(0,1fr)_420px_300px] xl:grid-cols-[minmax(0,1fr)_450px_320px] min-[1440px]:grid-cols-[minmax(0,1fr)_557px_362px]'
              : 'lg:grid-cols-[minmax(0,1fr)_420px_300px] xl:grid-cols-[minmax(0,1fr)_450px_320px]'
        }`}>
          <div className="h-full min-h-0 pb-[108px] lg:pb-0 overflow-hidden">
            <PosCatalog
              groups={visibleGroups}
              search={search}
              onSearchChange={handleSearchChange}
              onSearchKeyDown={handleSearchKeyDown}
              searchRef={searchRef}
              categories={categories}
              selectedCategory={category}
              onSelectCategory={selectCategory}
              onOpenProduct={openProduct}
              onOpenCamera={() => setCameraOpen(true)}
              onOpenQuickAdd={() => setQuickAddOpen(true)}
              onOpenLookup={() => setLookupOpen(true)}
              customer={selectedCustomer}
              resellerEnabled={resellerEnabled}
              offline={data.offline}
              remaining={remainingGroups}
              onShowMore={() => setDisplayLimit(limit => limit + 100)}
              inCartQuantities={inCartQuantities}
              view={catalogView}
              onViewChange={setCatalogView}
            />
          </div>
          <div className="hidden lg:flex h-full min-h-0">{centerCartPanel}</div>
          <div className="hidden lg:flex h-full min-h-0">{centerDock}</div>
        </div>

        </div>
      </div>


      {/* Mobile bottom navigation + total bar */}
      <div className="lg:hidden shrink-0 border-t border-surface-container-highest/60 bg-surface-container-low">
        <div className="grid grid-cols-4">
          <button type="button" aria-label="Caisse" onClick={() => { setMobileCartOpen(false); setMobileToolsOpen(false); }} className="min-h-[44px] flex flex-col items-center justify-center text-[10px] font-bold text-primary">
            <span className="w-5 h-5 rounded bg-primary/15 flex items-center justify-center">▦</span>
            Caisse
          </button>
          <button type="button" onClick={() => setMobileCartOpen(true)} className="min-h-[44px] flex flex-col items-center justify-center text-[10px] font-bold text-on-surface-variant" aria-label="Paniers">
            <span className="w-5 h-5 rounded bg-surface-container flex items-center justify-center">▤</span>
            Panier
          </button>
          <button type="button" aria-label="Clients" onClick={() => setCustomerPickerOpen(true)} className="min-h-[44px] flex flex-col items-center justify-center text-[10px] font-bold text-on-surface-variant">
            <span className="w-5 h-5 rounded bg-surface-container flex items-center justify-center">☺</span>
            Clients
          </button>
          <button type="button" aria-label="Outils" onClick={() => setMobileToolsOpen(true)} className="min-h-[44px] flex flex-col items-center justify-center text-[10px] font-bold text-on-surface-variant">
            <span className="w-5 h-5 rounded bg-surface-container flex items-center justify-center">⚙</span>
            Outils
          </button>
        </div>
        <div className="px-3 pb-2 pt-1 flex items-center gap-2">
          <div className="flex flex-col min-w-0">
            <span className="text-[9px] font-bold uppercase tracking-wider text-on-surface-variant">Total</span>
            <span aria-live="polite" className="font-mono font-black text-primary text-lg leading-none">{formatMoney(totalsWithTimbre.totalDue ?? totalsWithTimbre.totalTTC)}</span>
          </div>
          <button type="button" onClick={() => setMobileCartOpen(true)} className="flex-1 min-h-[44px] rounded-xl bg-surface-container-high border border-surface-container-highest/60 font-bold text-xs">
            Panier ({cart.reduce((sum, line) => sum + line.quantity, 0)})
          </button>
          <button
            type="button"
            onClick={openCheckout}
            disabled={!cart.length || checkoutBusy}
            className="flex-1 min-h-[44px] rounded-xl bg-primary-container text-on-primary-container font-black text-sm disabled:opacity-40"
          >
            Encaisser
          </button>
        </div>
      </div>

      {/* Mobile cart drawer */}
      {mobileCartOpen && (
        <div className="fixed inset-0 z-40 bg-black/50 lg:hidden" role="presentation" onClick={() => setMobileCartOpen(false)}>
          <div data-dialog="pos-mobile-cart" role="dialog" aria-modal="true" aria-label="Panier" data-testid="pos-mobile-cart-drawer" className="absolute inset-x-0 bottom-0 top-12 max-h-[calc(100dvh-3rem)] rounded-t-2xl overflow-hidden bg-surface-container-low" onClick={event => event.stopPropagation()}>
            {cartPanel}
          </div>
        </div>
      )}

      {mobileToolsOpen && (
        <div className="fixed inset-0 z-40 bg-black/50 flex items-end sm:items-center sm:justify-center p-0 sm:p-4" role="presentation" onClick={() => setMobileToolsOpen(false)}>
          <div data-dialog="pos-mobile-tools" role="dialog" aria-modal="true" aria-label="Outils de caisse" className="w-full sm:max-w-lg max-h-[92dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-surface-container border border-surface-container-highest/60 p-4 space-y-2" onClick={event => event.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-sm">Outils</h2>
              <button type="button" onClick={() => setMobileToolsOpen(false)} className="min-w-[44px] min-h-[44px] rounded-xl bg-surface-container-high text-xs font-bold">Fermer</button>
            </div>
            <div className="space-y-2 text-xs font-bold">
              <p className="text-[10px] font-bold uppercase tracking-widest text-on-surface-variant">Caisse</p>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={() => { setMobileToolsOpen(false); setRegisterOpen(true); }} className="min-h-[44px] rounded-xl bg-surface-container-high">Caisse / Z</button>
                <button type="button" onClick={() => { setMobileToolsOpen(false); setLocationOpen(true); }} className="min-h-[44px] rounded-xl bg-surface-container-high">Stock · {locationName}</button>
                <button type="button" onClick={() => { setMobileToolsOpen(false); setRefundOpen(true); }} className="min-h-[44px] rounded-xl bg-surface-container-high">Remboursement</button>
                <button type="button" onClick={() => { setMobileToolsOpen(false); setHeldOpen(true); }} className="min-h-[44px] rounded-xl bg-surface-container-high">Paniers en attente</button>
                <button type="button" onClick={() => { setMobileToolsOpen(false); setQuickAddOpen(true); }} className="min-h-[44px] rounded-xl bg-surface-container-high">Article libre</button>
              </div>
              <p className="text-[10px] font-bold uppercase tracking-widest text-on-surface-variant">Articles & clients</p>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={() => { setMobileToolsOpen(false); setCameraOpen(true); }} className="min-h-[44px] rounded-xl bg-surface-container-high">Scanner caméra</button>
                <button type="button" onClick={() => { setMobileToolsOpen(false); setLookupOpen(true); }} className="min-h-[44px] rounded-xl bg-surface-container-high">Prix</button>
                {servicePricingEnabled && (
                  <button type="button" onClick={() => { setMobileToolsOpen(false); setServiceOpen(true); }} className="min-h-[44px] rounded-xl bg-surface-container-high">Services</button>
                )}
                {containersEnabled && (
                  <button type="button" onClick={() => { setMobileToolsOpen(false); setContainerOpen(true); }} className="min-h-[44px] rounded-xl bg-surface-container-high">Consignes</button>
                )}
              </div>
              <p className="text-[10px] font-bold uppercase tracking-widest text-on-surface-variant">Système</p>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={() => { setMobileToolsOpen(false); setOfflineReviewOpen(true); }} className="min-h-[44px] rounded-xl bg-surface-container-high">File hors-ligne</button>
                <button type="button" onClick={() => { setMobileToolsOpen(false); setHardwareOpen(true); }} className="min-h-[44px] rounded-xl bg-surface-container-high">Périphériques</button>
                <button type="button" onClick={() => { setMobileToolsOpen(false); setShortcutsOpen(true); }} className="min-h-[44px] rounded-xl bg-surface-container-high">Raccourcis</button>
                <PosThemeToggle theme={posTheme} onSelect={setPosTheme} variant="menu" />
                <button type="button" onClick={() => { setMobileToolsOpen(false); setCashierOpen(true); }} className="min-h-[44px] rounded-xl bg-surface-container-high">Caissier</button>
              </div>
              <a
                href="/backoffice"
                className="flex min-h-[44px] items-center justify-center rounded-xl border border-primary/30 bg-primary/10 text-xs font-bold text-primary"
              >
                Back-office
              </a>
            </div>
          </div>
        </div>
      )}

      {undoSnapshot && (
        <div className="fixed bottom-24 lg:bottom-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 rounded-xl bg-surface-inverse text-on-inverse px-4 py-2 text-xs font-bold shadow-xl">
          Panier vidé
          <button type="button" onClick={undoClear} className="min-h-[44px] px-3 rounded-lg bg-primary text-on-primary font-bold">Annuler</button>
        </div>
      )}

      {undoRemovedLine && (
        <div className="fixed bottom-24 lg:bottom-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 rounded-xl bg-surface-inverse text-on-inverse px-4 py-2 text-xs font-bold shadow-xl">
          <span className="max-w-[220px] truncate">{undoRemovedLine.line.is_quick_add ? undoRemovedLine.line.quick_add_name : undoRemovedLine.line.sku.name} retiré</span>
          <button type="button" onClick={undoRemoveLine} className="min-h-[44px] px-3 rounded-lg bg-primary text-on-primary font-bold">Annuler</button>
        </div>
      )}

      <PosProductPicker group={pickerGroup} customer={selectedCustomer} resellerEnabled={resellerEnabled} onClose={() => setPickerGroup(null)} onSelect={addSku} />
      <PosCustomerPicker
        isOpen={customerPickerOpen}
        customers={data.customers}
        selectedCustomerId={customerId}
        canCreate={isAdminAuthenticated()}
        onSelect={selectCustomer}
        onCreate={() => { setCustomerPickerOpen(false); setCreateCustomerOpen(true); }}
        onClose={() => setCustomerPickerOpen(false)}
      />
      <PosCheckoutModal
        isOpen={checkoutOpen}
        onClose={() => setCheckoutOpen(false)}
        totals={totalsWithTimbre}
        cartCount={cart.length}
        customer={selectedCustomer}
        session={session}
        enabledMethods={data.settings.enabledPaymentMethods.filter(method =>
          instrumentsEnabled || !['CHECK', 'TRAITE', 'TRANSFER'].includes(method)
        )}
        cashRoundingMode={data.settings.cashRoundingMode}
        approvalContext={{
          requester: cashier?.name || 'Caissier',
          counter: session?.counter_name || 'Caisse',
          before: approvalBeforeTotal,
          after: totalsWithTimbre.amountToCollect ?? totalsWithTimbre.totalDue ?? totalsWithTimbre.totalTTC
        }}
        onOpenSession={() => { setCheckoutOpen(false); setRegisterOpen(true); }}
        onComplete={runCheckout}
      />
      <PosRegisterModal
        isOpen={registerOpen}
        session={session}
        counters={data.counters}
        activeCartCount={cart.length}
        heldCartCount={heldCount}
        onClose={() => setRegisterOpen(false)}
        onSessionChanged={next => { data.setSession(next); void data.refresh({ silent: true, keepSession: Boolean(next) }); }}
        onRefresh={() => data.refresh({ silent: true, keepSession: true })}
      />
      <PosHeldCartsModal
        isOpen={heldOpen}
        groups={data.groups}
        currentCart={cart}
        currentCustomer={selectedCustomer}
        currentSaleDiscount={saleDiscount}
        onResume={resumeHeld}
        onHoldCurrent={() => { setCart([]); setSaleDiscountInput(''); setCoupon(null); setLoyalty(null); setExchange(null); }}
        checkPrices={held => checkHeldCartPrices(held, data.groups, resellerEnabled)}
        onClose={() => setHeldOpen(false)}
      />
      <PosQuickAddModal
        isOpen={quickAddOpen}
        onClose={() => setQuickAddOpen(false)}
        onAdd={(name, price, quantity) => { activateLastLineRef.current = true; setCart(prev => addQuickAddLine(prev, name, price, { quantity })); }}
      />
      <PosCameraScanner isOpen={cameraOpen} onClose={() => setCameraOpen(false)} onScan={handleBarcode} />
      <PosPriceLookup isOpen={lookupOpen} groups={data.groups} customer={selectedCustomer} resellerEnabled={resellerEnabled} onAdd={addSku} onClose={() => setLookupOpen(false)} />
      <PosServiceModal
        isOpen={serviceOpen}
        tiers={data.settings.servicePricingTiers}
        fallbackPrices={data.settings.serviceFallbackPrices}
        onAdd={(name, price, quantity) => { activateLastLineRef.current = true; setCart(prev => addQuickAddLine(prev, name, price, { quantity })); }}
        onClose={() => setServiceOpen(false)}
      />
      <PosHardwareModal isOpen={hardwareOpen} onClose={() => setHardwareOpen(false)} hardware={hardware} />
      <PosShortcutsModal isOpen={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <PosLocationPicker
        isOpen={locationOpen}
        onClose={() => setLocationOpen(false)}
        currentId={saleLocationId}
        pendingSync={data.pendingSync}
        offline={data.offline || (typeof navigator !== 'undefined' && navigator.onLine === false)}
        onSelect={changeLocation}
      />
      <PosLoyaltyDialog
        isOpen={loyaltyOpen}
        onClose={() => setLoyaltyOpen(false)}
        customer={selectedCustomer}
        subtotal={couponBase}
        applied={loyalty}
        offline={data.offline || (typeof navigator !== 'undefined' && navigator.onLine === false)}
        onApply={value => {
          setLoyalty(value);
          loyaltyBaseRef.current = couponBase;
          setCoupon(null);
        }}
        onRemove={() => setLoyalty(null)}
      />
      <PosCouponDialog
        isOpen={couponOpen}
        onClose={() => setCouponOpen(false)}
        subtotal={couponBase}
        applied={coupon}
        offline={data.offline || (typeof navigator !== 'undefined' && navigator.onLine === false)}
        onApply={setCoupon}
        onRemove={() => setCoupon(null)}
      />
      <PosOfflineReview isOpen={offlineReviewOpen} onClose={() => setOfflineReviewOpen(false)} onChanged={() => data.refresh({ silent: true, keepSession: true })} />
      <PosUomPrompt
        prompt={uomPrompt}
        onAddSeparate={confirmUomPrompt}
        onCancel={() => setUomPrompt(null)}
      />
      <PosLotPicker
        sku={lotPrompt?.sku || null}
        onSelect={confirmLotPrompt}
        onCancel={() => setLotPrompt(null)}
      />
      <PosSerialPicker
        sku={serialPrompt?.sku || null}
        onSelect={confirmSerialPrompt}
        onCancel={() => setSerialPrompt(null)}
      />
      <PosCashierModal isOpen={cashierOpen} onClose={() => setCashierOpen(false)} onSessionChanged={setCashier} />
      <PosSaleSuccessModal
        sale={receiptSale}
        onClose={() => { setReceiptSale(null); setTimeout(() => focusSearch(), 40); }}
        onPrintReceipt={() => setPrintReceiptId(receiptSale?.id || receiptSale?.receipt_number || null)}
        onPrintInvoice={() => setPrintInvoiceId(receiptSale?.id || null)}
        onPrintDeliveryNote={() => setPrintDeliveryId(receiptSale?.id || null)}
        onDeferredInvoice={isAdminAuthenticated() ? () => setDeferredInvoiceSaleId(receiptSale?.id || null) : undefined}
        onStartNext={() => { setReceiptSale(null); setTimeout(() => focusSearch(), 40); }}
        fiscalOriginMode={data.settings.fiscalOriginMode}
      />
      <RefundModal
        isOpen={refundOpen}
        onClose={() => setRefundOpen(false)}
        onRefundCompleted={() => data.refresh({ silent: true, keepSession: true })}
        activeSessionId={session?.id || null}
        onStartExchange={startExchange}
      />
      <CreateCustomerModal
        isOpen={createCustomerOpen}
        onClose={() => setCreateCustomerOpen(false)}
        onSuccess={() => { setCreateCustomerOpen(false); void data.refresh({ silent: true, keepSession: true }); }}
      />
      <ContainerTransactionModal
        isOpen={containerOpen}
        onClose={() => setContainerOpen(false)}
        onSuccess={() => data.refresh({ silent: true, keepSession: true })}
        customers={data.customers as any}
        containerTypes={data.containers as any}
        initialCustomerId={selectedCustomer?.id || null}
      />
      <ReceiptPrintModal isOpen={Boolean(printReceiptId)} onClose={() => setPrintReceiptId(null)} saleId={printReceiptId} />
      <InvoicePrintModal isOpen={Boolean(printInvoiceId)} onClose={() => setPrintInvoiceId(null)} saleId={printInvoiceId} />
      <DeliveryNotePrintModal isOpen={Boolean(printDeliveryId)} onClose={() => setPrintDeliveryId(null)} saleId={printDeliveryId} />
      <FiscalInvoiceModal
        isOpen={Boolean(deferredInvoiceSaleId)}
        saleId={deferredInvoiceSaleId}
        onClose={() => setDeferredInvoiceSaleId(null)}
        onPrint={invoice => setDeferredInvoicePrintId(invoice.id)}
      />
      <FiscalInvoicePrintModal
        isOpen={Boolean(deferredInvoicePrintId)}
        invoiceId={deferredInvoicePrintId}
        onClose={() => {
          setDeferredInvoicePrintId(null);
          setDeferredInvoiceSaleId(null);
          setReceiptSale(null);
        }}
      />
    </div>
  );
};

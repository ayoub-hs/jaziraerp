import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, BadgePercent, Coins, HandCoins, Menu, PauseCircle, Store, Tag, User, X } from 'lucide-react';
import { formatMoney } from '../../utils/formatters.js';
import { percentToTnd } from '../../../shared/discounts.js';
import { lineGross, lineAllowsDecimalQuantity } from './posCart.js';
import { isIntegerQuantity } from '../../../shared/decimalQty.js';
import type { PosTheme } from '../../services/posTheme.js';
import { allocateStockOrigin, TICKET_STOCK_PRIORITY } from '../../../shared/stockOrigin.js';
import { customerTierLabel, type PosCustomer, type PosTotals, type SkuCartLine } from './posTypes.js';
import { PosThemeToggle } from './PosThemeToggle.js';

interface PosCenterDockProps {
  theme: PosTheme;
  shopName: string;
  session: { session_number: string; counter_name: string } | null;
  offlineReady: boolean;
  offline: boolean;
  pendingSync: number;
  reviewSync: number;
  documentType: 'TICKET' | 'FACTURE';
  onDocumentTypeChange: (value: 'TICKET' | 'FACTURE') => void;
  heldCount: number;
  onOpenHeld: () => void;
  saleDiscountInput: string;
  onSaleDiscountChange: (value: string) => void;
  coupon?: { code: string; discount: number } | null;
  onOpenCoupon?: () => void;
  onRemoveCoupon?: () => void;
  loyaltyPoints?: number;
  loyaltyValue?: number;
  onOpenLoyalty?: () => void;
  cart: SkuCartLine[];
  totals: PosTotals;
  activeLineId: string | null;
  customer: PosCustomer | null;
  onOpenCustomer: () => void;
  optionsContent: React.ReactNode;
  priceApprovalEnabled: boolean;
  stockOriginEnabled: boolean;
  stockError?: string | null;
  vatRetentionAmount: number;
  vatRetentionRate: number;
  canCheckout: boolean;
  checkoutBusy: boolean;
  onUpdateQuantity: (lineId: string, quantity: number) => void;
  onUpdatePrice: (lineId: string, price: number) => void;
  onUpdateDiscount: (lineId: string, discount: number) => void;
  /** Controlled keypad state; omit for the standalone/legacy dock. */
  keypadMode?: 'QUANTITY' | 'AMOUNT' | 'DISCOUNT';
  keypadBuffer?: string;
  onKeypadModeChange?: (mode: 'QUANTITY' | 'AMOUNT' | 'DISCOUNT') => void;
  onKeypadBufferChange?: (value: string) => void;
  onCheckout: () => void;
  onFastCash: () => void;
  onOpenRegister: () => void;
  onOpenTools: () => void;
  onSelectTheme: (theme: PosTheme) => void;
}

const KEYPAD_KEYS = ['7', '8', '9', '4', '5', '6', '1', '2', '3', '.', '0', 'C'] as const;

function itemCount(cart: SkuCartLine[]): number {
  return cart.reduce((sum, line) => sum + line.quantity, 0);
}

export const PosCenterDock: React.FC<PosCenterDockProps> = ({
  theme,
  shopName,
  session,
  offlineReady,
  offline,
  pendingSync,
  reviewSync,
  documentType,
  onDocumentTypeChange,
  heldCount,
  onOpenHeld,
  saleDiscountInput,
  onSaleDiscountChange,
  coupon,
  onOpenCoupon,
  onRemoveCoupon,
  loyaltyPoints,
  loyaltyValue,
  onOpenLoyalty,
  cart,
  totals,
  activeLineId,
  customer,
  onOpenCustomer,
  optionsContent,
  priceApprovalEnabled,
  stockOriginEnabled,
  stockError,
  vatRetentionAmount,
  vatRetentionRate,
  canCheckout,
  checkoutBusy,
  onUpdateQuantity,
  onUpdatePrice,
  onUpdateDiscount,
  keypadMode: controlledKeypadMode,
  keypadBuffer: controlledKeypadBuffer,
  onKeypadModeChange,
  onKeypadBufferChange,
  onCheckout,
  onFastCash,
  onOpenRegister,
  onOpenTools,
  onSelectTheme,
}) => {
  const [localKeypadBuffer, setLocalKeypadBuffer] = useState('');
  const [localKeypadMode, setLocalKeypadMode] = useState<'QUANTITY' | 'AMOUNT' | 'DISCOUNT'>('QUANTITY');
  const keypadBuffer = controlledKeypadBuffer ?? localKeypadBuffer;
  const keypadMode = controlledKeypadMode ?? localKeypadMode;
  const setKeypadBuffer = onKeypadBufferChange ?? setLocalKeypadBuffer;
  const setKeypadMode = onKeypadModeChange ?? setLocalKeypadMode;
  const [discountEditing, setDiscountEditing] = useState(false);
  const [discountDraft, setDiscountDraft] = useState(saleDiscountInput);
  const [globalDiscountPercent, setGlobalDiscountPercent] = useState(false);
  const [lineDiscountPercent, setLineDiscountPercent] = useState(false);
  const activeLine = useMemo(
    () => cart.find(line => line.line_id === activeLineId) ?? cart[0] ?? null,
    [cart, activeLineId]
  );
  const libreAvailable = Math.max(0, Number(activeLine?.sku.stock_libre_quantity ?? 0) || 0);
  const invoiceAvailable = Math.max(
    0,
    Number(activeLine?.sku.stock_invoice_quantity ?? activeLine?.sku.stock_quantity ?? 0) || 0
  );
  const allocation = activeLine
    && documentType === 'TICKET'
    && stockOriginEnabled
    && !activeLine.is_quick_add
    && activeLine.sku.track_stock === 1
    ? allocateStockOrigin({
        qty: activeLine.quantity,
        qtyBase: activeLine.qty_base,
        packMultiplier: Number(activeLine.uom.factor_to_base) || 1,
        preferred: TICKET_STOCK_PRIORITY,
        availablePreferred: libreAvailable,
        mode: 'ENABLED'
      })
    : null;
  const priceApprovalWarning = Boolean(
    priceApprovalEnabled
      && activeLine
      && (activeLine.overridden || Number(activeLine.discount_amount) > 0)
  );
  const displayValue = keypadBuffer || (activeLine
    ? keypadMode === 'QUANTITY'
      ? activeLine.quantity.toFixed(3)
      : keypadMode === 'AMOUNT'
        ? activeLine.unit_price.toFixed(3)
        : lineDiscountPercent
          ? '0.000'
          : Number(activeLine.discount_amount || 0).toFixed(3)
    : '0.000');
  const readoutLabel = keypadMode === 'QUANTITY'
    ? 'Quantité'
    : keypadMode === 'AMOUNT'
      ? 'Prix unitaire'
      : lineDiscountPercent
        ? 'Remise ligne (%)'
        : 'Remise ligne';
  const keypadModes = [
    ['QUANTITY', 'Quantité'],
    ['AMOUNT', 'Prix'],
    ['DISCOUNT', 'Remise']
  ] as const;
  const amountToCollect = totals.amountToCollect ?? totals.totalDue ?? totals.totalTTC;
  const count = itemCount(cart);
  const tierLabel = customer ? customerTierLabel(customer.type) : null;
  const creditLimit = customer?.credit_limit;
  const creditExposure = customer ? Number(customer.total_debt || 0) + Number(amountToCollect) : 0;
  const overCredit = creditLimit !== null && creditLimit !== undefined && creditExposure > Number(creditLimit) + 0.0005;
  const nearCredit = creditLimit !== null && creditLimit !== undefined
    && !overCredit
    && creditExposure >= Number(creditLimit) * 0.9;
  const stockSplit = useMemo(() => {
    if (!stockOriginEnabled) return null;
    let invoice = 0;
    let libre = 0;
    for (const line of cart) {
      if (line.is_quick_add || line.sku.track_stock !== 1) continue;
      if (documentType === 'FACTURE') {
        invoice += Number(line.qty_base) || 0;
        continue;
      }
      const libreAvailable = Math.max(0, Number(line.sku.stock_libre_quantity ?? 0) || 0);
      const allocation = allocateStockOrigin({
        qty: line.quantity,
        qtyBase: line.qty_base,
        packMultiplier: Number(line.uom.factor_to_base) || 1,
        preferred: TICKET_STOCK_PRIORITY,
        availablePreferred: libreAvailable,
        mode: 'ENABLED'
      });
      invoice += allocation.invoice_qty_base;
      libre += allocation.libre_qty_base;
    }
    return { invoice, libre };
  }, [cart, documentType, stockOriginEnabled]);
  const statusLabel = offline
    ? 'Hors-ligne'
    : reviewSync > 0
      ? `${reviewSync} à revoir`
      : pendingSync > 0
        ? `${pendingSync} en attente`
        : offlineReady
          ? 'Hors-ligne prêt'
          : 'En ligne';
  const statusClass = offline || reviewSync > 0 || pendingSync > 0 ? 'text-warning' : 'text-success';

  useEffect(() => {
    setKeypadMode('QUANTITY');
    setKeypadBuffer('');
  }, [activeLine?.line_id]);

  useEffect(() => {
    setKeypadBuffer('');
  }, [keypadMode]);

  useEffect(() => {
    if (!discountEditing) setDiscountDraft(saleDiscountInput);
  }, [saleDiscountInput, discountEditing]);

  const applyDiscount = () => {
    const parsed = Number(discountDraft);
    if (globalDiscountPercent && Number.isFinite(parsed)) {
      const base = cart.reduce(
        (sum, line) => sum + Math.max(0, lineGross(line) - Number(line.discount_amount || 0)),
        0
      );
      onSaleDiscountChange(percentToTnd(base, parsed).toFixed(3));
    } else {
      onSaleDiscountChange(discountDraft);
    }
    setDiscountEditing(false);
  };

  const pressKey = (key: string) => {
    if (key === 'C') {
      setKeypadBuffer('');
      return;
    }
    if (key === '.' && keypadBuffer.includes('.')) return;
    // T7: the decimal point itself is refused on piece/pack lines.
    if (key === '.' && keypadMode === 'QUANTITY' && activeLine && !lineAllowsDecimalQuantity(activeLine)) return;
    if (keypadBuffer.length >= 8) return;
    setKeypadBuffer(`${keypadBuffer}${key}`);
  };

  const applyKeypad = () => {
    if (!activeLine || !keypadBuffer) return;
    const value = Number(keypadBuffer);
    if (!Number.isFinite(value) || value < 0) return;
    if (keypadMode === 'QUANTITY') {
      if (value <= 0) return;
      if (!isIntegerQuantity(value) && !lineAllowsDecimalQuantity(activeLine)) return;
      onUpdateQuantity(activeLine.line_id, value);
    } else if (keypadMode === 'AMOUNT') {
      onUpdatePrice(activeLine.line_id, value);
    } else {
      const discount = lineDiscountPercent ? percentToTnd(lineGross(activeLine), value) : value;
      onUpdateDiscount(activeLine.line_id, discount);
    }
    setKeypadBuffer('');
  };

  return (
    <aside
      aria-label="Totaux et pavé de saisie"
      data-pos-inverse="true"
      className="h-full min-h-0 w-full rounded-2xl border border-surface-container-highest/70 bg-surface-container-low p-3 flex flex-col gap-2.5 overflow-y-auto [@media(max-height:820px)]:gap-2"
    >
      {theme === 'keycap' && (
        <div className="flex items-start justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <p className="font-mono text-[10px] font-bold uppercase tracking-wider text-warning truncate">
              {shopName || 'Caisse'} · {session?.counter_name || 'Caisse'}
            </p>
            <p className={`font-mono text-[10px] font-bold ${statusClass}`}>
              {statusLabel}
            </p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onOpenRegister}
              aria-label="Caisse et clôture"
              title="Caisse & clôture"
              className="flex h-9 w-9 items-center justify-center rounded-lg bg-surface-container text-on-surface-variant"
            >
              <Store className="h-4 w-4" />
            </button>
            <PosThemeToggle theme={theme} onSelect={onSelectTheme} />
            <button
              type="button"
              onClick={onOpenTools}
              aria-label="Outils de caisse"
              className="flex h-9 w-9 items-center justify-center rounded-lg bg-surface-container text-on-surface-variant"
            >
              <Menu className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={onOpenCustomer}
        className={`shrink-0 min-h-[44px] rounded-xl border px-3 py-2 text-left flex items-center justify-between gap-2 ${
          customer
            ? 'bg-primary/10 border-primary/30 text-on-surface'
            : 'bg-surface-container border-surface-container-highest/60 text-on-surface-variant'
        }`}
      >
        <span className="flex min-w-0 items-center gap-2">
          <User className="h-4 w-4 shrink-0" />
          <span className="truncate text-xs font-bold">{customer?.name || 'Client passager'}</span>
        </span>
        <span className="text-[10px] font-bold uppercase">{customer ? tierLabel : 'Changer'}</span>
      </button>
      {customer && onOpenLoyalty && (
        <button
          type="button"
          data-testid="pos-open-loyalty"
          onClick={onOpenLoyalty}
          className="flex min-h-[36px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-surface-container-highest/60 bg-surface-container px-2 text-[11px] font-bold text-on-surface-variant"
        >
          <Coins className="h-3.5 w-3.5" />
          Points : {loyaltyPoints || 0}
          {(loyaltyValue || 0) > 0 ? ` · −${formatMoney(loyaltyValue || 0)}` : ''}
        </button>
      )}
      {customer && (
        <div className="flex justify-between gap-2 px-1 text-[10px] text-on-surface-variant [@media(max-height:820px)]:hidden">
          <span className="min-w-0 truncate">
            MF <strong className="font-mono">{customer.matricule_fiscal || '—'}</strong>
            <span className="mx-1">·</span>
            Encours <strong className="font-mono">{formatMoney(customer.total_debt || 0)}</strong>
          </span>
          <span className={`shrink-0 font-bold ${overCredit ? 'text-warning' : nearCredit ? 'text-warning' : ''}`}>
            {creditLimit !== null && creditLimit !== undefined
              ? `Plafond ${formatMoney(creditLimit)}${overCredit ? ' dépassé' : nearCredit ? ' bientôt' : ''}`
              : 'Sans plafond'}
          </span>
        </div>
      )}

      <section className="shrink-0 rounded-xl border border-surface-container-highest/70 bg-surface-container p-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1">
            <span className="truncate text-[10px] font-bold uppercase tracking-wider text-on-surface-variant">
              {documentType === 'FACTURE' ? 'Total facture TTC' : 'Total TTC'}
            </span>
            {documentType === 'FACTURE' && customer && (customer.type !== 'RETAIL' || customer.matricule_fiscal) && (
              <span className="shrink-0 rounded bg-primary/10 px-1 py-0.5 text-[9px] font-bold text-primary">B2B</span>
            )}
          </div>
          <span className="font-mono text-[11px] text-on-surface-variant">{count.toLocaleString('fr-FR')} {count === 1 ? 'article' : 'articles'}</span>
        </div>
        <p aria-live="polite" className="mt-1 font-mono text-3xl xl:text-4xl font-bold text-primary tabular-nums whitespace-nowrap">
          {formatMoney(totals.totalTTC)}
        </p>
        <div className="mt-1 flex items-center justify-between gap-2 font-mono text-[11px] text-on-surface-variant">
          <span>HT {formatMoney(totals.subtotalHT)}</span>
          <span>TVA {formatMoney(totals.tvaAmount)}</span>
        </div>
        {coupon && (
          <div
            data-testid="pos-applied-coupon"
            className="mt-1 flex items-center justify-between gap-2 text-[10px] font-bold text-success [@media(max-height:820px)]:hidden"
          >
            <span className="flex min-w-0 items-center gap-1">
              <BadgePercent className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Code {coupon.code}</span>
            </span>
            <span className="flex shrink-0 items-center gap-1 font-mono">
              −{formatMoney(coupon.discount)}
              {onRemoveCoupon && (
                <button
                  type="button"
                  aria-label="Retirer le code promotionnel"
                  onClick={onRemoveCoupon}
                  className="ml-1 inline-flex h-5 w-5 items-center justify-center rounded hover:text-error"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </span>
          </div>
        )}
        {(stockError || stockSplit || Number(totals.timbreAmount) > 0) && (
          <div
            role={stockError ? 'alert' : undefined}
            className={`mt-0.5 flex items-center justify-between gap-2 font-mono text-[10px] ${
              stockError ? 'text-error' : 'text-on-surface-variant [@media(max-height:820px)]:hidden'
            }`}
          >
            {stockError ? (
              <span className="min-w-0 truncate font-bold" title={stockError}>{stockError}</span>
            ) : (
              <>
                <span>
                  {stockSplit
                    ? `${documentType === 'FACTURE' ? 'Stock facturé' : 'À facturer'} ${stockSplit.invoice.toFixed(2)}${documentType === 'TICKET' ? ` · Libre ${stockSplit.libre.toFixed(2)}` : ''}`
                    : ''}
                </span>
                {Number(totals.timbreAmount) > 0 && <span>Timbre {formatMoney(totals.timbreAmount)}</span>}
              </>
            )}
          </div>
        )}
        {vatRetentionAmount > 0 && (
          <div className="mt-0.5 flex items-center justify-between gap-2 font-mono text-[10px] text-warning [@media(max-height:820px)]:hidden">
            <span>TVA retenue {vatRetentionRate}%</span>
            <span>-{formatMoney(vatRetentionAmount)}</span>
          </div>
        )}
        {amountToCollect !== totals.totalTTC && (
          <div className="mt-2 flex items-center justify-between border-t border-surface-container-highest/60 pt-2 [@media(max-height:820px)]:hidden">
            <span className="text-[10px] font-bold uppercase tracking-wider text-on-surface-variant">Net à payer</span>
            <span className="font-mono font-bold text-primary tabular-nums">{formatMoney(amountToCollect)}</span>
          </div>
        )}
      </section>

      <div className="flex items-center gap-2 shrink-0">
        {session ? (
          <button
            type="button"
            onClick={onCheckout}
            data-testid="pos-cart-checkout"
            aria-label="Encaisser"
            disabled={!canCheckout || cart.length === 0 || checkoutBusy}
            className="flex-1 h-12 rounded-xl bg-primary-container text-on-primary-container font-bold text-sm disabled:opacity-40"
          >
            {checkoutBusy
              ? 'Encaissement…'
              : amountToCollect !== totals.totalTTC
                ? `Encaisser ${formatMoney(amountToCollect)}`
                : 'Encaisser'}
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenRegister}
            className="flex-1 h-12 rounded-xl border border-warning/40 bg-warning/15 text-warning font-bold text-xs flex items-center justify-center gap-2"
          >
            <AlertCircle className="h-4 w-4" /> Ouvrir la caisse
          </button>
        )}
        <button
          type="button"
          onClick={onFastCash}
          disabled={!canCheckout || cart.length === 0 || checkoutBusy}
          aria-label="Encaissement rapide en espèces"
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-surface-container-highest/70 bg-surface-container-high text-on-surface disabled:opacity-40"
        >
          <HandCoins className="h-5 w-5" />
        </button>
      </div>

      {optionsContent && (
        <div className="shrink-0 [@media(max-height:820px)]:hidden">{optionsContent}</div>
      )}

      <div className="relative grid grid-cols-3 gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onOpenHeld}
          className="flex h-11 items-center justify-center gap-1 rounded-xl bg-surface-container text-[11px] font-bold text-on-surface-variant"
        >
          <PauseCircle className="h-4 w-4 shrink-0" /> <span className="truncate">Attente ({heldCount})</span>
        </button>
        <div role="group" aria-label="Type de document" className="flex h-11 items-center rounded-xl bg-surface-container p-0.5">
          <button
            type="button"
            onClick={() => onDocumentTypeChange('TICKET')}
            aria-pressed={documentType === 'TICKET'}
            className={`h-full flex-1 rounded-lg px-0.5 text-[10px] font-bold ${
              documentType === 'TICKET' ? 'bg-primary-container text-on-primary-container' : 'text-on-surface-variant'
            }`}
          >
            Ticket
          </button>
          <button
            type="button"
            onClick={() => onDocumentTypeChange('FACTURE')}
            disabled={documentType === 'TICKET' && offline}
            aria-pressed={documentType === 'FACTURE'}
            title={documentType === 'TICKET' && offline ? 'La vente facturée est disponible en ligne uniquement.' : 'Facture'}
            className={`h-full flex-1 rounded-lg px-0.5 text-[10px] font-bold disabled:opacity-40 ${
              documentType === 'FACTURE' ? 'bg-primary-container text-on-primary-container' : 'text-on-surface-variant'
            }`}
          >
            Facture
          </button>
        </div>
        <button
          type="button"
          data-testid="pos-global-discount"
          aria-expanded={discountEditing}
          onClick={() => {
            setDiscountDraft(saleDiscountInput);
            setGlobalDiscountPercent(false);
            setDiscountEditing(open => !open);
          }}
          className={`flex h-11 items-center justify-center gap-1 rounded-xl text-[11px] font-bold ${
            theme === 'keycap' ? 'bg-action-attention text-on-action-attention' : 'bg-surface-container text-tertiary'
          }`}
        >
          <Tag className="h-4 w-4 shrink-0" /> <span className="truncate">Remise</span>
        </button>
        {discountEditing && (
          <div className="absolute bottom-full left-0 right-0 z-30 mb-2 flex flex-col gap-2 rounded-xl border border-surface-container-highest/70 bg-surface-container-low p-2 shadow-xl">
            <div className="flex items-center gap-2">
            <div role="group" aria-label="Unité de remise" className="flex shrink-0 items-center rounded-lg bg-surface-container p-0.5">
              <button
                type="button"
                aria-pressed={!globalDiscountPercent}
                onClick={() => setGlobalDiscountPercent(false)}
                className={`min-h-[40px] rounded-md px-2 text-[11px] font-bold ${!globalDiscountPercent ? 'bg-primary-container text-on-primary-container' : 'text-on-surface-variant'}`}
              >
                DT
              </button>
              <button
                type="button"
                aria-pressed={globalDiscountPercent}
                onClick={() => { setGlobalDiscountPercent(true); setDiscountDraft(''); }}
                className={`min-h-[40px] rounded-md px-2 text-[11px] font-bold ${globalDiscountPercent ? 'bg-primary-container text-on-primary-container' : 'text-on-surface-variant'}`}
              >
                %
              </button>
            </div>
            <input
              aria-label="Remise globale"
              placeholder={globalDiscountPercent ? 'Remise (%)' : 'Remise (DT)'}
              value={discountDraft}
              onChange={event => setDiscountDraft(event.target.value)}
              inputMode="decimal"
              autoFocus
              className="min-w-0 flex-1 min-h-[44px] px-2 rounded-lg border border-surface-container-highest/60 bg-surface-container-lowest font-mono"
            />
            <button
              type="button"
              onClick={applyDiscount}
              className="min-h-[44px] shrink-0 rounded-lg bg-primary-container px-3 text-xs font-bold text-on-primary-container"
            >
              Valider
            </button>
            </div>
            {onOpenCoupon && (
              <button
                type="button"
                onClick={() => {
                  setDiscountEditing(false);
                  onOpenCoupon();
                }}
                className="flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-surface-container-highest/60 bg-surface-container px-2 text-[11px] font-bold text-on-surface-variant"
              >
                <BadgePercent className="h-3.5 w-3.5" />
                {coupon ? `Code ${coupon.code} · −${formatMoney(coupon.discount)}` : 'Code promo'}
              </button>
            )}
          </div>
        )}
      </div>

      {activeLine && (
        <section
          aria-label="Ligne active"
          className="shrink-0 rounded-xl border border-primary/30 bg-primary/5 px-2 py-1.5 [@media(max-height:820px)]:py-1"
        >
          <div className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-xs font-bold text-on-surface">
              {activeLine.is_quick_add ? activeLine.quick_add_name : activeLine.sku.name}
            </span>
            <span className="shrink-0 font-mono text-[10px] text-on-surface-variant [@media(max-height:820px)]:hidden">{activeLine.sku.code}</span>
          </div>
          {priceApprovalWarning && (
            <p className="mt-0.5 text-[10px] leading-snug text-warning [@media(max-height:820px)]:hidden">
              Une remise ou un prix modifié peut demander l’approbation d’un responsable ou d’un administrateur.
            </p>
          )}
          {allocation && (
            <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[10px] leading-tight text-on-surface-variant [@media(max-height:820px)]:hidden">
              <span className="min-w-0 truncate" data-testid="stock-origin-summary">
                Stock : {libreAvailable.toFixed(2)} libre + {invoiceAvailable.toFixed(2)} facturé
              </span>
              {allocation.invoice_qty > 0.0005 && (
                <span
                  data-testid="stock-origin-to-invoice"
                  className="shrink-0 rounded-full border border-warning/30 bg-warning/15 px-1.5 py-0.5 font-bold text-warning"
                >
                  {allocation.invoice_qty.toFixed(2)} à facturer
                </span>
              )}
            </div>
          )}
        </section>
      )}

      <section className="flex-1 min-h-0 rounded-xl border border-surface-container-highest/70 bg-surface-container-low p-3 flex flex-col gap-2 [@media(max-height:820px)]:p-2 [@media(max-height:820px)]:gap-1.5">
        <div className="grid grid-cols-3 gap-1 rounded-lg bg-surface-container p-1" role="group" aria-label="Mode du pavé numérique">
          {keypadModes.map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              aria-pressed={keypadMode === mode}
              onClick={() => setKeypadMode(mode)}
              className={`h-9 [@media(max-height:820px)]:h-8 rounded-md text-[11px] font-bold ${
                keypadMode === mode ? 'bg-primary-container text-on-primary-container' : 'text-on-surface-variant'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex h-11 [@media(max-height:820px)]:h-10 items-center justify-between gap-2 rounded-lg border border-surface-container-highest/70 bg-surface-container-lowest px-3">
          <span className="text-[10px] font-bold uppercase tracking-wider text-warning">
            {readoutLabel}
          </span>
          <span className="font-mono text-lg font-bold text-primary tabular-nums">
            {displayValue}{keypadMode === 'DISCOUNT' && lineDiscountPercent ? ' %' : keypadMode !== 'QUANTITY' ? ' DT' : ''}
          </span>
        </div>
        {keypadMode === 'DISCOUNT' && (
          <div role="group" aria-label="Mode de remise ligne" className="flex items-center gap-1 rounded-lg bg-surface-container p-1">
            <button
              type="button"
              aria-pressed={!lineDiscountPercent}
              onClick={() => setLineDiscountPercent(false)}
              className={`h-8 flex-1 rounded-md text-[11px] font-bold ${!lineDiscountPercent ? 'bg-primary-container text-on-primary-container' : 'text-on-surface-variant'}`}
            >
              Remise en DT
            </button>
            <button
              type="button"
              aria-pressed={lineDiscountPercent}
              onClick={() => { setLineDiscountPercent(true); setKeypadBuffer(''); }}
              className={`h-8 flex-1 rounded-md text-[11px] font-bold ${lineDiscountPercent ? 'bg-primary-container text-on-primary-container' : 'text-on-surface-variant'}`}
            >
              Remise en %
            </button>
          </div>
        )}
        {documentType !== 'FACTURE' && keypadMode === 'QUANTITY' && activeLine && (
          <div className="grid grid-cols-3 gap-1 [@media(max-height:820px)]:hidden">
            {[1, 6, 12].map(value => (
              <button
                key={value}
                type="button"
                aria-label={`Fixer la quantité à ${value}`}
                onClick={() => {
                  onUpdateQuantity(activeLine.line_id, value);
                  setKeypadBuffer('');
                }}
                className="h-9 rounded-lg bg-surface-container text-[11px] font-bold text-on-surface-variant"
              >
                = {value}
              </button>
            ))}
          </div>
        )}
        <div className="grid flex-1 min-h-0 grid-cols-3 gap-2 [@media(max-height:820px)]:gap-1">
          {KEYPAD_KEYS.map(key => (
            <button
              key={key}
              type="button"
              onClick={() => pressKey(key)}
              className={`min-h-[44px] rounded-lg font-mono text-lg font-bold tabular-nums ${
                key === 'C'
                  ? 'bg-error-container/30 text-error'
                  : 'bg-surface-container text-on-surface'
              }`}
            >
              {key}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={applyKeypad}
          disabled={!activeLine || !keypadBuffer}
          className="h-11 [@media(max-height:820px)]:h-10 shrink-0 rounded-lg bg-primary-container text-on-primary-container text-xs font-bold disabled:opacity-40"
        >
          {keypadMode === 'AMOUNT' ? 'Valider le prix' : keypadMode === 'DISCOUNT' ? 'Valider la remise' : 'Valider la quantité'}
        </button>
      </section>
    </aside>
  );
};

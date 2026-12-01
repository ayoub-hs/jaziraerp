import React, { useState } from 'react';
import { AlertCircle, Check, CreditCard, HandCoins, Minus, Package, PauseCircle, Plus, RotateCcw, ShoppingCart, Tag, Trash2, Truck, User, X } from 'lucide-react';
import { formatMoney } from '../../utils/formatters.js';
import { lineNet } from './posCart.js';
import { allocateStockOrigin, resolvePreferredOrigin } from '../../../shared/stockOrigin.js';
import {
  PRICE_SOURCE_LABELS,
  sellableUoms,
  type PosCustomer,
  type PosTotals,
  type PosUom,
  type SkuCartLine
} from './posTypes.js';

export interface PosCartPanelProps {
  cart: SkuCartLine[];
  totals: PosTotals;
  customer: PosCustomer | null;
  session: { id: string; session_number: string; counter_name: string } | null;
  saleDiscountInput: string;
  onSaleDiscountChange: (value: string) => void;
  onUpdateQuantity: (lineId: string, quantity: number) => void;
  onRemoveLine: (lineId: string) => void;
  onUpdatePrice: (lineId: string, price: number) => void;
  onUpdateDiscount: (lineId: string, discount: number) => void;
  onChangeUom: (lineId: string, uom: PosUom) => void;
  onToggleLoan: (lineId: string) => void;
  onHold: () => void;
  onOpenHeld: () => void;
  heldCount: number;
  onClear: () => void;
  onOpenCustomer: () => void;
  onOpenRegister: () => void;
  onOpenContainers: () => void;
  containersEnabled: boolean;
  onCheckout: () => void;
  onFastCash: () => void;
  canCheckout: boolean;
  checkoutBusy: boolean;
  deliveryEnabled: boolean;
  isDeliveryActive: boolean;
  onToggleDelivery: (value: boolean) => void;
  deliveryFee: number;
  onDeliveryFeeChange: (value: number) => void;
  mobile?: boolean;
  onCloseMobile?: () => void;
  priceApprovalEnabled: boolean;
  documentType: 'TICKET' | 'FACTURE';
  onDocumentTypeChange: (value: 'TICKET' | 'FACTURE') => void;
  isExport: boolean;
  onIsExportChange: (value: boolean) => void;
  exportReference: string;
  onExportReferenceChange: (value: string) => void;
  exportVatError: boolean;
  vatRetentionAmount: number;
  vatRetentionRate: number;
  vatRetentionEligible: boolean;
  vatRetentionOverride: 'AUTO' | 'NONE';
  onVatRetentionOverrideChange: (value: 'AUTO' | 'NONE') => void;
  stockOriginEnabled: boolean;
  comptoirStockPriority: 'INVOICE' | 'NO_INVOICE';
  onLineStockOriginChange: (lineId: string, origin: 'AUTO' | 'INVOICE' | 'NO_INVOICE') => void;
  factureStockError?: string | null;
  offline: boolean;
}

export const PosCartPanel: React.FC<PosCartPanelProps> = ({
  cart,
  totals,
  customer,
  session,
  saleDiscountInput,
  onSaleDiscountChange,
  onUpdateQuantity,
  onRemoveLine,
  onUpdatePrice,
  onUpdateDiscount,
  onChangeUom,
  onToggleLoan,
  onHold,
  onOpenHeld,
  heldCount,
  onClear,
  onOpenCustomer,
  onOpenRegister,
  onOpenContainers,
  containersEnabled,
  onCheckout,
  onFastCash,
  canCheckout,
  checkoutBusy,
  deliveryEnabled,
  isDeliveryActive,
  onToggleDelivery,
  deliveryFee,
  onDeliveryFeeChange,
  mobile,
  onCloseMobile,
  priceApprovalEnabled,
  documentType,
  onDocumentTypeChange,
  isExport,
  onIsExportChange,
  exportReference,
  onExportReferenceChange,
  exportVatError,
  vatRetentionAmount,
  vatRetentionRate,
  vatRetentionEligible,
  vatRetentionOverride,
  onVatRetentionOverrideChange,
  stockOriginEnabled,
  comptoirStockPriority,
  onLineStockOriginChange,
  factureStockError,
  offline
}) => {
  const [editing, setEditing] = useState<string | null>(null);
  const [priceDraft, setPriceDraft] = useState('');
  const [discountDraft, setDiscountDraft] = useState('');

  const beginEdit = (line: SkuCartLine) => {
    setEditing(line.line_id);
    setPriceDraft(line.unit_price.toFixed(3));
    setDiscountDraft(line.discount_amount ? line.discount_amount.toFixed(3) : '');
  };
  const commitEdit = (line: SkuCartLine) => {
    const price = Number(priceDraft);
    if (Number.isFinite(price) && price >= 0 && Math.abs(price - line.unit_price) >= 0.0005) {
      onUpdatePrice(line.line_id, price);
    }
    const discount = Number(discountDraft);
    if (Number.isFinite(discount) && discount >= 0) {
      onUpdateDiscount(line.line_id, discount);
    }
    setEditing(null);
  };

  return (
    <aside
      aria-label="Panier et encaissement"
      className="h-full min-h-0 flex flex-col bg-surface-container-low border-l border-surface-container-highest/60"
    >
      <div className="shrink-0 flex items-center justify-between gap-2 px-4 pt-3 pb-2">
        <div className="flex items-center gap-2 min-w-0">
          <ShoppingCart className="w-4 h-4 text-primary shrink-0" />
          <h2 className="font-bold text-sm truncate">
            Panier ({cart.reduce((sum, line) => sum + line.quantity, 0)})
          </h2>
        </div>
        <div className="flex items-center gap-1">
          {heldCount > 0 && (
            <button
              type="button"
              onClick={onOpenHeld}
              className="min-h-[44px] px-2 rounded-lg bg-surface-container text-xs font-bold text-on-surface-variant flex items-center gap-1"
              aria-label={`Reprendre un panier en attente (${heldCount})`}
            >
              <PauseCircle className="w-4 h-4" /> {heldCount}
            </button>
          )}
          <button
            type="button"
            onClick={onHold}
            disabled={cart.length === 0}
            aria-label="Mettre le panier en attente"
            className="min-w-[44px] min-h-[44px] rounded-lg hover:bg-surface-container-high disabled:opacity-40 flex items-center justify-center text-on-surface-variant"
          >
            <PauseCircle className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onClear}
            disabled={cart.length === 0}
            aria-label="Vider le panier"
            className="min-w-[44px] min-h-[44px] rounded-lg hover:bg-surface-container-high disabled:opacity-40 flex items-center justify-center text-on-surface-variant"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
          {mobile && (
            <button type="button" onClick={onCloseMobile} aria-label="Fermer le panier" className="min-w-[44px] min-h-[44px] rounded-xl hover:bg-surface-container-high flex items-center justify-center text-on-surface-variant">
              <X className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>

      <div className="shrink-0 px-4 pb-2">
        <div className="grid grid-cols-2 gap-2 text-xs">
          <button
            type="button"
            onClick={onOpenCustomer}
            className={`col-span-2 min-h-[44px] rounded-xl border px-3 py-2 text-left flex items-center justify-between gap-2 ${
              customer
                ? 'bg-primary/10 border-primary/30 text-on-surface'
                : 'bg-surface-container border-surface-container-highest/60 text-on-surface-variant'
            }`}
          >
            <span className="flex items-center gap-2 min-w-0">
              <User className="w-4 h-4 shrink-0" />
              <span className="truncate font-bold">{customer?.name || 'Client passager'}</span>
            </span>
            <span className="text-[10px] font-bold uppercase">{customer ? customer.type : 'Changer'}</span>
          </button>
          {customer && (
            <div className="col-span-2 flex justify-between text-[11px] text-on-surface-variant px-1">
              <span>Portefeuille : <strong className="font-mono">{formatMoney(customer.wallet_balance || 0)}</strong></span>
              <span>Encours : <strong className="font-mono">{formatMoney(customer.total_debt || 0)}</strong></span>
            </div>
          )}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-3 space-y-2" data-testid="pos-cart-lines">
        {cart.map(line => {
          const requestedOrigin = line.stock_origin || 'AUTO';
          const libreAvailable = Math.max(0, Number(line.sku.stock_libre_quantity ?? 0) || 0);
          const invoiceAvailable = Math.max(0, Number(line.sku.stock_invoice_quantity ?? line.sku.stock_quantity ?? 0) || 0);
          const preferred = resolvePreferredOrigin(requestedOrigin, comptoirStockPriority);
          const preferredAvailable = preferred === 'INVOICE' ? invoiceAvailable : libreAvailable;
          const effectiveOrigin = requestedOrigin !== 'AUTO' && preferredAvailable <= 0.0005
            ? 'AUTO'
            : requestedOrigin;
          const allocation = documentType === 'TICKET' && stockOriginEnabled && !line.is_quick_add && line.sku.track_stock === 1
            ? allocateStockOrigin({
                qty: line.quantity,
                qtyBase: line.qty_base,
                packMultiplier: Number(line.uom.factor_to_base) || 1,
                preferred,
                availablePreferred: preferredAvailable,
                mode: 'ENABLED'
              })
            : null;
          return (
          <div key={line.line_id} data-testid="pos-cart-line" className="p-2.5 rounded-xl bg-surface-container border border-surface-container-highest/50 text-xs">
            <div className="flex justify-between gap-2">
              <div className="min-w-0">
                <div className="font-bold truncate">{line.is_quick_add ? line.quick_add_name : line.sku.name}</div>
                <div className="text-on-surface-variant font-mono text-[11px] flex items-center gap-1.5 flex-wrap">
                  {!line.is_quick_add && <span>{line.sku.code} · {line.sku.variant_label || line.sku.base_uom}</span>}
                  <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                    line.price_source === 'RETAIL'
                      ? 'bg-surface-container-high text-on-surface-variant border-surface-container-highest'
                      : 'bg-primary/10 text-primary border-primary/30'
                  }`}>
                    {PRICE_SOURCE_LABELS[line.price_source]}
                    {line.price_source === 'RESELLER' && customer?.reseller_discount_percent ? ` -${customer.reseller_discount_percent}%` : ''}
                  </span>
                  <span>{formatMoney(line.unit_price)} / {line.is_quick_add ? 'u' : line.uom.uom}</span>
                </div>
              </div>
              <button
                type="button"
                aria-label={`Retirer ${line.sku.name}`}
                onClick={() => onRemoveLine(line.line_id)}
                className="min-w-[44px] min-h-[44px] lg:min-w-[32px] lg:min-h-[32px] flex items-center justify-center text-on-surface-variant hover:text-error"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex items-center justify-between mt-2 gap-2">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label={`Diminuer ${line.sku.name}`}
                  onClick={() => onUpdateQuantity(line.line_id, line.quantity - 1)}
                  className="w-11 h-11 lg:w-7 lg:h-7 rounded-lg bg-surface-container-high flex items-center justify-center"
                >
                  <Minus className="w-3 h-3" />
                </button>
                <input
                  aria-label={`Quantité ${line.sku.name}`}
                  value={line.quantity}
                  onChange={event => {
                    const value = Number(event.target.value);
                    if (Number.isFinite(value)) onUpdateQuantity(line.line_id, value);
                  }}
                  inputMode="decimal"
                  className="w-14 h-11 lg:h-7 text-center font-mono rounded-lg bg-surface-container-lowest border border-surface-container-highest/60"
                />
                <button
                  type="button"
                  aria-label={`Augmenter ${line.sku.name}`}
                  onClick={() => onUpdateQuantity(line.line_id, line.quantity + 1)}
                  className="w-11 h-11 lg:w-7 lg:h-7 rounded-lg bg-surface-container-high flex items-center justify-center"
                >
                  <Plus className="w-3 h-3" />
                </button>
              </div>
              <span className="font-mono font-bold">{formatMoney(lineNet(line))}</span>
            </div>

            {!line.is_quick_add && (
              <div className="mt-2 grid grid-cols-2 gap-1.5">
                <label className="space-y-0.5">
                  <span className="text-[10px] text-on-surface-variant">Conditionnement</span>
                  <select
                    aria-label={`Conditionnement ${line.sku.name}`}
                    value={line.uom.id}
                    onChange={event => {
                      const next = sellableUoms(line.sku).find(uom => uom.id === event.target.value);
                      if (next) onChangeUom(line.line_id, next);
                    }}
                    className="w-full min-h-[44px] px-2 rounded-lg bg-surface-container-lowest border border-surface-container-highest/60 text-xs"
                  >
                    {sellableUoms(line.sku).map(uom => (
                      <option key={uom.id} value={uom.id}>{uom.uom} ×{uom.factor_to_base}</option>
                    ))}
                  </select>
                </label>
                {documentType === 'TICKET' && stockOriginEnabled && line.sku.track_stock === 1 && (
                  <div className="col-span-2 space-y-1 pt-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] text-on-surface-variant">Stock</span>
                      <button
                        type="button"
                        aria-pressed={effectiveOrigin === 'AUTO'}
                        onClick={() => onLineStockOriginChange(line.line_id, 'AUTO')}
                        className={`min-h-[36px] px-2 rounded-md text-[10px] font-bold border ${effectiveOrigin === 'AUTO' ? 'bg-primary/15 text-primary border-primary/30' : 'bg-surface-container-low border-surface-container-highest/60 text-on-surface-variant'}`}
                        title={`Priorité configurée : ${comptoirStockPriority === 'INVOICE' ? 'stock facturé' : 'stock libre'}`}
                      >
                        Auto
                      </button>
                      <button
                        type="button"
                        aria-pressed={effectiveOrigin === 'NO_INVOICE'}
                        disabled={libreAvailable <= 0.0005}
                        onClick={() => onLineStockOriginChange(line.line_id, 'NO_INVOICE')}
                        className={`min-h-[36px] px-2 rounded-md text-[10px] font-bold border disabled:opacity-40 ${effectiveOrigin === 'NO_INVOICE' ? 'bg-primary/15 text-primary border-primary/30' : 'bg-surface-container-low border-surface-container-highest/60 text-on-surface-variant'}`}
                        title={`Stock libre disponible : ${libreAvailable.toFixed(3)}`}
                      >
                        Libre ({libreAvailable.toFixed(2)})
                      </button>
                      <button
                        type="button"
                        aria-pressed={effectiveOrigin === 'INVOICE'}
                        disabled={invoiceAvailable <= 0.0005}
                        onClick={() => onLineStockOriginChange(line.line_id, 'INVOICE')}
                        className={`min-h-[36px] px-2 rounded-md text-[10px] font-bold border disabled:opacity-40 ${effectiveOrigin === 'INVOICE' ? 'bg-primary/15 text-primary border-primary/30' : 'bg-surface-container-low border-surface-container-highest/60 text-on-surface-variant'}`}
                        title={`Stock facturé disponible : ${invoiceAvailable.toFixed(3)}`}
                      >
                        Facturé ({invoiceAvailable.toFixed(2)})
                      </button>
                    </div>
                    <p className="text-[10px] text-on-surface-variant" data-testid="stock-origin-summary">
                      Disponible : {libreAvailable.toFixed(2)} libre + {invoiceAvailable.toFixed(2)} facturé
                      {allocation ? ` · Alloué : ${allocation.libre_qty_base.toFixed(2)} libre + ${allocation.invoice_qty_base.toFixed(2)} facturé` : ''}
                    </p>
                  </div>
                )}
                {editing === line.line_id ? (
                  <div className="grid grid-cols-2 gap-1">
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-on-surface-variant">Prix</span>
                      <input
                        aria-label={`Prix ${line.sku.name}`}
                        value={priceDraft}
                        onChange={event => setPriceDraft(event.target.value)}
                        inputMode="decimal"
                        className="w-full min-h-[44px] px-1.5 rounded-lg bg-surface-container-lowest border border-surface-container-highest/60 font-mono text-xs"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-on-surface-variant">Remise</span>
                      <input
                        aria-label={`Remise ${line.sku.name}`}
                        value={discountDraft}
                        onChange={event => setDiscountDraft(event.target.value)}
                        inputMode="decimal"
                        className="w-full min-h-[44px] px-1.5 rounded-lg bg-surface-container-lowest border border-surface-container-highest/60 font-mono text-xs"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => commitEdit(line)}
                      aria-label={`Valider le prix de ${line.sku.name}`}
                      className="col-span-2 min-h-[44px] rounded-lg bg-primary-container text-on-primary-container font-bold flex items-center justify-center gap-1"
                    >
                      <Check className="w-3.5 h-3.5" /> Valider
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => beginEdit(line)}
                    className="min-h-[44px] mt-[14px] rounded-lg bg-surface-container-lowest border border-surface-container-highest/60 text-[11px] font-bold flex items-center justify-center gap-1"
                    aria-label={`Modifier prix ou remise de ${line.sku.name}`}
                  >
                    <Tag className="w-3.5 h-3.5" /> Prix / remise
                  </button>
                )}
              </div>
            )}

            {!line.is_quick_add && line.container_type_id && containersEnabled && (
              <label className="mt-2 min-h-[44px] flex items-center gap-2 text-[11px] text-on-surface-variant">
                <input
                  type="checkbox"
                  checked={line.loan_container}
                  disabled={!customer}
                  onChange={() => onToggleLoan(line.line_id)}
                  className="w-4 h-4"
                />
                <Package className="w-3.5 h-3.5" /> Consigne prêtée
              </label>
            )}
            {line.overridden && (
              <p className="mt-1 text-[10px] text-warning">Prix modifié : {formatMoney(line.unit_price)} au lieu de {formatMoney(line.catalog_unit_price)}.</p>
            )}
          </div>
          );
        })}
        {cart.length === 0 && (
          <div className="text-center text-xs text-on-surface-variant py-10">
            <ShoppingCart className="w-8 h-8 mx-auto mb-2 opacity-40" />
            Panier vide
          </div>
        )}
      </div>

      <div className="shrink-0 border-t border-surface-container-highest/60 p-3 space-y-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-on-surface-variant">Document</span>
          <button
            type="button"
            onClick={() => onDocumentTypeChange('TICKET')}
            className={`min-h-[44px] px-2.5 rounded-lg font-bold border ${documentType === 'TICKET' ? 'bg-primary/15 text-primary border-primary/30' : 'bg-surface-container-low border-surface-container-highest/60 text-on-surface-variant'}`}
          >
            Ticket
          </button>
          <button
            type="button"
            onClick={() => onDocumentTypeChange('FACTURE')}
            disabled={offline}
            title={offline ? 'La vente facturée est disponible en ligne uniquement.' : undefined}
            className={`min-h-[44px] px-2.5 rounded-lg font-bold border disabled:opacity-40 ${documentType === 'FACTURE' ? 'bg-primary/15 text-primary border-primary/30' : 'bg-surface-container-low border-surface-container-highest/60 text-on-surface-variant'}`}
          >
            Facture
          </button>
          {offline && <span className="text-[10px] text-warning">Facture : en ligne uniquement</span>}
          {documentType === 'FACTURE' && <span className="text-[10px] text-warning">Stock facturé uniquement</span>}
          <label className="flex items-center gap-1.5 text-on-surface-variant">
            <input type="checkbox" checked={isExport} onChange={event => onIsExportChange(event.target.checked)} className="w-4 h-4" />
            Export
          </label>
        </div>
        {isExport && (
          <label className="block space-y-1">
            <span className="text-[10px] font-bold uppercase text-on-surface-variant">Référence export</span>
            <input
              aria-label="Référence export"
              value={exportReference}
              onChange={event => onExportReferenceChange(event.target.value)}
              placeholder="N° facture export, connaissement…"
              className="w-full min-h-[40px] px-2.5 rounded-lg bg-surface-container-lowest border border-surface-container-highest/60 text-xs text-on-surface"
            />
          </label>
        )}
        {exportVatError && (
          <p role="alert" className="text-[10px] font-bold text-error">
            Une vente à l’exportation doit utiliser un profil TVA à 0 %.
          </p>
        )}
        {factureStockError && (
          <p role="alert" className="text-[10px] font-bold text-error">{factureStockError}</p>
        )}
        {vatRetentionEligible && (
          <label className="flex items-center gap-2 rounded-lg border border-surface-container-highest/60 px-2 py-1.5 text-on-surface-variant">
            <input
              type="checkbox"
              checked={vatRetentionOverride !== 'NONE'}
              onChange={event => onVatRetentionOverrideChange(event.target.checked ? 'AUTO' : 'NONE')}
              className="w-4 h-4"
            />
            TVA retenue {vatRetentionRate}% (client public)
          </label>
        )}
        {deliveryEnabled && (
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-2 font-bold">
              <input type="checkbox" checked={isDeliveryActive} onChange={event => onToggleDelivery(event.target.checked)} className="w-4 h-4" />
              <Truck className="w-4 h-4" /> Livraison
            </label>
            {isDeliveryActive && (
              <input
                aria-label="Frais de livraison"
                value={deliveryFee}
                onChange={event => onDeliveryFeeChange(Number(event.target.value) || 0)}
                inputMode="decimal"
                className="w-20 min-h-[44px] px-2 rounded-lg bg-surface-container-lowest border border-surface-container-highest/60 font-mono text-right"
              />
            )}
          </div>
        )}
        <label className="block space-y-0.5">
          <span className="text-on-surface-variant">Remise globale (DT)</span>
          <input
            aria-label="Remise globale"
            value={saleDiscountInput}
            onChange={event => onSaleDiscountChange(event.target.value)}
            inputMode="decimal"
            className="w-full min-h-[44px] px-2 rounded-lg bg-surface-container-lowest border border-surface-container-highest/60 font-mono"
          />
        </label>
        <div className="space-y-1 text-on-surface-variant">
          <div className="flex justify-between"><span>Sous-total HT</span><span className="font-mono">{formatMoney(totals.subtotalHT)}</span></div>
          {totals.fodecAmount > 0 && (
            <div className="flex justify-between"><span>FODEC</span><span className="font-mono">{formatMoney(totals.fodecAmount)}</span></div>
          )}
          {totals.otherTaxAmount > 0 && (
            <div className="flex justify-between"><span>Autres taxes</span><span className="font-mono">{formatMoney(totals.otherTaxAmount)}</span></div>
          )}
          <div className="flex justify-between"><span>TVA {totals.tvaRate > 0 ? `${(totals.tvaRate * 100).toFixed(2).replace(/\.00$/, '')}%` : ''}</span><span className="font-mono">{formatMoney(totals.tvaAmount)}</span></div>
          {totals.totalDiscount > 0 && (
            <div className="flex justify-between text-warning"><span>Remises</span><span className="font-mono">-{formatMoney(totals.totalDiscount)}</span></div>
          )}
          <div className="flex justify-between items-baseline pt-1 border-t border-surface-container-highest/60">
            <span className="font-bold text-on-surface">Total TTC</span>
            <span className="font-mono font-black text-primary text-xl">{formatMoney(totals.totalTTC)}</span>
          </div>
          {Number(totals.timbreAmount) > 0 && (
            <div className="flex justify-between"><span>Timbre fiscal</span><span className="font-mono">{formatMoney(totals.timbreAmount)}</span></div>
          )}
          {Number(vatRetentionAmount) > 0 && (
            <div className="flex justify-between text-warning"><span>TVA retenue {vatRetentionRate}%</span><span className="font-mono">-{formatMoney(vatRetentionAmount)}</span></div>
          )}
          <div className="flex justify-between items-baseline">
            <span className="font-bold text-on-surface">Net à payer</span>
            <span className="font-mono font-black text-primary text-xl">{formatMoney(totals.amountToCollect ?? totals.totalDue ?? totals.totalTTC)}</span>
          </div>
        </div>
        {!session && (
          <button
            type="button"
            onClick={onOpenRegister}
            className="w-full min-h-[44px] rounded-xl bg-warning/15 text-warning border border-warning/30 font-bold flex items-center justify-center gap-2"
          >
            <AlertCircle className="w-4 h-4" /> Caisse fermée — ouvrir une session
          </button>
        )}
        {priceApprovalEnabled && cart.some(line => line.overridden || line.discount_amount > 0) && (
          <p className="text-[10px] text-warning">Une remise ou un prix modifié peut demander l’approbation d’un administrateur.</p>
        )}
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <button
            type="button"
            onClick={onCheckout}
            data-testid="pos-cart-checkout"
            disabled={!canCheckout || cart.length === 0 || checkoutBusy}
            className="min-h-[48px] rounded-xl bg-primary-container text-on-primary-container font-black disabled:opacity-40 flex items-center justify-center gap-2"
          >
            <CreditCard className="w-4 h-4" />
            {checkoutBusy ? 'Encaissement…' : 'Encaisser'}
          </button>
          <button
            type="button"
            onClick={onFastCash}
            disabled={!canCheckout || cart.length === 0 || checkoutBusy}
            aria-label="Encaissement rapide en espèces"
            className="min-w-[48px] min-h-[48px] rounded-xl bg-surface-container-high border border-surface-container-highest/60 text-on-surface disabled:opacity-40 flex items-center justify-center"
          >
            <HandCoins className="w-5 h-5" />
          </button>
        </div>
        <div className="flex justify-between gap-2">
          <button type="button" onClick={onOpenRegister} className="flex-1 min-h-[44px] rounded-lg bg-surface-container text-[11px] font-bold text-on-surface-variant flex items-center justify-center gap-1">
            <AlertCircle className="w-3.5 h-3.5" /> Caisse
          </button>
          {containersEnabled && (
            <button type="button" onClick={onOpenContainers} className="flex-1 min-h-[44px] rounded-lg bg-surface-container text-[11px] font-bold text-on-surface-variant flex items-center justify-center gap-1">
              <Package className="w-3.5 h-3.5" /> Consignes
            </button>
          )}
          <button type="button" onClick={onOpenHeld} className="flex-1 min-h-[44px] rounded-lg bg-surface-container text-[11px] font-bold text-on-surface-variant flex items-center justify-center gap-1">
            <PauseCircle className="w-3.5 h-3.5" /> En attente
          </button>
        </div>
      </div>
    </aside>
  );
};

import React from 'react';
import { AlertCircle, Clock, PauseCircle, Tag, X } from 'lucide-react';
import type { CartItem, Customer, PackSize, Product, RegisterSession } from '../../types/index.js';
import type { CartTotals } from '../../utils/cart.js';
import { formatMoney } from '../../utils/formatters.js';
import { NumericInput } from '../shared/NumericInput.js';
import { MobileCartLine } from './MobileCartLine.js';

interface MobileCartDrawerProps {
  isOpen: boolean;
  cart: CartItem[];
  products: Product[];
  customer: Customer | null;
  totals: CartTotals;
  heldCartCount: number;
  priceWarning: string | null;
  onDismissPriceWarning: () => void;
  editingOptionsItemId: string | null;
  onToggleOptions: (cartItemId: string) => void;
  onUpdateQuantity: (cartItemId: string, quantity: number) => void;
  onRemoveItem: (cartItemId: string) => void;
  onUpdateUnitPrice: (cartItemId: string, price: number) => void;
  onUpdateItemDiscount: (cartItemId: string, amount: number) => void;
  onToggleContainerLoan: (cartItemId: string) => void;
  onChangePack: (cartItemId: string, packSize: PackSize | null) => void;
  saleDiscount: number;
  onSaleDiscountChange: (discount: number) => void;
  activeSession: RegisterSession | null;
  onOpenSessionModal?: () => void;
  onClose: () => void;
  onHoldCart: () => void;
  onOpenHeldCarts: () => void;
  onCheckout: () => void;
}

/** Pull-up bottom sheet with the mobile cart, sale discount and checkout CTA. */
export const MobileCartDrawer: React.FC<MobileCartDrawerProps> = ({
  isOpen,
  cart,
  products,
  customer,
  totals,
  heldCartCount,
  priceWarning,
  onDismissPriceWarning,
  editingOptionsItemId,
  onToggleOptions,
  onUpdateQuantity,
  onRemoveItem,
  onUpdateUnitPrice,
  onUpdateItemDiscount,
  onToggleContainerLoan,
  onChangePack,
  saleDiscount,
  onSaleDiscountChange,
  activeSession,
  onOpenSessionModal,
  onClose,
  onHoldCart,
  onOpenHeldCarts,
  onCheckout
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-40 bg-background/80 backdrop-blur-md flex flex-col justify-end">
      <div className="bg-surface-container border-t border-surface-container-highest/60 rounded-t-3xl shadow-2xl max-h-[92dvh] flex flex-col overflow-hidden animate-in slide-in-from-bottom duration-200 text-on-surface">
        {/* Drawer Header */}
        <div className="px-4 py-2.5 bg-surface-container-low text-on-surface flex items-center justify-between shrink-0 border-b border-surface-container-highest/60">
          <div>
            <h3 className="font-headline font-bold text-sm text-on-surface">Panier d'achat ({totals.itemCount} articles)</h3>
            <p className="text-[11px] text-on-surface-variant">
              {customer ? customer.name : 'Client Passager'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {cart.length > 0 && (
              <button
                type="button"
                onClick={onHoldCart}
                className="min-h-[44px] text-xs font-bold text-tertiary bg-tertiary/15 hover:bg-tertiary/25 border border-tertiary/30 px-2.5 py-1 rounded-xl flex items-center gap-1 transition-colors"
                title="Mettre en attente"
              >
                <PauseCircle className="w-4 h-4 text-tertiary" />
                <span>Attente</span>
              </button>
            )}
            <button
              type="button"
              onClick={onOpenHeldCarts}
              className={`min-h-[44px] text-xs font-bold px-2.5 py-1 rounded-xl flex items-center gap-1 transition-colors border ${
                heldCartCount > 0
                  ? 'bg-primary text-on-primary border-primary font-extrabold shadow-[0_0_12px_rgba(78,222,163,0.25)]'
                  : 'bg-surface-container-high text-on-surface-variant border-surface-container-highest hover:text-on-surface'
              }`}
              title="Paniers en attente"
            >
              <Clock className="w-4 h-4" />
              <span>({heldCartCount})</span>
            </button>
            <button
              onClick={onClose}
              aria-label="Fermer"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center text-on-surface hover:text-on-surface rounded-lg hover:bg-surface-container-high transition-colors"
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
              onClick={onDismissPriceWarning}
              className="min-w-[44px] min-h-[44px] flex items-center justify-center hover:bg-tertiary/20 rounded text-tertiary"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Cart Items List */}
        <div className="p-2 flex-1 min-h-0 overflow-y-auto divide-y divide-surface-container-highest/40">
          {cart.map(item => (
            <MobileCartLine
              key={item.cart_item_id}
              item={item}
              products={products}
              customer={customer}
              optionsOpen={editingOptionsItemId === item.cart_item_id}
              onToggleOptions={() => onToggleOptions(item.cart_item_id)}
              onUpdateQuantity={onUpdateQuantity}
              onRemove={onRemoveItem}
              onUpdateUnitPrice={onUpdateUnitPrice}
              onUpdateItemDiscount={onUpdateItemDiscount}
              onToggleContainerLoan={onToggleContainerLoan}
              onChangePack={onChangePack}
            />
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
                onValueChange={onSaleDiscountChange}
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
                  onClose();
                  if (onOpenSessionModal) onOpenSessionModal();
                }}
                className="bg-primary hover:opacity-90 text-on-primary font-bold px-2.5 py-1 rounded-lg text-xs transition-colors shadow-xs"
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
              onClick={onCheckout}
              className={`flex-1 min-h-[52px] py-2.5 px-4 font-headline font-black rounded-2xl text-lg shadow-lg flex items-center justify-center transition-all btn-tactile ${
                !activeSession
                  ? 'bg-tertiary text-on-tertiary hover:opacity-90'
                  : 'bg-primary text-on-primary hover:opacity-90 shadow-[0_0_20px_rgba(78,222,163,0.3)]'
              }`}
            >
              {!activeSession ? 'Ouvrir la caisse' : 'Encaisser'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

import React, { type RefObject } from 'react';
import { Box, Clock, PauseCircle, Trash2, Package, AlertTriangle, CheckCircle2, Printer, X } from 'lucide-react';
import type { CartItem, Customer, Product, RegisterSession } from '../../types/index.js';
import type { CartTotals } from '../../utils/cart.js';
import { formatMoney } from '../../utils/formatters.js';
import { DesktopCartLine } from './DesktopCartLine.js';
import { DesktopCartTotals } from './DesktopCartTotals.js';
import { DesktopCustomerPicker } from './DesktopCustomerPicker.js';
import { DesktopCheckoutActions } from './DesktopCheckoutActions.js';

interface SaleNotification {
  saleId: string;
  receiptNumber: string;
  totalTTC: number;
  changeDue: number;
  printStatus?: 'PENDING' | 'PRINTED' | 'FAILED';
}

interface NegativeStockNotificationItem {
  name: string;
  stock_after: number;
}


interface DesktopCartPanelProps {
  activeSession: RegisterSession | null;
  cart: CartItem[];
  products: Product[];
  selectedCustomer: Customer | null;
  heldCartCount: number;
  manufacturingEnabled: boolean;
  onOpenContainerTransactions: () => void;
  onHoldCart: () => void;
  onOpenHeldCarts: () => void;
  onClearCart: () => void;
  customerDropdownRef: RefObject<HTMLDivElement | null>;
  customerSearchInputRef: RefObject<HTMLInputElement | null>;
  customerSearchTerm: string;
  onCustomerSearchTermChange: (value: string) => void;
  isCustomerDropdownOpen: boolean;
  onOpenCustomerDropdown: () => void;
  onCloseCustomerDropdown: () => void;
  onSelectCustomer: (customer: Customer | null) => void;
  filteredCustomers: Customer[];
  onCreateCustomer: () => void;
  lastSaleNotification: SaleNotification | null;
  negativeStockNotification: NegativeStockNotificationItem[];
  onDismissNotification: () => void;
  onReprintReceipt: (saleId: string) => void;
  editingOptionsItemId: string | null;
  onToggleOptions: (cartItemId: string) => void;
  onUpdateQuantity: (cartItemId: string, quantity: number) => void;
  onRemoveItem: (cartItemId: string) => void;
  onUpdateUnitPrice: (cartItemId: string, price: number) => void;
  onUpdateItemDiscount: (cartItemId: string, amount: number) => void;
  onToggleContainerLoan: (cartItemId: string) => void;
  onChangePack: (cartItemId: string, packSize: import('../../types/index.js').PackSize | null) => void;
  totals: CartTotals;
  saleDiscountInput: string;
  onSaleDiscountChange: (value: string) => void;
  deliveryEnabled: boolean;
  isDeliveryActive: boolean;
  onToggleDelivery: (checked: boolean) => void;
  deliveryFeeInput: number;
  onUpdateDeliveryFee: (fee: number) => void;
  vatPercentLabel: string;
  isDirectSubmitting: boolean;
  onFastCash: () => void;
  onOpenCheckout: () => void;
}

/** Right column of the desktop POS: ticket header, customer, cart and inline tender. */
export const DesktopCartPanel: React.FC<DesktopCartPanelProps> = ({
  activeSession,
  cart,
  products,
  selectedCustomer,
  heldCartCount,
  manufacturingEnabled,
  onOpenContainerTransactions,
  onHoldCart,
  onOpenHeldCarts,
  onClearCart,
  customerDropdownRef,
  customerSearchInputRef,
  customerSearchTerm,
  onCustomerSearchTermChange,
  isCustomerDropdownOpen,
  onOpenCustomerDropdown,
  onCloseCustomerDropdown,
  onSelectCustomer,
  filteredCustomers,
  onCreateCustomer,
  lastSaleNotification,
  negativeStockNotification,
  onDismissNotification,
  onReprintReceipt,
  editingOptionsItemId,
  onToggleOptions,
  onUpdateQuantity,
  onRemoveItem,
  onUpdateUnitPrice,
  onUpdateItemDiscount,
  onToggleContainerLoan,
  onChangePack,
  totals,
  saleDiscountInput,
  onSaleDiscountChange,
  deliveryEnabled,
  isDeliveryActive,
  onToggleDelivery,
  deliveryFeeInput,
  onUpdateDeliveryFee,
  vatPercentLabel,
  isDirectSubmitting,
  onFastCash,
  onOpenCheckout
}) => (
  <div className="w-5/12 flex flex-col min-h-0 bg-surface-container-low overflow-hidden shadow-2xl border-l border-surface-container-high">
    {/* Ticket & Customer Header Bar */}
    <div className="p-3 bg-surface-container border-b border-surface-container-high shrink-0 space-y-2">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="flex flex-col">
            <span className="font-bold text-xs text-on-surface">Ticket en cours</span>
            <span className="text-pos-badge text-on-surface-variant">
              {activeSession ? 'Vente comptoir' : 'Aucune caisse ouverte'}
            </span>
          </div>
        </div>

        {/* Hold, Pending Carts & Clear Action Buttons */}
        <div className="flex items-center gap-1.5 shrink-0">
          {manufacturingEnabled && (
            <button
              type="button"
              onClick={onOpenContainerTransactions}
              className="text-xs font-semibold text-tertiary hover:text-on-surface bg-surface-container-high hover:bg-surface-bright border border-surface-container-highest p-1.5 rounded-lg transition-colors flex items-center gap-1"
              title="Consignes (prêts & retours)"
            >
              <Box className="w-3.5 h-3.5 text-tertiary" />
              <span className="sr-only">Consignes</span>
            </button>
          )}
          {cart.length > 0 && (
            <button
              type="button"
              onClick={onHoldCart}
              aria-label="En attente"
              className="text-xs font-semibold text-on-surface hover:text-primary bg-surface-container-high hover:bg-surface-bright border border-surface-container-highest p-1.5 rounded-lg transition-colors flex items-center gap-1 shadow-xs"
              title="Mettre ce panier en attente pour servir un autre client"
            >
              <PauseCircle className="w-3.5 h-3.5 text-tertiary" />
              <span className="sr-only">En attente</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenHeldCarts}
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
              onClick={onClearCart}
              className="text-xs font-semibold text-error hover:bg-error-container/30 border border-transparent hover:border-error/30 p-1.5 rounded-lg transition-colors"
              title="Vider le panier"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Customer Selection Card */}
      <DesktopCustomerPicker
        selectedCustomer={selectedCustomer}
        onClearCustomer={() => onSelectCustomer(null)}
        customerDropdownRef={customerDropdownRef}
        customerSearchInputRef={customerSearchInputRef}
        customerSearchTerm={customerSearchTerm}
        onSearchTermChange={onCustomerSearchTermChange}
        isDropdownOpen={isCustomerDropdownOpen}
        onOpenDropdown={onOpenCustomerDropdown}
        onCloseDropdown={onCloseCustomerDropdown}
        onSelectCustomer={onSelectCustomer}
        filteredCustomers={filteredCustomers}
        onCreateCustomer={onCreateCustomer}
      />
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
            {lastSaleNotification.printStatus && (
              <div className="text-pos-caption mt-0.5">
                {lastSaleNotification.printStatus === 'PENDING'
                  ? 'Ticket en cours d’impression…'
                  : lastSaleNotification.printStatus === 'PRINTED'
                  ? 'Ticket imprimé'
                  : 'Ticket non imprimé'}
              </div>
            )}
            {negativeStockNotification.length > 0 && (
              <div className="text-pos-caption font-semibold mt-0.5">
                {negativeStockNotification
                  .map(item => `${item.name} (reste ${item.stock_after.toFixed(3)})`)
                  .join(' · ')}
              </div>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              onReprintReceipt(lastSaleNotification.saleId);
              onDismissNotification();
            }}
            className="min-h-[32px] px-2 rounded-lg bg-black/10 hover:bg-black/20 text-xs font-bold flex items-center gap-1 transition-colors"
            title="Réimprimer le ticket"
          >
            <Printer className="w-3.5 h-3.5" />
            Ticket
          </button>
          <button
            type="button"
            onClick={onDismissNotification}
            className="p-1 rounded-lg hover:bg-black/20"
            aria-label="Fermer la notification"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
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
        <DesktopCartLine
          key={item.cart_item_id}
          item={item}
          products={products}
          customer={selectedCustomer}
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

      {cart.length === 0 && (
        <div className="h-full flex flex-col items-center justify-center text-on-surface-variant py-12">
          <Package className="w-10 h-10 stroke-1 text-on-surface-variant/30 mb-2" />
          <p className="text-xs font-semibold">Le ticket est vide</p>
          <p className="text-pos-caption text-on-surface-variant/60">Scannez un code-barres ou sélectionnez un article</p>
        </div>
      )}
    </div>

    {/* Totals & Checkout Box */}
    {cart.length > 0 && (
    <div className="p-3.5 border-t border-surface-container-high bg-surface-container-lowest space-y-2 shrink-0">
      <DesktopCartTotals
        totals={totals}
        saleDiscountInput={saleDiscountInput}
        onSaleDiscountChange={onSaleDiscountChange}
        deliveryEnabled={deliveryEnabled}
        isDeliveryActive={isDeliveryActive}
        onToggleDelivery={onToggleDelivery}
        deliveryFeeInput={deliveryFeeInput}
        onUpdateDeliveryFee={onUpdateDeliveryFee}
        vatPercentLabel={vatPercentLabel}
      />

      <DesktopCheckoutActions
        totalTTC={totals.totalTTC}
        cartLength={cart.length}
        activeSession={activeSession}
        isDirectSubmitting={isDirectSubmitting}
        onFastCash={onFastCash}
        onOpenCheckout={onOpenCheckout}
      />
    </div>
    )}
  </div>
);

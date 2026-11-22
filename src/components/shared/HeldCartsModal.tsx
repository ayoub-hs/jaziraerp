import React, { useState, useEffect } from 'react';
import { 
  X, 
  Clock, 
  Trash2, 
  Play, 
  User, 
  AlertCircle, 
  CheckCircle, 
  ShoppingBag,
  PauseCircle
} from 'lucide-react';
import { heldCartsService, type HeldCart, type PriceDiscrepancy } from '../../services/heldCartsService.js';
import type { CartItem, Customer, Product } from '../../types/index.js';
import { formatMoney } from '../../utils/formatters.js';
import { calculateCartTotals } from '../../utils/cart.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { useBackButton } from '../../utils/backButton.js';

interface HeldCartsModalProps {
  isOpen: boolean;
  onClose: () => void;
  products: Product[];
  currentCartItems: CartItem[];
  currentCustomer: Customer | null;
  currentSaleDiscount: number;
  onResumeCart: (
    cart: HeldCart,
    discrepancies: PriceDiscrepancy[]
  ) => void;
  onHoldCurrentCart?: () => void;
}

export const HeldCartsModal: React.FC<HeldCartsModalProps> = ({
  isOpen,
  onClose,
  products,
  currentCartItems,
  currentCustomer,
  currentSaleDiscount,
  onResumeCart,
  onHoldCurrentCart
}) => {
  useModalScanPause(isOpen);

  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  const [heldCarts, setHeldCarts] = useState<HeldCart[]>([]);
  const [confirmResumeCart, setConfirmResumeCart] = useState<HeldCart | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      loadCarts();
    }
  }, [isOpen]);

  useEffect(() => {
    const handleChanged = () => {
      loadCarts();
    };
    window.addEventListener('held-carts-changed', handleChanged);
    return () => window.removeEventListener('held-carts-changed', handleChanged);
  }, []);

  const loadCarts = () => {
    setHeldCarts(heldCartsService.getHeldCarts());
  };

  const handleResume = (cart: HeldCart) => {
    // If current cart already has items, prompt the cashier
    if (currentCartItems.length > 0) {
      setConfirmResumeCart(cart);
      return;
    }

    doResume(cart);
  };

  const doResume = (cart: HeldCart) => {
    const discrepancies = heldCartsService.checkPriceDiscrepancies(cart, products);
    heldCartsService.resumeCart(cart.id);
    onResumeCart(cart, discrepancies);
    setConfirmResumeCart(null);
    onClose();
  };

  const handleHoldCurrentAndResume = (targetCart: HeldCart) => {
    if (onHoldCurrentCart) {
      onHoldCurrentCart();
    } else {
      heldCartsService.holdCart(currentCartItems, currentCustomer, currentSaleDiscount);
    }
    doResume(targetCart);
  };

  const handleDelete = (id: string) => {
    heldCartsService.deleteCart(id);
    setDeleteConfirmId(null);
    loadCarts();
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-background/80 backdrop-blur-md p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-150">
      <div className="my-auto bg-surface-container rounded-2xl shadow-2xl max-w-lg w-full max-h-[calc(100dvh-1rem)] flex flex-col overflow-hidden border border-surface-container-highest/60 text-on-surface">
        {/* Header */}
        <div className="shrink-0 bg-surface-container-low text-on-surface px-5 py-4 flex items-center justify-between border-b border-surface-container-highest/60">
          <div className="flex items-center gap-2">
            <PauseCircle className="w-5 h-5 text-tertiary" />
            <h2 className="text-base font-headline font-bold text-on-surface">Paniers en attente ({heldCarts.length})</h2>
          </div>
          <button
            onClick={onClose}
            aria-label="Fermer"
            className="text-on-surface hover:text-on-surface min-w-[44px] min-h-[44px] flex items-center justify-center p-2 rounded-xl hover:bg-surface-container-high transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Overwrite Confirmation Alert */}
        {confirmResumeCart && (
          <div className="shrink-0 p-4 bg-tertiary/15 border-b border-tertiary/30 text-on-surface text-xs space-y-3 animate-in fade-in">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-5 h-5 text-tertiary shrink-0 mt-0.5" />
              <div>
                <span className="font-bold text-on-surface">Panier actif non vide ({currentCartItems.length} article(s))</span>
                <p className="mt-0.5 text-on-surface-variant">
                  Que souhaitez-vous faire avec votre panier actuel avant de reprendre « {confirmResumeCart.label} » ?
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() => handleHoldCurrentAndResume(confirmResumeCart)}
                className="px-3 py-1.5 bg-tertiary hover:bg-tertiary/90 text-on-tertiary font-bold rounded-lg shadow-xs transition-colors"
              >
                Mettre l'actuel en attente & Reprendre
              </button>
              <button
                type="button"
                onClick={() => doResume(confirmResumeCart)}
                className="px-3 py-1.5 bg-error-container/40 hover:bg-error-container/60 text-error font-bold rounded-lg shadow-xs transition-colors border border-error/30"
              >
                Écraser l'actuel
              </button>
              <button
                type="button"
                onClick={() => setConfirmResumeCart(null)}
                className="px-3 py-1.5 bg-surface-container-high hover:bg-surface-bright text-on-surface border border-surface-container-highest/60 font-bold rounded-lg transition-colors"
              >
                Annuler
              </button>
            </div>
          </div>
        )}

        {/* Cart List */}
        <div className="flex-1 min-h-0 p-4 overflow-y-auto divide-y divide-surface-container-highest/40 space-y-3">
          {heldCarts.length === 0 ? (
            <div className="py-12 text-center text-on-surface-variant space-y-2">
              <ShoppingBag className="w-10 h-10 mx-auto stroke-1 text-on-surface-variant/40" />
              <p className="text-sm font-semibold text-on-surface">Aucun panier en attente</p>
              <p className="text-xs text-on-surface-variant">
                Utilisez le bouton « Mettre en attente » pour suspendre une vente.
              </p>
            </div>
          ) : (
            heldCarts.map(cart => {
              const totals = calculateCartTotals(cart.items, cart.saleDiscount);
              const isConfirmingDelete = deleteConfirmId === cart.id;

              return (
                <div
                  key={cart.id}
                  className="pt-3 first:pt-0 pb-1 rounded-xl bg-surface-container-low p-3.5 border border-surface-container-highest/60 space-y-2.5 text-on-surface"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-sm text-on-surface">{cart.label}</span>
                        {cart.customer && (
                          <span className="text-xs font-bold bg-primary/15 text-primary border border-primary/30 px-2 py-0.5 rounded">
                            {cart.customer.type}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 text-xs text-on-surface-variant mt-0.5">
                        <Clock className="w-3 h-3 text-on-surface-variant/70" />
                        <span>
                          {new Date(cart.created_at).toLocaleTimeString('fr-FR', {
                            hour: '2-digit',
                            minute: '2-digit'
                          })}
                        </span>
                        <span>•</span>
                        <span>{totals.itemCount} art. ({totals.totalPieces} pcs)</span>
                      </div>
                    </div>

                    <div className="text-right">
                      <span className="text-base font-black font-mono text-primary block">
                        {formatMoney(totals.totalTTC)}
                      </span>
                      {cart.saleDiscount > 0 && (
                        <span className="text-xs text-error font-semibold">
                          Remise: -{formatMoney(cart.saleDiscount)}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Summary of Items */}
                  <div className="bg-surface-container-high rounded-lg p-2 border border-surface-container-highest/60 text-xs text-on-surface-variant space-y-1">
                    {cart.items.slice(0, 3).map(item => (
                      <div key={item.cart_item_id} className="flex justify-between">
                        <span className="truncate max-w-[260px] font-medium text-on-surface">
                          {item.name} {item.pack_multiplier > 1 ? `(x${item.pack_multiplier})` : ''}
                        </span>
                        <span className="font-mono text-on-surface-variant shrink-0">
                          {item.quantity} × {formatMoney(item.unit_price)}
                        </span>
                      </div>
                    ))}
                    {cart.items.length > 3 && (
                      <div className="text-xs text-on-surface-variant/70 italic">
                        + {cart.items.length - 3} autre(s) article(s)...
                      </div>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="flex justify-between items-center pt-1">
                    {isConfirmingDelete ? (
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs text-error font-bold">Supprimer ?</span>
                        <button
                          type="button"
                          onClick={() => handleDelete(cart.id)}
                          className="px-2 py-1 bg-error-container text-on-error-container rounded text-xs font-bold"
                        >
                          Oui
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteConfirmId(null)}
                          className="px-2 py-1 bg-surface-container-high hover:bg-surface-bright text-on-surface border border-surface-container-highest rounded text-xs"
                        >
                          Non
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setDeleteConfirmId(cart.id)}
                        className="text-on-surface-variant hover:text-error p-1.5 rounded-lg hover:bg-error-container/20 transition-colors flex items-center gap-1 text-xs"
                        title="Supprimer ce panier en attente"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Supprimer</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleResume(cart)}
                      className="min-h-[44px] px-3.5 py-2 bg-primary hover:bg-primary/90 text-on-primary font-headline font-bold rounded-xl text-xs sm:text-sm flex items-center gap-1.5 shadow-[0_0_20px_rgba(78,222,163,0.25)] transition-colors"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>Reprendre ce panier</span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="shrink-0 p-3 sm:p-4 bg-surface-container-low border-t border-surface-container-highest/60 flex justify-between items-center text-xs text-on-surface-variant">
          <div>
            Max 10 paniers mis en attente
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] py-2 px-4 bg-surface-container-high hover:bg-surface-bright text-on-surface border border-surface-container-highest/60 font-bold rounded-xl text-xs sm:text-sm transition-colors"
          >
            Fermer
          </button>
        </div>
      </div>
    </div>
  );
};

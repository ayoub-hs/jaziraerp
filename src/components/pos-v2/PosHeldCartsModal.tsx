import React, { useEffect, useState } from 'react';
import { Clock, PauseCircle, Play, Trash2, X } from 'lucide-react';
import { formatMoney } from '../../utils/formatters.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import {
  deleteHeldCart,
  getHeldCarts,
  holdCart,
  resumeHeldCart,
  type HeldCart,
  type PriceDiscrepancy
} from './posDraft.js';
import type { PosCustomer, PosProductGroup, SkuCartLine } from './posTypes.js';

interface PosHeldCartsModalProps {
  isOpen: boolean;
  groups: PosProductGroup[];
  currentCart: SkuCartLine[];
  currentCustomer: PosCustomer | null;
  currentSaleDiscount: number;
  onResume: (cart: HeldCart, discrepancies: PriceDiscrepancy[]) => void;
  onHoldCurrent: () => void;
  checkPrices: (cart: HeldCart) => PriceDiscrepancy[];
  onClose: () => void;
}

export const PosHeldCartsModal: React.FC<PosHeldCartsModalProps> = ({
  isOpen,
  groups,
  currentCart,
  currentCustomer,
  currentSaleDiscount,
  onResume,
  onHoldCurrent,
  checkPrices,
  onClose
}) => {
  useModalScanPause(isOpen);
  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);
  const [carts, setCarts] = useState<HeldCart[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setCarts(getHeldCarts());
      setError(null);
      setConfirmDeleteId(null);
    }
  }, [isOpen]);

  // The price-discrepancy check lives in the shell, which owns the catalogue.
  const handleResume = (cart: HeldCart) => {
    const resumed = resumeHeldCart(cart.id);
    if (!resumed) return;
    const live = getHeldCarts();
    setCarts(live);
    onResume(resumed, checkPrices(resumed));
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4" role="presentation">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="pos-held-title"
        className="w-full sm:max-w-lg max-h-[85dvh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-surface-container border border-surface-container-highest/60 p-4 space-y-3"
      >
        <div className="flex items-center justify-between">
          <h2 id="pos-held-title" className="font-headline font-bold text-base flex items-center gap-2"><PauseCircle className="w-5 h-5 text-primary" /> Paniers en attente</h2>
          <button type="button" onClick={onClose} aria-label="Fermer" className="min-w-[44px] min-h-[44px] rounded-xl hover:bg-surface-container-high flex items-center justify-center text-on-surface-variant"><X className="w-5 h-5" /></button>
        </div>
        {error && <p className="text-xs text-error font-bold">{error}</p>}
        <button
          type="button"
          onClick={() => {
            try {
              if (!currentCart.length) throw new Error('Le panier courant est vide.');
              holdCart(currentCart, currentCustomer, currentSaleDiscount);
              onHoldCurrent();
              setCarts(getHeldCarts());
            } catch (err: any) {
              setError(err.message || 'Impossible de mettre en attente.');
            }
          }}
          disabled={!currentCart.length}
          className="min-h-[44px] rounded-xl bg-primary/10 border border-primary/30 text-primary font-bold text-sm flex items-center justify-center gap-2 disabled:opacity-40"
        >
          <PauseCircle className="w-4 h-4" /> Mettre le panier courant en attente
        </button>
        <div className="flex-1 min-h-0 overflow-y-auto space-y-2">
          {carts.map(cart => (
            <div key={cart.id} className="rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 p-3 space-y-2">
              <div className="flex justify-between gap-2">
                <div>
                  <p className="font-bold text-sm">{cart.label}</p>
                  <p className="text-[11px] text-on-surface-variant flex items-center gap-1">
                    <Clock className="w-3 h-3" /> {new Date(cart.created_at).toLocaleString('fr-FR')} · {cart.items.length} ligne(s)
                  </p>
                </div>
                <span className="font-mono font-bold text-primary">
                  {formatMoney(cart.items.reduce((sum, line) => sum + Math.max(0, line.unit_price * line.quantity - line.discount_amount), 0))}
                </span>
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={() => handleResume(cart)} className="flex-1 min-h-[44px] rounded-lg bg-primary-container text-on-primary-container font-bold text-xs flex items-center justify-center gap-1">
                  <Play className="w-3.5 h-3.5" /> Reprendre
                </button>
                {confirmDeleteId === cart.id ? (
                  <div className="flex items-center gap-1" role="group" aria-label={`Confirmer la suppression de ${cart.label}`}>
                    <button
                      type="button"
                      onClick={() => { deleteHeldCart(cart.id); setCarts(getHeldCarts()); setConfirmDeleteId(null); }}
                      className="min-h-[44px] rounded-lg bg-error px-2 text-[11px] font-bold text-on-error"
                    >
                      Supprimer
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      aria-label={`Annuler la suppression de ${cart.label}`}
                      className="min-w-[44px] min-h-[44px] rounded-lg bg-surface-container-high text-on-surface-variant flex items-center justify-center"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(cart.id)}
                    aria-label={`Supprimer ${cart.label}`}
                    className="min-w-[44px] min-h-[44px] rounded-lg bg-surface-container-high text-on-surface-variant hover:text-error flex items-center justify-center"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          ))}
          {carts.length === 0 && <p className="text-center text-xs text-on-surface-variant py-8">Aucun panier en attente.</p>}
        </div>
      </div>
    </div>
  );
};

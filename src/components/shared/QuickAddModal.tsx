import React, { useState } from 'react';
import { X, Plus, Tag } from 'lucide-react';
import type { CartItem } from '../../types/index.js';
import { roundMoney } from '../../utils/formatters.js';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';

interface QuickAddModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAddItem: (item: CartItem) => void;
}

export const QuickAddModal: React.FC<QuickAddModalProps> = ({
  isOpen,
  onClose,
  onAddItem
}) => {
  useModalScanPause(isOpen);

  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [error, setError] = useState<string | null>(null);

  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedPrice = parseFloat(price);
    const parsedQty = parseFloat(quantity);

    if (!name.trim()) {
      setError('La description de l\'article est requise');
      return;
    }
    if (isNaN(parsedPrice) || parsedPrice <= 0) {
      setError('Le prix doit être supérieur à 0 DT');
      return;
    }
    if (isNaN(parsedQty) || parsedQty <= 0) {
      setError('La quantité doit être supérieure à 0');
      return;
    }

    const newItem: CartItem = {
      cart_item_id: 'quick_' + Date.now(),
      name: name.trim(),
      unit_price: roundMoney(parsedPrice),
      quantity: parsedQty,
      pack_multiplier: 1,
      is_quick_add: true
    };

    onAddItem(newItem);
    setName('');
    setPrice('');
    setQuantity('1');
    setError(null);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-background/80 backdrop-blur-md p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-150">
      <div className="my-auto bg-surface-container rounded-2xl shadow-2xl max-w-md w-full max-h-[calc(100dvh-1rem)] flex flex-col overflow-hidden border border-surface-container-highest/60 text-on-surface">
        <div className="shrink-0 bg-surface-container-low text-on-surface px-5 py-4 flex items-center justify-between border-b border-surface-container-highest/60">
          <div className="flex items-center gap-2">
            <Tag className="w-5 h-5 text-primary" />
            <h2 className="text-base font-headline font-bold text-on-surface">Ajout Rapide Hors Catalogue</h2>
          </div>
          <button
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center text-on-surface hover:text-on-surface rounded-xl hover:bg-surface-container-high transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
            <div>
              <label className="block text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-1">
                Désignation / Nom de l'article *
              </label>
              <input
                type="text"
                required
                autoFocus
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="ex. Dégraissant spécial 500ml"
                className="w-full text-sm font-semibold px-3 py-2 bg-surface-container-high border border-surface-container-highest text-on-surface placeholder:text-on-surface-variant/50 rounded-xl focus:ring-1 focus:ring-primary focus:border-primary focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-1">
                  Prix unitaire (TTC en DT) *
                </label>
                <input
                  type="number"
                  step="0.001"
                  min="0.001"
                  required
                  value={price}
                  onChange={e => setPrice(e.target.value)}
                  placeholder="5.000"
                  className="w-full text-base font-bold font-mono px-3 py-2 bg-surface-container-high border border-surface-container-highest text-on-surface placeholder:text-on-surface-variant/50 rounded-xl focus:ring-1 focus:ring-primary focus:border-primary focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-1">
                  Quantité *
                </label>
                <input
                  type="number"
                  step="1"
                  min="1"
                  required
                  value={quantity}
                  onChange={e => setQuantity(e.target.value)}
                  placeholder="1"
                  className="w-full text-base font-bold font-mono px-3 py-2 bg-surface-container-high border border-surface-container-highest text-on-surface placeholder:text-on-surface-variant/50 rounded-xl focus:ring-1 focus:ring-primary focus:border-primary focus:outline-none"
                />
              </div>
            </div>

            {error && (
              <p className="text-xs text-error font-semibold bg-error-container/20 border border-error/30 p-2.5 rounded-xl">
                {error}
              </p>
            )}
          </div>

          <div className="shrink-0 p-3 sm:p-4 bg-surface-container-low border-t border-surface-container-highest/60 flex gap-3">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 min-h-[44px] py-2.5 bg-surface-container-high hover:bg-surface-bright text-on-surface border border-surface-container-highest/60 font-bold rounded-xl text-sm transition-colors"
            >
              Annuler
            </button>
            <button
              type="submit"
              className="flex-1 min-h-[44px] py-2.5 bg-primary hover:bg-primary/90 text-on-primary font-headline font-bold rounded-xl text-sm shadow-[0_0_20px_rgba(78,222,163,0.25)] transition-colors flex items-center justify-center gap-1"
            >
              <Plus className="w-4 h-4" />
              Ajouter au Panier
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

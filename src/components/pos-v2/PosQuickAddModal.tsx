import React, { useEffect, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';

interface PosQuickAddModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAdd: (name: string, unitPrice: number, quantity: number) => void;
}

export const PosQuickAddModal: React.FC<PosQuickAddModalProps> = ({ isOpen, onClose, onAdd }) => {
  useModalScanPause(isOpen);
  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setName('');
      setPrice('');
      setQuantity('1');
      setError(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const submit = () => {
    const unitPrice = Number(price);
    const qty = Number(quantity);
    if (!name.trim()) {
      setError('Le libellé est obligatoire.');
      return;
    }
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      setError('Prix invalide.');
      return;
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      setError('Quantité invalide.');
      return;
    }
    onAdd(name.trim(), unitPrice, qty);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4" role="presentation">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="pos-quick-add-title" className="w-full sm:max-w-sm rounded-t-2xl sm:rounded-2xl bg-surface-container border border-surface-container-highest/60 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 id="pos-quick-add-title" className="font-headline font-bold text-base">Article libre</h2>
          <button type="button" onClick={onClose} aria-label="Fermer" className="min-w-[44px] min-h-[44px] rounded-xl hover:bg-surface-container-high flex items-center justify-center text-on-surface-variant"><X className="w-5 h-5" /></button>
        </div>
        <label className="block space-y-1">
          <span className="text-xs font-bold text-on-surface-variant">Libellé</span>
          <input autoFocus aria-label="Libellé de l’article libre" value={name} onChange={event => setName(event.target.value)} className="w-full min-h-[44px] px-3 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60" placeholder="Ex. Livraison, article divers…" />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="block space-y-1">
            <span className="text-xs font-bold text-on-surface-variant">Prix TTC</span>
            <input aria-label="Prix de l’article libre" value={price} onChange={event => setPrice(event.target.value)} inputMode="decimal" className="w-full min-h-[44px] px-3 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 font-mono text-right" />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-bold text-on-surface-variant">Quantité</span>
            <input aria-label="Quantité de l’article libre" value={quantity} onChange={event => setQuantity(event.target.value)} inputMode="decimal" className="w-full min-h-[44px] px-3 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 font-mono text-right" />
          </label>
        </div>
        {error && <p className="text-xs text-error font-bold">{error}</p>}
        <button type="button" onClick={submit} className="w-full min-h-[48px] rounded-xl bg-primary-container text-on-primary-container font-black flex items-center justify-center gap-2">
          <Plus className="w-4 h-4" /> Ajouter au panier
        </button>
      </div>
    </div>
  );
};

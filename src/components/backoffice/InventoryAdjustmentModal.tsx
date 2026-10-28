import React, { useState, useMemo } from 'react';
import { X, Scale, AlertCircle } from 'lucide-react';
import type { RawMaterial, Product } from '../../types/index.js';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';

interface InventoryAdjustmentModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  materials: RawMaterial[];
  products: Product[];
  initialType?: 'RAW_MATERIAL' | 'PRODUCT';
}

export const InventoryAdjustmentModal: React.FC<InventoryAdjustmentModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  materials,
  products,
  initialType = 'PRODUCT'
}) => {
  useModalScanPause(isOpen);

  const [itemType, setItemType] = useState<'RAW_MATERIAL' | 'PRODUCT'>(initialType);
  const [selectedItemId, setSelectedItemId] = useState('');
  const [quantityDelta, setQuantityDelta] = useState('-1');
  const [reason, setReason] = useState('');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  React.useEffect(() => {
    if (isOpen && initialType) {
      setItemType(initialType);
    }
  }, [isOpen, initialType]);

  // Set default selected item
  React.useEffect(() => {
    if (itemType === 'RAW_MATERIAL') {
      if (materials.length > 0 && (!selectedItemId || !materials.some(m => m.id === selectedItemId))) {
        setSelectedItemId(materials[0].id);
      }
    } else {
      if (products.length > 0 && (!selectedItemId || !products.some(p => p.id === selectedItemId))) {
        setSelectedItemId(products[0].id);
      }
    }
  }, [itemType, materials, products]);

  // Current item info & projected stock calculation
  const currentItemInfo = useMemo(() => {
    if (itemType === 'RAW_MATERIAL') {
      const mat = materials.find(m => m.id === selectedItemId);
      return {
        name: mat?.name || '',
        unit: mat?.unit || '',
        currentStock: mat?.stock_quantity ?? 0
      };
    } else {
      const prod = products.find(p => p.id === selectedItemId);
      return {
        name: prod ? `${prod.name} (${prod.size_label || 'Piece'})` : '',
        unit: prod?.size_label || 'pcs',
        currentStock: prod?.stock_quantity ?? 0
      };
    }
  }, [itemType, selectedItemId, materials, products]);

  const projectedStock = useMemo(() => {
    const delta = parseFloat(quantityDelta) || 0;
    return currentItemInfo.currentStock + delta;
  }, [currentItemInfo.currentStock, quantityDelta]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!selectedItemId) {
      setError('Veuillez sélectionner un article à ajuster');
      return;
    }

    const delta = parseFloat(quantityDelta);
    if (isNaN(delta) || delta === 0) {
      setError("L'écart de quantité doit être un nombre non nul");
      return;
    }

    const finalReason = reason.trim();
    if (!finalReason) {
      setError("Le motif de l'ajustement est requis pour la traçabilité");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch('/api/inventory/adjust', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          item_type: itemType,
          item_id: selectedItemId,
          quantity_delta: delta,
          reason: finalReason
        })
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Échec de l'enregistrement de l'ajustement");
      }

      setQuantityDelta('-1');
      setReason('');
      onSuccess();
      onClose();
    } catch (err: any) {
      setError(err.message || "Erreur lors de l'enregistrement de l'ajustement");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div className="bg-surface-container rounded-2xl shadow-xl max-w-md w-full max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] overflow-hidden border border-surface-container-highest/60 flex flex-col">
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between px-5 py-4 border-b border-surface-container-highest/60 bg-surface-container-low">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-primary/10 text-primary flex items-center justify-center">
              <Scale className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-black text-on-surface">Ajustement Manuel de Stock</h3>
              <p className="text-pos-badge text-on-surface-variant">Enregistrer casse, perte, coulage ou inventaire physique</p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center text-on-surface-variant hover:text-on-surface rounded-lg hover:bg-surface-container-high transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
          <div className="p-5 space-y-4 text-xs overflow-y-auto flex-1 min-h-0">
          {error && (
            <div className="p-3 bg-rose-500/10 border border-rose-500/20 text-rose-400 rounded-xl flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="block font-bold text-on-surface-variant mb-1">Type d'article *</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setItemType('PRODUCT')}
                className={`py-2 px-3 rounded-xl font-bold border transition-colors ${
                  itemType === 'PRODUCT'
                    ? 'border-primary bg-primary/20 text-primary font-black'
                    : 'border-surface-container-highest/60 text-on-surface-variant hover:bg-surface-container-high'
                }`}
              >
                Produit Fini (Article)
              </button>
              <button
                type="button"
                onClick={() => setItemType('RAW_MATERIAL')}
                className={`py-2 px-3 rounded-xl font-bold border transition-colors ${
                  itemType === 'RAW_MATERIAL'
                    ? 'border-primary bg-primary/20 text-primary font-black'
                    : 'border-surface-container-highest/60 text-on-surface-variant hover:bg-surface-container-high'
                }`}
              >
                Matière Première / Emballage
              </button>
            </div>
          </div>

          <div>
            <label className="block font-bold text-on-surface-variant mb-1">Sélectionner l'article *</label>
            <select
              value={selectedItemId}
              onChange={e => setSelectedItemId(e.target.value)}
              className="w-full font-semibold px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none"
            >
              {itemType === 'PRODUCT' ? (
                products.map(p => (
                  <option key={p.id} value={p.id} className="bg-surface-container text-on-surface">
                    {p.name} ({p.size_label || 'Piece'}) — Stock : {p.stock_quantity}
                  </option>
                ))
              ) : (
                materials.map(m => (
                  <option key={m.id} value={m.id} className="bg-surface-container text-on-surface">
                    {m.name} ({m.category || m.type}) — Stock : {m.stock_quantity} {m.unit}
                  </option>
                ))
              )}
            </select>
          </div>

          {/* Current Stock vs Projected */}
          <div className="p-3 bg-surface-container-high rounded-xl border border-surface-container-highest/60 grid grid-cols-3 gap-2 text-center">
            <div>
              <span className="text-pos-badge text-on-surface-variant font-bold block uppercase">Actuel</span>
              <span className="font-mono font-bold text-on-surface text-sm">{currentItemInfo.currentStock}</span>
            </div>
            <div>
              <span className="text-pos-badge text-on-surface-variant font-bold block uppercase">Écart</span>
              <span className={`font-mono font-bold text-sm ${parseFloat(quantityDelta) >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {parseFloat(quantityDelta) > 0 ? `+${quantityDelta}` : quantityDelta}
              </span>
            </div>
            <div>
              <span className="text-pos-badge text-on-surface-variant font-bold block uppercase">Nouveau Stock</span>
              <span className="font-mono font-black text-sm text-primary">{projectedStock}</span>
            </div>
          </div>

          <div>
            <label className="block font-bold text-on-surface-variant mb-1">
              Écart de Quantité (Négatif pour casse/perte, Positif pour surplus) *
            </label>
            <input
              type="number"
              step="any"
              required
              placeholder="-5 ou +10"
              value={quantityDelta}
              onChange={e => setQuantityDelta(e.target.value)}
              className="w-full font-bold font-mono px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none"
            />
          </div>

          <div>
            <label className="block font-bold text-on-surface-variant mb-1">Motif de l'ajustement / Remarque *</label>
            <input
              type="text"
              required
              placeholder="ex: Sac déchiré déchargement, Casse rayon, Écart inventaire physique..."
              value={reason}
              onChange={e => setReason(e.target.value)}
              className="w-full font-semibold px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface placeholder:text-outline-variant/60 rounded-xl focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none"
            />
          </div>
          </div>

          {/* Footer */}
          <div className="shrink-0 flex gap-2.5 px-5 py-3 border-t border-surface-container-highest/60 bg-surface-container-low">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 bg-surface-container-high hover:bg-surface-container-highest text-on-surface font-bold rounded-xl border border-surface-container-highest/60 transition-colors"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="flex-1 py-2.5 bg-primary hover:bg-primary-hover disabled:opacity-50 text-slate-950 font-bold rounded-xl shadow-sm transition-colors flex items-center justify-center gap-1.5"
            >
              <Scale className="w-4 h-4" />
              <span>{isSubmitting ? 'Ajustement...' : "Enregistrer l'Ajustement"}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

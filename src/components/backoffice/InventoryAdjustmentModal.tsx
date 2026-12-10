import React, { useState, useMemo } from 'react';
import { X, Scale, AlertCircle } from 'lucide-react';
import type { SkuCatalogItem } from '../../types/index.js';
import { SkuSearchSelect } from './SkuSearchSelect.js';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';

interface InventoryAdjustmentModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

export const InventoryAdjustmentModal: React.FC<InventoryAdjustmentModalProps> = ({
  isOpen,
  onClose,
  onSuccess
}) => {
  useModalScanPause(isOpen);

  const [selectedItemId, setSelectedItemId] = useState('');
  const [selectedSku, setSelectedSku] = useState<SkuCatalogItem | null>(null);
  const [quantityDelta, setQuantityDelta] = useState('-1');
  const [reason, setReason] = useState('');
  const [reasonCode, setReasonCode] = useState('OTHER');
  const [stockOrigin, setStockOrigin] = useState<'INVOICE' | 'NO_INVOICE'>('INVOICE');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  // Current item info & projected stock calculation
  const currentItemInfo = useMemo(() => {
    return {
      name: selectedSku ? `${selectedSku.product_name} (${selectedSku.variant_label || 'Piece'})` : '',
      unit: selectedSku?.base_uom || 'pcs',
      currentStock: selectedSku?.stock_quantity ?? 0
    };
  }, [selectedSku]);

  const projectedStock = useMemo(() => {
    const delta = parseFloat(quantityDelta) || 0;
    return currentItemInfo.currentStock + delta;
  }, [currentItemInfo.currentStock, quantityDelta]);

  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);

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
          item_id: selectedItemId,
          quantity_delta: delta,
          stock_origin: stockOrigin,
          reason_code: reasonCode,
          reason: finalReason
        })
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Échec de l'enregistrement de l'ajustement");
      }

      setQuantityDelta('-1');
      setReason('');
      setReasonCode('OTHER');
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
      <div ref={dialogRef} role="dialog" aria-modal="true" className="bg-surface-container rounded-2xl shadow-xl max-w-md w-full max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] overflow-hidden border border-surface-container-highest/60 flex flex-col">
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
            <div className="p-3 bg-error/10 border border-error/20 text-error rounded-xl flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="block font-bold text-on-surface-variant mb-1">Sélectionner l'article *</label>
            <SkuSearchSelect
              value={selectedItemId}
              ariaLabel="Article à ajuster"
              onChange={sku => {
                setSelectedSku(sku);
                setSelectedItemId(sku?.id || '');
              }}
            />
            {selectedSku && (
              <p className="mt-1 text-[10px] text-on-surface-variant">
                {currentItemInfo.name} · stock actuel {currentItemInfo.currentStock} {currentItemInfo.unit}
              </p>
            )}
          </div>

          <div>
            <label className="block font-bold text-on-surface-variant mb-1">Origine du stock ajusté *</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setStockOrigin('INVOICE')}
                className={`min-h-[44px] rounded-xl border font-bold ${stockOrigin === 'INVOICE' ? 'bg-primary/15 text-primary border-primary/30' : 'bg-surface-container-high border-surface-container-highest/60 text-on-surface-variant'}`}
              >
                Stock facturé
              </button>
              <button
                type="button"
                onClick={() => setStockOrigin('NO_INVOICE')}
                className={`min-h-[44px] rounded-xl border font-bold ${stockOrigin === 'NO_INVOICE' ? 'bg-warning/15 text-warning border-warning/30' : 'bg-surface-container-high border-surface-container-highest/60 text-on-surface-variant'}`}
              >
                Stock libre
              </button>
            </div>
          </div>

          {/* Current Stock vs Projected */}
          <div className="p-3 bg-surface-container-high rounded-xl border border-surface-container-highest/60 grid grid-cols-3 gap-2 text-center">
            <div>
              <span className="text-pos-badge text-on-surface-variant font-bold block uppercase">Actuel</span>
              <span className="font-mono font-bold text-on-surface text-sm">{currentItemInfo.currentStock}</span>
            </div>
            <div>
              <span className="text-pos-badge text-on-surface-variant font-bold block uppercase">Écart</span>
              <span className={`font-mono font-bold text-sm ${parseFloat(quantityDelta) >= 0 ? 'text-success' : 'text-error'}`}>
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
            <label className="block font-bold text-on-surface-variant mb-1">Motif de la perte</label>
            <select
              aria-label="Motif de la perte"
              value={reasonCode}
              onChange={e => setReasonCode(e.target.value)}
              className="w-full font-semibold px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl outline-none"
            >
              <option value="DAMAGED">Casse / endommagé</option>
              <option value="EXPIRED">Périmé</option>
              <option value="THEFT">Vol / démarque inconnue</option>
              <option value="COUNT_ERROR">Erreur de comptage</option>
              <option value="SAMPLE">Échantillon / dégustation</option>
              <option value="SUPPLIER_ERROR">Erreur fournisseur</option>
              <option value="OTHER">Autre</option>
            </select>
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
              className="flex-1 py-2.5 bg-primary hover:bg-primary-hover disabled:opacity-50 text-on-primary font-bold rounded-xl shadow-sm transition-colors flex items-center justify-center gap-1.5"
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

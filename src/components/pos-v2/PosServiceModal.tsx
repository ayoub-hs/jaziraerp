import React, { useState } from 'react';
import { Copy, X } from 'lucide-react';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { formatMoney } from '../../utils/formatters.js';
import {
  SERVICE_KINDS,
  SERVICE_KIND_LABELS,
  resolveServiceTierPrice,
  type ServiceKind,
  type ServiceTier
} from '../../../shared/servicePricing.js';

interface PosServiceModalProps {
  isOpen: boolean;
  tiers: readonly ServiceTier[];
  fallbackPrices: Record<ServiceKind, number>;
  onAdd: (name: string, unitPrice: number, quantity: number) => void;
  onClose: () => void;
}

const DEFAULT_QUANTITY: Record<ServiceKind, string> = {
  COPY_BW: '1',
  COPY_COLOR: '1',
  PRINT_BW: '1',
  PRINT_COLOR: '1',
  PLASTIF: '1',
  RELIURE: '1'
};

/**
 * Copy/print service sale. The tier table is optional; when no tier matches,
 * the flat `service_price_*` fallback is used.
 */
export const PosServiceModal: React.FC<PosServiceModalProps> = ({
  isOpen,
  tiers,
  fallbackPrices,
  onAdd,
  onClose
}) => {
  useModalScanPause(isOpen);
  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);
  const [quantities, setQuantities] = useState<Record<ServiceKind, string>>(DEFAULT_QUANTITY);

  if (!isOpen) return null;

  const updateQuantity = (kind: ServiceKind, value: string) => {
    setQuantities(previous => ({ ...previous, [kind]: value }));
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4" role="presentation">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="pos-service-title"
        className="w-full sm:max-w-lg max-h-[85dvh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-surface-container border border-surface-container-highest/60 p-4 space-y-3"
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 id="pos-service-title" className="font-headline font-bold text-base flex items-center gap-2">
              <Copy className="w-5 h-5 text-primary" /> Services copie & impression
            </h2>
            <p className="text-xs text-on-surface-variant mt-0.5">
              Le prix suit les paliers configurés, sinon le tarif standard.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[44px] min-h-[44px] rounded-xl hover:bg-surface-container-high flex items-center justify-center text-on-surface-variant"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto space-y-2">
          {SERVICE_KINDS.map(kind => {
            const quantity = Math.max(1, Math.floor(Number(quantities[kind]) || 1));
            const tierPrice = resolveServiceTierPrice(tiers, kind, quantity);
            const unitPrice = tierPrice ?? fallbackPrices[kind];
            return (
              <div key={kind} className="rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-sm">{SERVICE_KIND_LABELS[kind]}</span>
                  <span className="font-mono text-xs text-primary">{formatMoney(unitPrice)} / unité</span>
                </div>
                <div className="flex items-center gap-2">
                  <label className="flex-1 text-[11px] font-bold text-on-surface-variant">
                    Quantité
                    <input
                      aria-label={`Quantité ${SERVICE_KIND_LABELS[kind]}`}
                      value={quantities[kind]}
                      onChange={event => updateQuantity(kind, event.target.value)}
                      inputMode="numeric"
                      className="mt-1 w-full min-h-[44px] px-3 rounded-lg bg-surface-container border border-surface-container-highest/60 font-mono text-sm"
                    />
                  </label>
                  <div className="text-right">
                    <div className="text-[10px] text-on-surface-variant">Total</div>
                    <div className="font-mono font-black text-sm">{formatMoney(unitPrice * quantity)}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onAdd(SERVICE_KIND_LABELS[kind], unitPrice, quantity);
                      setQuantities(previous => ({ ...previous, [kind]: '1' }));
                      onClose();
                    }}
                    className="min-h-[44px] px-3 rounded-lg bg-primary-container text-on-primary-container font-bold text-xs"
                  >
                    Ajouter
                  </button>
                </div>
                {tierPrice === null && tiers.some(tier => tier.service === kind) && (
                  <p className="text-[10px] text-warning">Aucun palier pour cette quantité : tarif standard appliqué.</p>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

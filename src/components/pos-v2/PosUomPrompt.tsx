import React from 'react';
import { Package, UserRound } from 'lucide-react';
import { Modal } from '../shared/Modal.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import type { PosBarcodeMatch } from './posCatalog.js';
import type { PosUom } from './posTypes.js';

export interface PosUomPromptState {
  match: PosBarcodeMatch;
  quantity: number;
  existingUom: PosUom;
}

interface PosUomPromptProps {
  prompt: PosUomPromptState | null;
  onAddSeparate: () => void;
  onCancel: () => void;
}

/**
 * A scanned pack/unit never silently mixes with the other conditionnement in
 * the cart. The cashier explicitly chooses a separate line or cancels.
 */
export const PosUomPrompt: React.FC<PosUomPromptProps> = ({ prompt, onAddSeparate, onCancel }) => {
  useModalScanPause(Boolean(prompt));
  if (!prompt) return null;
  const { match, quantity, existingUom } = prompt;
  const scanned = match.uom;
  const packFactor = Number(scanned.factor_to_base) || 1;

  return (
    <Modal
      isOpen
      onClose={onCancel}
      title="Conditionnement différent"
      size="sm"
      mobileSheet
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[44px] px-3 rounded-xl bg-surface-container border border-surface-container-highest/60 text-xs font-bold"
          >
            Annuler
          </button>
          <button
            type="button"
            onClick={onAddSeparate}
            className="min-h-[48px] px-3 rounded-xl bg-primary-container text-on-primary-container text-xs font-bold inline-flex items-center justify-center gap-2"
          >
            <Package className="w-4 h-4" /> Ajouter {quantity} × {scanned.uom}
          </button>
        </div>
      }
    >
      <div className="space-y-3 text-xs">
        <p className="font-bold text-on-surface">{match.sku.name}</p>
        <p className="text-on-surface-variant">
          Ce produit est déjà au panier en <strong>{existingUom.uom}</strong>.
          Le code scanné correspond à <strong>{scanned.uom}</strong>
          {packFactor !== 1 ? ` (× ${packFactor})` : ''}.
        </p>
        <div className="rounded-xl border border-warning/30 bg-warning/10 p-3 text-warning">
          <p className="flex items-center gap-2 font-bold">
            <UserRound className="w-4 h-4" /> Ligne séparée
          </p>
          <p className="mt-1">
            Ajouter {quantity} × {scanned.uom} comme nouvelle ligne, sans modifier la
            ligne {existingUom.uom} existante.
          </p>
        </div>
      </div>
    </Modal>
  );
};

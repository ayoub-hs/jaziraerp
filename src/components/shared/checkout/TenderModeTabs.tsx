import React from 'react';
import { ArrowRightLeft, Banknote, CreditCard, FileCheck2, Landmark, Layers } from 'lucide-react';

export type CheckoutPaymentMode = 'CASH' | 'CHECK' | 'TRAITE' | 'TRANSFER' | 'CARD' | 'SPLIT';

interface TenderModeTabsProps {
  paymentMode: CheckoutPaymentMode;
  onSelect: (mode: CheckoutPaymentMode) => void;
  checkEnabled: boolean;
  traiteEnabled: boolean;
  transferEnabled: boolean;
  cardEnabled: boolean;
  splitEnabled: boolean;
}

const MODE_STYLES = (active: boolean) =>
  `min-h-[44px] py-2 px-2 rounded-xl font-bold text-xs flex flex-col items-center justify-center gap-1 transition-all border ${
    active
      ? 'bg-primary text-on-primary border-primary shadow-[0_0_15px_rgba(78,222,163,0.3)]'
      : 'bg-surface-container-low hover:bg-surface-container-high text-on-surface-variant hover:text-on-surface border-surface-container-highest/60'
  }`;

/** Payment-mode selector for the checkout modal. */
export const TenderModeTabs: React.FC<TenderModeTabsProps> = ({
  paymentMode,
  onSelect,
  checkEnabled,
  traiteEnabled,
  transferEnabled,
  cardEnabled,
  splitEnabled
}) => (
  <div>
    <label className="text-pos-badge font-bold text-on-surface-variant mb-1.5 block uppercase tracking-wider">
      Mode de règlement
    </label>
    <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
      <button
        type="button"
        onClick={() => onSelect('CASH')}
        className={MODE_STYLES(paymentMode === 'CASH')}
      >
        <Banknote className="w-4 h-4" />
        <span>Espèces</span>
      </button>
      {checkEnabled && (
        <button
          type="button"
          onClick={() => onSelect('CHECK')}
          className={MODE_STYLES(paymentMode === 'CHECK')}
        >
          <Landmark className="w-4 h-4" />
          <span>Chèque</span>
        </button>
      )}
      {traiteEnabled && (
        <button
          type="button"
          onClick={() => onSelect('TRAITE')}
          className={MODE_STYLES(paymentMode === 'TRAITE')}
        >
          <FileCheck2 className="w-4 h-4" />
          <span>Traite</span>
        </button>
      )}
      {transferEnabled && (
        <button
          type="button"
          onClick={() => onSelect('TRANSFER')}
          className={MODE_STYLES(paymentMode === 'TRANSFER')}
        >
          <ArrowRightLeft className="w-4 h-4" />
          <span>Virement</span>
        </button>
      )}
      {cardEnabled && (
        <button
          type="button"
          onClick={() => onSelect('CARD')}
          className={MODE_STYLES(paymentMode === 'CARD')}
        >
          <CreditCard className="w-4 h-4" />
          <span>Carte CB</span>
        </button>
      )}
      {splitEnabled && (
        <button
          type="button"
          onClick={() => onSelect('SPLIT')}
          className={MODE_STYLES(paymentMode === 'SPLIT')}
        >
          <Layers className="w-4 h-4" />
          <span>Mixte</span>
        </button>
      )}
    </div>
  </div>
);

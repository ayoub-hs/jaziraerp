import React from 'react';
import { CreditCard } from 'lucide-react';
import { formatMoney, roundMoney } from '../../../utils/formatters.js';

interface CardTenderSectionProps {
  isSplit: boolean;
  totalTTC: number;
  cardPaid: string;
  cardReference: string;
  cashPaid: string;
  checkPaid: string;
  traitePaid: string;
  transferPaid: string;
  walletPaid: string;
  creditAmount: string;
  onCardPaidChange: (value: string) => void;
  onCardReferenceChange: (value: string) => void;
}

/** Card/TPE fields, shown for CARD and SPLIT. */
export const CardTenderSection: React.FC<CardTenderSectionProps> = ({
  isSplit,
  totalTTC,
  cardPaid,
  cardReference,
  cashPaid,
  checkPaid,
  traitePaid,
  transferPaid,
  walletPaid,
  creditAmount,
  onCardPaidChange,
  onCardReferenceChange
}) => {
  const otherNonCash = (parseFloat(cashPaid) || 0) + (parseFloat(checkPaid) || 0) + (parseFloat(traitePaid) || 0) + (parseFloat(transferPaid) || 0) + (parseFloat(walletPaid) || 0) + (parseFloat(creditAmount) || 0);

  return (
  <div className="bg-surface-container-low border border-surface-container-highest/60 rounded-xl p-3 space-y-2">
    <div className="flex items-center justify-between">
      <span className="text-xs font-bold text-on-surface flex items-center gap-1.5">
        <CreditCard className="w-4 h-4 text-primary" />
        Règlement par Carte Bancaire (TPE)
      </span>
      {isSplit && (
        <button
          type="button"
          onClick={() => {
            const other = (parseFloat(cashPaid) || 0) + (parseFloat(checkPaid) || 0) + (parseFloat(traitePaid) || 0) + (parseFloat(transferPaid) || 0) + (parseFloat(walletPaid) || 0) + (parseFloat(creditAmount) || 0);
            onCardPaidChange(Math.max(0, roundMoney(totalTTC - other)).toFixed(3));
          }}
          className="text-pos-badge font-bold text-primary bg-primary/15 hover:bg-primary/25 px-2 py-0.5 rounded transition-colors"
        >
          {`Solde restant (${formatMoney(Math.max(0, roundMoney(totalTTC - otherNonCash)))})`}
        </button>
      )}
    </div>
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
      <div>
        <label className="text-pos-badge font-bold text-on-surface-variant uppercase tracking-wider block mb-0.5">Montant carte (DT)</label>
        <input
          type="number"
          step="0.001"
          min="0"
          value={cardPaid}
          onFocus={e => e.target.select()}
          onChange={e => onCardPaidChange(e.target.value)}
          className="w-full text-xs font-bold font-mono px-3 py-1.5 bg-surface-container-lowest text-on-surface border border-surface-container-highest/60 rounded-lg focus:ring-1 focus:ring-primary focus:outline-none"
          placeholder="0.000"
        />
      </div>
      <div>
        <label className="text-pos-badge font-bold text-on-surface-variant uppercase tracking-wider block mb-0.5">Réf. transaction / TPE (optionnel)</label>
        <input
          type="text"
          value={cardReference}
          onChange={e => onCardReferenceChange(e.target.value)}
          className="w-full text-xs font-semibold px-3 py-1.5 bg-surface-container-lowest text-on-surface border border-surface-container-highest/60 rounded-lg focus:ring-1 focus:ring-primary focus:outline-none"
          placeholder="ex: AUT-987654"
        />
      </div>
    </div>
  </div>
  );
};

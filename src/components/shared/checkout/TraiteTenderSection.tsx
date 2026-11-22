import React from 'react';
import { AlertCircle, FileCheck2 } from 'lucide-react';
import type { Customer } from '../../../types/index.js';
import { formatMoney, roundMoney } from '../../../utils/formatters.js';
import { DateInput } from '../DateInput.js';
import { TUNISIAN_BANKS } from '../TraitePrintModal.js';

interface TraiteTenderSectionProps {
  isSplit: boolean;
  totalTTC: number;
  customer: Customer | null;
  traitePaid: string;
  traiteNumber: string;
  traiteBank: string;
  traiteDueDate: string;
  cashPaid: string;
  checkPaid: string;
  cardPaid: string;
  transferPaid: string;
  walletPaid: string;
  creditAmount: string;
  onTraitePaidChange: (value: string) => void;
  onTraiteNumberChange: (value: string) => void;
  onTraiteBankChange: (value: string) => void;
  onTraiteDueDateChange: (value: string) => void;
}

/** Traite (lettre de change) fields, shown for TRAITE and SPLIT. */
export const TraiteTenderSection: React.FC<TraiteTenderSectionProps> = ({
  isSplit,
  totalTTC,
  customer,
  traitePaid,
  traiteNumber,
  traiteBank,
  traiteDueDate,
  cashPaid,
  checkPaid,
  cardPaid,
  transferPaid,
  walletPaid,
  creditAmount,
  onTraitePaidChange,
  onTraiteNumberChange,
  onTraiteBankChange,
  onTraiteDueDateChange
}) => {
  const otherNonCash = (parseFloat(cashPaid) || 0) + (parseFloat(checkPaid) || 0) + (parseFloat(cardPaid) || 0) + (parseFloat(transferPaid) || 0) + (parseFloat(walletPaid) || 0) + (parseFloat(creditAmount) || 0);

  return (
  <div className="bg-surface-container-low border border-surface-container-highest/60 rounded-xl p-3 space-y-2">
    <div className="flex items-center justify-between">
      <span className="text-xs font-bold text-on-surface flex items-center gap-1.5">
        <FileCheck2 className="w-4 h-4 text-primary" />
        Règlement par Traite (Lettre de Change)
      </span>
      {isSplit && (
        <button
          type="button"
          onClick={() => {
            const other = (parseFloat(cashPaid) || 0) + (parseFloat(checkPaid) || 0) + (parseFloat(cardPaid) || 0) + (parseFloat(transferPaid) || 0) + (parseFloat(walletPaid) || 0) + (parseFloat(creditAmount) || 0);
            onTraitePaidChange(Math.max(0, roundMoney(totalTTC - other)).toFixed(3));
          }}
          className="text-pos-badge font-bold text-primary bg-primary/15 hover:bg-primary/25 px-2 py-0.5 rounded transition-colors"
        >
          {`Solde restant (${formatMoney(Math.max(0, roundMoney(totalTTC - otherNonCash)))})`}
        </button>
      )}
    </div>
    {!customer && (
      <div className="bg-tertiary/10 border border-tertiary/20 text-on-surface rounded-lg p-2 flex items-center gap-2 text-xs">
        <AlertCircle className="w-4 h-4 text-tertiary shrink-0" />
        <span className="text-tertiary">
          <strong>Client obligatoire :</strong> La traite requiert un compte client (B2B). Veuillez sélectionner un client avant de finaliser.
        </span>
      </div>
    )}
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
      <div>
        <label className="text-pos-badge font-bold text-on-surface-variant uppercase tracking-wider block mb-0.5">Montant traite (DT)</label>
        <input
          type="number"
          step="0.001"
          min="0"
          value={traitePaid}
          onFocus={e => e.target.select()}
          onChange={e => onTraitePaidChange(e.target.value)}
          className="w-full text-xs font-bold font-mono px-3 py-1.5 bg-surface-container-lowest text-on-surface border border-surface-container-highest/60 rounded-lg focus:ring-1 focus:ring-primary focus:outline-none"
          placeholder="0.000"
        />
      </div>
      <div>
        <label className="text-pos-badge font-bold text-on-surface-variant uppercase tracking-wider block mb-0.5">N° de traite</label>
        <input
          type="text"
          value={traiteNumber}
          onChange={e => onTraiteNumberChange(e.target.value)}
          className="w-full text-xs font-semibold px-3 py-1.5 bg-surface-container-lowest text-on-surface border border-surface-container-highest/60 rounded-lg focus:ring-1 focus:ring-primary focus:outline-none"
          placeholder="ex: TR-7654321"
        />
      </div>
      <div>
        <label className="text-pos-badge font-bold text-on-surface-variant uppercase tracking-wider block mb-0.5">Banque tirée</label>
        <select
          value={traiteBank}
          onChange={e => onTraiteBankChange(e.target.value)}
          className="w-full text-xs font-semibold px-3 py-1.5 bg-surface-container-lowest text-on-surface border border-surface-container-highest/60 rounded-lg focus:ring-1 focus:ring-primary focus:outline-none"
        >
          {TUNISIAN_BANKS.map(bank => (
            <option key={bank.id} value={bank.id}>
              {bank.name}
            </option>
          ))}
          <option value="Autre">Autre banque</option>
        </select>
      </div>
      <div>
        <label className="text-pos-badge font-bold text-on-surface-variant uppercase tracking-wider block mb-0.5">Date d'échéance</label>
        <DateInput
          value={traiteDueDate}
          onChange={onTraiteDueDateChange}
          valueFormat="ISO"
          className="w-full text-xs"
          aria-label="Date d'échéance de la traite"
        />
      </div>
    </div>
  </div>
  );
};

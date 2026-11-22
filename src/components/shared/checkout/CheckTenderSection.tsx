import React from 'react';
import { Landmark } from 'lucide-react';
import { formatMoney, roundMoney } from '../../../utils/formatters.js';
import { DateInput } from '../DateInput.js';
import { TUNISIAN_BANKS } from '../TraitePrintModal.js';

interface CheckTenderSectionProps {
  isSplit: boolean;
  totalTTC: number;
  checkPaid: string;
  checkNumber: string;
  checkBank: string;
  checkDueDate: string;
  cashPaid: string;
  traitePaid: string;
  transferPaid: string;
  cardPaid: string;
  walletPaid: string;
  creditAmount: string;
  onCheckPaidChange: (value: string) => void;
  onCheckNumberChange: (value: string) => void;
  onCheckBankChange: (value: string) => void;
  onCheckDueDateChange: (value: string) => void;
}

/** Cheque fields, shown for CHECK and SPLIT. */
export const CheckTenderSection: React.FC<CheckTenderSectionProps> = ({
  isSplit,
  totalTTC,
  checkPaid,
  checkNumber,
  checkBank,
  checkDueDate,
  cashPaid,
  traitePaid,
  transferPaid,
  cardPaid,
  walletPaid,
  creditAmount,
  onCheckPaidChange,
  onCheckNumberChange,
  onCheckBankChange,
  onCheckDueDateChange
}) => {
  const otherNonCash = (parseFloat(cashPaid) || 0) + (parseFloat(traitePaid) || 0) + (parseFloat(transferPaid) || 0) + (parseFloat(cardPaid) || 0) + (parseFloat(walletPaid) || 0) + (parseFloat(creditAmount) || 0);

  return (
  <div className="bg-surface-container-low border border-surface-container-highest/60 rounded-xl p-3 space-y-2">
    <div className="flex items-center justify-between">
      <span className="text-xs font-bold text-on-surface flex items-center gap-1.5">
        <Landmark className="w-4 h-4 text-secondary" />
        Règlement par Chèque
      </span>
      {isSplit && (
        <button
          type="button"
          onClick={() => {
            const other = (parseFloat(cashPaid) || 0) + (parseFloat(traitePaid) || 0) + (parseFloat(transferPaid) || 0) + (parseFloat(cardPaid) || 0) + (parseFloat(walletPaid) || 0) + (parseFloat(creditAmount) || 0);
            onCheckPaidChange(Math.max(0, roundMoney(totalTTC - other)).toFixed(3));
          }}
          className="text-pos-badge font-bold text-secondary bg-secondary/15 hover:bg-secondary/25 px-2 py-0.5 rounded transition-colors"
        >
          {`Solde restant (${formatMoney(Math.max(0, roundMoney(totalTTC - otherNonCash)))})`}
        </button>
      )}
    </div>
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
      <div>
        <label className="text-pos-badge font-bold text-on-surface-variant uppercase tracking-wider block mb-0.5">Montant chèque (DT)</label>
        <input
          type="number"
          step="0.001"
          min="0"
          value={checkPaid}
          onFocus={e => e.target.select()}
          onChange={e => onCheckPaidChange(e.target.value)}
          className="w-full text-xs font-bold font-mono px-3 py-1.5 bg-surface-container-lowest text-on-surface border border-surface-container-highest/60 rounded-lg focus:ring-1 focus:ring-primary focus:outline-none"
          placeholder="0.000"
        />
      </div>
      <div>
        <label className="text-pos-badge font-bold text-on-surface-variant uppercase tracking-wider block mb-0.5">N° de chèque</label>
        <input
          type="text"
          value={checkNumber}
          onChange={e => onCheckNumberChange(e.target.value)}
          className="w-full text-xs font-semibold px-3 py-1.5 bg-surface-container-lowest text-on-surface border border-surface-container-highest/60 rounded-lg focus:ring-1 focus:ring-primary focus:outline-none"
          placeholder="ex: 1234567"
        />
      </div>
      <div>
        <label className="text-pos-badge font-bold text-on-surface-variant uppercase tracking-wider block mb-0.5">Banque émettrice</label>
        <select
          value={checkBank}
          onChange={e => onCheckBankChange(e.target.value)}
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
          value={checkDueDate}
          onChange={onCheckDueDateChange}
          valueFormat="ISO"
          className="w-full text-xs"
          aria-label="Date d'échéance du chèque"
        />
      </div>
    </div>
  </div>
  );
};

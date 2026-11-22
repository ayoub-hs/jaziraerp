import React from 'react';
import { ArrowRightLeft } from 'lucide-react';
import { formatMoney, roundMoney } from '../../../utils/formatters.js';
import { TUNISIAN_BANKS } from '../TraitePrintModal.js';

interface TransferTenderSectionProps {
  isSplit: boolean;
  totalTTC: number;
  transferPaid: string;
  transferReference: string;
  transferBank: string;
  cashPaid: string;
  checkPaid: string;
  cardPaid: string;
  traitePaid: string;
  walletPaid: string;
  creditAmount: string;
  onTransferPaidChange: (value: string) => void;
  onTransferReferenceChange: (value: string) => void;
  onTransferBankChange: (value: string) => void;
}

/** Bank-transfer fields, shown for TRANSFER and SPLIT. */
export const TransferTenderSection: React.FC<TransferTenderSectionProps> = ({
  isSplit,
  totalTTC,
  transferPaid,
  transferReference,
  transferBank,
  cashPaid,
  checkPaid,
  cardPaid,
  traitePaid,
  walletPaid,
  creditAmount,
  onTransferPaidChange,
  onTransferReferenceChange,
  onTransferBankChange
}) => {
  const otherNonCash = (parseFloat(cashPaid) || 0) + (parseFloat(checkPaid) || 0) + (parseFloat(cardPaid) || 0) + (parseFloat(traitePaid) || 0) + (parseFloat(walletPaid) || 0) + (parseFloat(creditAmount) || 0);

  return (
  <div className="bg-surface-container-low border border-surface-container-highest/60 rounded-xl p-3 space-y-2">
    <div className="flex items-center justify-between">
      <span className="text-xs font-bold text-on-surface flex items-center gap-1.5">
        <ArrowRightLeft className="w-4 h-4 text-primary" />
        Règlement par Virement Bancaire
      </span>
      {isSplit && (
        <button
          type="button"
          onClick={() => {
            const other = (parseFloat(cashPaid) || 0) + (parseFloat(checkPaid) || 0) + (parseFloat(cardPaid) || 0) + (parseFloat(traitePaid) || 0) + (parseFloat(walletPaid) || 0) + (parseFloat(creditAmount) || 0);
            onTransferPaidChange(Math.max(0, roundMoney(totalTTC - other)).toFixed(3));
          }}
          className="text-pos-badge font-bold text-primary bg-primary/15 hover:bg-primary/25 px-2 py-0.5 rounded transition-colors"
        >
          {`Solde restant (${formatMoney(Math.max(0, roundMoney(totalTTC - otherNonCash)))})`}
        </button>
      )}
    </div>
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
      <div>
        <label className="text-pos-badge font-bold text-on-surface-variant uppercase tracking-wider block mb-0.5">Montant virement (DT)</label>
        <input
          type="number"
          step="0.001"
          min="0"
          value={transferPaid}
          onFocus={e => e.target.select()}
          onChange={e => onTransferPaidChange(e.target.value)}
          className="w-full text-xs font-bold font-mono px-3 py-1.5 bg-surface-container-lowest text-on-surface border border-surface-container-highest/60 rounded-lg focus:ring-1 focus:ring-primary focus:outline-none"
          placeholder="0.000"
        />
      </div>
      <div>
        <label className="text-pos-badge font-bold text-on-surface-variant uppercase tracking-wider block mb-0.5">Réf. virement / bordereau</label>
        <input
          type="text"
          value={transferReference}
          onChange={e => onTransferReferenceChange(e.target.value)}
          className="w-full text-xs font-semibold px-3 py-1.5 bg-surface-container-lowest text-on-surface border border-surface-container-highest/60 rounded-lg focus:ring-1 focus:ring-primary focus:outline-none"
          placeholder="ex: VIR-2026-0042"
        />
      </div>
      <div className="sm:col-span-2">
        <label className="text-pos-badge font-bold text-on-surface-variant uppercase tracking-wider block mb-0.5">Banque réceptrice / émettrice</label>
        <select
          value={transferBank}
          onChange={e => onTransferBankChange(e.target.value)}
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
    </div>
    <p className="text-pos-caption text-tertiary bg-tertiary/10 border border-tertiary/20 rounded-lg p-2 font-medium">
      ℹ️ Statut initial : <strong>EN ATTENTE</strong>. Le montant sera validé en trésorerie dès réception sur le compte bancaire.
    </p>
  </div>
  );
};

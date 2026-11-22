import React, { type RefObject } from 'react';
import { Banknote } from 'lucide-react';
import type { Customer } from '../../../types/index.js';
import { formatMoney, roundMoney } from '../../../utils/formatters.js';

interface CashTenderSectionProps {
  paymentMode: 'CASH' | 'CHECK' | 'TRAITE' | 'TRANSFER' | 'CARD' | 'SPLIT';
  totalTTC: number;
  cashRemaining: number;
  nonCashPaidSoFar: number;
  quickCashOptions: number[];
  cashPaid: string;
  walletPaid: string;
  creditAmount: string;
  checkPaid: string;
  traitePaid: string;
  transferPaid: string;
  cardPaid: string;
  customer: Customer | null;
  cashInputRef: RefObject<HTMLInputElement | null>;
  onCashChange: (value: string) => void;
  onQuickCash: (amount: number) => void;
  onSetExactCash: (value: string) => void;
  onSetCreditAmount: (value: string) => void;
  onSetHighChangeConfirmed: (value: boolean) => void;
  onClearScannerError: () => void;
  scannerError: string | null;
}

/** Cash shortcut notes and received-cash input, shown for CASH and SPLIT. */
export const CashTenderSection: React.FC<CashTenderSectionProps> = ({
  paymentMode,
  totalTTC,
  cashRemaining,
  nonCashPaidSoFar,
  quickCashOptions,
  cashPaid,
  walletPaid,
  creditAmount,
  checkPaid,
  traitePaid,
  transferPaid,
  cardPaid,
  customer,
  cashInputRef,
  onCashChange,
  onQuickCash,
  onSetExactCash,
  onSetCreditAmount,
  onSetHighChangeConfirmed,
  onClearScannerError,
  scannerError
}) => (
  <div className="space-y-2">
    <label className="text-pos-badge font-bold text-on-surface-variant uppercase tracking-wider block">
      Espèces rapides (Billets)
    </label>
    <div className="grid grid-cols-4 gap-2">
      <button
        type="button"
        onClick={() => {
          const currentWallet = parseFloat(walletPaid) || 0;
          const otherNonCash = currentWallet + (parseFloat(checkPaid) || 0) + (parseFloat(traitePaid) || 0) + (parseFloat(transferPaid) || 0) + (parseFloat(cardPaid) || 0);
          const remaining = Math.max(0, roundMoney(totalTTC - otherNonCash));
          onSetExactCash(remaining.toFixed(3));
          onSetCreditAmount('0.000');
          onSetHighChangeConfirmed(false);
        }}
        className="py-2 px-2 bg-primary/10 hover:bg-primary/20 text-primary rounded-xl text-xs sm:text-sm font-bold border border-primary/25 transition-colors shadow-xs min-h-[40px]"
      >
        Exact {nonCashPaidSoFar > 0 ? `(${formatMoney(cashRemaining)})` : ''}
      </button>
      {quickCashOptions.map(amount => (
        <button
          key={amount}
          type="button"
          onClick={() => onQuickCash(amount)}
          className="py-2 px-2 bg-surface-container-high hover:bg-surface-bright text-on-surface rounded-xl text-xs sm:text-sm font-bold border border-surface-container-highest/60 transition-colors min-h-[40px]"
        >
          {amount} DT
        </button>
      ))}
    </div>

    <div>
      <div className="flex items-center justify-between mb-1">
        <span className="text-xs font-bold text-on-surface-variant flex items-center gap-1.5 uppercase tracking-wider text-pos-badge">
          <Banknote className="w-4 h-4 text-primary" />
          Espèces reçues (DT) — Entrée pour valider
        </span>
        {customer && ((parseFloat(walletPaid) || 0) > 0 || (parseFloat(creditAmount) || 0) > 0) && (
          <button
            type="button"
            onClick={() => {
              const currentWallet = parseFloat(walletPaid) || 0;
              const remaining = Math.max(0, roundMoney(totalTTC - currentWallet));
              onSetExactCash(remaining.toFixed(3));
              onSetCreditAmount('0.000');
            }}
            className="text-pos-badge font-bold text-primary bg-primary/10 hover:bg-primary/20 px-2 py-0.5 rounded transition-colors"
          >
            Payer le reste ({formatMoney(Math.max(0, roundMoney(totalTTC - (parseFloat(walletPaid) || 0))))})
          </button>
        )}
      </div>
      <input
        ref={cashInputRef}
        type="number"
        step="0.001"
        min="0"
        value={cashPaid}
        onFocus={e => e.target.select()}
        onChange={e => {
          const value = e.target.value;
          onCashChange(value);
          onSetHighChangeConfirmed(false);
          if (scannerError) onClearScannerError();

          const numericCash = parseFloat(value) || 0;
          const currentCredit = parseFloat(creditAmount) || 0;
          if (paymentMode === 'CASH') {
            if (currentCredit > 0) onSetCreditAmount('0.000');
          } else if (currentCredit > 0) {
            const otherNonCash = (parseFloat(walletPaid) || 0) + (parseFloat(checkPaid) || 0) + (parseFloat(traitePaid) || 0) + (parseFloat(transferPaid) || 0) + (parseFloat(cardPaid) || 0);
            const remainingForCredit = Math.max(0, roundMoney(totalTTC - otherNonCash - numericCash));
            onSetCreditAmount(remainingForCredit.toFixed(3));
          }
        }}
        className="w-full text-pos-input font-bold font-mono px-3.5 py-2.5 bg-surface-container-lowest text-on-surface border border-surface-container-highest/60 rounded-xl focus:ring-1 focus:ring-primary focus:outline-none"
        placeholder="0.000"
      />
    </div>
  </div>
);

export type { CashTenderSectionProps };

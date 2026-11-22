import React from 'react';
import { CreditCard, Wallet } from 'lucide-react';
import type { Customer } from '../../../types/index.js';
import { formatMoney, roundMoney } from '../../../utils/formatters.js';

interface SplitTenderSectionProps {
  customer: Customer | null;
  walletEnabled: boolean;
  creditEnabled: boolean;
  totalTTC: number;
  walletPaid: string;
  creditAmount: string;
  onWalletPaidChange: (value: string) => void;
  onCreditAmountChange: (value: string) => void;
  onApplyMaxWallet: () => void;
  onApplyCredit: () => void;
}

/** Customer wallet and credit-ticket inputs used by the split tender. */
export const SplitTenderSection: React.FC<SplitTenderSectionProps> = ({
  customer,
  walletEnabled,
  creditEnabled,
  totalTTC,
  walletPaid,
  creditAmount,
  onWalletPaidChange,
  onCreditAmountChange,
  onApplyMaxWallet,
  onApplyCredit
}) => (
  <div className="space-y-3">
    {/* Customer Wallet */}
    {customer && walletEnabled && (
      <div className="bg-surface-container-low border border-surface-container-highest/60 rounded-xl p-3">
        <div className="flex items-center justify-between mb-1">
          <span className="text-xs font-bold text-secondary flex items-center gap-1.5">
            <Wallet className="w-4 h-4" />
            Paiement par solde (Solde : {formatMoney(customer.wallet_balance)})
          </span>
          {customer.wallet_balance > 0 && (
            <button
              type="button"
              onClick={onApplyMaxWallet}
              className="text-pos-badge font-bold text-secondary bg-secondary/15 hover:bg-secondary/25 px-2 py-0.5 rounded transition-colors"
            >
              Max
            </button>
          )}
        </div>
        <input
          type="number"
          step="0.001"
          min="0"
          max={customer.wallet_balance}
          disabled={customer.wallet_balance <= 0}
          value={walletPaid}
          onFocus={e => e.target.select()}
          onChange={e => onWalletPaidChange(e.target.value)}
          className="w-full text-xs font-bold font-mono px-3 py-1.5 bg-surface-container-lowest text-on-surface border border-surface-container-highest/60 rounded-lg focus:ring-1 focus:ring-primary focus:outline-none disabled:opacity-50"
          placeholder="0.000"
        />
      </div>
    )}

    {/* Credit Ticket */}
    {customer && creditEnabled && (
      <div className="bg-surface-container-low border border-surface-container-highest/60 rounded-xl p-3">
        <div className="flex items-center justify-between mb-1">
          <span className="text-xs font-bold text-tertiary flex items-center gap-1.5">
            <CreditCard className="w-4 h-4" />
            Crédit client (DT)
          </span>
          <button
            type="button"
            onClick={onApplyCredit}
            className="text-pos-badge font-bold text-tertiary bg-tertiary/15 hover:bg-tertiary/25 px-2 py-0.5 rounded transition-colors"
          >
            {(parseFloat(walletPaid) || 0) > 0
              ? `Reporter reste (${formatMoney(Math.max(0, roundMoney(totalTTC - (parseFloat(walletPaid) || 0))))})`
              : 'Tout à crédit'}
          </button>
        </div>
        <input
          type="number"
          step="0.001"
          min="0"
          value={creditAmount}
          onFocus={e => e.target.select()}
          onChange={e => onCreditAmountChange(e.target.value)}
          className="w-full text-xs font-bold font-mono px-3 py-1.5 bg-surface-container-lowest text-on-surface border border-surface-container-highest/60 rounded-lg focus:ring-1 focus:ring-tertiary focus:outline-none"
          placeholder="0.000"
        />
      </div>
    )}
  </div>
);

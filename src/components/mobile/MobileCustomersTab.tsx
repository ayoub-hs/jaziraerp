import React from 'react';
import { Search, UserPlus } from 'lucide-react';
import type { Customer } from '../../types/index.js';
import { formatMoney } from '../../utils/formatters.js';

interface MobileCustomersTabProps {
  customers: Customer[];
  search: string;
  onSearchChange: (value: string) => void;
  onCreateCustomer: () => void;
  manufacturingEnabled: boolean;
  selectedCustomerDetails: Customer | null;
  paymentAmount: string;
  onPaymentAmountChange: (customer: Customer, amount: string) => void;
  isSubmittingPayment: boolean;
  onRecordPayment: (customer: Customer) => void;
  onOpenContainers: (customer: Customer) => void;
  paymentMessage: string | null;
}

/** Mobile CUSTOMERS tab: customer directory, FIFO debt payment and container access. */
export const MobileCustomersTab: React.FC<MobileCustomersTabProps> = ({
  customers,
  search,
  onSearchChange,
  onCreateCustomer,
  manufacturingEnabled,
  selectedCustomerDetails,
  paymentAmount,
  onPaymentAmountChange,
  isSubmittingPayment,
  onRecordPayment,
  onOpenContainers,
  paymentMessage
}) => (
  <div className="flex-1 p-4 overflow-y-auto space-y-4">
    <div className="bg-surface-container p-4 rounded-2xl shadow-sm border border-surface-container-highest/60">
      <div className="flex items-center justify-between mb-2">
        <h2 className="text-sm font-bold text-on-surface">Clients & Registre des Dettes</h2>
        <button
          onClick={onCreateCustomer}
          className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold flex items-center gap-1 shadow-sm transition-colors"
        >
          <UserPlus className="w-3.5 h-3.5" />
          <span>+ Client</span>
        </button>
      </div>
      <div className="relative">
        <Search className="w-4 h-4 text-on-surface-variant absolute left-3 top-3" />
        <input
          type="text"
          placeholder="Rechercher un client..."
          value={search}
          onChange={e => onSearchChange(e.target.value)}
          className="w-full pl-9 pr-3 py-2 text-sm border border-surface-container-highest/60 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none bg-surface-container-high text-on-surface"
        />
      </div>
    </div>

    <div className="space-y-2.5">
      {customers
        .filter(customer => customer.name.toLowerCase().includes(search.toLowerCase()))
        .map(customer => {
          const hasDebt = (customer.total_debt || 0) > 0;
          return (
            <div
              key={customer.id}
              className="bg-surface-container p-4 rounded-2xl border border-surface-container-highest/60 shadow-sm space-y-3"
            >
              <div className="flex justify-between items-start">
                <div>
                  <h3 className="font-bold text-on-surface text-sm">{customer.name}</h3>
                  <span className="text-xs font-bold text-on-surface-variant uppercase">
                    Catégorie : {customer.type}
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-xs text-on-surface-variant block font-semibold">Total dû :</span>
                  <span className={`text-base font-black font-mono ${hasDebt ? 'text-amber-400' : 'text-on-surface-variant'}`}>
                    {formatMoney(customer.total_debt)}
                  </span>
                </div>
              </div>

              {/* Actions */}
              <div className="flex gap-2 pt-2 border-t border-surface-container-highest/60">
                <div className="flex-1 flex gap-1">
                  <input
                    type="number"
                    step="0.001"
                    placeholder="Montant DT"
                    value={selectedCustomerDetails?.id === customer.id ? paymentAmount : ''}
                    onChange={e => onPaymentAmountChange(customer, e.target.value)}
                    className="w-full text-xs font-mono font-bold px-2 py-1.5 border border-surface-container-highest/60 rounded-lg focus:outline-none bg-surface-container-high text-on-surface"
                  />
                  <button
                    disabled={isSubmittingPayment}
                    onClick={() => onRecordPayment(customer)}
                    className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold px-3 py-1.5 rounded-lg text-xs shrink-0 transition-colors"
                  >
                    {isSubmittingPayment && selectedCustomerDetails?.id === customer.id ? 'Paiement...' : 'Payer (FIFO)'}
                  </button>
                </div>

                {manufacturingEnabled && (
                  <button
                    onClick={() => onOpenContainers(customer)}
                    className="bg-surface-container-high hover:bg-surface-container-highest text-on-surface font-bold px-2.5 py-1.5 rounded-lg text-xs shrink-0"
                  >
                    Bidons
                  </button>
                )}
              </div>

              {paymentMessage && selectedCustomerDetails?.id === customer.id && (
                <p className="text-xs font-semibold text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 p-2 rounded-lg">
                  {paymentMessage}
                </p>
              )}
            </div>
          );
        })}
    </div>
  </div>
);

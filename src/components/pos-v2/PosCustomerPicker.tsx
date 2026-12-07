import React, { useEffect, useMemo, useState } from 'react';
import { Search, UserPlus, UserRound, X } from 'lucide-react';
import { formatMoney } from '../../utils/formatters.js';
import { customerTierLabel } from './posTypes.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import type { PosCustomer } from './posTypes.js';

interface PosCustomerPickerProps {
  isOpen: boolean;
  customers: PosCustomer[];
  selectedCustomerId: string;
  canCreate: boolean;
  onSelect: (customer: PosCustomer | null) => void;
  onCreate: () => void;
  onClose: () => void;
}

export const PosCustomerPicker: React.FC<PosCustomerPickerProps> = ({
  isOpen,
  customers,
  selectedCustomerId,
  canCreate,
  onSelect,
  onCreate,
  onClose
}) => {
  useModalScanPause(isOpen);
  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);
  const [search, setSearch] = useState('');
  useEffect(() => {
    if (isOpen) setSearch('');
  }, [isOpen]);
  const recent = useMemo(() => customers.slice(0, 5), [customers]);
  if (!isOpen) return null;

  const filtered = customers.filter(customer => {
    const term = search.trim().toLowerCase();
    if (!term) return true;
    return customer.name.toLowerCase().includes(term)
      || String(customer.phone || '').toLowerCase().includes(term)
      || customer.type.toLowerCase().includes(term);
  });

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4" role="presentation">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="pos-customer-title"
        className="w-full sm:max-w-lg max-h-[85dvh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-surface-container border border-surface-container-highest/60 p-4 space-y-3"
      >
        <div className="flex items-center justify-between">
          <h2 id="pos-customer-title" className="font-headline font-bold text-base">Choisir un client</h2>
          <button type="button" onClick={onClose} aria-label="Fermer" className="min-w-[44px] min-h-[44px] rounded-xl hover:bg-surface-container-high flex items-center justify-center text-on-surface-variant">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="relative">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant" />
          <input
            value={search}
            onChange={event => setSearch(event.target.value)}
            placeholder="Nom, téléphone, type…"
            aria-label="Rechercher un client"
            className="pl-9 pr-3 min-h-[44px] rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 text-sm w-full"
            autoFocus
          />
        </div>
        {canCreate && (
          <button
            type="button"
            onClick={onCreate}
            className="min-h-[44px] rounded-xl bg-primary/10 border border-primary/30 text-primary font-bold text-sm flex items-center justify-center gap-2"
          >
            <UserPlus className="w-4 h-4" /> Créer un client
          </button>
        )}
        <div className="flex-1 min-h-0 overflow-y-auto space-y-1.5">
          <button
            type="button"
            onClick={() => onSelect(null)}
            className={`w-full min-h-[52px] rounded-xl border px-3 py-2 text-left flex items-center gap-2 ${
              !selectedCustomerId ? 'border-primary/50 bg-primary/10' : 'border-surface-container-highest/60 bg-surface-container-lowest'
            }`}
          >
            <UserRound className="w-4 h-4 text-on-surface-variant" />
            <span className="font-bold text-sm">Client passager</span>
          </button>
          {!search && recent.length > 0 && (
            <p className="pt-2 text-[10px] font-bold uppercase tracking-wider text-on-surface-variant">Récents</p>
          )}
          {filtered.map(customer => (
            <button
              key={customer.id}
              type="button"
              data-testid="pos-customer-option"
              onClick={() => onSelect(customer)}
              className={`w-full min-h-[60px] rounded-xl border px-3 py-2 text-left ${
                customer.id === selectedCustomerId
                  ? 'border-primary/50 bg-primary/10'
                  : 'border-surface-container-highest/60 bg-surface-container-lowest hover:border-primary/40'
              }`}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="font-bold text-sm truncate">{customer.name}</span>
                <span className="text-[10px] font-bold uppercase text-on-surface-variant">{customerTierLabel(customer.type)}</span>
              </span>
              <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-on-surface-variant font-mono">
                <span>{customer.phone || '—'}</span>
                <span>PF {formatMoney(customer.wallet_balance || 0)}</span>
                <span>Dette {formatMoney(customer.total_debt || 0)}</span>
                {customer.credit_limit !== null && customer.credit_limit !== undefined && (
                  <span className={Number(customer.total_debt || 0) > Number(customer.credit_limit) ? 'text-warning font-bold' : ''}>
                    Plafond {formatMoney(customer.credit_limit)}
                  </span>
                )}
                <span className="text-[10px]">MF {customer.matricule_fiscal || '—'}</span>
              </span>
            </button>
          ))}
          {filtered.length === 0 && <p className="text-center text-xs text-on-surface-variant py-6">Aucun client trouvé.</p>}
        </div>
      </div>
    </div>
  );
};

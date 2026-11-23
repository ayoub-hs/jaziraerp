import React, { useEffect, useState, type RefObject } from 'react';
import { Search, UserPlus, X } from 'lucide-react';
import type { Customer } from '../../types/index.js';
import { formatMoney } from '../../utils/formatters.js';

interface DesktopCustomerPickerProps {
  selectedCustomer: Customer | null;
  onClearCustomer: () => void;
  customerDropdownRef: RefObject<HTMLDivElement | null>;
  customerSearchInputRef: RefObject<HTMLInputElement | null>;
  customerSearchTerm: string;
  onSearchTermChange: (value: string) => void;
  isDropdownOpen: boolean;
  onOpenDropdown: () => void;
  onCloseDropdown: () => void;
  onSelectCustomer: (customer: Customer | null) => void;
  filteredCustomers: Customer[];
  onCreateCustomer: () => void;
}

/** Selected-customer card and searchable customer dropdown for the desktop cart. */
export const DesktopCustomerPicker: React.FC<DesktopCustomerPickerProps> = ({
  selectedCustomer,
  onClearCustomer,
  customerDropdownRef,
  customerSearchInputRef,
  customerSearchTerm,
  onSearchTermChange,
  isDropdownOpen,
  onOpenDropdown,
  onCloseDropdown,
  onSelectCustomer,
  filteredCustomers,
  onCreateCustomer
}) => {
  const [highlightedIndex, setHighlightedIndex] = useState(-1);

  useEffect(() => {
    if (!isDropdownOpen) {
      setHighlightedIndex(-1);
      return;
    }
    setHighlightedIndex(filteredCustomers.length > 0 ? 0 : -1);
  }, [isDropdownOpen, customerSearchTerm, filteredCustomers.length]);

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!isDropdownOpen) {
        onOpenDropdown();
        setHighlightedIndex(filteredCustomers.length > 0 ? 0 : -1);
        return;
      }
      setHighlightedIndex(prev => (
        filteredCustomers.length === 0 ? -1 : prev < 0 ? 0 : (prev + 1) % filteredCustomers.length
      ));
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!isDropdownOpen) {
        onOpenDropdown();
        setHighlightedIndex(filteredCustomers.length > 0 ? filteredCustomers.length - 1 : -1);
        return;
      }
      setHighlightedIndex(prev => (
        filteredCustomers.length === 0 ? -1 : prev <= 0 ? filteredCustomers.length - 1 : prev - 1
      ));
      return;
    }

    if (event.key === 'Enter') {
      if (!isDropdownOpen) return;
      event.preventDefault();
      const customer = filteredCustomers[highlightedIndex] || filteredCustomers[0];
      if (customer) onSelectCustomer(customer);
      return;
    }

    if (event.key === 'Escape' && isDropdownOpen) {
      event.preventDefault();
      onCloseDropdown();
    }
  };

  return (
    <div className="flex items-center justify-between p-2 rounded-lg bg-surface-container-lowest text-on-surface border border-surface-container-high">
      {selectedCustomer ? (
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <div className="w-7 h-7 rounded-full bg-secondary-container text-secondary flex items-center justify-center font-bold text-xs shrink-0 ring-1 ring-secondary/30">
            {selectedCustomer.name.slice(0, 2).toUpperCase()}
          </div>
          <div className="flex flex-col min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold text-on-surface truncate" title={selectedCustomer.name}>
                {selectedCustomer.name}
              </span>
              <span className="text-pos-badge font-bold bg-secondary/15 text-secondary px-1.5 py-0.2 rounded border border-secondary/30 shrink-0">
                {selectedCustomer.type}{selectedCustomer.reseller_discount_percent ? ` -${selectedCustomer.reseller_discount_percent}%` : ''}
              </span>
            </div>
            <div className="flex items-center gap-2 text-pos-badge text-on-surface-variant">
              {(selectedCustomer.wallet_balance || 0) > 0 && (
                <span className="text-secondary font-semibold">Solde: {formatMoney(selectedCustomer.wallet_balance)}</span>
              )}
              {(selectedCustomer.total_debt || 0) > 0 && (
                <span className="text-tertiary font-bold">Dette: {formatMoney(selectedCustomer.total_debt)}</span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClearCustomer}
            className="text-on-surface-variant hover:text-error p-1 rounded-lg hover:bg-surface-container transition-colors shrink-0"
            title="Désélectionner le client"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ) : (
        <div className="relative flex-1 flex items-center justify-between gap-2" ref={customerDropdownRef}>
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface-variant pointer-events-none" />
            <input
              ref={customerSearchInputRef}
              type="text"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={isDropdownOpen}
              aria-controls="pos-customer-options"
              aria-activedescendant={
                isDropdownOpen && highlightedIndex >= 0 && filteredCustomers[highlightedIndex]
                  ? `pos-customer-option-${filteredCustomers[highlightedIndex].id}`
                  : undefined
              }
              placeholder="Rechercher client (nom, tél... [F4])"
              value={customerSearchTerm}
              onChange={e => onSearchTermChange(e.target.value)}
              onFocus={onOpenDropdown}
              onKeyDown={handleInputKeyDown}
              className="w-full text-xs pl-8 pr-2.5 py-1.5 border border-surface-container-high rounded-lg focus:border-primary focus:outline-none bg-surface-container font-medium text-on-surface placeholder:text-on-surface-variant/50"
            />
          </div>

          <button
            type="button"
            onClick={onCreateCustomer}
            className="text-xs font-semibold text-primary hover:text-on-primary-container bg-primary/10 hover:bg-primary/20 border border-primary/30 px-2.5 py-1.5 rounded-lg transition-colors flex items-center gap-1 shrink-0"
            title="Créer un nouveau client"
          >
            <UserPlus className="w-3.5 h-3.5 text-primary" />
            <span className="hidden sm:inline">+ Client</span>
          </button>

          {isDropdownOpen && (
            <div
              id="pos-customer-options"
              role="listbox"
              aria-label="Clients"
              className="absolute top-full left-0 right-0 mt-1 bg-surface-container-high border border-surface-container-highest rounded-xl shadow-2xl z-50 max-h-64 overflow-y-auto divide-y divide-surface-container-highest"
            >
              <div
                onClick={() => onSelectCustomer(null)}
                className="p-2.5 text-xs font-semibold hover:bg-surface-container cursor-pointer flex items-center justify-between text-on-surface-variant"
              >
                <span>Passager / Vente au détail</span>
                <span className="text-pos-badge text-on-surface-variant/60">Sans compte</span>
              </div>
              {filteredCustomers.length === 0 ? (
                <div className="p-4 text-xs text-on-surface-variant text-center">
                  Aucun client trouvé
                </div>
              ) : (
                filteredCustomers.map((customer, index) => (
                  <div
                    key={customer.id}
                    id={`pos-customer-option-${customer.id}`}
                    role="option"
                    aria-selected={highlightedIndex === index}
                    onMouseEnter={() => setHighlightedIndex(index)}
                    onClick={() => onSelectCustomer(customer)}
                    className={`p-2.5 cursor-pointer transition-colors ${
                      highlightedIndex === index ? 'bg-surface-container' : 'hover:bg-surface-container'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-on-surface truncate">{customer.name}</span>
                      <span className="text-pos-badge font-semibold bg-surface-container text-on-surface-variant px-1.5 py-0.5 rounded border border-surface-container-highest shrink-0">
                        {customer.type}{customer.reseller_discount_percent ? ` -${customer.reseller_discount_percent}%` : ''}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 mt-0.5 text-pos-caption text-on-surface-variant">
                      {customer.phone && <span>{customer.phone}</span>}
                      {(customer.total_debt || 0) > 0 && (
                        <span className="text-tertiary font-bold">Dette: {formatMoney(customer.total_debt)}</span>
                      )}
                      {(customer.wallet_balance || 0) > 0 && (
                        <span className="text-secondary font-semibold">Solde: {formatMoney(customer.wallet_balance)}</span>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

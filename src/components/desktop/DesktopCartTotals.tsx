import React, { useEffect, useState } from 'react';
import { Tag, Truck } from 'lucide-react';
import type { CartTotals } from '../../utils/cart.js';
import { formatMoney, sanitizeNumericInput } from '../../utils/formatters.js';

const DeliveryFeeInput: React.FC<{
  currentFee: number;
  onUpdate: (fee: number) => void;
}> = ({ currentFee, onUpdate }) => {
  const [val, setVal] = useState<string>(currentFee > 0 ? String(currentFee) : '');

  useEffect(() => {
    setVal(currentFee > 0 ? String(currentFee) : '');
  }, [currentFee]);

  return (
    <input
      type="number"
      step="0.5"
      min="0"
      value={val}
      onFocus={e => e.target.select()}
      onChange={e => {
        const sanitized = sanitizeNumericInput(e.target.value);
        setVal(sanitized);
        onUpdate(Math.max(0, parseFloat(sanitized) || 0));
      }}
      placeholder="7.000"
      className="w-20 px-2 py-0.5 text-xs text-right font-mono font-bold border border-surface-container-high rounded-lg focus:outline-none focus:border-primary bg-surface-container text-on-surface"
    />
  );
};

interface DesktopCartTotalsProps {
  totals: CartTotals;
  saleDiscountInput: string;
  onSaleDiscountChange: (value: string) => void;
  isDeliveryActive: boolean;
  onToggleDelivery: (checked: boolean) => void;
  deliveryFeeInput: number;
  onUpdateDeliveryFee: (fee: number) => void;
  vatPercentLabel: string;
}

export const DesktopCartTotals: React.FC<DesktopCartTotalsProps> = ({
  totals,
  saleDiscountInput,
  onSaleDiscountChange,
  isDeliveryActive,
  onToggleDelivery,
  deliveryFeeInput,
  onUpdateDeliveryFee,
  vatPercentLabel
}) => (
  <>
    <div className="flex items-center justify-between pb-1.5 border-b border-surface-container-high/60 text-xs">
      <span className="font-semibold text-on-surface-variant flex items-center gap-1">
        <Tag className="w-3.5 h-3.5 text-primary" />
        Remise globale (DT):
      </span>
      <input
        type="number"
        step="0.5"
        min="0"
        value={saleDiscountInput}
        onFocus={e => e.target.select()}
        onChange={e => onSaleDiscountChange(sanitizeNumericInput(e.target.value))}
        placeholder="0.000"
        className="w-24 px-2 py-0.5 text-xs text-right font-mono font-bold border border-surface-container-high rounded-lg focus:outline-none focus:border-primary bg-surface-container text-on-surface"
      />
    </div>

    <div className="flex items-center justify-between pb-1.5 border-b border-surface-container-high/60 text-xs">
      <label className="font-semibold text-on-surface-variant flex items-center gap-1.5 cursor-pointer select-none">
        <input
          type="checkbox"
          checked={isDeliveryActive}
          onChange={e => onToggleDelivery(e.target.checked)}
          className="w-4 h-4 rounded border-surface-container-highest text-primary focus:ring-primary accent-primary cursor-pointer"
        />
        <Truck className={`w-3.5 h-3.5 ${isDeliveryActive ? 'text-primary' : 'text-on-surface-variant'}`} />
        <span>Livraison</span>
      </label>
      {isDeliveryActive && (
        <div className="flex items-center gap-1">
          <span className="text-pos-badge text-on-surface-variant">Frais:</span>
          <DeliveryFeeInput currentFee={deliveryFeeInput} onUpdate={onUpdateDeliveryFee} />
          <span className="text-pos-badge font-mono text-on-surface-variant">DT</span>
        </div>
      )}
    </div>

    <div className="space-y-1.5 text-xs text-on-surface-variant border-t border-surface-container-high/60 pt-2">
      <div className="flex justify-between items-center text-pos-caption pb-1 border-b border-surface-container-high/40">
        <span>Articles ({totals.itemCount} items / {totals.totalPieces} pcs)</span>
        <span className="font-mono text-on-surface font-semibold">{formatMoney(totals.rawTotalTTC)}</span>
      </div>
      <div className="grid grid-cols-2 gap-2 text-pos-caption pb-1 border-b border-surface-container-high/40">
        <div className="flex justify-between items-center">
          <span>Sous-total HT :</span>
          <span className="font-mono text-on-surface font-semibold">{formatMoney(totals.subtotalHT)}</span>
        </div>
        <div className="flex justify-between items-center">
          <span>
            TVA
            {totals.tvaRate > 0
              ? ` (${vatPercentLabel}%)`
              : totals.tvaAmount > 0
              ? ' (multi-taux)'
              : ''}{' '}
            :
          </span>
          <span className="font-mono text-on-surface font-semibold">{formatMoney(totals.tvaAmount)}</span>
        </div>
      </div>

      {totals.totalDiscount > 0 && (
        <div className="flex justify-between text-primary font-semibold text-pos-caption">
          <span>Total Remises appliquées :</span>
          <span className="font-mono">-{formatMoney(totals.totalDiscount)}</span>
        </div>
      )}

      <div className="flex justify-between items-baseline pt-1">
        <div>
          <span className="text-xs font-extrabold text-on-surface-variant block uppercase tracking-wider">
            Total Net TTC à Payer
          </span>
          <span className="text-pos-badge text-primary font-medium">
            {totals.itemCount} articles • {totals.totalPieces} pièces
          </span>
        </div>
        <span className="cart-grand-total font-headline text-3xl font-extrabold text-primary font-mono tabular-nums tracking-tight">
          {formatMoney(totals.totalTTC)}
        </span>
      </div>
    </div>
  </>
);

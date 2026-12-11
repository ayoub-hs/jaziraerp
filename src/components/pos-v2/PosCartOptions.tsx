import React, { useEffect, useState } from 'react';
import { formatMoney } from '../../utils/formatters.js';
import { BadgePercent, Coins, Tag, Truck } from 'lucide-react';
import type { SkuCartLine } from './posTypes.js';

export interface PosCartOptionsProps {
  cart: SkuCartLine[];
  saleDiscountInput: string;
  onSaleDiscountChange: (value: string) => void;
  coupon?: { code: string; discount: number } | null;
  onOpenCoupon?: () => void;
  loyaltyPoints?: number;
  loyaltyValue?: number;
  onOpenLoyalty?: () => void;
  deliveryEnabled: boolean;
  isDeliveryActive: boolean;
  onToggleDelivery: (value: boolean) => void;
  deliveryFee: number;
  onDeliveryFeeChange: (value: number) => void;
  vatRetentionEligible: boolean;
  vatRetentionRate: number;
  vatRetentionOverride: 'AUTO' | 'NONE';
  onVatRetentionOverrideChange: (value: 'AUTO' | 'NONE') => void;
  priceApprovalEnabled: boolean;
  showDiscount?: boolean;
}

/**
 * Cart-level options: delivery, VAT retention, approval warning and the global
 * discount. The discount button expands into an input with an explicit
 * `Valider` so typing never changes the total until it is committed.
 */
export const PosCartOptions: React.FC<PosCartOptionsProps> = ({
  cart,
  saleDiscountInput,
  onSaleDiscountChange,
  coupon,
  onOpenCoupon,
  loyaltyPoints,
  loyaltyValue,
  onOpenLoyalty,
  deliveryEnabled,
  isDeliveryActive,
  onToggleDelivery,
  deliveryFee,
  onDeliveryFeeChange,
  vatRetentionEligible,
  vatRetentionRate,
  vatRetentionOverride,
  onVatRetentionOverrideChange,
  priceApprovalEnabled,
  showDiscount = true
}) => {
  const [editingDiscount, setEditingDiscount] = useState(false);
  const [discountDraft, setDiscountDraft] = useState(saleDiscountInput);

  useEffect(() => {
    if (!editingDiscount) setDiscountDraft(saleDiscountInput);
  }, [saleDiscountInput, editingDiscount]);

  const applyDiscount = () => {
    onSaleDiscountChange(discountDraft);
    setEditingDiscount(false);
  };
  const approvalWarning = priceApprovalEnabled
    && cart.some(line => line.overridden || Number(line.discount_amount) > 0);
  if (!showDiscount && !vatRetentionEligible && !deliveryEnabled && !approvalWarning) return null;


  return (
    <>
      {vatRetentionEligible && (
        <label className="flex items-center gap-2 rounded-lg border border-surface-container-highest/60 px-2 py-1.5 text-on-surface-variant">
          <input
            type="checkbox"
            checked={vatRetentionOverride !== 'NONE'}
            onChange={event => onVatRetentionOverrideChange(event.target.checked ? 'AUTO' : 'NONE')}
            className="w-4 h-4"
          />
          TVA retenue {vatRetentionRate}% (client public)
        </label>
      )}
      {deliveryEnabled && (
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-2 font-bold">
            <input type="checkbox" checked={isDeliveryActive} onChange={event => onToggleDelivery(event.target.checked)} className="w-4 h-4" />
            <Truck className="w-4 h-4" /> Livraison
          </label>
          {isDeliveryActive && (
            <input
              aria-label="Frais de livraison"
              value={deliveryFee}
              onChange={event => onDeliveryFeeChange(Number(event.target.value) || 0)}
              inputMode="decimal"
              className="w-20 min-h-[44px] px-2 rounded-lg bg-surface-container-lowest border border-surface-container-highest/60 font-mono text-right"
            />
          )}
        </div>
      )}
      {showDiscount && (!editingDiscount ? (
        <button
          type="button"
          data-testid="pos-cart-discount"
          onClick={() => {
            setDiscountDraft(saleDiscountInput);
            setEditingDiscount(true);
          }}
          className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-surface-container text-[11px] font-bold text-on-surface-variant"
        >
          <Tag className="h-3.5 w-3.5" /> Remise
          {saleDiscountInput ? ` (${saleDiscountInput} DT)` : ''}
        </button>
      ) : (
        <div className="flex items-center gap-2">
          <input
            aria-label="Remise globale"
            placeholder="Remise (DT)"
            value={discountDraft}
            onChange={event => setDiscountDraft(event.target.value)}
            inputMode="decimal"
            autoFocus
            className="min-w-0 flex-1 min-h-[44px] px-2 rounded-lg bg-surface-container-lowest border border-surface-container-highest/60 font-mono"
          />
          <button
            type="button"
            onClick={applyDiscount}
            className="min-h-[44px] shrink-0 rounded-lg bg-primary-container px-3 text-xs font-bold text-on-primary-container"
          >
            Valider
          </button>
        </div>
      ))}
      {showDiscount && onOpenLoyalty && (
        <button
          type="button"
          data-testid="pos-cart-loyalty"
          onClick={onOpenLoyalty}
          className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-surface-container text-[11px] font-bold text-on-surface-variant"
        >
          <Coins className="h-3.5 w-3.5" />
          Points : {loyaltyPoints || 0}
          {(loyaltyValue || 0) > 0 ? ` · −${formatMoney(loyaltyValue || 0)}` : ''}
        </button>
      )}
      {showDiscount && onOpenCoupon && (
        <button
          type="button"
          data-testid="pos-cart-coupon"
          onClick={onOpenCoupon}
          className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-surface-container text-[11px] font-bold text-on-surface-variant"
        >
          <BadgePercent className="h-3.5 w-3.5" />
          {coupon ? `Code ${coupon.code} · −${formatMoney(coupon.discount)}` : 'Code promo'}
        </button>
      )}
      {priceApprovalEnabled && cart.some(line => line.overridden || line.discount_amount > 0) && (
        <p className="text-[10px] text-warning">Une remise ou un prix modifié peut demander l’approbation d’un responsable ou d’un administrateur.</p>
      )}
    </>
  );
};

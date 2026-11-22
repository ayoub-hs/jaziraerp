import React from 'react';
import { Box, MoreHorizontal, Trash2 } from 'lucide-react';
import type { CartItem, Customer, PackSize, Product } from '../../types/index.js';
import { calculateContainersNeeded, getProductPackPrice } from '../../utils/cart.js';
import { formatMoney } from '../../utils/formatters.js';
import { BufferedNumberInput } from '../shared/BufferedNumberInput.js';
import { NumericInput } from '../shared/NumericInput.js';

interface MobileCartLineProps {
  item: CartItem;
  products: Product[];
  customer: Customer | null;
  optionsOpen: boolean;
  onToggleOptions: () => void;
  onUpdateQuantity: (cartItemId: string, quantity: number) => void;
  onRemove: (cartItemId: string) => void;
  onUpdateUnitPrice: (cartItemId: string, price: number) => void;
  onUpdateItemDiscount: (cartItemId: string, amount: number) => void;
  onToggleContainerLoan: (cartItemId: string) => void;
  onChangePack: (cartItemId: string, packSize: PackSize | null) => void;
}

/** One touch-friendly cart row in the mobile bottom sheet. */
export const MobileCartLine: React.FC<MobileCartLineProps> = ({
  item,
  products,
  customer,
  optionsOpen,
  onToggleOptions,
  onUpdateQuantity,
  onRemove,
  onUpdateUnitPrice,
  onUpdateItemDiscount,
  onToggleContainerLoan,
  onChangePack
}) => {
  const product = item.product_id ? products.find(p => p.id === item.product_id) : undefined;
  const totalUnitsOrdered = item.quantity * (item.pack_multiplier || 1);

  return (
    <div className="cart-row py-1.5 space-y-1">
      {/* Line 1: Name + inline size/pack/loan/discount badges */}
      <div className="flex items-start justify-between gap-1.5">
        <h4 className="text-pos-name font-bold text-on-surface line-clamp-2 leading-snug flex-1" title={item.name}>
          {item.name}
          {item.size_label && (
            <span className="inline-block text-pos-badge font-bold bg-surface-container-high text-on-surface-variant px-1.5 py-0.5 rounded ml-1.5 align-middle shrink-0 border border-surface-container-highest/60">
              {item.size_label}
            </span>
          )}
          {item.pack_multiplier > 1 && (
            <span className="inline-block text-pos-badge font-bold bg-secondary/15 text-secondary border border-secondary/30 px-1.5 py-0.5 rounded ml-1.5 align-middle shrink-0">
              {item.pack_label || `x${item.pack_multiplier}`}
            </span>
          )}
          {item.container_type_id && item.loan_container && (
            <span className="inline-block text-pos-badge font-bold bg-tertiary/15 text-tertiary border border-tertiary/30 px-1.5 py-0.5 rounded ml-1.5 align-middle shrink-0" title="Consigne prêtée">
              Consigne
            </span>
          )}
          {(item.discount_amount || 0) > 0 && (
            <span className="inline-block text-pos-badge font-bold bg-error-container/20 text-[#ffb4ab] border border-error/30 px-1.5 py-0.5 rounded font-mono ml-1.5 align-middle shrink-0" title={`Remise: -${formatMoney(item.discount_amount)}`}>
              -{formatMoney(item.discount_amount)}
            </span>
          )}
        </h4>
        {product && product.stock_quantity <= 0 && (
          <span className="text-pos-badge font-bold text-error bg-error-container/20 border border-error/30 px-1.5 py-0.5 rounded shrink-0" title="Rupture de stock en magasin">
            Rupture
          </span>
        )}
        {product && product.stock_quantity > 0 && totalUnitsOrdered > product.stock_quantity && (
          <span className="text-pos-badge font-bold text-tertiary bg-tertiary/15 border border-tertiary/30 px-1.5 py-0.5 rounded shrink-0" title="Quantité supérieure au stock disponible">
            Dispo: {product.stock_quantity}
          </span>
        )}
      </div>

      {/* Line 2: Stepper, unit price, line total, options "...", delete */}
      <div className="flex items-center justify-between gap-2">
        {/* Stepper with min 44x44 targets */}
        <div className="flex items-center border border-surface-container-highest rounded-xl overflow-hidden bg-surface-container-lowest shrink-0">
          <button
            type="button"
            onClick={() => onUpdateQuantity(item.cart_item_id, Math.max(0, item.quantity - 1))}
            className="min-w-[44px] min-h-[44px] w-11 h-11 flex items-center justify-center hover:bg-surface-container-high text-on-surface font-bold text-lg select-none transition-colors"
          >
            -
          </button>
          <BufferedNumberInput
            step="0.001"
            min={0.001}
            disallowZero={true}
            value={item.quantity}
            onCommit={val => onUpdateQuantity(item.cart_item_id, val)}
            title="Modifier la quantité"
            className="w-12 qty-input text-center text-pos-qty font-bold font-mono bg-surface-container-low border-x border-surface-container-highest min-h-[44px] py-1 text-on-surface focus:outline-none"
          />
          <button
            type="button"
            onClick={() => onUpdateQuantity(item.cart_item_id, item.quantity + 1)}
            className="min-w-[44px] min-h-[44px] w-11 h-11 flex items-center justify-center hover:bg-surface-container-high text-on-surface font-bold text-lg select-none transition-colors"
          >
            +
          </button>
        </div>

        {/* Unit price & line total (both 16px mono) */}
        <div className="flex flex-col items-end min-w-[65px] shrink-0 leading-tight">
          {(item.discount_amount || 0) > 0 && (
            <span className="text-pos-badge line-through text-on-surface-variant font-mono">
              {formatMoney(item.unit_price * item.quantity)}
            </span>
          )}
          <span className="cart-line-total text-pos-price font-bold text-primary font-mono">
            {formatMoney(Math.max(0, (item.unit_price * item.quantity) - (item.discount_amount || 0)))}
          </span>
          <span className="cart-unit-price text-pos-price font-medium text-on-surface-variant font-mono" title="Prix unitaire">
            {formatMoney(item.unit_price)}
          </span>
        </div>

        {/* Action buttons: Options "..." and Delete (Trash2) */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onToggleOptions}
            className={`min-w-[44px] min-h-[44px] w-11 h-11 flex items-center justify-center rounded-xl border transition-colors ${
              optionsOpen
                ? 'bg-surface-container-highest text-on-surface border-surface-container-highest'
                : 'text-on-surface-variant hover:text-on-surface bg-surface-container-high hover:bg-surface-container-highest border-surface-container-highest/60'
            }`}
            title="Options article (consigne, remise, prix unitaire)"
          >
            <MoreHorizontal className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => onRemove(item.cart_item_id)}
            className="min-w-[44px] min-h-[44px] w-11 h-11 flex items-center justify-center text-on-surface-variant/60 hover:text-error rounded-xl hover:bg-error-container/20 transition-colors"
            title="Supprimer la ligne"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Expanded Options Menu (behind "...") */}
      {optionsOpen && (
        <div className="mt-1 p-2.5 bg-surface-container-low rounded-xl border border-surface-container-highest/60 space-y-2 text-xs text-on-surface">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            {item.container_type_id && (
              <button
                type="button"
                onClick={() => onToggleContainerLoan(item.cart_item_id)}
                className={`min-h-[44px] px-3 py-1.5 rounded-xl flex items-center gap-1.5 transition-colors border text-xs font-bold ${
                  item.loan_container
                    ? 'bg-tertiary/20 text-tertiary border-tertiary/40 shadow-xs'
                    : 'bg-surface-container-high text-on-surface border-surface-container-highest hover:bg-surface-container-highest'
                }`}
                title={item.loan_container ? 'Consigne prêtée (enregistrée au compte client)' : 'Emballage client (pas de prêt consigne)'}
              >
                <Box className="w-4 h-4 text-tertiary" />
                <span>
                  {item.loan_container
                    ? `Prêt consigne (${calculateContainersNeeded(item.quantity, item.pack_multiplier, item.size_label, item.container_capacity_liters, item.name)} pcs)`
                    : 'Emballage client'}
                </span>
              </button>
            )}

            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold text-on-surface-variant">Remise (DT):</span>
              <NumericInput
                step="0.1"
                min={0}
                hideZero
                value={item.discount_amount || 0}
                onValueChange={n => onUpdateItemDiscount(item.cart_item_id, n)}
                placeholder="0.000"
                className="w-20 px-2 py-1 text-xs font-mono font-bold border border-surface-container-highest rounded-lg focus:outline-none focus:border-primary bg-surface-container-lowest text-on-surface"
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-surface-container-highest/60 flex-wrap">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold text-on-surface-variant">P.U (DT):</span>
              <BufferedNumberInput
                step="0.001"
                min={0}
                displayDecimals={3}
                value={item.unit_price}
                onCommit={val => onUpdateUnitPrice(item.cart_item_id, val)}
                className="w-24 px-2 py-1 text-xs font-mono font-bold text-primary bg-surface-container-lowest border border-surface-container-highest rounded-lg focus:border-primary focus:outline-none"
                title="Modifier le prix unitaire"
              />
            </div>

            {product?.pack_sizes && product.pack_sizes.length > 0 && (
              <select
                value={item.selected_pack_size_id || 'base'}
                onChange={e => {
                  const selectedId = e.target.value;
                  if (selectedId === 'base') {
                    onChangePack(item.cart_item_id, null);
                  } else {
                    const packSize = product.pack_sizes?.find(s => s.id === selectedId) || null;
                    if (packSize) onChangePack(item.cart_item_id, packSize);
                  }
                }}
                className="text-xs font-bold text-secondary bg-secondary/15 border border-secondary/30 rounded-lg px-2 py-1 outline-none cursor-pointer"
              >
                <option value="base" className="bg-surface-container text-on-surface">Unité (1 pc)</option>
                {product.pack_sizes.map(packSize => (
                  <option key={packSize.id} value={packSize.id} className="bg-surface-container text-on-surface">
                    {packSize.pack_label || `Pack x${packSize.multiplier}`}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

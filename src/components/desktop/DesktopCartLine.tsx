import React, { useEffect, useState } from 'react';
import { Trash2, Box } from 'lucide-react';
import type { CartItem, Customer, PackSize, Product } from '../../types/index.js';
import { formatMoney, sanitizeNumericInput } from '../../utils/formatters.js';
import { calculateContainersNeeded, getPriceSourceLabel } from '../../utils/cart.js';
import { BufferedNumberInput } from '../shared/BufferedNumberInput.js';

const ItemDiscountInput: React.FC<{
  currentDiscount: number;
  onUpdate: (amount: number) => void;
}> = ({ currentDiscount, onUpdate }) => {
  const [val, setVal] = useState<string>(currentDiscount > 0 ? String(currentDiscount) : '');

  useEffect(() => {
    setVal(currentDiscount > 0 ? String(currentDiscount) : '');
  }, [currentDiscount]);

  return (
    <input
      type="number"
      step="0.001"
      min="0"
      value={val}
      onFocus={e => e.target.select()}
      onChange={e => {
        const sanitized = sanitizeNumericInput(e.target.value);
        setVal(sanitized);
        onUpdate(Math.max(0, parseFloat(sanitized) || 0));
      }}
      placeholder="0.000"
      className="w-16 px-1.5 py-0.5 text-xs font-mono font-bold border border-surface-container-highest rounded focus:outline-none focus:border-primary bg-surface-container text-on-surface"
    />
  );
};

interface DesktopCartLineProps {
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

export const DesktopCartLine: React.FC<DesktopCartLineProps> = ({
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
    <div className="cart-row p-2.5 rounded-xl bg-surface-container border border-surface-container-high/60 hover:border-surface-container-highest transition-colors space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex-1 min-w-0 flex items-center gap-1.5">
          <h4 className="text-pos-name font-bold text-on-surface line-clamp-2 leading-snug" title={item.name}>
            {item.name}
          </h4>
          {item.size_label && (
            <span className="text-pos-badge font-bold bg-surface-container-high text-on-surface-variant px-1.5 py-0.5 rounded border border-surface-container-highest shrink-0">
              {item.size_label}
            </span>
          )}
          {product && product.stock_quantity <= 0 && (
            <span className="text-pos-badge font-bold text-error bg-error-container/30 border border-error/40 px-1.5 py-0.5 rounded shrink-0" title="Rupture de stock en magasin">
              Rupture
            </span>
          )}
          {product && product.stock_quantity > 0 && totalUnitsOrdered > product.stock_quantity && (
            <span className="text-pos-badge font-bold text-tertiary bg-tertiary-container/30 border border-tertiary/40 px-1.5 py-0.5 rounded shrink-0" title="Quantité supérieure au stock disponible">
              Dispo: {product.stock_quantity}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center border border-surface-container-highest rounded-lg overflow-hidden bg-surface-container-lowest">
            <button
              type="button"
              onClick={() => onUpdateQuantity(item.cart_item_id, Math.max(0, item.quantity - 1))}
              className="min-w-[30px] min-h-[30px] flex items-center justify-center hover:bg-surface-container-high text-on-surface font-bold text-xs transition-colors"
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
              className="w-16 qty-input text-center text-pos-qty font-bold font-mono bg-surface-container-lowest text-on-surface border-x border-surface-container-highest py-1 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => onUpdateQuantity(item.cart_item_id, item.quantity + 1)}
              className="min-w-[30px] min-h-[30px] flex items-center justify-center hover:bg-surface-container-high text-on-surface font-bold text-xs transition-colors"
            >
              +
            </button>
          </div>

          <div className="text-right flex items-center gap-1.5">
            <div className="flex flex-col items-end min-w-[65px]">
              {(item.discount_amount || 0) > 0 && (
                <span className="text-pos-badge line-through text-on-surface-variant font-mono">
                  {formatMoney(item.unit_price * item.quantity)}
                </span>
              )}
              <span className="font-headline font-bold text-sm text-on-surface font-mono tabular-nums">
                {formatMoney(Math.max(0, (item.unit_price * item.quantity) - (item.discount_amount || 0)))}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onRemove(item.cart_item_id)}
              className="text-on-surface-variant hover:text-error min-w-[30px] min-h-[30px] flex items-center justify-center p-1 rounded-lg hover:bg-surface-container-high transition-colors"
              title="Supprimer la ligne"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 flex-wrap text-xs">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-pos-badge font-semibold text-on-surface-variant">P.U:</span>
          <BufferedNumberInput
            step="0.001"
            min={0}
            displayDecimals={3}
            value={item.unit_price}
            onCommit={val => onUpdateUnitPrice(item.cart_item_id, val)}
            className="w-24 px-1.5 py-0.5 text-pos-price font-mono font-bold text-primary bg-surface-container-lowest border border-surface-container-highest rounded focus:border-primary focus:outline-none"
            title="Modifier le prix unitaire"
          />
          <span className="text-pos-badge font-mono text-on-surface-variant">DT</span>
          <span
            className={`text-pos-badge font-bold px-1.5 py-0.5 rounded border ${
              item.price_overridden
                ? 'bg-tertiary-container/30 text-tertiary border-tertiary/40'
                : customer?.type === 'RESELLER'
                ? 'bg-secondary-container/30 text-secondary border-secondary/40'
                : customer?.type === 'WHOLESALE'
                ? 'bg-primary-container/20 text-primary border-primary/40'
                : 'bg-surface-container-high text-on-surface-variant border-surface-container-highest'
            }`}
            title={`Tarification : ${getPriceSourceLabel(item, customer)}`}
          >
            {getPriceSourceLabel(item, customer)}
          </span>
          {product?.pack_sizes && product.pack_sizes.length > 0 ? (
            <select
              value={item.selected_pack_size_id || 'base'}
              onChange={e => {
                const selectedId = e.target.value;
                const packSize = selectedId === 'base'
                  ? null
                  : product.pack_sizes?.find(s => s.id === selectedId) || null;
                onChangePack(item.cart_item_id, packSize);
              }}
              className="text-pos-badge font-bold text-secondary bg-surface-container-lowest border border-surface-container-highest rounded px-1.5 py-0.5 outline-none cursor-pointer"
            >
              <option value="base" className="bg-surface-container text-on-surface">Unité (1 pc)</option>
              {product.pack_sizes.map(ps => (
                <option key={ps.id} value={ps.id} className="bg-surface-container text-on-surface">
                  {ps.pack_label || `Pack x${ps.multiplier}`}
                </option>
              ))}
            </select>
          ) : item.pack_multiplier > 1 ? (
            <span className="text-pos-badge text-secondary font-bold">{item.pack_label || `x${item.pack_multiplier} pcs`}</span>
          ) : null}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {item.container_type_id && item.loan_container && (
            <span className="text-pos-badge font-bold px-1.5 py-0.5 rounded bg-tertiary-container/30 text-tertiary border border-tertiary/40" title="Consigne prêtée">
              Consigne
            </span>
          )}
          {(item.discount_amount || 0) > 0 && (
            <span className="text-pos-badge font-bold px-1.5 py-0.5 rounded bg-error-container/30 text-error border border-error/40 font-mono" title={`Remise: -${formatMoney(item.discount_amount)}`}>
              -{formatMoney(item.discount_amount)}
            </span>
          )}
          <button
            type="button"
            onClick={onToggleOptions}
            className={`text-pos-badge font-bold px-2 py-0.5 min-h-[28px] min-w-[32px] flex items-center justify-center rounded transition-colors border ${
              optionsOpen
                ? 'bg-primary-container text-on-primary-container border-primary'
                : 'text-on-surface-variant hover:text-on-surface bg-surface-container-high hover:bg-surface-bright border-surface-container-highest'
            }`}
            title="Options article (consigne, remise)"
          >
            ...
          </button>
        </div>
      </div>

      {optionsOpen && (
        <div className="mt-1 flex items-center justify-between gap-2 bg-surface-container-lowest p-2 rounded-lg border border-surface-container-highest text-xs">
          <div className="flex items-center gap-2 flex-wrap">
            {item.container_type_id && (
              <button
                type="button"
                onClick={() => onToggleContainerLoan(item.cart_item_id)}
                className={`text-pos-badge font-bold px-2 py-0.5 rounded-full flex items-center gap-1 transition-colors border ${
                  item.loan_container
                    ? 'bg-tertiary-container/40 text-tertiary border-tertiary'
                    : 'bg-surface-container text-on-surface-variant border-surface-container-highest hover:text-on-surface'
                }`}
                title={item.loan_container ? 'Consigne prêtée (au compte client)' : 'Emballage client (pas de consigne prêtée)'}
              >
                <Box className="w-3 h-3 text-tertiary" />
                <span>
                  {item.loan_container
                    ? `Prêt consigne (${calculateContainersNeeded(item.quantity, item.pack_multiplier, item.size_label, item.container_capacity_liters, item.name)} pcs)`
                    : 'Emballage client'}
                </span>
              </button>
            )}
            <div className="flex items-center gap-1">
              <span className="text-pos-badge font-bold text-on-surface-variant">Remise (DT):</span>
              <ItemDiscountInput
                currentDiscount={item.discount_amount || 0}
                onUpdate={amount => onUpdateItemDiscount(item.cart_item_id, amount)}
              />
            </div>
          </div>
          <button
            type="button"
            onClick={onToggleOptions}
            className="text-pos-badge font-bold text-on-surface-variant hover:text-on-surface bg-surface-container border border-surface-container-highest px-2 py-0.5 rounded"
          >
            OK
          </button>
        </div>
      )}
    </div>
  );
};

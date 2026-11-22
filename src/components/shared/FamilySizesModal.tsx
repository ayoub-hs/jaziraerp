import React from 'react';
import { X, Layers, AlertTriangle, Plus } from 'lucide-react';
import type { Product, Customer, PackSize } from '../../types/index.js';
import { getProductPriceForCustomer, getProductPackPrice } from '../../utils/cart.js';
import { formatMoney } from '../../utils/formatters.js';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';

interface FamilySizesModalProps {
  isOpen: boolean;
  onClose: () => void;
  familyName: string;
  products: Product[];
  customer: Customer | null;
  onSelectProduct: (product: Product, packMultiplier?: number, packLabel?: string, packSize?: PackSize | null) => void;
}

export const FamilySizesModal: React.FC<FamilySizesModalProps> = ({
  isOpen,
  onClose,
  familyName,
  products,
  customer,
  onSelectProduct
}) => {
  useModalScanPause(isOpen);

  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-background/80 backdrop-blur-md flex items-center justify-center p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-150">
      <div className="bg-surface-container rounded-2xl shadow-xl max-w-md w-full max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] overflow-hidden border border-surface-container-highest/60 flex flex-col text-on-surface">
        <div className="shrink-0 bg-surface-container-low text-on-surface px-5 py-4 flex items-center justify-between border-b border-surface-container-highest/60">
          <div className="flex items-center gap-2">
            <Layers className="w-5 h-5 text-primary" />
            <h2 className="text-base font-headline font-bold text-on-surface">Choisir le format — {familyName}</h2>
          </div>
          <button
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center text-on-surface hover:text-on-surface rounded-xl hover:bg-surface-container-high transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 divide-y divide-surface-container-highest/40 overflow-y-auto flex-1 min-h-0 space-y-2">
          {products.map((product, idx) => {
            const effectivePrice = getProductPriceForCustomer(product, customer);
            const isLowStock = product.stock_quantity <= product.low_stock_threshold;
            const isRecommended = idx === 0 && !isLowStock;
            return (
              <div key={product.id} className="pt-3 pb-2 px-1 space-y-2">
                <div
                  onClick={() => {
                    onSelectProduct(product, 1, undefined, null);
                    onClose();
                  }}
                  className={`p-3 flex items-center justify-between hover:bg-surface-container-high/80 rounded-xl cursor-pointer transition-colors border ${
                    isRecommended
                      ? 'border-primary/40 bg-primary/5 shadow-xs'
                      : 'border-surface-container-highest/50 bg-surface-container-high/20'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="font-bold text-sm text-on-surface flex items-center gap-2 flex-wrap">
                      <span>{product.size_label || product.name}</span>
                      <span className="text-pos-badge text-on-surface-variant bg-surface-container-high border border-surface-container-highest px-1.5 py-0.5 rounded font-medium">1 pc</span>
                      {isRecommended && (
                        <span className="text-pos-badge bg-primary/20 text-primary border border-primary/30 px-2 py-0.5 rounded-full font-bold">
                          ★ Recommandé
                        </span>
                      )}
                      {isLowStock && (
                        <span className="text-pos-badge bg-tertiary/15 text-tertiary border border-tertiary/30 px-1.5 py-0.5 rounded font-semibold flex items-center gap-1">
                          <AlertTriangle className="w-3 h-3" />
                          Stock: {product.stock_quantity}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-on-surface-variant font-mono">
                      {product.barcode || 'Sans code-barres'}
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="text-right">
                      <div className="font-bold text-primary font-mono text-sm">
                        {formatMoney(effectivePrice)}
                      </div>
                      {customer && customer.type !== 'RETAIL' && (
                        <div className="text-pos-badge text-on-surface-variant/60 line-through font-mono">
                          {formatMoney(product.retail_price)}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectProduct(product, 1, undefined, null);
                        onClose();
                      }}
                      className="min-h-[44px] px-3.5 py-2 bg-primary hover:bg-primary-hover text-on-primary font-bold text-xs rounded-xl flex items-center gap-1.5 shadow-sm transition-transform active:scale-95 cursor-pointer"
                      title="Ajouter au panier"
                    >
                      <Plus className="w-4 h-4 stroke-[2.5]" />
                      <span>Ajouter</span>
                    </button>
                  </div>
                </div>

                {/* Pack sizes for this SKU if configured */}
                {product.pack_sizes && product.pack_sizes.length > 0 && (
                  <div className="pl-3 pr-1 flex flex-wrap gap-2 pt-1">
                    {product.pack_sizes.map(ps => {
                      const packPrice = getProductPackPrice(product, customer, ps, ps.multiplier);
                      return (
                        <button
                          key={ps.id}
                          type="button"
                          onClick={() => {
                            onSelectProduct(product, ps.multiplier, ps.pack_label, ps);
                            onClose();
                          }}
                          className="min-h-[44px] flex items-center gap-2 px-3 py-1.5 text-xs bg-secondary/15 hover:bg-secondary/25 text-on-surface border border-secondary/30 rounded-xl font-medium transition-colors cursor-pointer"
                          title={`Ajouter ${ps.pack_label || `pack x${ps.multiplier}`}`}
                        >
                          <Plus className="w-3.5 h-3.5 text-secondary" />
                          <span className="font-bold">{ps.pack_label || `Pack x${ps.multiplier}`}</span>
                          <span className="font-mono text-secondary font-bold">{formatMoney(packPrice)}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="shrink-0 px-5 py-3 bg-surface-container-low border-t border-surface-container-highest/60 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-5 py-2 bg-surface-container-high hover:bg-surface-bright text-on-surface border border-surface-container-highest/60 font-bold rounded-xl text-xs transition-colors"
          >
            Fermer
          </button>
        </div>
      </div>
    </div>
  );
};

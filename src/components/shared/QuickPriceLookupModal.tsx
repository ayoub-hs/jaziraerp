import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Search,
  X,
  Package,
  Barcode as BarcodeIcon,
  AlertTriangle,
  CheckCircle2,
  Tag,
  ArrowRight,
  Layers,
  Plus,
  HelpCircle,
  Building2,
  UserCheck
} from 'lucide-react';
import type { Product, ProductFamily, Customer, PackSize } from '../../types/index.js';
import { formatMoney, roundMoney } from '../../utils/formatters.js';
import { getProductPriceForCustomer, getProductPackPrice } from '../../utils/cart.js';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { isModuleEnabled } from '../../services/modules.js';

export interface QuickPriceLookupModalProps {
  isOpen: boolean;
  onClose: () => void;
  products: Product[];
  families?: ProductFamily[];
  customer?: Customer | null;
  onAddToCart?: (
    product: Product,
    packMultiplier?: number,
    packLabel?: string,
    packSize?: PackSize | null
  ) => void;
}

export const QuickPriceLookupModal: React.FC<QuickPriceLookupModalProps> = ({
  isOpen,
  onClose,
  products,
  families = [],
  customer = null,
  onAddToCart
}) => {
  // Pause keyboard wedge scanner while lookup modal is open so scans don't add to cart behind it
  useModalScanPause(isOpen);

  // Hardware back button support
  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  const [searchQuery, setSearchQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const resellerEnabled = isModuleEnabled('reseller');

  // Esc key listener
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  // Auto-focus input on open and reset query
  useEffect(() => {
    if (isOpen) {
      inputRef.current?.focus();
      inputRef.current?.select();
    } else {
      setSearchQuery('');
    }
  }, [isOpen]);

  // Filter products by name, barcode, family, category, or pack barcodes
  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      return products.slice(0, 30);
    }

    return products
      .map(product => {
        const matchesMainBarcode = product.barcode?.toLowerCase() === q;
        const matchesPackBarcode = product.pack_sizes?.some(
          ps => ps.barcode?.toLowerCase() === q
        );
        const nameMatches = product.name.toLowerCase().includes(q);
        const sizeMatches = product.size_label?.toLowerCase().includes(q);
        const catMatches = product.category?.toLowerCase().includes(q);
        const barcodeIncludes = product.barcode?.toLowerCase().includes(q);
        const packBarcodeIncludes = product.pack_sizes?.some(
          ps => ps.barcode?.toLowerCase().includes(q) || ps.pack_label.toLowerCase().includes(q)
        );

        let score = 0;
        if (matchesMainBarcode || matchesPackBarcode) score = 100;
        else if (barcodeIncludes || packBarcodeIncludes) score = 50;
        else if (nameMatches) score = 30;
        else if (sizeMatches) score = 20;
        else if (catMatches) score = 10;

        return { product, score };
      })
      .filter(item => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .map(item => item.product);
  }, [products, searchQuery]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-background/80 backdrop-blur-md p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-150">
      <div className="my-auto bg-surface-container rounded-2xl shadow-2xl max-w-4xl w-full max-h-[calc(100dvh-1rem)] flex flex-col overflow-hidden border border-surface-container-highest/60 text-on-surface">
        {/* Modal Header */}
        <div className="bg-surface-container-low text-on-surface px-5 py-3.5 flex items-center justify-between shrink-0 border-b border-surface-container-highest/60">
          <div className="flex items-center gap-2.5">
            <div className="p-1.5 bg-primary/15 text-primary rounded-lg border border-primary/20">
              <HelpCircle className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-headline font-bold text-on-surface">Vérification Prix & Stock</h2>
                <span className="text-xs bg-surface-container-high text-on-surface-variant px-2 py-0.5 rounded font-mono border border-surface-container-highest">
                  F3 / Ctrl+L / Esc
                </span>
              </div>
              <p className="text-xs text-on-surface-variant">
                Consultez instantanément les prix détaillés, remises et stocks sans modifier le panier en cours.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center text-on-surface hover:text-on-surface rounded-xl hover:bg-surface-container-high transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Search Bar & Customer Context Indicator */}
        <div className="p-4 bg-surface-container-low border-b border-surface-container-highest/60 space-y-3 shrink-0">
          <div className="relative">
            <Search className="w-5 h-5 text-on-surface-variant/70 absolute left-3.5 top-3" />
            <input
              ref={inputRef}
              autoFocus
              data-scanner-input="true"
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Scanner un code-barres ou saisir le nom/référence du produit... [Esc pour fermer]"
              className="w-full pl-11 pr-10 py-2.5 text-sm font-medium bg-surface-container-high border border-surface-container-highest text-on-surface placeholder:text-on-surface-variant/50 rounded-xl focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none transition-all"
            />
            {searchQuery && (
              <button
                onClick={() => {
                  setSearchQuery('');
                  inputRef.current?.focus();
                }}
                className="absolute right-3 top-3 text-on-surface-variant hover:text-on-surface p-0.5 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Customer Context Alert if customer is loaded */}
          {customer && (
            <div className="flex items-center justify-between text-xs bg-secondary/15 border border-secondary/30 text-on-surface px-3.5 py-2 rounded-xl">
              <div className="flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-secondary shrink-0" />
                <span>
                  <strong>Client en cours :</strong> {customer.name}{' '}
                  <span className="font-semibold text-secondary">
                    ({customer.type === 'RESELLER' ? `Revendeur -${customer.reseller_discount_percent}%` : customer.type === 'WHOLESALE' ? 'Grossiste' : 'Détail'})
                  </span>
                </span>
              </div>
              <span className="text-xs font-medium text-on-surface-variant hidden sm:inline">
                Les prix effectifs ci-dessous sont ajustés pour ce client
              </span>
            </div>
          )}
        </div>

        {/* Results List */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4 divide-y divide-surface-container-highest/40">
          {filteredProducts.length === 0 ? (
            <div className="py-16 text-center space-y-2">
              <Package className="w-12 h-12 text-on-surface-variant/40 mx-auto" />
              <p className="text-sm font-bold text-on-surface">Aucun produit trouvé</p>
              <p className="text-xs text-on-surface-variant">
                Vérifiez le code-barres ou modifiez les termes de recherche.
              </p>
            </div>
          ) : (
            filteredProducts.map(product => {
              const effectivePrice = getProductPriceForCustomer(product, customer);
              const isRupture = product.stock_quantity <= 0;
              const isLowStock = !isRupture && product.stock_quantity <= product.low_stock_threshold;
              
              // Standard reseller tiers for quick quotation
              const wholesaleBase = Number(product.wholesale_price) || 0;
              const resellerMinus5 = roundMoney(wholesaleBase * 0.95);
              const resellerMinus10 = roundMoney(wholesaleBase * 0.90);
              const resellerMinus15 = roundMoney(wholesaleBase * 0.85);

              return (
                <div key={product.id} className="pt-4 first:pt-0 space-y-3">
                  {/* Product Header */}
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-bold uppercase tracking-wider bg-surface-container-high text-on-surface-variant border border-surface-container-highest px-2 py-0.5 rounded">
                          {product.category || 'Général'}
                        </span>
                        {product.size_label && (
                          <span className="text-xs font-extrabold bg-secondary/15 text-secondary border border-secondary/30 px-2 py-0.5 rounded">
                            {product.size_label}
                          </span>
                        )}
                        {product.barcode && (
                          <span className="text-xs font-mono text-on-surface flex items-center gap-1 bg-surface-container-high border border-surface-container-highest px-2 py-0.5 rounded">
                            <BarcodeIcon className="w-3 h-3 text-on-surface-variant" />
                            {product.barcode}
                          </span>
                        )}
                      </div>
                      <h3 className="text-base font-headline font-bold text-on-surface mt-1">
                        {product.name}
                      </h3>
                    </div>

                    {/* Stock Status Badge */}
                    <div className="flex items-center gap-2 self-start">
                      <div
                        className={`px-3 py-1.5 rounded-xl border flex items-center gap-1.5 text-xs font-bold ${
                          isRupture
                            ? 'bg-error-container/20 border-error/30 text-error'
                            : isLowStock
                            ? 'bg-tertiary/15 border-tertiary/30 text-tertiary'
                            : 'bg-primary/15 border-primary/30 text-primary'
                        }`}
                      >
                        {isRupture ? (
                          <>
                            <AlertTriangle className="w-4 h-4 text-error" />
                            <span>Rupture de stock (0)</span>
                          </>
                        ) : isLowStock ? (
                          <>
                            <AlertTriangle className="w-4 h-4 text-tertiary" />
                            <span>Stock faible ({product.stock_quantity})</span>
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="w-4 h-4 text-primary" />
                            <span>En stock ({product.stock_quantity})</span>
                          </>
                        )}
                      </div>
                      <span className="text-xs text-on-surface-variant font-mono hidden sm:inline" title="Stock magasin / dépôt">
                        (Dépôt : {product.stock_quantity})
                      </span>
                    </div>
                  </div>

                  {/* Price Cards Grid */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {/* Retail Price */}
                    <div
                      className={`p-2.5 rounded-xl border transition-all ${
                        !customer || customer.type === 'RETAIL'
                          ? 'bg-primary/15 border-primary/40 ring-1 ring-primary/30'
                          : 'bg-surface-container-low border-surface-container-highest/60'
                      }`}
                    >
                      <div className="text-xs font-bold text-on-surface-variant uppercase">
                        Prix Détail (TTC)
                      </div>
                      <div className="text-2xl font-black text-primary font-mono mt-0.5">
                        {formatMoney(product.retail_price)}
                      </div>
                      {(!customer || customer.type === 'RETAIL') && (
                        <span className="text-xs font-semibold text-primary flex items-center gap-0.5 mt-0.5">
                          ✓ Tarif appliqué
                        </span>
                      )}
                    </div>

                    {/* Wholesale Price */}
                    <div
                      className={`p-2.5 rounded-xl border transition-all ${
                        customer?.type === 'WHOLESALE'
                          ? 'bg-secondary/15 border-secondary/40 ring-1 ring-secondary/30'
                          : 'bg-surface-container-low border-surface-container-highest/60'
                      }`}
                    >
                      <div className="text-xs font-bold text-on-surface-variant uppercase">
                        Prix Gros (TTC)
                      </div>
                      <div className="text-xl font-black text-secondary font-mono mt-0.5">
                        {formatMoney(product.wholesale_price)}
                      </div>
                      {customer?.type === 'WHOLESALE' && (
                        <span className="text-xs font-semibold text-secondary flex items-center gap-0.5 mt-0.5">
                          ✓ Tarif appliqué
                        </span>
                      )}
                    </div>

                    {/* Existing RESELLER customers always show the applied price; the module only gates new enrollment and marketing tiers. */}
                    {customer?.type === 'RESELLER' ? (
                      <div className="col-span-2 p-2.5 rounded-xl border bg-secondary/15 border-secondary/40 ring-1 ring-secondary/30">
                        <div className="flex items-center justify-between">
                          <div className="text-xs font-bold text-secondary uppercase">
                            Tarif Revendeur Client (-{customer.reseller_discount_percent}%)
                          </div>
                          <span className="text-xs font-bold text-secondary">
                            ✓ Appliqué
                          </span>
                        </div>
                        <div className="text-xl font-black text-on-surface font-mono mt-0.5">
                          {formatMoney(effectivePrice)}
                        </div>
                        <div className="text-xs text-on-surface-variant mt-0.5">
                          Calculé sur base gros {formatMoney(product.wholesale_price)}
                        </div>
                      </div>
                    ) : resellerEnabled ? (
                      /* Standard Reseller Tiers */
                      <div className="col-span-2 p-2.5 rounded-xl border bg-surface-container-low border-surface-container-highest/60">
                        <div className="text-xs font-bold text-on-surface-variant uppercase mb-1">
                          Barème Revendeurs (Gros remise)
                        </div>
                        <div className="grid grid-cols-3 gap-1.5 text-center">
                          <div className="bg-surface-container-high p-1 rounded-lg border border-surface-container-highest text-on-surface">
                            <span className="text-xs text-on-surface-variant block font-medium">-5%</span>
                            <span className="text-base font-bold text-on-surface font-mono">
                              {formatMoney(resellerMinus5)}
                            </span>
                          </div>
                          <div className="bg-surface-container-high p-1 rounded-lg border border-surface-container-highest text-on-surface">
                            <span className="text-xs text-on-surface-variant block font-medium">-10%</span>
                            <span className="text-base font-bold text-on-surface font-mono">
                              {formatMoney(resellerMinus10)}
                            </span>
                          </div>
                          <div className="bg-surface-container-high p-1 rounded-lg border border-surface-container-highest text-on-surface">
                            <span className="text-xs text-on-surface-variant block font-medium">-15%</span>
                            <span className="text-base font-bold text-on-surface font-mono">
                              {formatMoney(resellerMinus15)}
                            </span>
                          </div>
                        </div>
                      </div>
                    ) : null}
                  </div>

                  {/* Pack Sizes available */}
                  {product.pack_sizes && product.pack_sizes.length > 0 && (
                    <div className="bg-surface-container-low p-3 rounded-xl border border-surface-container-highest/60 space-y-2">
                      <div className="text-xs font-bold text-on-surface flex items-center gap-1.5">
                        <Layers className="w-3.5 h-3.5 text-secondary" />
                        <span>Conditionnements & Packs disponibles :</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                        {product.pack_sizes.map(ps => {
                          const packPrice = getProductPackPrice(product, customer, ps, ps.multiplier);
                          return (
                            <div
                              key={ps.id}
                              className="bg-surface-container-high p-2.5 rounded-lg border border-surface-container-highest flex items-center justify-between gap-2 shadow-sm text-on-surface"
                            >
                              <div>
                                <div className="font-bold text-xs text-on-surface">
                                  {ps.pack_label || `Pack ×${ps.multiplier}`}
                                </div>
                                <div className="text-xs font-mono text-primary font-bold">
                                  {formatMoney(packPrice)}
                                  {ps.price_override != null && (!customer || customer.type === 'RETAIL') && (
                                    <span className="ml-1 text-xs text-primary bg-primary/15 border border-primary/20 px-1 rounded font-sans">
                                      promo
                                    </span>
                                  )}
                                </div>
                                {ps.barcode && (
                                  <div className="text-xs font-mono text-on-surface-variant">
                                    {ps.barcode}
                                  </div>
                                )}
                              </div>
                              {onAddToCart && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onAddToCart(product, ps.multiplier, ps.pack_label, ps);
                                    onClose();
                                  }}
                                  className="px-2.5 py-1 text-xs bg-secondary hover:bg-secondary/90 text-on-secondary font-bold rounded-lg transition-colors shrink-0"
                                >
                                  Ajouter {ps.pack_label}
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Add Unit to Cart Action */}
                  {onAddToCart && (
                    <div className="flex justify-end pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          onAddToCart(product, 1, undefined, null);
                          onClose();
                        }}
                        className="min-h-[44px] flex items-center gap-1.5 bg-primary hover:bg-primary/90 text-on-primary font-headline font-bold px-4 py-2 rounded-xl text-xs sm:text-sm shadow-[0_0_20px_rgba(78,222,163,0.25)] transition-colors"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Ajouter au panier ({formatMoney(effectivePrice)})</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Modal Footer */}
        <div className="shrink-0 p-3 sm:p-4 bg-surface-container-low border-t border-surface-container-highest/60 flex items-center justify-between text-xs text-on-surface-variant">
          <div className="flex items-center gap-1">
            <span>Appuyez sur <kbd className="px-1.5 py-0.5 bg-surface-container-high border border-surface-container-highest rounded text-xs font-mono font-bold text-on-surface">Échap</kbd> pour revenir au panier</span>
          </div>
          <button
            onClick={onClose}
            className="min-h-[44px] px-5 py-2 bg-surface-container-high hover:bg-surface-bright text-on-surface border border-surface-container-highest/60 font-bold rounded-xl text-xs sm:text-sm transition-colors"
          >
            Fermer
          </button>
        </div>
      </div>
    </div>
  );
};

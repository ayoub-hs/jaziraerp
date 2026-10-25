import React, { useState, useEffect } from 'react';
import { X, BookOpen, Package, Plus, Check, Loader2, Info } from 'lucide-react';
import type { CartItem, ProductBundle, Product } from '../../types/index.js';
import { roundMoney, formatMoney } from '../../utils/formatters.js';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';

interface SchoolBundleModalProps {
  isOpen: boolean;
  onClose: () => void;
  products: Product[];
  onAddCartItems: (items: CartItem[]) => void;
}

export const SchoolBundleModal: React.FC<SchoolBundleModalProps> = ({
  isOpen,
  onClose,
  products,
  onAddCartItems
}) => {
  useModalScanPause(isOpen);

  const [bundles, setBundles] = useState<ProductBundle[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [selectedBundleId, setSelectedBundleId] = useState<string | null>(null);
  const [packQuantity, setPackQuantity] = useState<number>(1);
  const [error, setError] = useState<string | null>(null);

  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  useEffect(() => {
    if (!isOpen) return;

    let isMounted = true;
    setLoading(true);
    setError(null);

    fetch('/api/bundles?active=1')
      .then(res => {
        if (!res.ok) throw new Error('Impossible de charger les packs scolaires.');
        return res.json();
      })
      .then(data => {
        if (!isMounted) return;
        setBundles(data);
        if (data.length > 0) {
          setSelectedBundleId(data[0].id);
        }
        setLoading(false);
      })
      .catch(err => {
        if (!isMounted) return;
        setError(err.message || 'Erreur réseau');
        setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const selectedBundle = bundles.find(b => b.id === selectedBundleId);

  const handleAddToCart = () => {
    if (!selectedBundle || !selectedBundle.items || selectedBundle.items.length === 0) return;

    const itemsToAdd: CartItem[] = [];

    // Calculate ratio if bundle price differs from sum of retail prices
    const sumRetail = selectedBundle.calculated_total || selectedBundle.price;
    const priceRatio = sumRetail > 0 ? selectedBundle.price / sumRetail : 1;

    for (const item of selectedBundle.items) {
      // Find current product in loaded products if available
      const p = products.find(prod => prod.id === item.product_id);
      const unitRetail = p ? p.retail_price : (item.retail_price || 0);
      const effectiveUnitPrice = roundMoney(unitRetail * priceRatio);

      itemsToAdd.push({
        cart_item_id: 'bundle_' + item.product_id + '_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7),
        product_id: item.product_id,
        name: `${item.product_name || p?.name || 'Article'} (${selectedBundle.name})`,
        size_label: item.size_label || p?.size_label,
        barcode: item.barcode || p?.barcode,
        unit_price: effectiveUnitPrice,
        quantity: item.quantity * packQuantity,
        pack_multiplier: 1
      });
    }

    onAddCartItems(itemsToAdd);
    setPackQuantity(1);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-black/60 backdrop-blur-sm p-2 sm:p-4 overflow-y-auto">
      <div className="my-auto bg-white rounded-2xl shadow-2xl max-w-2xl w-full max-h-[calc(100dvh-1rem)] flex flex-col overflow-hidden border border-slate-200">
        {/* Header */}
        <div className="shrink-0 bg-slate-900 text-white px-5 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-amber-400" />
            <div>
              <h2 className="text-base font-bold">Packs & Listes Scolaires</h2>
              <p className="text-xs text-slate-400">Ajout automatique des fournitures en un clic</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center text-slate-300 hover:text-white rounded-lg hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-12 text-slate-500 gap-3">
              <Loader2 className="w-8 h-8 animate-spin text-amber-500" />
              <p className="text-sm font-semibold">Chargement des listes scolaires...</p>
            </div>
          ) : error ? (
            <div className="p-4 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl text-sm">
              {error}
            </div>
          ) : bundles.length === 0 ? (
            <div className="text-center py-10 text-slate-500 space-y-2">
              <Package className="w-12 h-12 mx-auto text-slate-300" />
              <p className="text-base font-bold text-slate-700">Aucun pack configuré</p>
              <p className="text-xs text-slate-400 max-w-sm mx-auto">
                Créez des listes scolaires ou des packs fournitures dans le backoffice pour les proposer ici.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Left Column: Bundles List */}
              <div className="space-y-2">
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Sélectionner un Pack
                </label>
                <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
                  {bundles.map((bundle) => {
                    const isSelected = bundle.id === selectedBundleId;
                    return (
                      <button
                        key={bundle.id}
                        type="button"
                        onClick={() => setSelectedBundleId(bundle.id)}
                        className={`w-full text-left p-3 rounded-xl border transition-all ${
                          isSelected
                            ? 'border-amber-500 bg-amber-50/70 shadow-sm ring-2 ring-amber-500/20'
                            : 'border-slate-200 hover:border-slate-300 bg-white'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="font-bold text-sm text-slate-800">{bundle.name}</div>
                          <div className="font-black text-amber-700 text-sm whitespace-nowrap">
                            {formatMoney(bundle.price)}
                          </div>
                        </div>
                        {bundle.description && (
                          <div className="text-xs text-slate-500 mt-1 line-clamp-2">
                            {bundle.description}
                          </div>
                        )}
                        <div className="text-[11px] font-semibold text-slate-400 mt-1.5 flex items-center gap-1">
                          <Package className="w-3 h-3" />
                          <span>{bundle.items?.length || 0} articles inclus</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Right Column: Pack Detail & Items Breakdown */}
              {selectedBundle ? (
                <div className="bg-slate-50 rounded-xl p-4 border border-slate-200 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between pb-2 border-b border-slate-200 mb-3">
                      <div>
                        <h3 className="font-bold text-slate-800 text-sm">{selectedBundle.name}</h3>
                        <div className="text-xs text-slate-500">Contenu détaillé du pack</div>
                      </div>
                      <div className="text-right">
                        <div className="text-lg font-black text-slate-900">
                          {formatMoney(selectedBundle.price * packQuantity)}
                        </div>
                        {packQuantity > 1 && (
                          <div className="text-[11px] text-slate-500">
                            {packQuantity} × {formatMoney(selectedBundle.price)}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Items List */}
                    <div className="space-y-1.5 max-h-[220px] overflow-y-auto pr-1">
                      {selectedBundle.items.map((it) => (
                        <div
                          key={it.id}
                          className="flex items-center justify-between text-xs p-2 bg-white rounded-lg border border-slate-200/80"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-black text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded text-[11px] shrink-0">
                              {it.quantity * packQuantity}x
                            </span>
                            <span className="truncate text-slate-700 font-medium">
                              {it.product_name}
                            </span>
                          </div>
                          <span className="text-slate-500 text-[11px] shrink-0 pl-2">
                            {formatMoney(roundMoney((it.retail_price || 0) * it.quantity * packQuantity))}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Pack Quantity Selector */}
                  <div className="pt-4 border-t border-slate-200 mt-4">
                    <div className="flex items-center justify-between mb-3">
                      <span className="text-xs font-bold text-slate-700">Nombre de packs</span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setPackQuantity(q => Math.max(1, q - 1))}
                          className="w-8 h-8 rounded-lg bg-white border border-slate-300 font-bold text-slate-700 hover:bg-slate-100 flex items-center justify-center active:scale-95 transition-transform"
                        >
                          -
                        </button>
                        <span className="w-8 text-center font-black text-slate-800 text-sm">
                          {packQuantity}
                        </span>
                        <button
                          type="button"
                          onClick={() => setPackQuantity(q => q + 1)}
                          className="w-8 h-8 rounded-lg bg-white border border-slate-300 font-bold text-slate-700 hover:bg-slate-100 flex items-center justify-center active:scale-95 transition-transform"
                        >
                          +
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-center text-xs text-slate-400 p-8 border border-dashed rounded-xl">
                  Sélectionnez un pack à gauche pour voir son contenu
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="shrink-0 p-4 bg-slate-50 border-t border-slate-200 flex items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 min-h-[48px] px-4 py-2 border border-slate-300 text-slate-700 font-bold rounded-xl hover:bg-slate-100 transition-colors"
          >
            Fermer
          </button>
          <button
            type="button"
            disabled={!selectedBundle || loading}
            onClick={handleAddToCart}
            className="flex-2 min-h-[48px] px-6 py-2 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-bold rounded-xl shadow-lg shadow-amber-600/20 active:scale-[0.98] transition-all flex items-center justify-center gap-2"
          >
            <Plus className="w-5 h-5" />
            <span>
              Ajouter {packQuantity > 1 ? `${packQuantity} Packs` : 'le Pack'} au Panier
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};

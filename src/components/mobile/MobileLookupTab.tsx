import React from 'react';
import { AlertCircle, Camera, Plus, Search } from 'lucide-react';
import type { Product } from '../../types/index.js';
import { formatMoney } from '../../utils/formatters.js';

interface MobileLookupTabProps {
  lookupQuery: string;
  onLookupSearch: (value: string) => void;
  onOpenCamera: () => void;
  lookupProduct: Product | null;
  lookupNotFound: boolean;
  onAddToCart: (product: Product) => void;
}

/** Mobile LOOKUP tab: scan or search a product without touching the cart. */
export const MobileLookupTab: React.FC<MobileLookupTabProps> = ({
  lookupQuery,
  onLookupSearch,
  onOpenCamera,
  lookupProduct,
  lookupNotFound,
  onAddToCart
}) => (
  <div className="flex-1 p-4 overflow-y-auto space-y-4">
    <div className="bg-surface-container p-4 rounded-2xl shadow-sm border border-surface-container-highest/60">
      <h2 className="text-sm font-bold text-on-surface mb-2">Vérification prix & rayon</h2>
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-on-surface-variant absolute left-3 top-3" />
          <input
            type="text"
            placeholder="Scanner ou saisir un nom..."
            value={lookupQuery}
            onChange={e => onLookupSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-2 text-sm border border-surface-container-highest/60 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none bg-surface-container-high text-on-surface"
          />
        </div>
        <button
          onClick={onOpenCamera}
          className="px-3 bg-surface-container-high hover:bg-surface-container-highest border border-surface-container-highest/60 rounded-xl flex items-center justify-center shrink-0 text-on-surface"
          title="Scan Barcode with Camera"
        >
          <Camera className="w-5 h-5" />
        </button>
      </div>
    </div>

    {lookupProduct ? (
      <div className="bg-surface-container p-5 rounded-2xl shadow-md border border-emerald-500/50 space-y-4">
        <div className="flex justify-between items-start">
          <div>
            <span className="text-xs font-bold text-on-surface-variant uppercase">
              {lookupProduct.category}
            </span>
            <h3 className="text-lg font-black text-on-surface mt-0.5">
              {lookupProduct.name}
            </h3>
            <p className="text-xs text-on-surface-variant font-mono mt-1">
              Code-barres : {lookupProduct.barcode || 'N/A'}
            </p>
          </div>
          {lookupProduct.size_label && (
            <span className="bg-surface-container-high text-on-surface text-xs font-extrabold px-2 py-1 rounded-lg">
              {lookupProduct.size_label}
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3 pt-2">
          <div className="bg-surface-container-high p-3 rounded-xl border border-surface-container-highest/60">
            <span className="text-xs text-on-surface-variant font-bold uppercase">Prix détail (TTC)</span>
            <div className="text-xl font-black text-emerald-400 font-mono mt-0.5">
              {formatMoney(lookupProduct.retail_price)}
            </div>
          </div>

          <div className="bg-surface-container-high p-3 rounded-xl border border-surface-container-highest/60">
            <span className="text-xs text-on-surface-variant font-bold uppercase">Prix gros (TTC)</span>
            <div className="text-xl font-black text-blue-400 font-mono mt-0.5">
              {formatMoney(lookupProduct.wholesale_price)}
            </div>
          </div>
        </div>

        <div className="bg-surface-container-high p-3 rounded-xl border border-surface-container-highest/60 flex justify-between items-center text-xs">
          <span className="font-bold text-on-surface">Stock en rayon :</span>
          <span className={`font-black font-mono px-2 py-0.5 rounded ${
            lookupProduct.stock_quantity <= lookupProduct.low_stock_threshold
              ? 'bg-amber-500/20 text-amber-300'
              : 'bg-emerald-500/20 text-emerald-300'
          }`}>
            {lookupProduct.stock_quantity} {lookupProduct.size_label || 'unités'}
          </span>
        </div>

        <button
          type="button"
          onClick={() => onAddToCart(lookupProduct)}
          className="w-full py-3 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl flex items-center justify-center gap-2 shadow-sm transition-colors text-sm"
        >
          <Plus className="w-4 h-4" />
          Ajouter au panier & voir la caisse
        </button>
      </div>
    ) : lookupNotFound && lookupQuery ? (
      <div className="bg-rose-500/10 border-2 border-rose-500/20 p-6 rounded-2xl text-center space-y-2 animate-in fade-in">
        <AlertCircle className="w-8 h-8 text-rose-400 mx-auto" />
        <h3 className="font-bold text-sm text-rose-300">Produit introuvable</h3>
        <p className="text-xs text-rose-400/90 font-mono">
          "{lookupQuery}" ne correspond à aucun code-barres ou article du catalogue
        </p>
      </div>
    ) : (
      <div className="py-16 text-center text-on-surface-variant text-xs">
        Scannez un code-barres pour voir le prix et le stock sans toucher au panier.
      </div>
    )}
  </div>
);

import React from 'react';
import { AlertCircle, Camera, CheckCircle, Search } from 'lucide-react';
import type { Product } from '../../types/index.js';

interface MobileQuickEditTabProps {
  editQuery: string;
  onEditSearch: (value: string) => void;
  onOpenCamera: () => void;
  editProduct: Product | null;
  editRetailPrice: string;
  onRetailPriceChange: (value: string) => void;
  editWholesalePrice: string;
  onWholesalePriceChange: (value: string) => void;
  editStock: string;
  onStockChange: (value: string) => void;
  editSuccessMsg: string | null;
  editErrorMsg: string | null;
  isSubmitting: boolean;
  onSave: () => void;
}

/** Mobile QUICK_EDIT tab: in-aisle price and stock adjustment. */
export const MobileQuickEditTab: React.FC<MobileQuickEditTabProps> = ({
  editQuery,
  onEditSearch,
  onOpenCamera,
  editProduct,
  editRetailPrice,
  onRetailPriceChange,
  editWholesalePrice,
  onWholesalePriceChange,
  editStock,
  onStockChange,
  editSuccessMsg,
  editErrorMsg,
  isSubmitting,
  onSave
}) => (
  <div className="flex-1 p-4 overflow-y-auto space-y-4">
    <div className="bg-surface-container p-4 rounded-2xl shadow-sm border border-surface-container-highest/60">
      <h2 className="text-sm font-bold text-on-surface mb-2">Modification rapide prix & stock</h2>
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-on-surface-variant absolute left-3 top-3" />
          <input
            type="text"
            placeholder="Scanner un code-barres..."
            value={editQuery}
            onChange={e => onEditSearch(e.target.value)}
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

    {editProduct && (
      <div className="bg-surface-container p-5 rounded-2xl shadow-md border border-surface-container-highest/60 space-y-4">
        <h3 className="font-bold text-on-surface text-sm">{editProduct.name}</h3>

        <div className="space-y-3">
          <div>
            <label className="block text-xs font-bold text-on-surface-variant mb-1">
              Prix détail (TTC en DT)
            </label>
            <input
              type="number"
              step="0.001"
              value={editRetailPrice}
              onChange={e => onRetailPriceChange(e.target.value)}
              className="w-full text-base font-bold font-mono px-3 py-2 border border-surface-container-highest/60 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none bg-surface-container-high text-on-surface"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-on-surface-variant mb-1">
              Prix gros (TTC en DT)
            </label>
            <input
              type="number"
              step="0.001"
              value={editWholesalePrice}
              onChange={e => onWholesalePriceChange(e.target.value)}
              className="w-full text-base font-bold font-mono px-3 py-2 border border-surface-container-highest/60 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none bg-surface-container-high text-on-surface"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-on-surface-variant mb-1">
              Stock en magasin
            </label>
            <input
              type="number"
              step="1"
              value={editStock}
              onChange={e => onStockChange(e.target.value)}
              className="w-full text-base font-bold font-mono px-3 py-2 border border-surface-container-highest/60 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none bg-surface-container-high text-on-surface"
            />
          </div>
        </div>

        {editSuccessMsg && (
          <div className="p-2.5 bg-emerald-500/10 text-emerald-300 border border-emerald-500/20 rounded-xl text-xs font-bold flex items-center gap-2">
            <CheckCircle className="w-4 h-4 shrink-0 text-emerald-400" />
            <span>{editSuccessMsg}</span>
          </div>
        )}

        {editErrorMsg && (
          <div className="p-2.5 bg-rose-500/10 text-rose-300 border border-rose-500/20 rounded-xl text-xs font-bold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
            <span>{editErrorMsg}</span>
          </div>
        )}

        <button
          onClick={onSave}
          disabled={isSubmitting}
          className="w-full py-3 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold rounded-xl shadow text-sm transition-colors"
        >
          {isSubmitting ? 'Enregistrement...' : 'Enregistrer les modifications'}
        </button>
      </div>
    )}
  </div>
);

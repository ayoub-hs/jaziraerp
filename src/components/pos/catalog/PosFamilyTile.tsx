import React from 'react';
import { Package, AlertTriangle, Plus } from 'lucide-react';
import { formatMoney } from '../../../utils/formatters.js';
import type { PosFamilyGroup } from '../../../utils/posCatalog.js';

interface PosFamilyTileProps {
  group: PosFamilyGroup;
  variant: 'desktop' | 'mobile';
  showImages?: boolean;
  onSelect: (group: PosFamilyGroup) => void;
}

/** Family/SKU tile used by both product grids. */
export const PosFamilyTile: React.FC<PosFamilyTileProps> = ({
  group,
  variant,
  showImages = false,
  onSelect
}) => {
  if (variant === 'mobile') {
    return (
      <div
        onClick={() => onSelect(group)}
        className="bg-surface-container p-3 rounded-xl border border-surface-container-highest/60 flex flex-col justify-between shadow-sm active:bg-surface-container-high transition-colors cursor-pointer"
      >
        <div>
          <div className="flex items-center justify-end gap-1 mb-1 min-h-[20px]">
            {group.products.length > 1 ? (
              <span className="text-pos-badge font-extrabold bg-emerald-500/10 text-emerald-400 px-1.5 py-0.5 rounded border border-emerald-500/20">
                {group.products.length} tailles
              </span>
            ) : (
              group.products[0]?.size_label && (
                <span className="text-pos-badge font-bold bg-surface-container-high text-on-surface-variant px-1.5 py-0.5 rounded">
                  {group.products[0].size_label}
                </span>
              )
            )}
          </div>
          <h3 className="text-sm font-bold text-on-surface line-clamp-2">{group.familyName}</h3>
        </div>

        <div className="mt-2.5 pt-2 border-t border-surface-container-highest/60 flex items-center justify-between">
          <span className="text-pos-price font-bold text-emerald-400 font-mono">
            {group.products.length > 1 ? `dès ${formatMoney(group.minPrice)}` : formatMoney(group.minPrice)}
          </span>
          <span
            className={`text-pos-badge font-bold px-1.5 py-0.5 rounded flex items-center gap-0.5 ${
              group.hasLowStock ? 'bg-amber-500/20 text-amber-300' : 'bg-surface-container-high text-on-surface-variant'
            }`}
          >
            {group.hasLowStock && <AlertTriangle className="w-2.5 h-2.5" />}
            {group.totalStock}
          </span>
        </div>
      </div>
    );
  }

  const imageUrl = group.products.find(product => product.image_url)?.image_url;
  const stockClass = group.totalStock <= 0
    ? 'bg-error-container/80 text-error border border-error/30'
    : group.hasLowStock
    ? 'bg-tertiary-container/40 text-tertiary border border-tertiary/30'
    : 'bg-surface-container-lowest/80 text-primary border border-primary/20';

  return (
    <div
      onClick={() => onSelect(group)}
      className="product-card group relative flex flex-col justify-between bg-surface-container border border-surface-container-high hover:border-primary/50 hover:bg-surface-container-high hover:shadow-lg p-3 rounded-xl cursor-pointer active:scale-[0.98] transition-all overflow-hidden"
    >
      <div>
        {showImages ? (
          <div className="relative w-full h-24 rounded-lg overflow-hidden mb-2.5 bg-surface-container-lowest flex items-center justify-center border border-surface-container-highest/40">
            {imageUrl ? (
              <img
                src={imageUrl}
                alt={group.familyName}
                className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                loading="lazy"
              />
            ) : (
              <Package className="w-8 h-8 text-on-surface-variant/30 group-hover:scale-110 group-hover:text-primary transition-all duration-300" />
            )}
            <span
              className={`absolute top-1.5 right-1.5 text-pos-badge font-bold px-2 py-0.5 rounded-full flex items-center gap-1 backdrop-blur-md ${stockClass}`}
              title="Stock disponible"
            >
              {group.hasLowStock && group.totalStock > 0 && <span className="w-1.5 h-1.5 rounded-full bg-tertiary animate-ping" />}
              {group.totalStock <= 0 ? 'Rupture' : `Stock: ${group.totalStock}`}
            </span>
          </div>
        ) : (
          <div className="flex items-center justify-between mb-2">
            <span className="text-pos-badge text-primary uppercase font-bold tracking-wider truncate max-w-[100px]">
              {group.category || 'Général'}
            </span>
            <span className={`text-pos-badge font-bold px-1.5 py-0.5 rounded ${stockClass}`}>
              {group.totalStock <= 0 ? 'Rupture' : `Stock: ${group.totalStock}`}
            </span>
          </div>
        )}

        <div className="flex items-center justify-between gap-1 mb-1">
          <div className="flex items-center gap-1 min-w-0">
            {group.products.length === 1 && group.products[0]?.barcode && (
              <span className="text-pos-badge font-mono font-bold bg-surface-container-highest text-on-surface-variant px-1 py-0.2 rounded border border-surface-container-high shrink-0">
                PLU {group.products[0].barcode.slice(-4)}
              </span>
            )}
            <span className="text-pos-badge text-primary uppercase font-bold tracking-wider truncate">
              {group.category || 'Général'}
            </span>
          </div>
          {group.products.length > 1 ? (
            <span className="text-pos-badge font-extrabold bg-primary/10 text-primary border border-primary/30 px-1.5 py-0.5 rounded shrink-0">
              {group.products.length} tailles
            </span>
          ) : (
            group.products[0]?.size_label && (
              <span className="text-pos-badge font-extrabold bg-surface-container-high text-on-surface-variant px-1.5 py-0.5 rounded shrink-0">
                {group.products[0].size_label}
              </span>
            )
          )}
        </div>
        <h3 className="text-xs font-bold text-on-surface line-clamp-2 group-hover:text-primary transition-colors">
          {group.familyName}
        </h3>
      </div>

      <div className="mt-3 pt-2 border-t border-surface-container-highest/40 flex items-center justify-between">
        <span className="font-headline font-bold text-sm text-on-surface font-mono tabular-nums">
          {group.products.length > 1 ? `dès ${formatMoney(group.minPrice)}` : formatMoney(group.minPrice)}
        </span>
        <span className="w-7 h-7 rounded-lg bg-surface-container-high group-hover:bg-primary-container group-hover:text-on-primary-container flex items-center justify-center text-on-surface transition-colors shadow-sm">
          <Plus className="w-4 h-4" />
        </span>
      </div>
    </div>
  );
};

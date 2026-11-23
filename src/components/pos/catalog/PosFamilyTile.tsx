import React from 'react';
import { Package, Plus } from 'lucide-react';
import { formatMoney } from '../../../utils/formatters.js';
import type { PosFamilyGroup } from '../../../utils/posCatalog.js';

interface PosFamilyTileProps {
  group: PosFamilyGroup;
  variant: 'desktop' | 'mobile';
  showImages?: boolean;
  onSelect: (group: PosFamilyGroup) => void;
}

function stockLabel(group: PosFamilyGroup): string {
  if (group.totalStock <= 0) return 'Rupture';
  return String(group.totalStock);
}

function stockTone(group: PosFamilyGroup): string {
  if (group.totalStock <= 0) return 'bg-error-container/80 text-error border border-error/30';
  if (group.hasLowStock) return 'bg-warning/15 text-warning border border-warning/30';
  return 'bg-surface-container-lowest/85 text-on-surface-variant border border-surface-container-highest';
}

function sizeLabel(group: PosFamilyGroup): string | null {
  if (group.products.length > 1) return `${group.products.length} tailles`;
  return group.products[0]?.size_label || null;
}

/** Family/SKU tile used by both product grids. */
export const PosFamilyTile: React.FC<PosFamilyTileProps> = ({
  group,
  variant,
  showImages = false,
  onSelect
}) => {
  const size = sizeLabel(group);
  const stock = stockLabel(group);
  const tone = stockTone(group);
  const price = group.products.length > 1
    ? <><small className="text-pos-badge font-bold opacity-75 mr-1">dès</small>{formatMoney(group.minPrice)}</>
    : formatMoney(group.minPrice);

  if (variant === 'mobile') {
    return (
      <button
        type="button"
        onClick={() => onSelect(group)}
        className="bg-surface-container p-2.5 rounded-xl border border-surface-container-highest/70 flex flex-col text-left shadow-sm active:bg-surface-container-high active:scale-[0.99] transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70"
      >
        <div className="flex items-center justify-between gap-1 min-h-[18px] mb-1">
          {size ? (
            <span className="text-pos-badge font-bold bg-surface-container-high text-on-surface-variant px-1.5 py-0.5 rounded shrink-0">
              {size}
            </span>
          ) : <span />}
          <span className={`text-pos-badge font-extrabold px-1.5 py-0.5 rounded shrink-0 ${tone}`}>
            {stock}
          </span>
        </div>

        <h3 className="text-[14px] font-extrabold text-on-surface leading-snug line-clamp-2 min-h-[2.75em]">
          {group.familyName}
        </h3>

        <div className="mt-auto pt-2 border-t border-surface-container-highest/60 flex items-center gap-1.5">
          <span className="text-[13px] font-headline font-extrabold text-primary font-mono tabular-nums whitespace-nowrap">
            {formatMoney(group.minPrice)}
          </span>
          <span className="ml-auto w-6 h-6 rounded-lg bg-surface-container-high text-on-surface-variant flex items-center justify-center shrink-0">
            <Plus className="w-3.5 h-3.5" />
          </span>
        </div>
      </button>
    );
  }

  const imageUrl = group.products.find(product => product.image_url)?.image_url;

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`Ajouter ${group.familyName}`}
      onClick={() => onSelect(group)}
      onKeyDown={event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onSelect(group);
        }
      }}
      className="product-card group relative flex flex-col bg-surface-container border border-surface-container-high hover:border-primary/50 hover:bg-surface-container-high hover:shadow-lg p-2.5 rounded-xl cursor-pointer active:scale-[0.98] transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70"
    >
      {showImages ? (
        <div className="relative w-full h-24 rounded-lg overflow-hidden mb-2.5 bg-gradient-to-br from-surface-container-low to-surface-container-lowest flex items-center justify-center border border-surface-container-highest/50">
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
          {size && (
            <span className="absolute top-1.5 left-1.5 text-pos-badge font-bold bg-surface-container/85 text-on-surface-variant px-2 py-0.5 rounded-full backdrop-blur-md">
              {size}
            </span>
          )}
          <span
            className={`absolute top-1.5 right-1.5 text-pos-badge font-extrabold px-2 py-0.5 rounded-full backdrop-blur-md ${tone}`}
            title="Stock disponible"
          >
            {group.hasLowStock && group.totalStock > 0 && (
              <span className="inline-block w-1.5 h-1.5 rounded-full bg-warning mr-1 animate-pulse" />
            )}
            {stock}
          </span>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-1 min-h-[18px] mb-1">
          {size ? (
            <span className="text-pos-badge font-bold bg-surface-container-high text-on-surface-variant px-1.5 py-0.5 rounded shrink-0">
              {size}
            </span>
          ) : <span />}
          <span className={`text-pos-badge font-extrabold px-1.5 py-0.5 rounded shrink-0 ${tone}`}>
            {stock}
          </span>
        </div>
      )}

      <h3 className="text-[15px] font-extrabold text-on-surface leading-snug line-clamp-2 min-h-[2.75em] group-hover:text-primary transition-colors">
        {group.familyName}
      </h3>

      <div className="mt-auto pt-2 border-t border-surface-container-highest/50 flex items-center gap-1">
        <span className={`${showImages ? 'text-[15px]' : 'text-[14px]'} font-headline font-extrabold text-primary font-mono tabular-nums whitespace-nowrap`}>
          {price}
        </span>
        <span className="ml-auto w-6 h-6 rounded-lg bg-surface-container-high text-on-surface-variant group-hover:bg-primary group-hover:text-on-primary flex items-center justify-center transition-colors shrink-0">
          <Plus className="w-3.5 h-3.5" />
        </span>
      </div>
    </div>
  );
};

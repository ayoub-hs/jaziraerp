import React, { useEffect, useMemo, useState } from 'react';
import { Package, Search, X, Camera, Plus, Tag, Barcode, LayoutGrid, List } from 'lucide-react';
import { formatMoney } from '../../utils/formatters.js';
import { resolveLinePrice } from './posCart.js';
import { categoriesOf, POS_FAVORITES_CATEGORY, sellableSkus } from './posCatalog.js';
import { baseUom, PRICE_SOURCE_LABELS, type PosCustomer, type PosProductGroup, type PosSku, type PosUom } from './posTypes.js';
import { lowStockLabel } from './posCatalog.js';
import { safeImageUrl } from '../../utils/images.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';

interface PosCatalogProps {
  groups: PosProductGroup[];
  search: string;
  onSearchChange: (value: string) => void;
  onSearchKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => void;
  searchRef: React.RefObject<HTMLInputElement | null>;
  categories: string[];
  selectedCategory: string;
  onSelectCategory: (category: string) => void;
  onOpenProduct: (group: PosProductGroup) => void;
  onOpenCamera: () => void;
  onOpenQuickAdd: () => void;
  onOpenLookup: () => void;
  customer: PosCustomer | null;
  offline: boolean;
  resellerEnabled?: boolean;
  remaining?: number;
  onShowMore?: () => void;
  inCartQuantities?: Map<string, number>;
  view?: 'cards' | 'list';
  onViewChange?: (view: 'cards' | 'list') => void;
}

function groupPrice(group: PosProductGroup, customer: PosCustomer | null, resellerEnabled = true) {
  const skus = sellableSkus(group);
  const prices = skus.map(sku => resolveLinePrice(sku, baseUom(sku), customer, resellerEnabled).unitPrice);
  return prices.length ? Math.min(...prices) : 0;
}

export const PosCatalog: React.FC<PosCatalogProps> = ({
  groups,
  search,
  onSearchChange,
  onSearchKeyDown,
  searchRef,
  categories,
  selectedCategory,
  onSelectCategory,
  onOpenProduct,
  onOpenCamera,
  onOpenQuickAdd,
  onOpenLookup,
  customer,
  offline,
  resellerEnabled = true,
  remaining = 0,
  onShowMore,
  inCartQuantities,
  view = 'cards',
  onViewChange
}) => (
  <section className="h-full min-h-0 flex flex-col overflow-hidden" aria-label="Catalogue produits">
    <div className="pos-catalog-top shrink-0 px-3 sm:px-4 pt-3 pb-2 space-y-2">
      <div className="pos-catalog-search flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant" />
          <input
            ref={searchRef}
            data-scanner-input="true"
            value={search}
            onChange={event => onSearchChange(event.target.value)}
            onKeyDown={onSearchKeyDown}
            placeholder="Rechercher ou scanner… (F1)"
            aria-label="Rechercher un produit ou scanner un code-barres"
            className="pl-9 pr-3 py-2.5 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 text-sm w-full"
          />
        </div>
        <button
          type="button"
          onClick={onOpenCamera}
          aria-label="Scanner avec la caméra"
          className="min-w-[44px] min-h-[44px] rounded-xl bg-surface-container hover:bg-surface-container-high flex items-center justify-center text-on-surface-variant"
        >
          <Camera className="w-5 h-5" />
        </button>
        <button
          type="button"
          onClick={onOpenQuickAdd}
          aria-label="Ajouter un article libre (F2)"
          className="min-w-[44px] min-h-[44px] rounded-xl bg-surface-container hover:bg-surface-container-high flex items-center justify-center text-on-surface-variant"
        >
          <Plus className="w-5 h-5" />
        </button>
        <button
          type="button"
          onClick={onOpenLookup}
          aria-label="Consulter un prix (F3)"
          className="hidden sm:flex min-w-[44px] min-h-[44px] rounded-xl bg-surface-container hover:bg-surface-container-high items-center justify-center text-on-surface-variant"
        >
          <Tag className="w-5 h-5" />
        </button>
        <div className="hidden xl:flex items-center gap-0.5 rounded-xl bg-surface-container p-0.5" role="group" aria-label="Affichage du catalogue">
          <button
            type="button"
            aria-label="Vue cartes"
            aria-pressed={view === 'cards'}
            onClick={() => onViewChange?.('cards')}
            className={`flex min-w-[44px] min-h-[44px] items-center justify-center rounded-lg ${
              view === 'cards' ? 'bg-primary-container text-on-primary-container' : 'text-on-surface-variant hover:bg-surface-container-high'
            }`}
          >
            <LayoutGrid className="w-4 h-4" />
          </button>
          <button
            type="button"
            aria-label="Vue liste"
            aria-pressed={view === 'list'}
            onClick={() => onViewChange?.('list')}
            className={`flex min-w-[44px] min-h-[44px] items-center justify-center rounded-lg ${
              view === 'list' ? 'bg-primary-container text-on-primary-container' : 'text-on-surface-variant hover:bg-surface-container-high'
            }`}
          >
            <List className="w-4 h-4" />
          </button>
        </div>
      </div>
      {search.trim() && (
        <p className="text-[11px] font-bold text-primary" role="status">
          Recherche dans tout le catalogue
        </p>
      )}
      <div className="pos-category-tabs flex items-center gap-1.5 overflow-x-auto pb-1" role="tablist" aria-label="Catégories">
        {['ALL', POS_FAVORITES_CATEGORY, ...categories].map(category => (
          <button
            key={category}
            type="button"
            role="tab"
            data-testid={category === POS_FAVORITES_CATEGORY ? 'pos-favorites-tab' : undefined}
            aria-selected={selectedCategory === category}
            aria-label={category === POS_FAVORITES_CATEGORY ? 'Favoris — articles ajoutés le plus souvent' : undefined}
            title={category === POS_FAVORITES_CATEGORY ? 'Articles que vous ajoutez le plus souvent' : undefined}
            onClick={() => onSelectCategory(category)}
            className={`pos-category-pill shrink-0 min-h-[44px] px-3 rounded-lg text-xs font-bold border ${
              selectedCategory === category
                ? 'bg-category-active text-on-category-active border-category-active-border/40'
                : 'bg-surface-container text-on-surface-variant border-surface-container-highest/60'
            }`}
          >
            {category === 'ALL' ? 'Tout' : category === POS_FAVORITES_CATEGORY ? 'Favoris' : category}
          </button>
        ))}
      </div>
      {offline && (
        <p className="text-[11px] text-warning">
          Mode hors-ligne : les ventes sont enregistrées localement puis synchronisées.
        </p>
      )}
    </div>

    <div data-testid="pos-catalog-scroll" data-catalog-view={view} className="pos-catalog-scroll flex-1 min-h-0 overflow-y-auto px-3 sm:px-4 pb-4">
      {view === 'list' && (
      <div className="pos-product-list flex-col gap-1.5">
        {groups.map(group => {
          const skus = sellableSkus(group);
          const price = groupPrice(group, customer, resellerEnabled);
          const stock = skus.reduce((sum, sku) => sum + (sku.track_stock ? sku.stock_quantity : 0), 0);
          const allServices = skus.every(sku => !sku.track_stock);
          const low = skus.find(sku => lowStockLabel(sku));
          const inCartQty = skus.reduce((sum, sku) => sum + (inCartQuantities?.get(sku.id) ?? 0), 0);
          const image = safeImageUrl(skus.find(sku => sku.image_url)?.image_url);
          return (
            <button
              key={`list-${group.id}`}
              type="button"
              data-testid="pos-product-row"
              data-sku-id={skus[0]?.id}
              data-in-cart={inCartQty > 0}
              aria-label={`Ajouter ${group.name}`}
              onClick={() => onOpenProduct(group)}
              className={`pos-product-list-row flex w-full min-h-[52px] items-center gap-3 rounded-xl border px-3 py-2 text-left transition-colors ${
                inCartQty > 0
                  ? 'border-primary/60 bg-surface-container'
                  : 'border-surface-container-highest/70 bg-surface-container hover:border-primary/50'
              }`}
            >
              {image && (
                <img
                  src={image}
                  alt=""
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  className="h-9 w-9 shrink-0 rounded-lg object-cover border border-surface-container-highest/60"
                />
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-bold">{group.name}</div>
                <div className="mt-0.5 flex min-w-0 items-center gap-1.5 truncate font-mono text-[11px] text-on-surface-variant">
                  {allServices ? <span>Service</span> : skus[0] ? <span className="truncate">{skus[0].code}</span> : null}
                  <span>·</span>
                  <span className={inCartQty > 0 ? 'text-primary' : low ? 'text-warning' : ''}>
                    {allServices ? 'Service' : stock > 0 ? `${stock.toLocaleString('fr-FR')} u` : 'Rupture'}
                  </span>
                  {inCartQty > 0 && <span className="rounded bg-primary/10 px-1 text-primary">×{inCartQty}</span>}
                  {skus.length > 1 && <span className="shrink-0">· {skus.length} variantes</span>}
                </div>
              </div>
              <span className="shrink-0 whitespace-nowrap font-mono text-sm font-bold text-primary">{formatMoney(price)}</span>
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary-container text-on-primary-container">
                <Plus className="h-4 w-4" />
              </span>
            </button>
          );
        })}
        {groups.length === 0 && (
          <div className="p-8 text-center text-xs text-on-surface-variant">
            <Package className="mx-auto mb-2 h-8 w-8 opacity-40" />
            Aucun produit ne correspond à la recherche.
          </div>
        )}
      </div>
      )}

      <div className="pos-product-grid grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2.5">
        {groups.map(group => {
          const skus = sellableSkus(group);
          const price = groupPrice(group, customer, resellerEnabled);
          const stock = skus.reduce((sum, sku) => sum + (sku.track_stock ? sku.stock_quantity : 0), 0);
          const allServices = skus.every(sku => !sku.track_stock);
          const low = skus.find(sku => lowStockLabel(sku));
          const inCartQty = skus.reduce((sum, sku) => sum + (inCartQuantities?.get(sku.id) ?? 0), 0);
          const image = safeImageUrl(skus.find(sku => sku.image_url)?.image_url);
          return (
            <button
              key={group.id}
              type="button"
              data-testid="pos-product-card"
              data-sku-id={skus[0]?.id}
              data-in-cart={inCartQty > 0}
              aria-label={`Ajouter ${group.name}`}
              onClick={() => onOpenProduct(group)}
              className={`pos-product-card text-left bg-surface-container border ${inCartQty > 0 ? 'border-primary/60' : 'border-surface-container-highest/70'} hover:border-primary/50 rounded-xl p-3 min-h-[112px] flex flex-col`}
            >
              {image && (
                <img
                  src={image}
                  alt=""
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  className="mb-1.5 h-20 w-full rounded-lg object-cover border border-surface-container-highest/60"
                />
              )}
              <div className="flex items-center justify-end gap-1 text-[10px] uppercase tracking-wide font-bold text-on-surface-variant">
                <span className={inCartQty > 0 ? 'rounded bg-primary/10 px-1 text-primary' : low ? 'text-warning' : ''}>
                  {inCartQty > 0
                    ? allServices
                      ? `×${inCartQty}`
                      : `×${inCartQty} · ${stock.toLocaleString('fr-FR')} u`
                    : allServices
                      ? 'Service'
                      : stock > 0
                        ? `${stock.toLocaleString('fr-FR')} u`
                        : 'Rupture'}
                </span>
              </div>
              <div className="pos-card-name font-bold text-sm mt-1.5 leading-snug flex-1 line-clamp-2">{group.name}</div>
              <div className="flex items-center justify-between mt-2">
                <span className="pos-card-price font-mono font-bold text-primary text-sm whitespace-nowrap">{formatMoney(price)}</span>
                <span className="pos-card-add w-7 h-7 shrink-0 rounded-lg bg-primary-container text-on-primary-container flex items-center justify-center">
                  <Plus className="w-4 h-4" />
                </span>
              </div>
              {skus.length > 1 && (
                <span className="mt-1 text-[10px] text-on-surface-variant">{skus.length} variantes</span>
              )}
            </button>
          );
        })}
        {groups.length === 0 && (
          <div className="col-span-full p-14 text-center text-on-surface-variant text-xs">
            <Package className="w-9 h-9 mx-auto mb-2 opacity-40" />
            {selectedCategory === POS_FAVORITES_CATEGORY && !search.trim() ? (
              <>
                <p className="font-bold text-on-surface">Aucun favori pour l’instant.</p>
                <p className="mt-1">Les articles que vous ajoutez depuis le catalogue apparaîtront ici.</p>
                <button
                  type="button"
                  onClick={() => onSelectCategory('ALL')}
                  className="mt-3 min-h-[44px] px-4 rounded-xl bg-surface-container border border-surface-container-highest/60 font-bold text-on-surface"
                >
                  Voir tout le catalogue
                </button>
              </>
            ) : (
              <>
                <p>Aucun produit ne correspond à la recherche.</p>
                {search.trim() && (
                  <button
                    type="button"
                    onClick={() => onSearchChange('')}
                    className="mt-3 min-h-[44px] px-4 rounded-xl bg-surface-container border border-surface-container-highest/60 font-bold text-on-surface"
                  >
                    Effacer la recherche
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </div>
      {remaining > 0 && onShowMore && (
        <div className="pt-3 pb-2 text-center">
          <button
            type="button"
            onClick={onShowMore}
            className="min-h-[44px] px-4 rounded-xl bg-surface-container border border-surface-container-highest/60 text-xs font-bold"
          >
            Voir plus de produits ({remaining} restants)
          </button>
        </div>
      )}
    </div>
  </section>
);

interface PosProductPickerProps {
  group: PosProductGroup | null;
  customer: PosCustomer | null;
  resellerEnabled?: boolean;
  onClose: () => void;
  onSelect: (sku: PosSku, uom: PosUom) => void;
}

export const PosProductPicker: React.FC<PosProductPickerProps> = ({ group, customer, resellerEnabled = true, onClose, onSelect }) => {
  const [expandedSku, setExpandedSku] = useState<string | null>(null);
  const [selectedOptions, setSelectedOptions] = useState<Record<string, string>>({});
  useModalScanPause(Boolean(group));
  const dialogRef = useDialogA11y<HTMLDivElement>(Boolean(group), onClose);
  const skus = useMemo(() => (group ? sellableSkus(group) : []), [group]);
  const optionRows = Array.isArray(group?.options) ? group.options : [];
  const matchingSkus = useMemo(() => skus.filter(sku =>
    optionRows.every(option => {
      const selected = selectedOptions[option.code];
      if (!selected) return true;
      return (sku.option_values || []).some(
        row => row.option_code === option.code && row.value_code === selected
      );
    })
  ), [skus, optionRows, selectedOptions]);
  useEffect(() => {
    setSelectedOptions({});
  }, [group?.id]);
  useEffect(() => {
    setExpandedSku(group && matchingSkus.length === 1 ? matchingSkus[0].id : null);
  }, [group?.id, matchingSkus.length, selectedOptions]);
  if (!group) return null;

  const toggleOption = (optionCode: string, valueCode: string) => {
    setSelectedOptions(previous => {
      const next = { ...previous };
      if (next[optionCode] === valueCode) delete next[optionCode];
      else next[optionCode] = valueCode;
      return next;
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4" role="presentation">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="pos-picker-title" className="w-full sm:max-w-md max-h-[85dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-surface-container border border-surface-container-highest/60 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 id="pos-picker-title" className="font-headline font-bold text-base">{group.name}</h3>
            <p className="text-xs text-on-surface-variant">
              {matchingSkus.length > 1 ? 'Choisir la variante et le conditionnement' : 'Choisir le conditionnement'}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fermer" className="min-w-[44px] min-h-[44px] rounded-xl hover:bg-surface-container-high flex items-center justify-center text-on-surface-variant">
            <X className="w-5 h-5" />
          </button>
        </div>
        {optionRows.length > 0 && (
          <div className="space-y-2 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest p-2" aria-label="Filtrer la variante">
            {optionRows.map(option => (
              <div key={option.code}>
                <p className="px-1 text-[10px] font-bold uppercase tracking-wider text-on-surface-variant">{option.name}</p>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {option.values.map(value => {
                    const active = selectedOptions[option.code] === value.code;
                    return (
                      <button
                        key={value.code}
                        type="button"
                        aria-pressed={active}
                        data-testid="pos-variant-option"
                        onClick={() => toggleOption(option.code, value.code)}
                        className={`min-h-[36px] rounded-lg border px-2.5 text-xs font-bold ${
                          active
                            ? 'border-primary bg-primary-container text-on-primary-container'
                            : 'border-surface-container-highest/60 bg-surface-container text-on-surface-variant'
                        }`}
                      >
                        {value.value}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
        <div className="space-y-2">
          {matchingSkus.map(sku => {
            const open = expandedSku === sku.id || matchingSkus.length === 1;
            const price = resolveLinePrice(sku, baseUom(sku), customer, resellerEnabled);
            return (
              <div key={sku.id} className="rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 overflow-hidden">
                <div className="flex items-stretch">
                  <button
                    type="button"
                    onClick={() => setExpandedSku(open && matchingSkus.length > 1 ? null : sku.id)}
                    className="flex-1 text-left px-3 py-2.5 min-h-[52px]"
                    aria-expanded={open}
                  >
                    <span className="block font-bold text-sm">{sku.variant_label || sku.base_uom || 'Référence'}</span>
                    <span className="block font-mono text-[11px] text-on-surface-variant">
                      {sku.code} · {sku.track_stock ? `${sku.stock_quantity} ${sku.base_uom}` : 'Service'}
                    </span>
                  </button>
                  <div className="px-3 py-2.5 text-right flex flex-col justify-center">
                    <span className="font-mono font-bold text-primary text-sm">{formatMoney(price.unitPrice)}</span>
                    <span className="text-[10px] text-on-surface-variant">{PRICE_SOURCE_LABELS[price.source]}</span>
                  </div>
                </div>
                {open && (
                  <div className="border-t border-surface-container-highest/60 p-2 flex flex-wrap gap-2">
                    {sku.uoms.map(uom => {
                      const resolved = resolveLinePrice(sku, uom, customer, resellerEnabled);
                      return (
                        <button
                          key={uom.id}
                          type="button"
                          onClick={() => onSelect(sku, uom)}
                          className="flex-1 min-w-[120px] min-h-[44px] rounded-lg bg-surface-container border border-surface-container-highest/60 hover:border-primary/60 px-2.5 py-2 text-left"
                        >
                          <span className="block text-xs font-bold">{uom.uom}</span>
                          <span className="block font-mono text-[11px] text-primary">{formatMoney(resolved.unitPrice)}</span>
                          {uom.barcodes[0] && (
                            <span className="flex items-center gap-1 text-[10px] text-on-surface-variant font-mono truncate">
                              <Barcode className="w-3 h-3 shrink-0" /> {uom.barcodes[0]}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

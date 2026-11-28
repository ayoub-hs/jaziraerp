import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import type { SkuCatalogItem } from '../../types/index.js';
import { mapCatalogSkus } from '../../utils/catalogV2.js';
import { formatMoney } from '../../utils/formatters.js';

export interface SkuSearchSelectProps {
  value: string;
  onChange: (sku: SkuCatalogItem | null) => void;
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
  /** Optional client-side filter applied to server search results. */
  filter?: (sku: SkuCatalogItem) => boolean;
  /** Include deactivated products/SKUs (default false for pickers). */
  includeInactive?: boolean;
  className?: string;
}

function skuLabel(sku: SkuCatalogItem): string {
  const variant = sku.variant_label ? ` · ${sku.variant_label}` : '';
  return `${sku.product_name}${variant} — ${sku.code}`;
}

function mapSkuById(payload: any): SkuCatalogItem | null {
  if (!payload || !payload.id) return null;
  const rows = mapCatalogSkus([{
    id: payload.product_id || payload.id,
    name: payload.product_name || payload.name || payload.code || 'Article',
    item_type: payload.item_type || 'SIMPLE',
    stock_role: payload.stock_role ?? null,
    active: 1,
    skus: [payload]
  }]);
  return rows[0] || null;
}

/**
 * Server-searched SKU picker for back-office modals.
 *
 * The catalogue is never preloaded: a debounced `?search=&limit=20` request
 * returns product models which are flattened to SKU options. The selected SKU
 * is fetched by id when a modal opens on an existing line. Loading, empty and
 * stale-response states are separate so the UI never shows "Aucun produit"
 * while a request is still in flight.
 */
export const SkuSearchSelect: React.FC<SkuSearchSelectProps> = ({
  value,
  onChange,
  placeholder = 'Rechercher un article…',
  ariaLabel = 'Rechercher un article',
  disabled = false,
  filter,
  includeInactive = false,
  className = ''
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<SkuCatalogItem[]>([]);
  const [selected, setSelected] = useState<SkuCatalogItem | null>(null);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(-1);
  const requestSeq = useRef(0);
  const filterRef = useRef(filter);
  filterRef.current = filter;

  const acceptSku = useCallback((sku: SkuCatalogItem | null): boolean => {
    if (!sku) return false;
    if (!includeInactive && sku.active === 0) return false;
    return !filterRef.current || filterRef.current(sku);
  }, [includeInactive]);

  // Resolve a pre-existing selection without loading the whole catalogue.
  useEffect(() => {
    if (!value) {
      setSelected(null);
      return;
    }
    if (selected?.id === value) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/catalog-v2/skus/${encodeURIComponent(value)}`);
        if (!res.ok) return;
        const payload = await res.json();
        if (cancelled) return;
        const sku = mapSkuById(payload);
        if (sku) setSelected(sku);
      } catch {
        // The label falls back to the id; the picker still works.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [value, selected?.id]);

  useEffect(() => {
    if (!open) return;
    const seq = requestSeq.current + 1;
    requestSeq.current = seq;
    const timer = setTimeout(async () => {
      setLoading(true);
      setError(null);
      setSearched(false);
      try {
        const params = new URLSearchParams({
          active: includeInactive ? 'all' : '1',
          limit: '20'
        });
        if (query.trim()) params.set('search', query.trim());
        const res = await fetch(`/api/catalog-v2/products?${params.toString()}`);
        if (seq !== requestSeq.current) return;
        if (!res.ok) throw new Error('Recherche indisponible.');
        const models = await res.json().catch(() => []);
        if (seq !== requestSeq.current) return;
        const seen = new Set<string>();
        const rows = mapCatalogSkus(Array.isArray(models) ? models : [])
          .filter(sku => acceptSku(sku))
          .filter(sku => {
            if (seen.has(sku.id)) return false;
            seen.add(sku.id);
            return true;
          })
          .slice(0, 20);
        setOptions(rows);
        setActiveIndex(rows.length > 0 ? 0 : -1);
        setSearched(true);
      } catch (err: any) {
        if (seq !== requestSeq.current) return;
        setOptions([]);
        setError(err?.message || 'Recherche indisponible.');
        setSearched(true);
      } finally {
        if (seq === requestSeq.current) setLoading(false);
      }
    }, query.trim() ? 250 : 0);
    return () => clearTimeout(timer);
  }, [open, query, includeInactive, acceptSku]);

  const displayValue = open
    ? (query || (selected ? skuLabel(selected) : ''))
    : selected
      ? skuLabel(selected)
      : '';

  const choose = (sku: SkuCatalogItem) => {
    setSelected(sku);
    setOpen(false);
    setQuery('');
    setActiveIndex(-1);
    onChange(sku);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex(index => Math.min(options.length - 1, index + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex(index => Math.max(0, index - 1));
    } else if (event.key === 'Enter') {
      if (options[activeIndex]) {
        event.preventDefault();
        choose(options[activeIndex]);
      }
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
      setQuery('');
    }
  };

  const listId = React.useId();

  const showEmpty = open && searched && !loading && !error && options.length === 0;

  return (
    <div className={`relative ${className}`}>
      <div className="relative">
        <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface-variant" />
        <input
          type="text"
          role="combobox"
          aria-label={ariaLabel}
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && options[activeIndex] ? `${listId}-${activeIndex}` : undefined}
          disabled={disabled}
          value={displayValue}
          placeholder={placeholder}
          onFocus={() => {
            setOpen(true);
            setQuery('');
          }}
          onBlur={() => {
            setOpen(false);
            setQuery('');
          }}
          onChange={event => {
            setOpen(true);
            setQuery(event.target.value);
          }}
          onKeyDown={handleKeyDown}
          className="w-full pl-8 pr-2 py-1.5 rounded-lg border border-surface-container-highest/60 text-xs bg-surface-container-high text-on-surface disabled:opacity-50"
        />
      </div>
      {open && (
        <div className="absolute z-30 mt-1 w-full rounded-xl border border-surface-container-highest/60 bg-surface-container shadow-xl overflow-hidden">
          <div id={listId} role="listbox" aria-label={ariaLabel} className="max-h-64 overflow-y-auto">
            {loading && (
              <div className="px-3 py-2 text-[11px] text-on-surface-variant">Recherche…</div>
            )}
            {!loading && error && (
              <div className="px-3 py-2 text-[11px] text-error">{error}</div>
            )}
            {!loading && !error && options.map((sku, index) => (
              <button
                key={sku.id}
                id={`${listId}-${index}`}
                type="button"
                role="option"
                aria-selected={index === activeIndex}
                onMouseDown={event => event.preventDefault()}
                onClick={() => choose(sku)}
                className={`w-full text-left px-3 py-2 text-xs border-b border-surface-container-highest/30 last:border-0 ${
                  index === activeIndex ? 'bg-primary/10 text-on-surface' : 'text-on-surface hover:bg-surface-container-high'
                }`}
              >
                <span className="font-semibold">{sku.product_name}{sku.variant_label ? ` · ${sku.variant_label}` : ''}</span>
                <span className="block text-[10px] text-on-surface-variant font-mono">
                  {sku.code} · {sku.base_uom} · stock {sku.stock_quantity} · {formatMoney(sku.retail_price)}
                </span>
              </button>
            ))}
            {showEmpty && (
              <div className="px-3 py-2 text-[11px] text-on-surface-variant">Aucun article trouvé.</div>
            )}
            {!loading && !error && options.length > 0 && (
              <div className="px-3 py-1 text-[10px] text-on-surface-variant bg-surface-container-high">
                20 résultats maximum — précisez la recherche.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

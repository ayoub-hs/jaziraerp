import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, BadgePercent, Bookmark, Boxes, ClipboardList, Copy, Grid3x3, Hash, Layers, Megaphone, Package, PauseCircle, Pencil, Plus, RefreshCw, Search, ShieldCheck, Upload, Warehouse } from 'lucide-react';
import { formatMoney } from '../../../utils/formatters.js';
import { OpeningStockModal } from '../OpeningStockModal.js';
import { CsvImportModal } from '../CsvImportModal.js';
import { SkuEditModal } from '../SkuEditModal.js';
import { SerialRegistryModal } from '../SerialRegistryModal.js';
import { StockLocationsPanel } from '../StockLocationsPanel.js';
import { BundleComponentsModal, type BundleTarget } from '../BundleComponentsModal.js';
import { BulkSkuModal } from '../BulkSkuModal.js';
import { BulkPriceModal } from '../BulkPriceModal.js';
import { StocktakePanel } from '../StocktakePanel.js';
import { VariantMatrixModal } from '../VariantMatrixModal.js';
import { ReservationsPanel } from '../ReservationsPanel.js';
import { WarrantyLookupModal } from '../WarrantyLookupModal.js';
import { RecallCampaignPanel } from '../RecallCampaignPanel.js';
import { safeImageUrl } from '../../../utils/images.js';
import { useDialogA11y } from '../../../hooks/useDialogA11y.js';

interface Sku {
  id: string;
  code: string;
  name: string;
  variant_label?: string | null;
  base_uom: string;
  track_stock: number;
  track_lots?: number;
  track_serials?: number;
  min_stock?: number;
  stock_policy?: string | null;
  is_sellable?: number;
  stock_quantity?: number;
  stock_invoice_quantity?: number;
  stock_libre_quantity?: number;
  image_url?: string | null;
  warranty_months?: number;
  retail_price: number;
  wholesale_price: number;
  cost_reference: number;
  active: number;
  uoms?: Array<{ id: string; uom: string; factor_to_base: number; retail_price_override?: number | null }>;
  barcodes?: Array<{ barcode: string; is_primary: number }>;
}

interface ProductModel {
  id: string;
  name: string;
  item_type: string;
  stock_role?: string | null;
  bundle_mode?: string | null;
  category_id?: string | null;
  active: number;
  options?: Array<{
    code: string;
    name: string;
    values: Array<{ code: string; value: string }>;
  }>;
  skus: Sku[];
}

interface CatalogV2TabProps {
  isAdmin: boolean;
  mode?: 'CATALOG' | 'MATERIALS';
}

function parseOptions(text: string): Array<{ code: string; name: string; values: Array<{ code: string; value: string }> }> {
  return text.split(';').map(part => part.trim()).filter(Boolean).map(part => {
    const [name, valuesRaw] = part.split(':');
    const values = String(valuesRaw || '').split(',').map(value => value.trim()).filter(Boolean);
    return {
      code: name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_'),
      name: name.trim(),
      values: values.map(value => ({
        code: value.toUpperCase().replace(/[^A-Z0-9]+/g, '_'),
        value
      }))
    };
  });
}

function combinations(options: ReturnType<typeof parseOptions>): Array<Record<string, string>> {
  let rows: Array<Record<string, string>> = [{}];
  for (const option of options) {
    rows = rows.flatMap(row => option.values.map(value => ({ ...row, [option.code]: value.code })));
  }
  return rows;
}

export const CatalogV2Tab: React.FC<CatalogV2TabProps> = ({ isAdmin, mode = 'CATALOG' }) => {
  const [products, setProducts] = useState<ProductModel[]>([]);
  const [openingOpen, setOpeningOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const pageSize = 50;
  const [isOpen, setIsOpen] = useState(false);
  const [editSku, setEditSku] = useState<Sku | null>(null);
  const [serialsSku, setSerialsSku] = useState<Sku | null>(null);
  const [locationsOpen, setLocationsOpen] = useState(false);
  const [bundleTarget, setBundleTarget] = useState<BundleTarget | null>(null);
  const [warrantyOpen, setWarrantyOpen] = useState(false);
  const [selectedSkuIds, setSelectedSkuIds] = useState<Set<string>>(new Set());
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkPriceOpen, setBulkPriceOpen] = useState(false);
  const [stocktakeOpen, setStocktakeOpen] = useState(false);
  const [recallsOpen, setRecallsOpen] = useState(false);
  const [matrixProduct, setMatrixProduct] = useState<{ id: string; name: string } | null>(null);
  const [reservationsOpen, setReservationsOpen] = useState(false);
  const [plusOpen, setPlusOpen] = useState(false);
  const plusMenuRef = useRef<HTMLDivElement>(null);
  useDialogA11y<HTMLDivElement>(isOpen, () => setIsOpen(false), '[data-dialog="catalog-create"]');
  const [form, setForm] = useState({
    name: '',
    item_type: 'SIMPLE',
    stock_role: mode === 'MATERIALS' ? 'RAW_MATERIAL' : 'GOODS',
    is_sellable: mode !== 'MATERIALS',
    bundle_mode: 'VIRTUAL',
    retail_price: '5.000',
    wholesale_price: '4.000',
    cost_reference: '0.000',
    base_uom: 'pc',
    barcode: '',
    options: 'Taille:1L,5L'
  });

  useEffect(() => {
    if (!plusOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!plusMenuRef.current?.contains(event.target as Node)) setPlusOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPlusOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [plusOpen]);

  const fetchProducts = useCallback(async (nextOffset = 0, append = false, term = search) => {
    setLoading(true);
    setSelectedSkuIds(new Set());
    setError(null);
    try {
      const params = new URLSearchParams({
        active: 'all',
        limit: String(pageSize),
        offset: String(nextOffset)
      });
      if (term.trim()) params.set('search', term.trim());
      const res = await fetch(`/api/catalog-v2/products?${params.toString()}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Échec du chargement du catalogue v2');
      const rows = Array.isArray(data) ? data.filter((product: any) => product && Array.isArray(product.skus)) : [];
      setProducts(prev => append ? [...prev, ...rows] : rows);
      setOffset(nextOffset);
      setHasMore(rows.length === pageSize);
    } catch (err: any) {
      setError(err.message || 'Échec du chargement');
    } finally {
      setLoading(false);
    }
  }, [pageSize, search]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void fetchProducts(0, false, search);
    }, 250);
    return () => clearTimeout(timer);
  }, [fetchProducts, search]);

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const name = form.name.trim();
    if (!name) {
      setError('Le nom du produit est obligatoire.');
      return;
    }
    const options = form.item_type === 'VARIABLE' ? parseOptions(form.options) : [];
    if (form.item_type === 'VARIABLE' && (options.length === 0 || options.some(option => option.values.length === 0))) {
      setError('Format des options invalide. Exemple : Taille:1L,5L;Couleur:Bleu,Rouge');
      return;
    }
    const combos = form.item_type === 'VARIABLE' ? combinations(options) : [{}];
    const skus = combos.map(combo => ({
      base_uom: form.base_uom.trim() || 'pc',
      retail_price: Number(form.retail_price) || 0,
      wholesale_price: Number(form.wholesale_price) || 0,
      cost_reference: Number(form.cost_reference) || 0,
      is_sellable: form.is_sellable,
      ...(form.barcode.trim() && combos.length === 1 ? {
        barcodes: [{ barcode: form.barcode.trim(), type: 'EAN', is_primary: true }]
      } : {}),
      ...(form.item_type === 'VARIABLE' ? { option_values: combo } : {})
    }));
    const res = await fetch('/api/catalog-v2/products', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        item_type: form.item_type,
        stock_role: form.stock_role,
        bundle_mode: form.item_type === 'BUNDLE' ? form.bundle_mode : null,
        options: form.item_type === 'VARIABLE' ? options : undefined,
        skus
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error || 'Échec de la création');
      return;
    }
    setIsOpen(false);
    await fetchProducts(0, false, search);
  };

  const duplicateProduct = async (product: ProductModel) => {
    const res = await fetch(`/api/catalog-v2/products/${product.id}/duplicate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: `${product.name} (copie)` })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error || 'Échec de la duplication');
      return;
    }
    await fetchProducts(0, false, search);
  };

  const deactivateProduct = async (product: ProductModel) => {
    if (!window.confirm(`Désactiver « ${product.name} » ?`)) return;
    const res = await fetch(`/api/catalog-v2/products/${product.id}/deactivate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error || 'Échec de la désactivation');
      return;
    }
    await fetchProducts(0, false, search);
  };

  const modeProducts = products.filter(product =>
    mode === 'MATERIALS' ? product.stock_role === 'RAW_MATERIAL' : product.stock_role !== 'RAW_MATERIAL'
  );
  const filtered = modeProducts;
  const visibleSkuIds = filtered.flatMap(product =>
    (Array.isArray(product.skus) ? product.skus : []).map(sku => sku.id)
  );
  const allVisibleSelected = visibleSkuIds.length > 0 && visibleSkuIds.every(id => selectedSkuIds.has(id));
  const toggleSku = (id: string) => {
    setSelectedSkuIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const toggleAllVisible = () => {
    setSelectedSkuIds(prev => {
      if (visibleSkuIds.length > 0 && visibleSkuIds.every(id => prev.has(id))) {
        return new Set();
      }
      return new Set(visibleSkuIds);
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="min-w-0 shrink-0">
          <div className="text-xs font-semibold uppercase tracking-wider text-on-surface-variant">{mode === 'MATERIALS' ? 'Stock matières' : 'Catalogue'}</div>
          <h1 className="font-headline text-2xl font-bold text-on-surface lg:whitespace-nowrap">{mode === 'MATERIALS' ? 'Matières premières & emballages' : 'Inventaire & Catalogue'}</h1>
          <div className="text-sm font-semibold text-primary lg:whitespace-nowrap">Produits et références</div>
          <p className="text-xs text-on-surface-variant mt-1">
            Un article simple a un SKU. Un article variable a des options et seulement les combinaisons vendues.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant" />
            <input
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder="Produit, SKU, code-barres..."
              className="pl-9 pr-3 py-2 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 text-xs text-on-surface w-64 max-w-full"
            />
          </div>
          <button
            type="button"
            onClick={() => void fetchProducts(0, false, search)}
            className="min-h-[40px] px-3 rounded-xl bg-surface-container border border-surface-container-highest/60 text-on-surface text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            Actualiser
          </button>
          <a
            href="/"
            className="min-h-[40px] px-3 rounded-xl bg-secondary text-on-secondary text-xs font-bold inline-flex items-center gap-1.5"
          >
            Ouvrir la caisse
          </a>
          {isAdmin && (
            <div className="relative" ref={plusMenuRef}>
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={plusOpen}
                onClick={() => setPlusOpen(open => !open)}
                className="min-h-[40px] px-3 rounded-xl bg-surface-container border border-surface-container-highest/60 text-on-surface text-xs font-bold inline-flex items-center gap-1.5"
              >
                Plus
              </button>
              {plusOpen && (
                <div role="menu" aria-label="Actions du catalogue" className="absolute right-0 top-full z-40 mt-1 min-w-[220px] rounded-xl border border-surface-container-highest/60 bg-surface-container p-1.5 shadow-xl">
                  <button type="button" role="menuitem" className="w-full min-h-[40px] px-3 rounded-lg text-xs font-bold inline-flex items-center gap-2 text-left text-on-surface hover:bg-surface-container-high" onClick={() => { setPlusOpen(false); setImportOpen(true); }}>
                    <Upload className="w-4 h-4" /> Importer CSV
                  </button>
                  {mode === 'CATALOG' && (
                    <button type="button" role="menuitem" className="w-full min-h-[40px] px-3 rounded-lg text-xs font-bold inline-flex items-center gap-2 text-left text-on-surface hover:bg-surface-container-high" onClick={() => { setPlusOpen(false); setOpeningOpen(true); }}>
                      <Boxes className="w-4 h-4" /> Stock d’ouverture
                    </button>
                  )}
                  <button type="button" role="menuitem" className="w-full min-h-[40px] px-3 rounded-lg text-xs font-bold inline-flex items-center gap-2 text-left text-on-surface hover:bg-surface-container-high" onClick={() => { setPlusOpen(false); setReservationsOpen(true); }}>
                    <Bookmark className="w-4 h-4" /> Réservations
                  </button>
                  <button type="button" role="menuitem" className="w-full min-h-[40px] px-3 rounded-lg text-xs font-bold inline-flex items-center gap-2 text-left text-on-surface hover:bg-surface-container-high" onClick={() => { setPlusOpen(false); setStocktakeOpen(true); }}>
                    <ClipboardList className="w-4 h-4" /> Inventaire
                  </button>
                  <button type="button" role="menuitem" className="w-full min-h-[40px] px-3 rounded-lg text-xs font-bold inline-flex items-center gap-2 text-left text-on-surface hover:bg-surface-container-high" onClick={() => { setPlusOpen(false); setWarrantyOpen(true); }}>
                    <ShieldCheck className="w-4 h-4" /> SAV / Garantie
                  </button>
                  <button type="button" role="menuitem" className="w-full min-h-[40px] px-3 rounded-lg text-xs font-bold inline-flex items-center gap-2 text-left text-on-surface hover:bg-surface-container-high" onClick={() => { setPlusOpen(false); setRecallsOpen(true); }}>
                    <Megaphone className="w-4 h-4" /> Rappels
                  </button>
                  <button type="button" role="menuitem" className="w-full min-h-[40px] px-3 rounded-lg text-xs font-bold inline-flex items-center gap-2 text-left text-on-surface hover:bg-surface-container-high" onClick={() => { setPlusOpen(false); setLocationsOpen(true); }}>
                    <Warehouse className="w-4 h-4" /> Emplacements
                  </button>
                </div>
              )}
            </div>
          )}
          {isAdmin && (
            <button
              type="button"
              onClick={() => setIsOpen(true)}
              className="min-h-[40px] px-4 rounded-xl bg-primary-container text-on-primary-container text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              Nouveau produit
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-error-container/20 border border-error/30 text-error text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4" />
          {error}
        </div>
      )}

      {selectedSkuIds.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/40 bg-primary/10 p-2.5 text-xs">
          <span className="font-bold text-on-surface">{selectedSkuIds.size} SKU sélectionné(s)</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setBulkOpen(true)}
              className="min-h-[40px] px-3 rounded-xl bg-primary-container text-on-primary-container font-bold inline-flex items-center gap-1.5"
            >
              <Layers className="w-3.5 h-3.5" /> Modifier la sélection
            </button>
            <button
              type="button"
              onClick={() => setBulkPriceOpen(true)}
              className="min-h-[40px] px-3 rounded-xl bg-surface-container border border-surface-container-highest/60 font-bold inline-flex items-center gap-1.5"
            >
              <BadgePercent className="w-3.5 h-3.5" /> Prix
            </button>
            <button
              type="button"
              onClick={() => setSelectedSkuIds(new Set())}
              className="min-h-[40px] px-3 rounded-xl bg-surface-container border border-surface-container-highest/60 font-bold"
            >
              Tout désélectionner
            </button>
          </div>
        </div>
      )}

      <div className="rounded-xl bg-surface-container border border-surface-container-highest/60 overflow-hidden">
        <div data-testid="catalogue-table" className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs min-w-[900px]">
            <thead className="bg-surface-container-high text-on-surface-variant uppercase tracking-wider text-[11px]">
              <tr>
                <th className="p-3 w-10">
                  <input
                    type="checkbox"
                    aria-label="Sélectionner tous les SKU affichés"
                    checked={allVisibleSelected}
                    onChange={toggleAllVisible}
                  />
                </th>
                <th className="p-3">Produit</th>
                <th className="p-3">Type</th>
                <th className="p-3">SKU</th>
                <th className="p-3">Variante</th>
                <th className="p-3">UoM</th>
                <th className="p-3 text-right">Stock</th>
                <th className="p-3 text-right">Détail</th>
                <th className="p-3 text-right">Gros</th>
                <th className="p-3">Codes-barres</th>
                {isAdmin && <th className="p-3 text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-container-highest/40">
              {filtered.flatMap(product => (Array.isArray(product.skus) ? product.skus : []).map((sku, index) => (
                <tr key={sku.id} className={product.active === 0 ? 'opacity-60' : ''}>
                  <td className="p-3">
                    <input
                      type="checkbox"
                      aria-label={`Sélectionner ${sku.code}`}
                      checked={selectedSkuIds.has(sku.id)}
                      onChange={() => toggleSku(sku.id)}
                    />
                  </td>
                  <td className="p-3 font-bold text-on-surface">
                    {index === 0 ? (
                      <div className="flex items-center gap-2">
                        {safeImageUrl(sku.image_url) && (
                          <img
                            src={safeImageUrl(sku.image_url) as string}
                            alt=""
                            loading="lazy"
                            referrerPolicy="no-referrer"
                            className="h-8 w-8 rounded-lg object-cover border border-surface-container-highest/60"
                            onError={event => { event.currentTarget.style.display = 'none'; }}
                          />
                        )}
                        <Package className="w-4 h-4 text-primary" />
                        <span>{product.name}</span>
                        {product.active === 0 && <span className="text-[10px] uppercase text-on-surface-variant">Inactif</span>}
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        {safeImageUrl(sku.image_url) && (
                          <img
                            src={safeImageUrl(sku.image_url) as string}
                            alt=""
                            loading="lazy"
                            referrerPolicy="no-referrer"
                            className="h-8 w-8 rounded-lg object-cover border border-surface-container-highest/60"
                            onError={event => { event.currentTarget.style.display = 'none'; }}
                          />
                        )}
                        <span className="text-on-surface-variant">↳</span>
                      </div>
                    )}
                  </td>
                  <td className="p-3 text-on-surface-variant">{product.item_type}{product.bundle_mode ? ` / ${product.bundle_mode}` : ''}</td>
                  <td className="p-3 font-mono text-on-surface">{sku.code}</td>
                  <td className="p-3 text-on-surface-variant">{sku.variant_label || '—'}</td>
                  <td className="p-3 text-on-surface-variant">{sku.base_uom}</td>
                  <td className="p-3 text-right font-mono">
                    {sku.track_stock ? (
                      <div className="leading-tight">
                        <div>{sku.stock_quantity ?? 0}</div>
                        <div className="text-[10px] text-on-surface-variant">
                          <span className="text-success">F {sku.stock_invoice_quantity ?? 0}</span>
                          {' · '}
                          <span className="text-warning">L {sku.stock_libre_quantity ?? 0}</span>
                        </div>
                      </div>
                    ) : 'Service'}
                  </td>
                  <td className="p-3 text-right font-mono font-bold text-primary">{formatMoney(sku.retail_price)}</td>
                  <td className="p-3 text-right font-mono text-secondary">{formatMoney(sku.wholesale_price)}</td>
                  <td className="p-3 font-mono text-[11px] text-on-surface-variant">
                    {(sku.barcodes || []).map(barcode => barcode.barcode).join(', ') || '—'}
                  </td>
                  {isAdmin && (
                    <td className="p-3 text-right whitespace-nowrap space-x-1">
                      <button
                        type="button"
                        onClick={() => setEditSku(sku)}
                        className="p-1.5 rounded-lg bg-surface-container-high text-on-surface-variant hover:text-on-surface"
                        title="Modifier le SKU"
                        aria-label={`Modifier ${sku.code}`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      {index === 0 && product.item_type === 'VARIABLE' && (product.options?.length || 0) === 2 && (
                        <button
                          type="button"
                          onClick={() => setMatrixProduct({ id: product.id, name: product.name })}
                          className="p-1.5 rounded-lg bg-surface-container-high text-on-surface-variant hover:text-on-surface"
                          title="Matrice variantes"
                          aria-label={`Matrice ${product.name}`}
                        >
                          <Grid3x3 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {product.item_type === 'BUNDLE' && (
                        <button
                          type="button"
                          onClick={() => setBundleTarget({
                            id: sku.id,
                            code: sku.code,
                            name: product.name,
                            bundle_mode: product.bundle_mode
                          })}
                          className="p-1.5 rounded-lg bg-surface-container-high text-on-surface-variant hover:text-on-surface"
                          title="Composants du bundle"
                          aria-label={`Composants de ${sku.code}`}
                        >
                          <Layers className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {sku.track_serials === 1 && (
                        <button
                          type="button"
                          onClick={() => setSerialsSku(sku)}
                          className="p-1.5 rounded-lg bg-surface-container-high text-on-surface-variant hover:text-on-surface"
                          title="Séries / IMEI"
                          aria-label={`Séries de ${sku.code}`}
                        >
                          <Hash className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {index === 0 && (
                        <button
                          type="button"
                          onClick={() => void duplicateProduct(product)}
                          className="p-1.5 rounded-lg bg-surface-container-high text-on-surface-variant hover:text-on-surface"
                          title="Dupliquer le produit"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {index === 0 && product.active === 1 && (
                        <button
                          type="button"
                          onClick={() => void deactivateProduct(product)}
                          className="p-1.5 rounded-lg bg-surface-container-high text-on-surface-variant hover:text-error"
                          title="Désactiver"
                        >
                          <PauseCircle className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              )))}
              {loading && filtered.length === 0 && (
                <tr>
                  <td colSpan={isAdmin ? 11 : 10} className="p-10 text-center text-on-surface-variant">
                    <RefreshCw className="w-6 h-6 mx-auto mb-2 animate-spin text-primary" />
                    Chargement du catalogue…
                  </td>
                </tr>
              )}
              {filtered.length === 0 && !loading && (
                <tr>
                  <td colSpan={isAdmin ? 11 : 10} className="p-10 text-center text-on-surface-variant">
                    <Boxes className="w-8 h-8 mx-auto mb-2 opacity-40" />
                    Aucun produit v2.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {/* T19: phone cards (table takes over from md up) */}
        <div data-testid="catalogue-cards" className="md:hidden p-2 space-y-2">
          {filtered.flatMap(product => (Array.isArray(product.skus) ? product.skus : []).map(sku => (
            <article
              key={sku.id}
              data-testid="catalogue-card"
              className={`rounded-xl border border-surface-container-highest/60 bg-surface-container-high/60 p-3 space-y-1.5 ${product.active === 0 ? 'opacity-60' : ''}`}
            >
              <div className="flex items-start gap-2">
                <label className="min-h-[44px] min-w-[44px] -m-1.5 flex items-center justify-center shrink-0">
                  <input
                    type="checkbox"
                    aria-label={`Sélectionner ${sku.code}`}
                    checked={selectedSkuIds.has(sku.id)}
                    onChange={() => toggleSku(sku.id)}
                  />
                </label>
                <div className="flex-1 min-w-0">
                  <div className="font-bold text-on-surface truncate">
                    {product.name}
                    {sku.variant_label ? <span className="text-on-surface-variant font-normal"> — {sku.variant_label}</span> : null}
                  </div>
                  <div className="text-pos-badge text-on-surface-variant font-mono truncate">{sku.code} · {sku.base_uom}{product.active === 0 ? ' · Inactif' : ''}</div>
                </div>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => setEditSku(sku)}
                    title="Modifier le SKU"
                    aria-label={`Modifier ${sku.code}`}
                    className="min-h-[44px] min-w-[44px] -m-1.5 flex items-center justify-center rounded-lg bg-surface-container text-on-surface-variant hover:text-on-surface shrink-0"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                )}
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span data-testid="catalogue-card-stock" className="text-on-surface-variant text-pos-badge">
                  {sku.track_stock ? (
                    <>
                      Stock <span className="font-mono font-bold text-on-surface">{sku.stock_quantity ?? 0}</span>
                      {' · '}<span className="text-success">F {sku.stock_invoice_quantity ?? 0}</span>
                      {' · '}<span className="text-warning">L {sku.stock_libre_quantity ?? 0}</span>
                    </>
                  ) : 'Service'}
                </span>
                <span data-testid="catalogue-card-price" className="font-mono font-bold tabular-nums text-primary">
                  {formatMoney(sku.retail_price)}
                  {Number(sku.wholesale_price) > 0 && (
                    <span className="block text-pos-badge font-normal text-secondary text-right">Gros {formatMoney(sku.wholesale_price)}</span>
                  )}
                </span>
              </div>
            </article>
          )))}
          {loading && filtered.length === 0 && (
            <div className="p-6 text-center text-on-surface-variant text-xs">
              <RefreshCw className="w-6 h-6 mx-auto mb-2 animate-spin text-primary" />
              Chargement du catalogue…
            </div>
          )}
          {filtered.length === 0 && !loading && (
            <div className="p-6 text-center text-on-surface-variant text-xs">
              <Boxes className="w-8 h-8 mx-auto mb-2 opacity-40" />
              Aucun produit v2.
            </div>
          )}
        </div>
        {hasMore && (
          <div className="p-3 text-center border-t border-surface-container-highest/60">
            <button
              type="button"
              disabled={loading}
              onClick={() => void fetchProducts(offset + pageSize, true, search)}
              className="min-h-[44px] px-4 rounded-xl bg-surface-container-high border border-surface-container-highest/60 text-xs font-bold disabled:opacity-50"
            >
              {loading ? 'Chargement…' : 'Plus de produits'}
            </button>
          </div>
        )}
      </div>

      {isOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form data-dialog="catalog-create" onSubmit={handleCreate} className="w-full max-w-lg rounded-2xl bg-surface-container border border-surface-container-highest/60 p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h2 className="font-headline text-lg font-bold text-on-surface">Nouveau produit v2</h2>
              <button type="button" onClick={() => setIsOpen(false)} className="text-on-surface-variant">✕</button>
            </div>
            <label className="block space-y-1">
              <span className="font-bold text-on-surface">Nom</span>
              <input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60" />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="font-bold text-on-surface">Type</span>
                <select value={form.item_type} onChange={e => setForm({ ...form, item_type: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60">
                  <option value="SIMPLE">Simple</option>
                  <option value="VARIABLE">Variable</option>
                  <option value="SERVICE">Service</option>
                  <option value="BUNDLE">Bundle</option>
                </select>
              </label>
              <label className="block space-y-1">
                <span className="font-bold text-on-surface">UoM de base</span>
                <input value={form.base_uom} onChange={e => setForm({ ...form, base_uom: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60" />
              </label>
            </div>
            {form.item_type === 'SIMPLE' && (
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="font-bold text-on-surface">Rôle stock</span>
                  <select value={form.stock_role} onChange={e => setForm({ ...form, stock_role: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60">
                    <option value="GOODS">Marchandise</option>
                    <option value="RAW_MATERIAL">Matière première</option>
                    <option value="SEMI_FINISHED">Semi-fini</option>
                    <option value="FINISHED">Produit fini</option>
                  </select>
                </label>
                <label className="flex items-center gap-2 mt-6 font-bold text-on-surface">
                  <input type="checkbox" checked={form.is_sellable} onChange={e => setForm({ ...form, is_sellable: e.target.checked })} />
                  Vendable au comptoir
                </label>
              </div>
            )}
            {form.item_type === 'VARIABLE' && (
              <label className="block space-y-1">
                <span className="font-bold text-on-surface">Options</span>
                <input value={form.options} onChange={e => setForm({ ...form, options: e.target.value })} placeholder="Taille:1L,5L;Couleur:Bleu,Rouge" className="w-full px-3 py-2 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60" />
                <span className="text-on-surface-variant">Format : Nom:valeur1,valeur2;Nom2:valeur1,valeur2</span>
              </label>
            )}
            {form.item_type === 'BUNDLE' && (
              <label className="block space-y-1">
                <span className="font-bold text-on-surface">Mode bundle</span>
                <select value={form.bundle_mode} onChange={e => setForm({ ...form, bundle_mode: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60">
                  <option value="VIRTUAL">Virtuel</option>
                  <option value="ASSEMBLED">Assemblé</option>
                </select>
              </label>
            )}
            <div className="grid grid-cols-3 gap-3">
              <label className="block space-y-1">
                <span className="font-bold text-on-surface">Prix détail</span>
                <input value={form.retail_price} onChange={e => setForm({ ...form, retail_price: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60" />
              </label>
              <label className="block space-y-1">
                <span className="font-bold text-on-surface">Prix gros</span>
                <input value={form.wholesale_price} onChange={e => setForm({ ...form, wholesale_price: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60" />
              </label>
              <label className="block space-y-1">
                <span className="font-bold text-on-surface">Coût</span>
                <input value={form.cost_reference} onChange={e => setForm({ ...form, cost_reference: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60" />
              </label>
            </div>
            {form.item_type !== 'VARIABLE' && (
              <label className="block space-y-1">
                <span className="font-bold text-on-surface">Code-barres (optionnel)</span>
                <input value={form.barcode} onChange={e => setForm({ ...form, barcode: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60" />
              </label>
            )}
            <div className="flex justify-end gap-2 pt-2 border-t border-surface-container-highest/60">
              <button type="button" onClick={() => setIsOpen(false)} className="px-4 py-2 rounded-xl bg-surface-container-high text-on-surface font-bold">Annuler</button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-primary-container text-on-primary-container font-bold">Créer</button>
            </div>
          </form>
        </div>
      )}

      <StocktakePanel isOpen={stocktakeOpen} onClose={() => setStocktakeOpen(false)} />
      <RecallCampaignPanel isOpen={recallsOpen} onClose={() => setRecallsOpen(false)} />
      <ReservationsPanel isOpen={reservationsOpen} onClose={() => setReservationsOpen(false)} />
      <VariantMatrixModal
        productId={matrixProduct?.id || null}
        productName={matrixProduct?.name}
        onClose={() => setMatrixProduct(null)}
        onSaved={() => { void fetchProducts(0, false, search); }}
      />
      <BulkSkuModal
        skuIds={bulkOpen ? Array.from(selectedSkuIds) : []}
        onClose={() => setBulkOpen(false)}
        onApplied={() => { void fetchProducts(0, false, search); }}
      />
      <BulkPriceModal
        skuIds={bulkPriceOpen ? Array.from(selectedSkuIds) : []}
        onClose={() => setBulkPriceOpen(false)}
        onApplied={() => { void fetchProducts(0, false, search); }}
      />
      <WarrantyLookupModal isOpen={warrantyOpen} canEdit={isAdmin} onClose={() => setWarrantyOpen(false)} />
      <BundleComponentsModal bundle={bundleTarget} onClose={() => setBundleTarget(null)} />
      <StockLocationsPanel isOpen={locationsOpen} onClose={() => setLocationsOpen(false)} />
      <SerialRegistryModal
        sku={serialsSku}
        canEdit={isAdmin}
        onClose={() => setSerialsSku(null)}
      />
      <SkuEditModal
        sku={editSku}
        onClose={() => setEditSku(null)}
        onSaved={() => {
          setEditSku(null);
          void fetchProducts(0, false, search);
        }}
      />
      <OpeningStockModal
        isOpen={openingOpen}
        onClose={() => setOpeningOpen(false)}
        onCreated={() => { void fetchProducts(0, false, search); }}
      />
      <CsvImportModal
        isOpen={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={() => { void fetchProducts(0, false, search); }}
      />
    </div>
  );
};

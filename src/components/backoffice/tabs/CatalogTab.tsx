import React, { useState, useEffect, useCallback } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Calculator,
  Edit2,
  Eye,
  Layers,
  Package,
  Plus,
  Printer,
  Scale,
  Search,
  Trash2,
  Wallet,
  X
} from 'lucide-react';
import type { Product, ProductFamily, Formulation, ContainerType } from '../../../types/index.js';
import { formatMoney } from '../../../utils/formatters.js';
import { useConfirmDelete } from '../../../hooks/useConfirmDelete.js';
import { CreateProductModal } from '../CreateProductModal.js';
import { BarcodeLabelPrinter } from '../BarcodeLabelPrinter.js';

interface CatalogTabProps {
  shopName: string;
  products: Product[];
  families: ProductFamily[];
  formulations: Formulation[];
  containerTypes: ContainerType[];
  onRefreshData: () => void;
  onOpenCategories: () => void;
  onOpenBatchCost: () => void;
  onOpenInventoryAdjustment: (type: 'PRODUCT' | 'RAW_MATERIAL') => void;
}

export const CatalogTab: React.FC<CatalogTabProps> = ({
  shopName,
  products,
  families,
  formulations,
  containerTypes,
  onRefreshData,
  onOpenCategories,
  onOpenBatchCost,
  onOpenInventoryAdjustment
}) => {
  const { confirmDelete, confirmDeleteModal } = useConfirmDelete();
  const [showInactiveCatalog, setShowInactiveCatalog] = useState(false);
  const [allProducts, setAllProducts] = useState<Product[] | null>(null);
  const [allFamilies, setAllFamilies] = useState<ProductFamily[] | null>(null);
  const [catalogSearch, setCatalogSearch] = useState('');
  const [catalogLowStockOnly, setCatalogLowStockOnly] = useState(false);
  const [isCreateProductOpen, setIsCreateProductOpen] = useState(false);
  const [isBarcodeLabelModalOpen, setIsBarcodeLabelModalOpen] = useState(false);
  const [productToEdit, setProductToEdit] = useState<Product | null>(null);
  const [familyToEdit, setFamilyToEdit] = useState<ProductFamily | null>(null);

  const fetchCatalogAll = useCallback(async () => {
    try {
      const [pRes, fRes] = await Promise.all([
        fetch('/api/products?active=all'),
        fetch('/api/products/families?active=all')
      ]);
      if (pRes.ok) setAllProducts(await pRes.json());
      if (fRes.ok) setAllFamilies(await fRes.json());
    } catch (e) {
      console.error(e);
    }
  }, []);

  useEffect(() => {
    if (showInactiveCatalog) {
      fetchCatalogAll();
    } else {
      setAllProducts(null);
      setAllFamilies(null);
    }
  }, [showInactiveCatalog, fetchCatalogAll]);

  const refresh = () => {
    onRefreshData();
    if (showInactiveCatalog) void fetchCatalogAll();
  };

  const handleDeleteProduct = (prod: Product) => {
    confirmDelete({
      title: "Supprimer l'Article",
      itemName: prod.name,
      message: `Êtes-vous sûr de vouloir supprimer "${prod.name}" ? S'il est référencé dans des ventes, lots, achats ou ajustements passés, la suppression sera refusée.`,
      onConfirm: async () => {
        const res = await fetch(`/api/products/${prod.id}`, { method: 'DELETE' });
        if (!res.ok) {
          if (res.status === 409) {
            throw new Error('Impossible de supprimer: déjà référencé. Désactivez-le plutôt.');
          }
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || "Échec de la suppression de l'article");
        }
        refresh();
      }
    });
  };

  const handleDeleteFamily = (fam: ProductFamily) => {
    confirmDelete({
      title: 'Supprimer la Famille de Produits',
      itemName: fam.name,
      message: `Êtes-vous sûr de vouloir supprimer la famille "${fam.name}" ? Si elle contient des articles ou est liée à des ventes, la suppression sera refusée.`,
      onConfirm: async () => {
        const res = await fetch(`/api/products/families/${fam.id}`, { method: 'DELETE' });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Échec de la suppression de la famille');
        }
        refresh();
      }
    });
  };

  const displayedFamilies: ProductFamily[] = (showInactiveCatalog && allFamilies) ? allFamilies : families;
  const displayedProducts: Product[] = (showInactiveCatalog && allProducts) ? allProducts : products;

  const catalogLowStockCount = displayedProducts.filter(p => p.stock_quantity <= p.low_stock_threshold).length;
  const totalStockValuation = displayedProducts.reduce((acc, p) => acc + (p.stock_quantity * (p.cost_reference || 0)), 0);
  const activeProductsCount = displayedProducts.filter(p => p.active !== 0).length;
  const outOfStockCount = displayedProducts.filter(p => p.stock_quantity <= 0).length;
  const filteredProducts = displayedProducts.filter(p => {
    if (catalogLowStockOnly && p.stock_quantity > p.low_stock_threshold) return false;
    if (catalogSearch.trim()) {
      const q = catalogSearch.toLowerCase().trim();
      const matchName = p.name?.toLowerCase().includes(q);
      const matchBarcode = p.barcode?.toLowerCase().includes(q);
      const matchCat = p.category?.toLowerCase().includes(q);
      if (!matchName && !matchBarcode && !matchCat) return false;
    }
    return true;
  });

  return (
    <div className="space-y-5">
      {/* Top Action Bar & Page Context */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2 text-on-surface-variant text-xs font-semibold uppercase tracking-wider">
            <span>Lumina Suite</span>
            <span>/</span>
            <span className="text-primary font-bold">Gestion des Stocks</span>
            <span>/</span>
            <span>{shopName}</span>
          </div>
          <div className="flex items-center gap-3">
            <h1 className="font-headline text-2xl font-bold text-on-surface tracking-tight">Inventaire &amp; Catalogue</h1>
            <span className="px-2.5 py-0.5 rounded-full bg-surface-container-high text-primary text-xs font-semibold flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-primary animate-pulse"></span>
              Synchronisé
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setIsBarcodeLabelModalOpen(true)}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-surface-container hover:bg-surface-container-high text-on-surface text-xs font-semibold border border-surface-container-highest/60 transition-all shadow-xs"
          >
            <Printer className="w-4 h-4 text-success" />
            <span>Imprimer Étiquettes</span>
          </button>
          <button
            onClick={() => onOpenInventoryAdjustment('PRODUCT')}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-surface-container hover:bg-surface-container-high text-on-surface text-xs font-semibold border border-surface-container-highest/60 transition-all shadow-xs"
          >
            <Scale className="w-4 h-4 text-on-surface-variant" />
            <span>Ajustement Stock</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenCategories()}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-surface-container hover:bg-surface-container-high text-secondary text-xs font-semibold border border-surface-container-highest/60 transition-all shadow-xs"
          >
            <Layers className="w-4 h-4 text-secondary" />
            <span>Catégories</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenBatchCost()}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-surface-container hover:bg-surface-container-high text-tertiary text-xs font-semibold border border-surface-container-highest/60 transition-all shadow-xs"
          >
            <Calculator className="w-4 h-4 text-tertiary" />
            <span>Tailles &amp; Coûts</span>
          </button>
          <button
            onClick={() => {
              setFamilyToEdit(null);
              setProductToEdit(null);
              setIsCreateProductOpen(true);
            }}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-primary-container hover:bg-primary text-on-primary-container text-xs font-bold shadow-[0_0_24px_0_rgba(16,185,129,0.35)] transition-all"
          >
            <Plus className="w-4 h-4 stroke-[3]" />
            <span>+ Nouvel Article</span>
          </button>
        </div>
      </div>

      {/* KPI Metric Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* Card 1: Valeur Totale */}
        <div className="relative overflow-hidden rounded-xl bg-surface-container p-4 flex flex-col justify-between gap-3 shadow-md border border-surface-container-highest/50">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-on-surface-variant uppercase tracking-wider">Valeur totale du stock</span>
            <div className="p-2 rounded-lg bg-surface-container-high text-primary">
              <Wallet className="w-4 h-4" />
            </div>
          </div>
          <div>
            <div className="font-headline text-2xl font-bold text-on-surface tracking-tight">
              {formatMoney(totalStockValuation)}
            </div>
            <div className="flex items-center text-xs text-primary gap-1 mt-0.5">
              <ArrowUpRight className="w-3.5 h-3.5" />
              <span>Calculé au coût référence</span>
            </div>
          </div>
          <div className="w-full bg-surface-container-highest rounded-full h-1.5 overflow-hidden">
            <div className="bg-primary h-1.5 rounded-full" style={{ width: '82%' }}></div>
          </div>
        </div>

        {/* Card 2: Références Actives */}
        <div className="relative overflow-hidden rounded-xl bg-surface-container p-4 flex flex-col justify-between gap-3 shadow-md border border-surface-container-highest/50">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-on-surface-variant uppercase tracking-wider">Références actives</span>
            <div className="p-2 rounded-lg bg-surface-container-high text-secondary">
              <Package className="w-4 h-4" />
            </div>
          </div>
          <div>
            <div className="font-headline text-2xl font-bold text-on-surface tracking-tight">
              {activeProductsCount}
            </div>
            <span className="text-xs text-on-surface-variant">sur {displayedProducts.length} cataloguées</span>
          </div>
          <div className="flex items-center gap-1.5 text-on-surface-variant text-xs">
            <span className="w-2 h-2 rounded-full bg-primary-container"></span>
            <span>{displayedProducts.length > 0 ? Math.round((activeProductsCount / displayedProducts.length) * 100) : 100}% d'activité</span>
          </div>
        </div>

        {/* Card 3: Alertes Rupture / Stock Bas */}
        <div className="relative overflow-hidden rounded-xl bg-surface-container p-4 flex flex-col justify-between gap-3 shadow-md border border-surface-container-highest/50">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-on-surface-variant uppercase tracking-wider">Stock Critique</span>
            <div className={`p-2 rounded-lg ${catalogLowStockCount > 0 ? 'bg-error-container text-error animate-pulse' : 'bg-surface-container-high text-on-surface-variant'}`}>
              <AlertTriangle className="w-4 h-4" />
            </div>
          </div>
          <div className="flex items-baseline justify-between">
            <div className={`font-headline text-2xl font-bold tracking-tight ${catalogLowStockCount > 0 ? 'text-error' : 'text-on-surface'}`}>
              {catalogLowStockCount}
            </div>
            {catalogLowStockCount > 0 && (
              <span className="px-2 py-0.5 rounded bg-error-container text-on-error-container text-[11px] font-bold">
                Action requise
              </span>
            )}
          </div>
          <div className="flex items-center justify-between text-on-surface-variant text-xs">
            <span>En dessous du seuil min</span>
            <span className={outOfStockCount > 0 ? 'text-error font-semibold' : 'text-on-surface-variant'}>
              {outOfStockCount} rupture(s)
            </span>
          </div>
        </div>

        {/* Card 4: Familles & Recettes */}
        <div className="relative overflow-hidden rounded-xl bg-surface-container p-4 flex flex-col justify-between gap-3 shadow-md border border-surface-container-highest/50">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-on-surface-variant uppercase tracking-wider">Familles de Produits</span>
            <div className="p-2 rounded-lg bg-surface-container-high text-tertiary">
              <Layers className="w-4 h-4" />
            </div>
          </div>
          <div>
            <div className="font-headline text-2xl font-bold text-on-surface tracking-tight">
              {displayedFamilies.length}
            </div>
            <span className="text-xs text-on-surface-variant">Familles actives configurées</span>
          </div>
          <div className="flex items-center gap-1.5 text-on-surface-variant text-xs">
            <span className="w-2 h-2 rounded-full bg-tertiary"></span>
            <span>Articles fabriqués &amp; revente</span>
          </div>
        </div>
      </div>

      {/* Filter Controls Bar */}
      <div className="p-3 rounded-xl bg-surface-container flex flex-col md:flex-row items-center justify-between gap-3 border border-surface-container-highest/60 shadow-sm">
        <div className="relative w-full md:w-96">
          <Search className="w-4 h-4 text-on-surface-variant absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Rechercher produit, code-barres, catégorie..."
            value={catalogSearch}
            onChange={e => setCatalogSearch(e.target.value)}
            className="w-full pl-9 pr-8 py-2 bg-surface-container-lowest rounded-xl text-xs text-on-surface placeholder:text-on-surface-variant border border-surface-container-highest/50 focus:outline-none focus:ring-1 focus:ring-primary transition-all font-medium"
          />
          {catalogSearch && (
            <button
              type="button"
              onClick={() => setCatalogSearch('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-on-surface-variant hover:text-on-surface p-0.5"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Status Toggle Filter Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto w-full md:w-auto pb-1 md:pb-0">
          <button
            type="button"
            onClick={() => {
              setCatalogLowStockOnly(false);
              setShowInactiveCatalog(false);
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${
              !catalogLowStockOnly && !showInactiveCatalog
                ? 'bg-primary-container text-on-primary-container font-bold shadow-sm'
                : 'bg-surface-container-high hover:bg-surface-bright text-on-surface-variant hover:text-on-surface'
            }`}
          >
            Tous ({products.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setCatalogLowStockOnly(false);
              setShowInactiveCatalog(false);
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${
              !catalogLowStockOnly && !showInactiveCatalog && catalogSearch === ''
                ? 'bg-surface-container-high text-on-surface-variant'
                : 'bg-surface-container-high hover:bg-surface-bright text-on-surface-variant hover:text-on-surface'
            }`}
          >
            En stock ({products.length - catalogLowStockCount})
          </button>
          <button
            type="button"
            onClick={() => setCatalogLowStockOnly(prev => !prev)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap flex items-center gap-1.5 transition-all ${
              catalogLowStockOnly
                ? 'bg-amber-500 text-on-warning-container font-bold shadow-sm'
                : 'bg-surface-container-high hover:bg-surface-bright text-on-surface-variant hover:text-on-surface'
            }`}
          >
            <span className="w-2 h-2 rounded-full bg-amber-400"></span>
            <span>Stock bas ({catalogLowStockCount})</span>
          </button>
          <button
            type="button"
            onClick={() => setShowInactiveCatalog(prev => !prev)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap flex items-center gap-1.5 transition-all ${
              showInactiveCatalog
                ? 'bg-secondary text-on-secondary font-bold shadow-sm'
                : 'bg-surface-container-high hover:bg-surface-bright text-on-surface-variant hover:text-on-surface'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Inactifs</span>
          </button>
        </div>
      </div>

      {/* Product Families Section */}
      {displayedFamilies.length > 0 && (
        <div className="bg-surface-container rounded-xl p-4 space-y-3 border border-surface-container-highest/60 shadow-sm">
          <div className="flex justify-between items-center">
            <h3 className="text-xs font-bold text-on-surface uppercase tracking-wider flex items-center gap-2">
              <Layers className="w-4 h-4 text-tertiary" />
              <span>Familles de Produits ({displayedFamilies.length})</span>
            </h3>
            <span className="text-xs text-on-surface-variant">Catégorie, type et recette</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {displayedFamilies.map(f => (
              <div key={f.id} className={`p-3 rounded-xl flex items-center justify-between border ${
                f.active === 0 
                  ? 'bg-surface-container-low/60 border-surface-container-highest/40 opacity-70' 
                  : 'bg-surface-container-high/50 border-surface-container-highest/60 hover:border-primary/50 transition-colors'
              }`}>
                <div>
                  <div className="font-bold text-xs text-on-surface flex items-center gap-1.5">
                    <span>{f.name}</span>
                    {f.active === 0 && (
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-surface-container-highest text-on-surface-variant uppercase">
                        Inactif
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-on-surface-variant mt-0.5">
                    {f.category} • <span className={f.type === 'MANUFACTURED' ? 'text-primary font-semibold' : 'text-secondary font-semibold'}>{f.type}</span>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => {
                      setProductToEdit(null);
                      setFamilyToEdit(f);
                      setIsCreateProductOpen(true);
                    }}
                    className="px-2 py-1 bg-surface-container hover:bg-surface-bright text-on-surface font-semibold rounded-lg border border-surface-container-highest/60 text-xs flex items-center gap-1 transition-colors"
                  >
                    <Edit2 className="w-3 h-3 text-on-surface-variant" />
                    Modifier
                  </button>
                  <button
                    onClick={() => handleDeleteFamily(f)}
                    className="p-1.5 bg-surface-container hover:bg-error-container text-on-surface-variant hover:text-error rounded-lg border border-surface-container-highest/60 transition-colors"
                    title="Supprimer la famille"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* High Polish Dark Data Table */}
      <div className="rounded-xl bg-surface-container border border-surface-container-highest/60 shadow-xl overflow-hidden flex flex-col max-h-[calc(100vh-300px)]">
        <div className="overflow-x-auto overflow-y-auto flex-1">
          <table className="w-full text-left border-collapse text-xs min-w-[750px]">
            <thead className="sticky top-0 bg-surface-container-high text-on-surface-variant font-semibold uppercase tracking-wider text-[11px] z-10 select-none border-b border-surface-container-highest/80">
              <tr>
                <th className="py-3 px-3.5">Désignation</th>
                <th className="py-3 px-3">Catégorie</th>
                <th className="py-3 px-3">Format</th>
                <th className="py-3 px-3">Code-barres</th>
                <th className="py-3 px-3 text-right">Coût Réf.</th>
                <th className="py-3 px-3 text-right">Prix Détail (TTC)</th>
                <th className="py-3 px-3 text-right">Prix Gros (TTC)</th>
                <th className="py-3 px-3 text-center">Stock</th>
                <th className="py-3 px-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-container-highest/40 text-on-surface">
              {filteredProducts.map(p => (
                <tr 
                  key={p.id} 
                  className={`hover:bg-surface-container-high/40 transition-colors ${
                    p.active === 0 ? "opacity-60 bg-surface-container-low/40" : ""
                  }`}
                >
                  <td className="py-2.5 px-3.5 font-bold text-on-surface">
                    <div className="flex items-center gap-2">
                      {p.image_url ? (
                        <img
                          src={p.image_url}
                          alt={p.name}
                          className="w-8 h-8 rounded-lg object-cover border border-surface-container-highest shrink-0"
                        />
                      ) : null}
                      <div className="flex items-center gap-1.5">
                        <span>{p.name}</span>
                        {p.active === 0 && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-surface-container-highest text-on-surface-variant uppercase">
                            Inactif
                          </span>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="py-2.5 px-3 text-on-surface-variant">{p.category}</td>
                  <td className="py-2.5 px-3">
                    <span className="bg-surface-container-high/60 text-on-surface px-2 py-0.5 rounded text-[11px] font-semibold border border-surface-container-highest/40">
                      {p.size_label || 'Pièce'}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-on-surface-variant">{p.barcode || '—'}</td>
                  <td className="py-2.5 px-3 text-right font-mono text-on-surface-variant tabular-nums">{formatMoney(p.cost_reference)}</td>
                  <td className="py-2.5 px-3 text-right font-headline font-bold text-primary tabular-nums">{formatMoney(p.retail_price)}</td>
                  <td className="py-2.5 px-3 text-right font-headline font-bold text-secondary tabular-nums">{formatMoney(p.wholesale_price)}</td>
                  <td className="py-2.5 px-3 text-center">
                    <span className={`px-2 py-0.5 rounded-full font-bold font-mono text-xs ${
                      p.stock_quantity <= 0
                        ? 'bg-error-container text-on-error-container'
                        : p.stock_quantity <= p.low_stock_threshold
                        ? 'bg-warning/20 text-warning border border-warning/30'
                        : 'bg-primary/10 text-primary border border-primary/20'
                    }`}>
                      {p.stock_quantity}
                    </span>
                  </td>
                  <td className="py-2.5 px-3.5 text-right whitespace-nowrap space-x-1.5">
                    <button
                      onClick={() => {
                        setFamilyToEdit(null);
                        setProductToEdit(p);
                        setIsCreateProductOpen(true);
                      }}
                      className="px-2.5 py-1 bg-surface-container-high hover:bg-surface-bright text-on-surface font-semibold rounded-lg text-xs inline-flex items-center gap-1 transition-colors border border-surface-container-highest/60"
                    >
                      <Edit2 className="w-3 h-3 text-on-surface-variant" />
                      Modifier
                    </button>
                    <button
                      onClick={() => handleDeleteProduct(p)}
                      className="p-1.5 text-on-surface-variant hover:text-error hover:bg-error-container/40 rounded-lg transition-colors inline-flex items-center"
                      title="Supprimer l'article"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
              {products.length === 0 ? (
                <tr>
                  <td colSpan={9} className="p-8 text-center text-on-surface-variant">
                    Aucun produit dans le catalogue. Cliquez sur « + Nouvel Article » ci-dessus pour en créer un.
                  </td>
                </tr>
              ) : filteredProducts.length === 0 ? (
                <tr>
                  <td colSpan={9} className="p-8 text-center text-on-surface-variant">
                    Aucun résultat pour cette recherche
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>

      {confirmDeleteModal}

      <CreateProductModal
        isOpen={isCreateProductOpen}
        onClose={() => {
          setIsCreateProductOpen(false);
          setFamilyToEdit(null);
          setProductToEdit(null);
        }}
        onSuccess={refresh}
        families={families}
        formulations={formulations}
        containerTypes={containerTypes}
        familyToEdit={familyToEdit}
        productToEdit={productToEdit}
        onSwitchToEdit={setProductToEdit}
      />

      <BarcodeLabelPrinter
        isOpen={isBarcodeLabelModalOpen}
        onClose={() => setIsBarcodeLabelModalOpen(false)}
        products={products}
      />
    </div>
  );
};

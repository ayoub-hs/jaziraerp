import React, { useState } from 'react';
import { AlertTriangle, Edit2, Layers, Plus, Scale, Search, Trash2, TrendingUp, X } from 'lucide-react';
import type { RawMaterial, Supplier } from '../../../types/index.js';
import { formatMoney, formatDateTime } from '../../../utils/formatters.js';
import { useConfirmDelete } from '../../../hooks/useConfirmDelete.js';
import { CreateMaterialModal } from '../CreateMaterialModal.js';
import { MaterialPriceHistoryModal } from '../MaterialPriceHistoryModal.js';

interface MaterialsTabProps {
  materials: RawMaterial[];
  suppliers: Supplier[];
  inventoryAdjustments: any[];
  stockMovements: any[];
  onRefreshData: () => void;
  onRefresh: () => void;
  onOpenCategories: () => void;
  onOpenInventoryAdjustment: (type: 'PRODUCT' | 'RAW_MATERIAL') => void;
}

export const MaterialsTab: React.FC<MaterialsTabProps> = ({
  materials,
  suppliers,
  inventoryAdjustments,
  stockMovements,
  onRefreshData,
  onRefresh,
  onOpenCategories,
  onOpenInventoryAdjustment
}) => {
  const { confirmDelete, confirmDeleteModal } = useConfirmDelete();
  const [materialsSearch, setMaterialsSearch] = useState('');
  const [materialsLowStockOnly, setMaterialsLowStockOnly] = useState(false);
  const [materialToEdit, setMaterialToEdit] = useState<RawMaterial | null>(null);
  const [isCreateMaterialOpen, setIsCreateMaterialOpen] = useState(false);
  const [materialForPriceHistory, setMaterialForPriceHistory] = useState<RawMaterial | null>(null);

  const refresh = () => {
    onRefreshData();
    onRefresh();
  };

  const handleDeleteMaterial = (mat: RawMaterial) => {
    confirmDelete({
      title: 'Supprimer la Matière Première',
      itemName: mat.name,
      message: `Êtes-vous sûr de vouloir supprimer "${mat.name}" ? Si elle est utilisée dans des formulations, lots, achats ou ajustements, la suppression sera refusée.`,
      onConfirm: async () => {
        const res = await fetch(`/api/materials/${mat.id}`, { method: 'DELETE' });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Échec de la suppression de la matière première');
        }
        refresh();
      }
    });
  };

  const handleDeleteAdjustment = (adj: any) => {
    confirmDelete({
      title: "Annuler & Supprimer l'Ajustement de Stock",
      itemName: `${adj.item_name} (${adj.quantity_delta > 0 ? `+${adj.quantity_delta}` : adj.quantity_delta})`,
      message: `Êtes-vous sûr de vouloir annuler et supprimer cet ajustement de stock ? La quantité en stock sera inversée de ${adj.quantity_delta > 0 ? `-${adj.quantity_delta}` : `+${Math.abs(adj.quantity_delta)}`}.`,
      onConfirm: async () => {
        const res = await fetch(`/api/inventory/adjustments/${adj.id}`, { method: 'DELETE' });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || "Échec de l'annulation de l'ajustement");
        }
        refresh();
      }
    });
  };

  const materialsLowStockCount = materials.filter(m => m.stock_quantity <= (m.low_stock_threshold || 0)).length;
  const filteredMaterials = materials.filter(m => {
    if (materialsLowStockOnly && m.stock_quantity > (m.low_stock_threshold || 0)) return false;
    if (materialsSearch.trim()) {
      const q = materialsSearch.toLowerCase().trim();
      const cat = (m.category || m.type || '').toLowerCase();
      const matchName = m.name?.toLowerCase().includes(q);
      const matchCat = cat.includes(q);
      if (!matchName && !matchCat) return false;
    }
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap justify-between items-center gap-3">
        <div>
          <h2 className="text-lg font-black text-on-surface">Matières Premières & Emballages</h2>
          <p className="text-xs text-on-surface-variant">Suivi des produits chimiques, emballages, coûts unitaires et stocks</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => onOpenInventoryAdjustment('RAW_MATERIAL')}
            className="flex items-center gap-1.5 bg-surface-container hover:bg-surface-bright text-on-surface text-xs font-bold px-3 py-2 rounded-xl transition-colors border border-surface-container-highest/60"
          >
            <Scale className="w-4 h-4 text-on-surface-variant" />
            Ajustement de Stock
          </button>
          <button
            type="button"
            onClick={() => onOpenCategories()}
            className="flex items-center gap-1.5 bg-secondary/10 hover:bg-secondary/20 text-secondary text-xs font-bold px-3 py-2 rounded-xl transition-colors border border-secondary/30"
          >
            <Layers className="w-4 h-4 text-secondary" />
            Gérer Catégories
          </button>
          <button
            onClick={() => {
              setMaterialToEdit(null);
              setIsCreateMaterialOpen(true);
            }}
            className="flex items-center gap-1.5 bg-primary hover:bg-primary/90 text-on-primary text-xs font-bold px-3.5 py-2 rounded-xl shadow-[0_0_15px_rgba(78,222,163,0.25)] transition-colors"
          >
            <Plus className="w-4 h-4" />
            + Nouvelle Matière
          </button>
        </div>
      </div>

      {/* Filter Bar (Search, Low Stock) */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-surface-container p-3 rounded-2xl border border-surface-container-highest/60">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="w-4 h-4 text-on-surface-variant absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Rechercher matière première, catégorie..."
            value={materialsSearch}
            onChange={e => setMaterialsSearch(e.target.value)}
            className="w-full pl-9 pr-8 py-2 bg-surface-container-lowest border border-surface-container-highest/60 text-on-surface rounded-xl text-xs outline-none focus:ring-1 focus:ring-primary"
          />
          {materialsSearch && (
            <button
              type="button"
              onClick={() => setMaterialsSearch('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-on-surface-variant hover:text-on-surface p-0.5"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setMaterialsLowStockOnly(prev => !prev)}
            className={`flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-xl transition-colors border ${
              materialsLowStockOnly
                ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                : 'bg-surface-container-high hover:bg-surface-bright text-on-surface border-surface-container-highest/60'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>Stock bas ({materialsLowStockCount})</span>
          </button>
        </div>
      </div>

      <div className="rounded-xl bg-surface-container border border-surface-container-highest/60 shadow-xl overflow-hidden flex flex-col max-h-[calc(100vh-280px)]">
        <div className="overflow-x-auto overflow-y-auto flex-1">
          <table className="w-full text-left border-collapse text-xs min-w-[700px]">
          <thead className="sticky top-0 bg-surface-container-high text-on-surface-variant font-semibold uppercase tracking-wider text-[11px] z-10 select-none border-b border-surface-container-highest/80">
            <tr>
              <th className="py-2.5 px-3">Matière Première</th>
              <th className="py-2.5 px-3">Catégorie</th>
              <th className="py-2.5 px-3">Unité</th>
              <th className="py-2.5 px-3 text-right">Coût / Unité</th>
              <th className="py-2.5 px-3 text-center">Stock</th>
              <th className="py-2.5 px-3">Dernier Fournisseur</th>
              <th className="py-2.5 px-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-surface-container-highest/40 text-on-surface">
            {filteredMaterials.map(m => {
              const cat = m.category || m.type || 'General';
              const cost = m.current_cost_per_unit ?? m.latest_purchase_cost ?? 0;
              return (
                <tr key={m.id} className="hover:bg-surface-container-high/40 transition-colors">
                  <td className="py-2 px-3 font-bold text-on-surface">{m.name}</td>
                  <td className="py-2 px-3">
                    <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-surface-container-high/60 text-on-surface border border-surface-container-highest/40 uppercase">
                      {cat}
                    </span>
                  </td>
                  <td className="py-2 px-3 text-on-surface-variant font-semibold">{m.unit}</td>
                  <td className="py-2 px-3 text-right font-mono font-bold text-primary tabular-nums">{formatMoney(cost)}</td>
                  <td className="py-2 px-3 text-center">
                    <span className={`px-2 py-0.5 rounded-full font-bold font-mono text-xs ${
                      m.stock_quantity <= (m.low_stock_threshold || 0) ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30' : 'bg-primary/10 text-primary border border-primary/20'
                    }`}>
                      {m.stock_quantity}
                    </span>
                  </td>
                  <td className="py-2 px-3 text-on-surface-variant">{m.latest_supplier_name || '—'}</td>
                  <td className="py-2 px-3 text-right space-x-1.5 whitespace-nowrap">
                    <button
                      onClick={() => {
                        setMaterialToEdit(m);
                        setIsCreateMaterialOpen(true);
                      }}
                      className="px-2.5 py-1 bg-surface-container-high hover:bg-surface-bright text-on-surface font-semibold rounded-lg text-xs inline-flex items-center gap-1 transition-colors border border-surface-container-highest/60"
                    >
                      <Edit2 className="w-3 h-3 text-on-surface-variant" />
                      Modifier
                    </button>
                    <button
                      onClick={() => setMaterialForPriceHistory(m)}
                      className="px-2.5 py-1 bg-secondary/10 hover:bg-secondary/20 text-secondary font-semibold rounded-lg text-xs inline-flex items-center gap-1 transition-colors border border-secondary/30"
                    >
                      <TrendingUp className="w-3 h-3 text-secondary" />
                      Historique Prix
                    </button>
                    <button
                      onClick={() => handleDeleteMaterial(m)}
                      className="p-1.5 text-on-surface-variant hover:text-error hover:bg-error-container/40 rounded-lg transition-colors inline-flex items-center"
                      title="Supprimer la matière"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              );
            })}
            {materials.length === 0 ? (
              <tr>
                <td colSpan={7} className="p-8 text-center text-on-surface-variant">
                  Aucune matière première enregistrée. Cliquez sur « + Nouvelle Matière » pour en ajouter une.
                </td>
              </tr>
            ) : filteredMaterials.length === 0 ? (
              <tr>
                <td colSpan={7} className="p-8 text-center text-on-surface-variant">
                  Aucun résultat pour cette recherche
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
        </div>
      </div>

      {/* Inventory Adjustments Audit Log */}
      <div className="rounded-xl bg-surface-container border border-surface-container-highest/60 shadow-xl overflow-hidden mt-6">
        <div className="px-5 py-3.5 border-b border-surface-container-highest/80 bg-surface-container-high flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Scale className="w-4 h-4 text-on-surface-variant" />
            <h3 className="font-bold text-xs text-on-surface uppercase tracking-wider">
              Journal des Ajustements de Stock ({inventoryAdjustments.length})
            </h3>
          </div>
        </div>
        <div className="overflow-x-auto max-h-72 overflow-y-auto">
          <table className="w-full text-left border-collapse text-xs min-w-[650px]">
            <thead className="sticky top-0 bg-surface-container-high text-on-surface-variant font-semibold uppercase tracking-wider text-[11px] z-10 select-none border-b border-surface-container-highest/80">
              <tr>
                <th className="py-2.5 px-3">Date</th>
                <th className="py-2.5 px-3">Type</th>
                <th className="py-2.5 px-3">Article / Matière</th>
                <th className="py-2.5 px-3">Motif</th>
                <th className="py-2.5 px-3 text-center">Écart</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-container-highest/40 text-on-surface">
              {inventoryAdjustments.map(adj => (
                <tr key={adj.id} className="hover:bg-surface-container-high/40 transition-colors">
                  <td className="py-2 px-3 text-on-surface-variant font-mono text-[11px]">{formatDateTime(adj.date || adj.created_at)}</td>
                  <td className="py-2 px-3">
                    <span className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${
                      adj.item_type === 'RAW_MATERIAL' ? 'bg-amber-500/10 text-amber-300 border-amber-500/30' : 'bg-primary/10 text-primary border border-primary/20'
                    }`}>
                      {adj.item_type}
                    </span>
                  </td>
                  <td className="py-2 px-3 font-bold text-on-surface">{adj.item_name || '—'}</td>
                  <td className="py-2 px-3 text-on-surface-variant">{adj.reason}</td>
                  <td className="py-2 px-3 text-center font-mono font-bold tabular-nums">
                    <span className={adj.quantity_delta >= 0 ? 'text-primary' : 'text-rose-400'}>
                      {adj.quantity_delta > 0 ? `+${adj.quantity_delta}` : adj.quantity_delta} {adj.unit_or_size || ''}
                    </span>
                  </td>
                  <td className="py-2 px-3 text-right">
                    <button
                      onClick={() => handleDeleteAdjustment(adj)}
                      className="p-1.5 text-on-surface-variant hover:text-error hover:bg-error-container/40 rounded-lg transition-colors inline-flex items-center"
                      title="Annuler & supprimer l'ajustement"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
              {inventoryAdjustments.length === 0 && (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-on-surface-variant">
                    Aucun ajustement de stock enregistré.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Unified stock movement ledger: every source that changes stock */}
      <div className="rounded-xl bg-surface-container border border-surface-container-highest/60 shadow-xl overflow-hidden mt-6">
        <div className="px-5 py-3.5 border-b border-surface-container-highest/80 bg-surface-container-high flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Scale className="w-4 h-4 text-on-surface-variant" />
            <h3 className="font-bold text-xs text-on-surface uppercase tracking-wider">
              Mouvements de Stock — Toutes Sources ({stockMovements.length})
            </h3>
          </div>
        </div>
        <div className="overflow-x-auto max-h-72 overflow-y-auto">
          <table className="w-full text-left border-collapse text-xs min-w-[650px]">
            <thead className="sticky top-0 bg-surface-container-high text-on-surface-variant font-semibold uppercase tracking-wider text-[11px] z-10 select-none border-b border-surface-container-highest/80">
              <tr>
                <th className="py-2.5 px-3">Date</th>
                <th className="py-2.5 px-3">Source</th>
                <th className="py-2.5 px-3">Article / Matière</th>
                <th className="py-2.5 px-3">Référence</th>
                <th className="py-2.5 px-3 text-center">Écart</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-container-highest/40 text-on-surface">
              {stockMovements.map(mov => (
                <tr key={`${mov.source}-${mov.id}`} className="hover:bg-surface-container-high/40 transition-colors">
                  <td className="py-2 px-3 text-on-surface-variant font-mono text-[11px]">{formatDateTime(mov.date)}</td>
                  <td className="py-2 px-3">
                    <span className="px-2 py-0.5 rounded text-[11px] font-semibold border bg-surface-container-high text-on-surface-variant border-surface-container-highest/60">
                      {mov.source}
                    </span>
                  </td>
                  <td className="py-2 px-3 font-bold text-on-surface">{mov.item_name || '—'}</td>
                  <td className="py-2 px-3 text-on-surface-variant">{mov.reference || '—'}</td>
                  <td className="py-2 px-3 text-center font-mono font-bold tabular-nums">
                    <span className={mov.quantity_delta >= 0 ? 'text-primary' : 'text-rose-400'}>
                      {mov.quantity_delta > 0 ? `+${mov.quantity_delta}` : mov.quantity_delta} {mov.unit || ''}
                    </span>
                  </td>
                </tr>
              ))}
              {stockMovements.length === 0 && (
                <tr>
                  <td colSpan={5} className="p-6 text-center text-on-surface-variant">
                    Aucun mouvement de stock enregistré.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      {confirmDeleteModal}

      <CreateMaterialModal
        isOpen={isCreateMaterialOpen}
        onClose={() => {
          setIsCreateMaterialOpen(false);
          setMaterialToEdit(null);
        }}
        onSuccess={refresh}
        suppliers={suppliers}
        materialToEdit={materialToEdit}
      />

      <MaterialPriceHistoryModal
        isOpen={Boolean(materialForPriceHistory)}
        material={materialForPriceHistory}
        onClose={() => setMaterialForPriceHistory(null)}
      />
    </div>
  );
};

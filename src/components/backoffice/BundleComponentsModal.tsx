import React, { useEffect, useState } from 'react';
import { AlertCircle, Boxes, Plus, RefreshCw, Shuffle, Trash2 } from 'lucide-react';
import { Modal } from '../shared/Modal.js';
import { NumericInput } from '../shared/NumericInput.js';
import { SkuSearchSelect } from './SkuSearchSelect.js';
import type { SkuCatalogItem } from '../../types/index.js';
import { useConfirmDelete } from '../../hooks/useConfirmDelete.js';
import { useBackButton } from '../../utils/backButton.js';

export interface BundleTarget {
  id: string;
  code: string;
  name: string;
  bundle_mode?: string | null;
}

interface BundleComponent {
  component_sku_id: string;
  qty_base: number;
  code: string;
  name: string;
  variant_label: string | null;
  base_uom: string;
  track_stock: number;
  stock_quantity: number;
}

/**
 * Component editor for VIRTUAL bundles. Sales explode these components into
 * stock moves; an empty bundle is rejected at checkout.
 */
export const BundleComponentsModal: React.FC<{ bundle: BundleTarget | null; onClose: () => void }> = ({
  bundle,
  onClose
}) => {
  useBackButton(() => {
    onClose();
    return true;
  }, Boolean(bundle));
  const { confirmDelete, confirmDeleteModal } = useConfirmDelete();

  const [components, setComponents] = useState<BundleComponent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedSku, setSelectedSku] = useState<SkuCatalogItem | null>(null);
  const [qty, setQty] = useState(1);
  const [adding, setAdding] = useState(false);
  const [substitutes, setSubstitutes] = useState<any[]>([]);
  const [subComponent, setSubComponent] = useState('');
  const [subSku, setSubSku] = useState<SkuCatalogItem | null>(null);
  const [subPriority, setSubPriority] = useState(1);
  const [addingSub, setAddingSub] = useState(false);

  const editable = bundle?.bundle_mode === 'VIRTUAL';

  const load = async () => {
    if (!bundle) return;
    setLoading(true);
    setError(null);
    try {
      const [itemsRes, subsRes] = await Promise.all([
        fetch(`/api/catalog-v2/bundles/${encodeURIComponent(bundle.id)}/items`),
        fetch(`/api/catalog-v2/bundles/${encodeURIComponent(bundle.id)}/substitutes`)
      ]);
      const data = await itemsRes.json().catch(() => []);
      if (!itemsRes.ok) throw new Error(data.error || 'Échec du chargement des composants.');
      setComponents(Array.isArray(data) ? data : []);
      const subs = await subsRes.json().catch(() => []);
      setSubstitutes(subsRes.ok && Array.isArray(subs) ? subs : []);
    } catch (err: any) {
      setError(err?.message || 'Échec du chargement des composants.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!bundle) return;
    setSelectedSku(null);
    setQty(1);
    setSubComponent('');
    setSubSku(null);
    setSubPriority(1);
    setError(null);
    void load();
  }, [bundle?.id]);

  const handleAdd = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!bundle || !selectedSku) {
      setError('Sélectionnez un article composant.');
      return;
    }
    if (!Number(qty) || Number(qty) <= 0) {
      setError('La quantité doit être supérieure à zéro.');
      return;
    }
    setAdding(true);
    setError(null);
    try {
      const res = await fetch(`/api/catalog-v2/bundles/${encodeURIComponent(bundle.id)}/items`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ component_sku_id: selectedSku.id, qty_base: Number(qty) })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Échec de l’ajout du composant.');
      setSelectedSku(null);
      setQty(1);
      await load();
    } catch (err: any) {
      setError(err?.message || 'Échec de l’ajout du composant.');
    } finally {
      setAdding(false);
    }
  };

  const handleAddSubstitute = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!bundle || !subComponent || !subSku) {
      setError('Sélectionnez le composant et son substitut.');
      return;
    }
    setAddingSub(true);
    setError(null);
    try {
      const res = await fetch(`/api/catalog-v2/bundles/${encodeURIComponent(bundle.id)}/substitutes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          component_sku_id: subComponent,
          substitute_sku_id: subSku.id,
          priority: Number(subPriority) || 1
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Ajout du substitut impossible.');
      setSubSku(null);
      setSubPriority(1);
      await load();
    } catch (err: any) {
      setError(err?.message || 'Ajout du substitut impossible.');
    } finally {
      setAddingSub(false);
    }
  };

  const handleRemoveSubstitute = async (substitute: any) => {
    if (!bundle) return;
    setError(null);
    try {
      const res = await fetch(
        `/api/catalog-v2/bundles/${encodeURIComponent(bundle.id)}/substitutes/${encodeURIComponent(substitute.id)}`,
        { method: 'DELETE' }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Retrait impossible.');
      await load();
    } catch (err: any) {
      setError(err?.message || 'Retrait impossible.');
    }
  };

  const handleRemove = (component: BundleComponent) => {
    if (!bundle) return;
    confirmDelete({
      title: 'Retirer un composant',
      itemName: `${component.name} (${component.code})`,
      message: 'Le composant est retiré du bundle. Le SKU lui-même n’est pas modifié.',
      onConfirm: async () => {
        try {
          const res = await fetch(
            `/api/catalog-v2/bundles/${encodeURIComponent(bundle.id)}/items/${encodeURIComponent(component.component_sku_id)}`,
            { method: 'DELETE' }
          );
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.error || 'Échec du retrait.');
          await load();
        } catch (err: any) {
          setError(err?.message || 'Échec du retrait.');
        }
      }
    });
  };

  if (!bundle) return null;

  return (
    <Modal
      isOpen={Boolean(bundle)}
      onClose={onClose}
      title={`Composants — ${bundle.code}`}
      size="md"
      mobileSheet
      footer={
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 rounded-xl bg-surface-container border border-surface-container-highest/60 text-xs font-bold"
          >
            Fermer
          </button>
        </div>
      }
    >
      <div className="space-y-4 text-xs">
        <div className="rounded-xl bg-surface-container-high/60 border border-surface-container-highest/60 p-3">
          <p className="font-bold text-on-surface">{bundle.name}</p>
          <p className="mt-0.5 text-on-surface-variant">
            {editable
              ? 'Bundle virtuel : la vente déduit chaque composant du stock. Un composant en rupture bloque la vente.'
              : 'Bundle assemblé : le stock est suivi sur le bundle lui-même. Les composants ne se modifient pas ici.'}
          </p>
        </div>

        {error && (
          <p role="alert" className="flex items-center gap-2 rounded-xl border border-error/30 bg-error-container/30 p-3 font-bold text-error">
            <AlertCircle className="w-4 h-4" /> {error}
          </p>
        )}

        <div className="overflow-x-auto rounded-xl border border-surface-container-highest/60">
          <table className="w-full text-left text-xs min-w-[420px]">
            <thead className="bg-surface-container-high text-on-surface-variant uppercase text-[10px]">
              <tr>
                <th className="p-2">Composant</th>
                <th className="p-2 text-right">Stock</th>
                <th className="p-2 text-right">Quantité</th>
                {editable && <th className="p-2 text-right">Retirer</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-container-highest/40">
              {components.map(component => (
                <tr key={component.component_sku_id}>
                  <td className="p-2">
                    <p className="font-bold text-on-surface">
                      {component.name}
                      {component.variant_label ? ` · ${component.variant_label}` : ''}
                    </p>
                    <p className="font-mono text-[10px] text-on-surface-variant">{component.code}</p>
                  </td>
                  <td className={`p-2 text-right font-mono ${component.stock_quantity > 0 ? '' : 'text-error'}`}>
                    {component.stock_quantity} {component.base_uom}
                  </td>
                  <td className="p-2 text-right font-mono font-bold">{component.qty_base}</td>
                  {editable && (
                    <td className="p-2 text-right">
                      <button
                        type="button"
                        onClick={() => handleRemove(component)}
                        aria-label={`Retirer ${component.code}`}
                        className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg bg-surface-container-high border border-surface-container-highest/60 hover:text-error"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
              {components.length === 0 && !loading && (
                <tr>
                  <td colSpan={editable ? 4 : 3} className="p-6 text-center text-on-surface-variant">
                    <Boxes className="w-6 h-6 mx-auto mb-1.5 opacity-40" />
                    {editable ? 'Aucun composant : la vente sera refusée.' : 'Aucun composant enregistré.'}
                  </td>
                </tr>
              )}
              {loading && components.length === 0 && (
                <tr>
                  <td colSpan={editable ? 4 : 3} className="p-6 text-center text-on-surface-variant">
                    <RefreshCw className="w-5 h-5 mx-auto mb-1.5 animate-spin text-primary" /> Chargement…
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {editable && (
          <form onSubmit={handleAdd} className="rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest p-3">
            <h3 className="font-bold uppercase tracking-wider text-on-surface-variant">Ajouter un composant</h3>
            <div className="mt-2 grid grid-cols-1 sm:grid-cols-[1fr_110px_auto] gap-2 items-end">
              <label className="block font-bold text-on-surface">
                Article
                <div className="mt-1">
                  <SkuSearchSelect
                    value={selectedSku?.id || ''}
                    ariaLabel="Article composant"
                    filter={sku => sku.id !== bundle.id}
                    onChange={setSelectedSku}
                  />
                </div>
              </label>
              <label className="block font-bold text-on-surface">
                Quantité
                <NumericInput
                  min={0.001}
                  step="any"
                  aria-label="Quantité du composant"
                  value={qty}
                  onValueChange={setQty}
                  className="mt-1 w-full min-h-[44px] px-2 rounded-xl border border-surface-container-highest/60 bg-surface-container text-right font-mono text-xs"
                />
              </label>
              <button
                type="submit"
                aria-label="Ajouter le composant"
                disabled={adding || !selectedSku}
                className="min-h-[44px] px-3 rounded-xl bg-primary-container text-on-primary-container font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-40"
              >
                <Plus className="w-4 h-4" /> Ajouter
              </button>
            </div>
          </form>
        )}

        {editable && (
          <section className="rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest p-3 space-y-2">
            <h3 className="font-bold uppercase tracking-wider text-on-surface-variant flex items-center gap-1.5">
              <Shuffle className="w-4 h-4" /> Substituts (rupture de composant)
            </h3>
            <p className="text-on-surface-variant">
              À la vente en ligne, si le composant manque, le premier substitut en stock (par priorité)
              est déduit à sa place. Les ventes hors-ligne rejouées gardent le composant d’origine.
            </p>
            <div className="space-y-1.5">
              {substitutes.map(substitute => (
                <div key={substitute.id} className="flex flex-wrap items-center justify-between gap-1.5 rounded-lg bg-surface-container p-2">
                  <span className="text-on-surface">
                    <span className="font-mono text-[10px] text-on-surface-variant">{substitute.component_code}</span>
                    {' → '}
                    <span className="font-bold">{substitute.substitute_name}</span>
                    <span className="font-mono text-[10px] text-on-surface-variant"> ({substitute.substitute_code})</span>
                    {' · '}
                    <span className="text-[10px]">priorité {substitute.priority} · stock {substitute.substitute_stock}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleRemoveSubstitute(substitute)}
                    aria-label={`Retirer le substitut ${substitute.substitute_code}`}
                    className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-lg bg-surface-container-high border border-surface-container-highest/60 hover:text-error"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
              {substitutes.length === 0 && (
                <p className="text-on-surface-variant text-[11px]">Aucun substitut.</p>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_80px_auto] gap-2 items-end">
              <label className="block font-bold text-on-surface">
                Composant
                <select
                  aria-label="Composant à substituer"
                  value={subComponent}
                  onChange={event => setSubComponent(event.target.value)}
                  className="mt-1 w-full min-h-[40px] px-2 rounded-xl border border-surface-container-highest/60 bg-surface-container text-xs text-on-surface"
                >
                  <option value="">Choisir…</option>
                  {components.map(component => (
                    <option key={component.component_sku_id} value={component.component_sku_id}>
                      {component.name} ({component.code})
                    </option>
                  ))}
                </select>
              </label>
              <label className="block font-bold text-on-surface">
                Substitut
                <div className="mt-1">
                  <SkuSearchSelect
                    value={subSku?.id || ''}
                    ariaLabel="SKU substitut"
                    filter={candidate =>
                      candidate.id !== bundle.id && candidate.id !== subComponent
                    }
                    onChange={setSubSku}
                  />
                </div>
              </label>
              <label className="block font-bold text-on-surface">
                Priorité
                <NumericInput
                  min={1}
                  step={1}
                  aria-label="Priorité du substitut"
                  value={subPriority}
                  onValueChange={setSubPriority}
                  className="mt-1 w-full min-h-[40px] px-2 rounded-xl border border-surface-container-highest/60 bg-surface-container text-right font-mono text-xs"
                />
              </label>
              <button
                type="button"
                aria-label="Ajouter le substitut"
                onClick={() => {
                  const form = document.getElementById('bundle-substitute-form') as HTMLFormElement | null;
                  form?.requestSubmit();
                }}
                disabled={addingSub || !subComponent || !subSku}
                className="min-h-[40px] px-3 rounded-xl bg-surface-container-high border border-surface-container-highest/60 font-bold disabled:opacity-40"
              >
                Ajouter
              </button>
            </div>
            <form id="bundle-substitute-form" onSubmit={handleAddSubstitute} className="hidden" />
          </section>
        )}
      </div>
      {confirmDeleteModal}
    </Modal>
  );
};

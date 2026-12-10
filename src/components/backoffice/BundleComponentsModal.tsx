import React, { useEffect, useState } from 'react';
import { AlertCircle, Boxes, Plus, RefreshCw, Trash2 } from 'lucide-react';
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

  const editable = bundle?.bundle_mode === 'VIRTUAL';

  const load = async () => {
    if (!bundle) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/catalog-v2/bundles/${encodeURIComponent(bundle.id)}/items`);
      const data = await res.json().catch(() => []);
      if (!res.ok) throw new Error(data.error || 'Échec du chargement des composants.');
      setComponents(Array.isArray(data) ? data : []);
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
                disabled={adding || !selectedSku}
                className="min-h-[44px] px-3 rounded-xl bg-primary-container text-on-primary-container font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-40"
              >
                <Plus className="w-4 h-4" /> Ajouter
              </button>
            </div>
          </form>
        )}
      </div>
      {confirmDeleteModal}
    </Modal>
  );
};

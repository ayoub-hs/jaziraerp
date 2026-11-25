import React, { useEffect, useState } from 'react';
import { AlertCircle, Archive, FlaskConical, Layers, Receipt, RefreshCw } from 'lucide-react';
import { formatDate, formatMoney } from '../../utils/formatters.js';
import type { RawMaterial } from '../../types/index.js';

interface ModuleArchivesViewProps {
  showManufacturing: boolean;
  showAccounting: boolean;
}

interface ProductionBatchRow {
  id: string;
  batch_number: string;
  date: string;
  target_product_name?: string;
  formulation_name?: string;
  units_produced?: number;
  batch_volume?: number | null;
  total_batch_cost?: number;
  cost_per_unit?: number;
}

interface ExpenseRow {
  id: string;
  date: string;
  category: string;
  amount: number;
  description?: string | null;
  payment_source?: string;
}

/**
 * Read-only history for modules that are intentionally switched off. The API
 * keeps historical reads available; this gives the operator a real UI path
 * without re-enabling write surfaces.
 */
export const ModuleArchivesView: React.FC<ModuleArchivesViewProps> = ({
  showManufacturing,
  showAccounting
}) => {
  const [materials, setMaterials] = useState<RawMaterial[]>([]);
  const [batches, setBatches] = useState<ProductionBatchRow[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    const requests: Promise<void>[] = [];
    if (showManufacturing) {
      requests.push(
        fetch('/api/catalog-v2/products?active=all&limit=10000')
          .then(async res => {
            if (!res.ok) throw new Error('matières premières');
            const models: any[] = await res.json();
            const rows: any[] = [];
            for (const model of Array.isArray(models) ? models : []) {
              if (model.stock_role !== 'RAW_MATERIAL') continue;
              for (const sku of model.skus || []) {
                rows.push({
                  id: sku.id,
                  name: model.name,
                  category: model.category_name,
                  unit: sku.base_uom,
                  stock_quantity: sku.stock_quantity ?? 0,
                  latest_purchase_cost: sku.cost_reference ?? 0
                });
              }
            }
            setMaterials(rows as any);
          }),
        fetch('/api/production/batches')
          .then(async res => {
            if (!res.ok) throw new Error('lots de production');
            const rows: any[] = await res.json();
            setBatches((Array.isArray(rows) ? rows : []).map(row => ({
              id: row.id,
              batch_number: row.id.slice(0, 8).toUpperCase(),
              date: row.created_at,
              target_product_name: [row.output_sku_name, row.output_variant_label].filter(Boolean).join(' · '),
              units_produced: row.qty_produced,
              cost_per_unit: 0
            })) as any);
          })
      );
    }
    if (showAccounting) {
      requests.push(
        fetch('/api/accounting/expenses')
          .then(async res => {
            if (!res.ok) throw new Error('dépenses');
            setExpenses(await res.json());
          })
      );
    }
    const results = await Promise.allSettled(requests);
    const failed = results.filter(result => result.status === 'rejected').length;
    if (failed > 0) {
      setError(`${failed} section(s) n'ont pas pu être chargées. Les autres archives restent disponibles.`);
    }
    setLoading(false);
  };

  useEffect(() => {
    void load();
  }, [showManufacturing, showAccounting]);

  return (
    <div className="space-y-5">
      <div className="bg-surface-container p-5 rounded-2xl border border-surface-container-highest/60 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-xl bg-primary/10 border border-primary/20 text-primary flex items-center justify-center">
            <Archive className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-black text-on-surface">Archives des modules désactivés</h1>
            <p className="text-xs text-on-surface-variant mt-0.5">
              Consultation seule. Aucune donnée n’est supprimée ; réactivez un module pour reprendre les opérations.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="min-h-[44px] px-4 rounded-xl border border-surface-container-highest/60 text-xs font-bold text-on-surface hover:bg-surface-container-high disabled:opacity-50 inline-flex items-center gap-1.5 self-start sm:self-auto"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          Actualiser
        </button>
      </div>

      <div className="p-3 rounded-xl border border-warning/30 bg-warning/10 text-warning text-xs font-semibold flex items-center gap-2">
        <AlertCircle className="w-4 h-4 shrink-0" />
        Les écritures sont bloquées pour ces modules. Les listes ci-dessous sont en lecture seule.
      </div>

      {error && (
        <div className="p-3 rounded-xl border border-error/30 bg-error/10 text-error text-xs font-semibold">
          {error}
        </div>
      )}

      {showManufacturing && (
        <>
          <section className="bg-surface-container rounded-2xl border border-surface-container-highest/60 overflow-hidden">
            <div className="px-4 py-3 border-b border-surface-container-highest/60 flex items-center gap-2">
              <FlaskConical className="w-4 h-4 text-primary" />
              <h2 className="text-sm font-black text-on-surface">Matières premières ({materials.length})</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-surface-container-high text-on-surface-variant uppercase tracking-wider">
                  <tr>
                    <th className="py-2.5 px-4">Matière</th>
                    <th className="py-2.5 px-4">Catégorie</th>
                    <th className="py-2.5 px-4 text-right">Stock</th>
                    <th className="py-2.5 px-4 text-right">Coût / unité</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-container-highest/40">
                  {materials.length === 0 ? (
                    <tr><td colSpan={4} className="py-8 text-center text-on-surface-variant">Aucune matière archivée.</td></tr>
                  ) : materials.map(material => (
                    <tr key={material.id}>
                      <td className="py-2.5 px-4 font-bold text-on-surface">{material.name}</td>
                      <td className="py-2.5 px-4 text-on-surface-variant">{material.category || material.type || '—'}</td>
                      <td className="py-2.5 px-4 text-right font-mono text-on-surface">{material.stock_quantity} {material.unit}</td>
                      <td className="py-2.5 px-4 text-right font-mono text-on-surface">{formatMoney(material.current_cost_per_unit || material.latest_purchase_cost || 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="bg-surface-container rounded-2xl border border-surface-container-highest/60 overflow-hidden">
            <div className="px-4 py-3 border-b border-surface-container-highest/60 flex items-center gap-2">
              <Layers className="w-4 h-4 text-primary" />
              <h2 className="text-sm font-black text-on-surface">Lots de production ({batches.length})</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-surface-container-high text-on-surface-variant uppercase tracking-wider">
                  <tr>
                    <th className="py-2.5 px-4">Lot</th>
                    <th className="py-2.5 px-4">Date</th>
                    <th className="py-2.5 px-4">Produit cible</th>
                    <th className="py-2.5 px-4 text-right">Unités</th>
                    <th className="py-2.5 px-4 text-right">Coût / unité</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-container-highest/40">
                  {batches.length === 0 ? (
                    <tr><td colSpan={5} className="py-8 text-center text-on-surface-variant">Aucun lot archivé.</td></tr>
                  ) : batches.map(batch => (
                    <tr key={batch.id}>
                      <td className="py-2.5 px-4 font-mono font-bold text-on-surface">{batch.batch_number}</td>
                      <td className="py-2.5 px-4 text-on-surface-variant">{formatDate(batch.date)}</td>
                      <td className="py-2.5 px-4 font-semibold text-on-surface">{batch.target_product_name || '—'}</td>
                      <td className="py-2.5 px-4 text-right font-mono text-on-surface">{batch.units_produced ?? '—'}</td>
                      <td className="py-2.5 px-4 text-right font-mono text-on-surface">{formatMoney(batch.cost_per_unit || 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {showAccounting && (
        <section className="bg-surface-container rounded-2xl border border-surface-container-highest/60 overflow-hidden">
          <div className="px-4 py-3 border-b border-surface-container-highest/60 flex items-center gap-2">
            <Receipt className="w-4 h-4 text-primary" />
            <h2 className="text-sm font-black text-on-surface">Dépenses ({expenses.length})</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-surface-container-high text-on-surface-variant uppercase tracking-wider">
                <tr>
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-4">Catégorie</th>
                  <th className="py-2.5 px-4">Libellé</th>
                  <th className="py-2.5 px-4 text-right">Montant</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-container-highest/40">
                {expenses.length === 0 ? (
                  <tr><td colSpan={4} className="py-8 text-center text-on-surface-variant">Aucune dépense archivée.</td></tr>
                ) : expenses.map(expense => (
                  <tr key={expense.id}>
                    <td className="py-2.5 px-4 text-on-surface-variant">{formatDate(expense.date)}</td>
                    <td className="py-2.5 px-4 font-semibold text-on-surface">{expense.category}</td>
                    <td className="py-2.5 px-4 text-on-surface-variant">{expense.description || '—'}</td>
                    <td className="py-2.5 px-4 text-right font-mono text-on-surface">{formatMoney(expense.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};

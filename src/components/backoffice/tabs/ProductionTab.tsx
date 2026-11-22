import React, { useState, useEffect, useCallback, useRef } from 'react';
import { AlertTriangle, Check, Edit2, FlaskConical, History, Plus } from 'lucide-react';
import type { Product, ProductFamily, Formulation, RawMaterial } from '../../../types/index.js';
import { formatMoney, formatDateTime } from '../../../utils/formatters.js';
import { CreateFormulationModal } from '../CreateFormulationModal.js';

interface ProductionTabProps {
  products: Product[];
  families: ProductFamily[];
  formulations: Formulation[];
  materials: RawMaterial[];
  onRefreshData: () => void;
  onRefresh: () => void;
  onOpenBatchCost: () => void;
  onOpenBatchDetail: (batchId: string) => void;
}

export const ProductionTab: React.FC<ProductionTabProps> = ({
  products,
  families,
  formulations,
  materials,
  onRefreshData,
  onRefresh,
  onOpenBatchCost,
  onOpenBatchDetail
}) => {
  const [productionBatches, setProductionBatches] = useState<any[]>([]);
  const [selectedFormulationId, setSelectedFormulationId] = useState('');
  const [batchVolume, setBatchVolume] = useState('100');
  const [targetProductId, setTargetProductId] = useState('');
  const [unitsProduced, setUnitsProduced] = useState('100');
  const [batchResult, setBatchResult] = useState<any>(null);
  const [isExecutingBatch, setIsExecutingBatch] = useState(false);
  const isExecutingBatchRef = useRef(false);
  const [isCreateFormulationOpen, setIsCreateFormulationOpen] = useState(false);
  const [formulationToEdit, setFormulationToEdit] = useState<Formulation | null>(null);

  const loadBatches = useCallback(async () => {
    try {
      const res = await fetch('/api/production/batches');
      if (res.ok) setProductionBatches(await res.json());
    } catch (err) {
      console.warn('Failed to load production batches:', err);
    }
  }, []);

  useEffect(() => {
    loadBatches();
  }, [loadBatches]);

  const handleRunBatchWizard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isExecutingBatchRef.current) return;
    if (!selectedFormulationId || !targetProductId) return;

    isExecutingBatchRef.current = true;
    setIsExecutingBatch(true);
    try {
      const res = await fetch('/api/production/batches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          formulation_id: selectedFormulationId,
          target_product_id: targetProductId,
          batch_volume: parseFloat(batchVolume),
          batch_volume_liters: parseFloat(batchVolume),
          units_produced: parseFloat(unitsProduced)
        })
      });
      if (res.ok) {
        setBatchResult(await res.json());
        onRefreshData();
        onRefresh();
        await loadBatches();
      } else {
        const data = await res.json().catch(() => ({}));
        setBatchResult({ error: data.error || `Échec de l'exécution du lot (${res.status})` });
      }
    } catch (err: any) {
      console.warn('Batch wizard failed:', err);
      setBatchResult({ error: err.message || "Échec de l'exécution du lot" });
    } finally {
      isExecutingBatchRef.current = false;
      setIsExecutingBatch(false);
    }
  };

  const refreshFormulations = () => {
    onRefreshData();
    onRefresh();
    void loadBatches();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap justify-between items-center gap-3">
        <div>
          <h2 className="text-lg font-black text-on-surface">Assistant de Production par Lots</h2>
          <p className="text-xs text-on-surface-variant">
            Fabriquez des articles finis avec déduction automatique des matières premières et calcul du coût unitaire
          </p>
        </div>
        <button
          onClick={() => setIsCreateFormulationOpen(true)}
          className="flex items-center gap-1.5 bg-primary hover:bg-primary/90 text-on-primary text-xs font-bold px-3.5 py-2 rounded-xl shadow-[0_0_15px_rgba(78,222,163,0.25)] transition-colors"
        >
          <Plus className="w-4 h-4" />
          + Nouvelle Recette
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Production Form */}
        <div className="rounded-xl bg-surface-container border border-surface-container-highest/60 p-5 shadow-xl">
          <form onSubmit={handleRunBatchWizard} className="space-y-4">
            {/* 1. Recipe Selection */}
            <div>
              <label htmlFor="wizard-recipe-select" className="block text-xs font-bold text-on-surface-variant mb-1 uppercase tracking-wider">
                1. Sélectionner la Recette *
              </label>
              <select
                id="wizard-recipe-select"
                value={selectedFormulationId}
                onChange={e => {
                  setSelectedFormulationId(e.target.value);
                  setTargetProductId('');
                }}
                required
                className="w-full text-xs font-semibold px-3 py-2 bg-surface-container-lowest text-on-surface border border-surface-container-highest/60 rounded-xl focus:ring-1 focus:ring-primary focus:outline-none"
              >
                <option value="" className="bg-surface-container text-on-surface">Choisir une recette...</option>
                {formulations.map(f => (
                  <option key={f.id} value={f.id} className="bg-surface-container text-on-surface">
                    {f.name} (Est. {formatMoney(f.cost_per_liter)} / L)
                  </option>
                ))}
              </select>
            </div>

            {/* 2. Target Product Selection */}
            <div>
              <label htmlFor="wizard-product-select" className="block text-xs font-bold text-on-surface-variant mb-1 uppercase tracking-wider">
                2. Article Produit à Réapprovisionner *
              </label>
              <select
                id="wizard-product-select"
                value={targetProductId}
                onChange={e => {
                  const newId = e.target.value;
                  setTargetProductId(newId);
                  const prod = products.find(p => p.id === newId);
                  const selForm = formulations.find(f => f.id === selectedFormulationId);
                  const yUnit = (selForm as any)?.base_yield_unit || 'L';
                  const isPiece = ['pcs', 'piece', 'pieces', 'unit', 'unite', 'unites'].includes(String(yUnit).toLowerCase());
                  const effectiveSize = (prod?.size_volume && prod.size_volume > 0)
                    ? prod.size_volume
                    : (isPiece ? 1 : null);
                  if (effectiveSize) {
                    const v = parseFloat(batchVolume);
                    if (!isNaN(v) && v > 0) {
                      const u = Math.round((v / effectiveSize) * 1000) / 1000;
                      setUnitsProduced(String(u));
                    }
                  }
                }}
                required
                className="w-full text-xs font-semibold px-3 py-2 bg-surface-container-lowest text-on-surface border border-surface-container-highest/60 rounded-xl focus:ring-1 focus:ring-primary focus:outline-none"
              >
                <option value="" className="bg-surface-container text-on-surface">Choisir l'article fini à réapprovisionner...</option>
                {(() => {
                  const familyById = new Map((families || []).map(f => [f.id, f]));
                  const linkedProducts = products.filter(p => {
                    const fam = p.family_id ? familyById.get(p.family_id) : undefined;
                    const isMfg = fam ? fam.type === 'MANUFACTURED' : (p.product_type === 'MANUFACTURED' || !p.product_type);
                    return isMfg && Boolean(selectedFormulationId && fam?.formulation_id === selectedFormulationId);
                  });
                  const otherMfgProducts = products.filter(p => {
                    const fam = p.family_id ? familyById.get(p.family_id) : undefined;
                    const isMfg = fam ? fam.type === 'MANUFACTURED' : (p.product_type === 'MANUFACTURED' || !p.product_type);
                    return isMfg && (!selectedFormulationId || fam?.formulation_id !== selectedFormulationId);
                  });

                  return (
                    <>
                      {linkedProducts.length > 0 && (
                        <optgroup label="Produits liés à cette recette" className="bg-surface-container text-on-surface">
                          {linkedProducts.map(p => (
                            <option key={p.id} value={p.id} className="bg-surface-container text-on-surface">
                              {p.name} ({p.size_label || 'Pièce'}) — Stock: {p.stock_quantity}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {otherMfgProducts.length > 0 && (
                        <optgroup label={linkedProducts.length > 0 ? "Autres produits fabriqués" : "Tous les produits fabriqués"} className="bg-surface-container text-on-surface">
                          {otherMfgProducts.map(p => (
                            <option key={p.id} value={p.id} className="bg-surface-container text-on-surface">
                              {p.name} ({p.size_label || 'Pièce'}) — Stock: {p.stock_quantity}
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </>
                  );
                })()}
              </select>

              {/* Missing size warning or size volume used */}
              {(() => {
                const selectedTargetProduct = products.find(p => p.id === targetProductId);
                const selectedFormulation = formulations.find(f => f.id === selectedFormulationId);
                const yieldUnit = (selectedFormulation as any)?.base_yield_unit || 'L';
                const isPieceUnit = ['pcs', 'piece', 'pieces', 'unit', 'unite', 'unites'].includes(String(yieldUnit).toLowerCase());

                if (selectedTargetProduct) {
                  if (selectedTargetProduct.size_volume !== null && selectedTargetProduct.size_volume !== undefined && selectedTargetProduct.size_volume > 0) {
                    return (
                      <div className="text-[11px] text-primary font-bold bg-primary/10 px-2.5 py-1 rounded-lg border border-primary/20 inline-flex items-center gap-1.5 mt-1.5">
                        Format unitaire utilisé : {selectedTargetProduct.size_volume} {yieldUnit}
                      </div>
                    );
                  } else if (isPieceUnit) {
                    return (
                      <div className="text-[11px] text-primary font-bold bg-primary/10 px-2.5 py-1 rounded-lg border border-primary/20 inline-flex items-center gap-1.5 mt-1.5">
                        Format unitaire utilisé : 1
                      </div>
                    );
                  } else {
                    return (
                      <div className="p-3 bg-amber-500/10 border border-amber-500/30 text-amber-200 rounded-xl text-xs flex items-center justify-between mt-2">
                        <span className="flex items-center gap-1.5 font-semibold">
                          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                          Format manquant : cet article n'a aucun volume unitaire configuré.
                        </span>
                        <button
                          type="button"
                          onClick={() => onOpenBatchCost()}
                          className="font-bold underline text-secondary hover:text-secondary-bright ml-2 shrink-0 text-xs"
                        >
                          Tailles & Coûts
                        </button>
                      </div>
                    );
                  }
                }

                if (selectedFormulationId) {
                  const familyById = new Map((families || []).map(f => [f.id, f]));
                  const hasLinked = products.some(p => {
                    const fam = p.family_id ? familyById.get(p.family_id) : undefined;
                    return fam && fam.type === 'MANUFACTURED' && fam.formulation_id === selectedFormulationId;
                  });
                  if (!hasLinked) {
                    return (
                      <p className="text-[11px] text-amber-300 font-semibold mt-1">
                        ℹ️ Cette formule n'est pas encore liée à une famille spécifique. Vous pouvez choisir n'importe quel produit fabriqué ci-dessus.
                      </p>
                    );
                  }
                }
                return null;
              })()}
            </div>

            {/* 3. Batch Volume & Units Produced with Bi-Directional Derivation */}
            {(() => {
              const selectedFormulation = formulations.find(f => f.id === selectedFormulationId);
              const selectedTargetProduct = products.find(p => p.id === targetProductId);
              const yieldUnit = (selectedFormulation as any)?.base_yield_unit || 'L';
              const isPieceUnit = ['pcs', 'piece', 'pieces', 'unit', 'unite', 'unites'].includes(String(yieldUnit).toLowerCase());
              const effectiveSize = (selectedTargetProduct?.size_volume && selectedTargetProduct.size_volume > 0)
                ? selectedTargetProduct.size_volume
                : (isPieceUnit ? 1 : null);
              const volumeUnitLabel = isPieceUnit ? 'Pièces' : yieldUnit === 'kg' ? 'Kilogrammes' : 'Litres';

              return (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="wizard-batch-volume" className="block text-xs font-bold text-on-surface-variant mb-1 uppercase tracking-wider">
                      Volume du Lot ({volumeUnitLabel}) *
                    </label>
                    <input
                      id="wizard-batch-volume"
                      type="number"
                      step="any"
                      min="0.001"
                      required
                      value={batchVolume}
                      onChange={e => {
                        const newVol = e.target.value;
                        setBatchVolume(newVol);
                        if (effectiveSize && effectiveSize > 0) {
                          const v = parseFloat(newVol);
                          if (!isNaN(v) && v > 0) {
                            const u = Math.round((v / effectiveSize) * 1000) / 1000;
                            setUnitsProduced(String(u));
                          }
                        }
                      }}
                      className="w-full text-xs font-bold font-mono px-3 py-2 bg-surface-container-lowest text-on-surface border border-surface-container-highest/60 rounded-xl focus:ring-1 focus:ring-primary focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="wizard-units-produced" className="block text-xs font-bold text-on-surface-variant mb-1 uppercase tracking-wider">
                      Unités Produites *
                    </label>
                    <input
                      id="wizard-units-produced"
                      type="number"
                      step="any"
                      min="0.001"
                      required
                      value={unitsProduced}
                      onChange={e => {
                        const newUnits = e.target.value;
                        setUnitsProduced(newUnits);
                        if (effectiveSize && effectiveSize > 0) {
                          const u = parseFloat(newUnits);
                          if (!isNaN(u) && u > 0) {
                            const v = Math.round((u * effectiveSize) * 1000) / 1000;
                            setBatchVolume(String(v));
                          }
                        }
                      }}
                      className="w-full text-xs font-bold font-mono px-3 py-2 bg-surface-container-lowest text-on-surface border border-surface-container-highest/60 rounded-xl focus:ring-1 focus:ring-primary focus:outline-none"
                    />
                  </div>
                </div>
              );
            })()}

            <button
              type="submit"
              disabled={isExecutingBatch || (() => {
                const p = products.find(x => x.id === targetProductId);
                const f = formulations.find(x => x.id === selectedFormulationId);
                const unit = (f as any)?.base_yield_unit || 'L';
                const isPiece = ['pcs', 'piece', 'pieces', 'unit', 'unite', 'unites'].includes(String(unit).toLowerCase());
                if (isPiece) return false;
                return Boolean(p && (p.size_volume === null || p.size_volume === undefined || p.size_volume <= 0));
              })()}
              className="w-full py-3 bg-primary hover:bg-primary/90 disabled:opacity-50 text-on-primary font-bold rounded-xl shadow-[0_0_15px_rgba(78,222,163,0.25)] text-xs transition-colors flex items-center justify-center gap-1.5"
            >
              <FlaskConical className="w-4 h-4" />
              {isExecutingBatch ? 'Production en cours...' : 'Lancer la Production du Lot'}
            </button>
          </form>
        </div>

        {/* Batch Execution Results */}
        <div className="rounded-xl bg-surface-container border border-surface-container-highest/60 p-5 shadow-xl flex flex-col justify-center">
          {batchResult ? (
            batchResult.error ? (
              <div className="p-3 bg-error-container text-on-error-container rounded-xl text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-error" />
                <span>{batchResult.error}</span>
              </div>
            ) : (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-primary font-bold text-sm">
                <Check className="w-5 h-5" />
                <span>Lot fabriqué avec succès !</span>
              </div>
              <div className="bg-surface-container-lowest p-3 rounded-xl border border-surface-container-highest/60 text-xs space-y-1 font-mono text-on-surface">
                <div>Numéro de Lot : <span className="font-bold text-primary">{batchResult.batch_number}</span></div>
                <div>Coût Total : <span className="font-bold tabular-nums">{formatMoney(batchResult.total_batch_cost)}</span></div>
                <div>Coût / Unité : <span className="font-bold text-primary tabular-nums">{formatMoney(batchResult.cost_per_unit)}</span></div>
              </div>
              {((batchResult.negative_stock_warnings && batchResult.negative_stock_warnings.length > 0) ||
                (batchResult.warnings && batchResult.warnings.length > 0)) && (
                <div className="bg-amber-500/10 border border-amber-500/30 p-3.5 rounded-xl text-xs text-amber-200 space-y-2">
                  <span className="font-bold block flex items-center gap-1.5 text-amber-400">
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                    Avertissements de déficit de stock (passé en négatif) :
                  </span>
                  <div className="space-y-1 pl-1">
                    {(batchResult.negative_stock_warnings || []).map((w: any, i: number) => (
                      <div key={i} className="text-pos-badge font-mono text-on-surface">
                        • <span className="font-sans font-bold text-on-surface">{w.material_name}</span> : Requis {w.quantity_required} {w.unit}, Disponible {w.current_stock} {w.unit} (Déficit : <span className="text-rose-400 font-bold">{w.deficit} {w.unit}</span>)
                      </div>
                    ))}
                    {(!batchResult.negative_stock_warnings && batchResult.warnings) &&
                      batchResult.warnings.map((w: string, i: number) => (
                        <div key={i} className="text-pos-badge text-on-surface">• {w}</div>
                      ))}
                  </div>
                </div>
              )}
            </div>
          )) : (
            <div className="text-center text-on-surface-variant text-xs py-12">
              Remplissez le formulaire à gauche pour lancer une production.
            </div>
          )}
        </div>
      </div>

      {/* Saved Formulations / Recipes */}
      <div className="rounded-xl bg-surface-container border border-surface-container-highest/60 p-5 shadow-xl space-y-3">
        <div className="flex justify-between items-center">
          <h3 className="text-xs font-bold text-on-surface uppercase tracking-wider">
            Formulations & Recettes Configurées ({formulations.length})
          </h3>
          <span className="text-[11px] text-on-surface-variant">Modifier les composants, proportions ou prévisualiser les coûts de revient</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {formulations.map(f => (
            <div key={f.id} className="p-3 bg-surface-container-high/60 border border-surface-container-highest/40 rounded-xl flex items-center justify-between">
              <div>
                <h4 className="font-bold text-xs text-on-surface">{f.name}</h4>
                <p className="text-[11px] text-on-surface-variant">
                  Base: <span className="font-semibold text-on-surface">{f.base_volume || (f as any).base_volume_liters || 100}L</span> • Est: <span className="font-bold font-mono text-primary tabular-nums">{formatMoney(f.cost_per_liter)}/L</span>
                </p>
              </div>
              <button
                onClick={() => {
                  setFormulationToEdit(f);
                  setIsCreateFormulationOpen(true);
                }}
                className="px-2.5 py-1 bg-surface-container hover:bg-surface-bright text-on-surface font-semibold rounded-lg border border-surface-container-highest/60 text-xs flex items-center gap-1 transition-colors"
              >
                <Edit2 className="w-3 h-3 text-on-surface-variant" />
                Consulter / Modifier
              </button>
            </div>
          ))}
          {formulations.length === 0 && (
            <div className="col-span-3 text-center py-6 text-on-surface-variant text-xs">
              Aucune recette configurée. Cliquez sur « + Nouvelle Recette » pour en créer une.
            </div>
          )}
        </div>
      </div>

      {/* Production Batch History Table */}
      <div className="rounded-xl bg-surface-container border border-surface-container-highest/60 shadow-xl overflow-hidden flex flex-col max-h-[calc(100vh-280px)]">
        <div className="px-5 py-3.5 border-b border-surface-container-highest/80 bg-surface-container-high flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-primary" />
            <h3 className="font-bold text-xs text-on-surface uppercase tracking-wider">
              Historique des Lots de Production ({productionBatches.length})
            </h3>
          </div>
        </div>
        <div className="overflow-x-auto overflow-y-auto flex-1">
          <table className="w-full text-left border-collapse text-xs min-w-[700px]">
            <thead className="sticky top-0 bg-surface-container-high text-on-surface-variant font-semibold uppercase tracking-wider text-[11px] z-10 select-none border-b border-surface-container-highest/80">
              <tr>
                <th className="py-2.5 px-3">N° Lot</th>
                <th className="py-2.5 px-3">Date</th>
                <th className="py-2.5 px-3">Recette</th>
                <th className="py-2.5 px-3">Article Réapprovisionné</th>
                <th className="py-2.5 px-3 text-center">Volume Lot</th>
                <th className="py-2.5 px-3 text-center">Unités Produites</th>
                <th className="py-2.5 px-3 text-right">Coût / Unité</th>
                <th className="py-2.5 px-3 text-right">Coût Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-container-highest/40 text-on-surface">
              {productionBatches.map(b => (
                <tr
                  key={b.id}
                  className="hover:bg-surface-container-high/40 transition-colors cursor-pointer"
                  onClick={() => onOpenBatchDetail(b.id)}
                  title="Voir le détail du lot"
                >
                  <td className="py-2 px-3 font-mono font-bold text-primary">{b.batch_number}</td>
                  <td className="py-2 px-3 text-on-surface-variant font-mono text-[11px]">{formatDateTime(b.date || b.created_at)}</td>
                  <td className="py-2 px-3 font-semibold text-on-surface">{b.formulation_name}</td>
                  <td className="py-2 px-3 font-bold text-on-surface">{b.target_product_name} {b.size_label ? `(${b.size_label})` : ''}</td>
                  <td className="py-2 px-3 text-center font-mono font-bold text-on-surface tabular-nums">
                    {b.batch_volume !== null && b.batch_volume !== undefined
                      ? `${b.batch_volume} ${b.formulation_base_unit || (b as any).base_yield_unit || 'L'}`
                      : '—'}
                  </td>
                  <td className="py-2 px-3 text-center font-mono font-bold text-on-surface tabular-nums">{b.units_produced}</td>
                  <td className="py-2 px-3 text-right font-mono font-bold text-primary tabular-nums">{formatMoney(b.cost_per_unit)}</td>
                  <td className="py-2 px-3 text-right font-mono font-bold text-on-surface tabular-nums">{formatMoney(b.total_batch_cost)}</td>
                </tr>
              ))}
              {productionBatches.length === 0 && (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-on-surface-variant">
                    Aucun lot de production enregistré. Lancez un lot via l'assistant ci-dessus.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      <CreateFormulationModal
        isOpen={isCreateFormulationOpen}
        onClose={() => {
          setIsCreateFormulationOpen(false);
          setFormulationToEdit(null);
        }}
        onSuccess={refreshFormulations}
        materials={materials}
        formulationToEdit={formulationToEdit}
      />
    </div>
  );
};

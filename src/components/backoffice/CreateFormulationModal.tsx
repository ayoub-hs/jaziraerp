import React, { useState, useEffect, useMemo } from 'react';
import { X, Layers, Plus, Trash2, AlertCircle, Calculator, Eye, Play, AlertTriangle } from 'lucide-react';
import type { RawMaterial, Formulation } from '../../types/index.js';
import { formatMoney } from '../../utils/formatters.js';
import { useBackButton } from '../../utils/backButton.js';

interface CreateFormulationModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  materials: RawMaterial[];
  formulationToEdit?: Formulation | null;
}

interface RecipeItemRow {
  id: string;
  material_id: string;
  quantity_required: string;
}

export const CreateFormulationModal: React.FC<CreateFormulationModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  materials,
  formulationToEdit
}) => {
  const [name, setName] = useState('');
  const [baseYieldQuantity, setBaseYieldQuantity] = useState('100');
  const [baseYieldUnit, setBaseYieldUnit] = useState('L');
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<RecipeItemRow[]>([
    { id: '1', material_id: materials[0]?.id || '', quantity_required: '10' }
  ]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  // Batch preview state
  const [previewUnits, setPreviewUnits] = useState('100');
  const [previewData, setPreviewData] = useState<any>(null);
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const [showPreviewModal, setShowPreviewModal] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setError(null);
      setPreviewData(null);
      setShowPreviewModal(false);

      if (formulationToEdit) {
        setName(formulationToEdit.name);
        setBaseYieldQuantity(String((formulationToEdit as any).base_yield_quantity || formulationToEdit.base_volume || 100));
        setBaseYieldUnit((formulationToEdit as any).base_yield_unit || 'L');
        setNotes(formulationToEdit.notes || '');
        setPreviewUnits(String((formulationToEdit as any).base_yield_quantity || formulationToEdit.base_volume || 100));

        // Fetch formulation recipe items with costing
        fetch(`/api/formulations/${formulationToEdit.id}`)
          .then(res => res.json())
          .then(data => {
            if (data.items && Array.isArray(data.items)) {
              setItems(
                data.items.map((item: any, idx: number) => ({
                  id: item.id || String(idx + 1),
                  material_id: item.material_id,
                  quantity_required: String(item.quantity_required)
                }))
              );
            }
          })
          .catch(() => setError('Erreur de chargement des composants de la formule'));
      } else {
        setName('');
        setBaseYieldQuantity('100');
        setBaseYieldUnit('L');
        setNotes('');
        setItems([
          { id: '1', material_id: materials[0]?.id || '', quantity_required: '10' }
        ]);
      }
    }
  }, [isOpen, formulationToEdit, materials]);

  // Add new ingredient row
  const handleAddIngredient = () => {
    setItems(prev => [
      ...prev,
      { id: String(Date.now()), material_id: materials[0]?.id || '', quantity_required: '1' }
    ]);
  };

  // Remove row
  const handleRemoveIngredient = (id: string) => {
    setItems(prev => prev.filter(item => item.id !== id));
  };

  // Update row
  const handleUpdateItem = (id: string, field: 'material_id' | 'quantity_required', value: string) => {
    setItems(prev => prev.map(item => item.id === id ? { ...item, [field]: value } : item));
  };

  // Live Recipe Cost calculation
  const recipeCostSummary = useMemo(() => {
    let totalCost = 0;
    const yieldQty = parseFloat(baseYieldQuantity) || 1;

    items.forEach(item => {
      const mat = materials.find(m => m.id === item.material_id);
      const qty = parseFloat(item.quantity_required) || 0;
      const unitCost = mat?.current_cost_per_unit ?? mat?.latest_purchase_cost ?? 0;
      totalCost += qty * unitCost;
    });

    const costPerUnit = yieldQty > 0 ? totalCost / yieldQty : 0;
    return {
      totalCost,
      costPerUnit
    };
  }, [items, materials, baseYieldQuantity]);

  const handlePreviewBatch = async () => {
    setError(null);
    setIsPreviewLoading(true);
    try {
      const units = parseFloat(previewUnits) || 1;
      if (formulationToEdit) {
        const res = await fetch(`/api/formulations/${formulationToEdit.id}/preview-batch?target_units=${units}`);
        if (!res.ok) {
          const d = await res.json();
          throw new Error(d.error || 'Échec du calcul de simulation de lot');
        }
        const data = await res.json();
        setPreviewData(data);
      } else {
        // Compute client preview for unsaved formulation
        const baseYield = parseFloat(baseYieldQuantity) || 1;
        const factor = units / baseYield;
        let totalCost = 0;
        const ingredients = items.map(i => {
          const mat = materials.find(m => m.id === i.material_id);
          const req = (parseFloat(i.quantity_required) || 0) * factor;
          const unitCost = mat?.current_cost_per_unit ?? mat?.latest_purchase_cost ?? 0;
          const cost = req * unitCost;
          totalCost += cost;
          const curStock = mat?.stock_quantity ?? 0;
          return {
            material_id: i.material_id,
            material_name: mat?.name || 'Inconnu',
            material_unit: mat?.unit || 'kg',
            quantity_consumed: req,
            unit_cost: unitCost,
            total_cost: cost,
            current_stock: curStock,
            remaining_stock_after_batch: curStock - req
          };
        });
        setPreviewData({
          targetOutputUnits: units,
          scalingFactor: factor,
          totalBatchCost: totalCost,
          costPerUnit: units > 0 ? totalCost / units : 0,
          ingredients
        });
      }
      setShowPreviewModal(true);
    } catch (err: any) {
      setError(err.message || 'Erreur lors du calcul de la simulation');
    } finally {
      setIsPreviewLoading(false);
    }
  };

  const handleDelete = async () => {
    if (!formulationToEdit) return;
    if (!window.confirm(`Supprimer la formule "${formulationToEdit.name}" ? Cette action est irréversible.`)) {
      return;
    }

    try {
      setIsDeleting(true);
      setError(null);
      const res = await fetch(`/api/formulations/${formulationToEdit.id}`, {
        method: 'DELETE'
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.error || 'Échec de la suppression de la formule');
      }
      onSuccess();
      onClose();
    } catch (err: any) {
      setError(err.message || 'Erreur lors de la suppression de la formule');
    } finally {
      setIsDeleting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const finalName = name.trim();
    if (!finalName) {
      setError('Le nom de la formule est requis');
      return;
    }

    const validItems = items
      .filter(i => i.material_id && parseFloat(i.quantity_required) > 0)
      .map(i => ({
        material_id: i.material_id,
        quantity_required: parseFloat(i.quantity_required)
      }));

    if (validItems.length === 0) {
      setError('Au moins un ingrédient avec une quantité > 0 est requis');
      return;
    }

    setIsSubmitting(true);
    try {
      const url = formulationToEdit ? `/api/formulations/${formulationToEdit.id}` : '/api/formulations';
      const method = formulationToEdit ? 'PUT' : 'POST';

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: finalName,
          notes: notes.trim(),
          base_yield_quantity: parseFloat(baseYieldQuantity) || 1,
          base_yield_unit: baseYieldUnit.trim() || 'L',
          items: validItems
        })
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Échec de ${formulationToEdit ? 'la mise à jour' : 'la création'} de la formule`);
      }

      onSuccess();
      onClose();
    } catch (err: any) {
      setError(err.message || "Erreur lors de l'enregistrement de la formule");
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div className="bg-surface-container rounded-2xl shadow-xl max-w-3xl w-full max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] overflow-hidden border border-surface-container-highest/60 flex flex-col">
        {/* Modal Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-surface-container-highest/60 bg-surface-container-low shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-primary/10 text-primary flex items-center justify-center">
              <Layers className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-black text-on-surface">
                {formulationToEdit ? 'Modifier la Formule de Production' : 'Créer une Formule de Production'}
              </h3>
              <p className="text-pos-badge text-on-surface-variant">
                {formulationToEdit ? 'Consulter, modifier les composants, simuler un lot ou supprimer la formule' : 'Définir les ingrédients, le rendement et le coût de référence'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center text-on-surface-variant hover:text-on-surface rounded-lg hover:bg-surface-container-high transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body */}
        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
          <div className="p-5 space-y-4 overflow-y-auto flex-1 min-h-0">
          {error && (
            <div className="p-3 bg-rose-500/10 border border-rose-500/20 text-rose-400 rounded-xl text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {materials.length === 0 && (
            <div className="p-3 bg-amber-500/10 border border-amber-500/20 text-amber-300 rounded-xl text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-amber-400" />
              <span>Aucune matière première trouvée. Veuillez d'abord enregistrer des matières premières ou emballages dans le module Matières pour composer cette recette.</span>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="md:col-span-2">
              <label className="block text-xs font-bold text-on-surface-variant mb-1">
                Nom de la Formule *
              </label>
              <input
                type="text"
                required
                placeholder="ex. Nettoyant Sol Lavande Standard, Javel 12°..."
                value={name}
                onChange={e => setName(e.target.value)}
                className="w-full text-xs font-semibold px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface placeholder:text-outline-variant/60 rounded-xl focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-bold text-on-surface-variant mb-1">
                  Rendement de Base *
                </label>
                <input
                  type="number"
                  step="any"
                  min="0.1"
                  required
                  value={baseYieldQuantity}
                  onChange={e => setBaseYieldQuantity(e.target.value)}
                  className="w-full text-xs font-bold font-mono px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-on-surface-variant mb-1">
                  Unité *
                </label>
                <select
                  value={baseYieldUnit}
                  onChange={e => setBaseYieldUnit(e.target.value)}
                  className="w-full text-xs font-semibold px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none"
                >
                  <option value="L" className="bg-surface-container text-on-surface">Litres (L)</option>
                  <option value="kg" className="bg-surface-container text-on-surface">Kilogrammes (kg)</option>
                  <option value="pcs" className="bg-surface-container text-on-surface">Pièces (pcs)</option>
                </select>
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-on-surface-variant mb-1">
              Instructions de Fabrication / Notes
            </label>
            <input
              type="text"
              placeholder="ex. Diluer le tensioactif, mélanger à 40°C, ajouter le colorant en dernier..."
              value={notes}
              onChange={e => setNotes(e.target.value)}
              className="w-full text-xs font-semibold px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface placeholder:text-outline-variant/60 rounded-xl focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none"
            />
          </div>

          {/* Recipe Ingredients Table */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-on-surface flex items-center gap-1.5">
                <span>Ingrédients & Emballages de la Formule ({items.length})</span>
              </label>
              <button
                type="button"
                onClick={handleAddIngredient}
                className="flex items-center gap-1 text-primary hover:text-primary-hover text-xs font-bold bg-primary/10 hover:bg-primary/20 px-2.5 py-1 rounded-lg transition-colors border border-primary/20"
              >
                <Plus className="w-3.5 h-3.5" />
                Ajouter un Ingrédient
              </button>
            </div>

            <div className="border border-surface-container-highest/60 rounded-xl overflow-hidden">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-surface-container-high border-b border-surface-container-highest/60 text-pos-caption font-bold text-on-surface-variant uppercase">
                    <th className="p-2.5">Matière Première / Composant</th>
                    <th className="p-2.5 w-32">Qté / Rendement de Base</th>
                    <th className="p-2.5 text-right w-24">Coût Unitaire</th>
                    <th className="p-2.5 text-right w-28">Sous-total Coût</th>
                    <th className="p-2.5 text-center w-12"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-container-highest/60">
                  {items.map((item, index) => {
                    const mat = materials.find(m => m.id === item.material_id);
                    const qty = parseFloat(item.quantity_required) || 0;
                    const unitCost = mat?.current_cost_per_unit ?? mat?.latest_purchase_cost ?? 0;
                    const subtotal = qty * unitCost;

                    return (
                      <tr key={item.id} className="hover:bg-surface-container-high/50 transition-colors">
                        <td className="p-2">
                          <select
                            value={item.material_id}
                            onChange={e => handleUpdateItem(item.id, 'material_id', e.target.value)}
                            className="w-full text-xs font-semibold px-2 py-1.5 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-lg focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none"
                          >
                            <option value="" className="bg-surface-container text-on-surface">-- Choisir une matière --</option>
                            {materials.map(m => (
                              <option key={m.id} value={m.id} className="bg-surface-container text-on-surface">
                                {m.name} ({m.unit}) — Stock: {m.stock_quantity}
                              </option>
                            ))}
                          </select>
                        </td>

                        <td className="p-2">
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              step="any"
                              min="0.001"
                              required
                              value={item.quantity_required}
                              onChange={e => handleUpdateItem(item.id, 'quantity_required', e.target.value)}
                              className="w-full text-xs font-bold font-mono px-2 py-1.5 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-lg focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none"
                            />
                            <span className="text-pos-badge font-bold text-on-surface-variant w-8 text-left shrink-0">
                              {mat?.unit || ''}
                            </span>
                          </div>
                        </td>

                        <td className="p-2 text-right font-mono font-semibold text-on-surface-variant">
                          {formatMoney(unitCost)}
                        </td>

                        <td className="p-2 text-right font-mono font-bold text-on-surface">
                          {formatMoney(subtotal)}
                        </td>

                        <td className="p-2 text-center">
                          {items.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveIngredient(item.id)}
                              className="text-on-surface-variant hover:text-rose-400 p-1 transition-colors"
                              title="Supprimer l'ingrédient"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Live Cost Calculation Card */}
          <div className="p-4 bg-surface-container-high/80 rounded-xl border border-surface-container-highest/60 flex items-center justify-between">
            <div className="flex items-center gap-2 text-on-surface">
              <Calculator className="w-5 h-5 text-primary" />
              <div>
                <span className="text-xs font-bold block">Coût Estimé de la Formule</span>
                <span className="text-pos-badge text-on-surface-variant">Calculé selon les derniers coûts d'achat des matières</span>
              </div>
            </div>
            <div className="text-right">
              <span className="text-pos-badge text-on-surface-variant block">Coût Total de Base :</span>
              <span className="text-base font-black font-mono text-primary">
                {formatMoney(recipeCostSummary.totalCost)}
              </span>
              <span className="text-pos-badge text-emerald-400 font-bold block font-mono">
                ≈ {formatMoney(recipeCostSummary.costPerUnit)} / {baseYieldUnit}
              </span>
            </div>
          </div>

          {/* Batch Preview Section */}
          <div className="p-3 bg-surface-container-high/60 border border-surface-container-highest/60 rounded-xl flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Eye className="w-4 h-4 text-on-surface-variant" />
              <span className="text-xs font-bold text-on-surface">Simuler la Production :</span>
              <input
                type="number"
                min="1"
                step="any"
                value={previewUnits}
                onChange={e => setPreviewUnits(e.target.value)}
                className="w-20 px-2 py-1 text-xs font-mono font-bold border border-surface-container-highest/60 rounded-lg bg-surface-container text-on-surface"
              />
              <span className="text-xs font-semibold text-on-surface-variant">{baseYieldUnit}</span>
            </div>
            <button
              type="button"
              onClick={handlePreviewBatch}
              disabled={isPreviewLoading}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-surface-container-high hover:bg-surface-container-highest text-on-surface border border-surface-container-highest/60 text-xs font-bold rounded-lg transition-colors disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5 text-on-surface-variant" />
              {isPreviewLoading ? 'Calcul en cours...' : 'Vérifier Besoins & Stock'}
            </button>
          </div>

          {/* Preview Details Display */}
          {showPreviewModal && previewData && (
            <div className="p-3 bg-surface-container-high border border-surface-container-highest/60 rounded-xl space-y-2 text-xs animate-in fade-in duration-150">
              <div className="flex justify-between items-center font-bold text-on-surface border-b border-surface-container-highest/60 pb-1.5">
                <span>Production : {previewData.targetOutputUnits} {baseYieldUnit}</span>
                <span>Coût Total Prévu : {formatMoney(previewData.totalBatchCost)} ({formatMoney(previewData.costPerUnit)} / {baseYieldUnit})</span>
              </div>
              <div className="space-y-1 max-h-40 overflow-y-auto">
                {previewData.ingredients?.map((ing: any) => {
                  const isShortage = ing.remaining_stock_after_batch < 0;
                  return (
                    <div key={ing.material_id} className="flex items-center justify-between text-pos-badge py-0.5 border-b border-surface-container-highest/40">
                      <span className="font-semibold text-on-surface">{ing.material_name}:</span>
                      <div className="flex items-center gap-3">
                        <span className="font-mono text-on-surface-variant">Requis : {ing.quantity_consumed} {ing.material_unit} ({formatMoney(ing.total_cost)})</span>
                        <span className={`font-mono font-bold px-1 rounded ${isShortage ? 'bg-rose-500/20 text-rose-300' : 'bg-emerald-500/20 text-emerald-300'}`}>
                          {isShortage ? `Manque : ${Math.abs(ing.remaining_stock_after_batch)} ${ing.material_unit}` : `Restant : ${ing.remaining_stock_after_batch} ${ing.material_unit}`}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          </div>

          {/* Modal Footer */}
          <div className="shrink-0 flex items-center justify-between gap-2.5 px-5 py-3 border-t border-surface-container-highest/60 bg-surface-container-low">
            {formulationToEdit ? (
              <button
                type="button"
                onClick={handleDelete}
                disabled={isDeleting}
                className="px-3.5 py-2.5 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 font-bold rounded-xl text-xs transition-colors flex items-center gap-1.5 disabled:opacity-50"
              >
                <Trash2 className="w-4 h-4 text-rose-400" />
                <span>{isDeleting ? 'Suppression...' : 'Supprimer la formule'}</span>
              </button>
            ) : <div />}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 bg-surface-container-high hover:bg-surface-container-highest text-on-surface border border-surface-container-highest/60 font-bold rounded-xl text-xs transition-colors"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={isSubmitting || materials.length === 0}
                className="px-5 py-2.5 bg-primary hover:bg-primary-hover disabled:opacity-50 text-slate-950 font-bold rounded-xl text-xs shadow-sm transition-colors flex items-center justify-center gap-1.5"
              >
                <Layers className="w-4 h-4" />
                <span>{isSubmitting ? 'Enregistrement...' : (formulationToEdit ? 'Enregistrer' : 'Créer la formule')}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};

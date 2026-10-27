import React, { useState, useEffect, useMemo } from 'react';
import { X, ShoppingBag, Plus, Trash2, AlertCircle, CheckCircle2 } from 'lucide-react';
import type { Supplier, RawMaterial, Product } from '../../types/index.js';
import { useBackButton } from '../../utils/backButton.js';
import { DateInput } from '../shared/DateInput.js';

export interface PurchaseLineItem {
  id: string;
  item_type: 'RAW_MATERIAL' | 'RESALE_PRODUCT';
  item_id: string;
  quantity: number;
  unit_cost: number;
}

interface CreatePurchaseModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  suppliers: Supplier[];
  materials: RawMaterial[];
  products: Product[];
  initialSupplierId?: string | null;
}

export const CreatePurchaseModal: React.FC<CreatePurchaseModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  suppliers,
  materials,
  products,
  initialSupplierId
}) => {
  const [supplierId, setSupplierId] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('');
  const [cashPaid, setCashPaid] = useState<number>(0);
  const [items, setItems] = useState<PurchaseLineItem[]>([
    {
      id: '1',
      item_type: 'RAW_MATERIAL',
      item_id: '',
      quantity: 1,
      unit_cost: 0
    }
  ]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  // Initialize or reset on open
  useEffect(() => {
    if (isOpen) {
      setError(null);
      setSupplierId(initialSupplierId || (suppliers.length > 0 ? suppliers[0].id : ''));
      setPurchaseDate(new Date().toISOString().slice(0, 10));
      setNotes('');
      setCashPaid(0);

      // Default first row
      const firstMat = materials.length > 0 ? materials[0] : null;
      setItems([
        {
          id: Math.random().toString(),
          item_type: 'RAW_MATERIAL',
          item_id: firstMat ? firstMat.id : '',
          quantity: 1,
          unit_cost: firstMat ? (firstMat.latest_purchase_cost || 0) : 0
        }
      ]);
    }
  }, [isOpen, initialSupplierId, suppliers, materials]);

  // Calculate totals
  const totalAmount = useMemo(() => {
    return items.reduce((sum, item) => {
      const q = Number(item.quantity) || 0;
      const c = Number(item.unit_cost) || 0;
      return sum + (q * c);
    }, 0);
  }, [items]);

  const remainingDebt = useMemo(() => {
    const paid = Number(cashPaid) || 0;
    return Math.max(0, totalAmount - paid);
  }, [totalAmount, cashPaid]);

  const selectedSupplier = useMemo(() => {
    return suppliers.find(s => s.id === supplierId);
  }, [suppliers, supplierId]);

  if (!isOpen) return null;

  const handleAddItem = () => {
    const firstMat = materials.length > 0 ? materials[0] : null;
    setItems(prev => [
      ...prev,
      {
        id: Math.random().toString(),
        item_type: 'RAW_MATERIAL',
        item_id: firstMat ? firstMat.id : '',
        quantity: 1,
        unit_cost: firstMat ? (firstMat.latest_purchase_cost || 0) : 0
      }
    ]);
  };

  const handleRemoveItem = (id: string) => {
    if (items.length <= 1) return;
    setItems(prev => prev.filter(item => item.id !== id));
  };

  const handleItemTypeChange = (id: string, newType: 'RAW_MATERIAL' | 'RESALE_PRODUCT') => {
    setItems(prev => prev.map(item => {
      if (item.id !== id) return item;
      if (newType === 'RAW_MATERIAL') {
        const mat = materials[0];
        return {
          ...item,
          item_type: 'RAW_MATERIAL',
          item_id: mat ? mat.id : '',
          unit_cost: mat ? (mat.latest_purchase_cost || 0) : 0
        };
      } else {
        const prod = products[0];
        return {
          ...item,
          item_type: 'RESALE_PRODUCT',
          item_id: prod ? prod.id : '',
          unit_cost: prod ? (prod.cost_reference || 0) : 0
        };
      }
    }));
  };

  const handleItemSelect = (id: string, selectedItemId: string) => {
    setItems(prev => prev.map(item => {
      if (item.id !== id) return item;
      let defaultCost = item.unit_cost;
      if (item.item_type === 'RAW_MATERIAL') {
        const found = materials.find(m => m.id === selectedItemId);
        if (found && (found.latest_purchase_cost || 0) > 0) {
          defaultCost = found.latest_purchase_cost || 0;
        }
      } else {
        const found = products.find(p => p.id === selectedItemId);
        if (found && (found.cost_reference || 0) > 0) {
          defaultCost = found.cost_reference || 0;
        }
      }
      return {
        ...item,
        item_id: selectedItemId,
        unit_cost: defaultCost
      };
    }));
  };

  const handleQuantityChange = (id: string, qty: number) => {
    setItems(prev => prev.map(item => item.id === id ? { ...item, quantity: qty } : item));
  };

  const handleUnitCostChange = (id: string, cost: number) => {
    setItems(prev => prev.map(item => item.id === id ? { ...item, unit_cost: cost } : item));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!supplierId) {
      setError('Veuillez sélectionner un fournisseur.');
      return;
    }

    if (items.length === 0) {
      setError('Au moins un article est requis.');
      return;
    }

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!it.item_id) {
        setError(`La ligne #${i + 1} n'a aucune matière/produit sélectionné.`);
        return;
      }
      if (it.quantity <= 0) {
        setError(`La quantité de la ligne #${i + 1} doit être supérieure à 0.`);
        return;
      }
      if (it.unit_cost < 0) {
        setError(`Le coût unitaire de la ligne #${i + 1} ne peut pas être négatif.`);
        return;
      }
    }

    setIsSubmitting(true);
    try {
      const payload = {
        supplier_id: supplierId,
        date: purchaseDate ? new Date(purchaseDate).toISOString() : new Date().toISOString(),
        notes: notes.trim(),
        cash_paid: Number(cashPaid) || 0,
        items: items.map(it => ({
          item_type: it.item_type,
          material_id: it.item_type === 'RAW_MATERIAL' ? it.item_id : null,
          product_id: it.item_type === 'RESALE_PRODUCT' ? it.item_id : null,
          quantity: Number(it.quantity),
          unit_cost: Number(it.unit_cost)
        }))
      };

      const res = await fetch('/api/purchases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Échec de l'enregistrement de l'achat");
      }

      onSuccess();
      onClose();
    } catch (err: any) {
      setError(err.message || "Erreur lors de l'enregistrement de la réception d'achat");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div className="bg-surface-container rounded-2xl shadow-2xl max-w-3xl w-full max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden border border-surface-container-highest/60 text-on-surface">
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between px-5 py-4 border-b border-surface-container-highest/60 bg-surface-container-high/50">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-primary/20 text-primary flex items-center justify-center">
              <ShoppingBag className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-black text-on-surface">Enregistrer une Réception Fournisseur</h3>
              <p className="text-pos-badge text-on-surface-variant">
                Réception de marchandises : matières premières ou produits revente avec mise à jour immédiate du stock
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[44px] min-h-[44px] rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
          <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-4 text-xs">
          {error && (
            <div className="p-3 bg-error-container/40 border border-error/40 rounded-xl flex items-center gap-2.5 text-error">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span className="font-semibold">{error}</span>
            </div>
          )}

          {/* Top Bar: Supplier, Date, Notes */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="font-bold text-on-surface-variant block mb-1">
                Fournisseur <span className="text-rose-400">*</span>
              </label>
              <select
                required
                value={supplierId}
                onChange={e => setSupplierId(e.target.value)}
                className="w-full px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 rounded-xl text-xs font-semibold text-on-surface focus:ring-1 focus:ring-primary focus:outline-none min-h-[44px]"
              >
                <option value="">-- Choisir un Fournisseur --</option>
                {suppliers.map(s => (
                  <option key={s.id} value={s.id}>
                    {s.name} {s.phone ? `(${s.phone})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="font-bold text-on-surface-variant block mb-1">
                Date d'achat <span className="text-rose-400">*</span>
              </label>
              <DateInput
                required
                value={purchaseDate}
                onChange={setPurchaseDate}
                valueFormat="ISO"
                className="w-full min-h-[44px]"
              />
            </div>

            <div>
              <label className="font-bold text-on-surface-variant block mb-1">N° Facture / Référence</label>
              <input
                type="text"
                placeholder="ex: Facture #8841"
                value={notes}
                onChange={e => setNotes(e.target.value)}
                className="w-full px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 rounded-xl text-xs text-on-surface focus:ring-1 focus:ring-primary focus:outline-none min-h-[44px]"
              />
            </div>
          </div>

          {/* Line Items Table */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-on-surface-variant uppercase tracking-wider text-xs">
                Articles réceptionnés ({items.length})
              </span>
              <button
                type="button"
                onClick={handleAddItem}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-primary/15 text-primary hover:bg-primary/25 rounded-xl font-bold text-xs transition-colors border border-primary/30 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Ajouter un article
              </button>
            </div>

            <div className="border border-surface-container-highest/60 rounded-xl overflow-hidden bg-surface-container-high/40">
              <div className="overflow-x-auto max-h-60 overflow-y-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-surface-container-high border-b border-surface-container-highest/60 text-on-surface-variant font-bold text-pos-caption uppercase sticky top-0">
                    <tr>
                      <th className="py-2.5 px-3 w-36">Type</th>
                      <th className="py-2.5 px-3">Article / Matière</th>
                      <th className="py-2.5 px-3 w-24 text-right">Quantité</th>
                      <th className="py-2.5 px-3 w-28 text-right">Coût Unit. (DT)</th>
                      <th className="py-2.5 px-3 w-24 text-right">Total Ligne</th>
                      <th className="py-2.5 px-3 w-10 text-center"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-container-highest/40 bg-surface-container">
                    {items.map((item) => {
                      const lineTotal = (Number(item.quantity) || 0) * (Number(item.unit_cost) || 0);

                      return (
                        <tr key={item.id} className="hover:bg-surface-container-high/50 transition-colors">
                          <td className="p-2 pl-3">
                            <select
                              value={item.item_type}
                              onChange={e => handleItemTypeChange(item.id, e.target.value as any)}
                              className="w-full px-2 py-1.5 border border-surface-container-highest/60 rounded-lg text-xs font-semibold text-on-surface bg-surface-container-high"
                            >
                              <option value="RAW_MATERIAL">Matière Première</option>
                              <option value="RESALE_PRODUCT">Produit Revente</option>
                            </select>
                          </td>

                          <td className="p-2">
                            {item.item_type === 'RAW_MATERIAL' ? (
                              <select
                                value={item.item_id}
                                onChange={e => handleItemSelect(item.id, e.target.value)}
                                className="w-full px-2 py-1.5 border border-surface-container-highest/60 rounded-lg text-xs font-medium text-on-surface bg-surface-container-high"
                              >
                                <option value="">-- Choisir une Matière --</option>
                                {materials.map(m => (
                                  <option key={m.id} value={m.id}>
                                    {m.name} ({m.category}) — stock: {m.stock_quantity} {m.unit}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <select
                                value={item.item_id}
                                onChange={e => handleItemSelect(item.id, e.target.value)}
                                className="w-full px-2 py-1.5 border border-surface-container-highest/60 rounded-lg text-xs font-medium text-on-surface bg-surface-container-high"
                              >
                                <option value="">-- Choisir un Produit Revente --</option>
                                {products.map(p => (
                                  <option key={p.id} value={p.id}>
                                    {p.name} {p.size_label ? `(${p.size_label})` : ''} — stock: {p.stock_quantity}
                                  </option>
                                ))}
                              </select>
                            )}
                          </td>

                          <td className="p-2">
                            <input
                              type="number"
                              min="0.001"
                              step="any"
                              required
                              value={item.quantity}
                              onChange={e => handleQuantityChange(item.id, parseFloat(e.target.value) || 0)}
                              className="w-full px-2 py-1.5 border border-surface-container-highest/60 rounded-lg text-xs font-mono text-right bg-surface-container-high text-on-surface"
                            />
                          </td>

                          <td className="p-2">
                            <input
                              type="number"
                              min="0"
                              step="0.001"
                              required
                              value={item.unit_cost}
                              onChange={e => handleUnitCostChange(item.id, parseFloat(e.target.value) || 0)}
                              className="w-full px-2 py-1.5 border border-surface-container-highest/60 rounded-lg text-xs font-mono text-right bg-surface-container-high text-on-surface"
                            />
                          </td>

                          <td className="p-2 text-right font-mono font-bold text-on-surface">
                            {Number(lineTotal || 0).toFixed(3)}
                          </td>

                          <td className="p-2 text-center">
                            {items.length > 1 && (
                              <button
                                type="button"
                                onClick={() => handleRemoveItem(item.id)}
                                className="min-h-[44px] min-w-[44px] flex items-center justify-center p-1 text-on-surface-variant hover:text-rose-400 rounded hover:bg-surface-container-high transition-colors cursor-pointer"
                                title="Supprimer la ligne"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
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
          </div>

          {/* Payment & Debt Section */}
          <div className="bg-surface-container-high border border-surface-container-highest/60 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-surface-container-highest/60 pb-3">
              <span className="font-bold text-on-surface-variant uppercase tracking-wider text-xs">
                Règlement & Dette Fournisseur
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCashPaid(totalAmount)}
                  className="px-2.5 py-1 bg-emerald-950/60 hover:bg-emerald-900/60 text-emerald-300 border border-emerald-500/30 rounded-lg font-bold text-xs transition-colors cursor-pointer"
                >
                  Tout régler en espèces
                </button>
                <button
                  type="button"
                  onClick={() => setCashPaid(0)}
                  className="px-2.5 py-1 bg-amber-950/60 hover:bg-amber-900/60 text-amber-300 border border-amber-500/30 rounded-lg font-bold text-xs transition-colors cursor-pointer"
                >
                  À crédit total (0 DT)
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="bg-surface-container p-3 rounded-xl border border-surface-container-highest/60">
                <span className="text-pos-badge uppercase font-bold text-on-surface-variant block">Total Facture</span>
                <span className="text-base font-mono font-black text-on-surface">
                  {totalAmount.toFixed(3)} <span className="text-xs font-normal text-on-surface-variant">DT</span>
                </span>
              </div>

              <div className="bg-surface-container p-3 rounded-xl border border-surface-container-highest/60">
                <label className="text-pos-badge uppercase font-bold text-on-surface-variant block mb-1">
                  Espèces versées (Comptant)
                </label>
                <div className="relative">
                  <input
                    type="number"
                    min="0"
                    step="0.001"
                    value={cashPaid}
                    onChange={e => setCashPaid(parseFloat(e.target.value) || 0)}
                    className="w-full px-2 py-1 bg-surface-container-high border border-surface-container-highest/60 rounded-lg font-mono font-bold text-emerald-400 text-sm focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                  <span className="absolute right-2 top-1 text-on-surface-variant font-mono text-xs">DT</span>
                </div>
              </div>

              <div className="bg-surface-container p-3 rounded-xl border border-surface-container-highest/60">
                <span className="text-pos-badge uppercase font-bold text-on-surface-variant block">Reste Dû (Dette)</span>
                <span className={`text-base font-mono font-black ${remainingDebt > 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                  {remainingDebt.toFixed(3)} <span className="text-xs font-normal text-on-surface-variant">DT</span>
                </span>
              </div>
            </div>

            {remainingDebt > 0 ? (
              <div className="p-2.5 bg-amber-950/30 border border-amber-500/30 rounded-xl flex items-center gap-2 text-amber-300 text-xs">
                <AlertCircle className="w-4 h-4 shrink-0 text-amber-400" />
                <span>
                  Une dette fournisseur de <strong>{remainingDebt.toFixed(3)} DT</strong> sera enregistrée pour{' '}
                  <strong className="text-on-surface">{selectedSupplier?.name || 'le fournisseur'}</strong>.
                </span>
              </div>
            ) : (
              <div className="p-2.5 bg-emerald-950/30 border border-emerald-500/30 rounded-xl flex items-center gap-2 text-emerald-300 text-xs">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
                <span>Facture entièrement réglée au comptant. Aucune dette fournisseur créée.</span>
              </div>
            )}
          </div>
          </div>

          {/* Actions */}
          <div className="shrink-0 flex items-center justify-end gap-2.5 px-5 py-3 border-t border-surface-container-highest/60 bg-surface-container-high/50">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 py-2 text-xs font-bold bg-surface-container-high hover:bg-surface-container-highest text-on-surface border border-surface-container-highest/60 rounded-xl transition-colors cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={isSubmitting || totalAmount <= 0}
              className="min-h-[44px] px-5 py-2 bg-primary hover:bg-primary-hover disabled:opacity-50 text-slate-950 font-bold rounded-xl shadow-xs transition-colors flex items-center gap-2 cursor-pointer"
            >
              {isSubmitting ? 'Enregistrement...' : 'Enregistrer la Réception'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

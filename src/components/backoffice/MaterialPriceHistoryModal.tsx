import React, { useState, useEffect } from 'react';
import { X, History, TrendingUp, TrendingDown, Clock, Building2 } from 'lucide-react';
import type { RawMaterial } from '../../types/index.js';
import { formatMoney, formatDateTime } from '../../utils/formatters.js';
import { useBackButton } from '../../utils/backButton.js';

interface MaterialPriceHistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  material: RawMaterial | null;
}

interface PriceHistoryEntry {
  id: string;
  material_id: string;
  supplier_id: string | null;
  cost_per_unit: number;
  date: string;
  purchase_id: string | null;
  supplier_name?: string;
}

export const MaterialPriceHistoryModal: React.FC<MaterialPriceHistoryModalProps> = ({
  isOpen,
  onClose,
  material
}) => {
  const [history, setHistory] = useState<PriceHistoryEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  useEffect(() => {
    if (isOpen && material) {
      loadHistory();
    }
  }, [isOpen, material]);

  const loadHistory = async () => {
    if (!material) return;
    try {
      setLoading(true);
      setError(null);
      const res = await fetch(`/api/materials/${material.id}/history`);
      if (!res.ok) {
        throw new Error("Échec du chargement de l'historique des prix");
      }
      const data = await res.json();
      setHistory(data);
    } catch (err: any) {
      setError(err.message || "Erreur lors du chargement de l'historique");
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen || !material) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div className="bg-surface-container rounded-2xl shadow-xl w-full max-w-2xl max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] overflow-hidden border border-surface-container-highest/60 flex flex-col">
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between px-5 py-4 border-b border-surface-container-highest/60 bg-surface-container-low">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-primary/10 text-primary rounded-xl">
              <History className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-on-surface">Historique des Prix</h3>
              <p className="text-xs text-on-surface-variant font-mono">
                {material.name} ({material.unit})
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center text-on-surface-variant hover:text-on-surface rounded-lg hover:bg-surface-container-high transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-5 space-y-4 overflow-y-auto flex-1 min-h-0">
          {error && (
            <div className="p-3 bg-rose-500/10 border border-rose-500/20 text-rose-400 text-xs rounded-xl">
              {error}
            </div>
          )}

          {loading ? (
            <div className="py-12 text-center text-on-surface-variant text-xs">
              Chargement de l'historique des prix...
            </div>
          ) : history.length === 0 ? (
            <div className="py-12 text-center text-on-surface-variant text-xs">
              Aucun historique de prix trouvé pour cette matière.
            </div>
          ) : (
            <div className="border border-surface-container-highest/60 rounded-xl overflow-hidden shadow-xs">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-surface-container-high border-b border-surface-container-highest/60 text-pos-caption font-bold text-on-surface-variant uppercase">
                    <th className="py-2.5 px-3">Date</th>
                    <th className="py-2.5 px-3">Fournisseur</th>
                    <th className="py-2.5 px-3 text-right">Coût / Unité</th>
                    <th className="py-2.5 px-3 text-center">Évolution</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-container-highest/60">
                  {history.map((entry, idx) => {
                    const prev = idx < history.length - 1 ? history[idx + 1] : null;
                    const diff = prev ? entry.cost_per_unit - prev.cost_per_unit : 0;
                    return (
                      <tr key={entry.id || idx} className="hover:bg-surface-container-high/50 transition-colors">
                        <td className="py-2 px-3 font-medium text-on-surface flex items-center gap-1.5 text-pos-body">
                          <Clock className="w-3.5 h-3.5 text-on-surface-variant shrink-0" />
                          {formatDateTime(entry.date)}
                        </td>
                        <td className="py-2 px-3 text-on-surface-variant text-pos-body">
                          <span className="flex items-center gap-1">
                            <Building2 className="w-3.5 h-3.5 text-on-surface-variant" />
                            {entry.supplier_name || 'Direct / Initial'}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-on-surface text-pos-body tabular-nums">
                          {formatMoney(entry.cost_per_unit)} DT
                        </td>
                        <td className="py-2 px-3 text-center">
                          {diff > 0.0001 ? (
                            <span className="inline-flex items-center gap-0.5 text-pos-badge font-bold text-rose-400 bg-rose-500/10 px-1.5 py-0.5 rounded">
                              <TrendingUp className="w-3 h-3" /> +{formatMoney(diff)}
                            </span>
                          ) : diff < -0.0001 ? (
                            <span className="inline-flex items-center gap-0.5 text-pos-badge font-bold text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded">
                              <TrendingDown className="w-3 h-3" /> {formatMoney(diff)}
                            </span>
                          ) : (
                            <span className="text-pos-badge text-on-surface-variant font-mono">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="shrink-0 px-5 py-3 border-t border-surface-container-highest/60 bg-surface-container-low flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-surface-container-high hover:bg-surface-container-highest text-on-surface border border-surface-container-highest/60 font-bold rounded-xl text-xs transition-colors"
          >
            Fermer
          </button>
        </div>
      </div>
    </div>
  );
};

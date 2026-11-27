import React, { useEffect, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';

interface OpeningSku {
  id: string;
  product_name: string;
  variant_label?: string | null;
  base_uom: string;
  reference_cost?: number;
}

interface OpeningStockModalProps {
  isOpen: boolean;
  skus: OpeningSku[];
  onClose: () => void;
  onCreated?: () => void;
}

interface OpeningLine {
  id: string;
  sku_id: string;
  quantity: string;
  unit_cost: string;
  stock_origin: 'INVOICE' | 'NO_INVOICE';
}

function newLine(skuId = ''): OpeningLine {
  return {
    id: Math.random().toString(36).slice(2),
    sku_id: skuId,
    quantity: '1',
    unit_cost: '0',
    stock_origin: 'INVOICE'
  };
}

/** Optional one-time physical opening count, split stock facturé / stock libre. */
export const OpeningStockModal: React.FC<OpeningStockModalProps> = ({
  isOpen,
  skus,
  onClose,
  onCreated
}) => {
  useModalScanPause(isOpen);
  const [lines, setLines] = useState<OpeningLine[]>([newLine()]);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  useEffect(() => {
    if (isOpen) {
      setLines([newLine(skus[0]?.id || '')]);
      setDate(new Date().toISOString().slice(0, 10));
      setError(null);
      setSubmitting(false);
    }
    // Reset only when the modal opens; the parent rebuilds the skus array.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);

  if (!isOpen) return null;

  const submit = async () => {
    setError(null);
    const payloadLines = lines.map(line => ({
      sku_id: line.sku_id,
      quantity: Number(line.quantity),
      unit_cost: Number(line.unit_cost),
      stock_origin: line.stock_origin
    }));
    if (payloadLines.some(line => !line.sku_id || !Number.isFinite(line.quantity) || line.quantity <= 0)) {
      setError('Chaque ligne doit avoir un article et une quantité strictement positive.');
      return;
    }
    setSubmitting(true);
    try {
      const response = await fetch('/api/inventory/opening', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: new Date(date).toISOString(), lines: payloadLines })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Échec du stock d’ouverture.');
      onCreated?.();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Échec du stock d’ouverture.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div ref={dialogRef} className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-2 sm:p-4 overflow-y-auto" role="dialog" aria-modal="true" aria-label="Stock d’ouverture">
      <div className="bg-surface text-on-surface rounded-2xl shadow-xl w-full max-w-3xl max-h-[95dvh] flex flex-col">
        <div className="shrink-0 flex items-center justify-between gap-2 px-4 py-3 border-b border-surface-container-highest/60">
          <div>
            <h2 className="font-bold">Stock d’ouverture</h2>
            <p className="text-[10px] text-on-surface-variant">Optionnel — inventaire initial unique. Chaque ligne choisit stock facturé ou stock libre.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fermer" className="min-h-[44px] w-11 rounded-xl bg-surface-container-high flex items-center justify-center">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 overflow-y-auto space-y-3 text-xs">
          {error && <div className="p-2 rounded-lg bg-error-container/40 text-error">{error}</div>}
          <label className="block">
            <span className="text-on-surface-variant">Date d’inventaire</span>
            <input
              type="date"
              value={date}
              onChange={event => setDate(event.target.value)}
              className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60"
            />
          </label>
          {lines.map((line, index) => (
            <div key={line.id} className="rounded-xl border border-surface-container-highest/60 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold">Ligne {index + 1}</span>
                {lines.length > 1 && (
                  <button type="button" onClick={() => setLines(prev => prev.filter(row => row.id !== line.id))} className="text-error p-1" aria-label="Supprimer la ligne">
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
              <select
                value={line.sku_id}
                onChange={event => setLines(prev => prev.map(row => row.id === line.id ? { ...row, sku_id: event.target.value } : row))}
                className="w-full min-h-[44px] px-2 rounded-lg bg-surface-container-low border border-surface-container-highest/60"
              >
                <option value="">-- Article --</option>
                {skus.map(sku => (
                  <option key={sku.id} value={sku.id}>{sku.product_name} {sku.variant_label ? `(${sku.variant_label})` : ''}</option>
                ))}
              </select>
              <div className="grid grid-cols-3 gap-2">
                <label>
                  <span className="text-[10px] text-on-surface-variant">Quantité</span>
                  <input
                    value={line.quantity}
                    onChange={event => setLines(prev => prev.map(row => row.id === line.id ? { ...row, quantity: event.target.value } : row))}
                    inputMode="decimal"
                    className="w-full min-h-[44px] px-2 rounded-lg bg-surface-container-low border border-surface-container-highest/60 font-mono"
                  />
                </label>
                <label>
                  <span className="text-[10px] text-on-surface-variant">Coût unitaire</span>
                  <input
                    value={line.unit_cost}
                    onChange={event => setLines(prev => prev.map(row => row.id === line.id ? { ...row, unit_cost: event.target.value } : row))}
                    inputMode="decimal"
                    className="w-full min-h-[44px] px-2 rounded-lg bg-surface-container-low border border-surface-container-highest/60 font-mono"
                  />
                </label>
                <label>
                  <span className="text-[10px] text-on-surface-variant">Origine</span>
                  <select
                    value={line.stock_origin}
                    onChange={event => setLines(prev => prev.map(row => row.id === line.id ? { ...row, stock_origin: event.target.value as 'INVOICE' | 'NO_INVOICE' } : row))}
                    className="w-full min-h-[44px] px-2 rounded-lg bg-surface-container-low border border-surface-container-highest/60"
                  >
                    <option value="INVOICE">Stock facturé</option>
                    <option value="NO_INVOICE">Stock libre</option>
                  </select>
                </label>
              </div>
            </div>
          ))}
          <button type="button" onClick={() => setLines(prev => [...prev, newLine(skus[0]?.id || '')])} className="min-h-[44px] px-3 rounded-xl bg-surface-container-high border border-surface-container-highest/60 font-bold flex items-center gap-1.5">
            <Plus className="w-4 h-4" /> Ajouter une ligne
          </button>
        </div>
        <div className="shrink-0 flex items-center justify-end gap-2 px-4 py-3 border-t border-surface-container-highest/60">
          <button type="button" onClick={onClose} className="min-h-[44px] px-3 rounded-xl bg-surface-container-high border border-surface-container-highest/60 font-bold">Annuler</button>
          <button type="button" onClick={submit} disabled={submitting} className="min-h-[44px] px-4 rounded-xl bg-primary text-on-primary font-bold disabled:opacity-40">
            {submitting ? 'Enregistrement…' : 'Enregistrer l’ouverture'}
          </button>
        </div>
      </div>
    </div>
  );
};

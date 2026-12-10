import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, Save, SlidersHorizontal } from 'lucide-react';
import { Modal } from '../shared/Modal.js';
import { useBackButton } from '../../utils/backButton.js';

interface BulkSkuModalProps {
  skuIds: string[];
  onClose: () => void;
  onApplied: () => void;
}

const FIELD_ROW = 'grid grid-cols-[24px_1fr] sm:grid-cols-[24px_180px_1fr] gap-2 items-center rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest p-2.5';

/** Non-price bulk edit for the selected SKUs. */
export const BulkSkuModal: React.FC<BulkSkuModalProps> = ({ skuIds, onClose, onApplied }) => {
  useBackButton(() => {
    onClose();
    return true;
  }, skuIds.length > 0 && typeof onClose === 'function');

  const [applyLots, setApplyLots] = useState(false);
  const [trackLots, setTrackLots] = useState(false);
  const [applySerials, setApplySerials] = useState(false);
  const [trackSerials, setTrackSerials] = useState(false);
  const [applyPolicy, setApplyPolicy] = useState(false);
  const [policy, setPolicy] = useState<'ALLOW_NEGATIVE' | 'BLOCK'>('ALLOW_NEGATIVE');
  const [applyActive, setApplyActive] = useState(false);
  const [active, setActive] = useState(true);
  const [applySellable, setApplySellable] = useState(false);
  const [sellable, setSellable] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    const payload: Record<string, unknown> = { sku_ids: skuIds };
    if (applyLots) payload.track_lots = trackLots ? 1 : 0;
    if (applySerials) payload.track_serials = trackSerials ? 1 : 0;
    if (applyPolicy) payload.stock_policy = policy;
    if (applyActive) payload.active = active ? 1 : 0;
    if (applySellable) payload.is_sellable = sellable ? 1 : 0;
    if (Object.keys(payload).length === 1) {
      setError('Choisissez au moins un champ à modifier.');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/catalog-v2/skus/bulk-update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Modification groupée impossible.');
      setNotice(`${data.count} SKU mis à jour.`);
      onApplied();
      setTimeout(onClose, 600);
    } catch (err: any) {
      setError(err?.message || 'Modification groupée impossible.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen={skuIds.length > 0}
      onClose={onClose}
      title={`Modifier ${skuIds.length} SKU`}
      size="md"
      mobileSheet
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 rounded-xl bg-surface-container border border-surface-container-highest/60 text-xs font-bold"
          >
            Annuler
          </button>
          <button
            type="submit"
            form="bulk-sku-form"
            disabled={saving}
            className="min-h-[48px] px-4 rounded-xl bg-primary-container text-on-primary-container text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-40"
          >
            <Save className="w-4 h-4" />
            {saving ? 'Application…' : 'Appliquer'}
          </button>
        </div>
      }
    >
      <form id="bulk-sku-form" onSubmit={handleSubmit} className="space-y-3 text-xs">
        <p className="flex items-start gap-2 rounded-xl bg-surface-container-high/60 border border-surface-container-highest/60 p-3 text-on-surface-variant">
          <SlidersHorizontal className="w-4 h-4 text-primary shrink-0 mt-0.5" />
          Les prix restent gérés par le lot de prix (historique et annulation). Ici : suivi, politique
          de stock et disponibilité.
        </p>

        <div className={FIELD_ROW}>
          <input type="checkbox" aria-label="Appliquer le suivi des lots" checked={applyLots} onChange={e => setApplyLots(e.target.checked)} />
          <span className="font-bold text-on-surface">Suivre les lots</span>
          <div className="col-span-2 sm:col-span-1 flex items-center gap-2">
            <input type="checkbox" aria-label="Activer le suivi des lots" checked={trackLots} onChange={e => setTrackLots(e.target.checked)} disabled={!applyLots} />
            <span className="text-on-surface-variant">Activer</span>
          </div>
        </div>

        <div className={FIELD_ROW}>
          <input type="checkbox" aria-label="Appliquer le suivi des séries" checked={applySerials} onChange={e => setApplySerials(e.target.checked)} />
          <span className="font-bold text-on-surface">Suivre les séries / IMEI</span>
          <div className="col-span-2 sm:col-span-1 flex items-center gap-2">
            <input type="checkbox" aria-label="Activer le suivi des séries" checked={trackSerials} onChange={e => setTrackSerials(e.target.checked)} disabled={!applySerials} />
            <span className="text-on-surface-variant">Activer</span>
          </div>
        </div>

        <div className={FIELD_ROW}>
          <input type="checkbox" aria-label="Appliquer la politique de stock" checked={applyPolicy} onChange={e => setApplyPolicy(e.target.checked)} />
          <span className="font-bold text-on-surface">Politique de stock</span>
          <select
            aria-label="Politique de stock groupée"
            value={policy}
            onChange={e => setPolicy(e.target.value === 'BLOCK' ? 'BLOCK' : 'ALLOW_NEGATIVE')}
            disabled={!applyPolicy}
            className="col-span-2 sm:col-span-1 min-h-[40px] px-2 rounded-lg border border-surface-container-highest/60 bg-surface-container text-xs text-on-surface disabled:opacity-40"
          >
            <option value="ALLOW_NEGATIVE">Autoriser le stock négatif</option>
            <option value="BLOCK">Bloquer la vente sans stock</option>
          </select>
        </div>

        <div className={FIELD_ROW}>
          <input type="checkbox" aria-label="Appliquer l'activation" checked={applyActive} onChange={e => setApplyActive(e.target.checked)} />
          <span className="font-bold text-on-surface">SKU actif</span>
          <div className="col-span-2 sm:col-span-1 flex items-center gap-2">
            <input type="checkbox" aria-label="Activer les SKU" checked={active} onChange={e => setActive(e.target.checked)} disabled={!applyActive} />
            <span className="text-on-surface-variant">Actif</span>
          </div>
        </div>

        <div className={FIELD_ROW}>
          <input type="checkbox" aria-label="Appliquer la vente au comptoir" checked={applySellable} onChange={e => setApplySellable(e.target.checked)} />
          <span className="font-bold text-on-surface">Vendable en caisse</span>
          <div className="col-span-2 sm:col-span-1 flex items-center gap-2">
            <input type="checkbox" aria-label="Rendre vendable" checked={sellable} onChange={e => setSellable(e.target.checked)} disabled={!applySellable} />
            <span className="text-on-surface-variant">Vendable</span>
          </div>
        </div>

        {error && (
          <p role="alert" className="flex items-center gap-2 rounded-xl border border-error/30 bg-error-container/30 p-3 font-bold text-error">
            <AlertCircle className="w-4 h-4" /> {error}
          </p>
        )}
        {notice && (
          <p role="status" className="flex items-center gap-2 rounded-xl border border-success/30 bg-success/10 p-3 font-bold text-success">
            <CheckCircle2 className="w-4 h-4" /> {notice}
          </p>
        )}
      </form>
    </Modal>
  );
};

import React, { useState } from 'react';
import { AlertCircle, BadgePercent, CheckCircle2, Eye, Save } from 'lucide-react';
import { Modal } from '../shared/Modal.js';
import { useBackButton } from '../../utils/backButton.js';
import { formatMoney } from '../../utils/formatters.js';

interface BulkPriceModalProps {
  skuIds: string[];
  onClose: () => void;
  onApplied: () => void;
}

interface PreviewRow {
  id: string;
  code: string;
  name: string;
  retail_price: number;
  wholesale_price: number;
}

interface Preview {
  count: number;
  retail_price: number | null;
  wholesale_price: number | null;
  rows: PreviewRow[];
}

function parsePrice(value: string): number | null {
  if (String(value).trim() === '') return null;
  const parsed = Number(String(value).replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Bulk price change with an explicit preview before it writes a batch. Prices
 * are TTC; every applied change lands in `sku_price_history` under one batch.
 */
export const BulkPriceModal: React.FC<BulkPriceModalProps> = ({ skuIds, onClose, onApplied }) => {
  useBackButton(() => {
    onClose();
    return true;
  }, skuIds.length > 0);

  const [retail, setRetail] = useState('');
  const [wholesale, setWholesale] = useState('');
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const changeInput = (setter: (value: string) => void) => (value: string) => {
    setter(value);
    setPreview(null);
    setNotice(null);
    setError(null);
  };

  const buildPreviewBody = () => {
    const body: Record<string, unknown> = { sku_ids: skuIds };
    const retailPrice = parsePrice(retail);
    const wholesalePrice = parsePrice(wholesale);
    if (retailPrice !== null) body.retail_price = retailPrice;
    if (wholesalePrice !== null) body.wholesale_price = wholesalePrice;
    return body;
  };

  const requestPreview = async (): Promise<Preview | null> => {
    const body = buildPreviewBody();
    if (!('retail_price' in body) && !('wholesale_price' in body)) {
      setError('Saisissez au moins un prix à appliquer.');
      return null;
    }
    setPreviewing(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/catalog-v2/bulk-price/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Aperçu impossible.');
      setPreview(data);
      return data as Preview;
    } catch (err: any) {
      setError(err?.message || 'Aperçu impossible.');
      return null;
    } finally {
      setPreviewing(false);
    }
  };

  const apply = async () => {
    if (applying || previewing) return;
    const current = preview || await requestPreview();
    if (!current) return;
    setApplying(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/catalog-v2/bulk-price/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...buildPreviewBody(), reason: reason.trim() || null })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Application impossible.');
      setNotice(`${data.changed?.length ?? data.count ?? skuIds.length} SKU mis à jour.`);
      onApplied();
      window.setTimeout(onClose, 600);
    } catch (err: any) {
      setError(err?.message || 'Application impossible.');
    } finally {
      setApplying(false);
    }
  };

  const changedCount = preview
    ? preview.rows.filter(row =>
        (preview.retail_price !== null && Math.abs(preview.retail_price - row.retail_price) > 0.0005)
        || (preview.wholesale_price !== null && Math.abs(preview.wholesale_price - row.wholesale_price) > 0.0005)
      ).length
    : 0;

  const cell = (current: number, next: number | null) => {
    const changed = next !== null && Math.abs(next - current) > 0.0005;
    return (
      <span className={`font-mono ${changed ? 'text-primary font-bold' : 'text-on-surface-variant'}`}>
        {formatMoney(current)}{changed ? ` → ${formatMoney(next)}` : ''}
      </span>
    );
  };

  return (
    <Modal
      isOpen={skuIds.length > 0}
      onClose={onClose}
      title="Modifier les prix"
      size="lg"
      mobileSheet
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-3 rounded-xl bg-surface-container border border-surface-container-highest/60 text-xs font-bold"
          >
            Fermer
          </button>
          <button
            type="button"
            onClick={() => void requestPreview()}
            disabled={previewing || applying}
            className="min-h-[44px] px-3 rounded-xl bg-surface-container-high border border-surface-container-highest/60 text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-40"
          >
            <Eye className="w-4 h-4" /> {previewing ? 'Aperçu…' : 'Aperçu'}
          </button>
          <button
            type="button"
            onClick={() => void apply()}
            disabled={previewing || applying || changedCount === 0}
            className="min-h-[44px] px-4 rounded-xl bg-primary-container text-on-primary-container text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-40"
          >
            <Save className="w-4 h-4" /> {applying ? 'Application…' : `Appliquer${preview ? ` (${changedCount})` : ''}`}
          </button>
        </div>
      }
    >
      <div className="space-y-3 text-xs">
        <p className="rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest p-3 text-on-surface-variant">
          {skuIds.length} SKU sélectionné(s). Les prix saisis sont TTC ; laissez un champ vide pour ne pas le modifier.
          Chaque application crée un lot d’historique avec son motif.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block font-bold text-on-surface">
            Nouveau prix détail (TTC)
            <input
              aria-label="Nouveau prix détail"
              value={retail}
              onChange={event => changeInput(setRetail)(event.target.value)}
              inputMode="decimal"
              placeholder="ex: 12.500"
              className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest font-mono text-on-surface"
            />
          </label>
          <label className="block font-bold text-on-surface">
            Nouveau prix gros (TTC)
            <input
              aria-label="Nouveau prix gros"
              value={wholesale}
              onChange={event => changeInput(setWholesale)(event.target.value)}
              inputMode="decimal"
              placeholder="ex: 10.000"
              className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest font-mono text-on-surface"
            />
          </label>
        </div>
        <label className="block font-bold text-on-surface">
          Motif (optionnel)
          <input
            aria-label="Motif du changement de prix"
            value={reason}
            onChange={event => setReason(event.target.value)}
            placeholder="ex: hausse fournisseur"
            className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest text-on-surface"
          />
        </label>
        {error && (
          <p role="alert" className="flex items-center gap-2 rounded-xl border border-error/40 bg-error-container/20 p-3 text-error">
            <AlertCircle className="h-4 w-4 shrink-0" /> {error}
          </p>
        )}
        {notice && (
          <p role="status" className="flex items-center gap-2 rounded-xl border border-success/40 bg-success/10 p-3 text-success">
            <CheckCircle2 className="h-4 w-4 shrink-0" /> {notice}
          </p>
        )}
        {preview && (
          <div className="rounded-xl border border-surface-container-highest/60 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-surface-container-highest/60 bg-surface-container-high px-3 py-2 font-bold text-on-surface">
              <span className="inline-flex items-center gap-1.5">
                <BadgePercent className="h-4 w-4" /> {preview.count} SKU · {changedCount} prix modifié(s)
              </span>
              {changedCount === 0 && <span className="text-on-surface-variant">Aucun changement</span>}
            </div>
            <div className="max-h-64 overflow-y-auto">
              <table className="w-full text-left text-[11px]">
                <thead className="sticky top-0 bg-surface-container-high text-on-surface-variant uppercase text-[10px]">
                  <tr>
                    <th className="p-2">SKU</th>
                    <th className="p-2">Détail</th>
                    <th className="p-2">Gros</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map(row => (
                    <tr key={row.id} className="border-t border-surface-container-highest/40">
                      <td className="p-2">
                        <span className="font-mono text-on-surface">{row.code}</span>
                        <span className="block text-on-surface-variant">{row.name}</span>
                      </td>
                      <td className="p-2">{cell(row.retail_price, preview.retail_price)}</td>
                      <td className="p-2">{cell(row.wholesale_price, preview.wholesale_price)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};

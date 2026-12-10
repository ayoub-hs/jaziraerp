import React, { useState } from 'react';
import { AlertCircle, RefreshCw, Search, ShieldCheck, ShieldOff, Wrench } from 'lucide-react';
import { Modal } from '../shared/Modal.js';
import { formatDate } from '../../utils/formatters.js';
import { useBackButton } from '../../utils/backButton.js';

interface SerialMatch {
  id: string;
  sku_id: string;
  serial_number: string;
  status: string;
  warranty_until: string | null;
  warranty_status: 'IN_WARRANTY' | 'EXPIRED' | 'NONE';
  sku_code: string;
  sku_name: string;
  variant_label: string | null;
  product_name: string;
  receipt_number: string | null;
  sale_date: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  purchase_number: string | null;
  purchase_date: string | null;
  supplier_name: string | null;
}

const WARRANTY_META: Record<string, { label: string; className: string; icon: React.ReactNode }> = {
  IN_WARRANTY: {
    label: 'Sous garantie',
    className: 'bg-success/15 text-success',
    icon: <ShieldCheck className="w-3.5 h-3.5" />
  },
  EXPIRED: {
    label: 'Garantie expirée',
    className: 'bg-error-container/40 text-error',
    icon: <ShieldOff className="w-3.5 h-3.5" />
  },
  NONE: {
    label: 'Sans garantie',
    className: 'bg-surface-container-high text-on-surface-variant',
    icon: <ShieldOff className="w-3.5 h-3.5" />
  }
};

/**
 * Cross-SKU serial lookup for the counter: scan/type an IMEI, see the sale,
 * customer and warranty, and move a sold unit into repair (and back).
 */
export const WarrantyLookupModal: React.FC<{ isOpen: boolean; canEdit: boolean; onClose: () => void }> = ({
  isOpen,
  canEdit,
  onClose
}) => {
  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  const [serialNumber, setSerialNumber] = useState('');
  const [matches, setMatches] = useState<SerialMatch[]>([]);
  const [searched, setSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const search = async (event?: React.FormEvent) => {
    event?.preventDefault();
    const term = serialNumber.trim();
    if (!term) {
      setError('Saisissez un numéro de série / IMEI.');
      return;
    }
    setLoading(true);
    setError(null);
    setSearched(false);
    try {
      const res = await fetch(`/api/inventory/serials/lookup?serial_number=${encodeURIComponent(term)}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Recherche indisponible.');
      setMatches(Array.isArray(data.matches) ? data.matches : []);
      setSearched(true);
    } catch (err: any) {
      setError(err?.message || 'Recherche indisponible.');
      setMatches([]);
    } finally {
      setLoading(false);
    }
  };

  const changeStatus = async (match: SerialMatch, status: 'IN_REPAIR' | 'SOLD') => {
    setError(null);
    try {
      const res = await fetch(`/api/inventory/serials/${encodeURIComponent(match.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Changement de statut impossible.');
      await search();
    } catch (err: any) {
      setError(err?.message || 'Changement de statut impossible.');
    }
  };

  if (!isOpen) return null;

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Garantie & SAV" size="md" mobileSheet>
      <div className="space-y-4 text-xs">
        <form onSubmit={search} className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-end">
          <label className="block flex-1 font-bold text-on-surface">
            Numéro de série / IMEI
            <input
              type="text"
              inputMode="numeric"
              value={serialNumber}
              onChange={event => setSerialNumber(event.target.value)}
              placeholder="356789012345678"
              className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest font-mono text-xs text-on-surface"
            />
          </label>
          <button
            type="submit"
            disabled={loading}
            className="min-h-[44px] px-4 rounded-xl bg-primary-container text-on-primary-container font-bold inline-flex items-center justify-center gap-2 disabled:opacity-40"
          >
            {loading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            Rechercher
          </button>
        </form>

        {error && (
          <p role="alert" className="flex items-center gap-2 rounded-xl border border-error/30 bg-error-container/30 p-3 font-bold text-error">
            <AlertCircle className="w-4 h-4" /> {error}
          </p>
        )}

        {searched && matches.length === 0 && (
          <p className="rounded-xl border border-warning/30 bg-warning/10 p-3 font-bold text-warning">
            Aucune série trouvée pour ce numéro.
          </p>
        )}

        {matches.map(match => {
          const warranty = WARRANTY_META[match.warranty_status] || WARRANTY_META.NONE;
          return (
            <div key={match.id} className="rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest p-3 space-y-2">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-bold text-on-surface">{match.product_name}</p>
                  <p className="text-[11px] text-on-surface-variant">
                    {match.sku_name}
                    {match.variant_label ? ` · ${match.variant_label}` : ''} ·{' '}
                    <span className="font-mono">{match.sku_code}</span>
                  </p>
                </div>
                <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${warranty.className}`}>
                  {warranty.icon} {warranty.label}
                </span>
              </div>

              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-[11px]">
                <div className="flex justify-between gap-2">
                  <dt className="text-on-surface-variant">Série</dt>
                  <dd className="font-mono font-bold text-on-surface">{match.serial_number}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-on-surface-variant">Statut</dt>
                  <dd className="font-bold text-on-surface">{match.status}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-on-surface-variant">Garantie jusqu’au</dt>
                  <dd className="font-mono text-on-surface">
                    {match.warranty_until ? formatDate(match.warranty_until) : '—'}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-on-surface-variant">Vente</dt>
                  <dd className="font-mono text-on-surface">
                    {match.receipt_number ? `${match.receipt_number} · ${formatDate(match.sale_date)}` : '—'}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-on-surface-variant">Client</dt>
                  <dd className="text-on-surface">
                    {match.customer_name || 'Client comptoir'}
                    {match.customer_phone ? ` · ${match.customer_phone}` : ''}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-on-surface-variant">Achat</dt>
                  <dd className="font-mono text-on-surface">
                    {match.purchase_number ? `${match.purchase_number} · ${match.supplier_name || ''}` : '—'}
                  </dd>
                </div>
              </dl>

              {canEdit && (match.status === 'SOLD' || match.status === 'IN_REPAIR') && (
                <div className="flex justify-end pt-1 border-t border-surface-container-highest/40">
                  {match.status === 'SOLD' ? (
                    <button
                      type="button"
                      onClick={() => void changeStatus(match, 'IN_REPAIR')}
                      className="min-h-[40px] px-3 rounded-xl bg-info/15 border border-info/40 text-info font-bold inline-flex items-center gap-1.5"
                    >
                      <Wrench className="w-3.5 h-3.5" /> Envoyer en réparation
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void changeStatus(match, 'SOLD')}
                      className="min-h-[40px] px-3 rounded-xl bg-success/15 border border-success/40 text-success font-bold inline-flex items-center gap-1.5"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" /> Retour client (vendu)
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Modal>
  );
};

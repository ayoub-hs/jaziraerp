import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Barcode, Plus, RefreshCw, ShieldCheck } from 'lucide-react';
import { Modal } from '../shared/Modal.js';
import { DateInput } from '../shared/DateInput.js';
import { useBackButton } from '../../utils/backButton.js';

interface SerialSku {
  id: string;
  code: string;
  name: string;
}

interface SerialRegistryModalProps {
  sku: SerialSku | null;
  canEdit: boolean;
  onClose: () => void;
}

interface SerialRow {
  id: string;
  sku_id: string;
  serial_number: string;
  status: string;
  warranty_until: string | null;
  sold_at?: string | null;
  created_at?: string;
}

const STATUS_LABELS: Record<string, { label: string; className: string }> = {
  IN_STOCK: { label: 'En stock', className: 'bg-success/15 text-success' },
  RESERVED: { label: 'Réservé', className: 'bg-info/15 text-info' },
  SOLD: { label: 'Vendu', className: 'bg-surface-container-high text-on-surface-variant' },
  RETURNED: { label: 'Retourné', className: 'bg-warning/15 text-warning' },
  IN_REPAIR: { label: 'En réparation', className: 'bg-info/15 text-info' },
  SCRAPPED: { label: 'Mis au rebut', className: 'bg-error-container/40 text-error' }
};

const EDITABLE_STATUSES = ['IN_STOCK', 'RESERVED', 'RETURNED', 'IN_REPAIR', 'SCRAPPED'];

/**
 * Back-office registry for one serialized SKU. Serials normally enter through
 * a purchase receipt; this dialog is for corrections, repair status and
 * warranty dates. Sale assigns a serial and refund marks it RETURNED.
 */
export const SerialRegistryModal: React.FC<SerialRegistryModalProps> = ({ sku, canEdit, onClose }) => {
  const isOpen = Boolean(sku);
  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  const [rows, setRows] = useState<SerialRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [newSerial, setNewSerial] = useState('');
  const [newWarranty, setNewWarranty] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async (status: string) => {
    if (!sku) return;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ sku_id: sku.id });
      if (status) params.set('status', status);
      const res = await fetch(`/api/inventory/serials?${params.toString()}`);
      const data = await res.json().catch(() => []);
      if (!res.ok) throw new Error(data.error || 'Échec du chargement des séries.');
      setRows(Array.isArray(data) ? data : []);
    } catch (err: any) {
      setError(err?.message || 'Échec du chargement des séries.');
    } finally {
      setLoading(false);
    }
  }, [sku?.id]);

  useEffect(() => {
    if (!sku) return;
    setStatusFilter('');
    setNewSerial('');
    setNewWarranty('');
    setSaving(false);
    void load('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sku?.id]);

  const handleFilter = (status: string) => {
    setStatusFilter(status);
    void load(status);
  };

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!sku) return;
    const serialNumber = newSerial.trim();
    if (!serialNumber) {
      setError('Le numéro de série est obligatoire.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/inventory/serials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sku_id: sku.id,
          serial_number: serialNumber,
          status: 'IN_STOCK',
          warranty_until: newWarranty || undefined
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Échec de l’enregistrement de la série.');
      setNewSerial('');
      setNewWarranty('');
      await load(statusFilter);
    } catch (err: any) {
      setError(err?.message || 'Échec de l’enregistrement de la série.');
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (row: SerialRow, status: string) => {
    setError(null);
    try {
      const res = await fetch(`/api/inventory/serials/${encodeURIComponent(row.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Échec du changement de statut.');
      await load(statusFilter);
    } catch (err: any) {
      setError(err?.message || 'Échec du changement de statut.');
    }
  };

  if (!sku) return null;
  const inStock = rows.filter(row => row.status === 'IN_STOCK').length;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`Séries / IMEI — ${sku.code}`}
      size="lg"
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
          <p className="font-bold text-on-surface">{sku.name}</p>
          <p className="mt-0.5 text-on-surface-variant">
            {rows.length} série(s) affichée(s) · {inStock} en stock. Une série est liée à une vente et
            revient <span className="font-bold">Retournée</span> après un remboursement complet.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="font-bold text-on-surface-variant">
            Statut
            <select
              aria-label="Filtrer par statut"
              value={statusFilter}
              onChange={event => handleFilter(event.target.value)}
              className="ml-2 min-h-[40px] px-2 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest text-xs text-on-surface"
            >
              <option value="">Tous</option>
              {Object.entries(STATUS_LABELS).map(([value, meta]) => (
                <option key={value} value={value}>{meta.label}</option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={() => void load(statusFilter)}
            className="min-h-[40px] px-3 rounded-xl bg-surface-container border border-surface-container-highest/60 font-bold inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Actualiser
          </button>
        </div>

        {canEdit && (
          <form onSubmit={handleCreate} className="grid grid-cols-1 sm:grid-cols-[1fr_190px_auto] gap-2 items-end rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest p-3">
            <label className="block font-bold text-on-surface">
              Nouvelle série / IMEI
              <input
                type="text"
                aria-label="Nouveau numéro de série"
                value={newSerial}
                onChange={event => setNewSerial(event.target.value)}
                placeholder="356789012345678"
                className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container text-xs font-mono text-on-surface"
              />
            </label>
            <label className="block font-bold text-on-surface">
              Garantie jusqu’au
              <DateInput
                aria-label="Garantie de la nouvelle série"
                value={newWarranty}
                onChange={setNewWarranty}
                valueFormat="ISO"
                className="mt-1 min-h-[44px] text-xs font-mono"
              />
            </label>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] px-3 rounded-xl bg-primary-container text-on-primary-container font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-40"
            >
              <Plus className="w-4 h-4" /> Ajouter
            </button>
          </form>
        )}

        {error && (
          <p role="alert" className="flex items-center gap-2 rounded-xl border border-error/30 bg-error-container/30 p-3 font-bold text-error">
            <AlertCircle className="w-4 h-4" /> {error}
          </p>
        )}

        <div className="overflow-x-auto rounded-xl border border-surface-container-highest/60">
          <table className="w-full text-left text-xs min-w-[520px]">
            <thead className="bg-surface-container-high text-on-surface-variant uppercase tracking-wider text-[11px]">
              <tr>
                <th className="p-2.5">Série / IMEI</th>
                <th className="p-2.5">Statut</th>
                <th className="p-2.5">Garantie</th>
                <th className="p-2.5">Vente</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-container-highest/40">
              {rows.map(row => {
                const meta = STATUS_LABELS[row.status] || { label: row.status, className: 'bg-surface-container-high text-on-surface-variant' };
                return (
                  <tr key={row.id}>
                    <td className="p-2.5 font-mono font-bold text-on-surface inline-flex items-center gap-1.5">
                      <Barcode className="w-3.5 h-3.5 text-on-surface-variant" /> {row.serial_number}
                    </td>
                    <td className="p-2.5">
                      {canEdit && EDITABLE_STATUSES.includes(row.status) ? (
                        <select
                          aria-label={`Statut de ${row.serial_number}`}
                          value={row.status}
                          onChange={event => void handleStatusChange(row, event.target.value)}
                          className="min-h-[36px] px-2 rounded-lg border border-surface-container-highest/60 bg-surface-container-lowest text-[11px] font-bold text-on-surface"
                        >
                          {EDITABLE_STATUSES.map(status => (
                            <option key={status} value={status}>{STATUS_LABELS[status].label}</option>
                          ))}
                        </select>
                      ) : (
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${meta.className}`}>
                          {meta.label}
                        </span>
                      )}
                    </td>
                    <td className="p-2.5 text-on-surface-variant">
                      {row.warranty_until || '—'}
                    </td>
                    <td className="p-2.5 text-on-surface-variant">
                      {row.sold_at ? row.sold_at.slice(0, 10) : '—'}
                    </td>
                  </tr>
                );
              })}
              {rows.length === 0 && !loading && (
                <tr>
                  <td colSpan={4} className="p-8 text-center text-on-surface-variant">
                    <ShieldCheck className="w-7 h-7 mx-auto mb-2 opacity-40" />
                    Aucune série pour ce filtre. Les séries entrent normalement par la réception d’un achat.
                  </td>
                </tr>
              )}
              {loading && rows.length === 0 && (
                <tr>
                  <td colSpan={4} className="p-8 text-center text-on-surface-variant">
                    <RefreshCw className="w-6 h-6 mx-auto mb-2 animate-spin text-primary" />
                    Chargement des séries…
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </Modal>
  );
};

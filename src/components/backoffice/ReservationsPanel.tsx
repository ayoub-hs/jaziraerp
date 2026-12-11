import React, { useEffect, useState } from 'react';
import { AlertCircle, Bookmark, CheckCircle2, RefreshCw, XCircle } from 'lucide-react';
import { Modal } from '../shared/Modal.js';
import { NumericInput } from '../shared/NumericInput.js';
import { DateInput } from '../shared/DateInput.js';
import { SkuSearchSelect } from './SkuSearchSelect.js';
import type { SkuCatalogItem } from '../../types/index.js';
import { formatDate } from '../../utils/formatters.js';
import { useBackButton } from '../../utils/backButton.js';

interface ReservationRow {
  id: string;
  reservation_number: string;
  sku_id: string;
  sku_code: string;
  sku_name: string;
  variant_label: string | null;
  product_name: string;
  location_id: string;
  location_name: string;
  lot_id: string | null;
  lot_code: string | null;
  qty_base: number;
  status: string;
  expires_at: string | null;
  notes: string | null;
  created_at: string;
}

interface LocationRow {
  id: string;
  name: string;
  active: number;
}

interface LotStockRow {
  location_id: string;
  lot_id: string | null;
  lot_code: string | null;
  expiry_date?: string | null;
  qty: number;
  invoice_qty: number;
  libre_qty: number;
}

const STATUS_META: Record<string, { label: string; className: string }> = {
  ACTIVE: { label: 'Active', className: 'bg-success/15 text-success' },
  FULFILLED: { label: 'Servie', className: 'bg-info/15 text-info' },
  CANCELLED: { label: 'Annulée', className: 'bg-surface-container-high text-on-surface-variant' },
  EXPIRED: { label: 'Expirée', className: 'bg-warning/15 text-warning' }
};

/**
 * ATP holds: a reservation reduces available quantity without moving stock.
 * Fulfilling is a manual acknowledgement; an actual sale performs the move.
 */
export const ReservationsPanel: React.FC<{ isOpen: boolean; onClose: () => void }> = ({ isOpen, onClose }) => {
  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  const [rows, setRows] = useState<ReservationRow[]>([]);
  const [locations, setLocations] = useState<LocationRow[]>([]);
  const [sku, setSku] = useState<SkuCatalogItem | null>(null);
  const [locationId, setLocationId] = useState('loc-main');
  const [lotId, setLotId] = useState('');
  const [lots, setLots] = useState<LotStockRow[]>([]);
  const [qty, setQty] = useState(1);
  const [expiresAt, setExpiresAt] = useState('');
  const [notes, setNotes] = useState('');
  const [availability, setAvailability] = useState<any>(null);
  const [showAll, setShowAll] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadList = async (all = showAll) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/inventory/reservations?${all ? 'limit=100' : 'open=1'}`);
      const data = await res.json().catch(() => []);
      if (!res.ok) throw new Error(data.error || 'Échec du chargement des réservations.');
      setRows(Array.isArray(data) ? data : []);
    } catch (err: any) {
      setError(err?.message || 'Échec du chargement des réservations.');
    } finally {
      setLoading(false);
    }
  };

  const loadLocations = async () => {
    try {
      const res = await fetch('/api/inventory/locations');
      const data = await res.json().catch(() => []);
      if (res.ok && Array.isArray(data)) {
        setLocations(data);
        if (data.length > 0 && !data.some((location: LocationRow) => location.id === locationId)) {
          setLocationId(data[0].id);
        }
      }
    } catch {
      // keep loc-main
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setSku(null);
    setLotId('');
    setLots([]);
    setQty(1);
    setExpiresAt('');
    setNotes('');
    setAvailability(null);
    setError(null);
    setNotice(null);
    setShowAll(false);
    void loadList(false);
    void loadLocations();
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !sku) {
      setAvailability(null);
      setLots([]);
      return;
    }
    let cancelled = false;
    fetch(`/api/inventory/stock-by-location?sku_id=${encodeURIComponent(sku.id)}`)
      .then(async res => {
        const data = await res.json().catch(() => []);
        return res.ok && Array.isArray(data) ? data : [];
      })
      .then(data => {
        if (!cancelled) setLots(data);
      })
      .catch(() => {
        if (!cancelled) setLots([]);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, sku?.id]);

  useEffect(() => {
    if (!isOpen || !sku) return;
    let cancelled = false;
    const params = new URLSearchParams({ sku_id: sku.id, location_id: locationId });
    if (lotId) params.set('lot_id', lotId);
    fetch(`/api/inventory/availability?${params.toString()}`)
      .then(async res => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'ATP indisponible.');
        return data;
      })
      .then(data => {
        if (!cancelled) setAvailability(data);
      })
      .catch(() => {
        if (!cancelled) setAvailability(null);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, sku?.id, locationId, lotId]);

  const lotOptions = lots.filter(row =>
    row.location_id === locationId
    && row.lot_id
    && row.lot_code
    && Number(row.qty) > 0
  );

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!sku) {
      setError('Sélectionnez un article à réserver.');
      return;
    }
    if (Number(sku.track_lots) === 1 && !lotId) {
      setError('Sélectionnez le lot à réserver.');
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/inventory/reservations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sku_id: sku.id,
          location_id: locationId,
          lot_id: Number(sku.track_lots) === 1 ? lotId : null,
          qty_base: Number(qty),
          expires_at: expiresAt || null,
          notes: notes.trim() || null
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Création impossible.');
      setNotice(`Réservation ${data.reservation_number} créée.`);
      setQty(1);
      setExpiresAt('');
      setNotes('');
      await loadList(showAll);
      const params = new URLSearchParams({ sku_id: sku.id, location_id: locationId });
      if (lotId) params.set('lot_id', lotId);
      const refreshed = await fetch(`/api/inventory/availability?${params.toString()}`);
      setAvailability(await refreshed.json().catch(() => null));
    } catch (err: any) {
      setError(err?.message || 'Création impossible.');
    } finally {
      setSaving(false);
    }
  };

  const changeStatus = async (row: ReservationRow, action: 'cancel' | 'fulfill') => {
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/inventory/reservations/${encodeURIComponent(row.id)}/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Mise à jour impossible.');
      setNotice(`${row.reservation_number} ${action === 'cancel' ? 'annulée' : 'marquée servie'}.`);
      await loadList(showAll);
    } catch (err: any) {
      setError(err?.message || 'Mise à jour impossible.');
    }
  };

  if (!isOpen) return null;

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Réservations & disponibilité" size="lg" mobileSheet>
      <div className="space-y-4 text-xs">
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

        <form onSubmit={handleCreate} className="rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest p-3 space-y-3">
          <h3 className="font-bold uppercase tracking-wider text-on-surface-variant flex items-center gap-1.5">
            <Bookmark className="w-4 h-4" /> Nouvelle réservation
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label className="block font-bold text-on-surface">
              Article
              <div className="mt-1">
                <SkuSearchSelect
                  value={sku?.id || ''}
                  ariaLabel="Article à réserver"
                  onChange={selected => {
                    setSku(selected);
                    setLotId('');
                  }}
                />
              </div>
            </label>
            <label className="block font-bold text-on-surface">
              Emplacement
              <select
                aria-label="Emplacement de la réservation"
                value={locationId}
                onChange={event => {
                  setLocationId(event.target.value);
                  setLotId('');
                }}
                className="mt-1 w-full min-h-[44px] px-2 rounded-xl border border-surface-container-highest/60 bg-surface-container text-xs text-on-surface"
              >
                {locations.map(location => (
                  <option key={location.id} value={location.id}>{location.name}</option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <label className="block font-bold text-on-surface">
              Lot {Number(sku?.track_lots) === 1 ? '*' : '(si suivi)'}
              <select
                aria-label="Lot de la réservation"
                value={lotId}
                onChange={event => setLotId(event.target.value)}
                disabled={Number(sku?.track_lots) !== 1}
                className="mt-1 w-full min-h-[44px] px-2 rounded-xl border border-surface-container-highest/60 bg-surface-container text-xs text-on-surface disabled:opacity-40"
              >
                <option value="">Aucun</option>
                {lotOptions.map(row => (
                  <option key={`${row.location_id}-${row.lot_id}`} value={row.lot_id as string}>
                    {row.lot_code}{row.expiry_date ? ` · ${formatDate(row.expiry_date)}` : ''}
                  </option>
                ))}
              </select>
            </label>
            <label className="block font-bold text-on-surface">
              Quantité
              <NumericInput
                min={0.001}
                step="any"
                aria-label="Quantité à réserver"
                value={qty}
                onValueChange={setQty}
                className="mt-1 w-full min-h-[44px] px-2 rounded-xl border border-surface-container-highest/60 bg-surface-container text-right font-mono text-xs"
              />
            </label>
            <label className="block font-bold text-on-surface">
              Expire le (optionnel)
              <DateInput
                aria-label="Date d'expiration de la réservation"
                value={expiresAt}
                onChange={setExpiresAt}
                valueFormat="ISO"
                className="mt-1 min-h-[44px] text-xs"
              />
            </label>
          </div>

          <label className="block font-bold text-on-surface">
            Note / client
            <input
              type="text"
              value={notes}
              onChange={event => setNotes(event.target.value)}
              placeholder="Client Amine, commande 123…"
              className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container text-xs text-on-surface"
            />
          </label>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-on-surface-variant">
              {availability ? (
                <>
                  Stock {availability.stock_qty} · réservé {availability.reserved_qty} ·{' '}
                  <span className={`font-bold ${availability.available_qty > 0 ? 'text-success' : 'text-error'}`}>
                    disponible {availability.available_qty}
                  </span>
                </>
              ) : 'Sélectionnez un article pour voir la disponibilité.'}
            </p>
            <button
              type="submit"
              disabled={saving || !sku}
              className="min-h-[44px] px-4 rounded-xl bg-primary-container text-on-primary-container font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-40"
            >
              <Bookmark className="w-4 h-4" />
              {saving ? 'Réservation…' : 'Réserver'}
            </button>
          </div>
        </form>

        <div className="flex items-center justify-between">
          <h3 className="font-bold uppercase tracking-wider text-on-surface-variant">
            {showAll ? 'Toutes les réservations' : 'Réservations actives'}
          </h3>
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1.5 font-bold text-on-surface-variant">
              <input
                type="checkbox"
                checked={showAll}
                onChange={event => {
                  setShowAll(event.target.checked);
                  void loadList(event.target.checked);
                }}
              />
              Tout afficher
            </label>
            <button
              type="button"
              onClick={() => void loadList(showAll)}
              className="min-h-[36px] px-2.5 rounded-lg bg-surface-container border border-surface-container-highest/60 font-bold inline-flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Actualiser
            </button>
          </div>
        </div>

        <div className="overflow-x-auto rounded-xl border border-surface-container-highest/60 max-h-[45vh] overflow-y-auto">
          <table className="w-full text-left text-xs min-w-[760px]">
            <thead className="sticky top-0 bg-surface-container-high text-on-surface-variant uppercase text-[10px]">
              <tr>
                <th className="p-2">Numéro</th>
                <th className="p-2">Article</th>
                <th className="p-2">Emplacement</th>
                <th className="p-2">Lot</th>
                <th className="p-2 text-right">Qté</th>
                <th className="p-2">Expire</th>
                <th className="p-2">Note</th>
                <th className="p-2">Statut</th>
                <th className="p-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-container-highest/40">
              {rows.map(row => {
                const meta = STATUS_META[row.status] || STATUS_META.ACTIVE;
                return (
                  <tr key={row.id}>
                    <td className="p-2 font-mono font-bold text-on-surface">{row.reservation_number}</td>
                    <td className="p-2">
                      <p className="font-bold text-on-surface">
                        {row.product_name}{row.variant_label ? ` · ${row.variant_label}` : ''}
                      </p>
                      <p className="font-mono text-[10px] text-on-surface-variant">{row.sku_code}</p>
                    </td>
                    <td className="p-2 text-on-surface-variant">{row.location_name}</td>
                    <td className="p-2 font-mono text-on-surface-variant">{row.lot_code || '—'}</td>
                    <td className="p-2 text-right font-mono font-bold">{row.qty_base}</td>
                    <td className="p-2 text-on-surface-variant">{row.expires_at ? formatDate(row.expires_at) : '—'}</td>
                    <td className="p-2 text-on-surface-variant max-w-[180px] truncate" title={row.notes || ''}>
                      {row.notes || '—'}
                    </td>
                    <td className="p-2">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${meta.className}`}>{meta.label}</span>
                    </td>
                    <td className="p-2 text-right">
                      {row.status === 'ACTIVE' && (
                        <div className="flex justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => void changeStatus(row, 'fulfill')}
                            className="min-h-[34px] px-2 rounded-lg bg-info/15 border border-info/40 text-info font-bold"
                          >
                            Servie
                          </button>
                          <button
                            type="button"
                            onClick={() => void changeStatus(row, 'cancel')}
                            className="min-h-[34px] px-2 rounded-lg bg-surface-container-high border border-surface-container-highest/60 font-bold inline-flex items-center gap-1"
                          >
                            <XCircle className="w-3 h-3" /> Annuler
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
              {rows.length === 0 && !loading && (
                <tr>
                  <td colSpan={9} className="p-6 text-center text-on-surface-variant">
                    Aucune réservation {showAll ? '' : 'active'}.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="text-[11px] text-on-surface-variant">
          Une réservation ne déplace pas le stock : elle réduit la disponibilité jusqu’à
          l’annulation, l’expiration ou la vente réelle. « Servie » est une confirmation manuelle.
        </p>
      </div>
    </Modal>
  );
};

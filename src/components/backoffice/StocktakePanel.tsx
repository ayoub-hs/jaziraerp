import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardList,
  Plus,
  RefreshCw,
  Search,
  XCircle
} from 'lucide-react';
import { Modal } from '../shared/Modal.js';
import { useBackButton } from '../../utils/backButton.js';
import { formatDate } from '../../utils/formatters.js';

interface StocktakeSummary {
  id: string;
  stocktake_number: string;
  location_id: string;
  location_name: string;
  status: 'DRAFT' | 'FINALIZED' | 'CANCELLED';
  notes: string | null;
  created_at: string;
  finalized_at: string | null;
  line_count: number;
  counted_count: number;
}

interface StocktakeLine {
  id: string;
  sku_id: string;
  sku_code: string;
  sku_name: string;
  variant_label: string | null;
  track_lots: number;
  lot_id: string | null;
  lot_code: string | null;
  expiry_date: string | null;
  is_default_lot: number;
  expected_qty: number;
  invoice_qty: number;
  libre_qty: number;
  cost: number;
  counted_qty: number | null;
  variance_qty: number | null;
  posted_variance_qty: number | null;
}

interface StocktakeDetail extends StocktakeSummary {
  lines: StocktakeLine[];
}

interface LocationRow {
  id: string;
  name: string;
  type: string;
  active: number;
}

const STATUS_META: Record<string, { label: string; className: string }> = {
  DRAFT: { label: 'Brouillon', className: 'bg-warning/15 text-warning' },
  FINALIZED: { label: 'Clôturé', className: 'bg-success/15 text-success' },
  CANCELLED: { label: 'Annulé', className: 'bg-surface-container-high text-on-surface-variant' }
};

/** Location/lot cycle count with an atomic finalize into COUNT_ERROR adjustments. */
export const StocktakePanel: React.FC<{ isOpen: boolean; onClose: () => void }> = ({ isOpen, onClose }) => {
  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  const [view, setView] = useState<'list' | 'detail'>('list');
  const [list, setList] = useState<StocktakeSummary[]>([]);
  const [locations, setLocations] = useState<LocationRow[]>([]);
  const [detail, setDetail] = useState<StocktakeDetail | null>(null);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState('');
  const [locationId, setLocationId] = useState('loc-main');
  const [notes, setNotes] = useState('');
  const [includeEmpty, setIncludeEmpty] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<'finalize' | 'cancel' | null>(null);

  const loadList = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/inventory/stocktakes');
      const data = await res.json().catch(() => []);
      if (!res.ok) throw new Error(data.error || 'Échec du chargement des inventaires.');
      setList(Array.isArray(data) ? data : []);
    } catch (err: any) {
      setError(err?.message || 'Échec du chargement des inventaires.');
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
        if (!data.some((location: LocationRow) => location.id === locationId) && data[0]) {
          setLocationId(data[0].id);
        }
      }
    } catch {
      // The location select falls back to loc-main.
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setView('list');
    setDetail(null);
    setCounts({});
    setFilter('');
    setNotes('');
    setError(null);
    setNotice(null);
    setConfirmAction(null);
    void loadList();
    void loadLocations();
  }, [isOpen]);

  const openStocktake = async (id: string) => {
    setLoading(true);
    setError(null);
    setNotice(null);
    setConfirmAction(null);
    try {
      const res = await fetch(`/api/inventory/stocktakes/${id}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Inventaire introuvable.');
      setDetail(data);
      setCounts(Object.fromEntries(
        (data.lines || []).map((line: StocktakeLine) => [
          line.id,
          line.counted_qty === null || line.counted_qty === undefined ? '' : String(line.counted_qty)
        ])
      ));
      setView('detail');
    } catch (err: any) {
      setError(err?.message || 'Inventaire introuvable.');
    } finally {
      setLoading(false);
    }
  };

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/inventory/stocktakes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ location_id: locationId, notes: notes.trim() || null, include_empty: includeEmpty })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Création impossible.');
      setNotes('');
      await loadList();
      await openStocktake(data.id);
    } catch (err: any) {
      setError(err?.message || 'Création impossible.');
    } finally {
      setLoading(false);
    }
  };

  const handleSaveCounts = async () => {
    if (!detail) return;
    const payload = detail.lines
      .filter(line => String(counts[line.id] ?? '').trim() !== '')
      .map(line => ({ line_id: line.id, counted_qty: Number(counts[line.id]) }));
    if (payload.length === 0) {
      setError('Saisissez au moins une quantité comptée.');
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/inventory/stocktakes/${detail.id}/counts`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ counts: payload })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Enregistrement impossible.');
      setDetail(data);
      setCounts(Object.fromEntries(
        (data.lines || []).map((line: StocktakeLine) => [
          line.id,
          line.counted_qty === null || line.counted_qty === undefined ? '' : String(line.counted_qty)
        ])
      ));
      setNotice(`${payload.length} comptage(s) enregistré(s).`);
    } catch (err: any) {
      setError(err?.message || 'Enregistrement impossible.');
    } finally {
      setSaving(false);
    }
  };

  const handleFinalize = async () => {
    if (!detail) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/inventory/stocktakes/${detail.id}/finalize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Clôture impossible.');
      setDetail(data.stocktake);
      setCounts(Object.fromEntries(
        (data.stocktake.lines || []).map((line: StocktakeLine) => [
          line.id,
          line.counted_qty === null || line.counted_qty === undefined ? '' : String(line.counted_qty)
        ])
      ));
      setNotice(`${(data.posted || []).length} ajustement(s) de stock comptabilisé(s).`);
      setConfirmAction(null);
      await loadList();
    } catch (err: any) {
      setError(err?.message || 'Clôture impossible.');
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = async () => {
    if (!detail) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/inventory/stocktakes/${detail.id}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Annulation impossible.');
      setDetail(data);
      setNotice('Inventaire annulé.');
      setConfirmAction(null);
      await loadList();
    } catch (err: any) {
      setError(err?.message || 'Annulation impossible.');
    } finally {
      setSaving(false);
    }
  };

  const visibleLines = useMemo(() => {
    if (!detail) return [];
    const term = filter.trim().toLowerCase();
    if (!term) return detail.lines;
    return detail.lines.filter(line =>
      `${line.sku_name} ${line.sku_code} ${line.variant_label || ''} ${line.lot_code || ''}`
        .toLowerCase()
        .includes(term)
    );
  }, [detail, filter]);

  const isDraft = detail?.status === 'DRAFT';

  if (!isOpen) return null;

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Inventaire physique" size="lg" mobileSheet>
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

        {view === 'list' || !detail ? (
          <>
            <form onSubmit={handleCreate} className="rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest p-3">
              <h3 className="font-bold uppercase tracking-wider text-on-surface-variant flex items-center gap-1.5">
                <Plus className="w-4 h-4" /> Nouvel inventaire
              </h3>
              <p className="mt-1 text-on-surface-variant">
                Fige les quantités attendues de l’emplacement (SKU et lots avec du stock) pour un comptage. Cochez l’option pour ajouter aussi les SKU actifs et lots réels sans stock.
              </p>
              <div className="mt-2 grid grid-cols-1 sm:grid-cols-[200px_1fr_auto] gap-2 items-end">
                <label className="block font-bold text-on-surface">
                  Emplacement
                  <select
                    aria-label="Emplacement de l'inventaire"
                    value={locationId}
                    onChange={event => setLocationId(event.target.value)}
                    className="mt-1 w-full min-h-[44px] px-2 rounded-xl border border-surface-container-highest/60 bg-surface-container text-xs text-on-surface"
                  >
                    {locations.map(location => (
                      <option key={location.id} value={location.id}>{location.name}</option>
                    ))}
                  </select>
                </label>
                <label className="block font-bold text-on-surface">
                  Note (optionnel)
                  <input
                    type="text"
                    value={notes}
                    onChange={event => setNotes(event.target.value)}
                    placeholder="Inventaire mensuel, rayon…"
                    className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container text-xs text-on-surface"
                  />
                </label>
                <button
                  type="submit"
                  disabled={loading}
                  className="min-h-[44px] px-3 rounded-xl bg-primary-container text-on-primary-container font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-40"
                >
                  <ClipboardList className="w-4 h-4" /> Démarrer
                </button>
              </div>
              <label className="mt-2 flex items-center gap-2 font-bold text-on-surface">
                <input
                  type="checkbox"
                  aria-label="Inclure les articles à zéro"
                  checked={includeEmpty}
                  onChange={event => setIncludeEmpty(event.target.checked)}
                  className="w-4 h-4"
                />
                Inclure les articles à zéro (SKU actifs et lots réels)
              </label>
            </form>

            <div className="flex items-center justify-between">
              <h3 className="font-bold uppercase tracking-wider text-on-surface-variant">Inventaires récents</h3>
              <button
                type="button"
                onClick={() => void loadList()}
                className="min-h-[36px] px-2.5 rounded-lg bg-surface-container border border-surface-container-highest/60 font-bold inline-flex items-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Actualiser
              </button>
            </div>
            <div className="overflow-x-auto rounded-xl border border-surface-container-highest/60 max-h-[45vh] overflow-y-auto">
              <table className="w-full text-left text-xs min-w-[620px]">
                <thead className="sticky top-0 bg-surface-container-high text-on-surface-variant uppercase text-[10px]">
                  <tr>
                    <th className="p-2">Numéro</th>
                    <th className="p-2">Emplacement</th>
                    <th className="p-2">Date</th>
                    <th className="p-2 text-center">Comptés</th>
                    <th className="p-2">Statut</th>
                    <th className="p-2 text-right">Ouvrir</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-container-highest/40">
                  {list.map(item => {
                    const meta = STATUS_META[item.status] || STATUS_META.DRAFT;
                    return (
                      <tr key={item.id}>
                        <td className="p-2 font-mono font-bold text-on-surface">{item.stocktake_number}</td>
                        <td className="p-2 text-on-surface">{item.location_name}</td>
                        <td className="p-2 text-on-surface-variant">{formatDate(item.created_at)}</td>
                        <td className="p-2 text-center font-mono">{item.counted_count}/{item.line_count}</td>
                        <td className="p-2">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${meta.className}`}>{meta.label}</span>
                        </td>
                        <td className="p-2 text-right">
                          <button
                            type="button"
                            onClick={() => void openStocktake(item.id)}
                            className="min-h-[36px] px-2.5 rounded-lg bg-surface-container-high border border-surface-container-highest/60 font-bold"
                          >
                            Ouvrir
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {list.length === 0 && !loading && (
                    <tr>
                      <td colSpan={6} className="p-6 text-center text-on-surface-variant">Aucun inventaire.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest p-3">
              <div>
                <p className="font-mono font-bold text-on-surface">{detail.stocktake_number}</p>
                <p className="text-on-surface-variant">
                  {detail.location_name} · {formatDate(detail.created_at)}
                  {detail.notes ? ` · ${detail.notes}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${(STATUS_META[detail.status] || STATUS_META.DRAFT).className}`}>
                  {(STATUS_META[detail.status] || STATUS_META.DRAFT).label}
                </span>
                <button
                  type="button"
                  onClick={() => { setView('list'); setDetail(null); }}
                  className="min-h-[36px] px-2.5 rounded-lg bg-surface-container-high border border-surface-container-highest/60 font-bold"
                >
                  Liste
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 rounded-xl border border-surface-container-highest/60 bg-surface-container px-2">
                <Search className="w-3.5 h-3.5 text-on-surface-variant" />
                <input
                  type="text"
                  value={filter}
                  onChange={event => setFilter(event.target.value)}
                  placeholder="Filtrer article ou lot…"
                  className="min-h-[38px] bg-transparent text-xs text-on-surface outline-none"
                />
              </label>
              <p className="text-on-surface-variant">
                {detail.lines.filter(line => line.counted_qty !== null).length}/{detail.lines.length} comptés
              </p>
            </div>

            <div className="overflow-x-auto rounded-xl border border-surface-container-highest/60 max-h-[45vh] overflow-y-auto">
              <table className="w-full text-left text-xs min-w-[760px]">
                <thead className="sticky top-0 bg-surface-container-high text-on-surface-variant uppercase text-[10px] z-10">
                  <tr>
                    <th className="p-2">Article</th>
                    <th className="p-2">Lot</th>
                    <th className="p-2 text-right">Attendu</th>
                    <th className="p-2 text-right">Compté</th>
                    <th className="p-2 text-right">Écart</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-container-highest/40">
                  {visibleLines.map(line => {
                    const counted = counts[line.id];
                    const variance = String(counted ?? '').trim() === ''
                      ? null
                      : Math.round((Number(counted) - Number(line.expected_qty)) * 1000) / 1000;
                    const displayedVariance = line.posted_variance_qty ?? variance;
                    return (
                      <tr key={line.id}>
                        <td className="p-2">
                          <p className="font-bold text-on-surface">
                            {line.sku_name}
                            {line.variant_label ? ` · ${line.variant_label}` : ''}
                          </p>
                          <p className="font-mono text-[10px] text-on-surface-variant">{line.sku_code}</p>
                        </td>
                        <td className="p-2 font-mono text-on-surface-variant">
                          {line.lot_code && line.is_default_lot !== 1
                            ? `${line.lot_code}${line.expiry_date ? ` · ${formatDate(line.expiry_date)}` : ''}`
                            : '—'}
                        </td>
                        <td className="p-2 text-right font-mono">{line.expected_qty}</td>
                        <td className="p-2 text-right">
                          <input
                            type="number"
                            min={0}
                            step="any"
                            aria-label={`Quantité comptée ${line.sku_code}`}
                            value={counts[line.id] ?? ''}
                            onChange={event => setCounts(prev => ({ ...prev, [line.id]: event.target.value }))}
                            disabled={!isDraft}
                            className="w-24 min-h-[36px] px-2 rounded-lg border border-surface-container-highest/60 bg-surface-container text-right font-mono text-xs text-on-surface disabled:opacity-50"
                          />
                        </td>
                        <td className={`p-2 text-right font-mono font-bold ${
                          displayedVariance === null || displayedVariance === 0
                            ? 'text-on-surface-variant'
                            : displayedVariance < 0 ? 'text-error' : 'text-success'
                        }`}>
                          {displayedVariance === null || displayedVariance === 0
                            ? '—'
                            : displayedVariance > 0 ? `+${displayedVariance}` : String(displayedVariance)}
                        </td>
                      </tr>
                    );
                  })}
                  {visibleLines.length === 0 && (
                    <tr>
                      <td colSpan={5} className="p-6 text-center text-on-surface-variant">Aucune ligne.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {isDraft && confirmAction && (
              <div className="rounded-xl border border-warning/40 bg-warning/10 p-3 space-y-2">
                <p className="font-bold text-warning">
                  {confirmAction === 'finalize'
                    ? 'La clôture comptabilise les écarts en ajustements COUNT_ERROR et fige l’inventaire.'
                    : 'L’annulation abandonne les comptages ; aucun stock ne sera modifié.'}
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void (confirmAction === 'finalize' ? handleFinalize() : handleCancel())}
                    disabled={saving}
                    className="min-h-[40px] px-3 rounded-xl bg-primary-container text-on-primary-container font-bold disabled:opacity-40"
                  >
                    {saving ? 'Traitement…' : confirmAction === 'finalize' ? 'Confirmer la clôture' : 'Confirmer l’annulation'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmAction(null)}
                    className="min-h-[40px] px-3 rounded-xl bg-surface-container border border-surface-container-highest/60 font-bold"
                  >
                    Retour
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-surface-container-highest/60 pt-3">
              <div className="flex gap-2">
                {isDraft && (
                  <button
                    type="button"
                    onClick={() => setConfirmAction('cancel')}
                    className="min-h-[44px] px-3 rounded-xl bg-surface-container border border-error/30 text-error font-bold inline-flex items-center gap-1.5"
                  >
                    <XCircle className="w-4 h-4" /> Annuler l’inventaire
                  </button>
                )}
              </div>
              <div className="flex gap-2">
                {isDraft && (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleSaveCounts()}
                      disabled={saving}
                      className="min-h-[44px] px-3 rounded-xl bg-surface-container-high border border-surface-container-highest/60 font-bold disabled:opacity-40"
                    >
                      Enregistrer les comptages
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmAction('finalize')}
                      className="min-h-[44px] px-4 rounded-xl bg-primary-container text-on-primary-container font-bold"
                    >
                      Clôturer l’inventaire
                    </button>
                  </>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
};

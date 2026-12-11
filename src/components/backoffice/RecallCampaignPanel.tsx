import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Download, Megaphone, Plus, RefreshCw, X } from 'lucide-react';
import { Modal } from '../shared/Modal.js';
import { formatDateTime } from '../../utils/formatters.js';

interface RecallCampaign {
  id: string;
  campaign_number: string;
  target_type: 'LOT' | 'SERIAL';
  target_id: string;
  target_label: string;
  reason: string;
  status: 'ACTIVE' | 'CLOSED';
  notes: string | null;
  created_by: string | null;
  created_at: string;
  closed_at: string | null;
  target_count?: number;
  pending_count?: number;
  returned_count?: number;
  targets?: RecallTarget[];
  counts?: Record<string, number>;
}

interface RecallTarget {
  id: string;
  customer_name: string | null;
  customer_phone: string | null;
  sale_id: string | null;
  quantity: number;
  contact_status: 'PENDING' | 'CONTACTED' | 'RETURNED' | 'DISMISSED';
  notes: string | null;
}

const STATUS_LABELS: Record<string, string> = {
  PENDING: 'À contacter',
  CONTACTED: 'Contacté',
  RETURNED: 'Retourné',
  DISMISSED: 'Sans suite'
};

/** Lot/serial recall contact list. Creating and reading campaigns is ADMIN-only. */
export const RecallCampaignPanel: React.FC<{ isOpen: boolean; onClose: () => void }> = ({ isOpen, onClose }) => {
  const [list, setList] = useState<RecallCampaign[]>([]);
  const [selected, setSelected] = useState<RecallCampaign | null>(null);
  const [type, setType] = useState<'LOT' | 'SERIAL'>('LOT');
  const [code, setCode] = useState('');
  const [skuCode, setSkuCode] = useState('');
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/inventory/recalls');
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Impossible de charger les rappels.');
      setList(Array.isArray(data) ? data : []);
    } catch (err: any) {
      setError(err?.message || 'Impossible de charger les rappels.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setSelected(null);
    setCode('');
    setSkuCode('');
    setReason('');
    setNotes('');
    setError(null);
    setNotice(null);
    void loadList();
  }, [isOpen, loadList]);

  const openCampaign = async (id: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/inventory/recalls/${id}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Rappel introuvable.');
      setSelected(data);
    } catch (err: any) {
      setError(err?.message || 'Rappel introuvable.');
    } finally {
      setLoading(false);
    }
  };

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/inventory/recalls', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          target_type: type,
          target_code: code.trim(),
          sku_code: skuCode.trim() || null,
          reason: reason.trim(),
          notes: notes.trim() || null
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Création du rappel impossible.');
      setNotice(`Campagne ${data.campaign_number} créée (${data.targets?.length || 0} client(s)).`);
      setCode('');
      setSkuCode('');
      setReason('');
      setNotes('');
      setSelected(data);
      await loadList();
    } catch (err: any) {
      setError(err?.message || 'Création du rappel impossible.');
    } finally {
      setSaving(false);
    }
  };

  const changeStatus = async (targetId: string, contactStatus: string) => {
    if (!selected) return;
    setError(null);
    try {
      const res = await fetch(`/api/inventory/recalls/${selected.id}/targets/${targetId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contact_status: contactStatus })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Mise à jour impossible.');
      setSelected(data);
      await loadList();
    } catch (err: any) {
      setError(err?.message || 'Mise à jour impossible.');
    }
  };

  const closeCampaign = async () => {
    if (!selected) return;
    if (!window.confirm(`Clôturer la campagne ${selected.campaign_number} ?`)) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/inventory/recalls/${selected.id}/close`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Clôture impossible.');
      setSelected(data);
      setNotice(`Campagne ${data.campaign_number} clôturée.`);
      await loadList();
    } catch (err: any) {
      setError(err?.message || 'Clôture impossible.');
    } finally {
      setSaving(false);
    }
  };

  const exportCsv = async () => {
    if (!selected) return;
    setError(null);
    try {
      const res = await fetch(`/api/inventory/recalls/${selected.id}/export.csv`);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Export impossible.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${selected.campaign_number}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setError(err?.message || 'Export impossible.');
    }
  };

  const statusBadge = (status: RecallTarget['contact_status']) => {
    const tone = status === 'RETURNED'
      ? 'bg-success/10 text-success border-success/30'
      : status === 'CONTACTED'
        ? 'bg-info/10 text-info border-info/30'
        : status === 'DISMISSED'
          ? 'bg-surface-container-high text-on-surface-variant border-surface-container-highest/60'
          : 'bg-warning/15 text-warning border-warning/30';
    return (
      <span className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold ${tone}`}>
        {STATUS_LABELS[status] || status}
      </span>
    );
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Rappels de lots & séries" size="lg" mobileSheet>
      <div className="space-y-4 text-xs">
        {error && (
          <p role="alert" className="flex items-center gap-2 rounded-xl border border-error/30 bg-error-container/30 p-3 font-bold text-error">
            <AlertCircle className="h-4 w-4 shrink-0" /> {error}
          </p>
        )}
        {notice && (
          <p role="status" className="flex items-center gap-2 rounded-xl border border-success/30 bg-success/10 p-3 font-bold text-success">
            <CheckCircle2 className="h-4 w-4 shrink-0" /> {notice}
          </p>
        )}

        {!selected ? (
          <>
            <form onSubmit={create} className="rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest p-3 space-y-2">
              <h3 className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-on-surface-variant">
                <Plus className="h-4 w-4" /> Nouvelle campagne
              </h3>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  aria-pressed={type === 'LOT'}
                  onClick={() => setType('LOT')}
                  className={`min-h-[40px] rounded-lg font-bold ${type === 'LOT' ? 'bg-primary-container text-on-primary-container' : 'bg-surface-container text-on-surface-variant'}`}
                >
                  Lot
                </button>
                <button
                  type="button"
                  aria-pressed={type === 'SERIAL'}
                  onClick={() => setType('SERIAL')}
                  className={`min-h-[40px] rounded-lg font-bold ${type === 'SERIAL' ? 'bg-primary-container text-on-primary-container' : 'bg-surface-container text-on-surface-variant'}`}
                >
                  Numéro de série
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className="block font-bold text-on-surface">
                  {type === 'LOT' ? 'Code du lot' : 'Numéro de série'}
                  <input
                    aria-label={type === 'LOT' ? 'Code du lot' : 'Numéro de série'}
                    value={code}
                    onChange={event => setCode(event.target.value)}
                    placeholder={type === 'LOT' ? 'ex: LOT-2026-A' : 'ex: SN-12345'}
                    required
                    className="mt-1 w-full min-h-[40px] px-3 rounded-lg border border-surface-container-highest/60 bg-surface-container font-mono text-on-surface"
                  />
                </label>
                <label className="block font-bold text-on-surface">
                  Code SKU (si lot ambigu)
                  <input
                    aria-label="Code SKU du rappel"
                    value={skuCode}
                    onChange={event => setSkuCode(event.target.value)}
                    placeholder="optionnel"
                    className="mt-1 w-full min-h-[40px] px-3 rounded-lg border border-surface-container-highest/60 bg-surface-container font-mono text-on-surface"
                  />
                </label>
              </div>
              <label className="block font-bold text-on-surface">
                Motif
                <input
                  aria-label="Motif du rappel"
                  value={reason}
                  onChange={event => setReason(event.target.value)}
                  placeholder="ex: rupture de chaîne du froid"
                  required
                  className="mt-1 w-full min-h-[40px] px-3 rounded-lg border border-surface-container-highest/60 bg-surface-container text-on-surface"
                />
              </label>
              <label className="block font-bold text-on-surface">
                Notes (optionnel)
                <input
                  aria-label="Notes du rappel"
                  value={notes}
                  onChange={event => setNotes(event.target.value)}
                  className="mt-1 w-full min-h-[40px] px-3 rounded-lg border border-surface-container-highest/60 bg-surface-container text-on-surface"
                />
              </label>
              <p className="text-on-surface-variant">
                La campagne fige les clients et téléphones des ventes concernées. Aucun stock n’est
                modifié et aucun message n’est envoyé automatiquement.
              </p>
              <button
                type="submit"
                disabled={saving || loading}
                className="min-h-[44px] w-full rounded-xl bg-primary-container text-on-primary-container font-bold disabled:opacity-40"
              >
                {saving ? 'Création…' : 'Créer la campagne'}
              </button>
            </form>

            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-on-surface-variant">
                <Megaphone className="h-4 w-4" /> Campagnes
              </h3>
              <button
                type="button"
                onClick={() => void loadList()}
                disabled={loading}
                className="min-h-[36px] px-2.5 rounded-lg bg-surface-container border border-surface-container-highest/60 font-bold inline-flex items-center gap-1.5 disabled:opacity-40"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Actualiser
              </button>
            </div>
            {list.length === 0 ? (
              <p className="rounded-xl border border-surface-container-highest/60 p-4 text-on-surface-variant">
                Aucune campagne de rappel.
              </p>
            ) : (
              <ul className="space-y-2">
                {list.map(campaign => (
                  <li key={campaign.id}>
                    <button
                      type="button"
                      onClick={() => void openCampaign(campaign.id)}
                      className="w-full rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest p-3 text-left hover:border-primary/40"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono font-black text-on-surface">{campaign.campaign_number}</span>
                        <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                          campaign.status === 'ACTIVE'
                            ? 'border-warning/30 bg-warning/15 text-warning'
                            : 'border-surface-container-highest/60 bg-surface-container-high text-on-surface-variant'
                        }`}>
                          {campaign.status === 'ACTIVE' ? 'Active' : 'Clôturée'}
                        </span>
                      </div>
                      <p className="mt-1 font-bold text-on-surface">{campaign.target_label}</p>
                      <p className="text-on-surface-variant">
                        {campaign.reason} · {campaign.target_count ?? 0} client(s) ·{' '}
                        {campaign.pending_count ?? 0} à contacter · {campaign.returned_count ?? 0} retour(s)
                      </p>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-mono font-black text-on-surface">{selected.campaign_number}</p>
                <p className="mt-1 font-bold text-on-surface">{selected.target_label}</p>
                <p className="text-on-surface-variant">{selected.reason}</p>
                <p className="text-on-surface-variant">
                  Créée le {formatDateTime(selected.created_at)}
                  {selected.closed_at ? ` · clôturée le ${formatDateTime(selected.closed_at)}` : ''}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void exportCsv()}
                  className="min-h-[40px] px-3 rounded-xl bg-surface-container-high border border-surface-container-highest/60 font-bold inline-flex items-center gap-1.5"
                >
                  <Download className="h-4 w-4" /> CSV
                </button>
                {selected.status === 'ACTIVE' && (
                  <button
                    type="button"
                    onClick={() => void closeCampaign()}
                    disabled={saving}
                    className="min-h-[40px] px-3 rounded-xl bg-error-container/20 border border-error/30 text-error font-bold disabled:opacity-40"
                  >
                    Clôturer
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  className="min-h-[40px] px-3 rounded-xl bg-surface-container border border-surface-container-highest/60 font-bold inline-flex items-center gap-1.5"
                >
                  <X className="h-4 w-4" /> Retour
                </button>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-surface-container-highest/60">
              <table className="w-full min-w-[620px] text-left text-[11px]">
                <thead className="bg-surface-container-high uppercase tracking-wider text-on-surface-variant text-[10px]">
                  <tr>
                    <th className="p-2">Client</th>
                    <th className="p-2">Téléphone</th>
                    <th className="p-2 text-right">Qté</th>
                    <th className="p-2">Statut</th>
                  </tr>
                </thead>
                <tbody>
                  {(selected.targets || []).map(target => (
                    <tr key={target.id} className="border-t border-surface-container-highest/40">
                      <td className="p-2 font-bold text-on-surface">{target.customer_name || 'Client passager'}</td>
                      <td className="p-2 font-mono text-on-surface-variant">{target.customer_phone || '—'}</td>
                      <td className="p-2 text-right font-mono">{target.quantity}</td>
                      <td className="p-2">
                        <div className="flex items-center gap-2">
                          {statusBadge(target.contact_status)}
                          {selected.status === 'ACTIVE' && (
                            <select
                              aria-label={`Statut de contact ${target.customer_name || target.id}`}
                              value={target.contact_status}
                              onChange={event => void changeStatus(target.id, event.target.value)}
                              className="min-h-[32px] rounded-lg border border-surface-container-highest/60 bg-surface-container px-1 text-[11px] text-on-surface"
                            >
                              {Object.entries(STATUS_LABELS).map(([value, label]) => (
                                <option key={value} value={value}>{label}</option>
                              ))}
                            </select>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {(selected.targets || []).length === 0 && (
                    <tr>
                      <td colSpan={4} className="p-4 text-center text-on-surface-variant">
                        Aucune vente cliente pour cette cible.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <p className="text-on-surface-variant">
              Le CSV contient les noms et téléphones pour contacter les clients. Aucun envoi
              automatique n’est effectué.
            </p>
          </>
        )}
      </div>
    </Modal>
  );
};

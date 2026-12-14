import React, { useEffect, useState } from 'react';
import { AlertTriangle, Pencil, RefreshCw, Trash2, WifiOff, X } from 'lucide-react';
import { formatDateTime, formatMoney, roundMoney } from '../../utils/formatters.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { syncManager } from '../../services/syncManager.js';
import { readLastSyncAt } from '../../services/syncMeta.js';
import type { PendingSyncItem } from '../../db/clientDb.js';
import { getAdminSession, isAdminAuthenticated } from '../../services/adminSession.js';

function lineLabel(line: any): string {
  return String(line?.product_name_snapshot || line?.quick_add_name || line?.description || line?.name || line?.sku_id || 'Article libre');
}

function tenderRows(payload: any): Array<[string, number]> {
  if (!payload) return [];
  const rows: Array<[string, number]> = [
    ['Espèces', Number(payload.cash_paid) || 0],
    ['Carte bancaire', Number(payload.card_paid) || 0],
    ['Chèque', Number(payload.check_paid) || 0],
    ['Traite', Number(payload.traite_paid) || 0],
    ['Virement', Number(payload.transfer_paid) || 0],
    ['Portefeuille', Number(payload.wallet_paid) || 0],
    ['Crédit client', Number(payload.credit_amount) || 0]
  ];
  return rows.filter(([, amount]) => amount > 0);
}

interface PosOfflineReviewProps {
  isOpen: boolean;
  onClose: () => void;
  onChanged: () => void;
}

export const PosOfflineReview: React.FC<PosOfflineReviewProps> = ({ isOpen, onClose, onChanged }) => {
  useModalScanPause(isOpen);
  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);
  const [items, setItems] = useState<PendingSyncItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [voiding, setVoiding] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [correctingId, setCorrectingId] = useState<string | null>(null);
  const [draftItems, setDraftItems] = useState<any[]>([]);
  const [draftTenders, setDraftTenders] = useState<Record<string, number>>({});
  const [managerPin, setManagerPin] = useState('');
  const adminSession = getAdminSession();
  const isSupervisor = adminSession?.role === 'ADMIN' || adminSession?.role === 'MANAGER';

  const load = async () => {
    setItems(await syncManager.getReviewItems());
  };

  useEffect(() => {
    if (isOpen) {
      void load();
      setLastSyncAt(readLastSyncAt());
      setError(null);
      setVoiding(null);
      setReason('');
      setCorrectingId(null);
      setManagerPin('');
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const retry = async () => {
    setBusy(true);
    setError(null);
    try {
      await syncManager.retryReviewItems();
      await load();
      onChanged();
    } catch (err: any) {
      setError(err.message || 'Synchronisation impossible.');
    } finally {
      setBusy(false);
    }
  };

  const startCorrection = (item: PendingSyncItem) => {
    setCorrectingId(item.temp_client_id);
    setDraftItems((item.payload?.items || []).map((line: any) => ({ ...line })));
    setDraftTenders({
      cash_paid: Number(item.payload?.cash_paid) || 0,
      cash_tendered: Number(item.payload?.cash_tendered ?? item.payload?.cash_paid) || 0,
      card_paid: Number(item.payload?.card_paid) || 0,
      check_paid: Number(item.payload?.check_paid) || 0,
      traite_paid: Number(item.payload?.traite_paid) || 0,
      transfer_paid: Number(item.payload?.transfer_paid) || 0,
      wallet_paid: Number(item.payload?.wallet_paid) || 0,
      credit_amount: Number(item.payload?.credit_amount) || 0
    });
    setManagerPin('');
    setError(null);
  };

  const submitCorrection = async (item: PendingSyncItem) => {
    if (draftItems.length === 0) {
      setError('Au moins une ligne est requise pour renvoyer la vente.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await syncManager.correctReviewSale(
        item.temp_client_id,
        {
          items: draftItems.map(line => ({
            ...line,
            quantity: Number(line.quantity) || 0,
            unit_price: Number(line.unit_price) || 0,
            discount_amount: Number(line.discount_amount) || 0
          })),
          cash_paid: Number(draftTenders.cash_paid) || 0,
          cash_tendered: Number(draftTenders.cash_tendered) || 0,
          card_paid: Number(draftTenders.card_paid) || 0,
          check_paid: Number(draftTenders.check_paid) || 0,
          traite_paid: Number(draftTenders.traite_paid) || 0,
          transfer_paid: Number(draftTenders.transfer_paid) || 0,
          wallet_paid: Number(draftTenders.wallet_paid) || 0,
          credit_amount: Number(draftTenders.credit_amount) || 0
        },
        isSupervisor ? undefined : { approvalPin: managerPin }
      );
      setCorrectingId(null);
      setManagerPin('');
      await load();
      onChanged();
    } catch (err: any) {
      setError(err.message || 'Correction impossible.');
    } finally {
      setBusy(false);
    }
  };

  const voidItem = async (item: PendingSyncItem) => {
    if (!reason.trim()) {
      setError('Un motif de 3 caractères minimum est requis pour annuler.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await syncManager.voidReviewItem(item.temp_client_id, reason.trim());
      setVoiding(null);
      setReason('');
      await load();
      onChanged();
    } catch (err: any) {
      setError(err.message || 'Annulation impossible.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4" role="presentation">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="pos-offline-title" className="w-full sm:max-w-lg max-h-[85dvh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-surface-container border border-surface-container-highest/60 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 id="pos-offline-title" className="font-headline font-bold text-base flex items-center gap-2"><WifiOff className="w-5 h-5 text-warning" /> File hors-ligne</h2>
          <button type="button" onClick={onClose} aria-label="Fermer" className="min-w-[44px] min-h-[44px] rounded-xl hover:bg-surface-container-high flex items-center justify-center text-on-surface-variant"><X className="w-5 h-5" /></button>
        </div>
        <p className="text-xs text-on-surface-variant">
          Les opérations terminées hors-ligne sont rejouées une seule fois. Une opération refusée reste ici jusqu’à correction ou annulation par un administrateur.
        </p>
        <div data-testid="pos-sync-health" className="grid grid-cols-3 gap-2 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest p-3 text-[11px]">
          <div>
            <p className="font-bold uppercase tracking-wider text-on-surface-variant">Réseau</p>
            <p className="font-bold">{typeof navigator !== 'undefined' && navigator.onLine === false ? 'Hors-ligne' : 'En ligne'}</p>
          </div>
          <div>
            <p className="font-bold uppercase tracking-wider text-on-surface-variant">Dernière synchro</p>
            <p className="font-mono">{lastSyncAt ? formatDateTime(lastSyncAt) : 'Jamais'}</p>
          </div>
          <div>
            <p className="font-bold uppercase tracking-wider text-on-surface-variant">À revoir</p>
            <p className="font-mono">{items.length}</p>
          </div>
        </div>
        {error && <div role="alert" className="rounded-xl bg-error/10 border border-error/20 px-3 py-2 text-xs font-bold text-error flex items-center gap-2"><AlertTriangle className="w-4 h-4" /> {error}</div>}
        <div className="flex-1 min-h-0 overflow-y-auto space-y-2">
          {items.map(item => (
            <div key={item.temp_client_id} className="rounded-xl bg-surface-container-lowest border border-warning/30 p-3 space-y-1.5 text-xs">
              <div className="flex justify-between gap-2">
                <span className="font-bold">{item.action_type} · {item.payload?.receipt_number || item.temp_client_id.slice(0, 16)}</span>
                <span className="text-on-surface-variant">{formatDateTime(item.created_at)}</span>
              </div>
              <p className="text-error font-mono text-[11px] break-words">{item.error || 'EN ATTENTE DE REVUE'}</p>
              {item.action_type === 'SALE' && Array.isArray(item.payload?.items) && (
                <div className="space-y-1 text-on-surface-variant">
                  <div className="font-bold text-on-surface">
                    {item.payload?.customer_snapshot?.name || (item.payload?.customer_id ? 'Client' : 'Client passager')}
                  </div>
                  {item.payload.items.map((line: any, index: number) => (
                    <div key={index} className="flex justify-between gap-2">
                      <span className="truncate">{lineLabel(line)} × {line.quantity}</span>
                      <span className="font-mono tabular-nums shrink-0">
                        {formatMoney(roundMoney(Number(line.unit_price || 0) * Number(line.quantity || 0) - Number(line.discount_amount || 0)))}
                      </span>
                    </div>
                  ))}
                  {tenderRows(item.payload).length > 0 && (
                    <div className="flex flex-wrap gap-x-2 gap-y-0.5">
                      {tenderRows(item.payload).map(([label, amount]) => (
                        <span key={label}>{label} <span className="font-mono tabular-nums">{formatMoney(amount)}</span></span>
                      ))}
                    </div>
                  )}
                </div>
              )}
              {item.action_type === 'SALE' && correctingId === item.temp_client_id && (
                <div className="space-y-2 rounded-lg bg-surface-container p-2 border border-surface-container-highest/60">
                  <p className="font-bold text-on-surface">Corriger la vente</p>
                  {draftItems.map((line, index) => (
                    <div key={index} className="flex items-center gap-1.5">
                      <span className="flex-1 truncate font-bold">{lineLabel(line)}</span>
                      <input
                        aria-label={`Quantité ${lineLabel(line)}`}
                        type="number"
                        min="0"
                        step="0.001"
                        value={line.quantity}
                        onChange={event => setDraftItems(prev => prev.map((row, i) => i === index ? { ...row, quantity: event.target.value } : row))}
                        className="w-24 min-h-[44px] px-2 rounded-lg bg-surface-container-lowest border border-surface-container-highest/60 font-mono"
                      />
                      <button
                        type="button"
                        aria-label={`Retirer ${lineLabel(line)}`}
                        onClick={() => setDraftItems(prev => prev.filter((_, i) => i !== index))}
                        className="min-w-[44px] min-h-[44px] rounded-lg bg-error/15 text-error flex items-center justify-center shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                  <div className="grid grid-cols-2 gap-1.5">
                    {([
                      ['cash_paid', 'Espèces appliquées'],
                      ['cash_tendered', 'Espèces remises'],
                      ['card_paid', 'Carte bancaire'],
                      ['check_paid', 'Chèque'],
                      ['traite_paid', 'Traite'],
                      ['transfer_paid', 'Virement'],
                      ['wallet_paid', 'Portefeuille'],
                      ['credit_amount', 'Crédit client']
                    ] as Array<[string, string]>).map(([key, label]) => (
                      <label key={key} className="space-y-0.5">
                        <span className="font-bold text-on-surface-variant">{label}</span>
                        <input
                          aria-label={label}
                          type="number"
                          min="0"
                          step="0.001"
                          value={draftTenders[key] ?? 0}
                          onChange={event => setDraftTenders(prev => ({ ...prev, [key]: Number(event.target.value) || 0 }))}
                          className="w-full min-h-[44px] px-2 rounded-lg bg-surface-container-lowest border border-surface-container-highest/60 font-mono"
                        />
                      </label>
                    ))}
                  </div>
                  <div className="flex justify-between font-bold text-on-surface">
                    <span>Total TTC corrigé</span>
                    <span className="font-mono tabular-nums">
                      {formatMoney(roundMoney(draftItems.reduce((sum, line) => sum + Number(line.unit_price || 0) * Number(line.quantity || 0) - Number(line.discount_amount || 0), 0) - Math.min(Number(item.payload?.total_discount) || 0, draftItems.reduce((sum, line) => sum + Number(line.unit_price || 0) * Number(line.quantity || 0) - Number(line.discount_amount || 0), 0))))}
                    </span>
                  </div>
                  {!isSupervisor && (
                    <label className="block space-y-0.5">
                      <span className="font-bold text-on-surface-variant">PIN du responsable</span>
                      <input
                        aria-label="PIN du responsable"
                        type="password"
                        inputMode="numeric"
                        autoComplete="off"
                        value={managerPin}
                        onChange={event => setManagerPin(event.target.value)}
                        className="w-full min-h-[44px] px-2 rounded-lg bg-surface-container-lowest border border-surface-container-highest/60 font-mono"
                      />
                    </label>
                  )}
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setCorrectingId(null)}
                      className="min-h-[44px] px-3 rounded-lg bg-surface-container-high border border-surface-container-highest/60 font-bold"
                    >
                      Fermer
                    </button>
                    <button
                      type="button"
                      onClick={() => void submitCorrection(item)}
                      disabled={busy || draftItems.length === 0}
                      className="flex-1 min-h-[44px] px-3 rounded-lg bg-primary-container text-on-primary-container font-bold disabled:opacity-50"
                    >
                      Renvoyer la vente corrigée
                    </button>
                  </div>
                </div>
              )}
              <div className="flex justify-between items-center gap-2">
                <span className="font-mono text-on-surface-variant">{item.payload?.total_ttc ? `${Number(item.payload.total_ttc).toFixed(3)} DT` : ''}</span>
                <div className="flex items-center gap-1.5">
                {item.action_type === 'SALE' && correctingId !== item.temp_client_id && (
                  <button type="button" onClick={() => startCorrection(item)} className="min-h-[44px] px-2 rounded-lg bg-primary/15 text-primary border border-primary/30 font-bold flex items-center gap-1">
                    <Pencil className="w-3.5 h-3.5" /> Corriger
                  </button>
                )}
                {isAdminAuthenticated() ? (
                  voiding === item.temp_client_id ? (
                    <div className="flex items-center gap-1.5 flex-1 justify-end">
                      <input aria-label="Motif d’annulation" value={reason} onChange={event => setReason(event.target.value)} placeholder="Motif" className="flex-1 min-h-[44px] px-2 rounded-lg bg-surface-container border border-surface-container-highest/60" />
                      <button type="button" onClick={() => void voidItem(item)} disabled={busy} className="min-h-[44px] px-2 rounded-lg bg-error text-on-error font-bold">Confirmer</button>
                    </div>
                  ) : (
                    <button type="button" onClick={() => { setVoiding(item.temp_client_id); setReason(''); }} className="min-h-[44px] px-2 rounded-lg bg-error/15 text-error border border-error/30 font-bold flex items-center gap-1">
                      <Trash2 className="w-3.5 h-3.5" /> Annuler
                    </button>
                  )
                ) : (
                  <span className="text-[10px] text-on-surface-variant">Annulation réservée à l’administrateur</span>
                )}
                </div>
              </div>
            </div>
          ))}
          {items.length === 0 && <p className="text-center text-xs text-on-surface-variant py-8">Aucune opération en revue.</p>}
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => void retry()} disabled={busy} className="flex-1 min-h-[44px] rounded-xl bg-primary-container text-on-primary-container font-bold text-sm flex items-center justify-center gap-2 disabled:opacity-50">
            <RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} /> Réessayer
          </button>
          <button type="button" onClick={async () => { setBusy(true); try { await syncManager.flushSyncQueue(); } catch {} finally { setBusy(false); await load(); onChanged(); } }} disabled={busy} className="flex-1 min-h-[44px] rounded-xl bg-surface-container-high font-bold text-sm">Synchroniser</button>
        </div>
      </div>
    </div>
  );
};

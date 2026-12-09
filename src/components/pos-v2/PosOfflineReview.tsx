import React, { useEffect, useState } from 'react';
import { AlertTriangle, RefreshCw, Trash2, WifiOff, X } from 'lucide-react';
import { formatDateTime } from '../../utils/formatters.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { syncManager } from '../../services/syncManager.js';
import { readLastSyncAt } from '../../services/syncMeta.js';
import type { PendingSyncItem } from '../../db/clientDb.js';
import { isAdminAuthenticated } from '../../services/adminSession.js';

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
              <div className="flex justify-between items-center gap-2">
                <span className="font-mono text-on-surface-variant">{item.payload?.total_ttc ? `${Number(item.payload.total_ttc).toFixed(3)} DT` : ''}</span>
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

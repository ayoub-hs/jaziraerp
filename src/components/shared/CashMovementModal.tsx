import React, { useState, useEffect } from 'react';
import { X, ArrowDownRight, ArrowUpRight, AlertCircle, Check } from 'lucide-react';
import type { RegisterSession } from '../../types/index.js';
import { syncManager } from '../../services/syncManager.js';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { useRequestKey } from '../../hooks/useRequestKey.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';
import { formatMoney, formatDateTime } from '../../utils/formatters.js';

interface CashMovementModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeSession: RegisterSession | null;
  onSuccess: () => void;
}

export const CashMovementModal: React.FC<CashMovementModalProps> = ({
  isOpen,
  onClose,
  activeSession,
  onSuccess
}) => {
  useModalScanPause(isOpen);
  const { keyFor, clear: clearRequestKey } = useRequestKey();

  const [type, setType] = useState<'CASH_IN' | 'CASH_OUT'>('CASH_OUT');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [recentMovements, setRecentMovements] = useState<any[]>([]);
  const [loadingMovements, setLoadingMovements] = useState(false);

  const fetchMovements = async () => {
    if (!activeSession?.id) return;
    setLoadingMovements(true);
    try {
      const res = await fetch(`/api/register/session/${activeSession.id}`);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.movements)) {
          setRecentMovements([...data.movements].reverse().slice(0, 10));
        }
      }
    } catch {
      // ignore
    } finally {
      setLoadingMovements(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      setAmount('');
      setReason('');
      setError(null);
      fetchMovements();
    }
  }, [isOpen, activeSession?.id]);

  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSession) {
      setError('Aucune session de caisse active trouvée');
      return;
    }

    const parsedAmount = parseFloat(amount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      setError('Le montant doit être supérieur à 0 DT');
      return;
    }
    if (!reason.trim()) {
      setError('Le motif / justificatif est requis');
      return;
    }

    setSubmitting(true);
    setError(null);

    const movementBase = {
      session_id: activeSession.id,
      type,
      amount: parsedAmount,
      reason: reason.trim(),
      date: new Date().toISOString()
    };
    const clientRequestId = keyFor(JSON.stringify(movementBase));
    const movementPayload = {
      ...movementBase,
      client_request_id: clientRequestId
    };

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      try {
        await syncManager.queueOfflineAction('CASH_MOVEMENT', movementPayload, clientRequestId);
        clearRequestKey();
        setAmount('');
        setReason('');
        onSuccess();
        onClose();
        return;
      } catch (err: any) {
        setError(err.message || 'Erreur lors de la mise en attente hors ligne du mouvement de caisse');
        setSubmitting(false);
        return;
      }
    }

    try {
      const res = await fetch('/api/register/movement', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(movementPayload)
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Échec de l\'enregistrement du mouvement de caisse');
      }

      clearRequestKey();
      setAmount('');
      setReason('');
      onSuccess();
      onClose();
    } catch (err: any) {
      if (err.name === 'TypeError' || err.message?.includes('fetch')) {
        try {
          await syncManager.queueOfflineAction('CASH_MOVEMENT', movementPayload, clientRequestId);
          clearRequestKey();
          onSuccess();
          onClose();
          return;
        } catch (queueErr: any) {
          setError(queueErr.message || 'Échec de la mise en attente hors ligne du mouvement de caisse');
          return;
        }
      }
      setError(err.message || 'Erreur lors de l\'enregistrement du mouvement de caisse');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-background/80 backdrop-blur-md p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-200">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="cash-movement-title"
        tabIndex={-1}
        className="my-auto bg-surface-container rounded-2xl shadow-2xl max-w-md w-full max-h-[calc(100dvh-1rem)] flex flex-col overflow-hidden border border-surface-container-highest/60 text-on-surface outline-none"
      >
        <div className="shrink-0 bg-surface-container-low text-on-surface px-5 py-4 flex items-center justify-between border-b border-surface-container-highest/60">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary shadow-[0_0_12px_rgba(78,222,163,0.15)]">
              {type === 'CASH_OUT' ? (
                <ArrowUpRight className="w-4 h-4 text-[#ffb4ab]" />
              ) : (
                <ArrowDownRight className="w-4 h-4 text-primary" />
              )}
            </div>
            <div>
              <h2 id="cash-movement-title" className="text-base font-headline font-bold text-on-surface">Mouvement de Caisse</h2>
              <p className="text-[11px] text-on-surface-variant">Entrée / Sortie d'espèces en caisse</p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Fermer"
            className="text-on-surface hover:text-on-surface min-w-[44px] min-h-[44px] flex items-center justify-center p-2 rounded-lg hover:bg-surface-container-high transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
            {/* Movement Type Tabs */}
            <div className="grid grid-cols-2 gap-2 p-1 bg-surface-container-low rounded-xl border border-surface-container-highest/40">
              <button
                type="button"
                onClick={() => setType('CASH_OUT')}
                className={`py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                  type === 'CASH_OUT'
                    ? 'bg-error-container/20 text-[#ffb4ab] border border-error/30 shadow-xs'
                    : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high/50'
                }`}
              >
                <ArrowUpRight className="w-4 h-4" />
                Décaissement (Dépense)
              </button>
              <button
                type="button"
                onClick={() => setType('CASH_IN')}
                className={`py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                  type === 'CASH_IN'
                    ? 'bg-primary/15 text-primary border border-primary/30 shadow-xs'
                    : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high/50'
                }`}
              >
                <ArrowDownRight className="w-4 h-4" />
                Encaissement (Ajout)
              </button>
            </div>

            <div>
              <label className="block text-xs font-bold text-on-surface-variant mb-1">
                Montant (DT) *
              </label>
              <input
                type="number"
                step="0.001"
                min="0.001"
                required
                autoFocus
                value={amount}
                onChange={e => setAmount(e.target.value)}
                placeholder="10.000"
                className="w-full text-pos-input font-bold font-mono px-3 py-2 bg-surface-container-lowest border border-surface-container-highest rounded-xl text-on-surface placeholder:text-on-surface-variant/40 focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-on-surface-variant mb-1">
                Motif / Justificatif *
              </label>
              <input
                type="text"
                required
                value={reason}
                onChange={e => setReason(e.target.value)}
                placeholder={type === 'CASH_OUT' ? 'ex. Café, fournitures, entretien...' : 'ex. Ajout de 50 DT en monnaie...'}
                className="w-full text-sm px-3 py-2 bg-surface-container-lowest border border-surface-container-highest rounded-xl text-on-surface placeholder:text-on-surface-variant/40 focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none"
              />
            </div>

            {error && (
              <div className="flex items-center gap-2 text-error bg-error-container/20 border border-error/30 px-3 py-2 rounded-xl text-xs font-semibold">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {/* Recent Cash Movements for Active Session */}
            <div className="pt-2 border-t border-surface-container-highest/40">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold text-on-surface-variant uppercase tracking-wider">
                  Mouvements récents de la session
                </span>
                {recentMovements.length > 0 && (
                  <span className="text-[11px] text-on-surface-variant font-mono">
                    {recentMovements.length} mouvement(s)
                  </span>
                )}
              </div>

              {loadingMovements ? (
                <div className="text-center py-3 text-xs text-on-surface-variant animate-pulse">
                  Chargement des mouvements...
                </div>
              ) : recentMovements.length === 0 ? (
                <div className="text-center py-3 text-xs text-on-surface-variant/70 italic bg-surface-container-lowest/50 rounded-xl border border-surface-container-highest/20">
                  Aucun mouvement enregistré pour cette session.
                </div>
              ) : (
                <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                  {recentMovements.map((mov) => {
                    const isOut = mov.type === 'CASH_OUT';
                    return (
                      <div
                        key={mov.id}
                        className="flex items-center justify-between p-2 rounded-xl bg-surface-container-lowest border border-surface-container-highest/40 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`shrink-0 px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              isOut
                                ? 'bg-error-container/30 text-[#ffb4ab]'
                                : 'bg-primary/20 text-primary'
                            }`}
                          >
                            {isOut ? 'SORTIE' : 'ENTRÉE'}
                          </span>
                          <span className="truncate text-on-surface font-medium" title={mov.reason}>
                            {mov.reason}
                          </span>
                        </div>
                        <div className="text-right shrink-0 pl-2">
                          <div
                            className={`font-mono font-bold ${
                              isOut ? 'text-[#ffb4ab]' : 'text-primary'
                            }`}
                          >
                            {isOut ? '-' : '+'}{formatMoney(mov.amount)}
                          </div>
                          <div className="text-[10px] text-on-surface-variant/60 font-mono">
                            {formatDateTime(mov.date || mov.created_at)}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <div className="shrink-0 p-3 sm:p-4 bg-surface-container-low border-t border-surface-container-highest/60 flex gap-3">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 min-h-[44px] py-2.5 bg-surface-container-high hover:bg-surface-container-highest text-on-surface font-bold rounded-xl text-sm transition-colors"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={submitting}
              className={`flex-1 min-h-[44px] py-2.5 font-bold rounded-xl text-sm shadow transition-colors ${
                type === 'CASH_OUT'
                  ? 'bg-rose-600 hover:bg-rose-700 text-white'
                  : 'bg-primary hover:opacity-90 text-on-primary'
              }`}
            >
              {submitting
                ? 'Enregistrement...'
                : type === 'CASH_OUT'
                ? 'Enregistrer Décaissement'
                : 'Enregistrer Encaissement'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

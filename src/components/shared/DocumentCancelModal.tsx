import React, { useEffect, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';

interface DocumentCancelModalProps {
  isOpen: boolean;
  title: string;
  documentNumber: string;
  warning?: string;
  confirmLabel?: string;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}

export const DocumentCancelModal: React.FC<DocumentCancelModalProps> = ({
  isOpen,
  title,
  documentNumber,
  warning,
  confirmLabel = 'Confirmer l’annulation',
  onClose,
  onConfirm
}) => {
  useModalScanPause(isOpen);
  useBackButton(() => {
    if (isOpen) {
      onClose();
      return true;
    }
    return false;
  }, isOpen);

  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setReason('');
      setError(null);
    }
  }, [isOpen, documentNumber]);

  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);

  if (!isOpen) return null;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (reason.trim().length < 3) {
      setError('Le motif d’annulation est obligatoire (3 caractères minimum).');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onConfirm(reason.trim());
      onClose();
    } catch (err: any) {
      setError(err.message || 'Annulation impossible.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 backdrop-blur-sm p-3">
      <div ref={dialogRef} role="dialog" aria-modal="true" className="bg-surface-container text-on-surface rounded-2xl shadow-2xl w-full max-w-md p-5 space-y-4 border border-surface-container-highest/60">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-black flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-error" />
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg hover:bg-surface-container-high"
            aria-label="Fermer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="rounded-xl border border-error/30 bg-error/10 p-3 text-xs text-error">
          <div className="font-mono font-bold">{documentNumber}</div>
          <p className="mt-1">
            {warning || 'Le document reste archivé avec son numéro. Il ne sera ni supprimé ni renuméroté.'}
          </p>
        </div>

        {error && (
          <div className="rounded-xl border border-error/30 bg-error/10 p-3 text-xs font-semibold text-error">
            {error}
          </div>
        )}

        <form onSubmit={submit} className="space-y-3">
          <label className="block">
            <span className="text-[11px] font-bold uppercase text-on-surface-variant">Motif *</span>
            <textarea
              rows={3}
              value={reason}
              onChange={e => setReason(e.target.value)}
              className="mt-1 w-full p-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-xs text-on-surface outline-none focus:border-primary/60"
            />
          </label>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 rounded-xl bg-surface-container-high hover:bg-surface-container-highest border border-surface-container-highest/60 text-xs font-bold text-on-surface"
            >
              Retour
            </button>
            <button
              type="submit"
              disabled={busy || reason.trim().length < 3}
              className="min-h-[44px] px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold disabled:opacity-50"
            >
              {busy ? 'Annulation…' : confirmLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

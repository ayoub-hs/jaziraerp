import React, { useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';

interface ConfirmDeleteModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void> | void;
  title: string;
  message?: string;
  itemName?: string;
  confirmButtonText?: string;
}

export const ConfirmDeleteModal: React.FC<ConfirmDeleteModalProps> = ({
  isOpen,
  onClose,
  onConfirm,
  title,
  message,
  itemName,
  confirmButtonText = 'Supprimer'
}) => {
  useModalScanPause(isOpen);

  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);

  if (!isOpen) return null;

  const handleConfirm = async () => {
    setIsDeleting(true);
    setError(null);
    try {
      await onConfirm();
      onClose();
    } catch (err: any) {
      setError(err.message || 'Échec de la suppression');
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div ref={dialogRef} role="dialog" aria-modal="true" className="bg-surface-container rounded-2xl shadow-2xl max-w-sm w-full overflow-hidden border border-surface-container-highest/60 text-on-surface animate-in fade-in zoom-in-95 duration-100">
        <div className="p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="w-10 h-10 rounded-xl bg-error/40 border border-error/30 text-error flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <button
              onClick={onClose}
              disabled={isDeleting}
              aria-label="Fermer"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center p-2 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div>
            <h3 className="text-base font-black text-on-surface">{title}</h3>
            <p className="text-xs text-on-surface-variant mt-1.5 leading-relaxed">
              {message || (
                <>
                  Êtes-vous sûr de vouloir supprimer {itemName ? <strong className="text-on-surface font-bold">&quot;{itemName}&quot;</strong> : 'cet élément'} ?
                  S'il est lié à des transactions historiques, il sera désactivé/archivé en toute sécurité.
                </>
              )}
            </p>
          </div>

          {error && (
            <div className="p-2.5 bg-error-container/40 border border-error/40 rounded-xl text-error text-xs font-semibold">
              {error}
            </div>
          )}

          <div className="flex items-center gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isDeleting}
              className="flex-1 min-h-[44px] py-2.5 bg-surface-container-high hover:bg-surface-container-highest text-on-surface border border-surface-container-highest/60 text-xs font-bold rounded-xl transition-colors disabled:opacity-50 cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              disabled={isDeleting}
              className="flex-1 min-h-[44px] py-2.5 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-xl shadow-xs transition-colors disabled:opacity-50 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {isDeleting ? 'Suppression...' : confirmButtonText}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

import React from 'react';
import { Undo2, X } from 'lucide-react';

interface PosUndoToastProps {
  message: string;
  actionLabel?: string;
  onUndo: () => void;
  onDismiss: () => void;
}

/** Non-blocking undo affordance for destructive POS actions. */
export const PosUndoToast: React.FC<PosUndoToastProps> = ({
  message,
  actionLabel = 'Annuler',
  onUndo,
  onDismiss
}) => (
  <div
    role="status"
    aria-live="polite"
    className="fixed bottom-4 left-4 z-50 flex items-center gap-3 rounded-xl border border-surface-container-highest bg-surface-container-high px-3.5 py-2.5 text-xs font-semibold text-on-surface shadow-2xl animate-in fade-in slide-in-from-bottom-2 duration-150"
  >
    <Undo2 className="w-4 h-4 text-tertiary shrink-0" />
    <span>{message}</span>
    <button
      type="button"
      onClick={onUndo}
      className="min-h-[36px] px-3 rounded-lg bg-primary-container hover:bg-primary text-on-primary-container font-bold transition-colors"
    >
      {actionLabel}
    </button>
    <button
      type="button"
      onClick={onDismiss}
      aria-label="Fermer"
      className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors"
    >
      <X className="w-4 h-4" />
    </button>
  </div>
);

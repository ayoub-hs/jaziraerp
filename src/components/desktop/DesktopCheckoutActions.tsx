import React from 'react';
import { Check, ChevronRight, FileText, RefreshCw } from 'lucide-react';
import type { RegisterSession } from '../../types/index.js';
import { formatMoney } from '../../utils/formatters.js';

interface DesktopCheckoutActionsProps {
  totalTTC: number;
  cartLength: number;
  activeSession: RegisterSession | null;
  isDirectSubmitting: boolean;
  onFastCash: () => void;
  onOpenCheckout: () => void;
}

/**
 * Desktop checkout has exactly two paths: exact-cash checkout, or the detailed
 * modal for every other tender and for cash with change.
 */
export const DesktopCheckoutActions: React.FC<DesktopCheckoutActionsProps> = ({
  totalTTC,
  cartLength,
  activeSession,
  isDirectSubmitting,
  onFastCash,
  onOpenCheckout
}) => {
  const sessionOpen = Boolean(activeSession && activeSession.status === 'OPEN');
  const fastCashDisabled = cartLength === 0 || isDirectSubmitting;

  return (
    <div className="grid grid-cols-[1.15fr_1fr] gap-2 pt-1 border-t border-surface-container-high/80">
      <button
        type="button"
        disabled={fastCashDisabled}
        onClick={onFastCash}
        className={`group min-h-[58px] rounded-xl px-3.5 py-2 font-headline transition-all flex items-center justify-between gap-2 btn-tactile shadow-lg disabled:opacity-40 disabled:cursor-not-allowed disabled:shadow-none ${
          sessionOpen
            ? 'bg-primary-container hover:bg-primary text-on-primary-container shadow-[0_0_24px_rgba(16,185,129,0.3)]'
            : 'bg-tertiary-container hover:bg-tertiary text-on-tertiary'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0 text-left">
          {isDirectSubmitting ? (
            <RefreshCw className="w-5 h-5 animate-spin shrink-0" />
          ) : (
            <Check className="w-5 h-5 group-hover:scale-110 transition-transform shrink-0" />
          )}
          <div className="flex flex-col min-w-0">
            <span className="text-sm font-bold leading-tight truncate">
              {sessionOpen ? 'Encaisser espèces' : 'Ouvrir la caisse'}
            </span>
            <span className="text-pos-badge opacity-80 font-normal truncate">
              {isDirectSubmitting
                ? 'Encaissement en cours...'
                : sessionOpen
                ? 'Sans rendu • F12'
                : 'Session requise'}
            </span>
          </div>
        </div>
        <span className="font-headline font-bold text-lg tabular-nums shrink-0">
          {formatMoney(totalTTC)}
        </span>
      </button>

      <button
        type="button"
        disabled={cartLength === 0 || isDirectSubmitting}
        onClick={onOpenCheckout}
        className="min-h-[58px] rounded-xl px-3.5 py-2 bg-surface-container hover:bg-surface-container-high border border-surface-container-high text-on-surface font-headline transition-all flex items-center justify-between gap-2 btn-tactile disabled:opacity-40 disabled:cursor-not-allowed"
      >
        <div className="flex items-center gap-2 min-w-0 text-left">
          <FileText className="w-5 h-5 text-on-surface-variant shrink-0" />
          <div className="flex flex-col min-w-0">
            <span className="text-sm font-bold leading-tight truncate">Paiement détaillé</span>
            <span className="text-pos-badge text-on-surface-variant truncate">
              Carte, crédit, chèque, mixte • F11
            </span>
          </div>
        </div>
        <ChevronRight className="w-4 h-4 text-on-surface-variant/50 shrink-0" />
      </button>
    </div>
  );
};

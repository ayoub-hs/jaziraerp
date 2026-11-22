import React from 'react';
import { Banknote, CreditCard, Wallet, FileText, AlertCircle, RefreshCw, Check } from 'lucide-react';
import type { Customer, RegisterSession } from '../../types/index.js';
import { formatMoney, sanitizeNumericInput } from '../../utils/formatters.js';

type InlinePaymentMode = 'CASH' | 'CARD' | 'CREDIT';

interface DesktopInlineTenderProps {
  totalTTC: number;
  cartLength: number;
  activeSession: RegisterSession | null;
  isDirectSubmitting: boolean;
  inlinePaymentMode: InlinePaymentMode;
  onSelectMode: (mode: InlinePaymentMode) => void;
  cardEnabled: boolean;
  creditEnabled: boolean;
  extendedEnabled: boolean;
  selectedCustomer: Customer | null;
  onRequestCustomer: () => void;
  quickCashOptions: Array<{ label: string; amount: number; change: number }>;
  effectiveTendered: number;
  liveChangeDue: number;
  liveRemainingDue: number;
  cashTenderedInput: string;
  onCashTenderedChange: (value: string) => void;
  onValidate: () => void;
  onOpenCheckout: () => void;
  onOpenSessionModal?: () => void;
}

export const DesktopInlineTender: React.FC<DesktopInlineTenderProps> = ({
  totalTTC,
  cartLength,
  activeSession,
  isDirectSubmitting,
  inlinePaymentMode,
  onSelectMode,
  cardEnabled,
  creditEnabled,
  extendedEnabled,
  selectedCustomer,
  onRequestCustomer,
  quickCashOptions,
  effectiveTendered,
  liveChangeDue,
  liveRemainingDue,
  cashTenderedInput,
  onCashTenderedChange,
  onValidate,
  onOpenCheckout,
  onOpenSessionModal
}) => {
  return (
    <>
    <div className="space-y-2 pt-1 border-t border-surface-container-high/80">
      {/* Payment Mode Selector Tabs */}
      <div className="grid grid-cols-4 gap-1.5">
        <button
          type="button"
          onClick={() => onSelectMode('CASH')}
          className={`flex flex-col items-center justify-center py-2 px-1 rounded-xl transition-all border shadow-xs btn-tactile ${
            inlinePaymentMode === 'CASH'
              ? 'bg-primary-container text-on-primary-container border-primary font-bold shadow-[0_0_12px_rgba(16,185,129,0.25)]'
              : 'bg-surface-container text-on-surface hover:bg-surface-container-high border-surface-container-high'
          }`}
        >
          <Banknote className="w-4 h-4 mb-0.5 text-primary" />
          <span className="text-pos-badge font-semibold">Espèces [F8]</span>
        </button>

        {cardEnabled && (
          <button
            type="button"
            onClick={() => onSelectMode('CARD')}
            className={`flex flex-col items-center justify-center py-2 px-1 rounded-xl transition-all border shadow-xs btn-tactile ${
              inlinePaymentMode === 'CARD'
                ? 'bg-primary-container text-on-primary-container border-primary font-bold shadow-[0_0_12px_rgba(16,185,129,0.25)]'
                : 'bg-surface-container text-on-surface hover:bg-surface-container-high border-surface-container-high'
            }`}
          >
            <CreditCard className="w-4 h-4 mb-0.5 text-secondary" />
            <span className="text-pos-badge font-semibold">Carte [F9]</span>
          </button>
        )}

        {creditEnabled && (
          <button
            type="button"
            onClick={() => {
              if (selectedCustomer) {
                onSelectMode('CREDIT');
              } else {
                onRequestCustomer();
              }
            }}
            className={`flex flex-col items-center justify-center py-2 px-1 rounded-xl transition-all border shadow-xs btn-tactile ${
              inlinePaymentMode === 'CREDIT'
                ? 'bg-tertiary-container text-on-tertiary border-tertiary font-bold shadow-[0_0_12px_rgba(245,158,11,0.25)]'
                : 'bg-surface-container text-on-surface hover:bg-surface-container-high border-surface-container-high'
            }`}
            title={selectedCustomer ? "Vente à crédit sur le compte client [F10]" : "Sélectionner d'abord un client pour le crédit"}
          >
            <Wallet className="w-4 h-4 mb-0.5 text-tertiary" />
            <span className="text-pos-badge font-semibold">Crédit [F10]</span>
          </button>
        )}

        {extendedEnabled && (
          <button
            type="button"
            aria-label="Chèque/Traite..."
            onClick={() => {
              if (cartLength > 0 && activeSession?.status === 'OPEN') {
                onOpenCheckout();
              }
            }}
            className="flex flex-col items-center justify-center py-2 px-1 rounded-xl bg-surface-container text-on-surface hover:bg-surface-container-high border border-surface-container-high transition-all shadow-xs btn-tactile"
            title="Ouvrir le formulaire complet pour Chèques, Traites, Virements ou règlements mixtes [F11]"
          >
            <FileText className="w-4 h-4 mb-0.5 text-on-surface-variant" />
            <span className="text-pos-badge font-semibold">Chèque/Traite...</span>
          </button>
        )}
      </div>

      {/* CONDITIONAL TENDER INPUTS BASED ON INLINE PAYMENT MODE */}
      {inlinePaymentMode === 'CASH' && (
        <div className="space-y-1.5">
          {/* Fast Tender Shortcut Buttons */}
          <div className="grid grid-cols-4 gap-1.5">
            {quickCashOptions.map((opt, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => onCashTenderedChange(opt.amount.toFixed(3))}
                className={`py-1.5 px-1 rounded-lg text-xs font-mono font-bold border transition-all text-center flex flex-col items-center justify-center btn-tactile ${
                  Math.abs(effectiveTendered - opt.amount) < 0.001
                    ? 'bg-primary/25 text-primary border-primary shadow-xs'
                    : 'bg-surface-container text-on-surface hover:bg-surface-container-high border-surface-container-high'
                }`}
              >
                <span className="truncate w-full">{opt.label}</span>
                {opt.change > 0 && (
                  <span className="text-pos-badge text-primary/80 font-normal">
                    Rendu: {formatMoney(opt.change)}
                  </span>
                )}
              </button>
            ))}
          </div>

          {/* Custom Tender Input & Real-Time Change / Remaining Display */}
          <div className="flex items-center gap-2">
            <div className="flex-1 flex items-center gap-1.5 bg-surface-container border border-surface-container-high rounded-xl px-2.5 py-1.5">
              <span className="text-pos-caption font-bold text-on-surface-variant shrink-0">Reçu:</span>
              <input
                type="number"
                step="0.5"
                min="0"
                value={cashTenderedInput}
                onFocus={e => e.target.select()}
                onChange={e => onCashTenderedChange(sanitizeNumericInput(e.target.value))}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    onValidate();
                  }
                }}
                placeholder={totalTTC.toFixed(3)}
                className="w-full text-xl font-mono font-black text-on-surface bg-transparent focus:outline-none text-right"
              />
              <span className="text-pos-badge font-mono text-on-surface-variant shrink-0">DT</span>
            </div>

            <div className={`flex-1 flex items-center justify-between px-3 py-1.5 rounded-xl border font-mono text-xs font-bold ${
              effectiveTendered >= totalTTC
                ? 'bg-primary-container/20 text-primary border-primary/40'
                : 'bg-tertiary-container/20 text-tertiary border-tertiary/40'
            }`}>
              <span className="text-pos-badge font-sans uppercase font-bold">
                {effectiveTendered >= totalTTC ? 'Rendu:' : 'Reste:'}
              </span>
              <span className="text-xl tabular-nums font-black">
                {formatMoney(effectiveTendered >= totalTTC ? liveChangeDue : liveRemainingDue)}
              </span>
            </div>
          </div>
        </div>
      )}

      {inlinePaymentMode === 'CARD' && (
        <div className="p-2.5 rounded-xl bg-surface-container border border-surface-container-high flex items-center justify-between text-xs">
          <div className="flex items-center gap-2 text-secondary font-semibold">
            <CreditCard className="w-4 h-4 text-secondary" />
            <span>Terminal TPE / Carte Bancaire (Paiement direct)</span>
          </div>
          <span className="font-mono font-bold text-on-surface">{formatMoney(totalTTC)}</span>
        </div>
      )}

      {inlinePaymentMode === 'CREDIT' && (
        <div className="p-2.5 rounded-xl bg-tertiary-container/20 border border-tertiary-container/40 flex items-center justify-between text-xs">
          <div className="flex items-center gap-2 text-tertiary font-semibold">
            <Wallet className="w-4 h-4 text-tertiary" />
            <span>Crédit sur compte : {selectedCustomer?.name || 'Client requis'}</span>
          </div>
          <span className="font-mono font-bold text-tertiary">{formatMoney(totalTTC)}</span>
        </div>
      )}
    </div>

    {/* Closed Register Notice */}
    {!activeSession && (
      <div className="p-2 bg-tertiary-container/20 border border-tertiary-container/40 rounded-xl flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5 text-tertiary font-semibold">
          <AlertCircle className="w-4 h-4 text-tertiary shrink-0" />
          <span>Caisse fermée — Session requise</span>
        </div>
        <button
          type="button"
          onClick={onOpenSessionModal}
          className="bg-tertiary-container hover:bg-tertiary text-on-tertiary font-bold px-2.5 py-1 rounded-lg text-xs transition-colors shadow-xs btn-tactile"
        >
          Ouvrir
        </button>
      </div>
    )}

    {/* GIANT DIRECT CHECKOUT BUTTON (VALIDER & ENCAISSER) */}
    <button
      disabled={cartLength === 0 || isDirectSubmitting}
      onClick={onValidate}
      className={`group relative w-full h-14 font-headline font-bold rounded-xl transition-all flex items-center justify-between px-4 btn-tactile shadow-lg ${
        cartLength === 0
          ? 'bg-surface-container-high text-on-surface-variant/40 cursor-not-allowed shadow-none'
          : !activeSession || activeSession.status !== 'OPEN'
          ? 'bg-tertiary-container hover:bg-tertiary text-on-tertiary shadow-[0_0_20px_rgba(245,158,11,0.25)]'
          : 'bg-primary-container hover:bg-primary active:scale-[0.99] text-on-primary-container shadow-[0_0_24px_rgba(16,185,129,0.35)]'
      }`}
    >
      <div className="flex items-center gap-2.5">
        {isDirectSubmitting ? (
          <RefreshCw className="w-5 h-5 animate-spin" />
        ) : (
          <Check className="w-5 h-5 group-hover:scale-110 transition-transform" />
        )}
        <div className="flex flex-col text-left">
          <span className="text-sm font-bold leading-tight">
            {!activeSession || activeSession.status !== 'OPEN'
              ? 'Ouvrir la caisse pour encaisser'
              : isDirectSubmitting
              ? 'Encaissement en cours...'
              : 'Valider & Encaisser [Entrée / F12]'}
          </span>
          <span className="text-pos-badge opacity-80 font-normal">
            {inlinePaymentMode === 'CASH'
              ? `Espèces • ${effectiveTendered >= totalTTC ? `Rendu: ${formatMoney(liveChangeDue)}` : 'Montant incomplet'}`
              : inlinePaymentMode === 'CARD'
              ? 'Carte bancaire / TPE sans rendu'
              : `Crédit au compte • ${selectedCustomer?.name || 'Sans client'}`}
          </span>
        </div>
      </div>
      <span className="font-headline font-bold text-xl tabular-nums">
        {formatMoney(totalTTC)}
      </span>
    </button>
    </>
  );
};

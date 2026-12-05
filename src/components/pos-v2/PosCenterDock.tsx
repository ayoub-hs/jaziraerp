import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, HandCoins, Menu, PauseCircle, Store, Tag } from 'lucide-react';
import { formatMoney } from '../../utils/formatters.js';
import type { PosTheme } from '../../services/posTheme.js';
import { lineNet } from './posCart.js';
import type { PosTotals, SkuCartLine } from './posTypes.js';
import { PosThemeToggle } from './PosThemeToggle.js';

interface PosCenterDockProps {
  theme: PosTheme;
  shopName: string;
  session: { session_number: string; counter_name: string } | null;
  offlineReady: boolean;
  offline: boolean;
  pendingSync: number;
  reviewSync: number;
  documentType: 'TICKET' | 'FACTURE';
  cart: SkuCartLine[];
  totals: PosTotals;
  activeLineId: string | null;
  canCheckout: boolean;
  checkoutBusy: boolean;
  heldCount: number;
  optionsOpen: boolean;
  onUpdateQuantity: (lineId: string, quantity: number) => void;
  onUpdatePrice: (lineId: string, price: number) => void;
  onUpdateDiscount: (lineId: string, discount: number) => void;
  onCheckout: () => void;
  onFastCash: () => void;
  onOpenHeld: () => void;
  onOpenRegister: () => void;
  onOpenTools: () => void;
  onSelectTheme: (theme: PosTheme) => void;
  onToggleOptions: () => void;
  onOpenDiscount: () => void;
  onDocumentTypeChange: (value: 'TICKET' | 'FACTURE') => void;
}

const KEYPAD_KEYS = ['7', '8', '9', '4', '5', '6', '1', '2', '3', '.', '0', 'C'] as const;

function itemCount(cart: SkuCartLine[]): number {
  return cart.reduce((sum, line) => sum + line.quantity, 0);
}

export const PosCenterDock: React.FC<PosCenterDockProps> = ({
  theme,
  shopName,
  session,
  offlineReady,
  offline,
  pendingSync,
  reviewSync,
  documentType,
  cart,
  totals,
  activeLineId,
  canCheckout,
  checkoutBusy,
  heldCount,
  optionsOpen,
  onUpdateQuantity,
  onUpdatePrice,
  onUpdateDiscount,
  onCheckout,
  onFastCash,
  onOpenHeld,
  onOpenRegister,
  onOpenTools,
  onSelectTheme,
  onToggleOptions,
  onOpenDiscount,
  onDocumentTypeChange
}) => {
  const [keypadBuffer, setKeypadBuffer] = useState('');
  const [keypadMode, setKeypadMode] = useState<'QUANTITY' | 'AMOUNT' | 'DISCOUNT'>('QUANTITY');
  const activeLine = useMemo(
    () => cart.find(line => line.line_id === activeLineId) ?? cart[0] ?? null,
    [cart, activeLineId]
  );
  const displayValue = keypadBuffer || (activeLine
    ? keypadMode === 'QUANTITY'
      ? activeLine.quantity.toFixed(3)
      : keypadMode === 'AMOUNT'
        ? lineNet(activeLine).toFixed(3)
        : Number(activeLine.discount_amount || 0).toFixed(3)
    : '0.000');
  const amountToCollect = totals.amountToCollect ?? totals.totalDue ?? totals.totalTTC;
  const count = itemCount(cart);
  const statusLabel = offline
    ? 'Hors-ligne'
    : reviewSync > 0
      ? `${reviewSync} à revoir`
      : pendingSync > 0
        ? `${pendingSync} en attente`
        : offlineReady
          ? 'Hors-ligne prêt'
          : 'En ligne';
  const statusClass = offline || reviewSync > 0 || pendingSync > 0 ? 'text-warning' : 'text-success';

  useEffect(() => {
    setKeypadBuffer('');
  }, [activeLine?.line_id]);

  useEffect(() => {
    setKeypadBuffer('');
  }, [keypadMode]);

  const pressKey = (key: string) => {
    if (key === 'C') {
      setKeypadBuffer('');
      return;
    }
    if (key === '.' && keypadBuffer.includes('.')) return;
    if (keypadBuffer.length >= 8) return;
    setKeypadBuffer(current => `${current}${key}`);
  };

  const applyKeypad = () => {
    if (!activeLine || !keypadBuffer) return;
    const value = Number(keypadBuffer);
    if (!Number.isFinite(value) || value < 0) return;
    if (keypadMode === 'QUANTITY') {
      if (value <= 0) return;
      onUpdateQuantity(activeLine.line_id, value);
    } else if (keypadMode === 'AMOUNT') {
      const quantity = activeLine.quantity > 0 ? activeLine.quantity : 1;
      onUpdatePrice(activeLine.line_id, Math.max(0, value + (Number(activeLine.discount_amount) || 0)) / quantity);
    } else {
      onUpdateDiscount(activeLine.line_id, value);
    }
    setKeypadBuffer('');
  };

  return (
    <aside
      aria-label="Totaux et pavé de saisie"
      data-pos-inverse="true"
      className="h-full min-h-0 w-full rounded-2xl border border-surface-container-highest/70 bg-surface-container-low p-3 flex flex-col gap-3 overflow-y-auto [@media(max-height:820px)]:gap-2"
    >
      {theme === 'keycap' && (
        <div className="flex items-start justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <p className="font-mono text-[10px] font-bold uppercase tracking-wider text-warning truncate">
              {shopName || 'Caisse'} · {session?.counter_name || 'Caisse'}
            </p>
            <p className={`font-mono text-[10px] font-bold ${statusClass}`}>
              {statusLabel}
            </p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onOpenRegister}
              aria-label="Caisse et clôture"
              title="Caisse & clôture"
              className="flex h-9 w-9 items-center justify-center rounded-lg bg-surface-container text-on-surface-variant"
            >
              <Store className="h-4 w-4" />
            </button>
            <PosThemeToggle theme={theme} onSelect={onSelectTheme} />
            <button
              type="button"
              onClick={onOpenTools}
              aria-label="Outils de caisse"
              className="flex h-9 w-9 items-center justify-center rounded-lg bg-surface-container text-on-surface-variant"
            >
              <Menu className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      <section className="shrink-0 rounded-xl border border-surface-container-highest/70 bg-surface-container p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-bold uppercase tracking-wider text-on-surface-variant">Total TTC</span>
          <span className="font-mono text-[11px] text-on-surface-variant">{count.toLocaleString('fr-FR')} {count === 1 ? 'article' : 'articles'}</span>
        </div>
        <p aria-live="polite" className="mt-1 font-mono text-3xl xl:text-4xl font-bold text-primary tabular-nums whitespace-nowrap">
          {formatMoney(totals.totalTTC)}
        </p>
        <div className="mt-1 flex items-center justify-between gap-2 font-mono text-[11px] text-on-surface-variant">
          <span>HT {formatMoney(totals.subtotalHT)}</span>
          <span>TVA {formatMoney(totals.tvaAmount)}</span>
        </div>
        {amountToCollect !== totals.totalTTC && (
          <div className="mt-2 flex items-center justify-between border-t border-surface-container-highest/60 pt-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-on-surface-variant">Net à payer</span>
            <span className="font-mono font-bold text-primary tabular-nums">{formatMoney(amountToCollect)}</span>
          </div>
        )}
      </section>

      <div className="flex items-center gap-2 shrink-0">
        {session ? (
          <button
            type="button"
            onClick={onCheckout}
            data-testid="pos-cart-checkout"
            disabled={!canCheckout || cart.length === 0 || checkoutBusy}
            className="flex-1 h-12 rounded-xl bg-primary-container text-on-primary-container font-bold text-sm disabled:opacity-40"
          >
            {checkoutBusy ? 'Encaissement…' : 'Encaisser'}
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenRegister}
            className="flex-1 h-12 rounded-xl border border-warning/40 bg-warning/15 text-warning font-bold text-xs flex items-center justify-center gap-2"
          >
            <AlertCircle className="h-4 w-4" /> Ouvrir la caisse
          </button>
        )}
        <button
          type="button"
          onClick={onFastCash}
          disabled={!canCheckout || cart.length === 0 || checkoutBusy}
          aria-label="Encaissement rapide en espèces"
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-surface-container-highest/70 bg-surface-container-high text-on-surface disabled:opacity-40"
        >
          <HandCoins className="h-5 w-5" />
        </button>
      </div>

      <div className="grid grid-cols-3 gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onOpenHeld}
          className="flex h-11 items-center justify-center gap-1 rounded-xl bg-surface-container text-[11px] font-bold text-on-surface-variant"
        >
          <PauseCircle className="h-4 w-4 shrink-0" /> <span className="truncate">Attente ({heldCount})</span>
        </button>
        <div role="group" aria-label="Type de document" className="flex h-11 items-center rounded-xl bg-surface-container p-0.5">
          <button
            type="button"
            onClick={() => onDocumentTypeChange('TICKET')}
            aria-pressed={documentType === 'TICKET'}
            className={`h-full flex-1 rounded-lg px-0.5 text-[10px] font-bold ${
              documentType === 'TICKET' ? 'bg-primary-container text-on-primary-container' : 'text-on-surface-variant'
            }`}
          >
            Ticket
          </button>
          <button
            type="button"
            onClick={() => onDocumentTypeChange('FACTURE')}
            disabled={documentType === 'TICKET' && offline}
            aria-pressed={documentType === 'FACTURE'}
            title={documentType === 'TICKET' && offline ? 'La vente facturée est disponible en ligne uniquement.' : 'Facture'}
            className={`h-full flex-1 rounded-lg px-0.5 text-[10px] font-bold disabled:opacity-40 ${
              documentType === 'FACTURE' ? 'bg-primary-container text-on-primary-container' : 'text-on-surface-variant'
            }`}
          >
            Facture
          </button>
        </div>
        <button
          type="button"
          onClick={onOpenDiscount}
          aria-pressed={optionsOpen}
          className={`flex h-11 items-center justify-center gap-1 rounded-xl text-[11px] font-bold ${
            theme === 'keycap' ? 'bg-action-attention text-on-action-attention' : 'bg-surface-container text-tertiary'
          }`}
        >
          <Tag className="h-4 w-4 shrink-0" /> <span className="truncate">Remise</span>
        </button>
      </div>

      <section className="flex-1 min-h-0 rounded-xl border border-surface-container-highest/70 bg-surface-container-low p-3 flex flex-col gap-2 [@media(max-height:820px)]:p-2 [@media(max-height:820px)]:gap-1.5">
        <div className="grid grid-cols-3 gap-1 rounded-lg bg-surface-container p-1" role="group" aria-label="Mode du pavé numérique">
          {([
            ['QUANTITY', 'Quantité'],
            ['AMOUNT', 'Montant'],
            ['DISCOUNT', 'Remise']
          ] as const).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              aria-pressed={keypadMode === mode}
              onClick={() => setKeypadMode(mode)}
              className={`h-9 [@media(max-height:820px)]:h-8 rounded-md text-[11px] font-bold ${
                keypadMode === mode ? 'bg-primary-container text-on-primary-container' : 'text-on-surface-variant'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex h-11 [@media(max-height:820px)]:h-10 items-center justify-between gap-2 rounded-lg border border-surface-container-highest/70 bg-surface-container-lowest px-3">
          <span className="text-[10px] font-bold uppercase tracking-wider text-warning">
            {keypadMode === 'QUANTITY' ? 'Quantité' : keypadMode === 'AMOUNT' ? 'Montant ligne' : 'Remise ligne'}
          </span>
          <span className="font-mono text-lg font-bold text-primary tabular-nums">{displayValue}</span>
        </div>
        <p className="truncate text-[11px] font-bold text-on-surface-variant">
          {activeLine ? activeLine.sku.name : 'Sélectionnez une ligne du panier'}
        </p>
        {keypadMode === 'QUANTITY' && activeLine && (
          <div className="grid grid-cols-3 gap-1 [@media(max-height:820px)]:hidden">
            {[1, 6, 12].map(value => (
              <button
                key={value}
                type="button"
                aria-label={`Fixer la quantité à ${value}`}
                onClick={() => {
                  onUpdateQuantity(activeLine.line_id, value);
                  setKeypadBuffer('');
                }}
                className="h-9 rounded-lg bg-surface-container text-[11px] font-bold text-on-surface-variant"
              >
                = {value}
              </button>
            ))}
          </div>
        )}
        <div className="grid flex-1 min-h-0 grid-cols-3 gap-2 [@media(max-height:820px)]:gap-1">
          {KEYPAD_KEYS.map(key => (
            <button
              key={key}
              type="button"
              onClick={() => pressKey(key)}
              className={`min-h-[44px] rounded-lg font-mono text-lg font-bold tabular-nums ${
                key === 'C'
                  ? 'bg-error-container/30 text-error'
                  : 'bg-surface-container text-on-surface'
              }`}
            >
              {key}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={applyKeypad}
          disabled={!activeLine || !keypadBuffer}
          className="h-11 [@media(max-height:820px)]:h-10 rounded-lg bg-primary-container text-on-primary-container text-xs font-bold disabled:opacity-40"
        >
          {keypadMode === 'QUANTITY' ? 'Valider la quantité' : keypadMode === 'AMOUNT' ? 'Valider le montant' : 'Valider la remise'}
        </button>
      </section>
    </aside>
  );
};

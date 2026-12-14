import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Banknote, CreditCard, Landmark, ReceiptText, Split, Tag, Wallet, X } from 'lucide-react';
import { formatMoney, roundMoney } from '../../utils/formatters.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { paymentMethodLabel, type PaymentMethod } from '../../../shared/paymentMethods.js';
import type { CashRoundingMode } from '../../../shared/cashRounding.js';
import {
  APPROVAL_REASONS,
  APPROVAL_REASON_LABELS,
  type ApprovalReason
} from '../../../shared/approvalReasons.js';
import { validateSplitTender } from './posCart.js';
import type { PosCustomer, PosSession, PosTenderInput, PosTotals } from './posTypes.js';
import { PosSaleError } from './posSale.js';

const TUNISIAN_BANKS = [
  'BIAT', 'BNA', 'STB', 'ATB', 'BH', 'UIB', 'Amen Bank', 'Attijari Bank',
  'Banque Zitouna', 'UBCI', 'BT', 'BTE', 'TSB', 'Al Baraka', 'Autre'
];

type TenderMode = 'CASH' | 'CARD' | 'CHECK' | 'TRAITE' | 'TRANSFER' | 'SPLIT';

interface PosCheckoutModalProps {
  isOpen: boolean;
  onClose: () => void;
  totals: PosTotals;
  cartCount: number;
  customer: PosCustomer | null;
  session: PosSession | null;
  enabledMethods: PaymentMethod[];
  cashRoundingMode?: CashRoundingMode;
  approvalContext?: {
    requester: string;
    counter: string;
    before: number;
    after: number;
  };
  onOpenSession: () => void;
  onComplete: (tender: Partial<PosTenderInput>, approvalPassword?: string, approvalReason?: ApprovalReason) => Promise<void>;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function inThirtyDays(): string {
  const date = new Date();
  date.setDate(date.getDate() + 30);
  return date.toISOString().slice(0, 10);
}

function parse(value: string): number {
  const parsed = Number(String(value).replace(',', '.'));
  return Number.isFinite(parsed) ? roundMoney(Math.max(0, parsed)) : 0;
}

export const PosCheckoutModal: React.FC<PosCheckoutModalProps> = ({
  isOpen,
  onClose,
  totals,
  cartCount,
  customer,
  session,
  enabledMethods,
  cashRoundingMode = 'NONE',
  approvalContext,
  onOpenSession,
  onComplete
}) => {
  useModalScanPause(isOpen);
  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);
  const amountDue = totals.amountToCollect ?? totals.totalDue ?? totals.totalTTC;
  const has = (method: PaymentMethod) => enabledMethods.includes(method);
  const splitEnabled = enabledMethods.length > 1;

  const [mode, setMode] = useState<TenderMode>('CASH');
  const [cash, setCash] = useState('');
  const [card, setCard] = useState('0.000');
  const [check, setCheck] = useState('0.000');
  const [traite, setTraite] = useState('0.000');
  const [transfer, setTransfer] = useState('0.000');
  const [wallet, setWallet] = useState('0.000');
  const [credit, setCredit] = useState('0.000');
  const [checkNumber, setCheckNumber] = useState('');
  const [chequeReference, setChequeReference] = useState('');
  const [checkBank, setCheckBank] = useState('BIAT');
  const [checkDueDate, setCheckDueDate] = useState(today);
  const [traiteNumber, setTraiteNumber] = useState('');
  const [traiteBank, setTraiteBank] = useState('BIAT');
  const [traiteDueDate, setTraiteDueDate] = useState(inThirtyDays);
  const [transferReference, setTransferReference] = useState('');
  const [transferBank, setTransferBank] = useState('BIAT');
  const [cardReference, setCardReference] = useState('');
  const [highChangeConfirmed, setHighChangeConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [slow, setSlow] = useState(false);
  const [approvalRequired, setApprovalRequired] = useState(false);
  const [approvalPassword, setApprovalPassword] = useState('');
  const [approvalReason, setApprovalReason] = useState<ApprovalReason>('CUSTOMER_GESTURE');
  const [approvalError, setApprovalError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setMode('CASH');
    setCash(amountDue.toFixed(3));
    setCard('0.000');
    setCheck('0.000');
    setTraite('0.000');
    setTransfer('0.000');
    setWallet('0.000');
    setCredit('0.000');
    setCheckNumber('');
    setChequeReference('');
    setCheckBank('BIAT');
    setCheckDueDate(today());
    setTraiteNumber('');
    setTraiteBank('BIAT');
    setTraiteDueDate(inThirtyDays());
    setTransferReference('');
    setTransferBank('BIAT');
    setCardReference('');
    setHighChangeConfirmed(false);
    setError(null);
    setBusy(false);
    setSlow(false);
    setApprovalRequired(false);
    setApprovalPassword('');
    setApprovalReason('CUSTOMER_GESTURE');
    setApprovalError(null);
  }, [isOpen, amountDue]);

  useEffect(() => {
    if (!busy) {
      setSlow(false);
      return;
    }
    const timer = window.setTimeout(() => setSlow(true), 3000);
    return () => window.clearTimeout(timer);
  }, [busy]);

  const tender = useMemo<Partial<PosTenderInput>>(() => ({
    cash: parse(cash),
    card: parse(card),
    check: parse(check),
    traite: parse(traite),
    transfer: parse(transfer),
    wallet: parse(wallet),
    credit: parse(credit),
    checkNumber,
    checkBank,
    chequeReference,
    traiteNumber,
    traiteBank,
    traiteDueDate,
    transferReference,
    transferBank,
    cardReference
  }), [cash, card, check, traite, transfer, wallet, credit, checkNumber, checkBank, chequeReference, traiteNumber, traiteBank, traiteDueDate, transferReference, transferBank, cardReference]);

  const validation = validateSplitTender(amountDue, tender, customer, {
    rawCashString: cash,
    highChangeConfirmed,
    cashRoundingMode
  });

  const selectMode = (next: TenderMode) => {
    if (next === 'SPLIT' && !splitEnabled) return;
    if (next !== 'CASH' && next !== 'SPLIT' && !has(next)) return;
    setMode(next);
    setError(null);
    setHighChangeConfirmed(false);
    setCash('0.000');
    setCard('0.000');
    setCheck('0.000');
    setTraite('0.000');
    setTransfer('0.000');
    setWallet('0.000');
    setCredit('0.000');
    if (next === 'CASH') setCash(amountDue.toFixed(3));
    if (next === 'CARD') setCard(amountDue.toFixed(3));
    if (next === 'CHECK') setCheck(amountDue.toFixed(3));
    if (next === 'TRAITE') setTraite(amountDue.toFixed(3));
    if (next === 'TRANSFER') setTransfer(amountDue.toFixed(3));
  };

  const nonCash = roundMoney(parse(card) + parse(check) + parse(traite) + parse(transfer) + parse(wallet) + parse(credit));
  const cashRemaining = roundMoney(Math.max(0, amountDue - nonCash));
  const quickCash = useMemo(() => {
    if (cashRemaining <= 0) return [];
    const candidates = new Set<number>();
    for (const step of [5, 10, 20, 50, 100]) {
      const next = Math.ceil(cashRemaining / step) * step;
      if (next > cashRemaining) candidates.add(next);
    }
    return [...candidates].sort((a, b) => a - b).slice(0, 4);
  }, [cashRemaining]);

  if (!isOpen) return null;

  const submit = async (password?: string) => {
    if (busy) return;
    setError(null);
    if (!session || session.status !== 'OPEN') {
      setError('La caisse est fermée. Ouvrez une session avant d’encaisser.');
      return;
    }
    if (!validation.valid) {
      setError(validation.error || 'Règlement invalide.');
      return;
    }
    const disabled = (['WALLET', 'CREDIT', 'CHECK', 'CARD', 'TRAITE', 'TRANSFER'] as const)
      .find(method => {
        const value = method === 'WALLET' ? parse(wallet)
          : method === 'CREDIT' ? parse(credit)
          : method === 'CHECK' ? parse(check)
          : method === 'CARD' ? parse(card)
          : method === 'TRAITE' ? parse(traite)
          : parse(transfer);
        return value > 0 && !has(method);
      });
    if (disabled) {
      setError(`Moyen de paiement désactivé : ${paymentMethodLabel(disabled)}.`);
      return;
    }
    setBusy(true);
    try {
      await onComplete(tender, password);
    } catch (err: any) {
      if (err instanceof PosSaleError && err.code === 'APPROVAL_REQUIRED') {
        setApprovalRequired(true);
        setApprovalError(null);
      } else {
        setError(err?.message || 'Échec de l’encaissement.');
      }
    } finally {
      setBusy(false);
    }
  };

  const submitApproval = async () => {
    if (!approvalPassword.trim()) {
      setApprovalError('Saisissez le PIN responsable ou administrateur, ou le mot de passe maître.');
      return;
    }
    setApprovalError(null);
    setBusy(true);
    try {
      await onComplete(tender, approvalPassword.trim(), approvalReason);
    } catch (err: any) {
      setApprovalError(err?.message || 'Approbation refusée.');
    } finally {
      setBusy(false);
    }
  };

  const onPaymentTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, id: TenderMode) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const enabled = (['CASH', 'CARD', 'CHECK', 'TRAITE', 'TRANSFER', 'SPLIT'] as TenderMode[])
      .filter(tab => tab === 'SPLIT' ? splitEnabled : tab === 'CASH' || has(tab));
    if (enabled.length === 0) return;
    event.preventDefault();
    const current = Math.max(0, enabled.indexOf(id));
    const nextIndex =
      event.key === 'Home' ? 0 :
      event.key === 'End' ? enabled.length - 1 :
      event.key === 'ArrowRight' ? (current + 1) % enabled.length :
      (current - 1 + enabled.length) % enabled.length;
    const target = enabled[nextIndex];
    selectMode(target);
    requestAnimationFrame(() => {
      event.currentTarget.parentElement
        ?.querySelector<HTMLElement>(`[data-tender="${target}"]`)
        ?.focus();
    });
  };

  const paymentTab = (id: TenderMode, label: string, Icon: React.ComponentType<{ className?: string }>) => (
    <button
      key={id}
      type="button"
      role="tab"
      data-tender={id}
      aria-selected={mode === id}
      tabIndex={mode === id ? 0 : -1}
      onKeyDown={event => onPaymentTabKeyDown(event, id)}
      onClick={() => selectMode(id)}
      disabled={id === 'SPLIT' ? !splitEnabled : id !== 'CASH' && !has(id)}
      className={`shrink-0 min-h-[44px] px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-35 ${
        mode === id ? 'bg-primary-container text-on-primary-container border-primary/40' : 'bg-surface-container text-on-surface-variant border-surface-container-highest/60'
      }`}
    >
      <Icon className="w-4 h-4" /> {label}
    </button>
  );

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4" role="presentation">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="pos-checkout-title"
        className="w-full sm:max-w-lg max-h-[95dvh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-surface-container border border-surface-container-highest/60"
      >
        <header className="shrink-0 bg-surface-container-low border-b border-surface-container-highest/60 px-4 py-3 flex items-center justify-between gap-2">
          <div>
            <h2 id="pos-checkout-title" className="font-headline font-bold text-base">Encaisser la vente</h2>
            <p className="text-xs text-on-surface-variant">{customer ? customer.name : 'Client passager'} · {cartCount} ligne(s)</p>
          </div>
          <div className="flex items-center gap-2">
            <div className="text-right">
              <span className="block text-[9px] uppercase tracking-wider text-on-surface-variant font-bold">Total à payer</span>
              <span className="font-mono font-black text-primary text-2xl">{formatMoney(amountDue)}</span>
              {Number(totals.timbreAmount) > 0 && (
                <span className="block text-[10px] text-on-surface-variant">dont timbre {formatMoney(totals.timbreAmount)}</span>
              )}
              {Number(totals.vatRetentionAmount) > 0 && (
                <span className="block text-[10px] text-warning">dont TVA retenue {formatMoney(totals.vatRetentionAmount)}</span>
              )}
            </div>
            <button type="button" onClick={onClose} aria-label="Fermer" className="min-w-[44px] min-h-[44px] rounded-xl hover:bg-surface-container-high flex items-center justify-center text-on-surface-variant">
              <X className="w-5 h-5" />
            </button>
          </div>
        </header>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3">
          {(!session || session.status !== 'OPEN') && (
            <div className="flex items-center justify-between gap-2 rounded-xl bg-warning/10 border border-warning/30 px-3 py-2 text-xs">
              <span className="flex items-center gap-2 text-warning font-bold"><AlertCircle className="w-4 h-4" /> Caisse fermée</span>
              <button type="button" onClick={onOpenSession} className="min-h-[44px] px-3 rounded-lg bg-warning text-on-warning font-bold">Ouvrir la caisse</button>
            </div>
          )}
          {totals.totalDiscount > 0 && (
            <div className="flex items-center justify-between rounded-xl bg-tertiary/10 border border-tertiary/20 px-3 py-2 text-xs font-bold">
              <span className="flex items-center gap-1.5 text-tertiary"><Tag className="w-3.5 h-3.5" /> Remises</span>
              <span className="font-mono text-tertiary">-{formatMoney(totals.totalDiscount)}</span>
            </div>
          )}

          {!approvalRequired && (
            <>
              <div className="flex gap-1.5 overflow-x-auto pb-1" role="tablist" aria-label="Mode de paiement">
                {paymentTab('CASH', 'Espèces', Banknote)}
                {paymentTab('CARD', 'Carte', CreditCard)}
                {paymentTab('CHECK', 'Chèque', ReceiptText)}
                {paymentTab('TRAITE', 'Traite', Landmark)}
                {paymentTab('TRANSFER', 'Virement', Split)}
                {paymentTab('SPLIT', 'Mixte', Wallet)}
              </div>

              {(mode === 'CASH' || mode === 'SPLIT') && (
                <section className="rounded-xl bg-surface-container-low border border-surface-container-highest/60 p-3 space-y-2">
                  <label className="block space-y-1">
                    <span className="text-xs font-bold text-on-surface-variant">Espèces remises</span>
                    <input
                      autoFocus
                      aria-label="Montant espèces"
                      value={cash}
                      onChange={event => { setCash(event.target.value); setHighChangeConfirmed(false); }}
                      inputMode="decimal"
                      className="w-full min-h-[48px] px-3 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 font-mono text-xl text-right"
                    />
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    <button type="button" onClick={() => setCash(cashRemaining.toFixed(3))} className="min-h-[44px] px-3 rounded-lg bg-surface-container-high text-xs font-bold">Exact</button>
                    {quickCash.map(value => (
                      <button key={value} type="button" onClick={() => setCash(value.toFixed(3))} className="min-h-[44px] px-3 rounded-lg bg-surface-container-high text-xs font-mono font-bold">
                        {value.toFixed(0)}
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {(mode === 'CARD' || mode === 'SPLIT') && (
                <section className="rounded-xl bg-surface-container-low border border-surface-container-highest/60 p-3 space-y-2">
                  <label className="block space-y-1">
                    <span className="text-xs font-bold text-on-surface-variant">Carte bancaire</span>
                    <input aria-label="Montant carte" value={card} onChange={event => setCard(event.target.value)} inputMode="decimal" className="w-full min-h-[44px] px-3 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 font-mono text-right" />
                  </label>
                  <input aria-label="Référence carte" value={cardReference} onChange={event => setCardReference(event.target.value)} placeholder="Référence transaction (optionnel)" className="w-full min-h-[44px] px-3 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 text-sm" />
                </section>
              )}

              {(mode === 'CHECK' || mode === 'SPLIT') && (
                <section className="rounded-xl bg-surface-container-low border border-surface-container-highest/60 p-3 space-y-2">
                  <label className="block space-y-1">
                    <span className="text-xs font-bold text-on-surface-variant">Chèque</span>
                    <input aria-label="Montant chèque" value={check} onChange={event => setCheck(event.target.value)} inputMode="decimal" className="w-full min-h-[44px] px-3 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 font-mono text-right" />
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <input aria-label="Numéro de chèque" value={checkNumber} onChange={event => setCheckNumber(event.target.value)} placeholder="N° chèque" className="min-h-[44px] px-3 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 text-sm" />
                    <input aria-label="Référence de vérification du chèque" value={chequeReference} onChange={event => setChequeReference(event.target.value)} placeholder="Réf. vérification banque (optionnel)" className="min-h-[44px] px-3 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 text-sm" />
                    <select aria-label="Banque du chèque" value={checkBank} onChange={event => setCheckBank(event.target.value)} className="min-h-[44px] px-2 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 text-sm">
                      {TUNISIAN_BANKS.map(bank => <option key={bank}>{bank}</option>)}
                    </select>
                  </div>
                  <label className="block space-y-1">
                    <span className="text-[11px] text-on-surface-variant">Date d’échéance</span>
                    <input aria-label="Échéance du chèque" type="date" value={checkDueDate} onChange={event => setCheckDueDate(event.target.value)} className="w-full min-h-[44px] px-3 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 text-sm" />
                  </label>
                  {parse(check) > 30000 && (
                    <p role="alert" className="text-[11px] font-bold text-warning">
                      Chèque supérieur à 30 000 DT : pensez à le vérifier sur la plateforme bancaire (avertissement sans blocage).
                    </p>
                  )}
                </section>
              )}

              {(mode === 'TRAITE' || mode === 'SPLIT') && (
                <section className="rounded-xl bg-surface-container-low border border-surface-container-highest/60 p-3 space-y-2">
                  <label className="block space-y-1">
                    <span className="text-xs font-bold text-on-surface-variant">Traite</span>
                    <input aria-label="Montant traite" value={traite} onChange={event => setTraite(event.target.value)} inputMode="decimal" className="w-full min-h-[44px] px-3 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 font-mono text-right" />
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <input aria-label="Numéro de traite" value={traiteNumber} onChange={event => setTraiteNumber(event.target.value)} placeholder="N° traite" className="min-h-[44px] px-3 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 text-sm" />
                    <select aria-label="Banque de la traite" value={traiteBank} onChange={event => setTraiteBank(event.target.value)} className="min-h-[44px] px-2 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 text-sm">
                      {TUNISIAN_BANKS.map(bank => <option key={bank}>{bank}</option>)}
                    </select>
                  </div>
                  <label className="block space-y-1">
                    <span className="text-[11px] text-on-surface-variant">Date d’échéance</span>
                    <input aria-label="Échéance de la traite" type="date" value={traiteDueDate} onChange={event => setTraiteDueDate(event.target.value)} className="w-full min-h-[44px] px-3 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 text-sm" />
                  </label>
                  {!customer && <p className="text-[11px] text-warning">Une traite exige un client identifié.</p>}
                </section>
              )}

              {(mode === 'TRANSFER' || mode === 'SPLIT') && (
                <section className="rounded-xl bg-surface-container-low border border-surface-container-highest/60 p-3 space-y-2">
                  <label className="block space-y-1">
                    <span className="text-xs font-bold text-on-surface-variant">Virement</span>
                    <input aria-label="Montant virement" value={transfer} onChange={event => setTransfer(event.target.value)} inputMode="decimal" className="w-full min-h-[44px] px-3 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 font-mono text-right" />
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <input aria-label="Référence virement" value={transferReference} onChange={event => setTransferReference(event.target.value)} placeholder="Référence" className="min-h-[44px] px-3 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 text-sm" />
                    <select aria-label="Banque du virement" value={transferBank} onChange={event => setTransferBank(event.target.value)} className="min-h-[44px] px-2 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 text-sm">
                      {TUNISIAN_BANKS.map(bank => <option key={bank}>{bank}</option>)}
                    </select>
                  </div>
                </section>
              )}

              {(has('WALLET') || has('CREDIT')) && (
                <section className="rounded-xl bg-surface-container-low border border-surface-container-highest/60 p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-on-surface-variant">Portefeuille / Crédit</span>
                    {customer && (
                      <span className="text-[10px] font-mono text-on-surface-variant">
                        PF {formatMoney(customer.wallet_balance || 0)}
                        {customer.credit_limit !== null && customer.credit_limit !== undefined ? ` · Plafond ${formatMoney(customer.credit_limit)}` : ''}
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {has('WALLET') && (
                      <label className="space-y-1">
                        <span className="text-[11px] text-on-surface-variant">Portefeuille</span>
                        <input aria-label="Montant portefeuille" value={wallet} onChange={event => setWallet(event.target.value)} inputMode="decimal" className="w-full min-h-[44px] px-2 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 font-mono text-right" />
                      </label>
                    )}
                    {has('CREDIT') && (
                      <label className="space-y-1">
                        <span className="text-[11px] text-on-surface-variant">Crédit</span>
                        <input aria-label="Montant crédit" value={credit} onChange={event => setCredit(event.target.value)} inputMode="decimal" className="w-full min-h-[44px] px-2 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 font-mono text-right" />
                      </label>
                    )}
                  </div>
                  <div className="flex gap-2">
                    {has('WALLET') && customer && (
                      <button
                        type="button"
                        onClick={() => {
                          const max = Math.min(amountDue, roundMoney(customer.wallet_balance || 0));
                          setWallet(max.toFixed(3));
                          setCash(Math.max(0, roundMoney(amountDue - max)).toFixed(3));
                        }}
                        className="flex-1 min-h-[44px] rounded-lg bg-surface-container-high text-[11px] font-bold"
                      >
                        Utiliser le portefeuille
                      </button>
                    )}
                    {has('CREDIT') && customer && (
                      <button
                        type="button"
                        onClick={() => {
                          const other = roundMoney(parse(wallet) + parse(check) + parse(card) + parse(traite) + parse(transfer));
                          setCredit(Math.max(0, roundMoney(amountDue - other)).toFixed(3));
                          setCash('0.000');
                        }}
                        className="flex-1 min-h-[44px] rounded-lg bg-surface-container-high text-[11px] font-bold"
                      >
                        Tout à crédit
                      </button>
                    )}
                  </div>
                </section>
              )}

              <div className="flex items-center justify-between rounded-xl bg-primary/10 border border-primary/20 px-3 py-2">
                <span className="text-xs font-bold uppercase tracking-wider text-primary">Monnaie à rendre</span>
                <span className="font-mono font-black text-primary text-xl">{formatMoney(validation.changeDue || 0)}</span>
              </div>

              {validation.requiresHighChangeConfirmation && (
                <label className="flex items-center gap-2 rounded-xl bg-warning/10 border border-warning/30 px-3 py-2 text-xs text-warning font-bold">
                  <input type="checkbox" checked={highChangeConfirmed} onChange={event => setHighChangeConfirmed(event.target.checked)} className="w-4 h-4" />
                  Confirmer un rendu supérieur à 500 DT
                </label>
              )}

              {error && (
                <div role="alert" className="flex items-center gap-2 rounded-xl bg-error/10 border border-error/20 px-3 py-2 text-xs font-bold text-error">
                  <AlertCircle className="w-4 h-4 shrink-0" /> {error}
                </div>
              )}
            </>
          )}

          {approvalRequired && (
            <section className="rounded-xl bg-warning/10 border border-warning/30 p-3 space-y-2">
              <div className="flex items-center gap-2 text-warning font-bold text-sm">
                <AlertCircle className="w-4 h-4" /> Approbation responsable ou administrateur requise
              </div>
              <p className="text-xs text-on-surface-variant">
                Une remise ou un prix modifié doit être approuvé. Saisissez le PIN d’un responsable ou d’un administrateur, ou le mot de passe maître.
              </p>
              {approvalContext && (
                <div className="grid grid-cols-2 gap-2 rounded-lg bg-surface-container-lowest/70 p-2 text-[11px]">
                  <span className="text-on-surface-variant">Caissier</span>
                  <span className="text-right font-bold">{approvalContext.requester}</span>
                  <span className="text-on-surface-variant">Caisse</span>
                  <span className="text-right font-bold">{approvalContext.counter}</span>
                  <span className="text-on-surface-variant">Avant / après</span>
                  <span className="text-right font-mono font-bold">
                    {formatMoney(approvalContext.before)} → {formatMoney(approvalContext.after)}
                  </span>
                </div>
              )}
              <label className="block text-xs font-bold text-on-surface-variant">
                Motif
                <select
                  aria-label="Motif d’approbation"
                  value={approvalReason}
                  onChange={event => setApprovalReason(event.target.value as ApprovalReason)}
                  className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 text-xs font-semibold"
                >
                  {APPROVAL_REASONS.map(reason => (
                    <option key={reason} value={reason}>{APPROVAL_REASON_LABELS[reason]}</option>
                  ))}
                </select>
              </label>
              <input
                autoFocus
                aria-label="PIN responsable ou administrateur"
                value={approvalPassword}
                onChange={event => setApprovalPassword(event.target.value)}
                onKeyDown={event => { if (event.key === 'Enter') void submitApproval(); }}
                type="password"
                inputMode="numeric"
                className="w-full min-h-[44px] px-3 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 font-mono"
                placeholder="PIN / mot de passe"
              />
              {approvalError && <p className="text-xs text-error font-bold">{approvalError}</p>}
            </section>
          )}
        </div>

        {slow && busy && (
          <p role="status" className="shrink-0 border-t border-surface-container-highest/60 bg-surface-container-low px-3 py-2 text-[11px] font-bold text-warning">
            Le serveur ne répond pas encore. Un ticket sera mis en file locale automatiquement ; une facture reste en attente de la réponse.
          </p>
        )}
        <footer className="shrink-0 border-t border-surface-container-highest/60 bg-surface-container-low p-3 flex gap-2">
          {approvalRequired ? (
            <>
              <button type="button" onClick={() => { setApprovalRequired(false); setApprovalPassword(''); setApprovalError(null); }} className="flex-1 min-h-[48px] rounded-xl bg-surface-container-high font-bold text-sm">Retour</button>
              <button type="button" onClick={() => void submitApproval()} disabled={busy} className="flex-[2] min-h-[48px] rounded-xl bg-warning text-on-warning font-black disabled:opacity-50">
                {busy ? 'Approbation…' : 'Approuver et encaisser'}
              </button>
            </>
          ) : (
            <>
              <button type="button" onClick={onClose} className="flex-1 min-h-[48px] rounded-xl bg-surface-container-high border border-surface-container-highest/60 font-bold text-sm">Annuler</button>
              <button
                type="button"
                onClick={() => void submit()}
                disabled={busy || !session || session.status !== 'OPEN' || Boolean(validation.error && !validation.requiresHighChangeConfirmation)}
                className="flex-[2] min-h-[48px] rounded-xl bg-primary-container text-on-primary-container font-black disabled:opacity-40"
              >
                {busy ? (slow ? 'Enregistrement…' : 'Traitement…') : 'Valider et ouvrir le tiroir'}
              </button>
            </>
          )}
        </footer>
      </div>
    </div>
  );
};

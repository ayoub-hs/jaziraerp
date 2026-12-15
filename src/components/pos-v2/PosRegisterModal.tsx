import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowDownLeft, ArrowUpRight, CheckCircle2, Lock, Printer, X } from 'lucide-react';
import { formatMoney } from '../../utils/formatters.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { syncManager } from '../../services/syncManager.js';
import { readPosCounter, writePosCounter } from '../../services/posCounter.js';
import { getCashierSession, requestApprovalGrant } from '../../services/adminSession.js';
import { ZReportPrintModal } from '../shared/ZReportPrintModal.js';
import type { PosCounter, PosSession } from './posTypes.js';

interface PosRegisterModalProps {
  isOpen: boolean;
  session: PosSession | null;
  counters: PosCounter[];
  activeCartCount?: number;
  heldCartCount?: number;
  onClose: () => void;
  onSessionChanged: (session: PosSession | null) => void;
  onRefresh: () => Promise<void> | void;
}

interface CloseResult {
  id?: string;
  session_number?: string;
  counter_name?: string;
  opened_at?: string;
  closed_at?: string;
  opening_cash?: number;
  expected_cash?: number;
  counted_cash?: number;
  difference?: number;
  notes?: string;
  audit_breakdown?: any;
  tax_summary?: any;
  payments?: any;
  movements?: any[];
  external_backup?: { status: string };
  provisional?: boolean;
}

export const PosRegisterModal: React.FC<PosRegisterModalProps> = ({
  isOpen,
  session,
  counters,
  activeCartCount = 0,
  heldCartCount = 0,
  onClose,
  onSessionChanged,
  onRefresh
}) => {
  useModalScanPause(isOpen);
  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);
  const [counter, setCounter] = useState('');
  const [openingCash, setOpeningCash] = useState('0');
  const [showOpenForm, setShowOpenForm] = useState(false);
  const [countedCash, setCountedCash] = useState('');
  const [closeNotes, setCloseNotes] = useState('');
  const [movementType, setMovementType] = useState<'CASH_IN' | 'CASH_OUT'>('CASH_IN');
  const [movementAmount, setMovementAmount] = useState('');
  const [movementReason, setMovementReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [closeResult, setCloseResult] = useState<CloseResult | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  // T4: when the server demands a manager grant for a large cash-out, the
  // cashier keeps the same movement (and client_request_id) and a supervisor
  // PIN is entered here; the retry carries the single-use approval_token.
  const [managerPin, setManagerPin] = useState('');
  const [approvalHash, setApprovalHash] = useState<string | null>(null);
  const movementRequestIdRef = useRef<string | null>(null);
  const [zReportOpen, setZReportOpen] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setCounter(session?.counter_name || readPosCounter() || counters[0]?.name || 'Comptoir');
    setOpeningCash('0');
    setShowOpenForm(false);
    setCountedCash('');
    setCloseNotes('');
    setMovementAmount('');
    setMovementReason('');
    setError(null);
    setNotice(null);
    setCloseResult(null);
    setZReportOpen(false);
    setConfirmClose(false);
    setManagerPin('');
    setApprovalHash(null);
    movementRequestIdRef.current = null;
    // Initialise once per opening; refreshing counters/session must not wipe a
    // cash movement notice or the counted-cash form while the blind close runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  if (!isOpen) return null;

  const openSession = async () => {
    setBusy(true);
    setError(null);
    try {
      const counterName = counter.trim() || 'Comptoir';
      // A counter already open belongs to that drawer: join it instead of
      // creating a second session or failing. This is also how a device
      // switches back to its own counter without closing the other drawer.
      const activeRes = await fetch(
        `/api/register/current?counter_name=${encodeURIComponent(counterName)}`
      ).catch(() => null);
      if (activeRes?.ok) {
        const payload = await activeRes.json().catch(() => null);
        const existing = payload?.active_session || null;
        if (existing?.id) {
          writePosCounter(counterName);
          setShowOpenForm(false);
          onSessionChanged(existing);
          setNotice(`Session ${existing.session_number} reprise sur « ${counterName} ».`);
          await onRefresh();
          return;
        }
      }
      const res = await fetch('/api/register/open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ counter_name: counterName, opening_cash: Number(openingCash) || 0 })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Impossible d’ouvrir la session.');
      writePosCounter(counterName);
      setShowOpenForm(false);
      onSessionChanged(data);
      setNotice(`Session ${data.session_number} ouverte.`);
      await onRefresh();
    } catch (err: any) {
      setError(err.message || 'Impossible d’ouvrir la session.');
    } finally {
      setBusy(false);
    }
  };

  const ensureMovementRequestId = () => {
    if (!movementRequestIdRef.current) {
      movementRequestIdRef.current = typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `mov-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    }
    return movementRequestIdRef.current;
  };

  const finishMovement = async () => {
    movementRequestIdRef.current = null;
    setApprovalHash(null);
    setManagerPin('');
    setMovementAmount('');
    setMovementReason('');
    await onRefresh();
  };

  const submitMovement = async (approvalToken?: string) => {
    const res = await fetch('/api/register/movement', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session_id: session!.id,
        type: movementType,
        amount: Number(movementAmount),
        reason: movementReason.trim(),
        client_request_id: movementRequestIdRef.current,
        ...(approvalToken ? { approval_token: approvalToken } : {})
      })
    });
    const data = await res.json().catch(() => ({}));
    return { res, data };
  };

  const addMovement = async () => {
    const amount = Number(movementAmount);
    if (!session) return;
    if (!Number.isFinite(amount) || amount <= 0) {
      setError('Montant de mouvement invalide.');
      return;
    }
    if (!movementReason.trim()) {
      setError('Le motif du mouvement est obligatoire.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await syncManager.queueOfflineAction('CASH_MOVEMENT', {
          session_id: session.id,
          type: movementType,
          amount,
          reason: movementReason.trim(),
          date: new Date().toISOString(),
          client_request_id: ensureMovementRequestId(),
          cashier_id: getCashierSession()?.cashier_id || undefined
        });
        setNotice('Mouvement enregistré hors-ligne, il sera synchronisé.');
        await finishMovement();
      } else {
        ensureMovementRequestId();
        const { res, data } = await submitMovement();
        if (res.status === 403 && data.code === 'APPROVAL_REQUIRED' && data.entity_hash) {
          setApprovalHash(String(data.entity_hash));
          setError('Approbation d’un responsable requise : cette sortie dépasse le seuil cumulé autorisé. Saisissez le PIN responsable ci-dessous.');
          return;
        }
        if (!res.ok) throw new Error(data.error || 'Mouvement refusé.');
        setNotice(`${movementType === 'CASH_IN' ? 'Entrée' : 'Sortie'} de ${formatMoney(amount)} enregistrée.`);
        await finishMovement();
      }
    } catch (err: any) {
      setError(err.message || 'Mouvement refusé.');
    } finally {
      setBusy(false);
    }
  };

  const approveMovement = async () => {
    if (!session || !approvalHash || !managerPin.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const grant = await requestApprovalGrant(managerPin.trim(), 'CASH_OUT', approvalHash, {
        register_session_id: session.id
      });
      const { res, data } = await submitMovement(grant.approval_token);
      if (!res.ok) throw new Error(data.error || 'Mouvement refusé.');
      setNotice(`Sortie de ${formatMoney(Number(movementAmount))} enregistrée après approbation.`);
      await finishMovement();
    } catch (err: any) {
      setError(err.message || 'Approbation refusée.');
    } finally {
      setBusy(false);
    }
  };

  const closeSession = async () => {
    if (!session) return;
    const counted = Number(countedCash);
    if (!Number.isFinite(counted) || counted < 0) {
      setError('Saisissez le montant compté en espèces.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await syncManager.queueOfflineAction('REGISTER_CLOSE', {
          session_id: session.id,
          counted_cash: counted,
          notes: closeNotes,
          date: new Date().toISOString()
        });
        setCloseResult({
          id: session.id,
          session_number: session.session_number,
          counter_name: session.counter_name,
          opened_at: session.opened_at,
          opening_cash: session.opening_cash,
          counted_cash: counted,
          notes: closeNotes,
          provisional: true
        });
        setNotice('Clôture enregistrée hors-ligne. Le Z officiel sera produit après synchronisation.');
        onSessionChanged(null);
      } else {
        const res = await fetch('/api/register/close', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ session_id: session.id, counted_cash: counted, notes: closeNotes })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Clôture refusée.');
        setCloseResult(data);
        onSessionChanged(null);
        await onRefresh();
      }
    } catch (err: any) {
      setError(err.message || 'Clôture refusée.');
    } finally {
      setBusy(false);
    }
  };

  const kickDrawer = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/hardware/drawer/kick', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Tiroir indisponible.');
      setNotice('Tiroir-caisse ouvert.');
    } catch (err: any) {
      setError(err.message || 'Tiroir indisponible.');
    } finally {
      setBusy(false);
    }
  };

  const openZReport = () => {
    if (!closeResult) return;
    setZReportOpen(true);
  };

  const startAnotherCounter = () => {
    const current = session?.counter_name;
    const suggestion = counters.find(row => row.name !== current)?.name || '';
    setCounter(suggestion);
    setOpeningCash('0');
    setError(null);
    setNotice(null);
    setShowOpenForm(true);
  };

  const openForm = (
    <section className="space-y-3">
      {session && (
        <p className="rounded-xl bg-surface-container-low border border-surface-container-highest/60 p-3 text-[11px] text-on-surface-variant">
          La session {session.session_number} reste ouverte sur « {session.counter_name} ».
          La nouvelle caisse sera liée à cet appareil.
        </p>
      )}
      <label className="block space-y-1">
        <span className="text-xs font-bold text-on-surface-variant">Comptoir</span>
        <input
          aria-label="Comptoir"
          list="pos-counter-list"
          value={counter}
          onChange={event => setCounter(event.target.value)}
          placeholder="Nom du comptoir"
          autoFocus
          className="w-full min-h-[44px] px-3 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60"
        />
        <datalist id="pos-counter-list">
          {counters.map(row => <option key={row.id} value={row.name} />)}
        </datalist>
      </label>
      <label className="block space-y-1">
        <span className="text-xs font-bold text-on-surface-variant">Fond de caisse (DT)</span>
        <input
          aria-label="Fond de caisse"
          value={openingCash}
          onChange={event => setOpeningCash(event.target.value)}
          inputMode="decimal"
          className="w-full min-h-[44px] px-3 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 font-mono text-right"
        />
      </label>
      <p className="text-[11px] text-on-surface-variant">
        Si ce comptoir a déjà une caisse ouverte, cet appareil la rejoint.
      </p>
      <button type="button" onClick={() => void openSession()} disabled={busy} className="w-full min-h-[48px] rounded-xl bg-primary-container text-on-primary-container font-black disabled:opacity-50">
        {busy ? 'Ouverture…' : 'Ouvrir la caisse'}
      </button>
      {session && (
        <button type="button" onClick={() => setShowOpenForm(false)} disabled={busy} className="w-full min-h-[44px] rounded-xl bg-surface-container-high font-bold text-xs disabled:opacity-50">
          Annuler
        </button>
      )}
    </section>
  );

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4" role="presentation">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="pos-register-title"
        className="w-full sm:max-w-lg max-h-[92dvh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-surface-container border border-surface-container-highest/60"
      >
        <header className="shrink-0 flex items-center justify-between px-4 py-3 border-b border-surface-container-highest/60 bg-surface-container-low">
          <div>
            <h2 id="pos-register-title" className="font-headline font-bold text-base">Caisse & clôture</h2>
            <p className="text-xs text-on-surface-variant">{session ? `${session.session_number} · ${session.counter_name}` : 'Aucune session ouverte'}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fermer" className="min-w-[44px] min-h-[44px] rounded-xl hover:bg-surface-container-high flex items-center justify-center text-on-surface-variant">
            <X className="w-5 h-5" />
          </button>
        </header>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3 text-sm">
          {error && <div role="alert" className="rounded-xl bg-error/10 border border-error/20 px-3 py-2 text-xs font-bold text-error flex items-center gap-2"><AlertCircle className="w-4 h-4" /> {error}</div>}
          {notice && <div className="rounded-xl bg-primary/10 border border-primary/20 px-3 py-2 text-xs font-bold text-primary flex items-center gap-2"><CheckCircle2 className="w-4 h-4" /> {notice}</div>}

          {(!session || showOpenForm) && !closeResult && openForm}

          {session && !showOpenForm && !closeResult && (
            <>
              <section className="rounded-xl bg-surface-container-low border border-surface-container-highest/60 p-3 space-y-1">
                <div className="flex justify-between"><span className="text-on-surface-variant">Ouverte le</span><span className="font-mono text-xs">{new Date(session.opened_at).toLocaleString('fr-FR')}</span></div>
                <div className="flex justify-between"><span className="text-on-surface-variant">Fond de caisse</span><span className="font-mono">{formatMoney(session.opening_cash)}</span></div>
                <div className="flex justify-between"><span className="text-on-surface-variant">Caissier</span><span>{session.cashier_name || '—'}</span></div>
              </section>

              <section className="rounded-xl bg-surface-container-low border border-surface-container-highest/60 p-3 space-y-2">
                <h3 className="font-bold text-xs uppercase tracking-wider text-on-surface-variant">Ce poste</h3>
                <p className="text-[11px] text-on-surface-variant">
                  Chaque appareil garde sa propre caisse. Pour un comptage séparé sur cet appareil, ouvrez une caisse avec un autre nom de comptoir.
                </p>
                <button type="button" onClick={startAnotherCounter} className="w-full min-h-[44px] rounded-xl bg-surface-container-high font-bold text-xs">
                  Ouvrir une autre caisse sur ce poste
                </button>
              </section>

              <section className="rounded-xl bg-surface-container-low border border-surface-container-highest/60 p-3 space-y-2">
                <h3 className="font-bold text-xs uppercase tracking-wider text-on-surface-variant">Mouvement d’espèces</h3>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => setMovementType('CASH_IN')} className={`min-h-[44px] rounded-lg font-bold text-xs flex items-center justify-center gap-1 ${movementType === 'CASH_IN' ? 'bg-primary-container text-on-primary-container' : 'bg-surface-container-high'}`}>
                    <ArrowDownLeft className="w-4 h-4" /> Entrée
                  </button>
                  <button type="button" onClick={() => setMovementType('CASH_OUT')} className={`min-h-[44px] rounded-lg font-bold text-xs flex items-center justify-center gap-1 ${movementType === 'CASH_OUT' ? 'bg-tertiary text-on-tertiary' : 'bg-surface-container-high'}`}>
                    <ArrowUpRight className="w-4 h-4" /> Sortie
                  </button>
                </div>
                <input aria-label="Montant du mouvement" value={movementAmount} onChange={event => { setMovementAmount(event.target.value); setApprovalHash(null); setManagerPin(''); }} inputMode="decimal" placeholder="Montant" className="w-full min-h-[44px] px-3 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 font-mono text-right" />
                <input aria-label="Motif du mouvement" value={movementReason} onChange={event => { setMovementReason(event.target.value); setApprovalHash(null); setManagerPin(''); }} placeholder="Motif" className="w-full min-h-[44px] px-3 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60" />
                <button type="button" onClick={() => void addMovement()} disabled={busy} className="w-full min-h-[44px] rounded-xl bg-surface-container-high font-bold text-xs disabled:opacity-50">Enregistrer le mouvement</button>
                {approvalHash && (
                  <div className="rounded-xl border border-warning/40 bg-warning/10 p-3 space-y-2">
                    <p className="text-xs font-bold text-warning">Approbation responsable requise (seuil de sortie dépassé)</p>
                    <input
                      aria-label="PIN responsable pour la sortie"
                      type="password"
                      inputMode="numeric"
                      autoComplete="off"
                      value={managerPin}
                      onChange={event => setManagerPin(event.target.value)}
                      placeholder="PIN responsable ou administrateur"
                      className="w-full min-h-[44px] px-3 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 font-mono"
                    />
                    <button type="button" onClick={() => void approveMovement()} disabled={busy || !managerPin.trim()} className="w-full min-h-[44px] rounded-xl bg-warning text-on-warning font-black disabled:opacity-50">
                      Approuver et enregistrer la sortie
                    </button>
                  </div>
                )}
              </section>

              <button type="button" onClick={() => void kickDrawer()} disabled={busy} className="w-full min-h-[44px] rounded-xl bg-surface-container-high font-bold text-xs">Ouvrir le tiroir-caisse</button>

              <section className="rounded-xl bg-warning/10 border border-warning/30 p-3 space-y-2">
                <h3 className="font-bold text-xs uppercase tracking-wider text-warning flex items-center gap-2"><Lock className="w-4 h-4" /> Clôture — comptage à l’aveugle</h3>
                <p className="text-[11px] text-on-surface-variant">
                  Comptez le tiroir puis saisissez le montant physique. Le montant attendu et l’écart ne seront révélés qu’après validation.
                </p>
                <input aria-label="Espèces comptées" value={countedCash} onChange={event => setCountedCash(event.target.value)} inputMode="decimal" placeholder="Espèces comptées (DT)" className="w-full min-h-[48px] px-3 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 font-mono text-xl text-right" />
                <input aria-label="Notes de clôture" value={closeNotes} onChange={event => setCloseNotes(event.target.value)} placeholder="Notes (optionnel)" className="w-full min-h-[44px] px-3 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60" />
                {(activeCartCount > 0 || heldCartCount > 0) && (
                  <div role="alert" className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-[11px] text-warning space-y-0.5">
                    <p className="font-bold">Paniers non terminés sur cet appareil</p>
                    {activeCartCount > 0 && <p>Le panier en cours ({activeCartCount} ligne{activeCartCount > 1 ? 's' : ''}) sera perdu.</p>}
                    {heldCartCount > 0 && <p>{heldCartCount} panier{heldCartCount > 1 ? 's' : ''} en attente restera{heldCartCount > 1 ? 'ont' : ''} sur ce poste.</p>}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if ((activeCartCount > 0 || heldCartCount > 0) && !confirmClose) {
                      setConfirmClose(true);
                      return;
                    }
                    void closeSession();
                  }}
                  disabled={busy || countedCash.trim() === ''}
                  className="w-full min-h-[48px] rounded-xl bg-warning text-on-warning font-black disabled:opacity-50"
                >
                  {busy
                    ? 'Clôture…'
                    : confirmClose && (activeCartCount > 0 || heldCartCount > 0)
                      ? 'Confirmer la clôture malgré les paniers'
                      : 'Clôturer la caisse et produire le Z'}
                </button>
              </section>
            </>
          )}

          {closeResult && (
            <section className="space-y-3">
              <div className="rounded-xl bg-primary/10 border border-primary/30 p-3">
                <h3 className="font-bold text-primary">Session clôturée</h3>
                <p className="text-xs text-on-surface-variant">{closeResult.session_number} · {closeResult.counter_name}</p>
              </div>
              <div className="rounded-xl bg-surface-container-low border border-surface-container-highest/60 p-3 space-y-1 font-mono text-xs">
                <div className="flex justify-between"><span>Fond de caisse</span><span>{formatMoney(closeResult.opening_cash || 0)}</span></div>
                <div className="flex justify-between"><span>Espèces comptées</span><span>{formatMoney(closeResult.counted_cash || 0)}</span></div>
                {closeResult.expected_cash !== undefined && (
                  <>
                    <div className="flex justify-between"><span>Attendu</span><span>{formatMoney(closeResult.expected_cash)}</span></div>
                    <div className={`flex justify-between font-bold ${Number(closeResult.difference) === 0 ? 'text-success' : 'text-warning'}`}>
                      <span>Écart</span><span>{formatMoney(closeResult.difference || 0)}</span>
                    </div>
                  </>
                )}
              </div>
              {closeResult.payments && (
                <div className="rounded-xl bg-surface-container-low border border-surface-container-highest/60 p-3 space-y-1 text-xs">
                  <h4 className="font-bold uppercase tracking-wider text-on-surface-variant">Encaissements</h4>
                  <div className="flex justify-between"><span>Ventes</span><span className="font-mono">{closeResult.payments.sales_count}</span></div>
                  <div className="flex justify-between"><span>Total TTC</span><span className="font-mono">{formatMoney(closeResult.payments.total_sales_ttc || 0)}</span></div>
                  {Number(closeResult.payments.timbre_total) > 0 && (
                    <div className="flex justify-between"><span>Timbre fiscal</span><span className="font-mono">{formatMoney(closeResult.payments.timbre_total)}</span></div>
                  )}
                  {(Number(closeResult.payments.timbre_total) > 0 || Number(closeResult.payments.vat_retention_total) > 0) && (
                    <div className="flex justify-between font-semibold"><span>Total facture</span><span className="font-mono">{formatMoney((closeResult.payments.total_sales_ttc || 0) + (closeResult.payments.timbre_total || 0))}</span></div>
                  )}
                  {Number(closeResult.payments.vat_retention_total) > 0 && (
                    <>
                      <div className="flex justify-between"><span>TVA retenue (art. 19 bis)</span><span className="font-mono">{formatMoney(closeResult.payments.vat_retention_total)}</span></div>
                      <div className="flex justify-between font-semibold"><span>Net à encaisser</span><span className="font-mono">{formatMoney((closeResult.payments.total_sales_ttc || 0) + (closeResult.payments.timbre_total || 0) - closeResult.payments.vat_retention_total)}</span></div>
                    </>
                  )}
                  <div className="flex justify-between"><span>Espèces</span><span className="font-mono">{formatMoney(closeResult.payments.cash_paid || 0)}</span></div>
                  <div className="flex justify-between"><span>Chèque</span><span className="font-mono">{formatMoney(closeResult.payments.check_paid || 0)}</span></div>
                  <div className="flex justify-between"><span>Traite</span><span className="font-mono">{formatMoney(closeResult.payments.traite_paid || 0)}</span></div>
                  <div className="flex justify-between"><span>Virement</span><span className="font-mono">{formatMoney(closeResult.payments.transfer_paid || 0)}</span></div>
                  <div className="flex justify-between"><span>Carte</span><span className="font-mono">{formatMoney(closeResult.payments.card_paid || 0)}</span></div>
                  <div className="flex justify-between"><span>Portefeuille</span><span className="font-mono">{formatMoney(closeResult.payments.wallet_paid || 0)}</span></div>
                  <div className="flex justify-between"><span>Crédit</span><span className="font-mono">{formatMoney(closeResult.payments.credit_amount || 0)}</span></div>
                </div>
              )}
              {closeResult.tax_summary?.rates?.length > 0 && (
                <div className="rounded-xl bg-surface-container-low border border-surface-container-highest/60 p-3 space-y-1 text-xs">
                  <h4 className="font-bold uppercase tracking-wider text-on-surface-variant">TVA figée</h4>
                  {closeResult.tax_summary.rates.map((row: any) => (
                    <div key={row.rate} className="flex justify-between">
                      <span>TVA {row.rate}%</span>
                      <span className="font-mono">base {formatMoney(row.base)} · TVA {formatMoney(row.amount)}</span>
                    </div>
                  ))}
                  {Number(closeResult.tax_summary.fodec_amount) > 0 && (
                    <div className="flex justify-between">
                      <span>FODEC</span>
                      <span className="font-mono">{formatMoney(closeResult.tax_summary.fodec_amount)}</span>
                    </div>
                  )}
                  {Number(closeResult.tax_summary.timbre_amount) > 0 && (
                    <div className="flex justify-between">
                      <span>Timbre</span>
                      <span className="font-mono">{formatMoney(closeResult.tax_summary.timbre_amount)}</span>
                    </div>
                  )}
                </div>
              )}
              <button type="button" onClick={openZReport} className="w-full min-h-[48px] rounded-xl bg-primary-container text-on-primary-container font-black flex items-center justify-center gap-2 disabled:opacity-50">
                <Printer className="w-4 h-4" /> Voir / imprimer le rapport Z
              </button>
              <button type="button" onClick={() => { setCloseResult(null); onClose(); }} className="w-full min-h-[44px] rounded-xl bg-surface-container-high font-bold">Fermer</button>
            </section>
          )}
        </div>
      </div>
      <ZReportPrintModal
        isOpen={zReportOpen && Boolean(closeResult)}
        onClose={() => setZReportOpen(false)}
        sessionData={closeResult}
        provisional={Boolean(closeResult?.provisional)}
      />
    </div>
  );
};

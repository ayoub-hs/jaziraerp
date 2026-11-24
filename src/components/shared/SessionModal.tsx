import { DEFAULT_SHOP_NAME, APP_NAME } from '../../../shared/branding.js';
import React, { useState, useEffect, useRef } from 'react';
import { X, Lock, Unlock, AlertTriangle, AlertCircle, CheckCircle, Printer, Store, DollarSign, Coins, Banknote } from 'lucide-react';
import type { RegisterSession } from '../../types/index.js';
import { formatMoney, roundMoney, formatDateTime } from '../../utils/formatters.js';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';
import { printZReportThermal, printXReportThermal } from '../../services/hardware/zReportPrinter.js';
import type { ZReportSessionData } from '../../services/hardware/escpos.js';
import { heldCartsService } from '../../services/heldCartsService.js';
import { syncManager } from '../../services/syncManager.js';
import { getShopInfo } from '../../services/shopInfo.js';
import { clientDb } from '../../db/clientDb.js';

interface SessionModalProps {
  isOpen: boolean;
  onClose: () => void;
  mode: 'OPEN' | 'CLOSE';
  activeSession: RegisterSession | null;
  onSessionUpdated: () => void;
  currentView?: string;
  onSelectSession?: (session: RegisterSession) => void;
}

export const SessionModal: React.FC<SessionModalProps> = ({
  isOpen,
  onClose,
  mode,
  activeSession,
  onSessionUpdated,
  currentView,
  onSelectSession
}) => {
  useModalScanPause(isOpen);

  const [counterName, setCounterName] = useState('Countertop');
  const [counters, setCounters] = useState<{ id: string; name: string }[]>([]);
  const [isAddingCounter, setIsAddingCounter] = useState(false);
  const [newCounterName, setNewCounterName] = useState('');
  const [openingCash, setOpeningCash] = useState('100.000');
  const [closingCountedCash, setClosingCountedCash] = useState('');
  const [notes, setNotes] = useState('');
  const [expectedCash, setExpectedCash] = useState<number | null>(null);
  const [variance, setVariance] = useState<number>(0);
  const [pendingSyncCount, setPendingSyncCount] = useState<number>(0);
  const [syncOverrideText, setSyncOverrideText] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [isSavingCounter, setIsSavingCounter] = useState(false);
  const isSavingCounterRef = useRef(false);

  // Multi-session tracking for register switching and target closing
  const [openSessions, setOpenSessions] = useState<RegisterSession[]>([]);
  const [selectedSessionToCloseId, setSelectedSessionToCloseId] = useState<string>('');

  // Cash denomination counts for closing billetage
  const [counts, setCounts] = useState({
    b50: 0,
    b20: 0,
    b10: 0,
    b5: 0,
    c2: 0,
    c1: 0,
    c05: 0,
    c02: 0,
    c01: 0
  });

  // Post-close Z-report display and reprint state
  const [closedReportData, setClosedReportData] = useState<ZReportSessionData | null>(null);
  const [externalBackup, setExternalBackup] = useState<{ status: 'OK' | 'FAILED' | 'DISABLED'; filename?: string } | null>(null);
  const [xReportData, setXReportData] = useState<ZReportSessionData | null>(null);
  const [printFeedback, setPrintFeedback] = useState<string | null>(null);
  const [isPrintingXReport, setIsPrintingXReport] = useState(false);
  const [xReportFeedback, setXReportFeedback] = useState<string | null>(null);
  const [offlineCloseSaved, setOfflineCloseSaved] = useState(false);
  const [autoCloseSeconds, setAutoCloseSeconds] = useState<number | null>(null);

  // Auto-close countdown after session closed (10 seconds)
  useEffect(() => {
    if (!closedReportData || autoCloseSeconds === null) return;

    if (autoCloseSeconds <= 0) {
      onSessionUpdated();
      onClose();
      return;
    }

    const timer = setTimeout(() => {
      setAutoCloseSeconds(prev => (prev !== null && prev > 1 ? prev - 1 : 0));
    }, 1000);

    return () => clearTimeout(timer);
  }, [closedReportData, autoCloseSeconds, onSessionUpdated, onClose]);

  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  const calcTotalCounted = (c: typeof counts) => {
    return roundMoney(
      c.b50 * 50 +
      c.b20 * 20 +
      c.b10 * 10 +
      c.b5 * 5 +
      c.c2 * 2 +
      c.c1 * 1 +
      c.c05 * 0.5 +
      c.c02 * 0.2 +
      c.c01 * 0.1
    );
  };

  const adjustCount = (key: keyof typeof counts, delta: number) => {
    setCounts(prev => {
      const nextVal = Math.max(0, (prev[key] || 0) + delta);
      const nextCounts = { ...prev, [key]: nextVal };
      const total = calcTotalCounted(nextCounts);
      setClosingCountedCash(total.toFixed(3));
      return nextCounts;
    });
  };

  const loadSessionDetails = (sessionId: string) => {
    fetch(`/api/register/sessions/${sessionId}`)
      .then(res => res.json())
      .then(data => {
        // Blind count: the API withholds expected cash while the session is open.
        const exp = typeof data.expected_cash === 'number' ? data.expected_cash : null;
        setExpectedCash(exp);
        setClosingCountedCash('');
        setVariance(0);
        setCounts({ b50: 0, b20: 0, b10: 0, b5: 0, c2: 0, c1: 0, c05: 0, c02: 0, c01: 0 });
      })
      .catch(() => {
        const sess = openSessions.find(s => s.id === sessionId) || activeSession;
        if (sess) {
          setExpectedCash(null);
          setClosingCountedCash('');
          setVariance(0);
          setCounts({ b50: 0, b20: 0, b10: 0, b5: 0, c2: 0, c1: 0, c05: 0, c02: 0, c01: 0 });
        }
      });
  };

  useEffect(() => {
    if (isOpen) {
      setError(null);
      setSubmitting(false);
      setIsAddingCounter(false);
      setNewCounterName('');
      setClosedReportData(null);
      setExternalBackup(null);
      setXReportData(null);
      setPrintFeedback(null);
      setXReportFeedback(null);
      setOfflineCloseSaved(false);
      setSyncOverrideText('');
      setAutoCloseSeconds(null);
      setCounts({ b50: 0, b20: 0, b10: 0, b5: 0, c2: 0, c1: 0, c05: 0, c02: 0, c01: 0 });

      if (mode === 'CLOSE') {
        syncManager.getPendingCount().then(setPendingSyncCount).catch(() => setPendingSyncCount(0));
      }

      // Load registered counters and open sessions concurrently
      Promise.all([
        fetch('/api/register/counters').then(res => res.json()).catch(() => []),
        fetch('/api/register/open-sessions').then(res => res.json()).catch(() => [])
      ]).then(([counterData, sessionData]: [any[], RegisterSession[]]) => {
        const countersList = Array.isArray(counterData) ? counterData : [];
        const sessionsList = Array.isArray(sessionData) ? sessionData : [];

        setCounters(countersList);
        setOpenSessions(sessionsList);

        const openCounterNames = new Set(sessionsList.map(s => s.counter_name));

        if (mode === 'OPEN') {
          const preferredDefault = currentView === 'MOBILE_REGISTER' ? 'Mobile Register' : 'Countertop';
          const available = countersList.find(c => !openCounterNames.has(c.name));

          if (!openCounterNames.has(preferredDefault) && countersList.some(c => c.name === preferredDefault)) {
            setCounterName(preferredDefault);
            setOpeningCash(preferredDefault === 'Mobile Register' ? '0.000' : '100.000');
          } else if (available) {
            setCounterName(available.name);
            setOpeningCash(available.name === 'Mobile Register' ? '0.000' : '100.000');
          } else if (countersList.length > 0) {
            setCounterName(countersList[0].name);
            setOpeningCash('100.000');
          } else {
            setCounterName('Countertop');
            setOpeningCash('100.000');
          }
        } else if (mode === 'CLOSE') {
          const initialTarget = (activeSession && sessionsList.some(s => s.id === activeSession.id))
            ? activeSession.id
            : (sessionsList[0]?.id || '');
          setSelectedSessionToCloseId(initialTarget);
          if (initialTarget) {
            loadSessionDetails(initialTarget);
          }
        }
      }).catch(err => {
        console.warn('Could not fetch counters/open sessions:', err);
      });

      if (mode === 'CLOSE' && activeSession) {
        setSelectedSessionToCloseId(activeSession.id);
        loadSessionDetails(activeSession.id);
      }
    }
  }, [isOpen, mode, activeSession, currentView]);

  useEffect(() => {
    if (mode === 'CLOSE' && selectedSessionToCloseId) {
      loadSessionDetails(selectedSessionToCloseId);
      syncManager.getPendingCount().then(setPendingSyncCount).catch(() => setPendingSyncCount(0));
    }
  }, [selectedSessionToCloseId, mode]);

  useEffect(() => {
    if (mode === 'CLOSE' && expectedCash !== null) {
      const counted = parseFloat(closingCountedCash) || 0;
      setVariance(roundMoney(counted - expectedCash));
    }
  }, [closingCountedCash, expectedCash, mode]);

  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);

  if (!isOpen) return null;

  const handleOpenSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const floatVal = parseFloat(openingCash);
    if (isNaN(floatVal) || floatVal < 0) {
      setError('Le fond de caisse initial doit être supérieur ou égal à 0');
      return;
    }

    const openCounterNames = new Set(openSessions.map(s => s.counter_name));
    if (openCounterNames.has(counterName)) {
      setError(`La caisse « ${counterName} » a déjà une session ouverte. Veuillez clôturer la session active ou choisir/créer une autre caisse.`);
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/register/open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          counter_name: counterName,
          opening_cash: floatVal
        })
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Échec de l\'ouverture de la session de caisse');
      }

      const newSess = await res.json();
      if (onSelectSession) {
        onSelectSession(newSess);
      }

      onSessionUpdated();
      onClose();
    } catch (err: any) {
      setError(err.message || 'Erreur lors de l\'ouverture de la session');
    } finally {
      setSubmitting(false);
    }
  };

  const queueOfflineClose = async (targetSessionId: string, countedVal: number, finalNotes: string) => {
    await syncManager.queueOfflineAction('REGISTER_CLOSE', {
      session_id: targetSessionId,
      counted_cash: countedVal,
      notes: finalNotes,
      date: new Date().toISOString()
    });
    try {
      await clientDb.active_session.update(targetSessionId, { status: 'CLOSED' });
    } catch {
      // The queue is the source of truth; the local cache is best effort.
    }
    setOfflineCloseSaved(true);
    setClosedReportData(null);
    onSessionUpdated();
  };

  const handleCloseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetSessionId = selectedSessionToCloseId || activeSession?.id;
    if (!targetSessionId) {
      setError('Veuillez sélectionner une session de caisse à clôturer');
      return;
    }

    const countedVal = parseFloat(closingCountedCash);
    if (isNaN(countedVal) || countedVal < 0) {
      setError('Le montant compté doit être supérieur ou égal à 0');
      return;
    }

    const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
    if (isOnline && pendingSyncCount > 0 && syncOverrideText.trim() !== 'Clôturer quand même') {
      setError('Veuillez attendre la synchronisation des données ou taper « Clôturer quand même » pour forcer.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const isForced = isOnline && pendingSyncCount > 0 && syncOverrideText.trim() === 'Clôturer quand même';
      const overrideNote = isForced ? `[Clôturer quand même - Synchro en attente (${pendingSyncCount} op)]` : '';
      const finalNotes = notes.trim()
        ? (overrideNote ? `${notes.trim()} ${overrideNote}` : notes.trim())
        : overrideNote;

      if (!isOnline) {
        await queueOfflineClose(targetSessionId, countedVal, finalNotes);
        return;
      }

      let res: Response;
      try {
        res = await fetch('/api/register/close', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            session_id: targetSessionId,
            counted_cash: countedVal,
            closing_cash_counted: countedVal,
            notes: finalNotes
          })
        });
      } catch (networkErr) {
        // The server is unreachable even though the browser reports online.
        await queueOfflineClose(targetSessionId, countedVal, finalNotes);
        return;
      }

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Échec de la clôture de la session de caisse');
      }

      const closed = await res.json();
      const zData: ZReportSessionData = {
        session_number: closed.session_number,
        counter_name: closed.counter_name,
        opened_at: closed.opened_at,
        closed_at: closed.closed_at,
        opening_cash: closed.audit_breakdown?.opening_cash ?? closed.opening_cash ?? 0,
        cash_sales: closed.audit_breakdown?.cash_sales ?? 0,
        cash_refunds: closed.audit_breakdown?.cash_refunds ?? 0,
        net_sales_cash: closed.audit_breakdown?.net_sales_cash,
        cash_in: closed.audit_breakdown?.cash_in ?? 0,
        cash_out: closed.audit_breakdown?.cash_out ?? 0,
        expected_cash: closed.expected_cash ?? closed.audit_breakdown?.expected_cash ?? 0,
        closing_cash_counted: closed.counted_cash,
        counted_cash: closed.counted_cash,
        variance: closed.difference,
        difference: closed.difference,
        notes: closed.notes ?? finalNotes,
        sync_override: isForced,
        movements: closed.movements || [],
        cashier_name: closed.cashier_name || (activeSession?.cashier_name ? String(activeSession.cashier_name) : undefined),
        tax_summary: closed.tax_summary,
        payments: closed.payments
      };

      setClosedReportData(zData);
      setExternalBackup(closed.external_backup || null);
      setAutoCloseSeconds(10);
      onSessionUpdated();

      // Safe auto-print trigger: hardware print failures never block close
      try {
        const printRes = await printZReportThermal(zData);
        if (printRes.success) {
          setPrintFeedback('Rapport Z imprimé sur ticket thermique.');
        } else {
          setPrintFeedback(printRes.error || 'Impression non disponible');
        }
      } catch (printErr: any) {
        console.warn('Auto-print Z-report failed safely:', printErr);
        setPrintFeedback('Échec d\'impression du ticket');
      }
    } catch (err: any) {
      setError(err.message || 'Erreur lors de la clôture de la session');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePrintXReport = async () => {
    const targetSessionId = selectedSessionToCloseId || activeSession?.id;
    if (!targetSessionId) return;

    setIsPrintingXReport(true);
    setXReportFeedback(null);
    try {
      const res = await fetch(`/api/register/sessions/${targetSessionId}/report-x`);
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Erreur lors de la génération du Rapport X');
      }
      const xData = await res.json();
      const mappedXData: ZReportSessionData = {
        session_number: xData.session_number,
        counter_name: xData.counter_name,
        opened_at: xData.opened_at,
        closed_at: null,
        opening_cash: xData.cash_breakdown?.opening_cash ?? xData.opening_cash ?? 0,
        cash_sales: xData.cash_breakdown?.cash_sales ?? xData.cash_sales ?? 0,
        cash_refunds: xData.cash_breakdown?.cash_refunds ?? xData.cash_refunds ?? 0,
        net_sales_cash: xData.cash_breakdown?.net_sales_cash,
        cash_in: xData.cash_breakdown?.cash_in ?? xData.cash_in ?? 0,
        cash_out: xData.cash_breakdown?.cash_out ?? xData.cash_out ?? 0,
        expected_cash: xData.cash_breakdown?.expected_cash ?? xData.expected_cash ?? 0,
        closing_cash_counted: null,
        counted_cash: null,
        variance: null,
        difference: null,
        blind: Boolean(xData.blind),
        movements: xData.movements || [],
        notes: null
      };
      (mappedXData as any).payments = xData.payments;
      (mappedXData as any).cashiers = xData.cashiers;
      setXReportData(mappedXData);

      const printRes = await printXReportThermal(mappedXData);
      if (printRes.success) {
        setXReportFeedback('Rapport X imprimé avec succès !');
      } else {
        setXReportFeedback(printRes.error || 'Impression Rapport X effectuée.');
      }
      setTimeout(() => setXReportFeedback(null), 4000);
    } catch (err: any) {
      setXReportFeedback(err.message || 'Échec de l\'impression du Rapport X');
      setTimeout(() => setXReportFeedback(null), 4000);
    } finally {
      setIsPrintingXReport(false);
    }
  };

  const totalBills = roundMoney(counts.b50 * 50 + counts.b20 * 20 + counts.b10 * 10 + counts.b5 * 5);
  const totalCoins = roundMoney(counts.c2 * 2 + counts.c1 * 1 + counts.c05 * 0.5 + counts.c02 * 0.2 + counts.c01 * 0.1);

  return (
    <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-background/80 backdrop-blur-md p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-200 print:p-0 print:bg-white print:static print:overflow-visible">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="session-modal-title"
        tabIndex={-1}
        className="my-auto bg-surface-container rounded-2xl shadow-2xl max-w-2xl w-full max-h-[calc(100dvh-1rem)] flex flex-col overflow-hidden border border-surface-container-highest/60 text-on-surface outline-none print:border-none print:shadow-none print:w-auto print:max-w-none print:overflow-visible print:h-auto print:max-h-none print:bg-white"
      >
        {/* Header */}
        <div className="shrink-0 bg-surface-container-low px-5 py-3.5 border-b border-surface-container-highest/60 flex items-center justify-between print:hidden">
          <div className="flex items-center gap-3">
            <div className={`w-9 h-9 rounded-xl flex items-center justify-center ${
              closedReportData
                ? 'bg-primary/10 text-primary border border-primary/20'
                : mode === 'OPEN'
                ? 'bg-primary/10 text-primary border border-primary/20'
                : 'bg-error/10 text-error border border-error/20'
            }`}>
              {closedReportData ? (
                <CheckCircle className="w-5 h-5" />
              ) : mode === 'OPEN' ? (
                <Unlock className="w-5 h-5" />
              ) : (
                <Lock className="w-5 h-5" />
              )}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-primary bg-primary/10 px-2 py-0.5 rounded-full border border-primary/20">
                  Norme NF525 • Inaltérable
                </span>
              </div>
              <h2 id="session-modal-title" className="text-sm sm:text-base font-headline font-bold text-on-surface">
                {closedReportData
                  ? 'Session Clôturée — Rapport Z'
                  : mode === 'OPEN'
                  ? 'Ouverture de Session de Caisse'
                  : 'Clôture de Caisse & Audit Z'}
              </h2>
            </div>
          </div>
          <button
            onClick={() => {
              onSessionUpdated();
              onClose();
            }}
            aria-label="Fermer"
            className="text-on-surface-variant hover:text-on-surface min-w-[44px] min-h-[44px] flex items-center justify-center p-2 rounded-lg hover:bg-surface-container-high transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {closedReportData ? (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden print:hidden">
            <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
              <div className="bg-primary/10 border border-primary/20 rounded-xl p-3 flex items-start gap-3">
                <CheckCircle className="w-5 h-5 text-primary flex-shrink-0 mt-0.5" />
                <div>
                  <h4 className="text-xs font-bold text-primary">Session de caisse clôturée avec succès</h4>
                  <p className="text-xs text-on-surface-variant mt-0.5">
                    {closedReportData.counter_name} — {closedReportData.session_number}
                  </p>
                </div>
              </div>

              {externalBackup?.status === 'FAILED' && (
                <div className="bg-tertiary/10 border border-tertiary/40 rounded-xl p-3 flex items-start gap-2.5 text-xs text-on-surface">
                  <AlertTriangle className="w-4 h-4 text-tertiary flex-shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold text-tertiary">Copie externe échouée</p>
                    <p className="text-on-surface-variant mt-0.5">
                      La clôture est enregistrée, mais l'instantané n'a pas été écrit sur le disque externe.
                      Vérifiez le montage USB/NAS puis créez une sauvegarde manuelle depuis les Paramètres.
                    </p>
                  </div>
                </div>
              )}

              {externalBackup?.status === 'OK' && externalBackup.filename && (
                <p className="text-[11px] text-primary bg-primary/10 border border-primary/20 rounded-lg px-3 py-2 font-mono break-all">
                  Copie externe : {externalBackup.filename}
                </p>
              )}

              {(closedReportData.sync_override || (closedReportData.notes && closedReportData.notes.includes('Clôturer quand même'))) && (
                <div className="bg-tertiary/10 border border-tertiary/20 rounded-xl p-3 flex items-start gap-2.5 text-on-surface text-xs">
                  <AlertTriangle className="w-4 h-4 text-tertiary shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold text-tertiary">Avertissement : Clôture forcée avec synchronisation en attente</span>
                    <p className="text-xs text-on-surface-variant mt-0.5">
                      Cette session a été clôturée avec des opérations en attente de synchronisation (« Clôturer quand même »).
                    </p>
                  </div>
                </div>
              )}

              <div className="bg-surface-container-low border border-surface-container-highest/60 rounded-xl p-3.5 space-y-2 text-xs">
                <div className="flex justify-between text-on-surface-variant">
                  <span>Fond initial :</span>
                  <span className="font-mono font-bold text-on-surface">{formatMoney(closedReportData.opening_cash)}</span>
                </div>
                <div className="flex justify-between text-on-surface-variant">
                  <span>Ventes espèces :</span>
                  <span className="font-mono font-bold text-on-surface">{formatMoney(closedReportData.cash_sales)}</span>
                </div>
                {closedReportData.cash_refunds > 0 && (
                  <div className="flex justify-between text-on-surface-variant">
                    <span>Remboursements espèces :</span>
                    <span className="font-mono font-bold text-error">-{formatMoney(closedReportData.cash_refunds)}</span>
                  </div>
                )}
                {(closedReportData.cash_in > 0 || closedReportData.cash_out > 0) && (
                  <div className="flex justify-between text-on-surface-variant">
                    <span>Mouvements manuels (In / Out) :</span>
                    <span className="font-mono font-bold text-on-surface">
                      +{formatMoney(closedReportData.cash_in)} / -{formatMoney(closedReportData.cash_out)}
                    </span>
                  </div>
                )}
                <div className="border-t border-surface-container-highest/60 pt-2 flex justify-between text-on-surface-variant">
                  <span>Espèces attendues:</span>
                  <span className="font-mono font-bold text-on-surface">{formatMoney(closedReportData.expected_cash)}</span>
                </div>
                <div className="flex justify-between text-on-surface-variant">
                  <span>Espèces comptées:</span>
                  <span className="font-mono font-bold text-on-surface">{formatMoney(closedReportData.counted_cash)}</span>
                </div>
                <div className="border-t border-surface-container-highest/60 pt-2 flex justify-between font-bold">
                  <span className="text-on-surface">Écart / Variance:</span>
                  <span className={`font-mono ${
                    (closedReportData.variance ?? 0) === 0 ? 'text-primary' : (closedReportData.variance ?? 0) > 0 ? 'text-tertiary' : 'text-error'
                  }`}>
                    {formatMoney(closedReportData.variance)}
                  </span>
                </div>
              </div>

              {printFeedback && (
                <p className="text-xs text-on-surface bg-surface-container-high p-2 rounded-lg font-medium text-center border border-surface-container-highest/60">
                  {printFeedback}
                </p>
              )}
            </div>

            <div className="shrink-0 p-3 sm:p-4 bg-surface-container-low border-t border-surface-container-highest/60 flex gap-3">
              <button
                type="button"
                onClick={async () => {
                  setAutoCloseSeconds(null);
                  setPrintFeedback('Impression en cours...');
                  const res = await printZReportThermal(closedReportData);
                  if (res.success) {
                    setPrintFeedback('Rapport Z réimprimé avec succès.');
                  } else {
                    setPrintFeedback(res.error || 'Erreur lors de la réimpression');
                  }
                }}
                className="flex-1 min-h-[44px] py-2.5 bg-surface-container-high hover:bg-surface-bright text-on-surface font-bold rounded-xl text-xs sm:text-sm inline-flex items-center justify-center gap-2 transition-colors border border-surface-container-highest/60"
              >
                <Printer className="w-4 h-4 text-primary" />
                Réimprimer Rapport Z
              </button>
              <button
                type="button"
                onClick={() => {
                  onSessionUpdated();
                  onClose();
                }}
                className="flex-1 min-h-[44px] py-2.5 bg-primary hover:bg-primary/90 text-on-primary font-bold rounded-xl text-xs sm:text-sm transition-colors shadow-[0_0_15px_rgba(78,222,163,0.25)] inline-flex items-center justify-center gap-2"
              >
                <span>Terminer & Fermer</span>
                {autoCloseSeconds !== null && (
                  <span className="text-xs bg-surface-container-lowest/20 px-2 py-0.5 rounded-full font-mono">
                    {autoCloseSeconds}s
                  </span>
                )}
              </button>
            </div>
          </div>
        ) : mode === 'OPEN' ? (
          <form onSubmit={handleOpenSubmit} className="flex-1 min-h-0 flex flex-col overflow-hidden print:hidden">
            <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
              {openSessions.length > 0 && counters.length > 0 && counters.every(c => openSessions.some(s => s.counter_name === c.name)) && (
                <div className="p-3 bg-warning/10 border border-warning/30 rounded-xl flex items-start gap-2.5 text-xs text-warning">
                  <AlertTriangle className="w-4 h-4 text-warning shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold">Toutes les caisses existantes sont actuellement ouvertes.</span>
                    <p className="text-[11px] text-warning/80 mt-0.5">
                      Pour ouvrir une autre caisse, cliquez sur « + Ajouter une nouvelle caisse » ci-dessous, ou clôturez une session active depuis l'onglet Clôturer.
                    </p>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-on-surface-variant mb-1 uppercase tracking-wider">
                  Nom de la caisse / Poste *
                </label>
                {!isAddingCounter ? (
                  <div className="flex gap-2">
                    <select
                      value={counterName}
                      onChange={e => {
                        if (e.target.value === '__NEW__') {
                          setIsAddingCounter(true);
                          setNewCounterName('');
                        } else {
                          setCounterName(e.target.value);
                        }
                      }}
                      className="w-full text-xs font-semibold px-3 py-2.5 bg-surface-container-lowest text-on-surface border border-surface-container-highest/60 rounded-xl focus:ring-1 focus:ring-primary focus:outline-none"
                    >
                      {counters.map(c => {
                        const isAlreadyOpen = openSessions.some(s => s.counter_name === c.name);
                        return (
                          <option
                            key={c.id}
                            value={c.name}
                            disabled={isAlreadyOpen}
                            className={`bg-surface-container ${isAlreadyOpen ? 'text-on-surface-variant/50' : 'text-on-surface'}`}
                          >
                            {c.name} {isAlreadyOpen ? '— (Session déjà ouverte)' : ''}
                          </option>
                        );
                      })}
                      {counters.length === 0 && (
                        <>
                          <option
                            value="Countertop"
                            disabled={openSessions.some(s => s.counter_name === 'Countertop')}
                            className="bg-surface-container text-on-surface"
                          >
                            Caisse principale (Comptoir) {openSessions.some(s => s.counter_name === 'Countertop') ? '— (Session déjà ouverte)' : ''}
                          </option>
                          <option
                            value="Mobile Register"
                            disabled={openSessions.some(s => s.counter_name === 'Mobile Register')}
                            className="bg-surface-container text-on-surface"
                          >
                            Caisse mobile (Téléphone / PWA) {openSessions.some(s => s.counter_name === 'Mobile Register') ? '— (Session déjà ouverte)' : ''}
                          </option>
                        </>
                      )}
                      <option value="__NEW__" className="bg-surface-container text-primary font-bold">+ Ajouter une nouvelle caisse...</option>
                    </select>
                  </div>
                ) : (
                  <div className="flex gap-2 items-center">
                    <input
                      type="text"
                      placeholder="ex. Caisse 2, Caisse rapide..."
                      value={newCounterName}
                      onChange={e => setNewCounterName(e.target.value)}
                      className="flex-1 text-xs font-semibold px-3 py-2 bg-surface-container-lowest text-on-surface border border-surface-container-highest/60 rounded-xl focus:ring-1 focus:ring-primary outline-none"
                      autoFocus
                    />
                    <button
                      type="button"
                      disabled={isSavingCounter}
                      onClick={async () => {
                        if (isSavingCounterRef.current) return;
                        const clean = newCounterName.trim();
                        if (!clean) return;
                        isSavingCounterRef.current = true;
                        setIsSavingCounter(true);
                        try {
                          const res = await fetch('/api/register/counters', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ name: clean })
                          });
                          if (res.ok) {
                            const created = await res.json();
                            setCounters(prev => [...prev.filter(c => c.id !== created.id), created]);
                            setCounterName(created.name);
                            setIsAddingCounter(false);
                          } else {
                            const errData = await res.json().catch(() => ({}));
                            setError(errData.error || 'Échec de l\'ajout de la caisse');
                          }
                        } catch (err: any) {
                          setError(err.message || 'Erreur lors de l\'ajout de la caisse');
                        } finally {
                          isSavingCounterRef.current = false;
                          setIsSavingCounter(false);
                        }
                      }}
                      className="px-3 py-2 bg-primary hover:bg-primary/90 text-on-primary rounded-xl text-xs font-bold transition-colors shadow-[0_0_10px_rgba(78,222,163,0.25)]"
                    >
                      {isSavingCounter ? 'Enregistrement...' : 'Enregistrer'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsAddingCounter(false)}
                      className="px-2.5 py-2 bg-surface-container-high hover:bg-surface-bright text-on-surface-variant hover:text-on-surface rounded-xl text-xs font-semibold transition-colors border border-surface-container-highest/60"
                    >
                      Annuler
                    </button>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-on-surface-variant mb-1 uppercase tracking-wider">
                  Fond de caisse initial (DT) *
                </label>
                <input
                  type="number"
                  step="0.001"
                  min="0"
                  required
                  value={openingCash}
                  onChange={e => setOpeningCash(e.target.value)}
                  placeholder="100.000"
                  className="w-full text-base font-bold font-mono px-3 py-2.5 bg-surface-container-lowest text-on-surface border border-surface-container-highest/60 rounded-xl focus:ring-1 focus:ring-primary focus:outline-none"
                />
                <span className="text-[11px] text-on-surface-variant mt-1 block">
                  Montant en espèces de départ dans le tiroir-caisse
                </span>
              </div>

              {error && (
                <p className="text-xs text-error font-semibold bg-error/10 border border-error/20 p-2.5 rounded-lg">
                  {error}
                </p>
              )}
            </div>

            <div className="shrink-0 p-3 sm:p-4 bg-surface-container-low border-t border-surface-container-highest/60 flex gap-3">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 min-h-[44px] py-2.5 bg-surface-container-high hover:bg-surface-bright text-on-surface font-bold rounded-xl text-xs sm:text-sm transition-colors border border-surface-container-highest/60"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 min-h-[44px] py-2.5 bg-primary hover:bg-primary/90 text-on-primary font-bold rounded-xl text-xs sm:text-sm shadow-[0_0_20px_rgba(78,222,163,0.35)] transition-all active:scale-[0.99]"
              >
                {submitting ? 'Ouverture...' : 'Ouvrir la session'}
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleCloseSubmit} className="flex-1 min-h-0 flex flex-col overflow-hidden print:hidden">
            <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-4">
              {heldCartsService.getHeldCartCount() > 0 && (
                <div className="bg-tertiary/10 border border-tertiary/20 rounded-xl p-3 flex items-start gap-2.5 text-on-surface text-xs">
                  <AlertCircle className="w-4 h-4 text-tertiary shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold text-tertiary">Attention : {heldCartsService.getHeldCartCount()} panier(s) en attente non finalisé(s)</span>
                    <p className="text-on-surface-variant text-[11px] mt-0.5">
                      Il reste des paniers en attente. Veuillez les finaliser ou les supprimer avant de clôturer.
                    </p>
                  </div>
                </div>
              )}

              {openSessions.length > 1 && (
                <div>
                  <label className="block text-xs font-bold text-on-surface-variant mb-1 uppercase tracking-wider">
                    Session de caisse à clôturer *
                  </label>
                  <select
                    value={selectedSessionToCloseId}
                    onChange={e => setSelectedSessionToCloseId(e.target.value)}
                    className="w-full text-xs font-bold px-3 py-2 bg-surface-container-lowest text-on-surface border border-surface-container-highest/60 rounded-xl focus:ring-1 focus:ring-primary focus:outline-none"
                  >
                    {openSessions.map(s => (
                      <option key={s.id} value={s.id} className="bg-surface-container text-on-surface">
                        {s.counter_name} — {s.session_number} (Fond: {formatMoney(s.opening_cash)})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Summary Banner */}
              <div className="bg-surface-container-low border border-surface-container-highest/60 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <Store className="w-4 h-4 text-primary" />
                    <span className="font-bold text-on-surface">
                      {(openSessions.find(s => s.id === selectedSessionToCloseId) || activeSession)?.counter_name}
                    </span>
                    <span className="text-on-surface-variant font-mono">
                      #{(openSessions.find(s => s.id === selectedSessionToCloseId) || activeSession)?.session_number}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 text-on-surface-variant">
                    <span>Fond de caisse initial :</span>
                    <span className="font-bold text-on-surface font-mono">
                      {formatMoney((openSessions.find(s => s.id === selectedSessionToCloseId) || activeSession)?.opening_cash)}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handlePrintXReport}
                    disabled={isPrintingXReport}
                    className="flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] bg-surface-container-high hover:bg-surface-bright text-secondary font-semibold border border-secondary/30 rounded-lg text-xs transition-colors"
                  >
                    <Printer className={`w-3.5 h-3.5 ${isPrintingXReport ? 'animate-spin' : ''}`} />
                    <span>{isPrintingXReport ? 'Impression...' : 'Imprimer Rapport X'}</span>
                  </button>
                </div>
              </div>

              {xReportFeedback && (
                <p className="text-xs text-secondary bg-secondary/10 border border-secondary/20 p-2 rounded-lg font-semibold text-center">
                  {xReportFeedback}
                </p>
              )}

              {/* Tactile Cash Counter (Billetage) */}
              <div className="bg-surface-container-low border border-surface-container-highest/60 rounded-xl p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-headline font-bold text-on-surface uppercase tracking-wider flex items-center gap-1.5">
                    <DollarSign className="w-3.5 h-3.5 text-primary" /> Comptage Physique des Coupures
                  </h3>
                  <span className="text-[11px] text-on-surface-variant font-medium">Billetage interactif</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Billets */}
                  <div className="space-y-2 bg-surface-container p-2.5 rounded-xl border border-surface-container-highest/40">
                    <div className="flex justify-between items-center text-xs font-semibold text-on-surface pb-1 border-b border-surface-container-highest/40">
                      <span className="text-primary flex items-center gap-1">Billets de banque</span>
                      <span className="font-mono text-primary font-bold">{formatMoney(totalBills)}</span>
                    </div>

                    {/* 50 DT */}
                    <div className="flex items-center justify-between py-1 px-2 rounded-lg bg-surface-container-low">
                      <span className="w-12 font-bold text-xs text-on-surface">50 DT</span>
                      <div className="flex items-center gap-1.5">
                        <button type="button" onClick={() => adjustCount('b50', -1)} className="w-7 h-7 rounded bg-surface-container-high hover:bg-surface-bright text-on-surface font-bold text-sm active:scale-95 transition-all">-</button>
                        <span className="w-8 text-center font-mono font-bold text-xs text-on-surface">{counts.b50}</span>
                        <button type="button" onClick={() => adjustCount('b50', 1)} className="w-7 h-7 rounded bg-surface-container-high hover:bg-surface-bright text-on-surface font-bold text-sm active:scale-95 transition-all">+</button>
                      </div>
                      <span className="w-16 text-right font-mono text-xs text-on-surface-variant">{formatMoney(counts.b50 * 50)}</span>
                    </div>

                    {/* 20 DT */}
                    <div className="flex items-center justify-between py-1 px-2 rounded-lg bg-surface-container-low">
                      <span className="w-12 font-bold text-xs text-on-surface">20 DT</span>
                      <div className="flex items-center gap-1.5">
                        <button type="button" onClick={() => adjustCount('b20', -1)} className="w-7 h-7 rounded bg-surface-container-high hover:bg-surface-bright text-on-surface font-bold text-sm active:scale-95 transition-all">-</button>
                        <span className="w-8 text-center font-mono font-bold text-xs text-on-surface">{counts.b20}</span>
                        <button type="button" onClick={() => adjustCount('b20', 1)} className="w-7 h-7 rounded bg-surface-container-high hover:bg-surface-bright text-on-surface font-bold text-sm active:scale-95 transition-all">+</button>
                      </div>
                      <span className="w-16 text-right font-mono text-xs text-on-surface-variant">{formatMoney(counts.b20 * 20)}</span>
                    </div>

                    {/* 10 DT */}
                    <div className="flex items-center justify-between py-1 px-2 rounded-lg bg-surface-container-low">
                      <span className="w-12 font-bold text-xs text-on-surface">10 DT</span>
                      <div className="flex items-center gap-1.5">
                        <button type="button" onClick={() => adjustCount('b10', -1)} className="w-7 h-7 rounded bg-surface-container-high hover:bg-surface-bright text-on-surface font-bold text-sm active:scale-95 transition-all">-</button>
                        <span className="w-8 text-center font-mono font-bold text-xs text-on-surface">{counts.b10}</span>
                        <button type="button" onClick={() => adjustCount('b10', 1)} className="w-7 h-7 rounded bg-surface-container-high hover:bg-surface-bright text-on-surface font-bold text-sm active:scale-95 transition-all">+</button>
                      </div>
                      <span className="w-16 text-right font-mono text-xs text-on-surface-variant">{formatMoney(counts.b10 * 10)}</span>
                    </div>

                    {/* 5 DT */}
                    <div className="flex items-center justify-between py-1 px-2 rounded-lg bg-surface-container-low">
                      <span className="w-12 font-bold text-xs text-on-surface">5 DT</span>
                      <div className="flex items-center gap-1.5">
                        <button type="button" onClick={() => adjustCount('b5', -1)} className="w-7 h-7 rounded bg-surface-container-high hover:bg-surface-bright text-on-surface font-bold text-sm active:scale-95 transition-all">-</button>
                        <span className="w-8 text-center font-mono font-bold text-xs text-on-surface">{counts.b5}</span>
                        <button type="button" onClick={() => adjustCount('b5', 1)} className="w-7 h-7 rounded bg-surface-container-high hover:bg-surface-bright text-on-surface font-bold text-sm active:scale-95 transition-all">+</button>
                      </div>
                      <span className="w-16 text-right font-mono text-xs text-on-surface-variant">{formatMoney(counts.b5 * 5)}</span>
                    </div>
                  </div>

                  {/* Pièces */}
                  <div className="space-y-2 bg-surface-container p-2.5 rounded-xl border border-surface-container-highest/40">
                    <div className="flex justify-between items-center text-xs font-semibold text-on-surface pb-1 border-b border-surface-container-highest/40">
                      <span className="text-secondary flex items-center gap-1"><Coins className="w-3.5 h-3.5" /> Monnaie métallique</span>
                      <span className="font-mono text-secondary font-bold">{formatMoney(totalCoins)}</span>
                    </div>

                    {/* 2 DT */}
                    <div className="flex items-center justify-between py-1 px-2 rounded-lg bg-surface-container-low">
                      <span className="w-14 font-bold text-xs text-on-surface">2 DT</span>
                      <div className="flex items-center gap-1.5">
                        <button type="button" onClick={() => adjustCount('c2', -1)} className="w-7 h-7 rounded bg-surface-container-high hover:bg-surface-bright text-on-surface font-bold text-sm active:scale-95 transition-all">-</button>
                        <span className="w-8 text-center font-mono font-bold text-xs text-on-surface">{counts.c2}</span>
                        <button type="button" onClick={() => adjustCount('c2', 1)} className="w-7 h-7 rounded bg-surface-container-high hover:bg-surface-bright text-on-surface font-bold text-sm active:scale-95 transition-all">+</button>
                      </div>
                      <span className="w-16 text-right font-mono text-xs text-on-surface-variant">{formatMoney(counts.c2 * 2)}</span>
                    </div>

                    {/* 1 DT */}
                    <div className="flex items-center justify-between py-1 px-2 rounded-lg bg-surface-container-low">
                      <span className="w-14 font-bold text-xs text-on-surface">1 DT</span>
                      <div className="flex items-center gap-1.5">
                        <button type="button" onClick={() => adjustCount('c1', -1)} className="w-7 h-7 rounded bg-surface-container-high hover:bg-surface-bright text-on-surface font-bold text-sm active:scale-95 transition-all">-</button>
                        <span className="w-8 text-center font-mono font-bold text-xs text-on-surface">{counts.c1}</span>
                        <button type="button" onClick={() => adjustCount('c1', 1)} className="w-7 h-7 rounded bg-surface-container-high hover:bg-surface-bright text-on-surface font-bold text-sm active:scale-95 transition-all">+</button>
                      </div>
                      <span className="w-16 text-right font-mono text-xs text-on-surface-variant">{formatMoney(counts.c1 * 1)}</span>
                    </div>

                    {/* 0.500 DT */}
                    <div className="flex items-center justify-between py-1 px-2 rounded-lg bg-surface-container-low">
                      <span className="w-14 font-bold text-xs text-on-surface">0.500 DT</span>
                      <div className="flex items-center gap-1.5">
                        <button type="button" onClick={() => adjustCount('c05', -1)} className="w-7 h-7 rounded bg-surface-container-high hover:bg-surface-bright text-on-surface font-bold text-sm active:scale-95 transition-all">-</button>
                        <span className="w-8 text-center font-mono font-bold text-xs text-on-surface">{counts.c05}</span>
                        <button type="button" onClick={() => adjustCount('c05', 1)} className="w-7 h-7 rounded bg-surface-container-high hover:bg-surface-bright text-on-surface font-bold text-sm active:scale-95 transition-all">+</button>
                      </div>
                      <span className="w-16 text-right font-mono text-xs text-on-surface-variant">{formatMoney(counts.c05 * 0.5)}</span>
                    </div>

                    {/* 0.200 DT */}
                    <div className="flex items-center justify-between py-1 px-2 rounded-lg bg-surface-container-low">
                      <span className="w-14 font-bold text-xs text-on-surface">0.200 DT</span>
                      <div className="flex items-center gap-1.5">
                        <button type="button" onClick={() => adjustCount('c02', -1)} className="w-7 h-7 rounded bg-surface-container-high hover:bg-surface-bright text-on-surface font-bold text-sm active:scale-95 transition-all">-</button>
                        <span className="w-8 text-center font-mono font-bold text-xs text-on-surface">{counts.c02}</span>
                        <button type="button" onClick={() => adjustCount('c02', 1)} className="w-7 h-7 rounded bg-surface-container-high hover:bg-surface-bright text-on-surface font-bold text-sm active:scale-95 transition-all">+</button>
                      </div>
                      <span className="w-16 text-right font-mono text-xs text-on-surface-variant">{formatMoney(counts.c02 * 0.2)}</span>
                    </div>

                    {/* 0.100 DT */}
                    <div className="flex items-center justify-between py-1 px-2 rounded-lg bg-surface-container-low">
                      <span className="w-14 font-bold text-xs text-on-surface">0.100 DT</span>
                      <div className="flex items-center gap-1.5">
                        <button type="button" onClick={() => adjustCount('c01', -1)} className="w-7 h-7 rounded bg-surface-container-high hover:bg-surface-bright text-on-surface font-bold text-sm active:scale-95 transition-all">-</button>
                        <span className="w-8 text-center font-mono font-bold text-xs text-on-surface">{counts.c01}</span>
                        <button type="button" onClick={() => adjustCount('c01', 1)} className="w-7 h-7 rounded bg-surface-container-high hover:bg-surface-bright text-on-surface font-bold text-sm active:scale-95 transition-all">+</button>
                      </div>
                      <span className="w-16 text-right font-mono text-xs text-on-surface-variant">{formatMoney(counts.c01 * 0.1)}</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Cash Count Summary Panel (Blind count: variance hidden until closed) */}
              <div className="p-3.5 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 bg-primary/15 text-primary border border-primary/20">
                    <Banknote className="w-5 h-5" />
                  </div>
                  <div>
                    <span className="text-[10px] font-bold text-on-surface-variant uppercase tracking-wider block">
                      Total Espèces Comptées (Billetage)
                    </span>
                    <span className="text-xs sm:text-sm font-headline font-bold text-on-surface">
                      Prêt pour validation de clôture
                    </span>
                  </div>
                </div>

                <div className="text-right">
                  <span className="text-[10px] text-on-surface-variant uppercase tracking-wider block">Total Compté</span>
                  <span className="font-mono font-bold text-base sm:text-lg text-primary">
                    {closingCountedCash ? formatMoney(parseFloat(closingCountedCash) || 0) : '0.000 DT'}
                  </span>
                </div>
              </div>

              {/* Manual Direct Input Fallback */}
              <div>
                <label className="block text-xs font-bold text-on-surface-variant mb-1 uppercase tracking-wider">
                  Saisie directe espèces comptées (DT) *
                </label>
                <input
                  type="number"
                  step="0.001"
                  min="0"
                  required
                  value={closingCountedCash}
                  onChange={e => setClosingCountedCash(e.target.value)}
                  placeholder="0.000"
                  className="w-full text-base font-bold font-mono px-3 py-2.5 bg-surface-container-lowest text-on-surface border border-surface-container-highest/60 rounded-xl focus:ring-1 focus:ring-primary focus:outline-none"
                />
              </div>

              {pendingSyncCount > 0 && (
                <div className="bg-tertiary/10 border border-tertiary/20 rounded-xl p-3 text-on-surface text-xs space-y-2">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-tertiary shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold text-tertiary">Synchronisation en attente ({pendingSyncCount} opération(s))</p>
                      <p className="text-on-surface-variant text-[11px] mt-0.5">
                        Des opérations sont en attente de synchronisation. Veuillez attendre la synchronisation avant de clôturer pour que les totaux soient exacts.
                      </p>
                    </div>
                  </div>
                  <div className="pt-2 border-t border-tertiary/20">
                    <label className="block text-[11px] font-semibold text-tertiary mb-1">
                      Pour forcer la clôture sans synchroniser, tapez exactement « Clôturer quand même » :
                    </label>
                    <input
                      type="text"
                      value={syncOverrideText}
                      onChange={e => setSyncOverrideText(e.target.value)}
                      placeholder="Clôturer quand même"
                      className="w-full text-xs px-2.5 py-1.5 bg-surface-container-lowest border border-tertiary/40 rounded-lg text-on-surface focus:ring-1 focus:ring-tertiary focus:outline-none"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-on-surface-variant mb-1 uppercase tracking-wider">
                  Notes de clôture / Remarques d'audit
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={e => setNotes(e.target.value)}
                  placeholder="ex. Fin de service, caisse équilibrée"
                  className="w-full text-xs px-3 py-2 bg-surface-container-lowest text-on-surface border border-surface-container-highest/60 rounded-xl focus:ring-1 focus:ring-primary focus:outline-none"
                />
              </div>

              {error && (
                <p className="text-xs text-error font-semibold bg-error/10 border border-error/20 p-2.5 rounded-lg">
                  {error}
                </p>
              )}
              {offlineCloseSaved && (
                <p className="text-xs text-success font-semibold bg-success/10 border border-success/20 p-2.5 rounded-lg">
                  Clôture enregistrée localement. Le comptage est conservé et la session sera clôturée sur le serveur dès la synchronisation. Le Rapport Z officiel sera disponible à ce moment-là.
                </p>
              )}
            </div>

            <div className="shrink-0 p-3 sm:p-4 bg-surface-container-low border-t border-surface-container-highest/60 flex gap-3">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 min-h-[44px] py-2.5 bg-surface-container-high hover:bg-surface-bright text-on-surface font-bold rounded-xl text-xs sm:text-sm transition-colors border border-surface-container-highest/60"
              >
                {offlineCloseSaved ? 'Fermer' : 'Annuler'}
              </button>
              <button
                type="submit"
                disabled={
                  submitting ||
                  offlineCloseSaved ||
                  (typeof navigator !== 'undefined' && navigator.onLine && pendingSyncCount > 0 && syncOverrideText.trim() !== 'Clôturer quand même') ||
                  !closingCountedCash.trim()
                }
                className="flex-1 min-h-[44px] py-2.5 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-bold rounded-xl text-xs sm:text-sm shadow-[0_0_20px_rgba(244,63,94,0.3)] transition-all active:scale-[0.99]"
              >
                {submitting ? 'Clôture en cours...' : offlineCloseSaved ? 'En attente de synchronisation' : 'Clôturer la session'}
              </button>
            </div>
          </form>
        )}

        {/* Isolated 58mm Thermal Slip for Browser Print Fallback */}
        {(closedReportData || xReportData) && (() => {
          const rep = closedReportData || xReportData;
          if (!rep) return null;
          const isX = !closedReportData && !!xReportData;
          const shop = getShopInfo();
          return (
            <div
              className="printable-receipt hidden print:block bg-white text-black p-3 font-mono text-xs w-[58mm] max-w-[58mm] mx-auto print:p-0 print:m-0 print:w-[58mm]"
              style={{ fontFamily: 'Courier, monospace' }}
            >
              {/* Shop Header */}
              <div className="text-center pb-2 border-b-2 border-dashed border-black">
                <div className="font-black text-sm uppercase tracking-wide">{shop.shop_name || DEFAULT_SHOP_NAME}</div>
                {shop.shop_subtitle && <div className="text-[11px] font-semibold">{shop.shop_subtitle}</div>}
                {shop.shop_address && <div className="text-[10px]">{shop.shop_address}</div>}
                {shop.shop_phone && <div className="text-[10px]">Tél : {shop.shop_phone}</div>}
                {shop.tax_id && (
                  <div className="text-[10px] font-bold mt-0.5">
                    {shop.tax_id.startsWith('MF:') ? shop.tax_id : `MF : ${shop.tax_id}`}
                  </div>
                )}
              </div>

              {/* Document Title */}
              <div className="text-center py-2 border-b-2 border-dashed border-black">
                <div className="font-black text-xs uppercase tracking-wider">
                  {isX ? 'RAPPORT X - SITUATION PROVISOIRE' : 'RAPPORT Z - CLÔTURE DE CAISSE'}
                </div>
                <div className="text-[9px] uppercase tracking-widest text-black/70 mt-0.5">
                  {isX ? 'Audit Intermédiaire Caisse' : 'Clôture Définitive Conforme NF525'}
                </div>
              </div>

              {/* Session Metadata */}
              <div className="py-2 border-b border-dashed border-black text-xs space-y-0.5">
                <div className="flex justify-between">
                  <span>Session N° :</span>
                  <span className="font-bold">{rep.session_number}</span>
                </div>
                <div className="flex justify-between">
                  <span>Caisse :</span>
                  <span className="font-semibold">{rep.counter_name}</span>
                </div>
                {rep.cashier_name && (
                  <div className="flex justify-between">
                    <span>Caissier :</span>
                    <span>{rep.cashier_name}</span>
                  </div>
                )}
                <div className="flex justify-between text-[11px]">
                  <span>Ouverture :</span>
                  <span>{formatDateTime(rep.opened_at)}</span>
                </div>
                <div className="flex justify-between text-[11px]">
                  <span>Clôture :</span>
                  <span className="font-semibold">
                    {isX ? 'En cours (Provisoire)' : (rep.closed_at ? formatDateTime(rep.closed_at) : 'En cours')}
                  </span>
                </div>
              </div>

              {/* Financial Cash Breakdown */}
              <div className="py-2 border-b border-dashed border-black text-xs space-y-0.5">
                <div className="font-bold text-center pb-0.5 text-[11px]">-- FLUX D'ESPÈCES --</div>
                <div className="flex justify-between">
                  <span>Fond initial :</span>
                  <span className="font-mono">{formatMoney(rep.opening_cash)}</span>
                </div>
                <div className="flex justify-between font-semibold">
                  <span>Ventes espèces :</span>
                  <span className="font-mono">+{formatMoney(rep.cash_sales)}</span>
                </div>
                {Number(rep.cash_refunds) > 0 && (
                  <div className="flex justify-between text-black">
                    <span>Remboursements esp. :</span>
                    <span className="font-mono">-{formatMoney(rep.cash_refunds)}</span>
                  </div>
                )}
                {Number(rep.cash_refunds) > 0 && (
                  <div className="flex justify-between font-bold pt-0.5 border-t border-dotted border-black">
                    <span>Ventes nettes esp. :</span>
                    <span className="font-mono">{formatMoney(roundMoney(Number(rep.cash_sales) - Number(rep.cash_refunds)))}</span>
                  </div>
                )}
                {(Number(rep.cash_in) > 0 || Number(rep.cash_out) > 0) && (
                  <div className="flex justify-between text-[11px]">
                    <span>Mouvements In / Out :</span>
                    <span className="font-mono">+{formatMoney(rep.cash_in)} / -{formatMoney(rep.cash_out)}</span>
                  </div>
                )}
              </div>

              {/* Payments Breakdown by Tender Mode */}
              {rep.payments && (
                <div className="py-2 border-b border-dashed border-black text-xs space-y-0.5">
                  <div className="font-bold text-center pb-0.5 text-[11px]">-- MODES DE RÈGLEMENT --</div>
                  <div className="flex justify-between">
                    <span>Espèces :</span>
                    <span className="font-mono font-semibold">
                      {rep.payments.cash_paid === undefined ? '—' : formatMoney(rep.payments.cash_paid)}
                    </span>
                  </div>
                  {rep.payments.check_paid > 0 && (
                    <div className="flex justify-between">
                      <span>Chèque :</span>
                      <span className="font-mono">{formatMoney(rep.payments.check_paid)}</span>
                    </div>
                  )}
                  {((rep.payments as any).traite_paid ?? 0) > 0 && (
                    <div className="flex justify-between">
                      <span>Traite :</span>
                      <span className="font-mono">{formatMoney((rep.payments as any).traite_paid)}</span>
                    </div>
                  )}
                  {((rep.payments as any).transfer_paid ?? 0) > 0 && (
                    <div className="flex justify-between">
                      <span>Virement :</span>
                      <span className="font-mono">{formatMoney((rep.payments as any).transfer_paid)}</span>
                    </div>
                  )}
                  {rep.payments.card_paid > 0 && (
                    <div className="flex justify-between">
                      <span>Carte Bancaire :</span>
                      <span className="font-mono">{formatMoney(rep.payments.card_paid)}</span>
                    </div>
                  )}
                  {rep.payments.credit_amount > 0 && (
                    <div className="flex justify-between">
                      <span>Crédit Client :</span>
                      <span className="font-mono">{formatMoney(rep.payments.credit_amount)}</span>
                    </div>
                  )}
                  {rep.payments.wallet_paid > 0 && (
                    <div className="flex justify-between">
                      <span>Portefeuille :</span>
                      <span className="font-mono">{formatMoney(rep.payments.wallet_paid)}</span>
                    </div>
                  )}
                  <div className="flex justify-between font-black pt-1 border-t border-dotted border-black">
                    <span>TOTAL VENTES TTC :</span>
                    <span className="font-mono">{formatMoney(rep.payments.total_sales_ttc)}</span>
                  </div>
                  <div className="flex justify-between text-[10px] pt-0.5 text-black/80">
                    <span>Transactions :</span>
                    <span>{rep.payments.sales_count} vente(s)</span>
                  </div>
                </div>
              )}

              {/* VAT Breakdown from the frozen session tax summary */}
              {(() => {
                const summary = rep.tax_summary;
                if (!summary || summary.rates.length === 0) return null;
                return (
                  <div className="py-2 border-b border-dashed border-black text-xs space-y-0.5">
                    <div className="font-bold text-center pb-0.5 text-[11px]">-- VENTILATION TVA --</div>
                    <div className="flex justify-between">
                      <span>Base Imposable HT :</span>
                      <span className="font-mono">{formatMoney(summary.subtotal_ht)}</span>
                    </div>
                    {summary.rates.map(row => (
                      <div key={row.rate} className="flex justify-between">
                        <span>TVA {row.rate.toFixed(1)}% :</span>
                        <span className="font-mono">{formatMoney(row.amount)}</span>
                      </div>
                    ))}
                    <div className="flex justify-between font-bold pt-0.5 border-t border-dotted border-black">
                      <span>Total TTC :</span>
                      <span className="font-mono">{formatMoney(summary.total_ttc)}</span>
                    </div>
                  </div>
                );
              })()}

              {/* Cash Movements Listing */}
              {rep.movements && rep.movements.length > 0 && (
                <div className="py-2 border-b border-dashed border-black text-xs space-y-0.5">
                  <div className="font-bold text-center pb-0.5 text-[11px]">-- DÉTAIL MOUVEMENTS CAISSE --</div>
                  {rep.movements.map((m, idx) => (
                    <div key={idx} className="flex justify-between text-[10px]">
                      <span>{m.type === 'CASH_IN' ? '[ENTRÉE]' : '[SORTIE]'} {m.reason || 'Mvt'}</span>
                      <span className="font-mono">{m.type === 'CASH_IN' ? '+' : '-'}{formatMoney(m.amount)}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Discrepancy & Blind Count Audit Section */}
              <div className="py-2 border-b-2 border-dashed border-black text-xs space-y-0.5">
                <div className="font-bold text-center pb-0.5 text-[11px]">-- AUDIT DE CLÔTURE --</div>
                <div className="flex justify-between">
                  <span>Espèces attendues :</span>
                  <span className="font-mono font-bold">
                    {isX && rep.blind ? 'Masqué (comptage aveugle)' : formatMoney(rep.expected_cash)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Espèces comptées :</span>
                  <span className="font-mono font-bold">
                    {isX ? 'Provisoire (non clos)' : formatMoney(rep.counted_cash ?? (rep as any).closing_cash_counted ?? 0)}
                  </span>
                </div>
                {!isX && (
                  <div className="flex justify-between font-black pt-1 border-t border-dotted border-black text-xs">
                    <span>ÉCART CONSTATÉ :</span>
                    <span className="font-mono">
                      {formatMoney(rep.variance ?? (rep as any).difference ?? 0)}
                    </span>
                  </div>
                )}
                {!isX && (
                  <div className="text-[10px] text-right italic font-semibold">
                    {(rep.variance ?? (rep as any).difference ?? 0) === 0
                      ? '✓ Caisse parfaitement conforme'
                      : (rep.variance ?? (rep as any).difference ?? 0) > 0
                      ? '▲ Excédent de caisse'
                      : '▼ Déficit de caisse'}
                  </div>
                )}
              </div>

              {/* Warning on Forced Sync Override */}
              {(rep.sync_override || (rep.notes && rep.notes.includes('Clôturer quand même'))) && (
                <div className="py-2 border-b border-dashed border-black text-center font-black text-xs uppercase">
                  * CLÔTURE FORCÉE (SYNCHRO EN ATTENTE) *
                </div>
              )}

              {/* Session Notes */}
              {rep.notes && rep.notes.trim() && (
                <div className="py-1.5 border-b border-dashed border-black text-xs">
                  <span className="font-bold">Observations : </span>{rep.notes.trim()}
                </div>
              )}

              {/* Dual Signature Lines */}
              <div className="py-3 text-xs space-y-4">
                <div className="grid grid-cols-2 gap-2 text-center text-[11px]">
                  <div>
                    <div className="font-bold mb-8">Visa Caissier</div>
                    <div className="border-b border-dotted border-black w-4/5 mx-auto"></div>
                  </div>
                  <div>
                    <div className="font-bold mb-8">Visa Responsable</div>
                    <div className="border-b border-dotted border-black w-4/5 mx-auto"></div>
                  </div>
                </div>
              </div>

              {/* Document Seal & Timestamp */}
              <div className="text-center pt-2 text-[10px] text-black/80 space-y-0.5">
                <div>{APP_NAME} • Logiciel de Caisse NF525</div>
                <div>Document édité le {formatDateTime(new Date().toISOString())}</div>
              </div>
            </div>
          );
        })()}
      </div>
    </div>
  );
};

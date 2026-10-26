import React, { useState, useEffect, useRef } from 'react';
import { X, Lock, Unlock, AlertTriangle, AlertCircle, CheckCircle, Printer } from 'lucide-react';
import type { RegisterSession } from '../../types/index.js';
import { formatMoney, roundMoney } from '../../utils/formatters.js';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { printZReportThermal, printXReportThermal } from '../../services/hardware/zReportPrinter.js';
import type { ZReportSessionData } from '../../services/hardware/escpos.js';
import { heldCartsService } from '../../services/heldCartsService.js';
import { syncManager } from '../../services/syncManager.js';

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

  // Post-close Z-report display and reprint state
  const [closedReportData, setClosedReportData] = useState<ZReportSessionData | null>(null);
  const [printFeedback, setPrintFeedback] = useState<string | null>(null);
  const [isPrintingXReport, setIsPrintingXReport] = useState(false);
  const [xReportFeedback, setXReportFeedback] = useState<string | null>(null);

  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  const loadSessionDetails = (sessionId: string) => {
    fetch(`/api/register/sessions/${sessionId}`)
      .then(res => res.json())
      .then(data => {
        const exp = data.expected_cash ?? data.opening_cash ?? 0;
        setExpectedCash(exp);
        setClosingCountedCash('');
        setVariance(0);
      })
      .catch(() => {
        const sess = openSessions.find(s => s.id === sessionId) || activeSession;
        if (sess) {
          setExpectedCash(sess.opening_cash);
          setClosingCountedCash('');
          setVariance(0);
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
      setPrintFeedback(null);
      setSyncOverrideText('');

      if (mode === 'CLOSE') {
        syncManager.getPendingCount().then(setPendingSyncCount).catch(() => setPendingSyncCount(0));
      }

      // Load registered counters
      fetch('/api/register/counters')
        .then(res => res.json())
        .then((data: any[]) => {
          if (Array.isArray(data) && data.length > 0) {
            setCounters(data);
            if (mode === 'OPEN') {
              const defaultCounter = currentView === 'MOBILE_REGISTER' ? 'Mobile Register' : 'Countertop';
              const exists = data.some(c => c.name === defaultCounter);
              if (exists) {
                setCounterName(defaultCounter);
              } else if (data[0]) {
                setCounterName(data[0].name);
              }
            }
          }
        })
        .catch(err => console.warn('Could not fetch counters:', err));

      if (mode === 'OPEN') {
        const defaultCounter = currentView === 'MOBILE_REGISTER' ? 'Mobile Register' : 'Countertop';
        setCounterName(defaultCounter);
        setOpeningCash(defaultCounter === 'Mobile Register' ? '0.000' : '100.000');
      }

      // Always load all open sessions to provide full visibility and selection
      fetch('/api/register/open-sessions')
        .then(res => res.json())
        .then((sessions: RegisterSession[]) => {
          if (Array.isArray(sessions)) {
            setOpenSessions(sessions);
            if (mode === 'CLOSE') {
              const initialTarget = (activeSession && sessions.some(s => s.id === activeSession.id))
                ? activeSession.id
                : (sessions[0]?.id || '');
              setSelectedSessionToCloseId(initialTarget);
              if (initialTarget) {
                loadSessionDetails(initialTarget);
              }
            }
          }
        })
        .catch(err => console.warn('Could not fetch open sessions list:', err));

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

  if (!isOpen) return null;

  const handleOpenSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const floatVal = parseFloat(openingCash);
    if (isNaN(floatVal) || floatVal < 0) {
      setError('Le fond de caisse initial doit être supérieur ou égal à 0');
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

    if (pendingSyncCount > 0 && syncOverrideText.trim() !== 'Clôturer quand même') {
      setError('Veuillez attendre la synchronisation des données ou taper « Clôturer quand même » pour forcer.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const isForced = pendingSyncCount > 0 && syncOverrideText.trim() === 'Clôturer quand même';
      const overrideNote = isForced ? `[Clôturer quand même - Synchro en attente (${pendingSyncCount} op)]` : '';
      const finalNotes = notes.trim()
        ? (overrideNote ? `${notes.trim()} ${overrideNote}` : notes.trim())
        : overrideNote;

      const res = await fetch('/api/register/close', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          session_id: targetSessionId,
          counted_cash: countedVal,
          closing_cash_counted: countedVal,
          notes: finalNotes
        })
      });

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
        movements: closed.movements || []
      };

      setClosedReportData(zData);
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
      const printRes = await printXReportThermal(xData);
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

  return (
    <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-black/60 backdrop-blur-sm p-2 sm:p-4 overflow-y-auto">
      <div className="my-auto bg-white rounded-2xl shadow-2xl max-w-md w-full max-h-[calc(100dvh-1rem)] flex flex-col overflow-hidden border border-slate-200">
        <div className="shrink-0 bg-slate-900 text-white px-5 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            {closedReportData ? (
              <CheckCircle className="w-5 h-5 text-emerald-400" />
            ) : mode === 'OPEN' ? (
              <Unlock className="w-5 h-5 text-emerald-400" />
            ) : (
              <Lock className="w-5 h-5 text-rose-400" />
            )}
            <h2 className="text-base font-bold">
              {closedReportData
                ? 'Session Clôturée — Rapport Z'
                : mode === 'OPEN'
                ? 'Ouverture de Session de Caisse'
                : 'Clôture de Session & Audit Caisse'}
            </h2>
          </div>
          <button
            onClick={() => {
              onSessionUpdated();
              onClose();
            }}
            aria-label="Fermer"
            className="text-slate-300 hover:text-white min-w-[44px] min-h-[44px] flex items-center justify-center p-2 rounded-lg hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {closedReportData ? (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
              <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 flex items-start gap-3">
                <CheckCircle className="w-5 h-5 text-emerald-600 flex-shrink-0 mt-0.5" />
                <div>
                  <h4 className="text-xs font-bold text-emerald-900">Session de caisse clôturée avec succès</h4>
                  <p className="text-xs text-emerald-700 mt-0.5">
                    {closedReportData.counter_name} — {closedReportData.session_number}
                  </p>
                </div>
              </div>

              {(closedReportData.sync_override || (closedReportData.notes && closedReportData.notes.includes('Clôturer quand même'))) && (
                <div className="bg-amber-50 border border-amber-300 rounded-xl p-3 flex items-start gap-2.5 text-amber-900 text-xs shadow-xs">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold">Avertissement : Clôture forcée avec synchronisation en attente</span>
                    <p className="text-xs text-amber-800 mt-0.5">
                      Cette session a été clôturée avec des opérations en attente de synchronisation (« Clôturer quand même »).
                    </p>
                  </div>
                </div>
              )}

              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-1.5 text-xs">
                <div className="flex justify-between text-slate-600">
                  <span>Fond initial:</span>
                  <span className="font-mono font-bold text-slate-900">{formatMoney(closedReportData.opening_cash)}</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Ventes espèces:</span>
                  <span className="font-mono font-bold text-slate-900">{formatMoney(closedReportData.cash_sales)}</span>
                </div>
                {closedReportData.cash_refunds > 0 && (
                  <div className="flex justify-between text-slate-600">
                    <span>Remboursements espèces:</span>
                    <span className="font-mono font-bold text-rose-700">-{formatMoney(closedReportData.cash_refunds)}</span>
                  </div>
                )}
                {(closedReportData.cash_in > 0 || closedReportData.cash_out > 0) && (
                  <div className="flex justify-between text-slate-600">
                    <span>Mouvements manuels (In / Out):</span>
                    <span className="font-mono font-bold text-slate-900">
                      +{formatMoney(closedReportData.cash_in)} / -{formatMoney(closedReportData.cash_out)}
                    </span>
                  </div>
                )}
                <div className="border-t border-slate-200 pt-1.5 flex justify-between text-slate-600">
                  <span>Espèces attendues:</span>
                  <span className="font-mono font-bold text-slate-900">{formatMoney(closedReportData.expected_cash)}</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Espèces comptées:</span>
                  <span className="font-mono font-bold text-slate-900">{formatMoney(closedReportData.counted_cash)}</span>
                </div>
                <div className="border-t border-slate-200 pt-1.5 flex justify-between font-bold">
                  <span className="text-slate-700">Écart / Variance:</span>
                  <span className={`font-mono ${
                    (closedReportData.variance ?? 0) === 0 ? 'text-emerald-700' : (closedReportData.variance ?? 0) > 0 ? 'text-blue-700' : 'text-rose-700'
                  }`}>
                    {formatMoney(closedReportData.variance)}
                  </span>
                </div>
              </div>

              {printFeedback && (
                <p className="text-xs text-slate-600 bg-slate-100 p-2 rounded-lg font-medium text-center">
                  {printFeedback}
                </p>
              )}
            </div>

            <div className="shrink-0 p-3 sm:p-4 bg-slate-50 border-t border-slate-200 flex gap-3">
              <button
                type="button"
                onClick={async () => {
                  setPrintFeedback('Impression en cours...');
                  const res = await printZReportThermal(closedReportData);
                  if (res.success) {
                    setPrintFeedback('Rapport Z réimprimé avec succès.');
                  } else {
                    setPrintFeedback(res.error || 'Erreur lors de la réimpression');
                  }
                }}
                className="flex-1 min-h-[44px] py-2.5 bg-slate-900 hover:bg-slate-800 text-white font-bold rounded-xl text-xs sm:text-sm inline-flex items-center justify-center gap-2 transition-colors shadow"
              >
                <Printer className="w-4 h-4 text-emerald-400" />
                Réimprimer Rapport Z
              </button>
              <button
                type="button"
                onClick={() => {
                  onSessionUpdated();
                  onClose();
                }}
                className="flex-1 min-h-[44px] py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs sm:text-sm transition-colors"
              >
                Terminer & Fermer
              </button>
            </div>
          </div>
        ) : mode === 'OPEN' ? (
          <form onSubmit={handleOpenSubmit} className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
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
                      className="w-full text-sm font-semibold px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                    >
                      {counters.map(c => (
                        <option key={c.id} value={c.name}>{c.name}</option>
                      ))}
                      {counters.length === 0 && (
                        <>
                          <option value="Countertop">Caisse principale (Comptoir)</option>
                          <option value="Mobile Register">Caisse mobile (Téléphone / PWA)</option>
                        </>
                      )}
                      <option value="__NEW__">+ Ajouter une nouvelle caisse...</option>
                    </select>
                  </div>
                ) : (
                  <div className="flex gap-2 items-center">
                    <input
                      type="text"
                      placeholder="ex. Caisse 2, Caisse rapide..."
                      value={newCounterName}
                      onChange={e => setNewCounterName(e.target.value)}
                      className="flex-1 text-xs font-semibold px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-emerald-500 outline-none"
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
                      className="px-3 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition-colors"
                    >
                      {isSavingCounter ? 'Enregistrement...' : 'Enregistrer'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsAddingCounter(false)}
                      className="px-2.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold transition-colors"
                    >
                      Annuler
                    </button>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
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
                  className="w-full text-pos-input font-bold font-mono px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                />
                <span className="text-xs text-slate-600 mt-1 block">
                  Montant de départ dans le tiroir-caisse
                </span>
              </div>

              {error && (
                <p className="text-xs text-rose-600 font-semibold bg-rose-50 border border-rose-200 p-2 rounded-lg">
                  {error}
                </p>
              )}
            </div>

            <div className="shrink-0 p-3 sm:p-4 bg-slate-50 border-t border-slate-200 flex gap-3">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 min-h-[44px] py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-sm transition-colors"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 min-h-[44px] py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-xl text-sm shadow transition-colors"
              >
                {submitting ? 'Ouverture...' : 'Ouvrir la session'}
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleCloseSubmit} className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
              {heldCartsService.getHeldCartCount() > 0 && (
                <div className="bg-amber-50 border border-amber-300 rounded-xl p-3 flex items-start gap-2.5 text-amber-900 text-xs shadow-xs">
                  <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold">Attention : {heldCartsService.getHeldCartCount()} panier(s) en attente non finalisé(s)</span>
                    <p className="text-xs text-amber-800 mt-0.5">
                      Il reste des paniers en attente. Veuillez les reprendre ou les supprimer avant de clôturer la caisse.
                    </p>
                  </div>
                </div>
              )}
              {openSessions.length > 1 && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Session de caisse à clôturer *
                  </label>
                  <select
                    value={selectedSessionToCloseId}
                    onChange={e => setSelectedSessionToCloseId(e.target.value)}
                    className="w-full text-xs font-bold px-3 py-2 border border-slate-300 rounded-xl bg-slate-50 focus:ring-2 focus:ring-rose-500 focus:outline-none"
                  >
                    {openSessions.map(s => (
                      <option key={s.id} value={s.id}>
                        {s.counter_name} — {s.session_number} (Fond: {formatMoney(s.opening_cash)})
                      </option>
                    ))}
                  </select>
                  {onSelectSession && (
                    <button
                      type="button"
                      onClick={() => {
                        const chosen = openSessions.find(s => s.id === selectedSessionToCloseId);
                        if (chosen) {
                          onSelectSession(chosen);
                          onClose();
                        }
                      }}
                      className="text-xs text-emerald-700 hover:text-emerald-900 font-bold mt-1.5 inline-block"
                    >
                      → Basculer sur cette caisse (Travailler avec {openSessions.find(s => s.id === selectedSessionToCloseId)?.counter_name})
                    </button>
                  )}
                </div>
              )}

              {/* Summary Box (Blind cash count: opening cash only, expected cash hidden until closed) */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2 text-xs">
                <div className="flex justify-between items-center text-slate-600">
                  <span>Session:</span>
                  <span className="font-bold text-slate-900 font-mono">
                    {(openSessions.find(s => s.id === selectedSessionToCloseId) || activeSession)?.session_number} (
                    {(openSessions.find(s => s.id === selectedSessionToCloseId) || activeSession)?.counter_name})
                  </span>
                </div>
                <div className="flex justify-between items-center text-slate-600">
                  <span>Fond de caisse initial :</span>
                  <span className="font-bold text-slate-900 font-mono">
                    {formatMoney((openSessions.find(s => s.id === selectedSessionToCloseId) || activeSession)?.opening_cash)}
                  </span>
                </div>
                <div className="pt-2 border-t border-slate-200 flex items-center justify-between">
                  <span className="text-slate-600">Situation provisoire :</span>
                  <button
                    type="button"
                    onClick={handlePrintXReport}
                    disabled={isPrintingXReport}
                    className="flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] bg-sky-50 hover:bg-sky-100 text-sky-800 font-bold border border-sky-200 rounded-lg transition-colors"
                    title="Imprimer un rapport X de situation intermédiaire sans clôturer la caisse"
                  >
                    <Printer className={`w-3.5 h-3.5 ${isPrintingXReport ? 'animate-spin' : ''}`} />
                    <span>{isPrintingXReport ? 'Impression...' : 'Imprimer Rapport X'}</span>
                  </button>
                </div>
                {xReportFeedback && (
                  <p className="text-xs text-sky-700 bg-sky-100/60 p-1.5 rounded font-semibold text-center">
                    {xReportFeedback}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Espèces réelles comptées (DT) *
                </label>
                <input
                  type="number"
                  step="0.001"
                  min="0"
                  required
                  autoFocus
                  value={closingCountedCash}
                  onChange={e => setClosingCountedCash(e.target.value)}
                  placeholder="0.000"
                  className="w-full text-pos-input font-bold font-mono px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                />
              </div>

              {pendingSyncCount > 0 && (
                <div className="bg-amber-50 border border-amber-300 rounded-xl p-3 text-amber-900 text-xs space-y-2">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold">Synchronisation en attente ({pendingSyncCount} opération(s))</p>
                      <p className="text-amber-800 mt-0.5">
                        Des opérations sont en attente de synchronisation. Veuillez attendre la synchronisation avant de clôturer pour que les totaux soient exacts.
                      </p>
                    </div>
                  </div>
                  <div className="pt-2 border-t border-amber-200">
                    <label className="block text-xs font-semibold text-amber-950 mb-1">
                      Pour forcer la clôture sans synchroniser, tapez exactement « Clôturer quand même » :
                    </label>
                    <input
                      type="text"
                      value={syncOverrideText}
                      onChange={e => setSyncOverrideText(e.target.value)}
                      placeholder="Clôturer quand même"
                      className="w-full text-xs font-medium px-2.5 py-1.5 border border-amber-300 rounded-lg bg-white focus:ring-2 focus:ring-amber-500 focus:outline-none"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Notes de clôture / Remarques d'audit
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={e => setNotes(e.target.value)}
                  placeholder="ex. Fin de service, caisse équilibrée"
                  className="w-full text-sm px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                />
              </div>

              {error && (
                <p className="text-xs text-rose-600 font-semibold bg-rose-50 border border-rose-200 p-2 rounded-lg">
                  {error}
                </p>
              )}
            </div>

            <div className="shrink-0 p-3 sm:p-4 bg-slate-50 border-t border-slate-200 flex gap-3">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 min-h-[44px] py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-sm transition-colors"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={submitting || (pendingSyncCount > 0 && syncOverrideText.trim() !== 'Clôturer quand même') || !closingCountedCash.trim()}
                className="flex-1 min-h-[44px] py-2.5 bg-rose-700 hover:bg-rose-800 disabled:opacity-50 text-white font-bold rounded-xl text-sm shadow transition-colors"
              >
                {submitting ? 'Clôture...' : 'Clôturer la session'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};

import React, { useState, useEffect, useCallback } from 'react';
import { Settings, Printer, Eye, X, Plus, Trash2 } from 'lucide-react';
import type { RegisterSession } from '../../../types/index.js';
import { formatMoney, formatDateTime } from '../../../utils/formatters.js';
import { printZReportThermal } from '../../../services/hardware/zReportPrinter.js';
import type { ZReportSessionData } from '../../../services/hardware/escpos.js';
import { useConfirmDelete } from '../../../hooks/useConfirmDelete.js';

interface CounterRow {
  id: string;
  name: string;
  is_active: number;
  created_at: string;
}

export const SessionsTab: React.FC = () => {
  const { confirmDelete, confirmDeleteModal } = useConfirmDelete();
  const [sessions, setSessions] = useState<RegisterSession[]>([]);
  const [selectedSessionDetail, setSelectedSessionDetail] = useState<any | null>(null);
  const [isSessionDetailOpen, setIsSessionDetailOpen] = useState(false);
  const [loadingSessionDetail, setLoadingSessionDetail] = useState(false);
  const [counters, setCounters] = useState<CounterRow[]>([]);
  const [isCountersModalOpen, setIsCountersModalOpen] = useState(false);
  const [newCounterName, setNewCounterName] = useState('');
  const [counterError, setCounterError] = useState<string | null>(null);

  const loadSessions = useCallback(async () => {
    try {
      const res = await fetch('/api/register/sessions');
      if (res.ok) setSessions(await res.json());
    } catch (err) {
      console.warn('Failed to load register sessions:', err);
    }
  }, []);

  const loadCounters = useCallback(async () => {
    try {
      const res = await fetch('/api/register/counters?active=all');
      if (res.ok) setCounters(await res.json());
    } catch (err) {
      console.warn('Failed to load counters:', err);
    }
  }, []);

  useEffect(() => {
    loadSessions();
    loadCounters();
  }, [loadSessions, loadCounters]);

  const handleOpenSessionDetail = async (session: RegisterSession) => {
    setLoadingSessionDetail(true);
    setIsSessionDetailOpen(true);
    setSelectedSessionDetail(null);
    try {
      const res = await fetch(`/api/register/sessions/${session.id}`);
      if (res.ok) setSelectedSessionDetail(await res.json());
    } catch (err) {
      console.warn('Failed to load session detail:', err);
    } finally {
      setLoadingSessionDetail(false);
    }
  };

  const handlePrintZReport = async (session: any) => {
    if (!session || !session.id) return;
    try {
      const res = await fetch(`/api/register/sessions/${session.id}`);
      if (res.ok) {
        const data = await res.json();
        const zData: ZReportSessionData = {
          session_number: data.session?.session_number || data.session_number,
          counter_name: data.session?.counter_name || data.counter_name,
          opened_at: data.session?.opened_at || data.opened_at,
          closed_at: data.session?.closed_at || data.closed_at,
          opening_cash: data.live_cash_breakdown?.opening_cash ?? data.session?.opening_cash ?? data.opening_cash ?? 0,
          cash_sales: data.live_cash_breakdown?.cash_sales ?? data.cash_sales ?? 0,
          cash_refunds: data.live_cash_breakdown?.cash_refunds ?? data.cash_refunds ?? 0,
          net_sales_cash: data.live_cash_breakdown?.net_sales_cash,
          cash_in: data.live_cash_breakdown?.cash_in ?? data.cash_in ?? 0,
          cash_out: data.live_cash_breakdown?.cash_out ?? data.cash_out ?? 0,
          expected_cash: data.live_cash_breakdown?.expected_cash ?? data.session?.expected_cash ?? data.expected_cash ?? 0,
          closing_cash_counted: data.session?.closing_cash_counted ?? data.closing_cash_counted ?? data.session?.counted_cash ?? data.counted_cash,
          counted_cash: data.session?.closing_cash_counted ?? data.closing_cash_counted ?? data.session?.counted_cash ?? data.counted_cash,
          variance: data.session?.variance ?? data.variance ?? data.session?.difference ?? data.difference,
          difference: data.session?.variance ?? data.variance ?? data.session?.difference ?? data.difference,
          tax_summary: data.tax_summary,
          payments: data.payments,
          movements: data.movements || []
        };
        await printZReportThermal(zData);
      }
    } catch (err) {
      console.warn('Failed to print Z-report:', err);
    }
  };

  const handleDeleteCounter = (counter: CounterRow) => {
    confirmDelete({
      title: 'Supprimer / Désactiver la Caisse',
      itemName: counter.name,
      message: `Êtes-vous sûr de vouloir retirer la caisse "${counter.name}" ? Si elle possède un historique de sessions, elle sera désactivée pour préserver les tickets.`,
      onConfirm: async () => {
        const res = await fetch(`/api/register/counters/${counter.id}`, { method: 'DELETE' });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Échec de la suppression de la caisse');
        }
        await loadCounters();
      }
    });
  };

  const handleCreateCounter = async (e: React.FormEvent) => {
    e.preventDefault();
    setCounterError(null);
    const clean = newCounterName.trim();
    if (!clean) return;
    try {
      const res = await fetch('/api/register/counters', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: clean })
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setCounterError(data.error || "Échec de l'ajout de la caisse");
        return;
      }
      setNewCounterName('');
      await loadCounters();
    } catch (err: any) {
      setCounterError(err.message || 'Erreur lors de la création de la caisse');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex justify-between items-center">
        <div>
          <h2 className="text-lg font-black text-on-surface">Historique des Clôtures de Caisse</h2>
          <p className="text-xs text-on-surface-variant">Suivi des fonds de caisse, ventes espèces, écarts et tickets</p>
        </div>
        <button
          type="button"
          onClick={() => {
            loadCounters();
            setIsCountersModalOpen(true);
          }}
          className="px-3.5 py-2 bg-surface-inverse hover:bg-surface-inverse/90 text-on-surface-inverse font-bold rounded-xl text-xs flex items-center gap-1.5 transition-colors shadow-sm"
        >
          <Settings className="w-3.5 h-3.5" />
          <span>Gérer les Caisses ({counters.filter(c => c.is_active).length} Actives)</span>
        </button>
      </div>
      <div className="bg-surface-container rounded-2xl shadow-sm border border-surface-container-highest/60 overflow-hidden flex flex-col max-h-[calc(100vh-280px)]">
        <div className="overflow-x-auto overflow-y-auto flex-1">
          <table className="w-full text-left text-pos-body border-collapse min-w-[850px]">
          <thead className="sticky top-0 bg-surface-container-high z-10 shadow-xs">
            <tr className="bg-surface-container-high border-b border-surface-container-highest/60 font-bold text-on-surface-variant uppercase text-pos-caption">
              <th className="py-2.5 px-3">N° Session</th>
              <th className="py-2.5 px-3">Caisse</th>
              <th className="py-2.5 px-3">Ouverture</th>
              <th className="py-2.5 px-3">Clôture</th>
              <th className="py-2.5 px-3 text-center">Nbre Ventes</th>
              <th className="py-2.5 px-3 text-right">Total Ventes</th>
              <th className="py-2.5 px-3 text-right">Fond Initial</th>
              <th className="py-2.5 px-3 text-right">Espèces Comptées</th>
              <th className="py-2.5 px-3 text-right">Écart</th>
              <th className="py-2.5 px-3 text-center">Statut</th>
              <th className="py-2.5 px-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-surface-container-highest/40">
            {sessions.map(s => (
              <tr key={s.id} className="hover:bg-surface-container-high/40 transition-colors">
                <td className="py-2 px-3 font-mono font-bold text-on-surface">{s.session_number}</td>
                <td className="py-2 px-3 text-on-surface-variant">{s.counter_name}</td>
                <td className="py-2 px-3 text-on-surface-variant font-mono text-pos-badge">{formatDateTime(s.opened_at)}</td>
                <td className="py-2 px-3 text-on-surface-variant font-mono text-pos-badge">{formatDateTime(s.closed_at) || 'En cours'}</td>
                <td className="py-2 px-3 text-center font-mono font-bold text-on-surface tabular-nums">{(s as any).sale_count ?? 0}</td>
                <td className="py-2 px-3 text-right font-mono font-bold text-on-surface tabular-nums">{formatMoney((s as any).sales_total ?? 0)}</td>
                <td className="py-2 px-3 text-right font-mono tabular-nums text-on-surface-variant">{formatMoney(s.opening_cash)}</td>
                <td className="py-2 px-3 text-right font-mono tabular-nums text-on-surface-variant">{formatMoney(s.closing_cash_counted)}</td>
                <td className="py-2 px-3 text-right font-mono font-bold tabular-nums">
                  {s.variance !== null && s.variance !== undefined ? (
                    <span className={s.variance === 0 ? 'text-success' : s.variance > 0 ? 'text-info' : 'text-error'}>
                      {formatMoney(s.variance)}
                    </span>
                  ) : '—'}
                </td>
                <td className="py-2 px-3 text-center">
                  <span className={`px-2 py-0.5 rounded text-pos-badge font-bold ${
                    s.status === 'OPEN' ? 'bg-success/20 text-success' : 'bg-surface-container-highest text-on-surface-variant'
                  }`}>
                    {s.status}
                  </span>
                </td>
                <td className="py-2 px-3 text-right">
                  <div className="flex items-center justify-end gap-1.5">
                    {s.status === 'CLOSED' && (
                      <button
                        onClick={() => handlePrintZReport(s)}
                        className="px-2.5 py-1 bg-surface-container-high hover:bg-surface-container-highest text-on-surface font-bold rounded-lg text-pos-badge inline-flex items-center gap-1 transition-colors border border-surface-container-highest/60"
                        title="Imprimer / Réimprimer Rapport Z"
                      >
                        <Printer className="w-3.5 h-3.5 text-on-surface-variant" />
                        Rapport Z
                      </button>
                    )}
                    <button
                      onClick={() => handleOpenSessionDetail(s)}
                      className="px-2.5 py-1 bg-surface-container-high hover:bg-surface-container-highest text-on-surface font-bold rounded-lg text-pos-badge inline-flex items-center gap-1 transition-colors border border-surface-container-highest/60"
                    >
                      <Eye className="w-3.5 h-3.5 text-on-surface-variant" />
                      Détails
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {sessions.length === 0 && (
              <tr>
                <td colSpan={11} className="p-8 text-center text-on-surface-variant">
                  Aucune session de caisse enregistrée pour le moment.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        </div>
      </div>

      {/* Session Drill-down Modal */}
      {isSessionDetailOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4">
          <div className="bg-surface-container rounded-2xl shadow-2xl max-w-3xl w-full max-h-[calc(100dvh-1rem)] sm:max-h-[85vh] overflow-hidden flex flex-col border border-surface-container-highest/60">
            <div className="p-3 sm:p-4 border-b border-surface-container-highest/60 bg-surface-container-high flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-sm font-black text-on-surface">
                  Détail de la Session : {selectedSessionDetail?.session?.session_number || selectedSessionDetail?.session_number || 'Chargement...'}
                </h3>
                <p className="text-pos-badge text-on-surface-variant">
                  {selectedSessionDetail?.session?.counter_name || selectedSessionDetail?.counter_name} • Ouverte le : {formatDateTime(selectedSessionDetail?.session?.opened_at || selectedSessionDetail?.opened_at)}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {(selectedSessionDetail?.session?.status ?? selectedSessionDetail?.status) === 'CLOSED' && (
                  <button
                    onClick={() => handlePrintZReport(selectedSessionDetail?.session || selectedSessionDetail)}
                    className="px-2.5 py-1.5 bg-surface-container-highest hover:bg-surface-container text-on-surface rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors border border-surface-container-highest/60"
                  >
                    <Printer className="w-3.5 h-3.5 text-success" />
                    Réimprimer Rapport Z
                  </button>
                )}
                <button
                  onClick={() => setIsSessionDetailOpen(false)}
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg hover:bg-surface-container-highest text-on-surface-variant hover:text-on-surface transition-colors"
                  aria-label="Fermer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-3 sm:p-5 overflow-y-auto min-h-0 flex-1 space-y-4">
              {loadingSessionDetail ? (
                <div className="text-center py-12 text-on-surface-variant text-xs">Chargement des données de session...</div>
              ) : selectedSessionDetail ? (
                <>
                  {/* Live Cash Breakdown Cards */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div className="bg-surface-container-high p-3 rounded-xl border border-surface-container-highest/60">
                      <span className="text-on-surface-variant text-pos-badge uppercase font-bold block">Fond Initial</span>
                      <span className="font-mono font-bold text-on-surface text-sm tabular-nums">
                        {formatMoney(selectedSessionDetail?.session?.opening_cash ?? selectedSessionDetail?.opening_cash ?? 0)}
                      </span>
                    </div>
                    <div className="bg-success/20 p-3 rounded-xl border border-success/30">
                      <span className="text-success text-pos-badge uppercase font-bold block">Encaissements Espèces</span>
                      <span className="font-mono font-bold text-success text-sm tabular-nums">
                        {formatMoney(selectedSessionDetail?.live_cash_breakdown?.cash_sales ?? selectedSessionDetail?.cash_sales ?? 0)}
                      </span>
                    </div>
                    <div className="bg-info/20 p-3 rounded-xl border border-info/30">
                      <span className="text-info text-pos-badge uppercase font-bold block">Espèces Attendues</span>
                      <span className="font-mono font-bold text-info text-sm tabular-nums">
                        {selectedSessionDetail?.session?.status === 'CLOSED'
                          ? formatMoney(selectedSessionDetail?.session?.expected_cash ?? selectedSessionDetail?.expected_cash ?? 0)
                          : '—'}
                      </span>
                    </div>
                    <div className="bg-surface-container-high p-3 rounded-xl border border-surface-container-highest/60">
                      <span className="text-on-surface-variant text-pos-badge uppercase font-bold block">Compté / Écart</span>
                      <span className="font-mono font-bold text-on-surface text-sm tabular-nums">
                        {(selectedSessionDetail?.session?.closing_cash_counted !== null && selectedSessionDetail?.session?.closing_cash_counted !== undefined)
                          ? `${formatMoney(selectedSessionDetail.session.closing_cash_counted)} (${formatMoney(selectedSessionDetail.session.variance || 0)})`
                          : (selectedSessionDetail?.closing_cash_counted !== null && selectedSessionDetail?.closing_cash_counted !== undefined)
                          ? `${formatMoney(selectedSessionDetail.closing_cash_counted)} (${formatMoney(selectedSessionDetail.variance || 0)})`
                          : 'Session en cours'}
                      </span>
                    </div>
                  </div>

                  {/* Sales List Table */}
                  <div className="bg-surface-container rounded-xl border border-surface-container-highest/60 overflow-hidden">
                    <div className="px-4 py-2.5 bg-surface-container-high border-b border-surface-container-highest/60 font-bold text-xs text-on-surface-variant uppercase tracking-wide">
                      Tickets de Vente de la Session ({selectedSessionDetail.sales?.length || 0})
                    </div>
                    <div className="max-h-56 overflow-y-auto overflow-x-auto">
                      <table className="w-full text-left text-pos-body border-collapse min-w-[550px]">
                        <thead className="sticky top-0 bg-surface-container-high z-10 shadow-xs">
                          <tr className="bg-surface-container-high text-on-surface-variant font-bold text-pos-caption uppercase border-b border-surface-container-highest/60">
                            <th className="py-2.5 px-3">N° Ticket</th>
                            <th className="py-2.5 px-3">Heure</th>
                            <th className="py-2.5 px-3">Client</th>
                            <th className="py-2.5 px-3 text-right">Total TTC</th>
                            <th className="py-2.5 px-3 text-right">Espèces Payées</th>
                            <th className="py-2.5 px-3 text-center">Statut</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-surface-container-highest/40">
                          {selectedSessionDetail.sales?.map((sale: any) => (
                            <tr key={sale.id} className="hover:bg-surface-container-high/40 transition-colors">
                              <td className="py-2 px-3 font-mono font-bold text-on-surface">{sale.receipt_number}</td>
                              <td className="py-2 px-3 text-on-surface-variant font-mono text-pos-badge">{formatDateTime(sale.date)}</td>
                              <td className="py-2 px-3 text-on-surface">{sale.customer_name || 'Client Comptoir'}</td>
                              <td className="py-2 px-3 text-right font-mono font-bold text-on-surface tabular-nums">{formatMoney(sale.total_ttc)}</td>
                              <td className="py-2 px-3 text-right font-mono text-success font-bold tabular-nums">{formatMoney(sale.cash_paid)}</td>
                              <td className="py-2 px-3 text-center">
                                <span className={`px-1.5 py-0.5 rounded text-pos-badge font-bold ${
                                  sale.status === 'COMPLETED' ? 'bg-success/20 text-success' : 'bg-warning/20 text-warning'
                                }`}>
                                  {sale.status}
                                </span>
                              </td>
                            </tr>
                          ))}
                          {(!selectedSessionDetail.sales || selectedSessionDetail.sales.length === 0) && (
                            <tr>
                              <td colSpan={6} className="p-4 text-center text-on-surface-variant text-xs">
                                Aucune vente enregistrée durant cette session.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Cash Movements Table */}
                  {selectedSessionDetail.movements && selectedSessionDetail.movements.length > 0 && (
                    <div className="bg-surface-container rounded-xl border border-surface-container-highest/60 overflow-hidden">
                      <div className="px-4 py-2 bg-surface-container-high border-b border-surface-container-highest/60 font-bold text-xs text-on-surface-variant uppercase tracking-wide">
                        Mouvements d'Espèces ({selectedSessionDetail.movements.length})
                      </div>
                      <div className="overflow-x-auto max-h-56 overflow-y-auto">
                        <table className="w-full text-left text-pos-body border-collapse min-w-[400px]">
                          <thead className="sticky top-0 bg-surface-container-high z-10 shadow-xs">
                            <tr className="bg-surface-container-high text-on-surface-variant font-bold text-pos-caption uppercase border-b border-surface-container-highest/60">
                              <th className="py-2.5 px-3">Type</th>
                              <th className="py-2.5 px-3 text-right">Montant</th>
                              <th className="py-2.5 px-3">Motif</th>
                              <th className="py-2.5 px-3">Date & Heure</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-surface-container-highest/40">
                            {selectedSessionDetail.movements.map((m: any) => (
                              <tr key={m.id} className="hover:bg-surface-container-high/40 transition-colors">
                                <td className="py-2 px-3 font-bold">
                                  <span className={`px-1.5 py-0.5 rounded text-pos-badge ${
                                    m.type === 'CASH_IN' ? 'bg-success/20 text-success' : 'bg-error/20 text-error'
                                  }`}>
                                    {m.type}
                                  </span>
                                </td>
                                <td className="py-2 px-3 text-right font-mono font-bold tabular-nums text-on-surface">{formatMoney(m.amount)}</td>
                                <td className="py-2 px-3 text-on-surface-variant">{m.reason}</td>
                                <td className="py-2 px-3 text-on-surface-variant font-mono text-pos-badge">{formatDateTime(m.created_at || m.date)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </>
              ) : null}
            </div>
          </div>
        </div>
      )}

      {/* Counters Management Modal */}
      {isCountersModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4">
          <div className="bg-surface-container rounded-2xl shadow-2xl max-w-lg w-full max-h-[calc(100dvh-1rem)] sm:max-h-[85vh] overflow-hidden flex flex-col border border-surface-container-highest/60 animate-in fade-in zoom-in-95 duration-150">
            <div className="p-3 sm:p-4 border-b border-surface-container-highest/60 bg-surface-container-high flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-surface-container-highest text-on-surface flex items-center justify-center">
                  <Settings className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-on-surface">Gestion des Caisses & Terminaux</h3>
                  <p className="text-pos-badge text-on-surface-variant">Configuration des postes d'encaissement et caisses physiques</p>
                </div>
              </div>
              <button
                onClick={() => setIsCountersModalOpen(false)}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg hover:bg-surface-container-highest text-on-surface-variant hover:text-on-surface transition-colors"
                aria-label="Fermer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 sm:p-5 space-y-4 overflow-y-auto min-h-0 flex-1">
              {/* Add Counter Form */}
              <form onSubmit={handleCreateCounter} className="flex gap-2">
                <input
                  type="text"
                  placeholder="Nom de la nouvelle caisse (ex. Caisse 2, Caisse Mobile)..."
                  value={newCounterName}
                  onChange={e => setNewCounterName(e.target.value)}
                  className="flex-1 text-xs font-semibold px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface placeholder:text-on-surface-variant/60 rounded-xl focus:ring-2 focus:ring-primary outline-none"
                />
                <button
                  type="submit"
                  className="px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-xl text-xs flex items-center gap-1 shadow-sm transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Ajouter</span>
                </button>
              </form>
              {counterError && (
                <p className="text-xs text-error font-semibold">{counterError}</p>
              )}

              {/* Counters Table */}
              <div className="border border-surface-container-highest/60 rounded-xl overflow-hidden max-h-60 overflow-y-auto">
                <table className="w-full text-left border-collapse text-pos-body">
                  <thead className="sticky top-0 bg-surface-container-high z-10 shadow-xs">
                    <tr className="bg-surface-container-high border-b border-surface-container-highest/60 font-bold text-on-surface-variant uppercase text-pos-caption">
                      <th className="py-2.5 px-3">Nom de la Caisse</th>
                      <th className="py-2.5 px-3 text-center">Statut</th>
                      <th className="py-2.5 px-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-container-highest/40">
                    {counters.map(c => (
                      <tr key={c.id} className="hover:bg-surface-container-high/40 transition-colors">
                        <td className="py-2 px-3 font-bold text-on-surface">{c.name}</td>
                        <td className="py-2 px-3 text-center">
                          <span className={`px-2 py-0.5 rounded text-pos-badge font-bold ${
                            c.is_active ? 'bg-success/20 text-success' : 'bg-surface-container-highest text-on-surface-variant'
                          }`}>
                            {c.is_active ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right">
                          {c.is_active ? (
                            <button
                              type="button"
                              onClick={() => handleDeleteCounter(c)}
                              className="p-1 hover:bg-error/10 text-on-surface-variant hover:text-error rounded-lg transition-colors"
                              title="Désactiver / Supprimer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          ) : (
                            <span className="text-pos-badge text-on-surface-variant italic">Désactivée</span>
                          )}
                        </td>
                      </tr>
                    ))}
                    {counters.length === 0 && (
                      <tr>
                        <td colSpan={3} className="p-4 text-center text-on-surface-variant">
                          Aucune caisse configurée.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="p-3 bg-surface-container-high border-t border-surface-container-highest/60 flex justify-end shrink-0">
              <button
                type="button"
                onClick={() => setIsCountersModalOpen(false)}
                className="px-4 py-2 bg-surface-container border border-surface-container-highest/60 text-on-surface font-bold rounded-xl text-xs hover:bg-surface-container-highest transition-colors min-h-[44px]"
              >
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}
      {confirmDeleteModal}
    </div>
  );
};

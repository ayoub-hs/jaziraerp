import React, { useState, useEffect } from 'react';
import { 
  Users, 
  Plus, 
  KeyRound, 
  CheckCircle2, 
  AlertCircle, 
  Calendar, 
  TrendingUp, 
  Banknote, 
  CreditCard, 
  Landmark, 
  FileText,
  X,
  Edit2,
  Clock,
  BarChart3
} from 'lucide-react';
import type { Cashier } from '../../types/index.js';
import { formatMoney, formatDate, formatDateTime } from '../../utils/formatters.js';
import { DateInput } from '../shared/DateInput.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';
import { paymentMethodDisplayLabel } from '../../../shared/paymentMethods.js';

export const CashiersView: React.FC = () => {
  const [cashiers, setCashiers] = useState<Cashier[]>([]);
  const [auditBreakdown, setAuditBreakdown] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Date filter
  const [startDate, setStartDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 7);
    return d.toISOString().split('T')[0];
  });
  const [endDate, setEndDate] = useState(() => new Date().toISOString().split('T')[0]);

  // Modals
  const [isModalOpen, setIsModalOpen] = useState(false);
  useDialogA11y<HTMLDivElement>(isModalOpen, () => setIsModalOpen(false), '[data-dialog="cashier-form"]');
  const [editingCashier, setEditingCashier] = useState<Cashier | null>(null);
  const [formName, setFormName] = useState('');
  const [formPin, setFormPin] = useState('');
  const [formMasterPassword, setFormMasterPassword] = useState('');
  const [formRole, setFormRole] = useState<'CASHIER' | 'MANAGER' | 'ADMIN'>('CASHIER');
  const [formActive, setFormActive] = useState(true);
  const [formShiftStart, setFormShiftStart] = useState('');
  const [formShiftEnd, setFormShiftEnd] = useState('');
  const [formAutoShift, setFormAutoShift] = useState(false);

  // History modal state
  const [historyCashier, setHistoryCashier] = useState<Cashier | null>(null);
  useDialogA11y<HTMLDivElement>(Boolean(historyCashier), () => setHistoryCashier(null), '[data-dialog="cashier-history"]');
  const [historyData, setHistoryData] = useState<any | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyTab, setHistoryTab] = useState<'SESSIONS' | 'SALES'>('SESSIONS');

  const loadData = () => {
    setLoading(true);
    fetch('/api/cashiers')
      .then(res => res.json())
      .then(data => {
        if (Array.isArray(data)) setCashiers(data);
      })
      .catch(console.warn);

    fetch(`/api/cashiers/audit/sales-breakdown?start_date=${startDate}&end_date=${endDate}`)
      .then(res => res.json())
      .then(data => {
        if (Array.isArray(data)) setAuditBreakdown(data);
      })
      .catch(console.warn)
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadData();
  }, [startDate, endDate]);

  const showFeedback = (msg: string) => {
    setFeedback(msg);
    setTimeout(() => setFeedback(null), 3500);
  };

  const handleOpenCreate = () => {
    setEditingCashier(null);
    setFormName('');
    setFormPin('');
    setFormMasterPassword('');
    setFormRole('CASHIER');
    setFormActive(true);
    setFormShiftStart('');
    setFormShiftEnd('');
    setFormAutoShift(false);
    setIsModalOpen(true);
  };

  const handleOpenEdit = (c: Cashier) => {
    setEditingCashier(c);
    setFormName(c.name);
    setFormPin(''); // Keep blank unless changing
    setFormMasterPassword('');
    setFormRole(c.role);
    setFormActive(c.active !== 0);
    setFormShiftStart(c.shift_start_time || '');
    setFormShiftEnd(c.shift_end_time || '');
    setFormAutoShift(!!c.auto_shift);
    setIsModalOpen(true);
  };

  const handleOpenHistory = async (c: Cashier) => {
    setHistoryCashier(c);
    setLoadingHistory(true);
    setHistoryData(null);
    try {
      const res = await fetch(`/api/cashiers/${c.id}/history`);
      if (res.ok) {
        const data = await res.json();
        setHistoryData(data);
      }
    } catch (err) {
      console.warn(err);
    } finally {
      setLoadingHistory(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim()) return;

    try {
      if (editingCashier) {
        const body: any = {
          name: formName.trim(),
          role: formRole,
          active: formActive ? 1 : 0,
          shift_start_time: formShiftStart.trim() || null,
          shift_end_time: formShiftEnd.trim() || null,
          auto_shift: formAutoShift ? 1 : 0
        };
        if (formPin.trim()) {
          body.pin = formPin.trim();
          if (formMasterPassword.trim()) body.master_password = formMasterPassword.trim();
        }

        const res = await fetch(`/api/cashiers/${editingCashier.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Échec mise à jour');
        }
        showFeedback('Profil caissier mis à jour.');
      } else {
        if (!formPin.trim() || formPin.length < 4) {
          throw new Error('Le code PIN doit comporter au moins 4 chiffres.');
        }
        const res = await fetch('/api/cashiers', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: formName.trim(),
            pin: formPin.trim(),
            role: formRole,
            shift_start_time: formShiftStart.trim() || null,
            shift_end_time: formShiftEnd.trim() || null,
            auto_shift: formAutoShift ? 1 : 0
          })
        });
        if (!res.ok) throw new Error('Échec création caissier');
        showFeedback('Nouveau caissier créé.');
      }

      setIsModalOpen(false);
      loadData();
    } catch (err: any) {
      showFeedback(err.message);
    }
  };

  return (
    <div className="flex-1 flex flex-col p-4 sm:p-6 space-y-5 bg-surface overflow-y-auto">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-on-surface flex items-center gap-2">
            <Users className="w-6 h-6 text-success" />
            <span>Gestion des Caissiers & Audit des Ventes</span>
          </h1>
          <p className="text-xs sm:text-sm text-on-surface-variant mt-0.5">
            Profils avec code PIN individuel, bascule rapide sans fermer la session et ventilation des encaissements par caissier.
          </p>
        </div>

        <button
          type="button"
          onClick={handleOpenCreate}
          className="min-h-[44px] flex items-center gap-1.5 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-all shadow-md self-start sm:self-auto cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Nouveau Caissier</span>
        </button>
      </div>

      {feedback && (
        <div className="p-3 bg-success/40 border border-success/40 text-success text-xs font-bold rounded-xl flex items-center gap-2 shadow-xs">
          <CheckCircle2 className="w-4 h-4 text-success shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {/* Cashier Profiles Card Grid */}
      <div className="space-y-3">
        <h2 className="text-sm font-bold text-on-surface-variant uppercase tracking-wide">
          Profils Caissiers Actifs
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {cashiers.map(c => (
            <div
              key={c.id}
              className={`p-4 bg-surface-container rounded-2xl border transition-all shadow-xs flex flex-col justify-between gap-3 ${
                c.active ? 'border-surface-container-highest/60' : 'border-surface-container-highest/40 opacity-60 bg-surface-container-high'
              }`}
            >
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-on-surface text-sm">{c.name}</span>
                    <span className={`px-2 py-0.5 rounded-full text-pos-badge font-bold ${
                      c.active ? 'bg-success/20 text-success border border-success/30' : 'bg-surface-container-highest text-on-surface-variant'
                    }`}>
                      {c.active ? 'Actif' : 'Inactif'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleOpenEdit(c)}
                    className="min-w-[40px] min-h-[40px] flex items-center justify-center p-2 bg-surface-container-high hover:bg-surface-container-highest text-on-surface border border-surface-container-highest/60 rounded-xl transition-colors cursor-pointer"
                    title="Modifier profil ou réinitialiser le PIN"
                  >
                    <Edit2 className="w-4 h-4" />
                  </button>
                </div>
                <div className="text-xs text-on-surface-variant font-semibold">
                  Rôle : <span className="text-on-surface">{c.role}</span>
                </div>
                <div className="flex items-center gap-2 pt-1 text-[11px] text-on-surface-variant font-medium">
                  {c.shift_start_time && c.shift_end_time ? (
                    <span className="flex items-center gap-1 font-mono bg-surface-container-high/60 px-2 py-0.5 rounded-lg border border-surface-container-highest/40">
                      <Clock className="w-3 h-3 text-success" />
                      <span>{c.shift_start_time} - {c.shift_end_time}</span>
                      {c.auto_shift ? (
                        <span className="text-[10px] text-success font-bold ml-1">Auto</span>
                      ) : null}
                    </span>
                  ) : (
                    <span className="text-on-surface-variant/50 italic">Aucun horaire de shift</span>
                  )}
                </div>
              </div>

              <div className="pt-2 border-t border-surface-container-highest/40 flex justify-end">
                <button
                  type="button"
                  onClick={() => handleOpenHistory(c)}
                  className="w-full min-h-[44px] px-3 py-2 bg-surface-container-high hover:bg-surface-container-highest text-on-surface border border-surface-container-highest/60 rounded-xl text-xs font-bold transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                  title="Voir les statistiques et l'historique complet"
                >
                  <BarChart3 className="w-4 h-4 text-primary" />
                  <span>Historique & Statistiques</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Audit Breakdown per Cashier Section */}
      <div className="bg-surface-container border border-surface-container-highest/60 rounded-2xl shadow-xs p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-surface-container-highest/60">
          <div>
            <h2 className="text-sm sm:text-base font-bold text-on-surface flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-success" />
              <span>Audit des Encaissements par Caissier</span>
            </h2>
            <p className="text-xs text-on-surface-variant">
              Ventilation exacte des montants perçus par mode de règlement sur la période sélectionnée.
            </p>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span className="text-on-surface-variant font-semibold">Du :</span>
            <DateInput
              value={startDate}
              onChange={setStartDate}
              valueFormat="ISO"
              className="w-36 min-h-[44px]"
              aria-label="Date de début d'audit"
            />
            <span className="text-on-surface-variant font-semibold">Au :</span>
            <DateInput
              value={endDate}
              onChange={setEndDate}
              valueFormat="ISO"
              className="w-36 min-h-[44px]"
              aria-label="Date de fin d'audit"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-surface-container-high border-b border-surface-container-highest/60 text-on-surface-variant font-bold uppercase tracking-wider">
              <tr>
                <th className="p-3">Caissier</th>
                <th className="p-3 text-center">Tickets</th>
                <th className="p-3 text-right">Total Ventes (TTC)</th>
                <th className="p-3 text-right">Espèces</th>
                <th className="p-3 text-right">Chèques</th>
                <th className="p-3 text-right">Carte Bancaire</th>
                <th className="p-3 text-right">Crédit Client</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-container-highest/40">
              {auditBreakdown.map((row, idx) => (
                <tr key={idx} className="hover:bg-surface-container-high/60 transition-colors">
                  <td className="p-3 font-bold text-on-surface flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-success"></span>
                    <span>{row.cashier_name}</span>
                  </td>
                  <td className="p-3 text-center font-bold text-on-surface-variant">{row.total_sales_count}</td>
                  <td className="p-3 text-right font-mono font-black text-on-surface">{formatMoney(row.total_sales_ttc)}</td>
                  <td className="p-3 text-right font-mono font-bold text-success">{formatMoney(row.total_cash)}</td>
                  <td className="p-3 text-right font-mono font-bold text-sky-400">{formatMoney(row.total_check)}</td>
                  <td className="p-3 text-right font-mono font-bold text-info">{formatMoney(row.total_card)}</td>
                  <td className="p-3 text-right font-mono font-bold text-warning">{formatMoney(row.total_credit)}</td>
                </tr>
              ))}

              {auditBreakdown.length === 0 && (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-on-surface-variant">
                    {loading ? 'Calcul de l\'audit...' : 'Aucune vente enregistrée pour la période sélectionnée.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create / Edit Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4">
          <div data-dialog="cashier-form" className="bg-surface-container border border-surface-container-highest/60 text-on-surface rounded-2xl shadow-2xl max-w-sm w-full p-5 space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-surface-container-highest/60">
              <h3 className="text-sm font-bold text-on-surface">
                {editingCashier ? 'Modifier Profil Caissier' : 'Nouveau Profil Caissier'}
              </h3>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl hover:bg-surface-container-high text-on-surface-variant hover:text-on-surface transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-3 text-xs">
              <div>
                <label className="font-bold text-on-surface-variant block mb-1">Nom du caissier *</label>
                <input
                  type="text"
                  required
                  value={formName}
                  onChange={e => setFormName(e.target.value)}
                  placeholder="ex: Ahmed Caissier"
                  className="w-full p-2.5 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl font-bold min-h-[44px] focus:border-primary focus:outline-none"
                />
              </div>

              <div>
                <label className="font-bold text-on-surface-variant block mb-1">
                  Code PIN (4 chiffres) {editingCashier ? '(Laisser vide pour ne pas modifier)' : '*'}
                </label>
                <input
                  type="password"
                  maxLength={6}
                  value={formPin}
                  onChange={e => setFormPin(e.target.value.replace(/\D/g, ''))}
                  placeholder="ex: 1234"
                  className="w-full p-2.5 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl font-mono text-center tracking-widest text-lg font-bold min-h-[44px] focus:border-primary focus:outline-none"
                />
              </div>

              {editingCashier && formPin.trim() && (
                <div>
                  <label className="font-bold text-on-surface-variant block mb-1">
                    Mot de passe maître * <span className="font-normal">(requis pour changer un code PIN existant)</span>
                  </label>
                  <input
                    type="password"
                    value={formMasterPassword}
                    onChange={e => setFormMasterPassword(e.target.value)}
                    placeholder="Mot de passe maître"
                    className="w-full p-2.5 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl font-semibold min-h-[44px] focus:border-primary focus:outline-none"
                  />
                </div>
              )}

              <div>
                <label className="font-bold text-on-surface-variant block mb-1">Rôle *</label>
                <select
                  value={formRole}
                  onChange={e => setFormRole(e.target.value as any)}
                  className="w-full p-2.5 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl font-semibold min-h-[44px] focus:border-primary focus:outline-none"
                >
                  <option value="CASHIER">Caissier standard</option>
                  <option value="MANAGER">Responsable</option>
                  <option value="ADMIN">Administrateur</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="font-bold text-on-surface-variant block mb-1">Début du shift (HH:MM)</label>
                  <input
                    type="time"
                    value={formShiftStart}
                    onChange={e => setFormShiftStart(e.target.value)}
                    className="w-full p-2.5 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl font-mono text-xs font-bold min-h-[44px] focus:border-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label className="font-bold text-on-surface-variant block mb-1">Fin du shift (HH:MM)</label>
                  <input
                    type="time"
                    value={formShiftEnd}
                    onChange={e => setFormShiftEnd(e.target.value)}
                    className="w-full p-2.5 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl font-mono text-xs font-bold min-h-[44px] focus:border-primary focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex items-center gap-2 pt-1 min-h-[44px]">
                <input
                  type="checkbox"
                  id="cashier-auto-shift"
                  checked={formAutoShift}
                  onChange={e => setFormAutoShift(e.target.checked)}
                  className="w-4 h-4 accent-emerald-500 rounded"
                />
                <label htmlFor="cashier-auto-shift" className="font-bold text-on-surface cursor-pointer">
                  Bascule automatique selon l'horaire
                </label>
              </div>

              {editingCashier && (
                <div className="flex items-center gap-2 pt-1 min-h-[44px]">
                  <input
                    type="checkbox"
                    id="cashier-active-chk"
                    checked={formActive}
                    onChange={e => setFormActive(e.target.checked)}
                    className="w-4 h-4 accent-emerald-500 rounded"
                  />
                  <label htmlFor="cashier-active-chk" className="font-bold text-on-surface cursor-pointer">
                    Compte actif
                  </label>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-surface-container-highest/60">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="min-h-[44px] px-4 py-2 bg-surface-container-high hover:bg-surface-container-highest text-on-surface border border-surface-container-highest/60 font-bold rounded-xl transition-colors cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow-sm transition-colors cursor-pointer"
                >
                  Enregistrer
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Detailed Cashier History Modal */}
      {historyCashier && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-3 sm:p-4 animate-in fade-in duration-150">
          <div data-dialog="cashier-history" className="bg-surface-container border border-surface-container-highest/60 text-on-surface rounded-2xl shadow-2xl max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            {/* Header */}
            <div className="shrink-0 p-4 sm:p-5 border-b border-surface-container-highest/60 flex items-center justify-between bg-surface-container-low">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary">
                  <BarChart3 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-on-surface">
                    Historique & Performances — {historyCashier.name}
                  </h3>
                  <p className="text-xs text-on-surface-variant">
                    Rôle : <span className="font-semibold text-on-surface">{historyCashier.role}</span>
                    {historyCashier.shift_start_time && historyCashier.shift_end_time && (
                      <span className="ml-2 font-mono">
                        (Shift: {historyCashier.shift_start_time} - {historyCashier.shift_end_time})
                      </span>
                    )}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setHistoryCashier(null)}
                aria-label="Fermer"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl hover:bg-surface-container-high text-on-surface-variant hover:text-on-surface transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-5">
              {loadingHistory ? (
                <div className="py-16 text-center text-sm text-on-surface-variant animate-pulse">
                  Chargement des indicateurs et de l'historique du caissier...
                </div>
              ) : historyData ? (
                <>
                  {/* KPI Cards */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="p-3.5 bg-surface-container-high rounded-xl border border-surface-container-highest/60">
                      <div className="text-[11px] font-bold text-on-surface-variant uppercase tracking-wider">
                        Total Ventes
                      </div>
                      <div className="text-lg font-mono font-black text-primary mt-1">
                        {formatMoney(historyData.kpis.total_revenue)}
                      </div>
                    </div>

                    <div className="p-3.5 bg-surface-container-high rounded-xl border border-surface-container-highest/60">
                      <div className="text-[11px] font-bold text-on-surface-variant uppercase tracking-wider">
                        Nombre Tickets
                      </div>
                      <div className="text-lg font-mono font-black text-on-surface mt-1">
                        {historyData.kpis.total_tickets}
                      </div>
                    </div>

                    <div className="p-3.5 bg-surface-container-high rounded-xl border border-surface-container-highest/60">
                      <div className="text-[11px] font-bold text-on-surface-variant uppercase tracking-wider">
                        Panier Moyen
                      </div>
                      <div className="text-lg font-mono font-black text-success mt-1">
                        {formatMoney(historyData.kpis.average_basket)}
                      </div>
                    </div>

                    <div className="p-3.5 bg-surface-container-high rounded-xl border border-surface-container-highest/60">
                      <div className="text-[11px] font-bold text-on-surface-variant uppercase tracking-wider">
                        Écart Caisse Net
                      </div>
                      <div
                        className={`text-lg font-mono font-black mt-1 ${
                          (historyData.kpis.total_cash_discrepancy || 0) < 0
                            ? 'text-[#ffb4ab]'
                            : (historyData.kpis.total_cash_discrepancy || 0) > 0
                            ? 'text-warning'
                            : 'text-success'
                        }`}
                      >
                        {formatMoney(historyData.kpis.total_cash_discrepancy)}
                      </div>
                    </div>
                  </div>

                  {/* Tabs */}
                  <div className="flex border-b border-surface-container-highest/60 gap-3 text-xs font-bold">
                    <button
                      type="button"
                      onClick={() => setHistoryTab('SESSIONS')}
                      className={`pb-2 border-b-2 transition-colors cursor-pointer ${
                        historyTab === 'SESSIONS'
                          ? 'border-primary text-primary'
                          : 'border-transparent text-on-surface-variant hover:text-on-surface'
                      }`}
                    >
                      Sessions de caisse ({historyData.sessions?.length || 0})
                    </button>
                    <button
                      type="button"
                      onClick={() => setHistoryTab('SALES')}
                      className={`pb-2 border-b-2 transition-colors cursor-pointer ${
                        historyTab === 'SALES'
                          ? 'border-primary text-primary'
                          : 'border-transparent text-on-surface-variant hover:text-on-surface'
                      }`}
                    >
                      Dernières ventes ({historyData.sales?.length || 0})
                    </button>
                  </div>

                  {/* Tab content */}
                  {historyTab === 'SESSIONS' ? (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-surface-container-high text-on-surface-variant uppercase font-bold text-[11px]">
                          <tr>
                            <th className="p-2.5">Session</th>
                            <th className="p-2.5">Date Ouverture</th>
                            <th className="p-2.5">Date Fermeture</th>
                            <th className="p-2.5 text-right">Compté</th>
                            <th className="p-2.5 text-right">Écart</th>
                            <th className="p-2.5 text-center">Statut</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-surface-container-highest/40">
                          {historyData.sessions && historyData.sessions.length > 0 ? (
                            historyData.sessions.map((s: any) => (
                              <tr key={s.id} className="hover:bg-surface-container-high/40">
                                <td className="p-2.5 font-bold font-mono text-on-surface">
                                  #{s.session_number}
                                </td>
                                <td className="p-2.5 text-on-surface-variant">
                                  {formatDateTime(s.opened_at)}
                                </td>
                                <td className="p-2.5 text-on-surface-variant">
                                  {s.closed_at ? formatDateTime(s.closed_at) : 'En cours'}
                                </td>
                                <td className="p-2.5 text-right font-mono font-bold text-on-surface">
                                  {s.counted_cash !== null ? formatMoney(s.counted_cash) : '—'}
                                </td>
                                <td
                                  className={`p-2.5 text-right font-mono font-bold ${
                                    s.difference < 0
                                      ? 'text-[#ffb4ab]'
                                      : s.difference > 0
                                      ? 'text-warning'
                                      : 'text-success'
                                  }`}
                                >
                                  {s.difference !== null ? formatMoney(s.difference) : '—'}
                                </td>
                                <td className="p-2.5 text-center">
                                  <span
                                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                      s.status === 'OPEN'
                                        ? 'bg-success/20 text-success border border-success/30'
                                        : 'bg-surface-container-highest text-on-surface-variant'
                                    }`}
                                  >
                                    {s.status === 'OPEN' ? 'OUVERTE' : 'CLÔTURÉE'}
                                  </span>
                                </td>
                              </tr>
                            ))
                          ) : (
                            <tr>
                              <td colSpan={6} className="p-6 text-center text-on-surface-variant italic">
                                Aucune session enregistrée pour ce caissier.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-surface-container-high text-on-surface-variant uppercase font-bold text-[11px]">
                          <tr>
                            <th className="p-2.5">Ticket</th>
                            <th className="p-2.5">Date</th>
                            <th className="p-2.5 text-right">Total TTC</th>
                            <th className="p-2.5 text-center">Règlement</th>
                            <th className="p-2.5 text-center">Statut</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-surface-container-highest/40">
                          {historyData.sales && historyData.sales.length > 0 ? (
                            historyData.sales.map((sl: any) => (
                              <tr key={sl.id} className="hover:bg-surface-container-high/40">
                                <td className="p-2.5 font-bold font-mono text-on-surface">
                                  {sl.receipt_number || sl.id.slice(0, 8)}
                                </td>
                                <td className="p-2.5 text-on-surface-variant font-mono">
                                  {formatDateTime(sl.date || sl.created_at)}
                                </td>
                                <td className="p-2.5 text-right font-mono font-bold text-primary">
                                  {formatMoney(sl.total_ttc)}
                                </td>
                                <td className="p-2.5 text-center font-semibold text-on-surface-variant">
                                  {paymentMethodDisplayLabel(sl.payment_method)}
                                </td>
                                <td className="p-2.5 text-center">
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-success/20 text-success border border-success/30">
                                    {sl.status || 'COMPLETED'}
                                  </span>
                                </td>
                              </tr>
                            ))
                          ) : (
                            <tr>
                              <td colSpan={5} className="p-6 text-center text-on-surface-variant italic">
                                Aucune vente enregistrée pour ce caissier.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              ) : (
                <div className="py-12 text-center text-sm text-error">
                  Impossible de charger l'historique de ce caissier.
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="shrink-0 p-4 border-t border-surface-container-highest/60 flex justify-end bg-surface-container-low">
              <button
                type="button"
                onClick={() => setHistoryCashier(null)}
                className="min-h-[44px] px-5 py-2 bg-surface-container-high hover:bg-surface-container-highest text-on-surface border border-surface-container-highest/60 font-bold rounded-xl transition-colors cursor-pointer text-xs"
              >
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

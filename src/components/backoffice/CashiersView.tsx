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
  Edit2
} from 'lucide-react';
import type { Cashier } from '../../types/index.js';
import { formatMoney, formatDate } from '../../utils/formatters.js';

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
  const [editingCashier, setEditingCashier] = useState<Cashier | null>(null);
  const [formName, setFormName] = useState('');
  const [formPin, setFormPin] = useState('');
  const [formRole, setFormRole] = useState<'CASHIER' | 'MANAGER' | 'ADMIN'>('CASHIER');
  const [formActive, setFormActive] = useState(true);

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
    setFormRole('CASHIER');
    setFormActive(true);
    setIsModalOpen(true);
  };

  const handleOpenEdit = (c: Cashier) => {
    setEditingCashier(c);
    setFormName(c.name);
    setFormPin(''); // Keep blank unless changing
    setFormRole(c.role);
    setFormActive(c.active !== 0);
    setIsModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim()) return;

    try {
      if (editingCashier) {
        const body: any = {
          name: formName.trim(),
          role: formRole,
          active: formActive ? 1 : 0
        };
        if (formPin.trim()) body.pin = formPin.trim();

        const res = await fetch(`/api/cashiers/${editingCashier.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
        if (!res.ok) throw new Error('Échec mise à jour');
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
            role: formRole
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
            <Users className="w-6 h-6 text-emerald-500" />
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
        <div className="p-3 bg-emerald-950/40 border border-emerald-500/40 text-emerald-300 text-xs font-bold rounded-xl flex items-center gap-2 shadow-xs">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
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
              className={`p-4 bg-surface-container rounded-2xl border transition-all shadow-xs flex items-center justify-between ${
                c.active ? 'border-surface-container-highest/60' : 'border-surface-container-highest/40 opacity-60 bg-surface-container-high'
              }`}
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-on-surface text-sm">{c.name}</span>
                  <span className={`px-2 py-0.5 rounded-full text-pos-badge font-bold ${
                    c.active ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30' : 'bg-surface-container-highest text-on-surface-variant'
                  }`}>
                    {c.active ? 'Actif' : 'Inactif'}
                  </span>
                </div>
                <div className="text-xs text-on-surface-variant font-semibold">
                  Rôle : <span className="text-on-surface">{c.role}</span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => handleOpenEdit(c)}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center p-2 bg-surface-container-high hover:bg-surface-container-highest text-on-surface border border-surface-container-highest/60 rounded-xl transition-colors cursor-pointer"
                title="Modifier profil ou réinitialiser le PIN"
              >
                <Edit2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Audit Breakdown per Cashier Section */}
      <div className="bg-surface-container border border-surface-container-highest/60 rounded-2xl shadow-xs p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-surface-container-highest/60">
          <div>
            <h2 className="text-sm sm:text-base font-bold text-on-surface flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-emerald-500" />
              <span>Audit des Encaissements par Caissier</span>
            </h2>
            <p className="text-xs text-on-surface-variant">
              Ventilation exacte des montants perçus par mode de règlement sur la période sélectionnée.
            </p>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span className="text-on-surface-variant font-semibold">Du :</span>
            <input
              type="date"
              value={startDate}
              onChange={e => setStartDate(e.target.value)}
              className="p-2 border border-surface-container-highest/60 rounded-xl font-semibold bg-surface-container-high text-on-surface text-xs min-h-[44px]"
            />
            <span className="text-on-surface-variant font-semibold">Au :</span>
            <input
              type="date"
              value={endDate}
              onChange={e => setEndDate(e.target.value)}
              className="p-2 border border-surface-container-highest/60 rounded-xl font-semibold bg-surface-container-high text-on-surface text-xs min-h-[44px]"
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
                    <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                    <span>{row.cashier_name}</span>
                  </td>
                  <td className="p-3 text-center font-bold text-on-surface-variant">{row.total_sales_count}</td>
                  <td className="p-3 text-right font-mono font-black text-on-surface">{formatMoney(row.total_sales_ttc)}</td>
                  <td className="p-3 text-right font-mono font-bold text-emerald-400">{formatMoney(row.total_cash)}</td>
                  <td className="p-3 text-right font-mono font-bold text-sky-400">{formatMoney(row.total_check)}</td>
                  <td className="p-3 text-right font-mono font-bold text-indigo-400">{formatMoney(row.total_card)}</td>
                  <td className="p-3 text-right font-mono font-bold text-amber-400">{formatMoney(row.total_credit)}</td>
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
          <div className="bg-surface-container border border-surface-container-highest/60 text-on-surface rounded-2xl shadow-2xl max-w-sm w-full p-5 space-y-4">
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

              <div>
                <label className="font-bold text-on-surface-variant block mb-1">Rôle *</label>
                <select
                  value={formRole}
                  onChange={e => setFormRole(e.target.value as any)}
                  className="w-full p-2.5 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl font-semibold min-h-[44px] focus:border-primary focus:outline-none"
                >
                  <option value="CASHIER">Caissier standard</option>
                  <option value="MANAGER">Gérant / Superviseur</option>
                  <option value="ADMIN">Administrateur</option>
                </select>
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
    </div>
  );
};

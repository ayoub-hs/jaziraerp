import React, { useState, useEffect } from 'react';
import { 
  Landmark, 
  Plus, 
  Search, 
  Printer, 
  CheckCircle2, 
  Clock, 
  AlertCircle, 
  XCircle, 
  Sliders, 
  Calendar,
  X,
  FileText
} from 'lucide-react';
import type { CommercialPaper, Customer, Supplier } from '../../types/index.js';
import { formatMoney, formatDate } from '../../utils/formatters.js';
import { CheckPrintModal } from '../shared/CheckPrintModal.js';

interface CommercialPaperViewProps {
  customers: Customer[];
  suppliers?: Supplier[];
  onRefreshData?: () => void;
}

export const CommercialPaperView: React.FC<CommercialPaperViewProps> = ({
  customers,
  suppliers = [],
  onRefreshData
}) => {
  const [papers, setPapers] = useState<CommercialPaper[]>([]);
  const [summary, setSummary] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState<string>('ALL');
  const [filterDirection, setFilterDirection] = useState<string>('ALL');
  const [filterStatus, setFilterStatus] = useState<string>('ALL');

  // Modals
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [selectedPaperForPrint, setSelectedPaperForPrint] = useState<CommercialPaper | null>(null);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);

  // Status transition modal
  const [paperToTransition, setPaperToTransition] = useState<CommercialPaper | null>(null);
  const [targetStatus, setTargetStatus] = useState<string>('DEPOSE');
  const [transitionBank, setTransitionBank] = useState('');
  const [transitionDate, setTransitionDate] = useState(() => new Date().toISOString().split('T')[0]);

  // Create form state
  const [formType, setFormType] = useState<'CHEQUE' | 'TRAITE'>('CHEQUE');
  const [formDirection, setFormDirection] = useState<'CLIENT' | 'FOURNISSEUR'>('CLIENT');
  const [formPartyId, setFormPartyId] = useState('');
  const [formPaperNumber, setFormPaperNumber] = useState('');
  const [formBankName, setFormBankName] = useState('BIAT');
  const [formAmount, setFormAmount] = useState('');
  const [formDrawerName, setFormDrawerName] = useState('');
  const [formPayeeName, setFormPayeeName] = useState('Société Al Jazira SHSP');
  const [formIssueDate, setFormIssueDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [formDueDate, setFormDueDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [formNotes, setFormNotes] = useState('');

  const loadData = () => {
    setLoading(true);
    fetch('/api/commercial-paper')
      .then(res => res.json())
      .then(data => {
        if (Array.isArray(data)) setPapers(data);
      })
      .catch(console.warn);

    fetch('/api/commercial-paper/summary')
      .then(res => res.json())
      .then(data => setSummary(data))
      .catch(console.warn)
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadData();
  }, []);

  const showFeedback = (msg: string) => {
    setActionFeedback(msg);
    setTimeout(() => setActionFeedback(null), 3500);
  };

  const handlePartySelect = (id: string) => {
    setFormPartyId(id);
    if (formDirection === 'CLIENT') {
      const c = customers.find(x => x.id === id);
      if (c) {
        setFormDrawerName(c.name);
        setFormPayeeName('Société Al Jazira SHSP');
      }
    } else {
      const s = suppliers.find(x => x.id === id);
      if (s) {
        setFormDrawerName('Société Al Jazira SHSP');
        setFormPayeeName(s.name);
      }
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = parseFloat(formAmount);
    if (isNaN(amt) || amt <= 0) return;

    try {
      const res = await fetch('/api/commercial-paper', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: formType,
          direction: formDirection,
          paper_number: formPaperNumber.trim(),
          bank_name: formBankName.trim(),
          amount: amt,
          drawer_name: formDrawerName.trim(),
          payee_name: formPayeeName.trim(),
          customer_id: formDirection === 'CLIENT' ? formPartyId || null : null,
          supplier_id: formDirection === 'FOURNISSEUR' ? formPartyId || null : null,
          issue_date: formIssueDate,
          due_date: formDueDate,
          notes: formNotes.trim() || null
        })
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Erreur enregistrement effet');
      }

      showFeedback('Effet de commerce ajouté au portefeuille.');
      setIsCreateModalOpen(false);
      setFormPaperNumber('');
      setFormAmount('');
      setFormNotes('');
      loadData();
      onRefreshData?.();
    } catch (err: any) {
      showFeedback(err.message);
    }
  };

  const handleStatusTransitionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paperToTransition) return;

    try {
      const res = await fetch(`/api/commercial-paper/${paperToTransition.id}/status`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: targetStatus,
          deposit_bank: targetStatus === 'DEPOSE' ? transitionBank.trim() : undefined,
          deposit_date: targetStatus === 'DEPOSE' ? transitionDate : undefined,
          clearance_date: targetStatus === 'ENCAISSE' ? transitionDate : undefined
        })
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Erreur mise à jour statut');
      }

      showFeedback(`Statut mis à jour : ${targetStatus}`);
      setPaperToTransition(null);
      loadData();
      onRefreshData?.();
    } catch (err: any) {
      showFeedback(err.message);
    }
  };

  const filtered = papers.filter(p => {
    if (filterType !== 'ALL' && p.type !== filterType) return false;
    if (filterDirection !== 'ALL' && p.direction !== filterDirection) return false;
    if (filterStatus !== 'ALL' && p.status !== filterStatus) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      const numMatch = p.paper_number?.toLowerCase().includes(q);
      const drawerMatch = p.drawer_name?.toLowerCase().includes(q);
      const payeeMatch = p.payee_name?.toLowerCase().includes(q);
      const bankMatch = p.bank_name?.toLowerCase().includes(q);
      if (!numMatch && !drawerMatch && !payeeMatch && !bankMatch) return false;
    }
    return true;
  });

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'EN_PORTEFEUILLE':
        return <span className="px-2 py-0.5 rounded-full font-bold bg-blue-100 text-blue-800 text-pos-badge">En portefeuille</span>;
      case 'DEPOSE':
        return <span className="px-2 py-0.5 rounded-full font-bold bg-amber-100 text-amber-800 text-pos-badge">Déposé en banque</span>;
      case 'ENCAISSE':
        return <span className="px-2 py-0.5 rounded-full font-bold bg-emerald-100 text-emerald-800 text-pos-badge">Encaissé</span>;
      case 'IMPAYE':
        return <span className="px-2 py-0.5 rounded-full font-bold bg-rose-100 text-rose-800 text-pos-badge">Impayé / Rejeté</span>;
      case 'ANNULE':
        return <span className="px-2 py-0.5 rounded-full font-bold bg-slate-100 text-slate-600 text-pos-badge">Annulé</span>;
      default:
        return <span>{status}</span>;
    }
  };

  return (
    <div className="flex-1 flex flex-col p-4 sm:p-6 space-y-5 bg-slate-50 overflow-y-auto">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 flex items-center gap-2">
            <Landmark className="w-6 h-6 text-sky-700" />
            <span>Gestion des Effets de Commerce (Chèques & Traites)</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            Suivi du portefeuille client/fournisseur, échéancier, remises en banque et impression physique calibrée.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setIsCreateModalOpen(true)}
          className="flex items-center gap-1.5 px-3.5 py-2 bg-sky-700 hover:bg-sky-800 text-white rounded-xl text-xs font-bold transition-all shadow-md self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          <span>Nouvel Effet</span>
        </button>
      </div>

      {actionFeedback && (
        <div className="p-3 bg-emerald-50 border border-emerald-300 text-emerald-800 text-xs font-bold rounded-xl flex items-center gap-2 shadow-xs">
          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          <span>{actionFeedback}</span>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white border border-blue-200 rounded-2xl p-4 shadow-xs">
          <span className="text-xs font-bold text-blue-700 uppercase tracking-wider block">En Portefeuille</span>
          <span className="text-xl sm:text-2xl font-black text-slate-900 font-mono mt-1 block">
            {formatMoney(summary?.portfolio_amount || 0)}
          </span>
          <span className="text-pos-badge text-slate-500 mt-0.5 block">{summary?.portfolio_count || 0} effet(s)</span>
        </div>
        <div className="bg-white border border-amber-200 rounded-2xl p-4 shadow-xs">
          <span className="text-xs font-bold text-amber-700 uppercase tracking-wider block">Déposés en Banque</span>
          <span className="text-xl sm:text-2xl font-black text-amber-600 font-mono mt-1 block">
            {formatMoney(summary?.deposited_amount || 0)}
          </span>
          <span className="text-pos-badge text-slate-500 mt-0.5 block">{summary?.deposited_count || 0} effet(s)</span>
        </div>
        <div className="bg-white border border-emerald-200 rounded-2xl p-4 shadow-xs">
          <span className="text-xs font-bold text-emerald-700 uppercase tracking-wider block">Encaissés</span>
          <span className="text-xl sm:text-2xl font-black text-emerald-600 font-mono mt-1 block">
            {formatMoney(summary?.cleared_amount || 0)}
          </span>
          <span className="text-pos-badge text-slate-500 mt-0.5 block">{summary?.cleared_count || 0} effet(s)</span>
        </div>
        <div className="bg-white border border-rose-200 rounded-2xl p-4 shadow-xs">
          <span className="text-xs font-bold text-rose-700 uppercase tracking-wider block">Impayés</span>
          <span className="text-xl sm:text-2xl font-black text-rose-600 font-mono mt-1 block">
            {formatMoney(summary?.bounced_amount || 0)}
          </span>
          <span className="text-pos-badge text-slate-500 mt-0.5 block">{summary?.bounced_count || 0} effet(s)</span>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-3 shadow-xs">
        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            placeholder="Rechercher par N°, Tireur, Banque..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-300 rounded-xl focus:ring-2 focus:ring-sky-500 focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <select
            value={filterType}
            onChange={e => setFilterType(e.target.value)}
            className="text-xs font-bold px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-lg outline-none"
          >
            <option value="ALL">Tous types</option>
            <option value="CHEQUE">Chèques uniquement</option>
            <option value="TRAITE">Traites uniquement</option>
          </select>

          <select
            value={filterDirection}
            onChange={e => setFilterDirection(e.target.value)}
            className="text-xs font-bold px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-lg outline-none"
          >
            <option value="ALL">Clients & Fournisseurs</option>
            <option value="CLIENT">Reçus de Clients</option>
            <option value="FOURNISSEUR">Émis aux Fournisseurs</option>
          </select>

          <select
            value={filterStatus}
            onChange={e => setFilterStatus(e.target.value)}
            className="text-xs font-bold px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-lg outline-none"
          >
            <option value="ALL">Tous statuts</option>
            <option value="EN_PORTEFEUILLE">En Portefeuille</option>
            <option value="DEPOSE">Déposés</option>
            <option value="ENCAISSE">Encaissés</option>
            <option value="IMPAYE">Impayés</option>
            <option value="ANNULE">Annulés</option>
          </select>
        </div>
      </div>

      {/* Commercial Paper Table */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold uppercase tracking-wider">
              <tr>
                <th className="p-3">N° Effet</th>
                <th className="p-3">Type</th>
                <th className="p-3">Tireur & Bénéficiaire</th>
                <th className="p-3">Banque</th>
                <th className="p-3 text-right">Montant</th>
                <th className="p-3">Échéance</th>
                <th className="p-3">Statut</th>
                <th className="p-3 text-center">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map(paper => (
                <tr key={paper.id} className="hover:bg-slate-50/80 transition-colors">
                  <td className="p-3 font-mono font-bold text-slate-900">{paper.paper_number}</td>
                  <td className="p-3">
                    <span className={`px-2 py-0.5 rounded font-bold text-pos-badge ${
                      paper.type === 'CHEQUE' ? 'bg-indigo-50 text-indigo-700' : 'bg-purple-50 text-purple-700'
                    }`}>
                      {paper.type} [{paper.direction}]
                    </span>
                  </td>
                  <td className="p-3">
                    <div className="font-bold text-slate-900">{paper.drawer_name}</div>
                    <div className="text-pos-badge text-slate-500">→ {paper.payee_name}</div>
                  </td>
                  <td className="p-3 font-semibold text-slate-700">{paper.bank_name || '—'}</td>
                  <td className="p-3 font-mono font-black text-slate-900 text-right">{formatMoney(paper.amount)}</td>
                  <td className="p-3 whitespace-nowrap">
                    <div className="font-semibold text-slate-700">{formatDate(paper.due_date)}</div>
                    <div className="text-pos-badge text-slate-400">Émis : {formatDate(paper.issue_date)}</div>
                  </td>
                  <td className="p-3">{getStatusBadge(paper.status)}</td>
                  <td className="p-3">
                    <div className="flex items-center justify-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSelectedPaperForPrint(paper)}
                        className="p-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition-colors"
                        title="Imprimer le chèque physique avec calibration"
                      >
                        <Printer className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setPaperToTransition(paper);
                          setTargetStatus(paper.status === 'EN_PORTEFEUILLE' ? 'DEPOSE' : 'ENCAISSE');
                          setTransitionBank(paper.bank_name || 'BIAT');
                        }}
                        className="px-2 py-1 bg-sky-50 hover:bg-sky-100 text-sky-800 font-bold rounded-lg text-pos-badge transition-colors"
                      >
                        Changer statut
                      </button>
                    </div>
                  </td>
                </tr>
              ))}

              {filtered.length === 0 && (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-slate-400">
                    {loading ? 'Chargement du portefeuille...' : 'Aucun effet de commerce trouvé.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Check Print Alignment Modal */}
      {selectedPaperForPrint && (
        <CheckPrintModal
          isOpen={Boolean(selectedPaperForPrint)}
          onClose={() => setSelectedPaperForPrint(null)}
          paper={selectedPaperForPrint}
        />
      )}

      {/* Status Transition Modal */}
      {paperToTransition && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-sm w-full p-5 space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-200">
              <h3 className="text-sm font-bold text-slate-900">
                Changer le statut — {paperToTransition.paper_number}
              </h3>
              <button onClick={() => setPaperToTransition(null)} className="p-1 rounded-lg hover:bg-slate-100">
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>

            <form onSubmit={handleStatusTransitionSubmit} className="space-y-3 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">Nouveau Statut *</label>
                <select
                  value={targetStatus}
                  onChange={e => setTargetStatus(e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-xl font-bold bg-white"
                >
                  <option value="EN_PORTEFEUILLE">En Portefeuille</option>
                  <option value="DEPOSE">Déposé en banque (Remise à l'encaissement)</option>
                  <option value="ENCAISSE">Encaissé (Fonds crédités)</option>
                  <option value="IMPAYE">Impayé / Rejeté</option>
                  <option value="ANNULE">Annulé</option>
                </select>
              </div>

              {targetStatus === 'DEPOSE' && (
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Banque de dépôt :</label>
                  <input
                    type="text"
                    required
                    value={transitionBank}
                    onChange={e => setTransitionBank(e.target.value)}
                    className="w-full p-2 border border-slate-300 rounded-xl font-semibold"
                    placeholder="ex: BIAT Agence Djerba"
                  />
                </div>
              )}

              <div>
                <label className="font-bold text-slate-700 block mb-1">Date d'opération :</label>
                <input
                  type="date"
                  required
                  value={transitionDate}
                  onChange={e => setTransitionDate(e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-xl font-semibold"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setPaperToTransition(null)}
                  className="px-3 py-1.5 bg-slate-100 font-bold rounded-lg text-slate-700"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 bg-sky-700 hover:bg-sky-800 text-white font-bold rounded-lg shadow-sm"
                >
                  Confirmer
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create Paper Modal */}
      {isCreateModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-base font-bold text-slate-900">
                Enregistrer un Effet de Commerce
              </h3>
              <button onClick={() => setIsCreateModalOpen(false)} className="p-1 rounded-lg hover:bg-slate-100">
                <X className="w-5 h-5 text-slate-500" />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Type d'effet *</label>
                  <select
                    value={formType}
                    onChange={e => setFormType(e.target.value as any)}
                    className="w-full p-2 border border-slate-300 rounded-xl font-bold bg-white"
                  >
                    <option value="CHEQUE">Chèque Bancaire</option>
                    <option value="TRAITE">Traite (Lettre de Change)</option>
                  </select>
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Sens *</label>
                  <select
                    value={formDirection}
                    onChange={e => {
                      setFormDirection(e.target.value as any);
                      setFormPartyId('');
                    }}
                    className="w-full p-2 border border-slate-300 rounded-xl font-bold bg-white"
                  >
                    <option value="CLIENT">Reçu d'un Client</option>
                    <option value="FOURNISSEUR">Émis à un Fournisseur</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Sélectionner tiers existant :</label>
                <select
                  value={formPartyId}
                  onChange={e => handlePartySelect(e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-xl font-semibold bg-white"
                >
                  <option value="">Sélectionner dans la liste...</option>
                  {formDirection === 'CLIENT'
                    ? customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)
                    : suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">N° de l'effet / chèque *</label>
                  <input
                    type="text"
                    required
                    value={formPaperNumber}
                    onChange={e => setFormPaperNumber(e.target.value)}
                    placeholder="ex: 1234567"
                    className="w-full p-2 border border-slate-300 rounded-xl font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Banque émettrice *</label>
                  <input
                    type="text"
                    required
                    value={formBankName}
                    onChange={e => setFormBankName(e.target.value)}
                    placeholder="ex: BIAT, BNA, Attijari..."
                    className="w-full p-2 border border-slate-300 rounded-xl font-semibold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Tireur (Émetteur) *</label>
                  <input
                    type="text"
                    required
                    value={formDrawerName}
                    onChange={e => setFormDrawerName(e.target.value)}
                    className="w-full p-2 border border-slate-300 rounded-xl font-semibold"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Bénéficiaire (À l'ordre de) *</label>
                  <input
                    type="text"
                    required
                    value={formPayeeName}
                    onChange={e => setFormPayeeName(e.target.value)}
                    className="w-full p-2 border border-slate-300 rounded-xl font-semibold"
                  />
                </div>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Montant en Dinars (DT) *</label>
                <input
                  type="number"
                  step="0.001"
                  min="0.001"
                  required
                  value={formAmount}
                  onChange={e => setFormAmount(e.target.value)}
                  placeholder="0.000"
                  className="w-full p-2.5 border border-slate-300 rounded-xl font-mono font-black text-lg text-slate-900"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Date d'émission *</label>
                  <input
                    type="date"
                    required
                    value={formIssueDate}
                    onChange={e => setFormIssueDate(e.target.value)}
                    className="w-full p-2 border border-slate-300 rounded-xl font-semibold"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Date d'échéance *</label>
                  <input
                    type="date"
                    required
                    value={formDueDate}
                    onChange={e => setFormDueDate(e.target.value)}
                    className="w-full p-2 border border-slate-300 rounded-xl font-semibold"
                  />
                </div>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Notes / Remarques</label>
                <textarea
                  rows={2}
                  value={formNotes}
                  onChange={e => setFormNotes(e.target.value)}
                  placeholder="Observations..."
                  className="w-full p-2 border border-slate-300 rounded-xl"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  className="px-4 py-2 bg-slate-100 font-bold rounded-xl text-slate-700"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-sky-700 hover:bg-sky-800 font-bold rounded-xl text-white shadow-md"
                >
                  Enregistrer l'Effet
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

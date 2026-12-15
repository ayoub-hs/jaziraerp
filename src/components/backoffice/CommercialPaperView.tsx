import React, { useState, useEffect } from 'react';
import { getShopInfo } from '../../services/shopInfo.js';
import { DEFAULT_SHOP_NAME } from '../../../shared/branding.js';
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
import { exportToCsv } from '../../utils/csv.js';
import { CheckPrintModal } from '../shared/CheckPrintModal.js';
import { DateInput } from '../shared/DateInput.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';

interface CommercialPaperViewProps {
  customers: Customer[];
  suppliers?: Supplier[];
  onRefreshData?: () => void;
  /** Historical portfolio consultation when the module is disabled. */
  readOnly?: boolean;
}

export const CommercialPaperView: React.FC<CommercialPaperViewProps> = ({
  customers,
  suppliers = [],
  onRefreshData,
  readOnly = false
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
  useDialogA11y<HTMLDivElement>(isCreateModalOpen, () => setIsCreateModalOpen(false), '[data-dialog="paper-create"]');
  const [selectedPaperForPrint, setSelectedPaperForPrint] = useState<CommercialPaper | null>(null);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);

  // Status transition modal
  const [paperToTransition, setPaperToTransition] = useState<CommercialPaper | null>(null);
  useDialogA11y<HTMLDivElement>(Boolean(paperToTransition), () => setPaperToTransition(null), '[data-dialog="paper-transition"]');
  const [targetStatus, setTargetStatus] = useState<string>('DEPOSE');
  const [transitionBank, setTransitionBank] = useState('');
  const [transitionDate, setTransitionDate] = useState(() => new Date().toISOString().split('T')[0]);

  const shopName = getShopInfo().shop_name || DEFAULT_SHOP_NAME;

  // Create form state
  const [formType, setFormType] = useState<'CHEQUE' | 'TRAITE'>('CHEQUE');
  const [formDirection, setFormDirection] = useState<'CLIENT' | 'FOURNISSEUR'>('CLIENT');
  const [formPartyId, setFormPartyId] = useState('');
  const [formPaperNumber, setFormPaperNumber] = useState('');
  const [formBankName, setFormBankName] = useState('BIAT');
  const [formAmount, setFormAmount] = useState('');
  const [formDrawerName, setFormDrawerName] = useState('');
  const [formPayeeName, setFormPayeeName] = useState(shopName);
  const [formIssueDate, setFormIssueDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [formDueDate, setFormDueDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [formNotes, setFormNotes] = useState('');
  const [formVerificationReference, setFormVerificationReference] = useState('');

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
        setFormPayeeName(shopName);
      }
    } else {
      const s = suppliers.find(x => x.id === id);
      if (s) {
        setFormDrawerName(shopName);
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
          notes: formNotes.trim() || null,
          verification_reference: formVerificationReference.trim() || null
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
      setFormVerificationReference('');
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
        return <span className="px-2 py-0.5 rounded-full font-bold bg-info/15 text-info text-pos-badge">En portefeuille</span>;
      case 'DEPOSE':
        return <span className="px-2 py-0.5 rounded-full font-bold bg-warning/15 text-warning text-pos-badge">Déposé en banque</span>;
      case 'ENCAISSE':
        return <span className="px-2 py-0.5 rounded-full font-bold bg-success/15 text-success text-pos-badge">Encaissé</span>;
      case 'IMPAYE':
        return <span className="px-2 py-0.5 rounded-full font-bold bg-error/15 text-error text-pos-badge">Impayé / Rejeté</span>;
      case 'ANNULE':
        return <span className="px-2 py-0.5 rounded-full font-bold bg-surface-container-low text-on-surface-variant text-pos-badge">Annulé</span>;
      default:
        return <span>{status}</span>;
    }
  };

  return (
    <div className="flex-1 flex flex-col p-4 sm:p-6 space-y-5 bg-surface overflow-y-auto">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-on-surface flex items-center gap-2">
            <Landmark className="w-6 h-6 text-sky-400" />
            <span>Gestion des Effets de Commerce (Chèques & Traites)</span>
          </h1>
          <p className="text-xs sm:text-sm text-on-surface-variant mt-0.5">
            Suivi du portefeuille client/fournisseur, échéancier, remises en banque et impression physique calibrée.
          </p>
        </div>

        {readOnly ? (
          <span className="inline-flex items-center gap-1.5 self-start sm:self-auto rounded-xl border border-warning/30 bg-warning/10 px-3 py-2 text-[11px] font-bold text-warning">
            <AlertCircle className="w-3.5 h-3.5" />
            Module Effets désactivé — consultation seule
          </span>
        ) : (
          <button
            type="button"
            onClick={() => setIsCreateModalOpen(true)}
            className="min-h-[44px] flex items-center gap-1.5 px-4 py-2.5 bg-primary hover:bg-primary-hover text-on-primary rounded-xl text-xs font-bold transition-all shadow-md self-start sm:self-auto cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Nouvel Effet</span>
          </button>
        )}
      </div>

      {actionFeedback && (
        <div className="p-3 bg-success/40 border border-success/40 text-success text-xs font-bold rounded-xl flex items-center gap-2 shadow-xs">
          <CheckCircle2 className="w-4 h-4 text-success shrink-0" />
          <span>{actionFeedback}</span>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-surface-container border border-surface-container-highest/60 rounded-2xl p-4 shadow-xs">
          <span className="text-xs font-bold text-sky-400 uppercase tracking-wider block">En Portefeuille</span>
          <span className="text-xl sm:text-2xl font-black text-on-surface font-mono mt-1 block">
            {formatMoney(summary?.portfolio_amount || 0)}
          </span>
          <span className="text-pos-badge text-on-surface-variant mt-0.5 block">{summary?.portfolio_count || 0} effet(s)</span>
        </div>
        <div className="bg-surface-container border border-surface-container-highest/60 rounded-2xl p-4 shadow-xs">
          <span className="text-xs font-bold text-warning uppercase tracking-wider block">Déposés en Banque</span>
          <span className="text-xl sm:text-2xl font-black text-warning font-mono mt-1 block">
            {formatMoney(summary?.deposited_amount || 0)}
          </span>
          <span className="text-pos-badge text-on-surface-variant mt-0.5 block">{summary?.deposited_count || 0} effet(s)</span>
        </div>
        <div className="bg-surface-container border border-surface-container-highest/60 rounded-2xl p-4 shadow-xs">
          <span className="text-xs font-bold text-success uppercase tracking-wider block">Encaissés</span>
          <span className="text-xl sm:text-2xl font-black text-success font-mono mt-1 block">
            {formatMoney(summary?.cleared_amount || 0)}
          </span>
          <span className="text-pos-badge text-on-surface-variant mt-0.5 block">{summary?.cleared_count || 0} effet(s)</span>
        </div>
        <div className="bg-surface-container border border-surface-container-highest/60 rounded-2xl p-4 shadow-xs">
          <span className="text-xs font-bold text-error uppercase tracking-wider block">Impayés</span>
          <span className="text-xl sm:text-2xl font-black text-error font-mono mt-1 block">
            {formatMoney(summary?.bounced_amount || 0)}
          </span>
          <span className="text-pos-badge text-on-surface-variant mt-0.5 block">{summary?.bounced_count || 0} effet(s)</span>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="bg-surface-container border border-surface-container-highest/60 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-3 shadow-xs">
        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-on-surface-variant absolute left-3 top-3.5" />
          <input
            type="text"
            placeholder="Rechercher par N°, Tireur, Banque..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-2 text-xs bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl focus:border-sky-500 focus:outline-none min-h-[44px]"
          />
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <select
            value={filterType}
            onChange={e => setFilterType(e.target.value)}
            className="text-xs font-bold px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl outline-none min-h-[44px]"
          >
            <option value="ALL">Tous types</option>
            <option value="CHEQUE">Chèques uniquement</option>
            <option value="TRAITE">Traites uniquement</option>
          </select>

          <select
            value={filterDirection}
            onChange={e => setFilterDirection(e.target.value)}
            className="text-xs font-bold px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl outline-none min-h-[44px]"
          >
            <option value="ALL">Clients & Fournisseurs</option>
            <option value="CLIENT">Reçus de Clients</option>
            <option value="FOURNISSEUR">Émis aux Fournisseurs</option>
          </select>

          <button
            type="button"
            onClick={() => exportToCsv(
              'effets-de-commerce',
              ['N° Effet', 'Type', 'Sens', 'Tireur', 'Bénéficiaire', 'Banque', 'Montant', 'Échéance', 'Statut', 'Référence de vérification'],
              filtered.map(paper => [
                paper.paper_number,
                paper.type,
                paper.direction,
                paper.drawer_name,
                paper.payee_name,
                paper.bank_name || '',
                paper.amount,
                paper.due_date || '',
                paper.status,
                paper.verification_reference || ''
              ])
            )}
            className="text-xs font-bold px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl min-h-[44px]"
          >
            Exporter CSV
          </button>

          <select
            value={filterStatus}
            onChange={e => setFilterStatus(e.target.value)}
            className="text-xs font-bold px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl outline-none min-h-[44px]"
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
      <div className="bg-surface-container border border-surface-container-highest/60 rounded-2xl shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-surface-container-high border-b border-surface-container-highest/60 text-on-surface-variant font-bold uppercase tracking-wider">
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
            <tbody className="divide-y divide-surface-container-highest/40">
              {filtered.map(paper => (
                <tr key={paper.id} className="hover:bg-surface-container-high/60 transition-colors">
                  <td className="p-3 font-mono font-bold text-on-surface">
                    {paper.paper_number}
                    {paper.verification_reference && (
                      <div className="text-pos-badge font-normal text-on-surface-variant">Réf. vérif. : {paper.verification_reference}</div>
                    )}
                  </td>
                  <td className="p-3">
                    <span className={`px-2 py-0.5 rounded font-bold text-pos-badge ${
                      paper.type === 'CHEQUE' ? 'bg-info/20 text-info border border-info/30' : 'bg-purple-500/20 text-purple-300 border border-purple-500/30'
                    }`}>
                      {paper.type} [{paper.direction}]
                    </span>
                  </td>
                  <td className="p-3">
                    <div className="font-bold text-on-surface">{paper.drawer_name}</div>
                    <div className="text-pos-badge text-on-surface-variant">→ {paper.payee_name}</div>
                  </td>
                  <td className="p-3 font-semibold text-on-surface-variant">{paper.bank_name || '—'}</td>
                  <td className="p-3 font-mono font-black text-on-surface text-right">{formatMoney(paper.amount)}</td>
                  <td className="p-3 whitespace-nowrap">
                    <div className="font-semibold text-on-surface">{formatDate(paper.due_date)}</div>
                    <div className="text-pos-badge text-on-surface-variant">Émis : {formatDate(paper.issue_date)}</div>
                  </td>
                  <td className="p-3">{getStatusBadge(paper.status)}</td>
                  <td className="p-3">
                    <div className="flex items-center justify-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSelectedPaperForPrint(paper)}
                        className="min-w-[44px] min-h-[44px] flex items-center justify-center p-2 bg-surface-container-high hover:bg-surface-container-highest text-on-surface border border-surface-container-highest/60 rounded-xl transition-colors cursor-pointer"
                        title="Imprimer le chèque physique avec calibration"
                      >
                        <Printer className="w-4 h-4" />
                      </button>

                      {!readOnly && (
                      <button
                        type="button"
                        onClick={() => {
                          setPaperToTransition(paper);
                          setTargetStatus(paper.status === 'EN_PORTEFEUILLE' ? 'DEPOSE' : 'ENCAISSE');
                          setTransitionBank(paper.bank_name || 'BIAT');
                        }}
                        className="min-h-[44px] px-3 py-1.5 bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/30 font-bold rounded-xl text-pos-badge transition-colors cursor-pointer"
                      >
                        Changer statut
                      </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}

              {filtered.length === 0 && (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-on-surface-variant">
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4">
          <div data-dialog="paper-transition" className="bg-surface-container border border-surface-container-highest/60 text-on-surface rounded-2xl shadow-2xl max-w-sm w-full p-5 space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-surface-container-highest/60">
              <h3 className="text-sm font-bold text-on-surface">
                Changer le statut — {paperToTransition.paper_number}
              </h3>
              <button
                type="button"
                onClick={() => setPaperToTransition(null)}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl hover:bg-surface-container-high text-on-surface-variant hover:text-on-surface transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleStatusTransitionSubmit} className="space-y-3 text-xs">
              <div>
                <label className="font-bold text-on-surface-variant block mb-1">Nouveau Statut *</label>
                <select
                  value={targetStatus}
                  onChange={e => setTargetStatus(e.target.value)}
                  className="w-full p-2.5 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl font-bold min-h-[44px] focus:border-sky-500 focus:outline-none"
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
                  <label className="font-bold text-on-surface-variant block mb-1">Banque de dépôt :</label>
                  <input
                    type="text"
                    required
                    value={transitionBank}
                    onChange={e => setTransitionBank(e.target.value)}
                    className="w-full p-2.5 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl font-semibold min-h-[44px] focus:border-sky-500 focus:outline-none"
                    placeholder="ex: BIAT Agence Centre"
                  />
                </div>
              )}

              <div>
                <label className="font-bold text-on-surface-variant block mb-1">Date d'opération :</label>
                <DateInput
                  required
                  value={transitionDate}
                  onChange={setTransitionDate}
                  valueFormat="ISO"
                  className="w-full min-h-[44px]"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-surface-container-highest/60">
                <button
                  type="button"
                  onClick={() => setPaperToTransition(null)}
                  className="min-h-[44px] px-4 py-2 bg-surface-container-high hover:bg-surface-container-highest text-on-surface border border-surface-container-highest/60 font-bold rounded-xl transition-colors cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] px-5 py-2 bg-primary hover:bg-primary-hover text-on-primary font-bold rounded-xl shadow-md transition-colors cursor-pointer"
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4">
          <div data-dialog="paper-create" className="bg-surface-container border border-surface-container-highest/60 text-on-surface rounded-2xl shadow-2xl max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-surface-container-highest/60">
              <h3 className="text-base font-bold text-on-surface">
                Enregistrer un Effet de Commerce
              </h3>
              <button
                type="button"
                onClick={() => setIsCreateModalOpen(false)}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl hover:bg-surface-container-high text-on-surface-variant hover:text-on-surface transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-on-surface-variant block mb-1">Type d'effet *</label>
                  <select
                    value={formType}
                    onChange={e => setFormType(e.target.value as any)}
                    className="w-full p-2.5 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl font-bold min-h-[44px] focus:border-sky-500 focus:outline-none"
                  >
                    <option value="CHEQUE">Chèque Bancaire</option>
                    <option value="TRAITE">Traite (Lettre de Change)</option>
                  </select>
                </div>
                <div>
                  <label className="font-bold text-on-surface-variant block mb-1">Sens *</label>
                  <select
                    value={formDirection}
                    onChange={e => {
                      setFormDirection(e.target.value as any);
                      setFormPartyId('');
                    }}
                    className="w-full p-2.5 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl font-bold min-h-[44px] focus:border-sky-500 focus:outline-none"
                  >
                    <option value="CLIENT">Reçu d'un Client</option>
                    <option value="FOURNISSEUR">Émis à un Fournisseur</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="font-bold text-on-surface-variant block mb-1">Sélectionner tiers existant :</label>
                <select
                  value={formPartyId}
                  onChange={e => handlePartySelect(e.target.value)}
                  className="w-full p-2.5 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl font-semibold min-h-[44px] focus:border-sky-500 focus:outline-none"
                >
                  <option value="">Sélectionner dans la liste...</option>
                  {formDirection === 'CLIENT'
                    ? customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)
                    : suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-on-surface-variant block mb-1">N° de l'effet / chèque *</label>
                  <input
                    type="text"
                    required
                    value={formPaperNumber}
                    onChange={e => setFormPaperNumber(e.target.value)}
                    placeholder="ex: 1234567"
                    className="w-full p-2.5 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl font-mono font-bold min-h-[44px] focus:border-sky-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="font-bold text-on-surface-variant block mb-1">Banque émettrice *</label>
                  <input
                    type="text"
                    required
                    value={formBankName}
                    onChange={e => setFormBankName(e.target.value)}
                    placeholder="ex: BIAT, BNA, Attijari..."
                    className="w-full p-2.5 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl font-semibold min-h-[44px] focus:border-sky-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="font-bold text-on-surface-variant block mb-1">Référence de vérification banque (optionnel)</label>
                <input
                  type="text"
                  value={formVerificationReference}
                  onChange={e => setFormVerificationReference(e.target.value)}
                  placeholder="Plateforme de vérification des chèques"
                  className="w-full p-2.5 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl font-mono text-xs min-h-[44px] focus:border-sky-500 focus:outline-none"
                />
                {parseFloat(formAmount || '0') > 30000 && (
                  <p role="alert" className="text-[11px] font-bold text-warning mt-1">
                    Montant supérieur à 30 000 DT : pensez à vérifier ce chèque sur la plateforme bancaire (avertissement sans blocage).
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-on-surface-variant block mb-1">Tireur (Émetteur) *</label>
                  <input
                    type="text"
                    required
                    value={formDrawerName}
                    onChange={e => setFormDrawerName(e.target.value)}
                    className="w-full p-2.5 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl font-semibold min-h-[44px] focus:border-sky-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="font-bold text-on-surface-variant block mb-1">Bénéficiaire (À l'ordre de) *</label>
                  <input
                    type="text"
                    required
                    value={formPayeeName}
                    onChange={e => setFormPayeeName(e.target.value)}
                    className="w-full p-2.5 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl font-semibold min-h-[44px] focus:border-sky-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="font-bold text-on-surface-variant block mb-1">Montant en Dinars (DT) *</label>
                <input
                  type="number"
                  step="0.001"
                  min="0.001"
                  required
                  value={formAmount}
                  onChange={e => setFormAmount(e.target.value)}
                  placeholder="0.000"
                  className="w-full p-2.5 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl font-mono font-black text-lg min-h-[44px] focus:border-sky-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-on-surface-variant block mb-1">Date d'émission *</label>
                  <DateInput
                    required
                    value={formIssueDate}
                    onChange={setFormIssueDate}
                    valueFormat="ISO"
                    className="w-full min-h-[44px]"
                  />
                </div>
                <div>
                  <label className="font-bold text-on-surface-variant block mb-1">Date d'échéance *</label>
                  <DateInput
                    required
                    value={formDueDate}
                    onChange={setFormDueDate}
                    valueFormat="ISO"
                    className="w-full min-h-[44px]"
                  />
                </div>
              </div>

              <div>
                <label className="font-bold text-on-surface-variant block mb-1">Notes / Remarques</label>
                <textarea
                  rows={2}
                  value={formNotes}
                  onChange={e => setFormNotes(e.target.value)}
                  placeholder="Observations..."
                  className="w-full p-2.5 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl min-h-[44px] focus:border-primary focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-surface-container-highest/60">
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  className="min-h-[44px] px-4 py-2 bg-surface-container-high hover:bg-surface-container-highest text-on-surface border border-surface-container-highest/60 font-bold rounded-xl transition-colors cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] px-5 py-2 bg-primary hover:bg-primary-hover font-bold rounded-xl text-on-primary shadow-md transition-colors cursor-pointer"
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

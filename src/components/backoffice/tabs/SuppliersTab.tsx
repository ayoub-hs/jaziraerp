import React, { useState, useEffect, useCallback, useRef } from 'react';
import { CreditCard, Edit2, FileText, Plus, Search, Trash2, Truck, Upload, Wallet, X } from 'lucide-react';
import type { Supplier, SupplierDebtTicket } from '../../../types/index.js';
import { formatMoney, formatDate } from '../../../utils/formatters.js';
import { useRequestKey } from '../../../hooks/useRequestKey.js';
import { useConfirmDelete } from '../../../hooks/useConfirmDelete.js';
import { CreateSupplierModal } from '../CreateSupplierModal.js';
import { CsvImportModal } from '../CsvImportModal.js';
import { CreatePurchaseModal } from '../CreatePurchaseModal.js';
import { PurchaseDetailModal } from '../PurchaseDetailModal.js';
import { SupplierCreditModal } from '../SupplierCreditModal.js';
import { SupplierStatementModal } from '../SupplierStatementModal.js';

interface SuppliersTabProps {
  suppliers: Supplier[];
  onRefreshData: () => void;
  onRefresh: () => void;
}

export const SuppliersTab: React.FC<SuppliersTabProps> = ({
  suppliers,
  onRefreshData,
  onRefresh
}) => {
  const supplierPaymentKey = useRequestKey();
  const { confirmDelete, confirmDeleteModal } = useConfirmDelete();
  const [suppliersSearch, setSuppliersSearch] = useState('');
  const [selectedSupplier, setSelectedSupplier] = useState<Supplier | null>(null);
  const [supplierTickets, setSupplierTickets] = useState<SupplierDebtTicket[]>([]);
  const [supplierDebtPayAmount, setSupplierDebtPayAmount] = useState('');
  const [supplierActionNotice, setSupplierActionNotice] = useState<string | null>(null);
  const [isPayingSupplierDebt, setIsPayingSupplierDebt] = useState(false);
  const isPayingSupplierDebtRef = useRef(false);
  const [isCreateSupplierOpen, setIsCreateSupplierOpen] = useState(false);
  const [isSupplierImportOpen, setIsSupplierImportOpen] = useState(false);
  const [supplierToEdit, setSupplierToEdit] = useState<Supplier | null>(null);
  const [creditSupplier, setCreditSupplier] = useState<Supplier | null>(null);
  const [statementSupplier, setStatementSupplier] = useState<Supplier | null>(null);
  const [isPurchaseModalOpen, setIsPurchaseModalOpen] = useState(false);
  const [purchaseDetailId, setPurchaseDetailId] = useState<string | null>(null);
  const [purchasesHistory, setPurchasesHistory] = useState<any[]>([]);
  const [purchasesSearch, setPurchasesSearch] = useState('');
  const [purchasesPage, setPurchasesPage] = useState(0);

  useEffect(() => {
    if (selectedSupplier) {
      const fresh = suppliers.find(s => s.id === selectedSupplier.id);
      if (fresh) setSelectedSupplier(fresh);
    }
  }, [suppliers]);

  const loadPurchases = useCallback(async () => {
    try {
      const res = await fetch('/api/purchases');
      if (res.ok) setPurchasesHistory(await res.json());
    } catch (err) {
      console.warn('Failed to load purchases:', err);
    }
  }, []);

  useEffect(() => {
    loadPurchases();
  }, [loadPurchases]);

  const handleSelectSupplierForTickets = async (supplier: Supplier) => {
    setSelectedSupplier(supplier);
    setSupplierActionNotice(null);
    try {
      const res = await fetch(`/api/suppliers/${supplier.id}/tickets`);
      if (res.ok) setSupplierTickets(await res.json());
    } catch (err) {
      console.warn('Failed to load supplier tickets:', err);
    }
  };

  const handlePaySupplierDebt = async () => {
    if (isPayingSupplierDebtRef.current) return;
    if (!selectedSupplier) return;
    const amount = parseFloat(supplierDebtPayAmount);
    if (isNaN(amount) || amount <= 0) return;

    isPayingSupplierDebtRef.current = true;
    setIsPayingSupplierDebt(true);
    setSupplierActionNotice(null);
    try {
      const clientRequestId = supplierPaymentKey.keyFor(JSON.stringify({
        supplier_id: selectedSupplier.id,
        amount
      }));
      const res = await fetch(`/api/suppliers/${selectedSupplier.id}/debt/repay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount, client_request_id: clientRequestId })
      });
      if (res.ok) {
        supplierPaymentKey.clear();
        setSupplierDebtPayAmount('');
        // Reloading the ledger clears the notice, so set it afterwards.
        await handleSelectSupplierForTickets(selectedSupplier);
        setSupplierActionNotice(`Paiement de dette de ${formatMoney(amount)} enregistré pour ${selectedSupplier.name}.`);
        onRefreshData();
        onRefresh();
      } else {
        const data = await res.json().catch(() => ({}));
        setSupplierActionNotice(`Erreur : ${data.error || `Échec du paiement (${res.status})`}`);
      }
    } catch (err: any) {
      console.warn('Supplier debt payment failed:', err);
      setSupplierActionNotice(`Erreur : ${err.message || 'Échec du paiement'}`);
    } finally {
      isPayingSupplierDebtRef.current = false;
      setIsPayingSupplierDebt(false);
    }
  };

  const handleDeleteSupplier = (sup: Supplier) => {
    confirmDelete({
      title: 'Supprimer le Fournisseur',
      itemName: sup.name,
      message: `Êtes-vous sûr de vouloir supprimer le fournisseur "${sup.name}" ? S'il a des factures d'achat ou des dettes ouvertes, il sera désactivé en toute sécurité.`,
      onConfirm: async () => {
        const res = await fetch(`/api/suppliers/${sup.id}`, { method: 'DELETE' });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Échec de la suppression du fournisseur');
        }
        if (selectedSupplier?.id === sup.id) setSelectedSupplier(null);
        onRefreshData();
        onRefresh();
      }
    });
  };

  const filteredSuppliers = suppliers.filter(s => {
    if (suppliersSearch.trim()) {
      const q = suppliersSearch.toLowerCase().trim();
      if (!s.name?.toLowerCase().includes(q)) return false;
    }
    return true;
  });

  const filteredPurchases = purchasesHistory.filter(p => {
    if (purchasesSearch.trim()) {
      const q = purchasesSearch.toLowerCase().trim();
      const matchSupplier = p.supplier_name?.toLowerCase().includes(q);
      const matchNumber = p.purchase_number?.toLowerCase().includes(q);
      const matchInv = (p as any).supplier_invoice_number?.toLowerCase().includes(q);
      if (!matchSupplier && !matchNumber && !matchInv) return false;
    }
    return true;
  });
  const purchasesPageSize = 50;
  const purchasesPageCount = Math.max(1, Math.ceil(filteredPurchases.length / purchasesPageSize));
  const safePurchasesPage = Math.min(purchasesPage, purchasesPageCount - 1);

  useEffect(() => {
    setPurchasesPage(0);
  }, [purchasesSearch, purchasesHistory.length]);

  const pagedPurchases = filteredPurchases.slice(
    safePurchasesPage * purchasesPageSize,
    safePurchasesPage * purchasesPageSize + purchasesPageSize
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap justify-between items-center gap-3">
        <div>
          <h2 className="text-lg font-black text-on-surface">Fournisseurs & Achats</h2>
          <p className="text-xs text-on-surface-variant">Enregistrer les réceptions d'achats, gérer les fournisseurs et suivre les règlements de dettes</p>
        </div>
        <div className="flex items-center gap-2">
        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              setSupplierToEdit(null);
              setIsCreateSupplierOpen(true);
            }}
            className="flex items-center gap-1.5 bg-emerald-700 hover:bg-emerald-800 text-white font-bold px-3.5 py-2 rounded-xl text-xs shadow transition-colors"
          >
            <Plus className="w-4 h-4" />
            + Nouveau Fournisseur
          </button>
          <button
            type="button"
            onClick={() => setIsSupplierImportOpen(true)}
            className="flex items-center gap-1.5 bg-surface-container-high border border-surface-container-highest/60 text-on-surface text-xs font-bold px-3.5 py-2 rounded-xl"
          >
            <Upload className="w-4 h-4" />
            Importer CSV
          </button>
        </div>
          <button
            onClick={() => setIsPurchaseModalOpen(true)}
            className="flex items-center gap-1.5 bg-surface-inverse hover:bg-surface-inverse/90 text-on-surface-inverse font-bold px-3.5 py-2 rounded-xl text-xs shadow transition-colors"
          >
            <Truck className="w-4 h-4 text-success" />
            + Nouvel Achat
          </button>
        </div>
      </div>

      {supplierActionNotice && (
        <div className="p-3 bg-success/10 text-success border border-success rounded-xl text-xs font-bold">
          {supplierActionNotice}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Supplier Directory */}
        <div className="lg:col-span-1 bg-surface-container rounded-2xl shadow-sm border border-surface-container-highest/60 p-3 space-y-2 max-h-96 overflow-y-auto">
          <h3 className="text-xs font-bold text-on-surface-variant uppercase tracking-wide px-1">
            Répertoire Fournisseurs
          </h3>
          <div className="relative mb-2">
            <Search className="w-3.5 h-3.5 text-on-surface-variant/60 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Rechercher fournisseur..."
              value={suppliersSearch}
              onChange={e => setSuppliersSearch(e.target.value)}
              className="w-full pl-8 pr-7 py-1.5 bg-surface-container-high border border-surface-container-highest/60 rounded-xl text-xs text-on-surface placeholder:text-on-surface-variant/60 outline-none focus:ring-2 focus:ring-primary"
            />
            {suppliersSearch && (
              <button
                type="button"
                onClick={() => setSuppliersSearch('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-on-surface-variant hover:text-on-surface"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
          {filteredSuppliers.map(s => (
            <div
              key={s.id}
              onClick={() => handleSelectSupplierForTickets(s)}
              className={`p-3 rounded-xl border cursor-pointer transition-all ${
                selectedSupplier?.id === s.id
                  ? 'border-primary bg-primary/10 shadow-sm'
                  : 'border-surface-container-highest/60 hover:bg-surface-container-high/60'
              }`}
            >
              <div className="flex justify-between items-start">
                <div>
                  <h4 className="font-bold text-xs text-on-surface">{s.name}</h4>
                  {s.phone && (
                    <span className="text-pos-badge font-mono text-on-surface-variant">
                      {s.phone}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSupplierToEdit(s);
                      setIsCreateSupplierOpen(true);
                    }}
                    className="p-1 text-on-surface-variant hover:text-on-surface hover:bg-surface-container-highest rounded-lg transition-colors"
                    title="Modifier le fournisseur"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteSupplier(s);
                    }}
                    className="p-1 text-on-surface-variant/60 hover:text-error hover:bg-error/10 rounded-lg transition-colors"
                    title="Supprimer le fournisseur"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <div className="flex justify-between items-center mt-2 text-pos-badge">
                <span className="text-on-surface-variant">{s.address || 'Sans adresse'}</span>
                <div className="text-right">
                  <span className={`font-bold font-mono ${s.total_debt ? 'text-error' : 'text-on-surface-variant'}`}>
                    Dette : {formatMoney(s.total_debt)}
                  </span>
                  {Number(s.credit_balance) > 0 && (
                    <span className="block font-bold font-mono text-success">
                      Crédit : {formatMoney(s.credit_balance)}
                    </span>
                  )}
                </div>
              </div>
            </div>
          ))}
          {suppliers.length === 0 ? (
            <div className="p-4 text-center text-on-surface-variant text-xs">
              Aucun fournisseur enregistré. Cliquez sur « + Nouveau Fournisseur » pour en créer un.
            </div>
          ) : filteredSuppliers.length === 0 ? (
            <div className="p-6 text-center text-on-surface-variant text-xs">
              Aucun résultat pour cette recherche
            </div>
          ) : null}
        </div>

        {/* Supplier Detail & Debt Ledger */}
        <div className="lg:col-span-2 bg-surface-container rounded-2xl shadow-sm border border-surface-container-highest/60 p-5 space-y-4">
          {selectedSupplier ? (
            <>
              <div className="flex justify-between items-center border-b border-surface-container-highest/60 pb-3">
                <div>
                  <h3 className="text-base font-black text-on-surface">{selectedSupplier.name}</h3>
                  <p className="text-xs text-on-surface-variant">{selectedSupplier.phone || 'Sans téléphone'} • {selectedSupplier.address || 'Sans adresse'}</p>
                </div>
                <div className="text-right">
                  <span className="text-xs text-on-surface-variant block">Total Dette Fournisseur :</span>
                  <span className="text-lg font-black text-error font-mono tabular-nums">
                    {formatMoney(selectedSupplier.total_debt)}
                  </span>
                  {Number(selectedSupplier.credit_balance) > 0 && (
                    <span className="text-xs font-bold text-success font-mono block">
                      Crédit disponible : {formatMoney(selectedSupplier.credit_balance)}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setCreditSupplier(selectedSupplier)}
                  disabled={Number(selectedSupplier.credit_balance) <= 0 || Number(selectedSupplier.total_debt) <= 0}
                  className="min-h-[40px] px-3 rounded-xl bg-success/10 border border-success/30 text-success text-xs font-bold inline-flex items-center gap-1.5 hover:bg-success/20 disabled:opacity-40"
                >
                  <Wallet className="w-3.5 h-3.5" />
                  Appliquer le crédit
                </button>
                <button
                  type="button"
                  onClick={() => setStatementSupplier(selectedSupplier)}
                  className="min-h-[40px] px-3 rounded-xl bg-surface-container-high border border-surface-container-highest/60 text-on-surface text-xs font-bold inline-flex items-center gap-1.5 hover:bg-surface-container-highest"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Relevé fournisseur
                </button>
              </div>

              {/* FIFO Debt Repayment */}
              <div className="bg-error/20 p-3.5 rounded-xl border border-error/30 space-y-2">
                <span className="text-xs font-bold text-error block flex items-center gap-1.5">
                  <CreditCard className="w-3.5 h-3.5" />
                  Règlement Dette Fournisseur (FIFO)
                </span>
                <div className="flex gap-2">
                  <input
                    type="number"
                    step="0.001"
                    placeholder="Montant DT à payer"
                    value={supplierDebtPayAmount}
                    onChange={e => setSupplierDebtPayAmount(e.target.value)}
                    className="w-full text-xs font-bold font-mono px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-lg outline-none focus:ring-2 focus:ring-primary"
                  />
                  <button
                    type="button"
                    disabled={isPayingSupplierDebt}
                    onClick={handlePaySupplierDebt}
                    className="bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-bold px-4 py-2 rounded-lg text-xs shrink-0 transition-colors shadow-sm"
                  >
                    {isPayingSupplierDebt ? 'Paiement en cours...' : 'Payer Fournisseur'}
                  </button>
                </div>
              </div>

              {/* Open Debt Tickets Table */}
              <div className="space-y-2">
                <h4 className="text-xs font-bold text-on-surface-variant uppercase tracking-wide">
                  Billets de Dette Fournisseur en Cours
                </h4>
                <div className="border border-surface-container-highest/60 rounded-xl max-h-48 overflow-y-auto overflow-x-auto">
                  <table className="w-full text-left border-collapse text-pos-body min-w-[500px]">
                    <thead className="sticky top-0 bg-surface-container-high z-10 shadow-xs">
                      <tr className="bg-surface-container-high border-b border-surface-container-highest/60 font-bold text-on-surface-variant uppercase text-pos-caption">
                        <th className="py-2.5 px-3">N° Billet</th>
                        <th className="py-2.5 px-3">Date</th>
                        <th className="py-2.5 px-3">N° Achat</th>
                        <th className="py-2.5 px-3 text-right">Total Initial</th>
                        <th className="py-2.5 px-3 text-right">Reste Dû</th>
                        <th className="py-2.5 px-3 text-center">Statut</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-surface-container-highest/40">
                      {supplierTickets.map(t => (
                        <tr key={t.id} className="hover:bg-surface-container-high/40 transition-colors">
                          <td className="py-2 px-3 font-mono font-bold text-on-surface">{t.ticket_number}</td>
                          <td className="py-2 px-3 text-on-surface-variant font-mono text-pos-badge">{formatDate(t.date)}</td>
                          <td className="py-2 px-3 text-on-surface-variant font-mono text-pos-badge">{(t as any).purchase_number || '—'}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-on-surface">{formatMoney(t.total_amount)}</td>
                          <td className="py-2 px-3 text-right font-mono font-bold text-error tabular-nums">{formatMoney(t.remaining_amount)}</td>
                          <td className="py-2 px-3 text-center">
                            <span className={`px-1.5 py-0.5 rounded text-pos-badge font-bold ${
                              t.status === 'PAID' ? 'bg-success/20 text-success' : 'bg-error/20 text-error'
                            }`}>
                              {t.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                      {supplierTickets.length === 0 && (
                        <tr>
                          <td colSpan={6} className="p-4 text-center text-on-surface-variant">
                            Aucun billet de dette ouvert pour ce fournisseur.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          ) : (
            <div className="py-24 text-center text-on-surface-variant text-xs">
              Sélectionnez un fournisseur à gauche pour consulter son grand livre et enregistrer des paiements.
            </div>
          )}
        </div>
      </div>

      {/* Purchase History Table */}
      <div className="bg-surface-container rounded-2xl shadow-sm border border-surface-container-highest/60 overflow-hidden flex flex-col max-h-[calc(100vh-280px)]">
        <div className="px-5 py-3.5 border-b border-surface-container-highest/60 bg-surface-container-high flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2">
            <Truck className="w-4 h-4 text-success" />
            <h3 className="font-bold text-xs text-on-surface uppercase tracking-wider">
              Historique des Achats & Réceptions ({filteredPurchases.length})
            </h3>
          </div>
          <div className="relative w-64">
            <Search className="w-3.5 h-3.5 text-on-surface-variant/60 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Rechercher fournisseur, n°..."
              value={purchasesSearch}
              onChange={e => setPurchasesSearch(e.target.value)}
              className="w-full pl-8 pr-7 py-1.5 bg-surface-container border border-surface-container-highest/60 text-on-surface placeholder:text-on-surface-variant/60 rounded-xl text-xs outline-none focus:ring-2 focus:ring-primary"
            />
            {purchasesSearch && (
              <button
                type="button"
                onClick={() => setPurchasesSearch('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-on-surface-variant hover:text-on-surface"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
        <div className="overflow-x-auto overflow-y-auto flex-1">
          <table className="w-full text-left text-pos-body border-collapse min-w-[700px]">
            <thead className="sticky top-0 bg-surface-container-high z-10 shadow-xs">
              <tr className="bg-surface-container-high border-b border-surface-container-highest/60 text-on-surface-variant font-bold text-pos-caption uppercase">
                <th className="py-2.5 px-3">N° Achat</th>
                <th className="py-2.5 px-3">Date</th>
                <th className="py-2.5 px-3">Fournisseur</th>
                <th className="py-2.5 px-3 text-center">Origine</th>
                <th className="py-2.5 px-3 text-center">Articles</th>
                <th className="py-2.5 px-3 text-right">Total TTC</th>
                <th className="py-2.5 px-3 text-right">Payé</th>
                <th className="py-2.5 px-3 text-right">Dette Ajoutée</th>
                <th className="py-2.5 px-3 text-center">Statut</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-container-highest/40">
              {pagedPurchases.map(p => (
                <tr
                  key={p.id}
                  className="hover:bg-surface-container-high/40 transition-colors cursor-pointer"
                  onClick={() => setPurchaseDetailId(p.id)}
                  title="Voir le détail de l'achat"
                >
                  <td className="py-2 px-3 font-mono font-bold text-on-surface">{p.purchase_number}</td>
                  <td className="py-2 px-3 text-on-surface-variant font-mono text-pos-badge">{formatDate(p.date)}</td>
                  <td className="py-2 px-3 font-bold text-on-surface">{p.supplier_name}</td>
                  <td className="py-2 px-3 text-center">
                    <span className={`px-2 py-0.5 rounded text-pos-badge font-bold ${
                      p.has_invoice === 0 ? 'bg-warning/20 text-warning' : 'bg-success/20 text-success'
                    }`}>
                      {p.has_invoice === 0 ? 'Sans facture' : 'Avec facture'}
                    </span>
                  </td>
                  <td className="py-2 px-3 text-center font-mono font-semibold tabular-nums text-on-surface">{p.item_count || 1}</td>
                  <td className="py-2 px-3 text-right font-mono font-bold text-on-surface tabular-nums">{formatMoney(p.total_amount)}</td>
                  <td className="py-2 px-3 text-right font-mono font-bold text-success tabular-nums">{formatMoney(p.cash_paid)}</td>
                  <td className="py-2 px-3 text-right font-mono font-bold text-error tabular-nums">{formatMoney(p.debt_amount)}</td>
                  <td className="py-2 px-3 text-center">
                    <span className={`px-2 py-0.5 rounded text-pos-badge font-bold ${
                      p.payment_status === 'PAID' ? 'bg-success/20 text-success' : 'bg-warning/20 text-warning'
                    }`}>
                      {p.payment_status}
                    </span>
                  </td>
                </tr>
              ))}
              {purchasesHistory.length === 0 ? (
                <tr>
                  <td colSpan={9} className="p-8 text-center text-on-surface-variant">
                    Aucun achat enregistré. Cliquez sur « + Nouvel Achat » ci-dessus pour saisir une facture.
                  </td>
                </tr>
              ) : filteredPurchases.length === 0 ? (
                <tr>
                  <td colSpan={9} className="p-8 text-center text-on-surface-variant">
                    Aucun résultat pour cette recherche
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        {filteredPurchases.length > purchasesPageSize && (
          <div className="flex items-center justify-between gap-2 px-4 py-2 border-t border-surface-container-highest/60 text-pos-badge text-on-surface-variant shrink-0">
            <span>Page {safePurchasesPage + 1} / {purchasesPageCount} · {filteredPurchases.length} achats</span>
            <div className="flex gap-1.5">
              <button
                type="button"
                aria-label="Page précédente des achats"
                disabled={safePurchasesPage === 0}
                onClick={() => setPurchasesPage(page => Math.max(0, page - 1))}
                className="min-h-[36px] px-2.5 rounded-lg border border-surface-container-highest/60 font-bold disabled:opacity-40"
              >
                Précédent
              </button>
              <button
                type="button"
                aria-label="Page suivante des achats"
                disabled={safePurchasesPage + 1 >= purchasesPageCount}
                onClick={() => setPurchasesPage(page => Math.min(purchasesPageCount - 1, page + 1))}
                className="min-h-[36px] px-2.5 rounded-lg border border-surface-container-highest/60 font-bold disabled:opacity-40"
              >
                Suivant
              </button>
            </div>
          </div>
        )}
      </div>

      {/* New Purchase Modal */}
      <CreatePurchaseModal
        isOpen={isPurchaseModalOpen}
        onClose={() => setIsPurchaseModalOpen(false)}
        onSuccess={() => {
          onRefresh();
          onRefreshData();
          void loadPurchases();
        }}
        suppliers={suppliers}
        initialSupplierId={selectedSupplier?.id}
      />

      {/* Purchase Detail Modal (row click) */}
      <PurchaseDetailModal
        isOpen={Boolean(purchaseDetailId)}
        onClose={() => setPurchaseDetailId(null)}
        purchaseId={purchaseDetailId}
        onVoided={() => { void loadPurchases(); onRefresh(); onRefreshData(); }}
      />
      {confirmDeleteModal}

      <CsvImportModal
        isOpen={isSupplierImportOpen}
        kind="suppliers"
        onClose={() => setIsSupplierImportOpen(false)}
        onImported={() => {
          onRefreshData();
          onRefresh();
        }}
      />
      <CreateSupplierModal
        isOpen={isCreateSupplierOpen}
        onClose={() => {
          setIsCreateSupplierOpen(false);
          setSupplierToEdit(null);
        }}
        onSuccess={() => {
          onRefreshData();
          onRefresh();
        }}
        supplierToEdit={supplierToEdit}
      />

      <SupplierCreditModal
        isOpen={Boolean(creditSupplier)}
        supplier={creditSupplier}
        onClose={() => setCreditSupplier(null)}
        onApplied={() => {
          if (selectedSupplier) void handleSelectSupplierForTickets(selectedSupplier);
          onRefreshData();
          onRefresh();
        }}
      />

      <SupplierStatementModal
        isOpen={Boolean(statementSupplier)}
        supplierId={statementSupplier?.id || null}
        onClose={() => setStatementSupplier(null)}
      />
    </div>
  );
};

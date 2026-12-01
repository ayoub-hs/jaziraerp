import React, { useState, useEffect, useRef } from 'react';
import {
  AlertTriangle,
  CreditCard,
  Download,
  Edit2,
  Plus,
  Printer,
  Search,
  Trash2,
  Upload,
  Wallet,
  X
} from 'lucide-react';
import type { Customer, DebtTicket } from '../../../types/index.js';
import { formatMoney, formatDate } from '../../../utils/formatters.js';
import { useRequestKey } from '../../../hooks/useRequestKey.js';
import { useConfirmDelete } from '../../../hooks/useConfirmDelete.js';
import { CreateCustomerModal } from '../CreateCustomerModal.js';
import { CsvImportModal } from '../CsvImportModal.js';
import { CustomerStatementModal } from '../CustomerStatementModal.js';

interface CustomersTabProps {
  customers: Customer[];
  onRefreshData: () => void;
  onRefresh: () => void;
}

export const CustomersTab: React.FC<CustomersTabProps> = ({
  customers,
  onRefreshData,
  onRefresh
}) => {
  const customerPaymentKey = useRequestKey();
  const walletTopUpKey = useRequestKey();
  const { confirmDelete, confirmDeleteModal } = useConfirmDelete();
  const [customersSearch, setCustomersSearch] = useState('');
  const [customersOverdueOnly, setCustomersOverdueOnly] = useState(false);
  const [customersPage, setCustomersPage] = useState(0);
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [customerTickets, setCustomerTickets] = useState<DebtTicket[]>([]);
  const [debtPayAmount, setDebtPayAmount] = useState('');
  const [walletTopUpAmount, setWalletTopUpAmount] = useState('');
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [isPayingCustomerDebt, setIsPayingCustomerDebt] = useState(false);
  const isPayingCustomerDebtRef = useRef(false);
  const [isToppingUpWallet, setIsToppingUpWallet] = useState(false);
  const isToppingUpWalletRef = useRef(false);
  const [isCustomerStatementOpen, setIsCustomerStatementOpen] = useState(false);
  const [isCreateCustomerOpen, setIsCreateCustomerOpen] = useState(false);
  const [isCustomerImportOpen, setIsCustomerImportOpen] = useState(false);
  const [customerToEdit, setCustomerToEdit] = useState<Customer | null>(null);

  useEffect(() => {
    if (selectedCustomer) {
      const fresh = customers.find(c => c.id === selectedCustomer.id);
      if (fresh) setSelectedCustomer(fresh);
    }
  }, [customers]);

  const handleSelectCustomerForTickets = async (customer: Customer) => {
    setSelectedCustomer(customer);
    try {
      const res = await fetch(`/api/customers/${customer.id}/tickets`);
      if (res.ok) setCustomerTickets(await res.json());
    } catch (err) {
      console.warn('Failed to load customer tickets:', err);
    }
  };

  const handlePayCustomerDebt = async () => {
    if (isPayingCustomerDebtRef.current) return;
    if (!selectedCustomer) return;
    const amount = parseFloat(debtPayAmount);
    if (isNaN(amount) || amount <= 0) return;

    isPayingCustomerDebtRef.current = true;
    setIsPayingCustomerDebt(true);
    setActionNotice(null);
    try {
      const clientRequestId = customerPaymentKey.keyFor(JSON.stringify({
        customer_id: selectedCustomer.id,
        amount
      }));
      const res = await fetch(`/api/customers/${selectedCustomer.id}/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount, client_request_id: clientRequestId })
      });
      if (res.ok) {
        customerPaymentKey.clear();
        setActionNotice(`Règlement de dette de ${formatMoney(amount)} enregistré.`);
        setDebtPayAmount('');
        handleSelectCustomerForTickets(selectedCustomer);
        onRefreshData();
      } else {
        const data = await res.json().catch(() => ({}));
        setActionNotice(`Erreur : ${data.error || `Échec du paiement (${res.status})`}`);
      }
    } catch (err: any) {
      console.warn('Payment failed:', err);
      setActionNotice(`Erreur : ${err.message || 'Échec du paiement'}`);
    } finally {
      isPayingCustomerDebtRef.current = false;
      setIsPayingCustomerDebt(false);
    }
  };

  const handleTopUpWallet = async () => {
    if (isToppingUpWalletRef.current) return;
    if (!selectedCustomer) return;
    const amount = parseFloat(walletTopUpAmount);
    if (isNaN(amount) || amount <= 0) return;

    isToppingUpWalletRef.current = true;
    setIsToppingUpWallet(true);
    setActionNotice(null);
    try {
      const clientRequestId = walletTopUpKey.keyFor(JSON.stringify({
        customer_id: selectedCustomer.id,
        amount
      }));
      const res = await fetch(`/api/customers/${selectedCustomer.id}/wallet/top-up`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount, client_request_id: clientRequestId })
      });
      if (res.ok) {
        walletTopUpKey.clear();
        setActionNotice(`Portefeuille rechargé de ${formatMoney(amount)}.`);
        setWalletTopUpAmount('');
        onRefreshData();
      } else {
        const data = await res.json().catch(() => ({}));
        setActionNotice(`Erreur : ${data.error || `Échec de la recharge (${res.status})`}`);
      }
    } catch (err: any) {
      console.warn('Topup failed:', err);
      setActionNotice(`Erreur : ${err.message || 'Échec de la recharge'}`);
    } finally {
      isToppingUpWalletRef.current = false;
      setIsToppingUpWallet(false);
    }
  };

  const handleDeleteCustomer = (cust: Customer) => {
    confirmDelete({
      title: 'Supprimer le Client',
      itemName: cust.name,
      message: `Êtes-vous sûr de vouloir supprimer le client "${cust.name}" ? S'il a des ventes, billets de dette ou consignes passés, il sera désactivé en toute sécurité.`,
      onConfirm: async () => {
        const res = await fetch(`/api/customers/${cust.id}`, { method: 'DELETE' });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Échec de la suppression du client');
        }
        if (selectedCustomer?.id === cust.id) setSelectedCustomer(null);
        onRefreshData();
        onRefresh();
      }
    });
  };

  const overdueCustomersCount = customers.filter(c => !!c.has_overdue_tickets).length;
  const filteredCustomers = customers.filter(c => {
    if (customersOverdueOnly && !c.has_overdue_tickets) return false;
    if (customersSearch.trim()) {
      const q = customersSearch.toLowerCase().trim();
      const matchName = c.name?.toLowerCase().includes(q);
      const matchPhone = c.phone?.toLowerCase().includes(q);
      if (!matchName && !matchPhone) return false;
    }
    return true;
  });
  const customersPageSize = 20;
  const customersPageCount = Math.max(1, Math.ceil(filteredCustomers.length / customersPageSize));
  const safeCustomersPage = Math.min(customersPage, customersPageCount - 1);

  useEffect(() => {
    setCustomersPage(0);
  }, [customersSearch, customersOverdueOnly]);

  const pagedCustomers = filteredCustomers.slice(
    safeCustomersPage * customersPageSize,
    safeCustomersPage * customersPageSize + customersPageSize
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap justify-between items-center gap-3">
        <div>
          <h2 className="text-lg font-black text-on-surface">Comptes Clients & Billets de Dette</h2>
          <p className="text-xs text-on-surface-variant">Gestion des comptes clients, recharges de portefeuille et suivi des créances</p>
        </div>
        <div className="flex items-center gap-2">
        <button
          onClick={() => {
            setCustomerToEdit(null);
            setIsCreateCustomerOpen(true);
          }}
          className="flex items-center gap-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold px-3.5 py-2 rounded-xl shadow-sm transition-colors"
        >
          <Plus className="w-4 h-4" />
          + Nouveau Client
        </button>
          <button
            type="button"
            onClick={() => setIsCustomerImportOpen(true)}
            className="flex items-center gap-1.5 bg-surface-container-high border border-surface-container-highest/60 text-on-surface text-xs font-bold px-3.5 py-2 rounded-xl"
          >
            <Upload className="w-4 h-4" />
            Importer CSV
          </button>
        </div>
      </div>

      {actionNotice && (
        <div className="p-3 bg-success/10 text-success border border-success rounded-xl text-xs font-bold">
          {actionNotice}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Customer Directory */}
        <div className="lg:col-span-1 bg-surface-container rounded-2xl shadow-sm border border-surface-container-highest/60 p-3 space-y-2 max-h-96 overflow-y-auto">
          <h3 className="text-xs font-bold text-on-surface-variant uppercase tracking-wide px-1">
            Répertoire Clients
          </h3>
          <div className="flex items-center gap-2 mb-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-on-surface-variant/60 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Rechercher client, tél..."
                value={customersSearch}
                onChange={e => setCustomersSearch(e.target.value)}
                className="w-full pl-8 pr-7 py-1.5 bg-surface-container-high border border-surface-container-highest/60 rounded-xl text-xs text-on-surface placeholder:text-on-surface-variant/60 outline-none focus:ring-2 focus:ring-primary"
              />
              {customersSearch && (
                <button
                  type="button"
                  onClick={() => setCustomersSearch('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-on-surface-variant hover:text-on-surface"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setCustomersOverdueOnly(prev => !prev)}
              className={`flex items-center gap-1 text-pos-badge font-bold px-2.5 py-1.5 rounded-xl transition-colors border shrink-0 ${
                customersOverdueOnly
                  ? 'bg-rose-700 text-white border-error shadow-xs'
                  : 'bg-surface-container-high hover:bg-error/40 text-error border-error/40'
              }`}
              title="Afficher uniquement les clients avec dettes en retard"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>En retard ({overdueCustomersCount})</span>
            </button>
          </div>
          {pagedCustomers.map(c => (
            <div
              key={c.id}
              onClick={() => handleSelectCustomerForTickets(c)}
              className={`p-3 rounded-xl border cursor-pointer transition-all ${
                selectedCustomer?.id === c.id
                  ? 'border-primary bg-primary/10 shadow-sm'
                  : 'border-surface-container-highest/60 hover:bg-surface-container-high/60'
              }`}
            >
              <div className="flex justify-between items-start">
                <div>
                  <h4 className="font-bold text-xs text-on-surface">{c.name}</h4>
                  <div className="flex items-center gap-1.5 mt-0.5">
                    <span className="text-pos-badge font-bold px-1.5 py-0.5 rounded bg-surface-container-highest text-on-surface-variant">
                      {c.type}
                    </span>
                    {c.has_overdue_tickets && (
                      <span className="text-pos-badge font-bold px-1.5 py-0.5 rounded bg-error/20 text-error uppercase">
                        En retard
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setCustomerToEdit(c);
                      setIsCreateCustomerOpen(true);
                    }}
                    className="p-1 text-on-surface-variant hover:text-on-surface hover:bg-surface-container-highest rounded-lg transition-colors"
                    title="Modifier le client"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteCustomer(c);
                    }}
                    className="p-1 text-on-surface-variant/60 hover:text-error hover:bg-error/10 rounded-lg transition-colors"
                    title="Supprimer le client"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <div className="flex justify-between items-center mt-2 text-pos-badge">
                <span className="text-on-surface-variant">Portefeuille : {formatMoney(c.wallet_balance)}</span>
                <span className={`font-bold font-mono ${c.has_overdue_tickets ? 'text-error font-black' : c.total_debt ? 'text-warning' : 'text-on-surface-variant'}`}>
                  Dette : {formatMoney(c.total_debt)}
                </span>
              </div>
            </div>
          ))}
          {filteredCustomers.length === 0 && (
            <div className="p-6 text-center text-on-surface-variant text-xs">
              Aucun résultat pour cette recherche
            </div>
          )}
          {filteredCustomers.length > customersPageSize && (
            <div className="sticky bottom-0 bg-surface-container pt-2 flex items-center justify-between gap-2 text-pos-badge text-on-surface-variant border-t border-surface-container-highest/60">
              <span>Page {safeCustomersPage + 1} / {customersPageCount}</span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  aria-label="Page précédente des clients"
                  disabled={safeCustomersPage === 0}
                  onClick={() => setCustomersPage(page => Math.max(0, page - 1))}
                  className="min-h-[36px] px-2.5 rounded-lg border border-surface-container-highest/60 font-bold disabled:opacity-40"
                >
                  Précédent
                </button>
                <button
                  type="button"
                  aria-label="Page suivante des clients"
                  disabled={safeCustomersPage + 1 >= customersPageCount}
                  onClick={() => setCustomersPage(page => Math.min(customersPageCount - 1, page + 1))}
                  className="min-h-[36px] px-2.5 rounded-lg border border-surface-container-highest/60 font-bold disabled:opacity-40"
                >
                  Suivant
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Customer Detail & Actions */}
        <div className="lg:col-span-2 bg-surface-container rounded-2xl shadow-sm border border-surface-container-highest/60 p-5 space-y-4">
          {selectedCustomer ? (
            <>
              <div className="flex justify-between items-center border-b border-surface-container-highest/60 pb-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-black text-on-surface">{selectedCustomer.name}</h3>
                    <button
                      type="button"
                      onClick={() => setIsCustomerStatementOpen(true)}
                      className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-info/10 hover:bg-info/20 text-info border border-info/30 text-xs font-bold transition-colors cursor-pointer"
                      title="Consulter et imprimer le relevé de compte complet (A4 / PDF)"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>Imprimer / PDF</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsCustomerStatementOpen(true)}
                      className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-surface-container-high hover:bg-surface-container-highest text-on-surface-variant border border-surface-container-highest/60 text-xs font-bold transition-colors cursor-pointer"
                      title="Exporter le relevé au format CSV"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Exporter CSV</span>
                    </button>
                  </div>
                  <p className="text-xs text-on-surface-variant">{selectedCustomer.phone || 'Sans téléphone'} • {selectedCustomer.address || 'Sans adresse'}</p>
                </div>
                <div className="text-right">
                  <span className="text-xs text-on-surface-variant block">Dette Totale Ouverte :</span>
                  <span className="text-lg font-black text-warning font-mono tabular-nums">
                    {formatMoney(selectedCustomer.total_debt)}
                  </span>
                </div>
              </div>

              {/* Debt & Wallet Operations */}
              <div className="grid grid-cols-2 gap-4">
                {/* FIFO Debt Repayment */}
                <div className="bg-warning/20 p-3 rounded-xl border border-warning/30 space-y-2">
                  <span className="text-xs font-bold text-warning block flex items-center gap-1">
                    <CreditCard className="w-3.5 h-3.5" />
                    Règlement de Dette (FIFO)
                  </span>
                  <div className="flex gap-2">
                    <input
                      type="number"
                      step="0.001"
                      placeholder="Montant DT"
                      value={debtPayAmount}
                      onChange={e => setDebtPayAmount(e.target.value)}
                      className="w-full text-xs font-bold font-mono px-2 py-1.5 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-lg outline-none focus:ring-2 focus:ring-primary"
                    />
                    <button
                      type="button"
                      disabled={isPayingCustomerDebt}
                      onClick={handlePayCustomerDebt}
                      className="bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-on-warning-container font-bold px-3 py-1.5 rounded-lg text-xs shrink-0 transition-colors"
                    >
                      {isPayingCustomerDebt ? 'Règlement...' : 'Régler'}
                    </button>
                  </div>
                  <p className="text-[10px] text-warning/70 leading-snug">
                    Paiement en espèces : enregistrez aussi une entrée de caisse pour équilibrer le tiroir.
                  </p>
                </div>

                {/* Wallet Top-up */}
                <div className="bg-purple-950/20 p-3 rounded-xl border border-purple-500/30 space-y-2">
                  <span className="text-xs font-bold text-purple-300 block flex items-center gap-1">
                    <Wallet className="w-3.5 h-3.5" />
                    Recharger le Portefeuille Client
                  </span>
                  <div className="flex gap-2">
                    <input
                      type="number"
                      step="0.001"
                      placeholder="Montant DT"
                      value={walletTopUpAmount}
                      onChange={e => setWalletTopUpAmount(e.target.value)}
                      className="w-full text-xs font-bold font-mono px-2 py-1.5 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-lg outline-none focus:ring-2 focus:ring-primary"
                    />
                    <button
                      type="button"
                      disabled={isToppingUpWallet}
                      onClick={handleTopUpWallet}
                      className="bg-purple-600 hover:bg-purple-700 disabled:opacity-50 text-white font-bold px-3 py-1.5 rounded-lg text-xs shrink-0 transition-colors"
                    >
                      {isToppingUpWallet ? 'Recharge...' : 'Recharger'}
                    </button>
                  </div>
                </div>
              </div>

              {/* Open Debt Tickets Table */}
              <div className="space-y-2">
                <h4 className="text-xs font-bold text-on-surface-variant uppercase tracking-wide">
                  Billets de Dette en Cours
                </h4>
                <div className="border border-surface-container-highest/60 rounded-xl max-h-48 overflow-y-auto overflow-x-auto">
                  <table className="w-full text-left border-collapse text-pos-body min-w-[500px]">
                    <thead className="sticky top-0 bg-surface-container-high z-10 shadow-xs">
                      <tr className="bg-surface-container-high border-b border-surface-container-highest/60 font-bold text-on-surface-variant uppercase text-pos-caption">
                        <th className="py-2.5 px-3">N° Billet</th>
                        <th className="py-2.5 px-3">Date</th>
                        <th className="py-2.5 px-3 text-right">Total Initial</th>
                        <th className="py-2.5 px-3 text-right">Reste Dû</th>
                        <th className="py-2.5 px-3 text-center">Statut</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-surface-container-highest/40">
                      {customerTickets.map(t => (
                        <tr key={t.id} className="hover:bg-surface-container-high/40 transition-colors">
                          <td className="py-2 px-3 font-mono font-bold text-on-surface">{t.ticket_number}</td>
                          <td className="py-2 px-3 text-on-surface-variant font-mono text-pos-badge">{formatDate(t.date)}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-on-surface">{formatMoney(t.total_amount)}</td>
                          <td className="py-2 px-3 text-right font-mono font-bold text-warning tabular-nums">{formatMoney(t.remaining_amount)}</td>
                          <td className="py-2 px-3 text-center">
                            <span className={`px-1.5 py-0.5 rounded text-pos-badge font-bold ${
                              t.is_overdue ? 'bg-error/20 text-error' : 'bg-warning/20 text-warning'
                            }`}>
                              {t.is_overdue ? 'En retard (>30j)' : t.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                      {customerTickets.length === 0 && (
                        <tr>
                          <td colSpan={5} className="p-4 text-center text-on-surface-variant">
                            Aucun billet de dette ouvert pour ce client.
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
              Sélectionnez un client à gauche pour consulter ses billets et enregistrer des règlements.
            </div>
          )}
        </div>
      </div>
      {confirmDeleteModal}

      <CsvImportModal
        isOpen={isCustomerImportOpen}
        kind="customers"
        onClose={() => setIsCustomerImportOpen(false)}
        onImported={() => {
          onRefreshData();
          onRefresh();
        }}
      />
      <CreateCustomerModal
        isOpen={isCreateCustomerOpen}
        onClose={() => {
          setIsCreateCustomerOpen(false);
          setCustomerToEdit(null);
        }}
        onSuccess={() => {
          onRefreshData();
          onRefresh();
        }}
        customerToEdit={customerToEdit}
      />

      <CustomerStatementModal
        isOpen={isCustomerStatementOpen}
        onClose={() => setIsCustomerStatementOpen(false)}
        customer={selectedCustomer}
      />
    </div>
  );
};

import React, { useState, useEffect, useCallback } from 'react';
import {
  ArrowUpRight,
  ArrowDownLeft,
  Plus,
  Edit2,
  Trash2,
  Users,
  History
} from 'lucide-react';
import type {
  ContainerType,
  Customer,
  CustomerContainerLoan,
  ContainerTransaction
} from '../../../types/index.js';
import { formatDateTime } from '../../../utils/formatters.js';
import { useConfirmDelete } from '../../../hooks/useConfirmDelete.js';
import { CreateContainerModal } from '../CreateContainerModal.js';
import { ContainerTransactionModal } from '../ContainerTransactionModal.js';

interface ContainersTabProps {
  containerTypes: ContainerType[];
  customers: Customer[];
  onRefreshData: () => void;
  readOnly?: boolean;
}

export const ContainersTab: React.FC<ContainersTabProps> = ({
  containerTypes,
  customers,
  onRefreshData,
  readOnly = false
}) => {
  const { confirmDelete, confirmDeleteModal } = useConfirmDelete();
  const [customerContainerLoans, setCustomerContainerLoans] = useState<CustomerContainerLoan[]>([]);
  const [containerTransactions, setContainerTransactions] = useState<ContainerTransaction[]>([]);
  const [isCreateContainerOpen, setIsCreateContainerOpen] = useState(false);
  const [containerTypeToEdit, setContainerTypeToEdit] = useState<ContainerType | null>(null);
  const [isContainerTxOpen, setIsContainerTxOpen] = useState(false);
  const [containerTxInitialAction, setContainerTxInitialAction] = useState<'GIVE' | 'RETURN'>('GIVE');
  const [containerTxInitialCustomerId, setContainerTxInitialCustomerId] = useState<string | null>(null);
  const [containerTxInitialContainerTypeId, setContainerTxInitialContainerTypeId] = useState<string | null>(null);

  const loadContainerData = useCallback(async () => {
    try {
      const [loansRes, txsRes] = await Promise.all([
        fetch('/api/containers/loans'),
        fetch('/api/containers/transactions')
      ]);
      if (loansRes.ok) setCustomerContainerLoans(await loansRes.json());
      if (txsRes.ok) setContainerTransactions(await txsRes.json());
    } catch (err) {
      console.warn('Failed to load container data:', err);
    }
  }, []);

  useEffect(() => {
    loadContainerData();
  }, [loadContainerData]);

  const refresh = () => {
    onRefreshData();
    loadContainerData();
  };

  const handleDeleteContainerType = (ct: ContainerType) => {
    confirmDelete({
      title: 'Supprimer le Type de Contenant',
      itemName: ct.name,
      message: `Êtes-vous sûr de vouloir supprimer "${ct.name}" ? S'il est actuellement prêté ou lié à des produits, il sera désactivé en toute sécurité.`,
      onConfirm: async () => {
        const res = await fetch(`/api/containers/types/${ct.id}`, { method: 'DELETE' });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Échec de la suppression du type de contenant');
        }
        refresh();
      }
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap justify-between items-center gap-3">
        <div>
          <h2 className="text-lg font-black text-on-surface">Suivi des Consignes & Emballages</h2>
          <p className="text-xs text-on-surface-variant">Suivi des consignes, prêts de contenants aux clients et retours</p>
        </div>
        <div className="flex items-center gap-2">
          {!readOnly && (
            <>
              <button
                onClick={() => {
                  setContainerTxInitialAction('GIVE');
                  setContainerTxInitialCustomerId(null);
                  setContainerTxInitialContainerTypeId(null);
                  setIsContainerTxOpen(true);
                }}
                className="flex items-center gap-1.5 bg-amber-700 hover:bg-amber-800 text-white font-bold px-3.5 py-2 rounded-xl text-xs shadow transition-colors"
              >
                <ArrowUpRight className="w-4 h-4" />
                Prêter / Retourner
              </button>
              <button
                onClick={() => {
                  setContainerTypeToEdit(null);
                  setIsCreateContainerOpen(true);
                }}
                className="flex items-center gap-1.5 bg-emerald-700 hover:bg-emerald-800 text-white font-bold px-3.5 py-2 rounded-xl text-xs shadow transition-colors"
              >
                <Plus className="w-4 h-4" />
                + Nouveau Type de Contenant
              </button>
            </>
          )}
        </div>
      </div>

      {/* Container Types Stock Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {containerTypes.map(ct => (
          <div key={ct.id} className="bg-surface-container p-4 rounded-2xl shadow-sm border border-surface-container-highest/60 flex flex-col justify-between">
            <div>
              <div className="flex justify-between items-start">
                <div>
                  <span className="text-pos-badge font-bold text-on-surface-variant uppercase tracking-tight">Type de Contenant</span>
                  <h3 className="font-bold text-on-surface text-sm mt-0.5">{ct.name}</h3>
                </div>
                {!readOnly && (
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => {
                        setContainerTypeToEdit(ct);
                        setIsCreateContainerOpen(true);
                      }}
                      className="p-1 text-on-surface-variant hover:text-on-surface hover:bg-surface-container-highest rounded-lg transition-colors"
                      title="Modifier le type de contenant"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => handleDeleteContainerType(ct)}
                      className="p-1 text-on-surface-variant/60 hover:text-error hover:bg-error/10 rounded-lg transition-colors"
                      title="Supprimer le type de contenant"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
              <div className="mt-3 flex justify-between items-center text-xs">
                <span className="text-on-surface-variant">Stock en Boutique (Vide) :</span>
                <span className="font-black font-mono text-success tabular-nums">{ct.stock_quantity}</span>
              </div>
              <div className="mt-1 flex justify-between items-center text-xs">
                <span className="text-on-surface-variant">Prêté aux Clients :</span>
                <span className="font-black font-mono text-warning tabular-nums">{ct.total_loaned_out || 0}</span>
              </div>
            </div>
            {!readOnly && (
              <div className="mt-4 pt-2.5 border-t border-surface-container-highest/40 flex items-center gap-2">
                <button
                  onClick={() => {
                    setContainerTxInitialAction('GIVE');
                    setContainerTxInitialContainerTypeId(ct.id);
                    setIsContainerTxOpen(true);
                  }}
                  className="flex-1 py-1.5 px-2 bg-warning/20 hover:bg-warning/30 text-warning font-bold text-pos-badge rounded-lg transition-colors flex items-center justify-center gap-1 border border-warning/30"
                >
                  <ArrowUpRight className="w-3 h-3" />
                  Prêter
                </button>
                <button
                  onClick={() => {
                    setContainerTxInitialAction('RETURN');
                    setContainerTxInitialContainerTypeId(ct.id);
                    setIsContainerTxOpen(true);
                  }}
                  className="flex-1 py-1.5 px-2 bg-success/20 hover:bg-success/30 text-success font-bold text-pos-badge rounded-lg transition-colors flex items-center justify-center gap-1 border border-success/30"
                >
                  <ArrowDownLeft className="w-3 h-3" />
                  Retour
                </button>
              </div>
            )}
          </div>
        ))}
        {containerTypes.length === 0 && (
          <div className="sm:col-span-3 p-8 text-center text-on-surface-variant text-xs bg-surface-container rounded-2xl border border-surface-container-highest/60">
            Aucun type de contenant défini. Cliquez sur « + Nouveau Type de Contenant » ci-dessus pour en ajouter un.
          </div>
        )}
      </div>

      {/* Active Customer Loans Table */}
      <div className="bg-surface-container rounded-2xl shadow-sm border border-surface-container-highest/60 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-surface-container-highest/60 bg-surface-container-high flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-success" />
            <h3 className="font-bold text-xs text-on-surface uppercase tracking-wider">
              Prêts de Contenants en Cours ({customerContainerLoans.length})
            </h3>
          </div>
        </div>
        {customerContainerLoans.length === 0 ? (
          <div className="p-6 text-center text-xs text-on-surface-variant">
            Aucun prêt de contenant en cours. Tous les contenants sont restitués.
          </div>
        ) : (
          <div className="overflow-x-auto max-h-72 overflow-y-auto">
            <table className="w-full text-left text-pos-body border-collapse min-w-[500px]">
              <thead className="sticky top-0 bg-surface-container-high z-10 shadow-xs">
                <tr className="bg-surface-container-high border-b border-surface-container-highest/60 text-on-surface-variant font-bold text-pos-caption uppercase">
                  <th className="py-2.5 px-3">Client</th>
                  <th className="py-2.5 px-3">Type de Contenant</th>
                  <th className="py-2.5 px-3 text-center">Quantité Due</th>
                  <th className="py-2.5 px-3 text-right">Action Rapide</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-container-highest/40">
                {customerContainerLoans.map(loan => (
                  <tr key={`${loan.customer_id}-${loan.container_type_id}`} className="hover:bg-surface-container-high/40 transition-colors">
                    <td className="py-2 px-3 font-bold text-on-surface">{loan.customer_name}</td>
                    <td className="py-2 px-3 text-on-surface-variant">{loan.container_type_name || loan.container_name}</td>
                    <td className="py-2 px-3 text-center font-bold font-mono text-warning tabular-nums">{loan.quantity_owed}</td>
                    <td className="py-2 px-3 text-right">
                      {readOnly ? (
                        <span className="text-on-surface-variant">—</span>
                      ) : (
                        <button
                          onClick={() => {
                            setContainerTxInitialAction('RETURN');
                            setContainerTxInitialCustomerId(loan.customer_id);
                            setContainerTxInitialContainerTypeId(loan.container_type_id);
                            setIsContainerTxOpen(true);
                          }}
                          className="py-1 px-3 bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-pos-badge rounded-lg transition-colors inline-flex items-center gap-1"
                        >
                          <ArrowDownLeft className="w-3 h-3" />
                          Retourner
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Recent Container Movement History */}
      <div className="bg-surface-container rounded-2xl shadow-sm border border-surface-container-highest/60 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-surface-container-highest/60 bg-surface-container-high flex items-center justify-between">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-on-surface-variant" />
            <h3 className="font-bold text-xs text-on-surface uppercase tracking-wider">
              Journal des Mouvements de Consignes ({containerTransactions.length})
            </h3>
          </div>
        </div>
        {containerTransactions.length === 0 ? (
          <div className="p-6 text-center text-xs text-on-surface-variant">
            Aucun mouvement de consigne enregistré.
          </div>
        ) : (
          <div className="max-h-72 overflow-y-auto overflow-x-auto">
            <table className="w-full text-left text-pos-body border-collapse min-w-[500px]">
              <thead className="sticky top-0 bg-surface-container-high z-10 shadow-xs">
                <tr className="bg-surface-container-high border-b border-surface-container-highest/60 text-on-surface-variant font-bold text-pos-caption uppercase">
                  <th className="py-2.5 px-3">Date</th>
                  <th className="py-2.5 px-3">Client</th>
                  <th className="py-2.5 px-3">Contenant</th>
                  <th className="py-2.5 px-3 text-center">Opération</th>
                  <th className="py-2.5 px-3 text-center">Quantité</th>
                  <th className="py-2.5 px-3">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-container-highest/40">
                {containerTransactions.map(tx => (
                  <tr key={tx.id} className="hover:bg-surface-container-high/40 transition-colors">
                    <td className="py-2 px-3 text-on-surface-variant font-mono text-pos-badge">{formatDateTime(tx.date || tx.created_at)}</td>
                    <td className="py-2 px-3 font-bold text-on-surface">{tx.customer_name}</td>
                    <td className="py-2 px-3 text-on-surface-variant">{tx.container_type_name}</td>
                    <td className="py-2 px-3 text-center">
                      <span className={`px-2 py-0.5 rounded text-pos-badge font-bold ${
                        tx.action === 'GIVE'
                          ? 'bg-warning/20 text-warning'
                          : 'bg-success/20 text-success'
                      }`}>
                        {tx.action === 'GIVE' ? 'PRÊT (GIVE)' : 'RETOUR (RETURN)'}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-center font-bold font-mono text-on-surface tabular-nums">{tx.quantity}</td>
                    <td className="py-2 px-3 text-on-surface-variant text-pos-badge">{tx.notes || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {confirmDeleteModal}

      <CreateContainerModal
        isOpen={isCreateContainerOpen}
        onClose={() => {
          setIsCreateContainerOpen(false);
          setContainerTypeToEdit(null);
        }}
        onSuccess={refresh}
        containerTypeToEdit={containerTypeToEdit}
      />

      <ContainerTransactionModal
        isOpen={isContainerTxOpen}
        onClose={() => setIsContainerTxOpen(false)}
        onSuccess={refresh}
        customers={customers}
        containerTypes={containerTypes}
        initialAction={containerTxInitialAction}
        initialCustomerId={containerTxInitialCustomerId}
        initialContainerTypeId={containerTxInitialContainerTypeId}
      />
    </div>
  );
};

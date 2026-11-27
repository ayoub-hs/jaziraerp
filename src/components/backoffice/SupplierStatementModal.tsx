import React, { useEffect, useState } from 'react';
import { AlertCircle, FileText, Printer, X } from 'lucide-react';
import { formatDate, formatMoney } from '../../utils/formatters.js';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';

interface SupplierStatementEntry {
  id: string;
  entry_type: 'PURCHASE' | 'PAYMENT' | 'PURCHASE_RETURN' | string;
  reference: string;
  date: string;
  description: string;
  debit: number;
  credit: number;
  running_balance: number;
}

interface SupplierStatementData {
  supplier: {
    id: string;
    name: string;
    phone?: string | null;
    address?: string | null;
    matricule_fiscal?: string | null;
  };
  entries: SupplierStatementEntry[];
  summary: {
    purchase_total: number;
    payment_total: number;
    return_total: number;
    total_debit: number;
    total_credit: number;
    document_net: number;
    open_debt: number;
    credit_balance: number;
    net_position: number;
    reconciled: boolean;
  };
}

interface SupplierStatementModalProps {
  isOpen: boolean;
  supplierId: string | null;
  onClose: () => void;
}

const ENTRY_LABELS: Record<string, string> = {
  PURCHASE: 'Achat',
  PAYMENT: 'Règlement',
  PURCHASE_RETURN: 'Avoir fournisseur'
};

export const SupplierStatementModal: React.FC<SupplierStatementModalProps> = ({
  isOpen,
  supplierId,
  onClose
}) => {
  useModalScanPause(isOpen);
  useBackButton(() => {
    if (isOpen) {
      onClose();
      return true;
    }
    return false;
  }, isOpen);

  const [data, setData] = useState<SupplierStatementData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !supplierId) {
      setData(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(`/api/suppliers/${supplierId}/statement`)
      .then(async res => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || 'Relevé fournisseur introuvable.');
        return body as SupplierStatementData;
      })
      .then(body => {
        if (!cancelled) setData(body);
      })
      .catch(err => {
        if (!cancelled) setError(err.message || 'Impossible de charger le relevé fournisseur.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, supplierId]);

  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 print:static print:block print:bg-white print:p-0">
      <div ref={dialogRef} role="dialog" aria-modal="true" className="bg-surface-container text-on-surface rounded-2xl shadow-2xl max-w-4xl w-full max-h-[92vh] overflow-y-auto border border-surface-container-highest/60 print:max-w-none print:max-h-none print:overflow-visible print:border-0 print:shadow-none print:bg-white">
        <div className="flex items-center justify-between px-5 py-3 border-b border-surface-container-highest/60 print:hidden">
          <h2 className="text-sm font-black flex items-center gap-2">
            <FileText className="w-4 h-4 text-emerald-400" />
            Relevé fournisseur {data?.supplier?.name || ''}
          </h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              disabled={!data}
              className="min-h-[44px] px-3 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
            >
              <Printer className="w-4 h-4" />
              Imprimer / PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg hover:bg-surface-container-high"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {loading && (
          <div className="p-8 text-center text-sm text-on-surface-variant">Chargement du relevé…</div>
        )}
        {error && (
          <div className="m-4 p-3 rounded-xl bg-error-container/30 border border-error/30 text-error text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4" />
            {error}
          </div>
        )}

        {data && (
          <div className="printable-document bg-white text-black p-8 space-y-5 text-xs font-serif">
            <div className="flex items-start justify-between border-b border-slate-400 pb-4">
              <div>
                <h1 className="text-lg font-black uppercase tracking-wide">Relevé fournisseur</h1>
                <div className="font-bold">{data.supplier.name}</div>
                {data.supplier.address && <div>{data.supplier.address}</div>}
                {data.supplier.phone && <div>Tél : {data.supplier.phone}</div>}
                {data.supplier.matricule_fiscal && <div>MF : {data.supplier.matricule_fiscal}</div>}
              </div>
              <div className="text-right">
                <div>Édité le {formatDate(new Date().toISOString())}</div>
                <div className="mt-2 font-bold">Solde net : <span className="font-mono">{formatMoney(data.summary.net_position)}</span></div>
              </div>
            </div>

            <div className="grid grid-cols-4 gap-2 text-center">
              <div className="border border-slate-300 p-2">
                <div className="text-[10px] uppercase text-slate-500">Achats</div>
                <div className="font-mono font-bold">{formatMoney(data.summary.purchase_total)}</div>
              </div>
              <div className="border border-slate-300 p-2">
                <div className="text-[10px] uppercase text-slate-500">Règlements</div>
                <div className="font-mono font-bold">{formatMoney(data.summary.payment_total)}</div>
              </div>
              <div className="border border-slate-300 p-2">
                <div className="text-[10px] uppercase text-slate-500">Avoirs / retours</div>
                <div className="font-mono font-bold">{formatMoney(data.summary.return_total)}</div>
              </div>
              <div className="border border-slate-300 p-2">
                <div className="text-[10px] uppercase text-slate-500">Dette ouverte</div>
                <div className="font-mono font-bold">{formatMoney(data.summary.open_debt)}</div>
              </div>
            </div>

            <table className="w-full border-collapse border border-slate-800">
              <thead>
                <tr className="bg-slate-100">
                  <th className="border border-slate-800 p-2 text-left">Date</th>
                  <th className="border border-slate-800 p-2 text-left">Type</th>
                  <th className="border border-slate-800 p-2 text-left">Référence</th>
                  <th className="border border-slate-800 p-2 text-left">Libellé</th>
                  <th className="border border-slate-800 p-2 text-right">Débit</th>
                  <th className="border border-slate-800 p-2 text-right">Crédit</th>
                  <th className="border border-slate-800 p-2 text-right">Solde</th>
                </tr>
              </thead>
              <tbody>
                {data.entries.map(entry => (
                  <tr key={`${entry.entry_type}-${entry.id}`}>
                    <td className="border border-slate-800 p-2">{formatDate(entry.date)}</td>
                    <td className="border border-slate-800 p-2">{ENTRY_LABELS[entry.entry_type] || entry.entry_type}</td>
                    <td className="border border-slate-800 p-2 font-mono">{entry.reference}</td>
                    <td className="border border-slate-800 p-2">{entry.description}</td>
                    <td className="border border-slate-800 p-2 text-right font-mono">{entry.debit ? formatMoney(entry.debit) : '—'}</td>
                    <td className="border border-slate-800 p-2 text-right font-mono">{entry.credit ? formatMoney(entry.credit) : '—'}</td>
                    <td className="border border-slate-800 p-2 text-right font-mono font-bold">{formatMoney(entry.running_balance)}</td>
                  </tr>
                ))}
                {data.entries.length === 0 && (
                  <tr>
                    <td colSpan={7} className="border border-slate-800 p-4 text-center text-slate-500">
                      Aucun mouvement fournisseur.
                    </td>
                  </tr>
                )}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={4} className="border border-slate-800 p-2 text-right font-bold">Totaux</td>
                  <td className="border border-slate-800 p-2 text-right font-mono font-bold">{formatMoney(data.summary.total_debit)}</td>
                  <td className="border border-slate-800 p-2 text-right font-mono font-bold">{formatMoney(data.summary.total_credit)}</td>
                  <td className="border border-slate-800 p-2 text-right font-mono font-black">{formatMoney(data.summary.net_position)}</td>
                </tr>
              </tfoot>
            </table>

            <div className="grid grid-cols-2 gap-6">
              <div className="space-y-1">
                <div>Crédit disponible : <span className="font-mono font-bold">{formatMoney(data.summary.credit_balance)}</span></div>
                <div>Solde documentaire : <span className="font-mono font-bold">{formatMoney(data.summary.document_net)}</span></div>
                {!data.summary.reconciled && (
                  <div className="font-bold text-rose-700">
                    Attention : le solde documentaire ne correspond pas à la dette ouverte moins le crédit.
                  </div>
                )}
              </div>
              <div className="text-right space-y-12">
                <div className="font-bold">Signature et cachet</div>
                <div className="border-b border-dotted border-slate-400 ml-auto w-40"></div>
              </div>
            </div>

            <div className="text-[10px] text-slate-500 border-t border-slate-300 pt-2">
              Document de gestion généré par le logiciel. Les avoirs fournisseur sont des documents internes à valider avec le fournisseur.
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

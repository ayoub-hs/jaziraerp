import React, { useEffect, useState } from 'react';
import { AlertCircle, FileText, Printer, X } from 'lucide-react';
import type { PurchaseReturn } from '../../types/index.js';
import { formatDate, formatMoney } from '../../utils/formatters.js';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';

interface PurchaseReturnPrintModalProps {
  isOpen: boolean;
  returnId: string | null;
  onClose: () => void;
}

export const PurchaseReturnPrintModal: React.FC<PurchaseReturnPrintModalProps> = ({
  isOpen,
  returnId,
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

  const [note, setNote] = useState<PurchaseReturn | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !returnId) {
      setNote(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(`/api/purchase-returns/${returnId}`)
      .then(async res => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Avoir fournisseur introuvable.');
        return data as PurchaseReturn;
      })
      .then(data => {
        if (!cancelled) setNote(data);
      })
      .catch(err => {
        if (!cancelled) setError(err.message || 'Impossible de charger l’avoir fournisseur.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, returnId]);

  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 print:static print:block print:bg-white print:p-0">
      <div ref={dialogRef} role="dialog" aria-modal="true" className="bg-surface-container text-on-surface rounded-2xl shadow-2xl max-w-3xl w-full max-h-[92vh] overflow-y-auto border border-surface-container-highest/60 print:max-w-none print:max-h-none print:overflow-visible print:border-0 print:shadow-none print:bg-white">
        <div className="flex items-center justify-between px-5 py-3 border-b border-surface-container-highest/60 print:hidden">
          <h2 className="text-sm font-black flex items-center gap-2">
            <FileText className="w-4 h-4 text-emerald-400" />
            Avoir fournisseur {note?.return_number || ''}
          </h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              disabled={!note}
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
          <div className="p-8 text-center text-sm text-on-surface-variant">Chargement de l’avoir…</div>
        )}
        {error && (
          <div className="m-4 p-3 rounded-xl bg-error-container/30 border border-error/30 text-error text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4" />
            {error}
          </div>
        )}

        {note && (
          <div className="printable-document bg-white text-black p-8 space-y-5 text-xs font-serif">
            <div className="flex items-start justify-between border-b border-slate-400 pb-4">
              <div className="space-y-0.5">
                <h1 className="text-lg font-black uppercase tracking-wide">{note.shop_name}</h1>
                {note.shop_address && <div>{note.shop_address}</div>}
                {note.shop_phone && <div>Tél : {note.shop_phone}</div>}
                {note.shop_tax_id && <div>MF : {note.shop_tax_id}</div>}
              </div>
              <div className="text-right space-y-1">
                <h2 className="text-xl font-black uppercase tracking-widest">AVOIR FOURNISSEUR</h2>
                <div className="font-mono font-bold">{note.return_number}</div>
                <div>Date : {formatDate(note.date)}</div>
                <div>Achat d’origine : <span className="font-mono font-bold">{note.purchase_number}</span></div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-6">
              <div>
                <div className="font-bold uppercase underline mb-1">Fournisseur</div>
                <div className="font-bold">{note.supplier_name}</div>
                {note.supplier_address && <div>{note.supplier_address}</div>}
                {note.supplier_tax_id && <div>MF : {note.supplier_tax_id}</div>}
              </div>
              <div>
                <div className="font-bold uppercase underline mb-1">Références</div>
                <div>Avoir : <span className="font-mono">{note.return_number}</span></div>
                <div>Achat : <span className="font-mono">{note.purchase_number}</span> du {formatDate(note.purchase_date)}</div>
                <div>Motif : {note.reason}</div>
              </div>
            </div>

            <table className="w-full border-collapse border border-slate-800">
              <thead>
                <tr className="bg-slate-100">
                  <th className="border border-slate-800 p-2 text-left">Désignation</th>
                  <th className="border border-slate-800 p-2 text-right">Qté</th>
                  <th className="border border-slate-800 p-2 text-right">P.U. HT</th>
                  <th className="border border-slate-800 p-2 text-right">Total HT</th>
                  <th className="border border-slate-800 p-2 text-right">Taxes</th>
                  <th className="border border-slate-800 p-2 text-right">Total TTC</th>
                </tr>
              </thead>
              <tbody>
                {(note.items || []).map(item => (
                  <tr key={item.id}>
                    <td className="border border-slate-800 p-2">{item.item_name}</td>
                    <td className="border border-slate-800 p-2 text-right font-mono">{item.quantity_returned}</td>
                    <td className="border border-slate-800 p-2 text-right font-mono">{formatMoney(item.unit_cost)}</td>
                    <td className="border border-slate-800 p-2 text-right font-mono">{formatMoney(item.subtotal_ht)}</td>
                    <td className="border border-slate-800 p-2 text-right font-mono">{formatMoney(item.tax_total)}</td>
                    <td className="border border-slate-800 p-2 text-right font-mono font-bold">{formatMoney(item.line_total_ttc)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={3} className="border border-slate-800 p-2 text-right font-bold">Total HT</td>
                  <td className="border border-slate-800 p-2 text-right font-mono">{formatMoney(note.subtotal_ht)}</td>
                  <td className="border border-slate-800 p-2 text-right font-mono">{formatMoney(note.tax_amount)}</td>
                  <td className="border border-slate-800 p-2 text-right font-mono font-black">{formatMoney(note.total_ttc)}</td>
                </tr>
              </tfoot>
            </table>

            <div className="grid grid-cols-2 gap-6">
              <div className="space-y-1">
                <div className="font-bold uppercase underline">Imputation</div>
                <div>Réduction de dette : <span className="font-mono font-bold">{formatMoney(note.debt_reduced)}</span></div>
                <div>Crédit fournisseur : <span className="font-mono font-bold">{formatMoney(note.credit_added)}</span></div>
                {note.notes && <div className="italic pt-1">Note : {note.notes}</div>}
              </div>
              <div className="text-right space-y-12">
                <div className="font-bold">Signature et cachet</div>
                <div className="border-b border-dotted border-slate-400 ml-auto w-40"></div>
              </div>
            </div>

            <div className="text-[10px] text-slate-500 border-t border-slate-300 pt-2">
              Document interne généré par le logiciel. À valider avec le fournisseur avant tout traitement comptable définitif.
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

import React, { useEffect, useState } from 'react';
import { X, Printer, FileText, AlertCircle, Ban } from 'lucide-react';
import type { CreditNote } from '../../types/index.js';
import { formatMoney, formatDate } from '../../utils/formatters.js';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { DocumentCancelModal } from './DocumentCancelModal.js';
import { isAdminAuthenticated } from '../../services/adminSession.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';

interface CreditNotePrintModalProps {
  isOpen: boolean;
  creditNoteId: string | null;
  onClose: () => void;
}

export const CreditNotePrintModal: React.FC<CreditNotePrintModalProps> = ({
  isOpen,
  creditNoteId,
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

  const [note, setNote] = useState<CreditNote | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    if (!isOpen || !creditNoteId) {
      setNote(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(`/api/credit-notes/${creditNoteId}`)
      .then(async res => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Avoir introuvable.');
        return data as CreditNote;
      })
      .then(data => {
        if (!cancelled) setNote(data);
      })
      .catch(err => {
        if (!cancelled) setError(err.message || 'Impossible de charger l’avoir.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, creditNoteId, refreshKey]);

  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);

  if (!isOpen) return null;

  const taxLines = (note?.tax_breakdown || []).filter(component => component.kind === 'VAT');

  return (
    <>
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 print:static print:block print:bg-white print:p-0">
      <div ref={dialogRef} role="dialog" aria-modal="true" className="bg-surface-container text-on-surface rounded-2xl shadow-2xl max-w-3xl w-full max-h-[92vh] overflow-y-auto border border-surface-container-highest/60 print:max-w-none print:max-h-none print:overflow-visible print:border-0 print:shadow-none print:bg-white">
        <div className="flex items-center justify-between px-5 py-3 border-b border-surface-container-highest/60 print:hidden">
          <h2 className="text-sm font-black flex items-center gap-2">
            <FileText className="w-4 h-4 text-emerald-400" />
            Avoir {note?.credit_note_number || ''}
            {note?.status === 'CANCELLED' && (
              <span className="px-2 py-0.5 rounded-full bg-rose-500/15 border border-rose-500/30 text-rose-300 text-[10px] uppercase">
                Annulé
              </span>
            )}
          </h2>
          <div className="flex items-center gap-2">
            {isAdminAuthenticated() && note?.status === 'ISSUED' && (
              <button
                type="button"
                onClick={() => setCancelOpen(true)}
                className="min-h-[44px] px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-bold flex items-center gap-1.5 hover:bg-rose-500/20"
              >
                <Ban className="w-4 h-4" />
                Annuler l’avoir
              </button>
            )}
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
                {(note.shop_postal_code || note.shop_city) && (
                  <div>
                    {[note.shop_postal_code, note.shop_city, note.shop_country && note.shop_country !== 'TN' ? note.shop_country : '']
                      .filter(Boolean)
                      .join(' ')}
                  </div>
                )}
                {note.shop_phone && <div>Tél : {note.shop_phone}</div>}
                {note.shop_tax_id && <div>MF : {note.shop_tax_id}</div>}
              </div>
              <div className="text-right space-y-1">
                <h2 className="text-xl font-black uppercase tracking-widest">AVOIR</h2>
                <div className="font-mono font-bold">{note.credit_note_number}</div>
                <div>Date : {formatDate(note.date)}</div>
                <div>Facture d’origine : <span className="font-mono font-bold">{note.original_document_ref}</span></div>
              </div>
            </div>

            {note.status === 'CANCELLED' && (
              <div className="border-2 border-rose-700 bg-rose-50 text-rose-800 p-3 text-center font-black uppercase tracking-widest">
                Avoir annulé — {note.cancellation_reason || 'sans motif'}
              </div>
            )}

            <div className="grid grid-cols-2 gap-6">
              <div>
                <div className="font-bold uppercase underline mb-1">Client</div>
                <div className="font-bold">{note.customer_name || 'Client passager'}</div>
                {note.customer_address && <div>{note.customer_address}</div>}
                {(note.customer_postal_code || note.customer_city) && (
                  <div>
                    {[note.customer_postal_code, note.customer_city, note.customer_country && note.customer_country !== 'TN' ? note.customer_country : '']
                      .filter(Boolean)
                      .join(' ')}
                  </div>
                )}
                {note.customer_tax_id && <div>MF : {note.customer_tax_id}</div>}
              </div>
              <div>
                <div className="font-bold uppercase underline mb-1">Références</div>
                <div>Avoir : <span className="font-mono">{note.credit_note_number}</span></div>
                {note.refund_number && <div>Remboursement : <span className="font-mono">{note.refund_number}</span></div>}
                <div>Document d’origine : <span className="font-mono">{note.original_document_ref}</span></div>
              </div>
            </div>

            <table className="w-full border-collapse border border-slate-800">
              <thead>
                <tr className="bg-slate-100">
                  <th className="border border-slate-800 p-2 text-left">Désignation</th>
                  <th className="border border-slate-800 p-2 text-right">Quantité</th>
                  <th className="border border-slate-800 p-2 text-right">Montant TTC</th>
                </tr>
              </thead>
              <tbody>
                {(note.items || []).map(item => (
                  <tr key={item.id}>
                    <td className="border border-slate-800 p-2">{item.description}</td>
                    <td className="border border-slate-800 p-2 text-right font-mono">{item.quantity_refunded}</td>
                    <td className="border border-slate-800 p-2 text-right font-mono">{formatMoney(item.amount_refunded)}</td>
                  </tr>
                ))}
                {(note.items || []).length === 0 && (
                  <tr>
                    <td colSpan={3} className="border border-slate-800 p-3 text-center italic">
                      Aucun détail de ligne disponible.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>

            <div className="flex justify-end">
              <table className="w-72 text-xs">
                <tbody>
                  <tr>
                    <td className="py-1 pr-4 text-right">Sous-total HT</td>
                    <td className="py-1 text-right font-mono">{formatMoney(note.subtotal_ht)}</td>
                  </tr>
                  {Number(note.fodec_amount) > 0 && (
                    <tr>
                      <td className="py-1 pr-4 text-right">FODEC</td>
                      <td className="py-1 text-right font-mono">{formatMoney(note.fodec_amount)}</td>
                    </tr>
                  )}
                  {taxLines.map((tax, index) => (
                    <tr key={`${tax.code || 'vat'}-${index}`}>
                      <td className="py-1 pr-4 text-right">TVA {tax.rate != null ? `(${tax.rate}%)` : ''}</td>
                      <td className="py-1 text-right font-mono">{formatMoney(tax.amount)}</td>
                    </tr>
                  ))}
                  {taxLines.length === 0 && (
                    <tr>
                      <td className="py-1 pr-4 text-right">TVA</td>
                      <td className="py-1 text-right font-mono">{formatMoney(note.tva_amount)}</td>
                    </tr>
                  )}
                  {Number(note.vat_retention_reversed) > 0 && (
                    <tr>
                      <td className="py-1 pr-4 text-right">TVA retenue annulée</td>
                      <td className="py-1 text-right font-mono">{formatMoney(note.vat_retention_reversed)}</td>
                    </tr>
                  )}
                  <tr className="border-t border-slate-800 font-black">
                    <td className="py-1.5 pr-4 text-right">TOTAL AVOIR TTC</td>
                    <td className="py-1.5 text-right font-mono">{formatMoney(note.total_ttc)}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            {note.reason && (
              <div>
                <span className="font-bold">Motif :</span> {note.reason}
              </div>
            )}

            <div className="pt-8 flex justify-between items-end">
              <div className="italic text-[10px] text-slate-500">
                Avoir émis suite au remboursement du document d’origine. Document à conserver avec la facture initiale.
              </div>
              <div className="text-center font-sans space-y-10">
                <span className="font-bold">Signature et cachet</span>
                <div className="border-b border-dotted border-slate-400 w-40"></div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>

    <DocumentCancelModal
      isOpen={cancelOpen}
      title="Annuler l’avoir"
      documentNumber={note?.credit_note_number || ''}
      warning="L’avoir reste archivé avec son numéro. L’annulation ne supprime ni le remboursement ni le mouvement de stock déjà enregistrés."
      onClose={() => setCancelOpen(false)}
      onConfirm={async reason => {
        if (!note) return;
        const res = await fetch(`/api/credit-notes/${note.id}/cancel`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Annulation de l’avoir impossible.');
        setRefreshKey(key => key + 1);
      }}
    />
    </>
  );
};

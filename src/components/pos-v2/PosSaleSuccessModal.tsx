import React from 'react';
import { AlertTriangle, CheckCircle2, FileText, Printer, Truck, X } from 'lucide-react';
import { formatMoney } from '../../utils/formatters.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import type { PosCompletedSale } from './posTypes.js';

interface PosSaleSuccessProps {
  sale: PosCompletedSale | null;
  onClose: () => void;
  onPrintReceipt: () => void;
  onPrintInvoice: () => void;
  onPrintDeliveryNote: () => void;
  onStartNext: () => void;
  onDeferredInvoice?: () => void;
  fiscalOriginMode?: 'LEGACY' | 'ENABLED';
}

export const PosSaleSuccessModal: React.FC<PosSaleSuccessProps> = ({
  sale,
  onClose,
  onPrintReceipt,
  onPrintInvoice,
  onPrintDeliveryNote,
  onStartNext,
  onDeferredInvoice,
  fiscalOriginMode = 'LEGACY'
}) => {
  const dialogRef = useDialogA11y<HTMLDivElement>(Boolean(sale), onClose);
  useModalScanPause(Boolean(sale));
  if (!sale) return null;
  const negatives = sale.negative_stock_items || [];
  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" role="presentation">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="pos-success-title" className="w-full max-w-sm rounded-2xl bg-surface-container border border-surface-container-highest/60 p-5 space-y-3 text-sm">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 id="pos-success-title" className="font-headline font-bold text-base flex items-center gap-2 text-success">
              <CheckCircle2 className="w-5 h-5" /> {sale.offline ? 'Vente enregistrée hors-ligne' : 'Vente enregistrée'}
            </h2>
            <p className="font-mono text-xs text-on-surface-variant mt-0.5">{sale.receipt_number}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fermer le ticket" className="min-w-[44px] min-h-[44px] rounded-xl hover:bg-surface-container-high flex items-center justify-center text-on-surface-variant"><X className="w-5 h-5" /></button>
        </div>

        <div className="rounded-xl bg-surface-container-low border border-surface-container-highest/60 p-3 space-y-1 font-mono text-xs">
          <div className="flex justify-between"><span>Total TTC</span><span className="font-bold">{formatMoney(sale.total_ttc)}</span></div>
          {Number(sale.fodec_amount) > 0 && (
            <div className="flex justify-between text-on-surface-variant"><span>FODEC</span><span>{formatMoney(sale.fodec_amount)}</span></div>
          )}
          {Number(sale.subtotal_ht) > 0 && (
            <>
              <div className="flex justify-between text-on-surface-variant"><span>Total HT</span><span>{formatMoney(sale.subtotal_ht || 0)}</span></div>
              <div className="flex justify-between text-on-surface-variant"><span>TVA</span><span>{formatMoney(sale.tva_amount || 0)}</span></div>
            </>
          )}
          {Number(sale.timbre_amount) > 0 && (
            <div className="flex justify-between text-on-surface-variant"><span>Timbre fiscal</span><span>{formatMoney(sale.timbre_amount)}</span></div>
          )}
          {Number(sale.vat_retention_paid) > 0 && (
            <div className="flex justify-between text-warning"><span>TVA retenue</span><span>-{formatMoney(sale.vat_retention_paid)}</span></div>
          )}
          <div className="flex justify-between border-t border-surface-container-highest/60 pt-1 font-bold">
            <span>Net à payer</span>
            <span>{formatMoney(
              sale.amount_to_collect ??
              ((sale.total_due ?? ((sale.total_ttc || 0) + (sale.timbre_amount || 0))) - (sale.vat_retention_paid || 0))
            )}</span>
          </div>
          {Number(sale.change_given) > 0 && (
            <div className="flex justify-between text-primary font-bold"><span>Rendu</span><span>{formatMoney(sale.change_given)}</span></div>
          )}
          {sale.debt_ticket?.ticket_number && (
            <div className="flex justify-between text-warning"><span>Créance</span><span>{sale.debt_ticket.ticket_number}</span></div>
          )}
        </div>

        {sale.offline && (
          <p className="rounded-xl bg-warning/10 border border-warning/30 px-3 py-2 text-[11px] text-warning">
            Vente complète localement. Elle sera synchronisée automatiquement et reste réimprimable depuis la file hors-ligne.
          </p>
        )}

        {negatives.length > 0 && (
          <div className="rounded-xl bg-warning/10 border border-warning/30 px-3 py-2 text-[11px] text-warning space-y-1">
            <p className="font-bold flex items-center gap-1"><AlertTriangle className="w-4 h-4" /> Stock négatif après vente</p>
            {negatives.map(item => (
              <p key={item.sku_id}>{item.name} : {item.stock_after.toFixed(3)} restant</p>
            ))}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={onPrintReceipt} className="min-h-[44px] rounded-xl bg-surface-container-high border border-surface-container-highest/60 font-bold text-xs flex items-center justify-center gap-1.5"><Printer className="w-4 h-4" /> Ticket</button>
          {sale.document_type === 'FACTURE' && (
            <button type="button" onClick={onPrintInvoice} disabled={sale.offline} className="min-h-[44px] rounded-xl bg-surface-container-high border border-surface-container-highest/60 font-bold text-xs flex items-center justify-center gap-1.5 disabled:opacity-40"><FileText className="w-4 h-4" /> Facture</button>
          )}
          {sale.document_type !== 'FACTURE' && fiscalOriginMode === 'ENABLED' && onDeferredInvoice && !sale.offline && (
            <button type="button" onClick={onDeferredInvoice} className="min-h-[44px] rounded-xl bg-surface-container-high border border-surface-container-highest/60 font-bold text-xs flex items-center justify-center gap-1.5"><FileText className="w-4 h-4" /> Facture différée</button>
          )}
          <button type="button" onClick={onPrintDeliveryNote} disabled={sale.offline} className="min-h-[44px] rounded-xl bg-surface-container-high border border-surface-container-highest/60 font-bold text-xs flex items-center justify-center gap-1.5 disabled:opacity-40"><Truck className="w-4 h-4" /> Bon livraison</button>
          <button type="button" onClick={onStartNext} className="min-h-[44px] rounded-xl bg-primary-container text-on-primary-container font-black text-xs">Vente suivante</button>
        </div>
        <p className="text-center text-[10px] text-on-surface-variant">
          {sale.document_type === 'FACTURE'
            ? 'La facture n’est numérotée qu’à l’impression.'
            : sale.offline
              ? 'Ticket hors-ligne : la facture différée se fait en ligne depuis le back-office.'
              : fiscalOriginMode === 'ENABLED'
                ? 'Ticket comptoir : la part stock facturé est à facturer depuis le back-office.'
                : 'Ticket comptoir enregistré.'}
        </p>
      </div>
    </div>
  );
};

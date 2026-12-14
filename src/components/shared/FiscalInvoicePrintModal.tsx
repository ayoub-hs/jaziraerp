import React, { useEffect, useState } from 'react';
import { AlertTriangle, FileText, Printer, X } from 'lucide-react';
import { formatDate, formatMoney } from '../../utils/formatters.js';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import type { FiscalInvoice } from '../../types/fiscalInvoice.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';
import { amountToFrenchWordsTND } from '../../utils/numberToWordsFrench.js';

interface FiscalInvoicePrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  invoiceId: string | null;
}

/**
 * A4 print view for a deferred/partial legal invoice. The document is frozen on
 * the server; this component never recomputes tax or totals.
 */
export const FiscalInvoicePrintModal: React.FC<FiscalInvoicePrintModalProps> = ({
  isOpen,
  onClose,
  invoiceId
}) => {
  useModalScanPause(isOpen);
  const [invoice, setInvoice] = useState<FiscalInvoice | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  useEffect(() => {
    if (!isOpen || !invoiceId) {
      setInvoice(null);
      setError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(`/api/fiscal-invoices/${encodeURIComponent(invoiceId)}`)
      .then(async response => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || 'Facture introuvable.');
        if (!cancelled) setInvoice(data);
      })
      .catch(err => {
        if (!cancelled) setError(err?.message || 'Facture introuvable.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, invoiceId]);

  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);

  if (!isOpen) return null;

  const print = () => window.print();
  const customerLocation = [
    invoice?.customer_postal_code,
    invoice?.customer_city,
    invoice?.customer_country
  ].filter(Boolean).join(' ');

  return (
    <div ref={dialogRef} className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-2 sm:p-4" role="dialog" aria-modal="true" aria-label="Facture différée">
      <div className="bg-surface text-on-surface rounded-2xl shadow-xl w-full max-w-4xl max-h-[95dvh] flex flex-col">
        <div className="shrink-0 flex items-center justify-between gap-2 px-4 py-3 border-b border-surface-container-highest/60 print:hidden">
          <h2 className="font-bold flex items-center gap-2"><FileText className="w-4 h-4" /> Facture différée</h2>
          <div className="flex items-center gap-2">
            <button type="button" onClick={print} disabled={!invoice} className="min-h-[44px] px-3 rounded-xl bg-primary text-on-primary font-bold text-xs flex items-center gap-1.5 disabled:opacity-40">
              <Printer className="w-4 h-4" /> Imprimer
            </button>
            <button type="button" onClick={onClose} aria-label="Fermer" className="min-h-[44px] w-11 rounded-xl bg-surface-container-high flex items-center justify-center">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="overflow-auto p-4 print:p-0">
          {loading && <div className="text-sm text-on-surface-variant">Chargement…</div>}
          {error && <div className="text-sm text-error flex items-center gap-2"><AlertTriangle className="w-4 h-4" /> {error}</div>}
          {invoice && (
            <article className="printable-document bg-white text-black p-6 sm:p-8 rounded-lg print:rounded-none print:p-0" data-testid="fiscal-invoice-document">
              {invoice.status === 'CANCELLED' && (
                <div className="mb-4 border-2 border-black text-center font-black uppercase tracking-widest py-2">
                  Annulé — {invoice.cancellation_reason || 'facture annulée'}
                </div>
              )}
              <header className="flex flex-col sm:flex-row sm:justify-between gap-4 border-b border-black/30 pb-4">
                <div>
                  <div className="text-xl font-black">{invoice.shop_name}</div>
                  {invoice.shop_address && <div className="text-xs">{invoice.shop_address}</div>}
                  {(invoice.shop_city || invoice.shop_postal_code) && (
                    <div className="text-xs">{[invoice.shop_postal_code, invoice.shop_city, invoice.shop_country].filter(Boolean).join(' ')}</div>
                  )}
                  {invoice.shop_phone && <div className="text-xs">Tél : {invoice.shop_phone}</div>}
                  {invoice.shop_tax_id && <div className="text-xs">MF : {invoice.shop_tax_id}</div>}
                  {invoice.shop_rib && invoice.customer_public_entity === 1 && <div className="text-xs">RIB : {invoice.shop_rib}</div>}
                </div>
                <div className="text-sm sm:text-right">
                  <div className="text-lg font-black uppercase">Facture</div>
                  <div className="font-mono">{invoice.invoice_number}</div>
                  <div>Date : {formatDate(invoice.date)}</div>
                  {invoice.source_receipt_number && <div>Ticket : {invoice.source_receipt_number}</div>}
                </div>
              </header>

              <section className="mt-4 text-sm">
                <div className="font-bold">Client</div>
                <div>{invoice.customer_name || 'Client Passager'}</div>
                {invoice.customer_address && <div>{invoice.customer_address}</div>}
                {customerLocation && <div>{customerLocation}</div>}
                {invoice.customer_tax_id && <div>MF : {invoice.customer_tax_id}</div>}
              </section>

              <table className="w-full mt-5 text-xs border-collapse">
                <thead>
                  <tr className="border-b border-black/40 text-left">
                    <th className="py-1 pr-2">Désignation</th>
                    <th className="py-1 px-2 text-right">Qté</th>
                    <th className="py-1 px-2 text-right">P.U. TTC</th>
                    <th className="py-1 px-2 text-right">HT</th>
                    <th className="py-1 px-2 text-right">FODEC</th>
                    <th className="py-1 px-2 text-right">TVA</th>
                    <th className="py-1 pl-2 text-right">TTC</th>
                  </tr>
                </thead>
                <tbody>
                  {invoice.items.map(item => (
                    <tr key={item.id} className="border-b border-black/10">
                      <td className="py-1 pr-2">{item.description}</td>
                      <td className="py-1 px-2 text-right font-mono">{item.quantity}</td>
                      <td className="py-1 px-2 text-right font-mono">{formatMoney(item.unit_price)}</td>
                      <td className="py-1 px-2 text-right font-mono">{formatMoney(item.line_ht)}</td>
                      <td className="py-1 px-2 text-right font-mono">{formatMoney(item.fodec_amount)}</td>
                      <td className="py-1 px-2 text-right font-mono">
                        {formatMoney(item.tva_amount)}{item.tax_rate !== null ? ` (${item.tax_rate}%)` : ''}
                      </td>
                      <td className="py-1 pl-2 text-right font-mono">{formatMoney(item.line_ttc)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="mt-5 flex justify-end">
                <div className="w-full sm:w-72 text-sm space-y-1">
                  <div className="flex justify-between"><span>Total HT</span><span className="font-mono">{formatMoney(invoice.subtotal_ht)}</span></div>
                  <div className="flex justify-between"><span>FODEC</span><span className="font-mono">{formatMoney(invoice.fodec_amount)}</span></div>
                  <div className="flex justify-between"><span>TVA</span><span className="font-mono">{formatMoney(invoice.tva_amount)}</span></div>
                  <div className="flex justify-between font-bold border-t border-black/30 pt-1"><span>Total TTC</span><span className="font-mono">{formatMoney(invoice.total_ttc)}</span></div>
                  <div className="flex justify-between"><span>Timbre</span><span className="font-mono">{formatMoney(invoice.timbre_amount)}</span></div>
                  {invoice.vat_retention_paid > 0 && (
                    <div className="flex justify-between"><span>Retenue TVA 25 %</span><span className="font-mono">-{formatMoney(invoice.vat_retention_paid)}</span></div>
                  )}
                  <div className="flex justify-between font-black border-t border-black/30 pt-1"><span>Net à payer</span><span className="font-mono">{formatMoney(invoice.net_to_collect)}</span></div>
                </div>
              </div>

              <p className="mt-3 text-sm italic">
                Arrêtée la présente facture à la somme de {amountToFrenchWordsTND(invoice.net_to_collect)}.
              </p>

              {invoice.invoice_legal_mentions && (
                <div className="mt-5 text-[10px] whitespace-pre-line border-t border-black/20 pt-2">{invoice.invoice_legal_mentions}</div>
              )}

              <div className="mt-5 flex flex-col sm:flex-row justify-between gap-5 border-t border-black/20 pt-4">
                <div className="w-full sm:w-1/2 border border-dashed border-black/30 rounded-lg p-4 h-24 flex flex-col justify-between text-center">
                  <span className="text-[10px] font-bold uppercase">Cachet & Signature Société</span>
                  <span className="text-[10px] italic">Merci de votre confiance</span>
                </div>
                <div className="w-full sm:w-1/2 text-[11px] space-y-1">
                  <div className="font-bold uppercase">Règlement</div>
                  <div className="flex justify-between">
                    <span>Statut facture</span>
                    <span className="font-semibold">{invoice.status === 'CANCELLED' ? 'Annulée' : 'Émise'}</span>
                  </div>
                  {invoice.source_receipt_number && (
                    <>
                      <div className="flex justify-between">
                        <span>Vente source</span>
                        <span className="font-mono">{invoice.source_receipt_number}</span>
                      </div>
                      <div className="flex justify-between">
                        <span>Règlement vente</span>
                        <span className="font-semibold">
                          {!invoice.source_sale_status
                            ? '—'
                            : Number(invoice.source_credit_amount) > 0.0005
                              ? 'À crédit / échéance'
                              : 'Réglée'}
                        </span>
                      </div>
                      {Number(invoice.source_credit_amount) > 0.0005 && (
                        <div className="flex justify-between">
                          <span>Reste dû vente</span>
                          <span className="font-mono">{formatMoney(Number(invoice.source_credit_amount))}</span>
                        </div>
                      )}
                    </>
                  )}
                  <div className="flex justify-between font-black border-t border-black/30 pt-1">
                    <span>Net à payer</span>
                    <span className="font-mono">{formatMoney(invoice.net_to_collect)}</span>
                  </div>
                </div>
              </div>
            </article>
          )}
        </div>
      </div>
    </div>
  );
};

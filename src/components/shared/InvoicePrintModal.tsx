import React, { useEffect, useRef, useState } from 'react';
import { X, FileText, Printer, AlertCircle, AlertTriangle, RefreshCw } from 'lucide-react';
import type { SaleSummary } from '../../types/index.js';
import { formatMoney, formatDate } from '../../utils/formatters.js';
import { calculateTaxBreakdown } from '../../utils/tax.js';
import { getShopInfo } from '../../services/shopInfo.js';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { clientDb } from '../../db/clientDb.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';
import { parseTunisianMf } from '../../../shared/tunisianMf.js';
import { amountToFrenchWordsTND } from '../../utils/numberToWordsFrench.js';

interface InvoicePrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  saleId: string | null;
}

export const InvoicePrintModal: React.FC<InvoicePrintModalProps> = ({
  isOpen,
  onClose,
  saleId
}) => {
  useModalScanPause(isOpen);

  const [sale, setSale] = useState<SaleSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [isIssuingInvoice, setIsIssuingInvoice] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isOfflineDraft, setIsOfflineDraft] = useState(false);
  const liveShop = getShopInfo();
  const shop = {
    ...liveShop,
    shop_name: sale?.shop_name_snapshot || liveShop.shop_name,
    shop_subtitle: sale?.shop_subtitle_snapshot || liveShop.shop_subtitle,
    shop_address: sale?.shop_address_snapshot || liveShop.shop_address,
    shop_city: sale?.shop_city_snapshot || liveShop.shop_city,
    shop_postal_code: sale?.shop_postal_code_snapshot || liveShop.shop_postal_code,
    shop_country: sale?.shop_country_snapshot || liveShop.shop_country,
    shop_rib: sale?.shop_rib_snapshot || liveShop.shop_rib,
    shop_phone: sale?.shop_phone_snapshot || liveShop.shop_phone,
    tax_id: sale?.shop_tax_id_snapshot || liveShop.tax_id,
    invoice_legal_mentions: sale?.invoice_legal_mentions_snapshot || liveShop.invoice_legal_mentions
  };
  const fiscalIdentity = parseTunisianMf(shop.tax_id);
  const paidOnSale = sale
    ? (Number(sale.cash_paid) || 0) + (Number(sale.card_paid) || 0) +
      (Number(sale.check_paid) || 0) + (Number(sale.traite_paid) || 0) +
      (Number(sale.transfer_paid) || 0) + (Number(sale.wallet_paid) || 0)
    : 0;
  const saleDue = Number(sale?.credit_amount) || 0;
  const paymentStatusLabel = saleDue <= 0.0005
    ? 'Payée'
    : paidOnSale > 0.0005
      ? 'Partiellement payée'
      : 'À crédit';

  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  useEffect(() => {
    if (isOpen && saleId) {
      fetchSale(saleId);
    } else {
      setSale(null);
      setError(null);
      setIsOfflineDraft(false);
    }
  }, [isOpen, saleId]);

  const fetchSale = async (id: string) => {
    try {
      setLoading(true);
      setError(null);
      setIsOfflineDraft(false);

      if (id.startsWith('temp_')) {
        let pending = null;
        try {
          pending = await clientDb.pending_sync_queue.where('temp_client_id').equals(id).first();
        } catch {
          pending = null;
        }

        if (pending && pending.payload) {
          const p = pending.payload;
          let subtotalHT = Number(p.subtotal_ht) || 0;
          let tvaAmount = Number(p.tva_amount) || 0;
          let totalTTC = Number(p.total_ttc) || 0;

          setSale({
            id: p.temp_client_id || id,
            receipt_number: p.receipt_number || 'REC-OFFLINE-' + id.slice(5, 13).toUpperCase(),
            invoice_number: null,
            date: p.date || pending.created_at || new Date().toISOString(),
            customer_name: p.customer_name || 'Passager',
            subtotal_ht: subtotalHT,
            tva_rate: Number(p.tva_rate) || 0,
            fodec_amount: Number(p.fodec_amount) || 0,
            tva_amount: tvaAmount,
            timbre_amount: Number(p.timbre_amount) || 0,
            document_type: p.document_type || 'TICKET',
            is_export: Number(p.is_export) || 0,
            vat_retention_paid: Number(p.vat_retention_paid) || 0,
            amount_to_collect: Number(p.amount_to_collect) || (
              (Number(p.total_due) || (totalTTC + (Number(p.timbre_amount) || 0))) - (Number(p.vat_retention_paid) || 0)
            ),
            total_due: Number(p.total_due) || (totalTTC + (Number(p.timbre_amount) || 0)),
            tax_breakdown: Array.isArray(p.tax_breakdown) ? p.tax_breakdown : undefined,
            total_ttc: totalTTC,
            total_discount: p.total_discount || 0,
            cash_paid: p.cash_paid || 0,
            check_paid: p.check_paid || 0,
            card_paid: p.card_paid || 0,
            wallet_paid: p.wallet_paid || 0,
            credit_amount: p.credit_amount || 0,
            change_given: p.change_given || 0,
            status: 'COMPLETED',
            items: (p.items || []).map((it: any, idx: number) => ({
              id: `item_${idx}`,
              description: it.description || it.quick_add_name || it.name || 'Article',
              name: it.description || it.quick_add_name || it.name || 'Article',
              quantity: it.quantity,
              unit_price: it.unit_price,
              pack_multiplier: it.pack_multiplier || 1,
              total_line: it.line_total ?? ((it.quantity * it.unit_price) - (it.discount_amount || 0)),
              line_total: it.line_total ?? ((it.quantity * it.unit_price) - (it.discount_amount || 0)),
              discount_amount: it.discount_amount || 0
            }))
          });
          setIsOfflineDraft(true);
          return;
        } else {
          setSale(null);
          setError("Vente hors-ligne non synchronisée. La facture officielle sera disponible après synchronisation avec le serveur.");
          return;
        }
      }

      const res = await fetch(`/api/sales/${id}`);
      if (!res.ok) {
        setSale(null);
        if (res.status === 404) {
          setError('Facture introuvable.');
        } else {
          setError(`Erreur serveur lors du chargement de la facture (code ${res.status}).`);
        }
        return;
      }

      const data = await res.json();
      setSale(data);
      if (data.document_type !== 'FACTURE') {
        setError('Cette vente est un ticket. Utilisez la facture différée depuis Ventes pour émettre une facture légale.');
      }
    } catch (err: any) {
      console.warn('Failed to load invoice sale:', err);
      setSale(null);
      setError('Serveur inaccessible ou appareil hors-ligne. Impossible de charger la facture.');
    } finally {
      setLoading(false);
    }
  };

  const handlePrint = async () => {
    if (!sale || isIssuingInvoice) return;
    if (isOfflineDraft || sale.id.startsWith('temp_')) {
      setError('La facture officielle ne peut pas être imprimée hors-ligne. Synchronisez la vente puis rouvrez la facture.');
      return;
    }

    if (!sale.invoice_number) {
      setIsIssuingInvoice(true);
      setError(null);
      try {
        const res = await fetch(`/api/sales/${sale.id}/invoice`, { method: 'POST' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.invoice_number) {
          throw new Error(data.error || 'Impossible d’attribuer un numéro de facture.');
        }
        setSale(previous => previous ? { ...previous, invoice_number: data.invoice_number } : previous);
        // Let React paint the issued number before opening the print dialog.
        await new Promise(resolve => setTimeout(resolve, 0));
      } catch (err: any) {
        setError(err.message || 'Impossible d’attribuer un numéro de facture.');
        setIsIssuingInvoice(false);
        return;
      }
      setIsIssuingInvoice(false);
    }

    window.print();
  };

  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-background/80 backdrop-blur-md p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-200 print:p-0 print:bg-white print:static print:overflow-visible">
      <div ref={dialogRef} role="dialog" aria-modal="true" className="my-auto bg-surface-container rounded-2xl shadow-2xl max-w-3xl w-full overflow-hidden flex flex-col border border-surface-container-highest/60 text-on-surface max-h-[calc(100dvh-1rem)] print:border-none print:shadow-none print:w-full print:max-w-none print:max-h-none print:overflow-visible print:h-auto">
        {/* Modal Toolbar */}
        <div className="shrink-0 bg-surface-container-low text-on-surface px-4 sm:px-6 py-3 sm:py-4 flex items-center justify-between border-b border-surface-container-highest/60 print:hidden">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-secondary/15 border border-secondary/30 flex items-center justify-center text-secondary">
              <FileText className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-headline font-bold text-on-surface">Aperçu de la Facture A4</h2>
              <p className="text-[11px] text-on-surface-variant">
                Le ticket de caisse n’est pas une facture. Le numéro FAC est attribué à la première impression de cette facture.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Fermer"
            className="text-on-surface-variant hover:text-on-surface min-w-[44px] min-h-[44px] flex items-center justify-center p-2 rounded-lg hover:bg-surface-container-high transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Invoice Page (A4 Aspect) */}
        <div className="flex-1 min-h-0 p-4 sm:p-8 overflow-y-auto bg-surface-container-lowest flex flex-col items-center print:p-0 print:bg-white print:overflow-visible">
          {!fiscalIdentity.isValid && !loading && !error && (
            <div className="w-full max-w-2xl print:hidden mb-4 p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold flex items-center gap-2 shadow-sm">
              <AlertCircle className="w-4 h-4 shrink-0 text-amber-600" />
              <span>
                {shop.tax_id
                  ? `Matricule fiscal invalide : ${fiscalIdentity.issues.join(' ')}`
                  : 'Matricule fiscal non renseigné — voir Paramètres'}
              </span>
            </div>
          )}

          {error && (
            <div className="w-full max-w-2xl mb-4 bg-amber-50 border border-amber-200 text-amber-800 px-4 py-3 rounded-xl flex items-center justify-between gap-3 text-xs print:hidden shadow-sm">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0" />
                <span>{error}</span>
              </div>
              {!saleId?.startsWith('temp_') && (
                <button
                  type="button"
                  onClick={() => saleId && fetchSale(saleId)}
                  className="px-3 py-1 bg-amber-200 hover:bg-amber-300 text-amber-900 font-bold rounded-lg transition-colors flex items-center gap-1 shrink-0"
                >
                  <RefreshCw className="w-3 h-3" />
                  Réessayer
                </button>
              )}
            </div>
          )}

          {isOfflineDraft && (
            <div className="w-full max-w-2xl mb-4 bg-blue-50 border border-blue-200 text-blue-900 px-4 py-3 rounded-xl flex items-center gap-2 text-xs print:hidden shadow-sm">
              <AlertCircle className="w-4 h-4 text-blue-600 flex-shrink-0" />
              <span>Vente hors-ligne en attente de synchronisation. Aucune facture officielle ne peut être émise avant la synchronisation.</span>
            </div>
          )}

          {loading ? (
            <div className="py-16 text-center text-sm text-slate-500">Chargement de la facture...</div>
          ) : !sale ? (
            <div className="py-16 text-center text-sm text-slate-600 italic">
              Aucun détail de facture disponible.
            </div>
          ) : !isOfflineDraft && sale.document_type !== 'FACTURE' && !sale.invoice_number ? (
            <div className="py-16 text-center text-sm text-slate-600 italic">
              Cette vente est un ticket. Utilisez la facture différée depuis Ventes.
            </div>
          ) : (
            <div className="printable-invoice bg-white p-4 sm:p-8 shadow-md border border-slate-300 w-full max-w-2xl text-slate-800 text-xs flex flex-col justify-between min-h-[700px] print:w-full print:max-w-none print:shadow-none print:border-none print:p-0">
              <div>
                {/* Header */}
                <div className="flex justify-between items-start border-b border-slate-200 pb-6 mb-6">
                  <div>
                    <h1 className="text-xl font-black text-slate-900 tracking-tight uppercase">
                      {shop.shop_name}
                    </h1>
                    {shop.shop_subtitle ? (
                      <p className="text-slate-500 text-xs mt-0.5">{shop.shop_subtitle}</p>
                    ) : null}
                    <div className="text-xs text-slate-600 mt-2 space-y-0.5">
                      {shop.shop_address ? <div>{shop.shop_address}</div> : null}
                      {(shop.shop_postal_code || shop.shop_city) ? (
                        <div>
                          {[shop.shop_postal_code, shop.shop_city, shop.shop_country && shop.shop_country !== 'TN' ? shop.shop_country : '']
                            .filter(Boolean)
                            .join(' ')}
                        </div>
                      ) : null}
                      {shop.shop_phone ? <div>Tél: {shop.shop_phone}</div> : null}
                      {shop.tax_id ? (
                        <div>Matricule Fiscal: <span className="font-semibold">{shop.tax_id}</span></div>
                      ) : null}
                    </div>
                  </div>

                  <div className="text-right">
                    <div className="inline-block bg-slate-900 text-white font-bold px-3 py-1.5 rounded-lg text-sm mb-2">
                      FACTURE
                    </div>
                    <div className="text-xs text-slate-700 font-mono space-y-0.5">
                      <div>Réf: <span className="font-bold">{sale.invoice_number || 'BROUILLON'}</span></div>
                      <div>Date: {formatDate(sale.date)}</div>
                      {!sale.invoice_number && (
                        <div className="text-[9px] text-slate-500 font-sans">
                          N° attribué à l’impression
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {sale.invoice_status === 'CANCELLED' && (
                  <div className="border-2 border-rose-700 bg-rose-50 text-rose-800 p-3 text-center font-black uppercase tracking-widest mb-6">
                    Facture annulée — {sale.invoice_cancellation_reason || 'sans motif'}
                  </div>
                )}

                {Number(sale.is_export) === 1 && (
                  <div className="border border-sky-300 bg-sky-50 text-sky-800 p-2 text-center text-[11px] font-bold mb-6">
                    Vente à l’exportation — timbre fiscal non applicable (Code timbre art. 118-29).
                  </div>
                )}

                {/* Client Box */}
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mb-6">
                  <span className="text-xs font-bold text-slate-600 uppercase tracking-wider block mb-1">
                    Facturé à:
                  </span>
                  <div className="font-bold text-sm text-slate-900">
                    {sale.customer_name || 'Client Passager'}
                  </div>
                  <div className="text-xs text-slate-600 mt-0.5 space-y-0.5">
                    {sale.customer_address ? <div>{sale.customer_address}</div> : null}
                    {(sale.customer_postal_code || sale.customer_city) ? (
                      <div>
                        {[sale.customer_postal_code, sale.customer_city, sale.customer_country && sale.customer_country !== 'TN' ? sale.customer_country : '']
                          .filter(Boolean)
                          .join(' ')}
                      </div>
                    ) : null}
                    {sale.customer_tax_id ? <div>MF: {sale.customer_tax_id}</div> : null}
                    {Number(sale.customer_public_entity) === 1 && shop.shop_rib ? (
                      <div>RIB: {shop.shop_rib}</div>
                    ) : null}
                  </div>
                </div>

                {/* Items Table */}
                <table className="w-full text-left border-collapse mb-6">
                  <thead>
                    <tr className="border-b-2 border-slate-300 text-slate-600 text-[10px] uppercase">
                      <th className="py-2 px-2">Désignation</th>
                      <th className="py-2 px-2 text-center">Qté</th>
                      <th className="py-2 px-2 text-right">P.U. HT (DT)</th>
                      <th className="py-2 px-2 text-right">TVA</th>
                      <th className="py-2 px-2 text-right">Total HT (DT)</th>
                      <th className="py-2 px-2 text-right">Total TTC (DT)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {sale.items?.map(item => {
                      const name = item.description || item.name || (item as any).catalog_product_name || (item as any).quick_add_name || 'Article';
                      const lineTtc = Number(item.net_total ?? item.total_line ?? item.line_total ?? (item.quantity * item.unit_price)) || 0;
                      const lineFodec = Number(item.fodec_amount) || 0;
                      const lineTva = Number(item.tva_amount) || 0;
                      const lineHt = Math.max(0, lineTtc - lineFodec - lineTva);
                      const unitHt = item.quantity > 0 ? lineHt / item.quantity : lineHt;
                      let vatRate: number | null = null;
                      if (typeof item.tax_breakdown_json === 'string') {
                        try {
                          const components = JSON.parse(item.tax_breakdown_json);
                          const vat = Array.isArray(components)
                            ? components.find((component: any) => component?.kind === 'VAT')
                            : null;
                          if (vat && vat.rate !== null && vat.rate !== undefined) {
                            vatRate = Number(vat.rate);
                          }
                        } catch {
                          // Historical malformed JSON: the global VAT table still shows the rates.
                        }
                      }
                      return (
                        <tr key={item.id} className="text-xs">
                          <td className="py-2 px-2 font-medium text-slate-900">
                            {name}
                            {item.pack_multiplier > 1 && (
                              <span className="text-xs text-slate-500 ml-1">
                                (Pack de {item.pack_multiplier})
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-2 text-center font-mono">{item.quantity}</td>
                          <td className="py-2 px-2 text-right font-mono">{formatMoney(unitHt)}</td>
                          <td className="py-2 px-2 text-right font-mono">{vatRate !== null ? `${vatRate}%` : '—'}</td>
                          <td className="py-2 px-2 text-right font-mono">{formatMoney(lineHt)}</td>
                          <td className="py-2 px-2 text-right font-mono font-bold text-slate-900">
                            {formatMoney(lineTtc)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {(() => {
                const vatRows = (sale.tax_breakdown || []).filter(component => component.kind === 'VAT');
                if (vatRows.length === 0) return null;
                return (
                  <div className="mb-4">
                    <div className="text-[10px] font-bold uppercase text-slate-600 mb-1">Détail de la TVA</div>
                    <table className="w-full text-[10px] border border-slate-200">
                      <thead>
                        <tr className="bg-slate-50 text-slate-600 uppercase">
                          <th className="text-left p-1">Base TVA</th>
                          <th className="text-right p-1">Taux</th>
                          <th className="text-right p-1">Montant</th>
                        </tr>
                      </thead>
                      <tbody>
                        {vatRows.map((row, index) => (
                          <tr key={`${row.rate}-${index}`}>
                            <td className="p-1 font-mono">{formatMoney(row.base || 0)}</td>
                            <td className="p-1 text-right font-mono">{row.rate}%</td>
                            <td className="p-1 text-right font-mono">{formatMoney(row.amount)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <p className="text-[9px] text-slate-500 mt-1">
                      Base TVA = HT + FODEC. Le timbre fiscal reste hors base TVA.
                    </p>
                  </div>
                );
              })()}

              {shop.invoice_legal_mentions ? (
                <div className="mb-4 pt-3 border-t border-slate-200 text-[10px] leading-relaxed text-slate-600 whitespace-pre-line">
                  {shop.invoice_legal_mentions}
                </div>
              ) : null}

              {/* Bottom Totals & Signature */}
              <div className="pt-4 border-t border-slate-200">
                <div className="flex justify-between items-start gap-8">
                  {/* Signature Box */}
                  <div className="w-1/2 border border-dashed border-slate-300 rounded-xl p-4 text-center h-28 flex flex-col justify-between">
                    <span className="text-xs font-bold text-slate-600 uppercase">
                      Cachet & Signature Société
                    </span>
                    <span className="text-xs text-slate-600 italic">Merci de votre confiance</span>
                  </div>

                  {/* Summary Numbers */}
                  <div className="w-1/2 space-y-1.5 text-xs">
                    {(sale.total_discount || 0) > 0 && (
                      <div className="flex justify-between text-emerald-700 font-medium">
                        <span>Remise globale:</span>
                        <span className="font-mono">-{formatMoney(sale.total_discount || 0)}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-xs">
                      <span>Sous-total HT:</span>
                      <span className="font-mono">{formatMoney(sale.subtotal_ht || 0)}</span>
                    </div>
                    {(sale.fodec_amount || 0) > 0 && (
                      <div className="flex justify-between text-xs">
                        <span>FODEC:</span>
                        <span className="font-mono">{formatMoney(sale.fodec_amount)}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-xs">
                      <span>TVA:</span>
                      <span className="font-mono">{formatMoney(sale.tva_amount || 0)}</span>
                    </div>
                    <div className="flex justify-between text-xs font-semibold">
                      <span>Total TTC:</span>
                      <span className="font-mono">{formatMoney(sale.total_ttc)}</span>
                    </div>
                    {(sale.timbre_amount || 0) > 0 && (
                      <div className="flex justify-between text-xs">
                        <span>Timbre fiscal:</span>
                        <span className="font-mono">{formatMoney(sale.timbre_amount)}</span>
                      </div>
                    )}
                    {(sale.vat_retention_paid || 0) > 0 && (
                      <div className="flex justify-between text-xs text-amber-800">
                        <span>TVA retenue {sale.vat_retention_rate || 25} % (art. 19 bis):</span>
                        <span className="font-mono">-{formatMoney(sale.vat_retention_paid)}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-sm font-black text-slate-900 pt-2 border-t-2 border-slate-800">
                      <span>NET À PAYER :</span>
                      <span className="font-mono text-base text-blue-700">
                        {formatMoney(
                          sale.amount_to_collect ??
                          ((sale.total_due ?? ((sale.total_ttc || 0) + (sale.timbre_amount || 0))) - (sale.vat_retention_paid || 0))
                        )}
                      </span>
                    </div>
                    <p className="pt-2 text-xs italic">
                      Arrêtée la présente facture à la somme de{' '}
                      {amountToFrenchWordsTND(
                        sale.amount_to_collect ??
                        ((sale.total_due ?? ((sale.total_ttc || 0) + (sale.timbre_amount || 0))) - (sale.vat_retention_paid || 0))
                      )}
                      .
                    </p>
                    <div className="pt-2 mt-1 border-t border-slate-200 text-[10px] space-y-0.5">
                      <div className="flex justify-between">
                        <span>Règlement</span>
                        <span className="font-semibold">{paymentStatusLabel}</span>
                      </div>
                      {saleDue > 0.0005 && (
                        <div className="flex justify-between text-amber-800">
                          <span>Reste dû</span>
                          <span className="font-mono">{formatMoney(saleDue)}</span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Modal Actions */}
        <div className="shrink-0 p-3 sm:p-4 bg-surface-container-low border-t border-surface-container-highest/60 flex justify-end gap-3 print:hidden">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] py-2.5 px-4 bg-surface-container-high hover:bg-surface-container-highest text-on-surface font-bold rounded-xl text-xs sm:text-sm transition-colors"
          >
            Fermer
          </button>
          <button
            type="button"
            onClick={handlePrint}
            disabled={!sale || loading || isIssuingInvoice || isOfflineDraft || (sale.document_type !== 'FACTURE' && !sale.invoice_number) || (!sale.invoice_number && !fiscalIdentity.isValid)}
            title={!sale?.invoice_number && !fiscalIdentity.isValid ? 'Corrigez le matricule fiscal avant d’émettre la facture' : undefined}
            className="min-h-[44px] py-2.5 px-5 bg-secondary hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed text-on-secondary font-bold rounded-xl text-xs sm:text-sm shadow transition-colors flex items-center gap-2"
          >
            <Printer className="w-4 h-4" />
            {isOfflineDraft ? 'Synchronisation requise' : isIssuingInvoice ? 'Émission du numéro…' : 'Imprimer Facture A4'}
          </button>
        </div>
      </div>
    </div>
  );
};

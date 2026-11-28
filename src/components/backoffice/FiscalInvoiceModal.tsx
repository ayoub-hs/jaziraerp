import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, FileText, Printer, X } from 'lucide-react';
import { formatMoney } from '../../utils/formatters.js';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import type { FiscalInvoice } from '../../types/fiscalInvoice.js';
import { getShopInfo } from '../../services/shopInfo.js';
import { parseTunisianMf } from '../../../shared/tunisianMf.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';

interface FiscalInvoiceModalProps {
  isOpen: boolean;
  onClose: () => void;
  saleId: string | null;
  onPrint?: (invoice: FiscalInvoice) => void;
}

interface PendingLine {
  sale_item_id: string;
  description: string;
  quantity: number;
  invoice_qty: number;
  invoiced_qty: number;
  invoice_qty_returned: number;
  invoiced_qty_returned: number;
  unit_price: number;
  remaining: number;
}

function pendingOf(item: any): number {
  const returnedUninvoiced = Math.max(
    0,
    (Number(item.invoice_qty_returned) || 0) - (Number(item.invoiced_qty_returned) || 0)
  );
  return Math.max(0, Math.round(((Number(item.invoice_qty) || 0) - (Number(item.invoiced_qty) || 0) - returnedUninvoiced) * 1000) / 1000);
}

/**
 * Admin-only deferred invoice composer. Quantities are capped by the server's
 * remaining stock-facturé quantity; prices and tax always come from the frozen
 * sale line.
 */
export const FiscalInvoiceModal: React.FC<FiscalInvoiceModalProps> = ({
  isOpen,
  onClose,
  saleId,
  onPrint
}) => {
  useModalScanPause(isOpen);
  const [sale, setSale] = useState<any | null>(null);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<FiscalInvoice | null>(null);

  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  useEffect(() => {
    if (!isOpen || !saleId) {
      setSale(null);
      setQuantities({});
      setCreated(null);
      setError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setCreated(null);
    fetch(`/api/sales/${encodeURIComponent(saleId)}`)
      .then(async response => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || 'Vente introuvable.');
        if (!cancelled) {
          setSale(data);
          const initial: Record<string, string> = {};
          for (const item of data.items || []) {
            const remaining = pendingOf(item);
            if (remaining > 0) initial[item.id] = String(remaining);
          }
          setQuantities(initial);
        }
      })
      .catch(err => {
        if (!cancelled) setError(err?.message || 'Vente introuvable.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, saleId]);

  const lines: PendingLine[] = useMemo(() => (sale?.items || [])
    .map((item: any) => ({
      sale_item_id: item.id,
      description: item.name || item.description || 'Article',
      quantity: Number(item.quantity) || 0,
      invoice_qty: Number(item.invoice_qty) || 0,
      invoiced_qty: Number(item.invoiced_qty) || 0,
      invoice_qty_returned: Number(item.invoice_qty_returned) || 0,
      invoiced_qty_returned: Number(item.invoiced_qty_returned) || 0,
      unit_price: Number(item.unit_price) || 0,
      remaining: pendingOf(item)
    }))
    .filter((line: PendingLine) => line.remaining > 0), [sale]);

  const selected = lines
    .map(line => ({ line, quantity: Math.max(0, Math.min(line.remaining, Number(quantities[line.sale_item_id]) || 0)) }))
    .filter(entry => entry.quantity > 0);
  const previewTtc = selected.reduce((sum, entry) => {
    const ratio = entry.line.quantity > 0 ? entry.quantity / entry.line.quantity : 0;
    const item = (sale?.items || []).find((row: any) => row.id === entry.line.sale_item_id);
    return sum + (Number(item?.net_total) || 0) * ratio;
  }, 0);
  const shopTaxId = sale?.shop_tax_id_snapshot || getShopInfo().tax_id;
  const fiscalIdentity = parseTunisianMf(shopTaxId);

  const submit = async () => {
    if (!sale || selected.length === 0) {
      setError('Saisissez au moins une quantité à facturer.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch('/api/fiscal-invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sale_id: sale.id,
          date: new Date().toISOString(),
          items: selected.map(entry => ({
            sale_item_id: entry.line.sale_item_id,
            quantity: entry.quantity
          }))
        })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Échec de la facture différée.');
      setCreated(data);
      if (onPrint) onPrint(data);
    } catch (err: any) {
      setError(err?.message || 'Échec de la facture différée.');
    } finally {
      setSubmitting(false);
    }
  };

  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);

  if (!isOpen) return null;

  return (
    <div ref={dialogRef} className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-2 sm:p-4 overflow-y-auto" role="dialog" aria-modal="true" aria-label="Facturer le ticket">
      <div className="bg-surface text-on-surface rounded-2xl shadow-xl w-full max-w-2xl max-h-[95dvh] flex flex-col">
        <div className="shrink-0 flex items-center justify-between gap-2 px-4 py-3 border-b border-surface-container-highest/60">
          <h2 className="font-bold flex items-center gap-2"><FileText className="w-4 h-4" /> Facturer le ticket</h2>
          <button type="button" onClick={onClose} aria-label="Fermer" className="min-h-[44px] w-11 rounded-xl bg-surface-container-high flex items-center justify-center">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 overflow-y-auto space-y-3 text-xs">
          {loading && <div className="text-on-surface-variant">Chargement…</div>}
          {error && <div className="p-2 rounded-lg bg-error-container/40 text-error flex items-center gap-2"><AlertTriangle className="w-4 h-4" /> {error}</div>}
          {!fiscalIdentity.isValid && sale && !created && (
            <div role="alert" className="p-2 rounded-lg bg-warning/15 border border-warning/30 text-warning text-[11px] font-semibold">
              {sale.shop_tax_id_snapshot || shopTaxId
                ? `Matricule fiscal invalide : ${fiscalIdentity.issues.join(' ')}`
                : 'Matricule fiscal de l’entreprise non renseigné.'}
              {' '}Corrigez Paramètres → Entreprise avant d’émettre la facture.
            </div>
          )}
          {sale && !created && (
            <>
              <div className="text-on-surface-variant">
                Ticket <span className="font-mono font-bold text-on-surface">{sale.receipt_number}</span>
                {' · '}Client : <span className="font-bold text-on-surface">{sale.customer_name || 'Client Passager'}</span>
              </div>
              {lines.length === 0 && <div className="text-on-surface-variant">Aucune quantité de stock facturé restant à facturer.</div>}
              {lines.length > 0 && (
                <div className="border border-surface-container-highest/60 rounded-xl overflow-hidden">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-surface-container-high text-on-surface-variant uppercase text-[10px]">
                        <th className="py-2 px-2">Article</th>
                        <th className="py-2 px-2 text-right">Facturé</th>
                        <th className="py-2 px-2 text-right">Déjà facturé</th>
                        <th className="py-2 px-2 text-right">Reste</th>
                        <th className="py-2 px-2 text-right">À facturer</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-surface-container-highest/40">
                      {lines.map(line => (
                        <tr key={line.sale_item_id}>
                          <td className="py-2 px-2">{line.description}</td>
                          <td className="py-2 px-2 text-right font-mono">{line.invoice_qty}</td>
                          <td className="py-2 px-2 text-right font-mono">{line.invoiced_qty}</td>
                          <td className="py-2 px-2 text-right font-mono">{line.remaining}</td>
                          <td className="py-2 px-2 text-right">
                            <input
                              aria-label={`Quantité à facturer ${line.description}`}
                              value={quantities[line.sale_item_id] ?? ''}
                              onChange={event => setQuantities(prev => ({ ...prev, [line.sale_item_id]: event.target.value }))}
                              inputMode="decimal"
                              className="w-20 min-h-[36px] px-2 text-right font-mono rounded-lg bg-surface-container-lowest border border-surface-container-highest/60"
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="rounded-xl bg-surface-container-high border border-surface-container-highest/60 p-3 space-y-1">
                <div className="flex justify-between"><span>Marchandises TTC (aperçu)</span><span className="font-mono">{formatMoney(previewTtc)}</span></div>
                <div className="flex justify-between"><span>Timbre (1 DT par facture)</span><span className="font-mono">1.000 DT</span></div>
                <div className="text-[10px] text-on-surface-variant">
                  La TVA et le prix proviennent de la ligne de vente figée. Une facture différée partielle sous 1.000 DT ne déclenche pas la retenue de 25 %.
                </div>
              </div>
            </>
          )}
          {created && (
            <div className="rounded-xl bg-success/10 border border-success/30 p-3 space-y-1">
              <div className="font-bold text-success">Facture {created.invoice_number} émise</div>
              <div>Total TTC : <span className="font-mono">{formatMoney(created.total_ttc)}</span></div>
              <div>Timbre : <span className="font-mono">{formatMoney(created.timbre_amount)}</span></div>
              {created.vat_retention_paid > 0 && <div>Retenue TVA : <span className="font-mono">-{formatMoney(created.vat_retention_paid)}</span></div>}
              <div className="font-bold">Net à payer : <span className="font-mono">{formatMoney(created.net_to_collect)}</span></div>
            </div>
          )}
        </div>
        <div className="shrink-0 flex items-center justify-end gap-2 px-4 py-3 border-t border-surface-container-highest/60">
          {created ? (
            <>
              <button type="button" onClick={() => onPrint?.(created)} className="min-h-[44px] px-3 rounded-xl bg-primary text-on-primary font-bold text-xs flex items-center gap-1.5">
                <Printer className="w-4 h-4" /> Imprimer la facture
              </button>
              <button type="button" onClick={onClose} className="min-h-[44px] px-3 rounded-xl bg-surface-container-high border border-surface-container-highest/60 font-bold text-xs">
                Fermer
              </button>
            </>
          ) : (
            <>
              <button type="button" onClick={onClose} className="min-h-[44px] px-3 rounded-xl bg-surface-container-high border border-surface-container-highest/60 font-bold text-xs">
                Annuler
              </button>
              <button
                type="button"
                onClick={submit}
                disabled={submitting || selected.length === 0 || !fiscalIdentity.isValid}
                title={!fiscalIdentity.isValid ? 'Corrigez le matricule fiscal avant d’émettre la facture' : undefined}
                className="min-h-[44px] px-4 rounded-xl bg-primary text-on-primary font-bold text-xs disabled:opacity-40"
              >
                {submitting ? 'Émission…' : 'Émettre la facture'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

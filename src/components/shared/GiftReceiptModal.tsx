import React, { useEffect, useState } from 'react';
import { Gift, Printer, RefreshCw, X } from 'lucide-react';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { formatDate } from '../../utils/formatters.js';

interface GiftReceiptItem {
  name: string;
  variant_label: string | null;
  pack_label: string | null;
  quantity: number;
  quantity_refunded: number;
  remaining_quantity: number;
  base_uom: string;
}

interface GiftReceiptData {
  gift_code: string;
  issued_at: string;
  valid_until: string;
  status: string;
  sale_status: string;
  receipt_number: string;
  date: string;
  customer_name: string | null;
  shop: {
    name: string;
    address: string;
    city: string;
    postal_code: string;
    phone: string;
  };
  printer_width: number;
  terms: string;
  not_invoice_note: string;
  items: GiftReceiptItem[];
}

/** Non-fiscal gift receipt: quantities only, no prices or tax. */
export const GiftReceiptModal: React.FC<{ isOpen: boolean; saleId: string | null; onClose: () => void }> = ({
  isOpen,
  saleId,
  onClose
}) => {
  useModalScanPause(isOpen);
  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  const [data, setData] = useState<GiftReceiptData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !saleId) {
      setData(null);
      setError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(`/api/sales/${encodeURIComponent(saleId)}/gift-receipt`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    })
      .then(async res => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || 'Bon cadeau indisponible.');
        return body;
      })
      .then(body => {
        if (!cancelled) setData(body);
      })
      .catch(err => {
        if (!cancelled) setError(err?.message || 'Bon cadeau indisponible.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, saleId]);

  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);
  if (!isOpen) return null;

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-black/60 backdrop-blur-sm p-2 sm:p-4 overflow-y-auto print:p-0 print:bg-white print:static print:overflow-visible">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Bon cadeau"
        className="my-auto bg-surface-container rounded-2xl shadow-2xl max-w-sm w-full max-h-[calc(100dvh-1rem)] overflow-hidden flex flex-col border border-surface-container-highest/60 text-on-surface print:border-none print:shadow-none print:w-auto print:max-w-none print:overflow-visible print:h-auto print:max-h-none"
      >
        <header className="shrink-0 flex items-center justify-between gap-3 px-4 py-3 border-b border-surface-container-highest/60 bg-surface-container-low print:hidden">
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded-xl bg-primary/10 text-primary flex items-center justify-center">
              <Gift className="w-4 h-4" />
            </span>
            <h2 className="font-bold text-sm">Bon cadeau (sans prix)</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[44px] min-h-[44px] rounded-xl hover:bg-surface-container-high flex items-center justify-center text-on-surface-variant"
          >
            <X className="w-5 h-5" />
          </button>
        </header>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 print:p-0 print:overflow-visible">
          {error && (
            <p role="alert" className="rounded-xl border border-error/30 bg-error-container/30 p-3 font-bold text-error print:hidden">
              {error}
            </p>
          )}
          {loading && !data && (
            <p className="p-8 text-center text-on-surface-variant print:hidden">
              <RefreshCw className="w-6 h-6 mx-auto mb-2 animate-spin text-primary" /> Chargement…
            </p>
          )}

          {data && (
            <div
              className={`printable-receipt mx-auto bg-white text-black border border-black/20 rounded-lg p-3 font-mono ${
                data.printer_width === 80 ? 'w-[80mm] receipt-80' : 'w-[58mm]'
              }`}
            >
              <div className="text-center leading-tight">
                <p className="font-bold text-[13px] uppercase">{data.shop.name}</p>
                {data.shop.address && <p className="text-[10px]">{data.shop.address}</p>}
                {(data.shop.postal_code || data.shop.city) && (
                  <p className="text-[10px]">
                    {[data.shop.postal_code, data.shop.city].filter(Boolean).join(' ')}
                  </p>
                )}
                {data.shop.phone && <p className="text-[10px]">Tél. {data.shop.phone}</p>}
              </div>

              <div className="my-2 border-t border-dashed border-black/40" />
              <p className="text-center font-bold text-[12px] uppercase tracking-wide">Bon cadeau / échange</p>
              <p className="text-center text-[10px]">
                Ticket n° {data.receipt_number} · {formatDate(data.date)}
              </p>
              <p className="mt-1 text-center font-bold text-[11px]">Code : {data.gift_code}</p>
              <p className="text-center text-[10px]">Valable jusqu’au {formatDate(data.valid_until)}</p>
              {data.customer_name && (
                <p className="text-center text-[10px]">Client : {data.customer_name}</p>
              )}
              <div className="my-2 border-t border-dashed border-black/40" />

              <table className="w-full text-[11px] leading-snug">
                <tbody>
                  {data.items.map((item, index) => (
                    <tr key={`${item.name}-${index}`}>
                      <td className="py-0.5 align-top">
                        <span className="font-bold">{item.remaining_quantity} × </span>
                        {item.name}
                        {item.variant_label ? ` · ${item.variant_label}` : ''}
                        {item.pack_label ? ` (${item.pack_label})` : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="my-2 border-t border-dashed border-black/40" />
              <p className="text-[10px] leading-snug">{data.terms}</p>
              <p className="mt-1 text-center text-[9px] uppercase">{data.not_invoice_note}</p>
              <p className="mt-1 text-center text-[9px]">Merci de votre visite</p>
            </div>
          )}
        </div>

        <footer className="shrink-0 px-4 py-3 border-t border-surface-container-highest/60 bg-surface-container-low flex gap-2 print:hidden">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 min-h-[44px] rounded-xl bg-surface-container border border-surface-container-highest/60 text-xs font-bold"
          >
            Fermer
          </button>
          <button
            type="button"
            onClick={handlePrint}
            disabled={!data}
            className="flex-1 min-h-[44px] rounded-xl bg-primary-container text-on-primary-container text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-40"
          >
            <Printer className="w-4 h-4" /> Imprimer le bon
          </button>
        </footer>
      </div>
    </div>
  );
};

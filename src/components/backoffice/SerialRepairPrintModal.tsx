import React from 'react';
import { Printer, X } from 'lucide-react';
import { formatDate, formatDateTime } from '../../utils/formatters.js';
import { getShopInfo } from '../../services/shopInfo.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';
import { useBackButton } from '../../utils/backButton.js';

export interface RepairPrintData {
  ticket_number: string;
  received_at: string;
  status: string;
  fault: string;
  notes?: string | null;
  serial_number: string;
  warranty_until?: string | null;
  sku_code: string;
  sku_name: string;
  variant_label?: string | null;
  product_name: string;
  customer_name?: string | null;
  customer_phone?: string | null;
  receipt_number?: string | null;
}

const STATUS_LABEL: Record<string, string> = {
  RECEIVED: 'Reçu',
  IN_REPAIR: 'En réparation',
  READY: 'Prêt',
  RETURNED: 'Rendu',
  CANCELLED: 'Annulé'
};

/** Printable SAV deposit/hand-over slip (58 or 80 mm, pure white). */
export const SerialRepairPrintModal: React.FC<{ repair: RepairPrintData | null; onClose: () => void }> = ({
  repair,
  onClose
}) => {
  useBackButton(() => {
    onClose();
    return true;
  }, Boolean(repair));
  const dialogRef = useDialogA11y<HTMLDivElement>(Boolean(repair), onClose);
  if (!repair) return null;

  const shop = getShopInfo();
  const width = String(shop.printer_width || '58') === '80' ? 80 : 58;

  return (
    <div className="fixed inset-0 z-[60] flex items-start sm:items-center justify-center bg-black/60 backdrop-blur-sm p-2 sm:p-4 overflow-y-auto print:p-0 print:bg-white print:static print:overflow-visible">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Bon SAV"
        className="my-auto bg-surface-container rounded-2xl shadow-2xl max-w-sm w-full max-h-[calc(100dvh-1rem)] overflow-hidden flex flex-col border border-surface-container-highest/60 text-on-surface print:border-none print:shadow-none print:w-auto print:max-w-none print:overflow-visible print:h-auto print:max-h-none"
      >
        <header className="shrink-0 flex items-center justify-between gap-3 px-4 py-3 border-b border-surface-container-highest/60 bg-surface-container-low print:hidden">
          <h2 className="font-bold text-sm">Bon de dépôt SAV</h2>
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
          <div
            className={`printable-receipt mx-auto bg-white text-black border border-black/20 rounded-lg p-3 font-mono ${
              width === 80 ? 'w-[80mm] receipt-80' : 'w-[58mm]'
            }`}
          >
            <div className="text-center leading-tight">
              <p className="font-bold text-[13px] uppercase">{shop.shop_name || 'Mon Entreprise'}</p>
              {shop.shop_address && <p className="text-[10px]">{shop.shop_address}</p>}
              {(shop.shop_postal_code || shop.shop_city) && (
                <p className="text-[10px]">{[shop.shop_postal_code, shop.shop_city].filter(Boolean).join(' ')}</p>
              )}
              {shop.shop_phone && <p className="text-[10px]">Tél. {shop.shop_phone}</p>}
            </div>

            <div className="my-2 border-t border-dashed border-black/40" />
            <p className="text-center font-bold text-[12px] uppercase tracking-wide">Bon de dépôt SAV</p>
            <p className="text-center text-[10px]">{repair.ticket_number}</p>
            <p className="text-center text-[10px]">Déposé le {formatDateTime(repair.received_at)}</p>
            <p className="text-center text-[10px]">Statut : {STATUS_LABEL[repair.status] || repair.status}</p>
            <div className="my-2 border-t border-dashed border-black/40" />

            <p className="text-[11px] font-bold">
              {repair.product_name}
              {repair.variant_label ? ` · ${repair.variant_label}` : ''}
            </p>
            <p className="text-[10px]">
              Série / IMEI : <span className="font-bold">{repair.serial_number}</span>
            </p>
            <p className="text-[10px]">Code : {repair.sku_code}</p>
            {repair.warranty_until && (
              <p className="text-[10px]">Garantie : {formatDate(repair.warranty_until)}</p>
            )}

            <div className="my-2 border-t border-dashed border-black/40" />
            <p className="text-[10px]">
              <span className="font-bold">Client :</span>{' '}
              {repair.customer_name || 'Client comptoir'}
              {repair.customer_phone ? ` · ${repair.customer_phone}` : ''}
            </p>
            {repair.receipt_number && (
              <p className="text-[10px]">Ticket d’origine : {repair.receipt_number}</p>
            )}
            <p className="mt-1 text-[10px] leading-snug">
              <span className="font-bold">Panne / motif :</span> {repair.fault}
            </p>
            {repair.notes && <p className="text-[10px] leading-snug">Note : {repair.notes}</p>}

            <div className="my-2 border-t border-dashed border-black/40" />
            <p className="text-[9px] leading-snug">
              Conservez ce bon pour le retrait de l’appareil. Présentez-le lors de la restitution.
            </p>
            <p className="mt-1 text-center text-[9px]">Merci de votre confiance</p>
          </div>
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
            onClick={() => window.print()}
            className="flex-1 min-h-[44px] rounded-xl bg-primary-container text-on-primary-container text-xs font-bold inline-flex items-center justify-center gap-1.5"
          >
            <Printer className="w-4 h-4" /> Imprimer
          </button>
        </footer>
      </div>
    </div>
  );
};

import React, { type RefObject } from 'react';
import { AlertTriangle, CheckCircle, FileCheck2, FileText, Landmark, Printer, Truck } from 'lucide-react';
import type { NegativeStockItem } from '../../../types/index.js';
import { formatMoney } from '../../../utils/formatters.js';

interface CompletedSale {
  sale_id: string;
  receipt_number: string;
  negative_stock_items?: NegativeStockItem[];
}

interface CheckoutSuccessProps {
  completedSale: CompletedSale;
  changeDue: number;
  printSuccessMessage: string | null;
  isPrintingDirect: boolean;
  checkPaid: string;
  traitePaid: string;
  autoAdvanceSeconds: number | null;
  startNextSaleBtnRef: RefObject<HTMLButtonElement | null>;
  onPrint58mm: () => void;
  onPrintInvoice: (saleId: string) => void;
  onPrintDeliveryNote?: (saleId: string) => void;
  onPrintReceipt: (saleId: string) => void;
  onOpenCheckPrint: () => void;
  onOpenTraitePrint: () => void;
  onDone: () => void;
  onCancelAutoAdvance: () => void;
}

/** Post-sale confirmation with printing actions and the next-sale button. */
export const CheckoutSuccess: React.FC<CheckoutSuccessProps> = ({
  completedSale,
  changeDue,
  printSuccessMessage,
  isPrintingDirect,
  checkPaid,
  traitePaid,
  autoAdvanceSeconds,
  startNextSaleBtnRef,
  onPrint58mm,
  onPrintInvoice,
  onPrintDeliveryNote,
  onPrintReceipt,
  onOpenCheckPrint,
  onOpenTraitePrint,
  onDone,
  onCancelAutoAdvance
}) => (
  <div className="text-center py-6 space-y-4">
    <div className="w-16 h-16 bg-primary/15 text-primary border border-primary/20 rounded-full flex items-center justify-center mx-auto shadow-[0_0_20px_rgba(78,222,163,0.25)]">
      <CheckCircle className="w-10 h-10" />
    </div>
    <div>
      <h3 className="text-xl font-headline font-bold text-on-surface">
        Transaction Confirmée !
      </h3>
      <p className="text-xs text-on-surface-variant mt-1">
        N° Reçu : <span className="text-primary font-mono font-bold">{completedSale.receipt_number}</span>
      </p>
    </div>

    {completedSale.negative_stock_items && completedSale.negative_stock_items.length > 0 && (
      <div className="text-left bg-tertiary-container/20 border border-tertiary/40 text-tertiary rounded-xl p-3 space-y-1">
        <p className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5">
          <AlertTriangle className="w-4 h-4" />
          Stock passé en négatif
        </p>
        <ul className="text-pos-caption space-y-0.5">
          {completedSale.negative_stock_items.map(item => (
            <li key={item.product_id}>
              {item.name} : reste {item.stock_after.toFixed(3)} après une sortie de {item.quantity.toFixed(3)}
            </li>
          ))}
        </ul>
        <p className="text-pos-badge opacity-80">
          Vérifiez la marchandise ou créez un ajustement d'inventaire.
        </p>
      </div>
    )}

    {changeDue > 0 && (
      <div className="bg-primary/10 border border-primary/20 rounded-xl p-3 inline-block">
        <span className="text-pos-badge font-bold text-primary uppercase block tracking-wider">Monnaie à rendre</span>
        <span className="text-2xl font-headline font-black text-primary font-mono">{formatMoney(changeDue)}</span>
      </div>
    )}

    {printSuccessMessage && (
      <div className="block">
        <span className="inline-block bg-primary/15 border border-primary/30 text-primary text-xs font-bold py-2 px-4 rounded-xl shadow-sm">
          ✓ {printSuccessMessage}
        </span>
      </div>
    )}

    <div className="pt-3 flex flex-col sm:flex-row gap-2.5 justify-center items-center">
      <button
        type="button"
        onClick={onPrint58mm}
        disabled={isPrintingDirect}
        className="w-full sm:w-auto flex items-center justify-center gap-2 font-bold py-2.5 px-4 rounded-xl shadow-md transition-colors bg-surface-container-high hover:bg-surface-bright text-on-surface border border-surface-container-highest/60 text-xs sm:text-sm"
      >
        <Printer className={`w-4 h-4 text-primary ${isPrintingDirect ? 'animate-spin' : ''}`} />
        {isPrintingDirect ? 'Impression...' : printSuccessMessage ? 'Imprimé !' : 'Ticket thermique (58mm)'}
      </button>
      <button
        type="button"
        onClick={() => {
          onCancelAutoAdvance();
          onPrintInvoice(completedSale.sale_id);
        }}
        className="w-full sm:w-auto flex items-center justify-center gap-2 bg-secondary/15 hover:bg-secondary/25 text-secondary border border-secondary/30 font-bold py-2.5 px-4 rounded-xl shadow-md transition-colors text-xs sm:text-sm"
      >
        <FileText className="w-4 h-4" />
        Facture (A4)
      </button>
      {onPrintDeliveryNote && (
        <button
          type="button"
          onClick={() => {
            onCancelAutoAdvance();
            onPrintDeliveryNote(completedSale.sale_id);
          }}
          className="w-full sm:w-auto flex items-center justify-center gap-2 bg-tertiary/15 hover:bg-tertiary/25 text-tertiary border border-tertiary/30 font-bold py-2.5 px-4 rounded-xl shadow-md transition-colors text-xs sm:text-sm"
        >
          <Truck className="w-4 h-4" />
          Bon de Livraison (BL)
        </button>
      )}
      {parseFloat(checkPaid) > 0 && (
        <button
          type="button"
          onClick={onOpenCheckPrint}
          className="w-full sm:w-auto flex items-center justify-center gap-2 bg-secondary/15 hover:bg-secondary/25 text-secondary border border-secondary/30 font-bold py-2.5 px-4 rounded-xl shadow-md transition-colors text-xs sm:text-sm"
        >
          <Landmark className="w-4 h-4" />
          Imprimer Chèque
        </button>
      )}
      {parseFloat(traitePaid) > 0 && (
        <button
          type="button"
          onClick={onOpenTraitePrint}
          className="w-full sm:w-auto flex items-center justify-center gap-2 bg-primary/15 hover:bg-primary/25 text-primary border border-primary/30 font-bold py-2.5 px-4 rounded-xl shadow-md transition-colors text-xs sm:text-sm"
        >
          <FileCheck2 className="w-4 h-4" />
          Imprimer Traite
        </button>
      )}
    </div>

    <div className="flex justify-center gap-4 text-xs pt-1">
      <button
        type="button"
        onClick={() => {
          onCancelAutoAdvance();
          onPrintReceipt(completedSale.sale_id);
        }}
        className="text-on-surface-variant hover:text-on-surface underline text-xs"
      >
        Aperçu écran du ticket
      </button>
    </div>

    <div className="pt-2">
      <button
        ref={startNextSaleBtnRef}
        onClick={onDone}
        className="px-6 py-2.5 rounded-xl bg-primary hover:bg-primary/90 text-on-primary font-headline font-bold text-sm shadow-[0_0_20px_rgba(78,222,163,0.35)] transition-all active:scale-[0.98] min-h-[44px] inline-flex items-center justify-center gap-2"
      >
        <span>Nouvelle Vente (Entrée)</span>
        {autoAdvanceSeconds !== null && (
          <span className="text-xs bg-surface-container-lowest/20 px-2 py-0.5 rounded-full font-mono">
            {autoAdvanceSeconds}s
          </span>
        )}
      </button>
    </div>
  </div>
);

import React, { useEffect, useRef, useState } from 'react';
import { X, Printer } from 'lucide-react';
import type { SaleSummary } from '../../types/index.js';
import { formatMoney, formatDateTime, roundMoney } from '../../utils/formatters.js';
import { webUsbPrinter } from '../../services/hardware/webusb.js';
import { webBluetoothPrinter } from '../../services/hardware/webbluetooth.js';
import { nativeSppPrinter } from '../../services/hardware/nativeSpp.js';
import { clientDb } from '../../db/clientDb.js';
import { getShopInfo } from '../../services/shopInfo.js';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';

interface ReceiptPrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  saleId: string | null;
}

export const ReceiptPrintModal: React.FC<ReceiptPrintModalProps> = ({
  isOpen,
  onClose,
  saleId
}) => {
  useModalScanPause(isOpen);

  const [sale, setSale] = useState<SaleSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const printRef = useRef<HTMLDivElement>(null);
  const liveShop = getShopInfo();
  const shop = {
    ...liveShop,
    shop_name: sale?.shop_name_snapshot || liveShop.shop_name,
    shop_subtitle: sale?.shop_subtitle_snapshot || liveShop.shop_subtitle,
    shop_address: sale?.shop_address_snapshot || liveShop.shop_address,
    shop_city: sale?.shop_city_snapshot || liveShop.shop_city,
    shop_postal_code: sale?.shop_postal_code_snapshot || liveShop.shop_postal_code,
    shop_country: sale?.shop_country_snapshot || liveShop.shop_country,
    shop_phone: sale?.shop_phone_snapshot || liveShop.shop_phone,
    tax_id: sale?.shop_tax_id_snapshot || liveShop.tax_id,
    receipt_legal_mentions: sale?.receipt_legal_mentions_snapshot || liveShop.receipt_legal_mentions
  };

  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  useEffect(() => {
    if (isOpen && saleId) {
      fetchSaleDetails(saleId);
    } else {
      setSale(null);
    }
  }, [isOpen, saleId]);

  const fetchSaleDetails = async (id: string) => {
    try {
      setLoading(true);
      if (id.startsWith('temp_')) {
        const pending = await clientDb.pending_sync_queue.where('temp_client_id').equals(id).first();
        if (pending && pending.payload) {
          const p = pending.payload;
          // New payloads carry the POS-captured totals.
          // Fallback: recompute from queued items for payloads queued before
          // totals were included, so the reprint never shows 0.000 DT.
          let subtotalHT = Number(p.subtotal_ht) || 0;
          let tvaAmount = Number(p.tva_amount) || 0;
          let totalTTC = Number(p.total_ttc) || 0;
          setSale({
            id: p.temp_client_id || id,
            receipt_number: p.receipt_number || 'REC-OFFLINE-' + id.slice(5, 13).toUpperCase(),
            date: p.date || pending.created_at,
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
          return;
        }
      }

      const res = await fetch(`/api/sales/${id}`);
      if (res.ok) {
        const data = await res.json();
        setSale(data);
      }
    } catch (err) {
      console.warn('Failed to load sale details:', err);
    } finally {
      setLoading(false);
    }
  };

  const [printFeedback, setPrintFeedback] = useState<string | null>(null);

  const handlePrint = async () => {
    if (sale) {
      // 1. Check direct WebUSB if connected in browser
      if (webUsbPrinter.getStatus().isConnected) {
        await webUsbPrinter.printReceipt(sale);
        setPrintFeedback('Imprimé via WebUSB !');
        setTimeout(() => setPrintFeedback(null), 2500);
        return;
      }

      // 2. Check native Bluetooth Classic (SPP) bonded printer (MPT-II)
      if (nativeSppPrinter.getStatus().isConnected) {
        await nativeSppPrinter.printReceipt(sale);
        setPrintFeedback('Imprimé via Bluetooth SPP !');
        setTimeout(() => setPrintFeedback(null), 2500);
        return;
      }

      // 3. Check WebBluetooth if connected (Android)
      if (webBluetoothPrinter.getStatus().isConnected) {
        await webBluetoothPrinter.printReceipt(sale);
        setPrintFeedback('Imprimé via Bluetooth !');
        setTimeout(() => setPrintFeedback(null), 2500);
        return;
      }

      // 4. Attempt direct POS hardware driver (matches Kotlin DesktopReceiptPrinter libusb driver)
      try {
        const res = await fetch('/api/hardware/printer/print', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sale_id: sale.id, sale })
        });
        if (res.ok) {
          const data = await res.json();
          setPrintFeedback('Imprimé via H313 POS !');
          setTimeout(() => setPrintFeedback(null), 2500);
          return;
        }
      } catch (err) {
        console.warn('Backend printer call failed, falling back to browser print:', err);
      }
    }

    // 5. Fallback to standard browser print (with our clean 58mm CSS isolation)
    window.print();
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-background/80 backdrop-blur-md p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-200 print:p-0 print:bg-white print:static print:overflow-visible">
      <div className="my-auto bg-surface-container rounded-2xl shadow-2xl max-w-sm w-full max-h-[calc(100dvh-1rem)] overflow-hidden flex flex-col border border-surface-container-highest/60 text-on-surface print:border-none print:shadow-none print:w-auto print:max-w-none print:overflow-visible print:h-auto print:max-h-none">
        {/* Header */}
        <div className="shrink-0 bg-surface-container-low text-on-surface px-4 py-3 flex items-center justify-between border-b border-surface-container-highest/60 print:hidden">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-primary/15 border border-primary/30 flex items-center justify-center text-primary">
              <Printer className="w-3.5 h-3.5" />
            </div>
            <span className="text-sm font-headline font-bold text-on-surface">Ticket Thermique 58mm</span>
          </div>
          <button
            onClick={onClose}
            aria-label="Fermer"
            className="text-on-surface-variant hover:text-on-surface min-w-[44px] min-h-[44px] flex items-center justify-center p-2 rounded-lg hover:bg-surface-container-high transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Receipt Container */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 bg-surface-container-lowest flex justify-center print:p-0 print:bg-white print:m-0 print:overflow-visible">
          {loading || !sale ? (
            <div className="py-12 text-center text-xs text-slate-500">Chargement du ticket...</div>
          ) : (
            <div
              ref={printRef}
              className="printable-receipt bg-white p-4 shadow-sm border border-slate-300 w-[240px] text-xs font-mono leading-tight text-black print:w-[58mm] print:max-w-[58mm] print:shadow-none print:border-none print:m-0 print:p-1"
              style={{ fontFamily: 'Courier, monospace' }}
            >
              {/* Shop Header */}
              <div className="text-center pb-2 border-b border-dashed border-black">
                {shop.shop_name ? <div className="font-bold text-sm uppercase">{shop.shop_name}</div> : null}
                {shop.shop_subtitle ? <div className="text-xs">{shop.shop_subtitle}</div> : null}
                {shop.shop_address ? <div className="text-xs">{shop.shop_address}</div> : null}
                {(shop.shop_postal_code || shop.shop_city) ? (
                  <div className="text-xs">
                    {[shop.shop_postal_code, shop.shop_city, shop.shop_country && shop.shop_country !== 'TN' ? shop.shop_country : '']
                      .filter(Boolean)
                      .join(' ')}
                  </div>
                ) : null}
                {shop.shop_phone ? <div className="text-xs">Tél: {shop.shop_phone}</div> : null}
                {shop.tax_id ? <div className="text-xs text-slate-600">MF: {shop.tax_id}</div> : null}
              </div>

              {/* Receipt Metadata */}
              <div className="py-2 border-b border-dashed border-black text-xs space-y-0.5">
                <div className="flex justify-between">
                  <span>Ticket:</span>
                  <span className="font-bold">{sale.receipt_number}</span>
                </div>
                <div className="flex justify-between">
                  <span>Date:</span>
                  <span>{formatDateTime(sale.date)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Client:</span>
                  <span>{sale.customer_name || 'Passager'}</span>
                </div>
              </div>

              {/* Line Items */}
              <div className="py-2 border-b border-dashed border-black space-y-1">
                <div className="flex justify-between font-bold text-xs">
                  <span>Article</span>
                  <span>Total</span>
                </div>
                {sale.items?.map(item => {
                  const name = item.description || item.name || (item as any).catalog_product_name || (item as any).quick_add_name || 'Article';
                  const discount = Number(item.discount_amount) || 0;
                  const computedFull = roundMoney((Number(item.quantity) || 0) * (Number(item.unit_price) || 0));
                  const fullTotal = computedFull > 0
                    ? computedFull
                    : roundMoney((Number(item.total_line ?? (item as any).line_total) || 0) + discount);
                  return (
                    <div key={item.id} className="text-xs">
                      <div className="truncate font-semibold">{name}</div>
                      <div className="flex justify-between text-slate-600 text-xs">
                        <span>
                          {item.quantity} x {formatMoney(item.unit_price)}
                          {item.pack_multiplier > 1 ? ` (x${item.pack_multiplier})` : ''}
                        </span>
                        <span className="text-black font-semibold">{formatMoney(fullTotal)}</span>
                      </div>
                      {discount > 0 && (
                        <div className="flex justify-between text-slate-700 print:text-black text-xs italic">
                          <span className="pl-2">Remise:</span>
                          <span className="font-semibold text-rose-700 print:text-black">-{formatMoney(discount)}</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Totals */}
              <div className="py-2 border-b border-dashed border-black space-y-0.5 text-xs">
                {(sale.total_discount || 0) > 0 && (
                  <div className="flex justify-between text-emerald-800 font-medium">
                    <span>Remise globale:</span>
                    <span>-{formatMoney(sale.total_discount || 0)}</span>
                  </div>
                )}
                <div className="flex justify-between text-xs pt-1">
                  <span>Sous-total HT:</span>
                  <span>{formatMoney(sale.subtotal_ht || 0)}</span>
                </div>
                {(sale.fodec_amount || 0) > 0 && (
                  <div className="flex justify-between text-xs">
                    <span>FODEC:</span>
                    <span>{formatMoney(sale.fodec_amount)}</span>
                  </div>
                )}
                {(() => {
                  const vatRows = (sale.tax_breakdown || []).filter(component => component.kind === 'VAT');
                  if (vatRows.length === 0) {
                    return (
                      <div className="flex justify-between text-xs">
                        <span>TVA:</span>
                        <span>{formatMoney(sale.tva_amount || 0)}</span>
                      </div>
                    );
                  }
                  return vatRows.map((row, index) => (
                    <div key={`${row.rate}-${index}`} className="flex justify-between text-xs">
                      <span>TVA {row.rate}%</span>
                      <span>{formatMoney(row.amount)}</span>
                    </div>
                  ));
                })()}
                <div className="flex justify-between font-bold text-xs">
                  <span>TOTAL TTC:</span>
                  <span>{formatMoney(sale.total_ttc)}</span>
                </div>
                {(sale.timbre_amount || 0) > 0 && (
                  <div className="flex justify-between text-xs">
                    <span>Timbre fiscal:</span>
                    <span>{formatMoney(sale.timbre_amount)}</span>
                  </div>
                )}
                {(sale.vat_retention_paid || 0) > 0 && (
                  <div className="flex justify-between text-xs">
                    <span>TVA retenue {sale.vat_retention_rate || 25}%:</span>
                    <span>-{formatMoney(sale.vat_retention_paid)}</span>
                  </div>
                )}
                <div className="flex justify-between font-bold text-sm pt-1 border-t border-black">
                  <span>NET À PAYER:</span>
                  <span>{formatMoney(
                    sale.amount_to_collect ??
                    ((sale.total_due ?? ((sale.total_ttc || 0) + (sale.timbre_amount || 0))) - (sale.vat_retention_paid || 0))
                  )}</span>
                </div>
              </div>

              {/* Payments */}
              <div className="py-2 border-b border-dashed border-black space-y-0.5 text-xs">
                {sale.cash_paid > 0 && (
                  <div className="flex justify-between">
                    <span>Espèces:</span>
                    <span>{formatMoney(sale.cash_paid)}</span>
                  </div>
                )}
                {sale.wallet_paid > 0 && (
                  <div className="flex justify-between">
                    <span>Solde Portefeuille:</span>
                    <span>{formatMoney(sale.wallet_paid)}</span>
                  </div>
                )}
                {sale.credit_amount > 0 && (
                  <div className="flex justify-between text-amber-900 font-bold">
                    <span>Bon de Crédit:</span>
                    <span>{formatMoney(sale.credit_amount)}</span>
                  </div>
                )}
                {(sale.change_given || 0) > 0 && (sale.cash_paid || 0) > 0 && (
                  <div className="flex justify-between">
                    <span>Espèces reçues:</span>
                    <span>{formatMoney((sale.cash_paid || 0) + (sale.change_given || 0))}</span>
                  </div>
                )}
                {(sale.change_given || 0) > 0 && (
                  <div className="flex justify-between text-emerald-700 font-bold">
                    <span>Rendu monnaie:</span>
                    <span>{formatMoney(sale.change_given || 0)}</span>
                  </div>
                )}
              </div>

              {/* Footer Notice */}
              <div className="text-center pt-3 text-xs space-y-0.5">
                {shop.receipt_legal_mentions ? (
                  <div className="whitespace-pre-line">{shop.receipt_legal_mentions}</div>
                ) : (
                  <div>Merci de votre visite!</div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="shrink-0 p-3 sm:p-4 bg-surface-container-low border-t border-surface-container-highest/60 flex flex-col gap-2 print:hidden">
          {printFeedback && (
            <div className="text-center text-xs font-bold text-primary bg-primary/15 border border-primary/30 py-1.5 px-3 rounded-xl shadow-xs">
              ✓ {printFeedback}
            </div>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 min-h-[44px] py-2.5 bg-surface-container-high hover:bg-surface-container-highest text-on-surface font-bold rounded-xl text-xs transition-colors"
            >
              Fermer
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="flex-1 min-h-[44px] py-2.5 bg-primary hover:opacity-90 text-on-primary font-bold rounded-xl text-xs shadow transition-colors flex items-center justify-center gap-1.5"
            >
              <Printer className="w-3.5 h-3.5" />
              Imprimer (58mm)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

import React, { useEffect, useState } from 'react';
import { X, Truck, Printer, Eye, EyeOff, AlertTriangle, RefreshCw } from 'lucide-react';
import type { SaleSummary, DeliveryNote } from '../../types/index.js';
import { formatMoney, formatDate } from '../../utils/formatters.js';
import { calculateTaxBreakdown } from '../../utils/tax.js';
import { getShopInfo } from '../../services/shopInfo.js';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';

interface DeliveryNotePrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  saleId: string | null;
}

export const DeliveryNotePrintModal: React.FC<DeliveryNotePrintModalProps> = ({
  isOpen,
  onClose,
  saleId
}) => {
  useModalScanPause(isOpen);

  const [sale, setSale] = useState<SaleSummary | null>(null);
  const [deliveryNote, setDeliveryNote] = useState<DeliveryNote | null>(null);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showPrices, setShowPrices] = useState(true);
  const liveShop = getShopInfo();
  const shop = {
    ...liveShop,
    shop_name: (sale as any)?.shop_name_snapshot || liveShop.shop_name,
    shop_subtitle: (sale as any)?.shop_subtitle_snapshot || liveShop.shop_subtitle,
    shop_address: (sale as any)?.shop_address_snapshot || liveShop.shop_address,
    shop_phone: (sale as any)?.shop_phone_snapshot || liveShop.shop_phone,
    tax_id: (sale as any)?.shop_tax_id_snapshot || liveShop.tax_id,
    delivery_note_legal_mentions: (sale as any)?.delivery_note_legal_mentions_snapshot || liveShop.delivery_note_legal_mentions
  };
  const isDraft = Boolean(sale) && !deliveryNote && !error && !loading;
  const canCreate = Boolean(sale) && !deliveryNote && !loading;

  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  useEffect(() => {
    if (isOpen && saleId) {
      loadDeliveryNote(saleId);
    } else {
      setSale(null);
      setDeliveryNote(null);
      setError(null);
    }
  }, [isOpen, saleId]);

  const loadDeliveryNote = async (id: string) => {
    try {
      setLoading(true);
      setError(null);

      if (id.startsWith('temp_')) {
        setError('Disponible après synchronisation');
        setDeliveryNote(null);
        setSale(null);
        return;
      }

      // Fetch full sale
      const saleRes = await fetch(`/api/sales/${id}`);
      if (!saleRes.ok) {
        setError('Serveur indisponible, réessayer');
        setDeliveryNote(null);
        return;
      }
      const saleData = await saleRes.json();
      setSale(saleData);

      // Read-only check. A missing BL is a draft, not a reason to create one:
      // the legal number is issued only by the explicit create button.
      const blRes = await fetch(`/api/sales/${id}/delivery-note`);
      if (blRes.ok) {
        setDeliveryNote(await blRes.json());
        setError(null);
      } else if (blRes.status === 404) {
        setDeliveryNote(null);
        setError(null);
      } else {
        setDeliveryNote(null);
        setError('Serveur indisponible, réessayer');
      }
    } catch (err) {
      console.warn('Failed to load delivery note:', err);
      setError('Serveur indisponible, réessayer');
      setDeliveryNote(null);
    } finally {
      setLoading(false);
    }
  };

  const createDeliveryNote = async () => {
    if (!saleId || !sale || creating) return;
    setCreating(true);
    setError(null);
    try {
      const res = await fetch(`/api/sales/${saleId}/delivery-note`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Création du bon de livraison impossible.');
      }
      setDeliveryNote(data);
    } catch (err: any) {
      setError(err?.message || 'Création du bon de livraison impossible.');
    } finally {
      setCreating(false);
    }
  };

  const handlePrint = () => {
    if (!deliveryNote?.number) return;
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
            <div className="w-8 h-8 rounded-xl bg-tertiary/15 border border-tertiary/30 flex items-center justify-center text-tertiary">
              <Truck className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-headline font-bold text-on-surface">Bon de Livraison (BL)</h2>
              <p className="text-[11px] text-on-surface-variant">Bordereau de livraison matériel</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setShowPrices(!showPrices)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors border ${
                showPrices
                  ? 'bg-secondary/15 text-secondary border-secondary/30'
                  : 'bg-tertiary/15 text-tertiary border-tertiary/30'
              }`}
              title="Basculer l'affichage des prix"
            >
              {showPrices ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              <span>{showPrices ? 'Avec prix (TTC)' : 'Sans prix (Quantités seules)'}</span>
            </button>
            <button
              onClick={onClose}
              aria-label="Fermer"
              className="text-on-surface-variant hover:text-on-surface min-w-[44px] min-h-[44px] flex items-center justify-center p-2 rounded-lg hover:bg-surface-container-high transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Printable Page Content */}
        <div className="flex-1 min-h-0 p-4 sm:p-8 overflow-y-auto bg-surface-container-lowest flex flex-col items-center print:p-0 print:bg-white print:overflow-visible">
          {error && (
            <div className="w-full max-w-2xl mb-4 bg-amber-50 border border-amber-200 text-amber-800 px-4 py-3 rounded-xl flex items-center justify-between gap-3 text-xs print:hidden">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0" />
                <span>{error}</span>
              </div>
              <button
                type="button"
                onClick={() => saleId && loadDeliveryNote(saleId)}
                className="px-3 py-1 bg-amber-200 hover:bg-amber-300 text-amber-900 font-bold rounded-lg transition-colors flex items-center gap-1"
              >
                <RefreshCw className="w-3 h-3" />
                Réessayer
              </button>
            </div>
          )}

          {loading ? (
            <div className="py-16 text-center text-sm text-slate-500">Chargement du bon de livraison...</div>
          ) : !sale ? (
            <div className="py-16 text-center text-sm text-slate-600 italic">
              Aucun détail de vente à afficher.
            </div>
          ) : (
            <div className="printable-delivery-note bg-white p-4 sm:p-8 shadow-md border border-slate-300 w-full max-w-2xl text-slate-800 text-xs flex flex-col justify-between min-h-[700px] print:w-full print:max-w-none print:shadow-none print:border-none print:p-0">
              <div>
                {isDraft && (
                  <div className="mb-4 border border-amber-300 bg-amber-50 text-amber-900 px-3 py-2 rounded-lg font-bold text-xs print:hidden">
                    Aucun BL émis — brouillon sans numéro. Vérifiez le client, la date et les quantités ci-dessous, puis créez le bon de livraison.
                  </div>
                )}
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
                      {shop.shop_phone ? <div>Tél: {shop.shop_phone}</div> : null}
                      {shop.tax_id ? (
                        <div>Matricule Fiscal: <span className="font-semibold">{shop.tax_id}</span></div>
                      ) : null}
                    </div>
                  </div>

                  <div className="text-right">
                    <div className="inline-block bg-emerald-700 text-white font-bold px-3 py-1.5 rounded-lg text-sm mb-2">
                      BON DE LIVRAISON
                    </div>
                    <div className="text-xs text-slate-700 font-mono space-y-0.5">
                      <div>
                        N° BL:{' '}
                        <span className="font-bold text-slate-900">
                          {deliveryNote?.number || '—'}
                        </span>
                      </div>
                      <div>Date: {formatDate(sale.date)}</div>
                      <div className="text-xs text-slate-500">Réf. Vente: {sale.receipt_number}</div>
                    </div>
                  </div>
                </div>

                {deliveryNote?.status === 'CANCELLED' && (
                  <div className="border-2 border-rose-700 bg-rose-50 text-rose-800 p-3 text-center font-black uppercase tracking-widest mb-6">
                    Bon de livraison annulé — {deliveryNote.cancellation_reason || 'sans motif'}
                  </div>
                )}

                {/* Recipient Box */}
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mb-6">
                  <span className="text-xs font-bold text-slate-600 uppercase tracking-wider block mb-1">
                    Destinataire / Livré à :
                  </span>
                  <div className="font-bold text-sm text-slate-900">
                    {sale.customer_name || 'Client Passager'}
                  </div>
                  {(sale as any).customer_address && (
                    <div className="text-xs text-slate-600 mt-0.5">
                      Adresse: {(sale as any).customer_address}
                    </div>
                  )}
                  {(sale as any).customer_phone && (
                    <div className="text-xs text-slate-600 mt-0.5">
                      Tél: {(sale as any).customer_phone}
                    </div>
                  )}
                  <div className="text-xs text-slate-600 italic mt-1">
                    Livraison magasin / site client
                  </div>
                </div>

                {/* Items Table */}
                <table className="w-full text-left border-collapse mb-6">
                  <thead>
                    <tr className="border-b-2 border-slate-300 text-slate-600 text-xs uppercase">
                      <th className="py-2 px-2">Désignation</th>
                      <th className="py-2 px-2 text-center">Cond.</th>
                      <th className="py-2 px-2 text-center">Quantité</th>
                      {showPrices && (
                        <>
                          <th className="py-2 px-2 text-right">P.U. (DT)</th>
                          <th className="py-2 px-2 text-right">Total (DT)</th>
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {sale.items?.map(item => {
                      const name = item.description || item.name || (item as any).catalog_product_name || (item as any).quick_add_name || 'Article';
                      const lineTotal = item.total_line ?? (item as any).line_total ?? (item.quantity * item.unit_price);
                      return (
                        <tr key={item.id} className="text-xs">
                          <td className="py-2 px-2 font-medium text-slate-900">
                            {name}
                          </td>
                          <td className="py-2 px-2 text-center text-slate-600">
                            {item.pack_multiplier > 1 ? `Pack ×${item.pack_multiplier}` : 'Unité'}
                          </td>
                          <td className="py-2 px-2 text-center font-mono font-bold text-slate-900">
                            {item.quantity}
                          </td>
                          {showPrices && (
                            <>
                              <td className="py-2 px-2 text-right font-mono">{formatMoney(item.unit_price)}</td>
                              <td className="py-2 px-2 text-right font-mono font-bold text-slate-900">
                                {formatMoney(lineTotal)}
                              </td>
                            </>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Bottom Totals & Signature */}
              <div className="pt-4 border-t border-slate-200">
                {showPrices && (
                  <div className="flex justify-end mb-6">
                    <div className="w-1/2 space-y-1.5 text-xs">
                      {(sale.total_discount || 0) > 0 && (
                        <div className="flex justify-between text-emerald-700 font-medium">
                          <span>Remise globale:</span>
                          <span className="font-mono">-{formatMoney(sale.total_discount || 0)}</span>
                        </div>
                      )}
                      <div className="flex justify-between text-sm font-black text-slate-900 pt-2 border-t-2 border-slate-800">
                        <span>TOTAL TTC:</span>
                        <span className="font-mono text-base text-blue-700">
                          {formatMoney(sale.total_ttc)}
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {shop.delivery_note_legal_mentions ? (
                  <div className="mb-4 pt-3 border-t border-slate-200 text-[10px] leading-relaxed text-slate-600 whitespace-pre-line">
                    {shop.delivery_note_legal_mentions}
                  </div>
                ) : null}

                {/* Two Signature Boxes (Carrier / Receiver) */}
                <div className="grid grid-cols-2 gap-6 pt-2">
                  <div className="border border-dashed border-slate-300 rounded-xl p-4 text-center h-32 flex flex-col justify-between bg-slate-50/50">
                    <span className="text-xs font-bold text-slate-600 uppercase tracking-wide">
                      Signature et cachet du transporteur / livreur
                    </span>
                    <span className="text-xs text-slate-600 italic">Marchandise prise en charge</span>
                  </div>

                  <div className="border border-dashed border-slate-300 rounded-xl p-4 text-center h-32 flex flex-col justify-between bg-slate-50/50">
                    <span className="text-xs font-bold text-slate-600 uppercase tracking-wide">
                      Signature et cachet du client / réceptionnaire
                    </span>
                    <span className="text-xs text-slate-600 italic">Reçu conforme en quantité et qualité</span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Modal Actions */}
        <div className="shrink-0 p-3 sm:p-4 bg-surface-container-low border-t border-surface-container-highest/60 flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-3 print:hidden">
          <div className="text-xs text-on-surface-variant">
            Mode actif: <span className="font-semibold text-on-surface">{showPrices ? 'Avec prix et totaux TTC' : 'Quantités seules (sans prix)'}</span>
          </div>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] py-2.5 px-4 bg-surface-container-high hover:bg-surface-container-highest text-on-surface font-bold rounded-xl text-xs sm:text-sm transition-colors"
            >
              Fermer
            </button>
            {canCreate && (
              <button
                type="button"
                onClick={() => void createDeliveryNote()}
                disabled={creating}
                className="min-h-[44px] py-2.5 px-5 bg-tertiary text-on-tertiary font-bold rounded-xl text-xs sm:text-sm shadow transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <Truck className="w-4 h-4" />
                {creating ? 'Création…' : 'Créer le bon de livraison'}
              </button>
            )}
            <button
              type="button"
              onClick={handlePrint}
              disabled={!deliveryNote?.number || loading}
              className="min-h-[44px] py-2.5 px-5 bg-primary hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed text-on-primary font-bold rounded-xl text-xs sm:text-sm shadow transition-colors flex items-center justify-center gap-2"
            >
              <Printer className="w-4 h-4" />
              Imprimer Bon de Livraison
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

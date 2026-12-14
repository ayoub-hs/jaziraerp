import React, { useState, useEffect, useRef } from 'react';
import { 
  Search, 
  Printer, 
  FileText, 
  RotateCcw, 
  Eye, 
  X, 
  AlertCircle, 
  Calendar,
  Filter,
  RefreshCw,
  Plus,
  Truck,
  Ban,
  Gift,
  ShieldCheck,
  EllipsisVertical
} from 'lucide-react';
import { formatMoney, formatDateTime } from '../../utils/formatters.js';
import { RefundModal } from '../shared/RefundModal.js';
import { CreditNotePrintModal } from '../shared/CreditNotePrintModal.js';
import { DocumentCancelModal } from '../shared/DocumentCancelModal.js';
import { GiftReceiptModal } from '../shared/GiftReceiptModal.js';
import { GiftReceiptVerifyModal } from '../shared/GiftReceiptVerifyModal.js';
import { FiscalInvoiceModal } from './FiscalInvoiceModal.js';
import { FiscalInvoicePrintModal } from '../shared/FiscalInvoicePrintModal.js';
import { getCashierSession, isAdminAuthenticated } from '../../services/adminSession.js';
import { PaymentBreakdown, SettlementBadge } from '../shared/PaymentBreakdown.js';
import { DateInput } from '../shared/DateInput.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';

interface SalesHistoryTabProps {
  onPrintReceipt: (saleId: string) => void;
  onPrintInvoice: (saleId: string) => void;
  onPrintDeliveryNote?: (saleId: string) => void;
}

export const SalesHistoryTab: React.FC<SalesHistoryTabProps> = ({
  onPrintReceipt,
  onPrintInvoice,
  onPrintDeliveryNote
}) => {
  const [sales, setSales] = useState<any[]>([]);
  const [openMenuSaleId, setOpenMenuSaleId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [status, setStatus] = useState('ALL');
  
  // Pagination
  const [limit] = useState(25);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const isFetchingRef = useRef(false);

  // Detail Modal
  const [selectedSaleId, setSelectedSaleId] = useState<string | null>(null);
  const [saleDetail, setSaleDetail] = useState<any | null>(null);
  const [saleRefunds, setSaleRefunds] = useState<any[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  // Refund Modal
  const [refundModalSaleId, setRefundModalSaleId] = useState<string | null>(null);
  const [creditNoteId, setCreditNoteId] = useState<string | null>(null);
  const [fiscalInvoiceSaleId, setFiscalInvoiceSaleId] = useState<string | null>(null);
  const [giftReceiptSaleId, setGiftReceiptSaleId] = useState<string | null>(null);
  const [verifyGiftOpen, setVerifyGiftOpen] = useState(false);
  const [fiscalInvoicePrintId, setFiscalInvoicePrintId] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<{
    type: 'INVOICE' | 'DELIVERY_NOTE' | 'FISCAL_INVOICE';
    number: string;
    id?: string;
  } | null>(null);

  useDialogA11y<HTMLDivElement>(
    Boolean(selectedSaleId),
    () => setSelectedSaleId(null),
    '[data-dialog="sale-detail"]'
  );

  const fetchSales = async (currentOffset = 0, append = false) => {
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;
    setLoading(true);
    setError(null);

    try {
      const params = new URLSearchParams();
      if (search.trim()) params.append('search', search.trim());
      if (fromDate) params.append('from_date', fromDate);
      if (toDate) params.append('to_date', toDate);
      if (status !== 'ALL') params.append('status', status);
      params.append('limit', String(limit));
      params.append('offset', String(currentOffset));

      const res = await fetch(`/api/sales?${params.toString()}`);
      if (!res.ok) {
        throw new Error(`Échec du chargement des ventes (${res.status})`);
      }
      const data: any[] = await res.json();
      if (append) {
        setSales(prev => [...prev, ...data]);
      } else {
        setSales(data);
      }
      setHasMore(data.length === limit);
      setOffset(currentOffset);
    } catch (err: any) {
      setError(err.message || 'Erreur lors du chargement des ventes');
    } finally {
      setLoading(false);
      isFetchingRef.current = false;
    }
  };

  useEffect(() => {
    fetchSales(0, false);
  }, [fromDate, toDate, status]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    fetchSales(0, false);
  };

  const handleLoadMore = () => {
    if (!loading && hasMore) {
      fetchSales(offset + limit, true);
    }
  };

  const handleOpenDetail = async (sale: any) => {
    setSelectedSaleId(sale.id);
    setLoadingDetail(true);
    setDetailError(null);
    setSaleDetail(null);
    setSaleRefunds([]);

    try {
      const [detailRes, refundsRes] = await Promise.all([
        fetch(`/api/sales/${sale.id}`),
        fetch(`/api/sales/${sale.id}/refunds`)
      ]);

      if (!detailRes.ok) throw new Error('Échec du chargement des détails de la vente');
      const detailData = await detailRes.json();
      setSaleDetail(detailData);

      if (refundsRes.ok) {
        setSaleRefunds(await refundsRes.json());
      }
    } catch (err: any) {
      setDetailError(err.message || 'Échec du chargement des détails de la vente');
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleRefundSuccess = () => {
    fetchSales(0, false);
    if (selectedSaleId) {
      handleOpenDetail({ id: selectedSaleId });
    }
  };

  const handleCancelDocument = async (reason: string) => {
    if (!saleDetail || !cancelTarget) return;
    const endpoint = cancelTarget.type === 'FISCAL_INVOICE'
      ? `/api/fiscal-invoices/${cancelTarget.id}/cancel`
      : cancelTarget.type === 'INVOICE'
        ? `/api/sales/${saleDetail.id}/invoice/cancel`
        : `/api/sales/${saleDetail.id}/delivery-note/cancel`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Annulation impossible.');
    setCancelTarget(null);
    fetchSales(0, false);
    await handleOpenDetail({ id: saleDetail.id });
  };


  useEffect(() => {
    if (!openMenuSaleId) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!(event.target as HTMLElement).closest('[data-sale-menu]')) setOpenMenuSaleId(null);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [openMenuSaleId]);

  // T18: one action list shared by the desktop row icons and the phone card menu.
  const saleActionItems = (sale: any) => {
    const isFullRefund = sale.status === 'FULLY_REFUNDED';
    const items = [
      {
        key: 'receipt', label: 'Réimprimer le ticket', icon: <Printer className="w-3.5 h-3.5" />,
        onClick: () => onPrintReceipt(sale.id), disabled: false, className: ''
      },
      {
        key: 'gift', label: 'Bon cadeau', icon: <Gift className="w-3.5 h-3.5" />,
        ariaLabel: `Bon cadeau ${sale.receipt_number}`,
        onClick: () => setGiftReceiptSaleId(sale.id), disabled: false, className: ''
      },
      {
        key: 'invoice',
        label: (sale.document_type === 'FACTURE' || sale.invoice_number) ? 'Facture A4' : 'Facturer le ticket',
        title: (sale.document_type === 'FACTURE' || sale.invoice_number) ? 'Facture A4 professionnelle' : 'Facturer le ticket (facture différée)',
        icon: <FileText className="w-3.5 h-3.5" />,
        onClick: () => {
          if (sale.document_type === 'FACTURE' || sale.invoice_number) {
            onPrintInvoice(sale.id);
            return;
          }
          if (isAdminAuthenticated()) {
            setFiscalInvoiceSaleId(sale.id);
            return;
          }
          void handleOpenDetail(sale);
        },
        disabled: false, className: 'hover:text-sky-400'
      },
      ...(onPrintDeliveryNote ? [{
        key: 'delivery-note',
        label: sale.delivery_note_number ? `BL ${sale.delivery_note_number}` : 'Créer un BL',
        icon: <Truck className="w-3.5 h-3.5" />,
        ariaLabel: sale.delivery_note_number ? `BL ${sale.delivery_note_number}` : 'Créer un BL',
        onClick: () => onPrintDeliveryNote(sale.id), disabled: false, className: 'hover:text-success'
      }] : []),
      {
        key: 'refund', label: 'Remboursement', icon: <RotateCcw className="w-3.5 h-3.5" />,
        onClick: () => setRefundModalSaleId(sale.id), disabled: isFullRefund,
        className: isFullRefund ? '' : 'hover:text-error'
      },
      {
        key: 'detail', label: 'Détails de la vente', icon: <Eye className="w-3.5 h-3.5" />,
        onClick: () => handleOpenDetail(sale), disabled: false, className: ''
      }
    ];
    return items;
  };

  return (
    <>
      <div className="space-y-4">
      {/* Header & Controls */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3">
        <div>
          <h2 className="text-lg font-black text-on-surface">Historique des Ventes</h2>
          <p className="text-xs text-on-surface-variant">Rechercher les reçus, réimprimer, imprimer facture A4 et traiter les remboursements</p>
        </div>
        <button
          type="button"
          onClick={() => fetchSales(0, false)}
          className="px-3 py-1.5 bg-surface-container-low hover:bg-surface-container-high text-on-surface font-bold rounded-xl text-xs flex items-center gap-1.5 transition-colors"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Actualiser</span>
        </button>
      </div>

      {/* Filter Bar */}
      <div className="bg-surface-container p-3 rounded-2xl border border-surface-container-highest/60 shadow-sm flex flex-col md:flex-row gap-2.5 items-stretch md:items-center text-xs">
        <form onSubmit={handleSearchSubmit} className="flex-1 flex gap-2">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-on-surface-variant absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Recherche par reçu (REC-...) ou nom client..."
              value={search}
              onChange={e => setSearch(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl focus:outline-none focus:ring-1 focus:ring-primary min-h-[44px]"
            />
          </div>
          <button
            type="submit"
            className="min-h-[44px] px-4 py-1.5 bg-primary hover:bg-primary-hover text-on-primary font-bold rounded-xl cursor-pointer"
          >
            Filtrer
          </button>
        </form>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <DateInput
              value={fromDate}
              onChange={setFromDate}
              valueFormat="ISO"
              className="w-32 min-h-[44px]"
              aria-label="Date de début"
            />
            <span className="text-on-surface-variant font-semibold">à</span>
            <DateInput
              value={toDate}
              onChange={setToDate}
              valueFormat="ISO"
              className="w-32 min-h-[44px]"
              aria-label="Date de fin"
            />
          </div>

          <div className="flex items-center gap-1">
            <Filter className="w-3.5 h-3.5 text-on-surface-variant" />
            <select
              aria-label="Filtrer par statut"
              value={status}
              onChange={e => setStatus(e.target.value)}
              className="bg-surface-container-high border border-surface-container-highest/60 rounded-xl px-2.5 py-1.5 text-xs text-on-surface focus:outline-none focus:ring-1 focus:ring-primary font-medium min-h-[44px] cursor-pointer"
            >
              <option value="ALL">Tous les statuts</option>
              <option value="COMPLETED">Complétée</option>
              <option value="PARTIALLY_REFUNDED">Partiellement remboursée</option>
              <option value="FULLY_REFUNDED">Totalement remboursée</option>
            </select>
          </div>

          <button
            type="button"
            onClick={() => setVerifyGiftOpen(true)}
            className="min-h-[44px] px-3 py-1.5 bg-surface-container-high hover:bg-surface-container-highest text-on-surface border border-surface-container-highest/60 font-bold rounded-xl text-xs flex items-center gap-1.5"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            Vérifier un bon cadeau
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 bg-error-container/40 border border-error/40 text-error text-xs rounded-xl flex items-center gap-2">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Sales Table */}
      <div className="bg-surface-container rounded-2xl shadow-sm border border-surface-container-highest/60 overflow-hidden flex flex-col max-h-[calc(100vh-280px)]">
        <div data-testid="sales-table" className="hidden md:block overflow-x-auto overflow-y-auto flex-1">
          <table className="w-full text-left border-collapse text-xs min-w-[760px]">
            <thead className="sticky top-0 bg-surface-container-high z-10 shadow-xs">
              <tr className="border-b border-surface-container-highest/60 font-bold text-on-surface-variant uppercase text-pos-caption">
                <th className="py-2.5 px-3">N° Reçu</th>
                <th className="py-2.5 px-3">Date</th>
                <th className="py-2.5 px-3">Client</th>
                <th className="py-2.5 px-3">Caisse</th>
                <th className="py-2.5 px-3 text-right">Total TTC</th>
                <th className="py-2.5 px-3 text-right">Règlement</th>
                <th className="py-2.5 px-3 text-center">Statut</th>
                <th className="py-2.5 px-3 text-right sticky right-0 bg-surface-container-high z-20">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-container-highest/40">
              {sales.map(s => {
                const isFullRefund = s.status === 'FULLY_REFUNDED';
                return (
                  <tr 
                    key={s.id} 
                    className="hover:bg-surface-container-high/60 transition-colors cursor-pointer group"
                    onClick={() => handleOpenDetail(s)}
                  >
                    <td className="py-2 px-3 font-mono font-bold text-on-surface group-hover:text-primary text-pos-body">
                      {s.receipt_number}
                    </td>
                    <td className="py-2 px-3 text-on-surface-variant whitespace-nowrap text-pos-body">
                      {formatDateTime(s.date)}
                    </td>
                    <td className="py-2 px-3 font-medium text-on-surface text-pos-body">
                      {s.customer_name || <span className="text-on-surface-variant italic">Passager</span>}
                    </td>
                    <td className="py-2 px-3 text-on-surface-variant text-pos-body">
                      {s.counter_name || s.session_number || '—'}
                    </td>
                    <td className="py-2 px-3 text-right font-mono font-bold text-on-surface whitespace-nowrap text-pos-body tabular-nums">
                      {formatMoney(s.total_ttc)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono text-pos-badge text-on-surface-variant whitespace-nowrap tabular-nums">
                      <PaymentBreakdown sale={s} variant="compact" showStatus={false} />
                    </td>
                    <td className="py-2 px-3 text-center">
                      <SettlementBadge sale={s} />
                    </td>
                    <td className="py-2 px-3 text-right sticky right-0 bg-surface-container group-hover:bg-surface-container-high" onClick={e => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-1">
                        {saleActionItems(s).map(item => (
                          <button
                            key={item.key}
                            type="button"
                            onClick={item.onClick}
                            disabled={item.disabled}
                            title={item.title || item.label}
                            aria-label={item.ariaLabel || item.label}
                            className={`min-h-[44px] min-w-[44px] flex items-center justify-center p-1.5 rounded-lg transition-colors cursor-pointer ${item.disabled ? 'text-on-surface-variant/30 cursor-not-allowed' : `text-on-surface-variant hover:bg-surface-container-high ${item.className}`}`}
                          >
                            {item.icon}
                          </button>
                        ))}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* T18: phone cards (table takes over from md up) */}
        <div className="md:hidden flex-1 overflow-y-auto p-2 space-y-2">
          {sales.map(s => (
            <article
              key={s.id}
              data-testid="sale-card"
              className="rounded-xl border border-surface-container-highest/60 bg-surface-container-high/60 p-3 space-y-1.5 cursor-pointer"
              onClick={() => handleOpenDetail(s)}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-mono font-bold text-on-surface truncate">{s.receipt_number}</div>
                  <div className="text-pos-badge text-on-surface-variant">{formatDateTime(s.date)}</div>
                </div>
                <div className="relative flex items-center gap-1.5 shrink-0" data-sale-menu onClick={event => event.stopPropagation()}>
                  <SettlementBadge sale={s} />
                  <button
                    type="button"
                    aria-label={`Actions ${s.receipt_number}`}
                    aria-haspopup="menu"
                    aria-expanded={openMenuSaleId === s.id}
                    onClick={() => setOpenMenuSaleId(openMenuSaleId === s.id ? null : s.id)}
                    className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-on-surface-variant hover:bg-surface-container-highest"
                  >
                    <EllipsisVertical className="w-4 h-4" />
                  </button>
                  {openMenuSaleId === s.id && (
                    <div role="menu" aria-label={`Actions ${s.receipt_number}`} className="absolute right-0 top-full z-30 mt-1 min-w-[210px] rounded-xl border border-surface-container-highest/60 bg-surface-container p-1.5 shadow-xl">
                      {saleActionItems(s).map(item => (
                        <button
                          key={item.key}
                          type="button"
                          role="menuitem"
                          disabled={item.disabled}
                          onClick={() => { setOpenMenuSaleId(null); item.onClick(); }}
                          className="w-full min-h-[44px] px-3 rounded-lg text-xs font-bold inline-flex items-center gap-2 text-left text-on-surface hover:bg-surface-container-highest disabled:opacity-40"
                        >
                          {item.icon} {item.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-medium text-on-surface truncate">{s.customer_name || 'Passager'}</span>
                <span className="font-mono font-bold tabular-nums">{formatMoney(s.total_ttc)}</span>
              </div>
              <div className="text-pos-badge text-on-surface-variant">{s.counter_name || s.session_number || '—'}</div>
            </article>
          ))}
        </div>

        {sales.length === 0 && !loading && (
          <div className="py-12 text-center text-on-surface-variant text-xs">
            Aucune vente trouvée avec ces filtres.
          </div>
        )}

        {/* Pager / Plus control */}
        {hasMore && (
          <div className="p-3 border-t border-surface-container-highest/60 bg-surface-container-high/50 text-center">
            <button
              type="button"
              onClick={handleLoadMore}
              disabled={loading}
              className="min-h-[44px] px-4 py-1.5 bg-surface-container hover:bg-surface-container-highest border border-surface-container-highest/60 font-bold text-on-surface text-xs rounded-xl shadow-sm inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Plus de ventes</span>
            </button>
          </div>
        )}
      </div>
      </div>

      {/* Sale Detail Modal */}
      {selectedSaleId && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
          <div data-dialog="sale-detail" className="bg-surface-container rounded-2xl shadow-xl border border-surface-container-highest/60 w-full max-w-2xl max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden text-on-surface">
            <div className="shrink-0 px-5 py-4 border-b border-surface-container-highest/60 flex items-center justify-between bg-surface-container-high/50">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-primary" />
                <h3 className="font-bold text-on-surface text-sm">
                  Détail Vente : {saleDetail?.receipt_number || 'Chargement...'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSaleId(null)}
                aria-label="Fermer"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center text-on-surface-variant hover:text-on-surface p-1.5 rounded-lg hover:bg-surface-container-high transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs flex-1 min-h-0">
              {loadingDetail && (
                <div className="py-8 text-center text-on-surface-variant">
                  <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-primary" />
                  Chargement des lignes et remboursements...
                </div>
              )}

              {detailError && (
                <div className="p-3 bg-error-container/40 border border-error/40 text-error rounded-xl flex items-center gap-2">
                  <AlertCircle className="w-4 h-4" />
                  <span>{detailError}</span>
                </div>
              )}

              {saleDetail && (
                <>
                  {/* Meta info grid */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-surface-container-high p-3 rounded-xl border border-surface-container-highest/60">
                    <div>
                      <span className="text-pos-badge text-on-surface-variant block uppercase font-bold">Date</span>
                      <span className="font-medium text-on-surface text-pos-body">{formatDateTime(saleDetail.date)}</span>
                    </div>
                    <div>
                      <span className="text-pos-badge text-on-surface-variant block uppercase font-bold">Client</span>
                      <span className="font-medium text-on-surface text-pos-body">{saleDetail.customer_name || 'Passager'}</span>
                    </div>
                    <div>
                      <span className="text-pos-badge text-on-surface-variant block uppercase font-bold">Caisse</span>
                      <span className="font-medium text-on-surface text-pos-body">{saleDetail.session_number || '—'}</span>
                    </div>
                    <div>
                      <span className="text-pos-badge text-on-surface-variant block uppercase font-bold">Statut</span>
                      <span className="font-bold text-on-surface text-pos-body">{saleDetail.status}</span>
                    </div>
                  </div>

                  {(saleDetail.invoice_status === 'CANCELLED' || saleDetail.delivery_note?.status === 'CANCELLED') && (
                    <div className="rounded-xl border border-error/30 bg-error/10 p-3 text-xs text-error space-y-1">
                      {saleDetail.invoice_status === 'CANCELLED' && (
                        <div>
                          Facture <span className="font-mono font-bold">{saleDetail.invoice_number}</span> annulée
                          {saleDetail.invoice_cancellation_reason ? ` — ${saleDetail.invoice_cancellation_reason}` : ''}.
                        </div>
                      )}
                      {saleDetail.delivery_note?.status === 'CANCELLED' && (
                        <div>
                          Bon de livraison <span className="font-mono font-bold">{saleDetail.delivery_note.number}</span> annulé
                          {saleDetail.delivery_note.cancellation_reason ? ` — ${saleDetail.delivery_note.cancellation_reason}` : ''}.
                        </div>
                      )}
                    </div>
                  )}

                  {/* Line Items Table */}
                  <div>
                    <h4 className="font-bold text-on-surface mb-2">Articles ({saleDetail.items?.length || 0})</h4>
                    <div className="border border-surface-container-highest/60 rounded-xl overflow-hidden">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="bg-surface-container-high border-b border-surface-container-highest/60 text-pos-caption uppercase font-bold text-on-surface-variant">
                            <th className="py-2.5 px-3">Article</th>
                            <th className="py-2.5 px-3 text-center">Qté</th>
                            <th className="py-2.5 px-3 text-center">Facturé</th>
                            <th className="py-2.5 px-3 text-center">Libre</th>
                            <th className="py-2.5 px-3 text-right">P.U.</th>
                            <th className="py-2.5 px-3 text-center">Remise</th>
                            <th className="py-2.5 px-3 text-right">Total</th>
                            <th className="py-2.5 px-3 text-center">Remboursé</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-surface-container-highest/40">
                          {saleDetail.items?.map((item: any) => (
                            <tr key={item.id} className="hover:bg-surface-container-high/50 transition-colors">
                              <td className="py-2 px-3 font-medium text-on-surface text-pos-body">
                                {item.catalog_product_name || item.quick_add_name || item.name || 'Article'}
                              </td>
                              <td className="py-2 px-3 text-center font-mono text-pos-body text-on-surface">{item.quantity}</td>
                              <td className="py-2 px-3 text-center font-mono text-pos-body text-success">{Number(item.invoice_qty) || 0}</td>
                              <td className="py-2 px-3 text-center font-mono text-pos-body text-warning">{Number(item.libre_qty) || 0}</td>
                              <td className="py-2 px-3 text-right font-mono text-pos-body tabular-nums text-on-surface">{formatMoney(item.unit_price)}</td>
                              <td className="py-2 px-3 text-center font-mono text-pos-body text-on-surface">
                                {item.discount_percent ? `${item.discount_percent}%` : '—'}
                              </td>
                              <td className="py-2 px-3 text-right font-mono font-bold text-on-surface text-pos-body tabular-nums">
                                {formatMoney(item.line_total)}
                              </td>
                              <td className="py-2 px-3 text-center font-mono text-pos-body">
                                {item.quantity_refunded > 0 ? (
                                  <span className="text-error font-bold">-{item.quantity_refunded}</span>
                                ) : '0'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {Array.isArray(saleDetail.fiscal_invoices) && saleDetail.fiscal_invoices.length > 0 && (
                    <div>
                      <h4 className="font-bold text-on-surface mb-2">Factures différées</h4>
                      <div className="space-y-2">
                        {saleDetail.fiscal_invoices.map((fi: any) => (
                          <div key={fi.id} data-testid="fiscal-invoice-row" className="p-2.5 bg-surface-container-high border border-surface-container-highest/60 rounded-xl flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <div className="font-mono font-bold text-on-surface">{fi.invoice_number}</div>
                              <div className="text-pos-badge text-on-surface-variant">
                                {fi.status === 'CANCELLED' ? 'Annulée' : 'Émise'} · TTC {formatMoney(fi.total_ttc)}
                                {Number(fi.timbre_amount) > 0 ? ` · Timbre ${formatMoney(fi.timbre_amount)}` : ''}
                                {Number(fi.vat_retention_paid) > 0 ? ` · Retenue ${formatMoney(fi.vat_retention_paid)}` : ''}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => setFiscalInvoicePrintId(fi.id)}
                              className="min-h-[36px] px-2.5 rounded-lg bg-surface-container-low border border-surface-container-highest/60 font-bold text-pos-badge flex items-center gap-1"
                            >
                              <FileText className="w-3.5 h-3.5" /> Imprimer
                            </button>
                            {isAdminAuthenticated() && fi.status === 'ISSUED' && (
                              <button
                                type="button"
                                onClick={() => setCancelTarget({
                                  type: 'FISCAL_INVOICE',
                                  number: fi.invoice_number,
                                  id: fi.id
                                })}
                                className="min-h-[36px] px-2.5 rounded-lg bg-error/10 border border-error/30 text-error font-bold text-pos-badge flex items-center gap-1"
                              >
                                <Ban className="w-3.5 h-3.5" /> Annuler
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Payment Breakdown */}
                  <div className="bg-surface-container-high p-3 rounded-xl border border-surface-container-highest/60 text-xs">
                    <div className="flex justify-between font-bold text-on-surface text-sm mb-2">
                      <span>Total Net :</span>
                      <span className="font-mono text-success">{formatMoney(saleDetail.total_ttc)}</span>
                    </div>
                    <PaymentBreakdown sale={saleDetail} variant="full" />
                  </div>

                  {/* Past Refunds on this sale */}
                  {saleRefunds.length > 0 && (
                    <div>
                      <h4 className="font-bold text-error mb-2">Historique des remboursements</h4>
                      <div className="space-y-2">
                        {saleRefunds.map(rf => (
                          <div key={rf.id} className="p-2.5 bg-error/30 border border-error/30 rounded-xl">
                            <div className="flex justify-between font-bold text-error">
                              <span>{rf.refund_number} ({formatDateTime(rf.date)})</span>
                              <span className="font-mono">-{formatMoney(rf.total_refunded)}</span>
                            </div>
                            <div className="text-pos-badge text-error mt-1">
                              Raison : {rf.reason || 'Retour article'} • Espèces: {formatMoney(rf.cash_refunded)} • Crédit réduit: {formatMoney(rf.credit_reduced)}
                            </div>
                            {rf.credit_note_id && (
                              isAdminAuthenticated()
                              || Boolean(rf.created_by_cashier_id && rf.created_by_cashier_id === getCashierSession()?.cashier_id)
                            ) && (
                              <button
                                type="button"
                                onClick={() => setCreditNoteId(rf.credit_note_id)}
                                className="mt-2 inline-flex items-center gap-1.5 min-h-[36px] px-2.5 py-1 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-surface-container-highest/60 text-on-surface text-pos-badge font-bold"
                              >
                                <FileText className="w-3.5 h-3.5" />
                                Avoir {rf.credit_note_number}
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="shrink-0 px-5 py-3 border-t border-surface-container-highest/60 bg-surface-container-high/50 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (saleDetail) onPrintReceipt(saleDetail.id);
                  }}
                  className="min-h-[44px] px-3 py-1.5 bg-surface-container-high hover:bg-surface-container-highest text-on-surface border border-surface-container-highest/60 font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-sm cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Imprimer Ticket</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (saleDetail) setGiftReceiptSaleId(saleDetail.id);
                  }}
                  className="min-h-[44px] px-3 py-1.5 bg-surface-container-high hover:bg-surface-container-highest text-on-surface border border-surface-container-highest/60 font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-sm cursor-pointer"
                >
                  <Gift className="w-3.5 h-3.5" />
                  <span>Bon cadeau</span>
                </button>
                {isAdminAuthenticated() && saleDetail?.document_type === 'TICKET' && (saleDetail.items || []).some((item: any) =>
                  ((Number(item.invoice_qty) || 0) - (Number(item.invoiced_qty) || 0) -
                    Math.max(0, (Number(item.invoice_qty_returned) || 0) - (Number(item.invoiced_qty_returned) || 0))) > 0.0005
                ) && (
                  <button
                    type="button"
                    onClick={() => setFiscalInvoiceSaleId(saleDetail.id)}
                    className="min-h-[44px] px-3 py-1.5 bg-success/15 border border-success/30 text-success font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-sm cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>Facturer (à facturer)</span>
                  </button>
                )}
                {(saleDetail?.document_type === 'FACTURE' || saleDetail?.invoice_number) && (
                  <button
                    type="button"
                    onClick={() => {
                      if (saleDetail) onPrintInvoice(saleDetail.id);
                    }}
                    className="min-h-[44px] px-3 py-1.5 bg-primary hover:bg-primary-hover text-on-primary font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-sm cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>Facture A4</span>
                  </button>
                )}
                {onPrintDeliveryNote && (
                  <button
                    type="button"
                    onClick={() => {
                      if (saleDetail) onPrintDeliveryNote(saleDetail.id);
                    }}
                    className="min-h-[44px] px-3 py-1.5 bg-emerald-700 hover:bg-emerald-600 text-white font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-sm cursor-pointer"
                  >
                    <Truck className="w-3.5 h-3.5" />
                    <span>{saleDetail?.delivery_note?.number ? `BL ${saleDetail.delivery_note.number}` : 'Créer un BL'}</span>
                  </button>
                )}
                {isAdminAuthenticated() && saleDetail?.invoice_number && saleDetail.invoice_status !== 'CANCELLED' && (
                  <button
                    type="button"
                    onClick={() => setCancelTarget({ type: 'INVOICE', number: saleDetail.invoice_number })}
                    className="min-h-[44px] px-3 py-1.5 bg-error/10 border border-error/30 text-error font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-sm cursor-pointer hover:bg-error/20"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    <span>Annuler facture</span>
                  </button>
                )}
                {isAdminAuthenticated() && saleDetail?.delivery_note && saleDetail.delivery_note.status !== 'CANCELLED' && (
                  <button
                    type="button"
                    onClick={() => setCancelTarget({ type: 'DELIVERY_NOTE', number: saleDetail.delivery_note.number })}
                    className="min-h-[44px] px-3 py-1.5 bg-error/10 border border-error/30 text-error font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-sm cursor-pointer hover:bg-error/20"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    <span>Annuler BL</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                {saleDetail && saleDetail.status !== 'FULLY_REFUNDED' && (
                  <button
                    type="button"
                    onClick={() => {
                      setRefundModalSaleId(saleDetail.id);
                    }}
                    className="min-h-[44px] px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-sm cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Rembourser</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedSaleId(null)}
                  className="min-h-[44px] px-4 py-1.5 bg-surface-container-high hover:bg-surface-container-highest border border-surface-container-highest/60 text-on-surface font-bold rounded-xl text-xs cursor-pointer"
                >
                  Fermer
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Refund Modal */}
      <RefundModal
        isOpen={Boolean(refundModalSaleId)}
        onClose={() => setRefundModalSaleId(null)}
        onRefundCompleted={handleRefundSuccess}
        initialSaleId={refundModalSaleId}
      />

      {/* Deferred invoice composer and A4 print */}
      <FiscalInvoiceModal
        isOpen={Boolean(fiscalInvoiceSaleId)}
        saleId={fiscalInvoiceSaleId}
        onClose={() => {
          setFiscalInvoiceSaleId(null);
          if (selectedSaleId) handleOpenDetail({ id: selectedSaleId });
        }}
        onPrint={(invoice) => setFiscalInvoicePrintId(invoice.id)}
      />
      <FiscalInvoicePrintModal
        isOpen={Boolean(fiscalInvoicePrintId)}
        invoiceId={fiscalInvoicePrintId}
        onClose={() => {
          setFiscalInvoicePrintId(null);
          if (selectedSaleId) handleOpenDetail({ id: selectedSaleId });
        }}
      />

      <DocumentCancelModal
        isOpen={Boolean(cancelTarget)}
        title={
          cancelTarget?.type === 'INVOICE'
            ? 'Annuler la facture'
            : cancelTarget?.type === 'FISCAL_INVOICE'
              ? 'Annuler la facture différée'
              : 'Annuler le bon de livraison'
        }
        documentNumber={cancelTarget?.number || ''}
        warning={
          cancelTarget?.type === 'FISCAL_INVOICE'
            ? 'La facture différée reste archivée avec son numéro. L’annulation est refusée si un avoir existe déjà ou si la période est verrouillée.'
            : cancelTarget?.type === 'INVOICE'
              ? 'La facture reste archivée avec son numéro. Une correction ultérieure doit passer par un avoir/remboursement ; le numéro ne sera jamais réutilisé.'
              : 'Le bon de livraison reste archivé avec son numéro. Aucun nouveau BL ne sera réémis automatiquement pour cette vente.'
        }
        onClose={() => setCancelTarget(null)}
        onConfirm={handleCancelDocument}
      />

      {/* Credit note (avoir) printable document */}
      <CreditNotePrintModal
        isOpen={Boolean(creditNoteId)}
        creditNoteId={creditNoteId}
        onClose={() => setCreditNoteId(null)}
      />
      <GiftReceiptModal
        isOpen={Boolean(giftReceiptSaleId)}
        saleId={giftReceiptSaleId}
        onClose={() => setGiftReceiptSaleId(null)}
      />
      <GiftReceiptVerifyModal isOpen={verifyGiftOpen} onClose={() => setVerifyGiftOpen(false)} />
    </>
  );
};

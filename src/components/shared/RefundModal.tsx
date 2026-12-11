import React, { useState, useEffect, useRef } from 'react';
import { X, RotateCcw, Search, AlertCircle, CheckCircle, ArrowRight } from 'lucide-react';
import type { SaleSummary } from '../../types/index.js';
import { formatMoney, formatDateTime } from '../../utils/formatters.js';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { useRequestKey } from '../../hooks/useRequestKey.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';
import { getCashierSession, requestApprovalGrant } from '../../services/adminSession.js';
import { PaymentBreakdown } from './PaymentBreakdown.js';
import { CreditNotePrintModal } from './CreditNotePrintModal.js';

export interface ExchangeStartInfo {
  refundId: string;
  refundTotal: number;
  saleId: string;
  receiptNumber: string;
  customerId: string | null;
  customerName: string | null;
}

interface RefundModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRefundCompleted: () => void;
  initialSaleId?: string | null;
  activeSessionId?: string | null;
  /** Present only in the POS: start a linked replacement sale after the avoir. */
  onStartExchange?: (info: ExchangeStartInfo) => void;
}

export const RefundModal: React.FC<RefundModalProps> = ({
  isOpen,
  onClose,
  onRefundCompleted,
  initialSaleId,
  activeSessionId,
  onStartExchange
}) => {
  useModalScanPause(isOpen);
  const { keyFor, clear: clearRequestKey } = useRequestKey();

  const [searchReceipt, setSearchReceipt] = useState('');
  const [recentSales, setRecentSales] = useState<SaleSummary[]>([]);
  const [selectedSale, setSelectedSale] = useState<SaleSummary | null>(null);
  const [saleRefunds, setSaleRefunds] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchLoading, setSearchLoading] = useState(false);
  const [refundableHasMore, setRefundableHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [creditNoteId, setCreditNoteId] = useState<string | null>(null);
  const [lastRefund, setLastRefund] = useState<{ id: string; total_refunded: number } | null>(null);
  const [creditNoteOpen, setCreditNoteOpen] = useState(false);
  const [approvalPassword, setApprovalPassword] = useState('');
  const [approvalError, setApprovalError] = useState<string | null>(null);

  // Refund form state
  const [selectedItemId, setSelectedItemId] = useState<string>('');
  const [refundQuantity, setRefundQuantity] = useState<string>('1');
  const [restock, setRestock] = useState(true);
  const [restockReason, setRestockReason] = useState('DAMAGED');
  const [reason, setReason] = useState<string>('Marchandise retournée par le client');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Split payout state
  const [splitCredit, setSplitCredit] = useState<string>('0');
  const [splitCash, setSplitCash] = useState<string>('0');
  const [splitWallet, setSplitWallet] = useState<string>('0');
  const [previewData, setPreviewData] = useState<any>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  // Register sessions for cash refunds
  const [openSessions, setOpenSessions] = useState<any[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string>('');
  const [sessionTouched, setSessionTouched] = useState(false);
  const searchInitializedRef = useRef(false);
  const refundableOffsetRef = useRef(0);

  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  useEffect(() => {
    if (isOpen) {
      if (initialSaleId) {
        handleSelectSale({ id: initialSaleId } as any);
      } else {
        void loadRefundableSales('', 0, false);
        setSelectedSale(null);
        setSaleRefunds([]);
      }
      setError(null);
      setSuccess(null);
      setCreditNoteId(null);
      setCreditNoteOpen(false);
      setApprovalPassword('');
      setApprovalError(null);
      setSearchReceipt('');
      searchInitializedRef.current = false;
      setSelectedSessionId('');
      setSessionTouched(false);
      setPreviewData(null);

      // Fetch open register sessions
      fetch('/api/register/open-sessions')
        .then(res => res.ok ? res.json() : [])
        .then((sessions: any[]) => {
          setOpenSessions(sessions || []);
        })
        .catch(() => setOpenSessions([]));
    }
  }, [isOpen, initialSaleId]);

  // Fetch refund preview and suggested allocation whenever sale, item, or quantity changes
  useEffect(() => {
    if (!selectedSale || !selectedItemId) {
      setPreviewData(null);
      return;
    }
    const qty = parseFloat(refundQuantity);
    if (isNaN(qty) || qty <= 0) {
      setPreviewData(null);
      return;
    }

    let isMounted = true;
    setPreviewLoading(true);

    fetch(`/api/sales/${selectedSale.id}/refund/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [(() => {
          const item = selectedSale.items?.find(i => i.id === selectedItemId);
          const serialized = Boolean((item as any)?.serial_id);
          const restockNow = serialized ? true : restock;
          return {
            sale_item_id: selectedItemId,
            quantity: qty,
            restock: restockNow,
            restock_reason: restockNow ? null : restockReason
          };
        })()]
      })
    })
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (!isMounted || !data) return;
        setPreviewData(data);
        if (data.suggested_allocation) {
          setSplitCredit((data.suggested_allocation.credit_reduced ?? 0).toFixed(3));
          setSplitCash((data.suggested_allocation.cash_refunded ?? 0).toFixed(3));
          setSplitWallet((data.suggested_allocation.wallet_refunded ?? 0).toFixed(3));
        }
      })
      .catch(err => {
        console.warn('Failed to load refund preview:', err);
      })
      .finally(() => {
        if (isMounted) setPreviewLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [selectedSale?.id, selectedItemId, refundQuantity, restock, restockReason]);

  // Default session: POS flow (no initialSaleId) uses the operating counter's
  // own open session; Ventes flow uses the original sale's session if open,
  // otherwise requires an explicit choice with no preselection.
  useEffect(() => {
    if (!isOpen || openSessions.length === 0 || sessionTouched) return;
    if (initialSaleId) {
      if (!selectedSale) return; // wait for the sale to load
      const saleSession = selectedSale.session_id;
      setSelectedSessionId(
        saleSession && openSessions.some(s => s.id === saleSession) ? saleSession : ''
      );
    } else if (activeSessionId && openSessions.some(s => s.id === activeSessionId)) {
      setSelectedSessionId(activeSessionId);
    } else if (openSessions.length === 1) {
      setSelectedSessionId(openSessions[0].id);
    } else {
      setSelectedSessionId('');
    }
  }, [isOpen, initialSaleId, openSessions, selectedSale?.session_id, activeSessionId, sessionTouched]);

  const loadRefundableSales = async (search: string, offset: number, append: boolean) => {
    try {
      setSearchLoading(true);
      const params = new URLSearchParams({ limit: '20', offset: String(offset) });
      if (search.trim()) params.set('search', search.trim());
      const res = await fetch(`/api/sales/refundable?${params.toString()}`);
      if (!res.ok) throw new Error(`Recherche des ventes impossible (${res.status}).`);
      const data = await res.json();
      const rows = Array.isArray(data?.rows) ? data.rows : [];
      setRecentSales(prev => append ? [...prev, ...rows] : rows);
      refundableOffsetRef.current = offset + rows.length;
      setRefundableHasMore(Boolean(data?.has_more));
      setError(null);
    } catch (err: any) {
      setError(err?.message || 'Recherche des ventes impossible.');
      if (!append) setRecentSales([]);
    } finally {
      setSearchLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen || initialSaleId) return;
    if (!searchInitializedRef.current) {
      searchInitializedRef.current = true;
      return;
    }
    const timer = setTimeout(() => {
      void loadRefundableSales(searchReceipt, 0, false);
    }, 250);
    return () => clearTimeout(timer);
  }, [isOpen, searchReceipt, initialSaleId]);

  const handleSelectSale = async (sale: SaleSummary) => {
    try {
      setLoading(true);
      const [res, refundsRes] = await Promise.all([
        fetch(`/api/sales/${sale.id}`),
        fetch(`/api/sales/${sale.id}/refunds`)
      ]);
      if (res.ok) {
        const fullSale = await res.json();
        setSelectedSale(fullSale);
        setRestock(true);
        setRestockReason('DAMAGED');
        setError(null);
        if (fullSale.items && fullSale.items.length > 0) {
          const refundableItem = fullSale.items.find(
            (i: any) => (i.quantity || 0) - (i.quantity_refunded ?? i.refunded_quantity ?? 0) > 0
          );
          if (refundableItem) {
            setSelectedItemId(refundableItem.id);
            const remaining = (refundableItem.quantity || 0) - (refundableItem.quantity_refunded ?? refundableItem.refunded_quantity ?? 0);
            setRefundQuantity(remaining.toString());
          } else {
            setSelectedItemId(fullSale.items[0].id);
            setRefundQuantity('');
            setError('Tous les articles de cette vente ont déjà été intégralement remboursés.');
          }
        }
      }
      if (refundsRes.ok) {
        setSaleRefunds(await refundsRes.json());
      } else {
        setSaleRefunds([]);
      }
      setLastRefund(null);
    } catch (err: any) {
      setError(err.message || 'Échec de la récupération des détails de la vente');
    } finally {
      setLoading(false);
    }
  };

  const numCredit = Math.max(0, parseFloat(splitCredit) || 0);
  const numCash = Math.max(0, parseFloat(splitCash) || 0);
  const numWallet = Math.max(0, parseFloat(splitWallet) || 0);
  const sumSplit = Math.round((numCredit + numCash + numWallet) * 1000) / 1000;
  const expectedTotal = previewData
    ? Math.max(0, Math.round((previewData.total_refunded - (previewData.cash_rounding_amount || 0)) * 1000) / 1000)
    : 0;
  const isTotalBalanced = Math.abs(sumSplit - expectedTotal) < 0.001;

  const maxCashCap = previewData?.capacities?.max_cash ?? 0;
  const maxDebtCap = previewData?.capacities?.open_debt ?? 0;
  const maxWalletCap = previewData?.capacities?.max_wallet ?? 0;

  const isCashOverCap = numCash > maxCashCap + 0.0001;
  const isCreditOverCap = numCredit > maxDebtCap + 0.0001;
  const isCashWithNoSession = numCash > 0 && openSessions.length === 0;
  const isMultipleSessionsUnselected = numCash > 0 && openSessions.length > 1 && !selectedSessionId;
  const cashierRole = getCashierSession()?.role;
  const canSupervise = cashierRole === 'ADMIN' || cashierRole === 'MANAGER';

  const currentItem = selectedSale?.items?.find(i => i.id === selectedItemId);
  const currentItemSerialized = Boolean((currentItem as any)?.serial_id);
  const effectiveRestock = currentItemSerialized ? true : restock;
  const currentRemaining = currentItem ? (currentItem.quantity || 0) - (currentItem.quantity_refunded ?? currentItem.refunded_quantity ?? 0) : 0;

  const isSubmitDisabled = (
    isSubmitting ||
    previewLoading ||
    currentRemaining <= 0 ||
    !refundQuantity ||
    parseFloat(refundQuantity) <= 0 ||
    !isTotalBalanced ||
    isCreditOverCap ||
    isCashWithNoSession ||
    isMultipleSessionsUnselected
  );

  const handleProcessRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSale || !selectedItemId || isSubmitDisabled) return;

    const qty = parseFloat(refundQuantity);
    if (isNaN(qty) || qty <= 0) {
      setError('La quantité à rembourser doit être supérieure à 0');
      return;
    }

    const item = selectedSale.items?.find(i => i.id === selectedItemId);
    if (!item) {
      setError('Article introuvable dans la vente');
      return;
    }

    const maxAllowed = (item.quantity || 0) - (item.quantity_refunded ?? item.refunded_quantity ?? 0);
    if (qty > maxAllowed) {
      setError(`Impossible de rembourser ${qty} unité(s). Maximum remboursable : ${maxAllowed}`);
      return;
    }

    setIsSubmitting(true);
    setError(null);
    try {
      const refundBase = {
        credit_reduced: numCredit,
        cash_refunded: numCash,
        wallet_refunded: numWallet,
        reason,
        session_id: numCash > 0 ? selectedSessionId || undefined : undefined,
        items: [
          {
            sale_item_id: selectedItemId,
            quantity: qty,
            restock: effectiveRestock,
            restock_reason: effectiveRestock ? null : restockReason
          }
        ]
      };
      const clientRequestId = keyFor(JSON.stringify(refundBase));
      let approvalToken: string | undefined;
      if (isCashOverCap && !canSupervise) {
        if (!approvalPassword.trim()) {
          setApprovalError('Saisissez le PIN responsable ou administrateur pour ce dépassement d’espèces.');
          return;
        }
        setApprovalError(null);
        try {
          const grant = await requestApprovalGrant(
            approvalPassword.trim(),
            'REFUND_OVER_CASH',
            clientRequestId
          );
          approvalToken = grant.approval_token;
        } catch (err: any) {
          setApprovalError(err?.message || 'Approbation responsable ou administrateur refusée.');
          return;
        }
      }
      const res = await fetch(`/api/sales/${selectedSale.id}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...refundBase,
          client_request_id: clientRequestId,
          ...(approvalToken ? { approval_token: approvalToken } : {})
        })
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Échec du remboursement');
      }

      const data = await res.json().catch(() => ({}));
      clearRequestKey();
      const avoir = data?.credit_note?.credit_note_number
        ? ` Avoir ${data.credit_note.credit_note_number} généré.`
        : '';
      setSuccess(`Remboursement validé avec succès pour ${qty} x ${item.description}.${avoir}`);
      setCreditNoteId(data?.credit_note?.id || null);
      setLastRefund({
        id: String(data?.id || ''),
        total_refunded: Number(data?.total_refunded) || 0
      });
      onRefundCompleted();
    } catch (err: any) {
      setError(err.message || 'Erreur lors de l\'enregistrement du remboursement');
    } finally {
      setIsSubmitting(false);
    }
  };

  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 m-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-md p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-150">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="refund-modal-title"
        tabIndex={-1}
        className="my-auto bg-surface-container rounded-2xl shadow-2xl max-w-xl w-full max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden border border-surface-container-highest/60 text-on-surface outline-none"
      >
        {/* Header */}
        <div className="shrink-0 bg-surface-container-low text-on-surface px-4 py-3 sm:px-6 sm:py-4 flex items-center justify-between border-b border-surface-container-highest/60">
          <div className="flex items-center gap-2">
            <RotateCcw className="w-5 h-5 text-tertiary" />
            <h2 id="refund-modal-title" className="text-base font-headline font-bold text-on-surface">Retours & Remboursements Partiels</h2>
          </div>
          <button
            onClick={onClose}
            aria-label="Fermer"
            className="w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center text-on-surface hover:text-on-surface rounded-xl hover:bg-surface-container-high transition-colors shrink-0 cursor-pointer"
            title="Fermer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {success ? (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="flex-1 min-h-0 overflow-y-auto p-6 space-y-4 text-center py-8">
              <CheckCircle className="w-12 h-12 text-primary mx-auto" />
              <h3 className="text-lg font-headline font-bold text-on-surface">Remboursement Validé</h3>
              <p className="text-sm text-on-surface-variant">{success}</p>
            </div>
            <div className="shrink-0 p-3 sm:p-4 bg-surface-container-low border-t border-surface-container-highest/60 flex flex-wrap justify-end gap-2">
              {onStartExchange && lastRefund?.id && selectedSale && (
                <button
                  type="button"
                  onClick={() => onStartExchange({
                    refundId: lastRefund.id,
                    refundTotal: lastRefund.total_refunded,
                    saleId: selectedSale.id,
                    receiptNumber: selectedSale.receipt_number,
                    customerId: selectedSale.customer_id || null,
                    customerName: selectedSale.customer_name || null
                  })}
                  className="min-h-[44px] py-2.5 px-4 bg-primary-container text-on-primary-container font-bold rounded-xl text-sm flex items-center gap-1.5"
                >
                  <ArrowRight className="w-4 h-4" /> Vendre les articles de remplacement
                </button>
              )}
              {creditNoteId && (
                <>
                  <button
                    type="button"
                    onClick={() => setCreditNoteOpen(true)}
                    className="min-h-[44px] py-2.5 px-4 bg-surface-container-high text-on-surface border border-surface-container-highest/60 font-bold rounded-xl text-sm flex items-center gap-1.5"
                  >
                    Voir l'avoir
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreditNoteOpen(true)}
                    className="min-h-[44px] py-2.5 px-4 bg-primary text-on-primary font-bold rounded-xl text-sm flex items-center gap-1.5"
                  >
                    Imprimer l'avoir
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] py-2.5 px-5 bg-surface-container-high hover:bg-surface-bright text-on-surface border border-surface-container-highest/60 font-bold rounded-xl text-sm transition-colors"
              >
                Fermer
              </button>
            </div>
          </div>
        ) : !selectedSale ? (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="flex-1 min-h-0 overflow-y-auto p-5 sm:p-6 space-y-4">
              <div className="relative">
                <Search className="w-4 h-4 text-on-surface-variant/70 absolute left-3.5 top-3" />
                <input
                  type="text"
                  placeholder="Filtrer les reçus récents..."
                  value={searchReceipt}
                  onChange={e => setSearchReceipt(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 text-sm bg-surface-container-high border border-surface-container-highest text-on-surface placeholder:text-on-surface-variant/50 rounded-xl focus:ring-1 focus:ring-primary focus:border-primary focus:outline-none"
                />
              </div>

              <div>
                <h3 className="text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-2">
                  Sélectionner une vente récente à rembourser
                </h3>
                <div className="divide-y divide-surface-container-highest/50 border border-surface-container-highest/60 rounded-xl max-h-60 overflow-y-auto bg-surface-container-low">
                  {searchLoading && recentSales.length === 0 && (
                    <div className="p-4 text-center text-xs text-on-surface-variant">Recherche…</div>
                  )}
                  {recentSales.map(sale => (
                    <button
                      key={sale.id}
                      type="button"
                      onClick={() => handleSelectSale(sale)}
                      className="w-full text-left p-3 hover:bg-surface-container-high/60 cursor-pointer flex items-center justify-between transition-colors focus:outline-none focus:ring-1 focus:ring-primary"
                    >
                      <div>
                        <div className="font-bold text-sm text-on-surface font-mono">
                          {sale.receipt_number}
                        </div>
                        <div className="text-xs text-on-surface-variant">
                          {sale.customer_name || 'Passager'} • {formatDateTime(sale.date)}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="font-bold text-sm text-primary font-mono">
                          {formatMoney(sale.total_ttc)}
                        </div>
                        <span className={`text-xs font-bold px-2 py-0.5 rounded border ${
                          sale.status === 'PARTIALLY_REFUNDED'
                            ? 'bg-warning/15 text-warning border-warning/30'
                            : 'bg-primary/15 text-primary border-primary/30'
                        }`}>
                          {sale.status === 'PARTIALLY_REFUNDED' ? 'Partiel' : 'À rembourser'}
                        </span>
                      </div>
                    </button>
                  ))}
                  {recentSales.length === 0 && !searchLoading && (
                    <div className="p-4 text-center text-xs text-on-surface-variant">
                      Aucune vente remboursable trouvée
                    </div>
                  )}
                </div>
                {refundableHasMore && (
                  <button
                    type="button"
                    onClick={() => void loadRefundableSales(searchReceipt, refundableOffsetRef.current, true)}
                    disabled={searchLoading}
                    className="mt-2 w-full min-h-[40px] rounded-lg border border-surface-container-highest/60 bg-surface-container-high text-xs font-bold disabled:opacity-50"
                  >
                    {searchLoading ? 'Chargement…' : 'Charger plus de ventes'}
                  </button>
                )}
              </div>
            </div>

            <div className="shrink-0 p-3 sm:p-4 bg-surface-container-low border-t border-surface-container-highest/60 flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] py-2.5 px-5 bg-surface-container-high hover:bg-surface-bright text-on-surface border border-surface-container-highest/60 font-bold rounded-xl text-sm transition-colors"
              >
                Fermer
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleProcessRefund} className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="flex-1 min-h-0 overflow-y-auto p-5 sm:p-6 space-y-4">
              {/* Selected Sale Overview */}
              <div className="bg-surface-container-low border border-surface-container-highest/60 rounded-xl p-3 flex justify-between items-center text-xs">
                <div>
                  <span className="font-bold text-on-surface font-mono">{selectedSale.receipt_number}</span>
                  <div className="text-on-surface-variant">
                    {selectedSale.customer_name || 'Passager'} • {formatDateTime(selectedSale.date)}
                  </div>
                  {(selectedSale as any).debt_ticket && (
                    <div className="text-xs font-semibold text-tertiary mt-0.5">
                      Dette liée : {formatMoney((selectedSale as any).debt_ticket.remaining_amount)} restants / {formatMoney((selectedSale as any).debt_ticket.total_amount)}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedSale(null)}
                  className="text-primary hover:text-primary/80 font-bold underline text-xs"
                >
                  Changer de ticket
                </button>
              </div>

              {/* Original tender breakdown and refund caps */}
              <div className="bg-surface-container-low border border-surface-container-highest/60 rounded-xl p-3 space-y-2 text-xs text-on-surface">
                <PaymentBreakdown sale={selectedSale} variant="compact" title="Règlement d'origine" />
                <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-surface-container-highest/60 pt-2 text-pos-badge text-on-surface-variant">
                  <span>Plafond espèces : <strong className="font-mono text-on-surface">{formatMoney(maxCashCap)}</strong></span>
                  <span>Plafond portefeuille : <strong className="font-mono text-on-surface">{formatMoney(maxWalletCap)}</strong></span>
                  <span>Dette ouverte : <strong className="font-mono text-on-surface">{formatMoney(maxDebtCap)}</strong></span>
                </div>
              </div>

              {/* Prior Refunds for this Sale */}
              {saleRefunds.length > 0 && (
                <div className="bg-surface-container-low border border-surface-container-highest/60 rounded-xl p-3 space-y-2">
                  <h4 className="text-xs font-bold text-tertiary uppercase tracking-wider">
                    Remboursements antérieurs pour ce ticket ({saleRefunds.length})
                  </h4>
                  <div className="space-y-1.5 max-h-32 overflow-y-auto">
                    {saleRefunds.map((rf: any) => (
                      <div key={rf.id} className="text-xs bg-surface-container-high p-2 rounded-lg border border-surface-container-highest/60 flex justify-between items-center text-on-surface">
                        <div>
                          <span className="font-bold text-primary">
                            {formatMoney(rf.total_refunded ?? rf.refund_amount ?? 0)}
                          </span> via <span className="font-semibold text-on-surface-variant">{rf.refund_method || ((Number(rf.credit_reduced) || 0) > 0 ? 'CREDIT_REDUCTION' : ((Number(rf.wallet_refunded) || 0) > 0 ? 'WALLET' : 'CASH'))}</span>
                          <div className="text-on-surface-variant/80 text-xs">{rf.reason || 'Aucun motif spécifié'} • {formatDateTime(rf.created_at)}</div>
                        </div>
                        <span className="text-xs font-bold px-2 py-0.5 bg-tertiary/15 text-tertiary border border-tertiary/30 rounded">
                          {rf.status || 'COMPLETED'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Choose Line Item */}
              <div>
                <label className="block text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-1">
                  Sélectionner l'article à retourner *
                </label>
                <select
                  value={selectedItemId}
                  onChange={e => {
                    setSelectedItemId(e.target.value);
                    const item = selectedSale.items?.find(i => i.id === e.target.value);
                    if (item) {
                      const remaining = (item.quantity || 0) - (item.quantity_refunded ?? item.refunded_quantity ?? 0);
                      if (remaining > 0) {
                        setRefundQuantity(remaining.toString());
                        setError(null);
                      } else {
                        setRefundQuantity('');
                        setError('Cet article a déjà été totalement remboursé.');
                      }
                    }
                  }}
                  className="w-full text-sm font-semibold px-3 py-2 bg-surface-container-high border border-surface-container-highest text-on-surface rounded-xl focus:ring-1 focus:ring-primary focus:border-primary focus:outline-none"
                >
                  {selectedSale.items?.map(item => {
                    const remaining = (item.quantity || 0) - (item.quantity_refunded ?? item.refunded_quantity ?? 0);
                    return (
                      <option key={item.id} value={item.id} disabled={remaining <= 0} className="bg-surface-container text-on-surface">
                        {item.description} — {formatMoney(item.unit_price)} (Acheté : {item.quantity}, Restant : {remaining})
                      </option>
                    );
                  })}
                </select>
              </div>

              {/* Quantity */}
              <div>
                <label htmlFor="refund-quantity" className="block text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-1">
                  Quantité à rembourser *
                </label>
                <input
                  id="refund-quantity"
                  aria-label="Quantité à rembourser"
                  type="number"
                  step="any"
                  min="0.001"
                  value={refundQuantity}
                  onChange={e => setRefundQuantity(e.target.value)}
                  className="w-full text-sm font-bold font-mono px-3 py-2 bg-surface-container-high border border-surface-container-highest text-on-surface rounded-xl focus:ring-1 focus:ring-primary focus:border-primary focus:outline-none"
                />
              </div>

              {/* Restock choice */}
              <div className="bg-surface-container-low border border-surface-container-highest/60 rounded-xl p-3 space-y-2">
                <label className="flex items-center gap-2 text-xs font-bold text-on-surface">
                  <input
                    type="checkbox"
                    aria-label="Remettre l'article en stock"
                    checked={effectiveRestock}
                    disabled={currentItemSerialized}
                    onChange={e => setRestock(e.target.checked)}
                    className="w-4 h-4"
                  />
                  Remettre l’article en stock
                </label>
                {currentItemSerialized && (
                  <p className="text-[11px] text-warning">
                    Article sérialisé : il doit être remis en stock ; la mise au rebut du numéro de série se fait depuis le registre SAV.
                  </p>
                )}
                {!effectiveRestock && (
                  <label className="block text-[11px] font-bold text-on-surface-variant">
                    Motif de non-remise en stock
                    <select
                      aria-label="Motif de non-remise en stock"
                      value={restockReason}
                      onChange={e => setRestockReason(e.target.value)}
                      className="mt-1 w-full min-h-[40px] px-2 rounded-lg border border-surface-container-highest/60 bg-surface-container text-xs text-on-surface"
                    >
                      <option value="DAMAGED">Endommagé</option>
                      <option value="EXPIRED">Périmé</option>
                      <option value="WRONG_ITEM">Mauvais article</option>
                      <option value="OTHER">Autre</option>
                    </select>
                  </label>
                )}
                {!effectiveRestock && (
                  <p className="text-[11px] text-on-surface-variant">
                    La quantité reste sortie du stock ; le remboursement et l’avoir sont émis normalement.
                  </p>
                )}
              </div>

              {/* Split Payout Section */}
              <div className="bg-surface-container-low border border-surface-container-highest/60 rounded-xl p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-on-surface uppercase tracking-wider">
                    Répartition du remboursement
                  </span>
                  {previewData && (
                    <span className="text-xs font-bold font-mono text-primary bg-primary/15 border border-primary/30 px-2 py-0.5 rounded">
                      Total : {formatMoney(expectedTotal)}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {/* Credit Reduction */}
                  <div>
                    <div className="flex justify-between items-center mb-1">
                      <label htmlFor="split-credit" className="text-xs font-bold text-on-surface-variant">
                        Réduction de dette
                      </label>
                      <span className="text-xs text-on-surface-variant/70 font-mono">
                        Max: {formatMoney(maxDebtCap)}
                      </span>
                    </div>
                    <input
                      id="split-credit"
                      aria-label="Réduction de dette"
                      type="number"
                      step="0.001"
                      min="0"
                      value={splitCredit}
                      onChange={e => setSplitCredit(e.target.value)}
                      className={`w-full text-xs font-bold font-mono px-2.5 py-1.5 border rounded-lg focus:ring-1 focus:ring-primary focus:outline-none ${
                        isCreditOverCap
                          ? 'border-error bg-error-container/20 text-error'
                          : 'border-surface-container-highest bg-surface-container-high text-on-surface'
                      }`}
                    />
                  </div>

                  {/* Cash Payout */}
                  <div>
                    <div className="flex justify-between items-center mb-1">
                      <label htmlFor="split-cash" className="text-xs font-bold text-on-surface-variant">
                        Espèces
                      </label>
                      <span className="text-xs text-on-surface-variant/70 font-mono">
                        Max: {formatMoney(maxCashCap)}
                      </span>
                    </div>
                    <input
                      id="split-cash"
                      aria-label="Espèces"
                      type="number"
                      step="0.001"
                      min="0"
                      value={splitCash}
                      onChange={e => setSplitCash(e.target.value)}
                      className={`w-full text-xs font-bold font-mono px-2.5 py-1.5 border rounded-lg focus:ring-1 focus:ring-primary focus:outline-none ${
                        isCashOverCap
                          ? 'border-error bg-error-container/20 text-error'
                          : 'border-surface-container-highest bg-surface-container-high text-on-surface'
                      }`}
                    />
                  </div>

                  {/* Wallet Credit */}
                  <div>
                    <div className="flex justify-between items-center mb-1">
                      <label htmlFor="split-wallet" className="text-xs font-bold text-on-surface-variant">
                        Portefeuille (Avoir)
                      </label>
                      <span className="text-xs text-on-surface-variant/70 font-mono">
                        Max: {formatMoney(maxWalletCap)}
                      </span>
                    </div>
                    <input
                      id="split-wallet"
                      aria-label="Portefeuille"
                      type="number"
                      step="0.001"
                      min="0"
                      disabled={!selectedSale?.customer_id}
                      value={splitWallet}
                      onChange={e => setSplitWallet(e.target.value)}
                      className="w-full text-xs font-bold font-mono px-2.5 py-1.5 border border-surface-container-highest rounded-lg focus:ring-1 focus:ring-primary focus:outline-none bg-surface-container-high text-on-surface disabled:opacity-40 disabled:cursor-not-allowed"
                    />
                  </div>
                </div>

                {/* Live Split Balance Warning */}
                {previewData && (
                  <div className="text-xs flex items-center justify-between pt-1 border-t border-surface-container-highest/60">
                    <span className="text-on-surface-variant">Total ventilé :</span>
                    <span className={`font-mono font-bold ${isTotalBalanced ? 'text-primary' : 'text-error'}`}>
                      {sumSplit.toFixed(3)} DT {isTotalBalanced ? '✓' : `(Différence : ${(sumSplit - expectedTotal).toFixed(3)} DT)`}
                    </span>
                  </div>
                )}

                {isCashOverCap && (
                  <div className="rounded-xl border border-warning/30 bg-warning/10 p-3 space-y-2">
                    <p className="text-xs font-bold text-warning">
                      Ce remboursement dépasse la capacité d'espèces ({maxCashCap.toFixed(3)} DT).
                      {canSupervise ? ' Votre session responsable ou administrateur autorise ce dépassement.' : ' Une approbation responsable ou administrateur est requise.'}
                    </p>
                    {!canSupervise && (
                      <>
                        <input
                          aria-label="PIN responsable ou administrateur"
                          type="password"
                          inputMode="numeric"
                          value={approvalPassword}
                          onChange={e => { setApprovalPassword(e.target.value); setApprovalError(null); }}
                          placeholder="PIN responsable ou mot de passe maître"
                          className="w-full min-h-[44px] px-3 rounded-xl bg-surface-container-high border border-surface-container-highest/60 text-on-surface font-mono"
                        />
                        {approvalError && <p role="alert" className="text-xs font-bold text-error">{approvalError}</p>}
                      </>
                    )}
                  </div>
                )}
                {isCreditOverCap && (
                  <p className="text-xs text-error font-semibold">
                    La réduction de dette ({numCredit.toFixed(3)} DT) dépasse la dette ouverte ({maxDebtCap.toFixed(3)} DT).
                  </p>
                )}
              </div>

              {/* Cash Refund Register Session Selector */}
              {numCash > 0 && (
                <div>
                  {openSessions.length === 0 ? (
                    <div className="p-3 bg-error-container/20 border border-error/30 rounded-xl flex items-center gap-2 text-error text-xs font-semibold">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>La caisse est fermée. Une session de caisse ouverte est obligatoire pour effectuer un remboursement en espèces.</span>
                    </div>
                  ) : openSessions.length === 1 ? (
                    <div className="p-2.5 bg-surface-container-low border border-surface-container-highest/60 rounded-xl text-xs flex items-center justify-between">
                      <span className="font-semibold text-on-surface-variant">Caisse de remboursement (espèces) :</span>
                      <span className="font-bold text-on-surface font-mono">{openSessions[0].counter_name} ({openSessions[0].session_number})</span>
                    </div>
                  ) : (
                    <div>
                      <label className="block text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-1">
                        Caisse effectuant le remboursement en espèces *
                      </label>
                      <select
                        value={selectedSessionId}
                        onChange={e => {
                          setSelectedSessionId(e.target.value);
                          setSessionTouched(true);
                        }}
                        className="w-full text-sm font-semibold px-3 py-2 border border-surface-container-highest rounded-xl focus:ring-1 focus:ring-primary focus:outline-none bg-surface-container-high text-on-surface"
                      >
                        {openSessions.map(s => (
                          <option key={s.id} value={s.id} className="bg-surface-container text-on-surface">
                            {s.counter_name} — Session {s.session_number} ({formatMoney(s.opening_cash)})
                          </option>
                        ))}
                      </select>
                      <p className="text-xs text-on-surface-variant mt-1">
                        Plusieurs caisses sont ouvertes. Choisissez la session de caisse qui décaisse le montant.
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* Return Reason */}
              <div>
                <label className="block text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-1">
                  Motif du retour
                </label>
                <input
                  type="text"
                  value={reason}
                  onChange={e => setReason(e.target.value)}
                  className="w-full text-sm px-3 py-2 bg-surface-container-high border border-surface-container-highest text-on-surface rounded-xl focus:ring-1 focus:ring-primary focus:border-primary focus:outline-none"
                />
              </div>

              {error && (
                <div className="flex items-center gap-2 text-error bg-error-container/20 border border-error/30 px-3 py-2 rounded-xl text-xs font-semibold">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}
            </div>

            <div className="shrink-0 p-3 sm:p-4 bg-surface-container-low border-t border-surface-container-highest/60 flex gap-3">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 min-h-[44px] py-2.5 bg-surface-container-high hover:bg-surface-bright text-on-surface border border-surface-container-highest/60 font-bold rounded-xl text-sm transition-colors"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={isSubmitDisabled}
                className="flex-1 min-h-[44px] py-2.5 bg-primary hover:bg-primary/90 text-on-primary font-headline font-bold rounded-xl text-sm shadow-[0_0_20px_rgba(78,222,163,0.25)] transition-colors flex items-center justify-center disabled:opacity-50"
              >
                {isSubmitting ? 'Traitement...' : 'Confirmer le Remboursement & Réintégrer Stock'}
              </button>
            </div>
          </form>
        )}
      </div>
      <CreditNotePrintModal
        isOpen={creditNoteOpen}
        creditNoteId={creditNoteId}
        onClose={() => setCreditNoteOpen(false)}
      />
    </div>
  );
};

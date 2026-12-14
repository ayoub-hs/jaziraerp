import React, { useState, useEffect } from 'react';
import { X, ShoppingBag, Calendar, AlertCircle, RefreshCw, Truck, CreditCard, DollarSign, RotateCcw, FileText, FileCheck2 } from 'lucide-react';
import { formatMoney, formatDate } from '../../utils/formatters.js';
import { useBackButton } from '../../utils/backButton.js';
import { useModuleSurface } from '../../hooks/useModuleSurface.js';
import type { PurchaseReturn } from '../../types/index.js';
import { PurchaseReturnModal } from './PurchaseReturnModal.js';
import { PurchaseReturnPrintModal } from '../shared/PurchaseReturnPrintModal.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';
import { paymentMethodDisplayLabel } from '../../../shared/paymentMethods.js';

interface PurchaseItem {
  id: string;
  sku_id: string;
  uom_id?: string | null;
  item_name: string;
  item_category_or_size?: string | null;
  material_unit?: string | null;
  lot_code?: string | null;
  expiry_date?: string | null;
  serial_numbers?: string | null;
  quantity: number;
  unit_cost: number;
  total_cost: number;
  subtotal_ht?: number;
  tva_amount?: number;
  other_tax_amount?: number;
  tax_total?: number;
  non_recoverable_tax_total?: number;
  line_total_ttc?: number;
  returned_quantity?: number;
  returnable_quantity?: number;
}

interface PurchaseDetail {
  id: string;
  purchase_number: string;
  supplier_id: string;
  supplier_name: string;
  supplier_invoice_number?: string | null;
  has_invoice?: number;
  date: string;
  payment_date?: string | null;
  total_amount: number;
  subtotal_ht?: number;
  tva_amount?: number;
  other_tax_amount?: number;
  tax_amount?: number;
  recoverable_tax_amount?: number;
  non_recoverable_tax_amount?: number;
  payment_status: 'PAID' | 'CREDIT';
  payment_method?: string;
  cash_paid?: number;
  check_paid?: number;
  traite_paid?: number;
  transfer_paid?: number;
  check_number?: string | null;
  check_bank?: string | null;
  traite_number?: string | null;
  traite_bank?: string | null;
  traite_due_date?: string | null;
  transfer_reference?: string | null;
  transfer_bank?: string | null;
  debt_remaining?: number;
  debt_amount?: number;
  withholding_amount?: number;
  returned_total?: number;
  notes?: string | null;
  voided_at?: string | null;
  voided_by?: string | null;
  void_reason?: string | null;
  created_at: string;
  items: PurchaseItem[];
  returns?: PurchaseReturn[];
}

interface PurchaseDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  purchaseId: string | null;
  onVoided?: () => void;
}

export const PurchaseDetailModal: React.FC<PurchaseDetailModalProps> = ({
  isOpen,
  onClose,
  purchaseId,
  onVoided
}) => {
  const [purchase, setPurchase] = useState<PurchaseDetail | null>(null);
  const [isVoidOpen, setIsVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState('');
  const [voidError, setVoidError] = useState<string | null>(null);
  const [voidBusy, setVoidBusy] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isReturnModalOpen, setIsReturnModalOpen] = useState(false);
  const [printReturnId, setPrintReturnId] = useState<string | null>(null);
  const [returnSuccess, setReturnSuccess] = useState<string | null>(null);
  const [rsCertificate, setRsCertificate] = useState<any | null>(null);
  const [rsError, setRsError] = useState<string | null>(null);
  const [generatingRs, setGeneratingRs] = useState(false);
  const { active: tejEnabled } = useModuleSurface('tej_withholding.purchase-certificate');

  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  useEffect(() => {
    if (isOpen && purchaseId) {
      loadPurchaseDetail();
    } else {
      setPurchase(null);
      setError(null);
      setIsReturnModalOpen(false);
      setPrintReturnId(null);
      setReturnSuccess(null);
      setRsCertificate(null);
      setRsError(null);
      setGeneratingRs(false);
    }
  }, [isOpen, purchaseId]);

  // Close on Escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const loadPurchaseDetail = async () => {
    if (!purchaseId) return;
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/purchases/${purchaseId}`);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Erreur lors du chargement des détails de l\'achat');
      }
      const data: PurchaseDetail = await res.json();
      setPurchase(data);
    } catch (err: any) {
      setError(err.message || 'Impossible de charger cet achat');
    } finally {
      setIsLoading(false);
    }
  };

  const handleVoid = async () => {
    if (!purchaseId || voidReason.trim().length < 3) {
      setVoidError('Le motif d’annulation est obligatoire (3 caractères minimum).');
      return;
    }
    setVoidBusy(true);
    setVoidError(null);
    try {
      const res = await fetch(`/api/purchases/${purchaseId}/void`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: voidReason.trim() })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Annulation impossible.');
      setIsVoidOpen(false);
      setVoidReason('');
      await loadPurchaseDetail();
      onVoided?.();
    } catch (err: any) {
      setVoidError(err?.message || 'Annulation impossible.');
    } finally {
      setVoidBusy(false);
    }
  };

  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);

  if (!isOpen || !purchaseId) return null;

  const isPaid = purchase?.payment_status === 'PAID';
  const downPayment = purchase?.cash_paid ?? (isPaid ? purchase?.total_amount ?? 0 : 0);
  const remainingDebt = purchase?.debt_remaining ?? (isPaid ? 0 : purchase?.total_amount ?? 0);

  const handleGenerateRsCertificate = async () => {
    if (!purchaseId || !tejEnabled) return;
    setGeneratingRs(true);
    setRsError(null);
    try {
      const res = await fetch(`/api/withholding/from-purchase/${purchaseId}`, {
        method: 'POST'
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const details = Array.isArray(data.details) && data.details.length > 0
          ? ` ${data.details.join(' ')}`
          : '';
        throw new Error(`${data.error || 'Génération du certificat RS impossible.'}${details}`);
      }
      setRsCertificate(data);
    } catch (err: any) {
      setRsError(err.message || 'Génération du certificat RS impossible.');
    } finally {
      setGeneratingRs(false);
    }
  };

  return (
    <>
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-200"
      onClick={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div ref={dialogRef} role="dialog" aria-modal="true"
        className="bg-surface-container rounded-2xl shadow-2xl max-w-3xl w-full flex flex-col border border-surface-container-highest/60 max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-surface-container-high text-on-surface px-6 py-4 flex items-center justify-between shrink-0 border-b border-surface-container-highest/60">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-success/10 border border-success/20 flex items-center justify-center text-success">
              <ShoppingBag className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-black text-on-surface">Détail de l'Achat</h2>
                {purchase && (
                  <span className="font-mono text-xs font-bold text-on-surface-variant">
                    #{purchase.purchase_number}
                  </span>
                )}
              </div>
              <p className="text-xs text-on-surface-variant mt-0.5">
                {purchase?.supplier_name || 'Chargement fournisseur...'}
                {purchase?.has_invoice === 0
                  ? ' · Achat sans facture'
                  : purchase?.supplier_invoice_number
                    ? ` · Facture ${purchase.supplier_invoice_number}`
                    : ' · Achat avec facture'}
              </p>
              {purchase?.has_invoice === 0 && (
                <span className="inline-flex mt-1 px-2 py-0.5 rounded-full bg-warning/15 text-warning text-[10px] font-bold uppercase">
                  Stock libre
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {purchase && (purchase.items || []).some(item => (item.returnable_quantity ?? item.quantity) > 0) && (
              <button
                type="button"
                onClick={() => {
                  setReturnSuccess(null);
                  setIsReturnModalOpen(true);
                }}
                className="min-h-[44px] px-3 rounded-xl bg-warning/10 border border-warning/30 text-warning text-xs font-bold inline-flex items-center gap-1.5 hover:bg-warning/20"
              >
                <RotateCcw className="w-4 h-4" />
                Retour / Avoir
              </button>
            )}
            {tejEnabled && purchase && (
              <button
                type="button"
                onClick={() => void handleGenerateRsCertificate()}
                disabled={generatingRs}
                className="min-h-[44px] px-3 rounded-xl bg-sky-500/10 border border-sky-500/30 text-sky-200 text-xs font-bold inline-flex items-center gap-1.5 hover:bg-sky-500/20 disabled:opacity-50"
              >
                <FileCheck2 className="w-4 h-4" />
                {generatingRs ? 'Génération...' : 'Certificat RS'}
              </button>
            )}
            <button
              type="button"
              onClick={loadPurchaseDetail}
              disabled={isLoading}
              className="p-1.5 text-on-surface-variant hover:text-on-surface rounded-lg hover:bg-surface-container-highest transition-colors min-w-[44px] min-h-[44px] flex items-center justify-center"
              title="Actualiser"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center text-on-surface-variant hover:text-on-surface rounded-lg hover:bg-surface-container-highest transition-colors"
              title="Fermer (Échap)"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {error && (
            <div className="p-3 bg-error/10 border border-error/20 rounded-xl flex items-center gap-2 text-error text-xs font-semibold">
              <AlertCircle className="w-4 h-4 shrink-0 text-error" />
              <span>{error}</span>
            </div>
          )}

          {returnSuccess && (
            <div className="p-3 bg-success/10 border border-success/20 rounded-xl flex items-center gap-2 text-success text-xs font-semibold">
              <RotateCcw className="w-4 h-4 shrink-0 text-success" />
              <span>{returnSuccess}</span>
            </div>
          )}

          {isLoading ? (
            <div className="py-16 text-center">
              <RefreshCw className="w-8 h-8 text-success animate-spin mx-auto mb-2" />
              <p className="text-sm font-semibold text-on-surface-variant">Chargement des détails de l'achat...</p>
            </div>
          ) : !purchase ? (
            <div className="py-16 text-center text-on-surface-variant">
              <p className="text-sm font-semibold">Aucun détail disponible.</p>
            </div>
          ) : (
            <>
              {rsCertificate && (
                <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-3 text-xs text-sky-200">
                  Certificat RS créé en brouillon : <strong className="font-mono">{rsCertificate.certificate_number}</strong>
                  {' · '}Retenue {formatMoney(rsCertificate.withheld_amount || 0)}
                </div>
              )}
              {rsError && (
                <div className="rounded-xl border border-error/30 bg-error/10 p-3 text-xs text-error">
                  {rsError}
                </div>
              )}

              {/* Summary Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-surface-container-high p-4 rounded-xl border border-surface-container-highest/60">
                <div>
                  <span className="text-pos-badge font-bold text-on-surface-variant uppercase tracking-wider block">Date</span>
                  <div className="flex items-center gap-1 mt-0.5 text-xs font-semibold text-on-surface">
                    <Calendar className="w-3.5 h-3.5 text-on-surface-variant" />
                    <span>{formatDate(purchase.date)}</span>
                  </div>
                  {purchase.payment_date && purchase.payment_date.slice(0, 10) !== purchase.date.slice(0, 10) && (
                    <div className="mt-0.5 text-[10px] text-on-surface-variant">
                      Payé le {formatDate(purchase.payment_date)}
                    </div>
                  )}
                </div>

                <div>
                  <span className="text-pos-badge font-bold text-on-surface-variant uppercase tracking-wider block">Statut Paiement</span>
                  <span
                    className={`inline-block mt-0.5 px-2 py-0.5 text-pos-badge font-bold rounded-md ${
                      isPaid
                        ? 'bg-success/20 text-success border border-success/30'
                        : 'bg-warning/20 text-warning border border-warning/30'
                    }`}
                  >
                    {isPaid ? 'PAYÉ COMPTANT' : 'CRÉDIT / DETTE'}
                  </span>
                </div>

                <div>
                  <span className="text-pos-badge font-bold text-on-surface-variant uppercase tracking-wider block">Acompte Versé</span>
                  <span className="text-sm font-black font-mono text-success mt-0.5 block">
                    {formatMoney(downPayment)}
                  </span>
                </div>

                <div>
                  <span className="text-pos-badge font-bold text-on-surface-variant uppercase tracking-wider block">Dette Restante</span>
                  <span
                    className={`text-sm font-black font-mono mt-0.5 block ${
                      remainingDebt > 0 ? 'text-error' : 'text-on-surface-variant'
                    }`}
                  >
                    {formatMoney(remainingDebt)}
                  </span>
                  {Number(purchase.withholding_amount || 0) > 0 && (
                    <span className="mt-0.5 block text-[10px] text-on-surface-variant">
                      RS retenue : {formatMoney(purchase.withholding_amount || 0)}
                    </span>
                  )}
                </div>
              </div>

              {/* Payment tender details */}
              {(purchase.payment_method || (purchase.check_paid ?? 0) > 0 || (purchase.traite_paid ?? 0) > 0 || (purchase.transfer_paid ?? 0) > 0) && (
                <div className="bg-surface-container-high/60 p-3 rounded-xl border border-surface-container-highest/40 text-xs flex flex-wrap gap-4 items-center">
                  <div className="flex items-center gap-1.5 text-on-surface font-semibold">
                    <CreditCard className="w-4 h-4 text-primary" />
                    <span>Règlement : <strong className="text-primary">{paymentMethodDisplayLabel(purchase.payment_method)}</strong></span>
                  </div>
                  {(purchase.check_paid ?? 0) > 0 && (
                    <span className="text-on-surface-variant font-mono">
                      Chèque : <strong className="text-on-surface">{formatMoney(purchase.check_paid!)}</strong> ({purchase.check_bank || 'BIAT'} #{purchase.check_number || '-'})
                    </span>
                  )}
                  {(purchase.traite_paid ?? 0) > 0 && (
                    <span className="text-on-surface-variant font-mono">
                      Traite : <strong className="text-on-surface">{formatMoney(purchase.traite_paid!)}</strong> ({purchase.traite_bank || 'BIAT'} #{purchase.traite_number || '-'}) {purchase.traite_due_date ? `Échéance: ${formatDate(purchase.traite_due_date)}` : ''}
                    </span>
                  )}
                  {(purchase.transfer_paid ?? 0) > 0 && (
                    <span className="text-on-surface-variant font-mono">
                      Virement : <strong className="text-on-surface">{formatMoney(purchase.transfer_paid!)}</strong> ({purchase.transfer_bank || 'Banque'} Réf: {purchase.transfer_reference || '-'})
                    </span>
                  )}
                </div>
              )}

              {/* Supplier & Notes info */}
              <div className="flex flex-col sm:row justify-between sm:items-center gap-2 px-1 text-xs">
                <div className="flex items-center gap-1.5 text-on-surface-variant">
                  <Truck className="w-4 h-4 text-on-surface-variant" />
                  <span>Fournisseur: <strong className="text-on-surface">{purchase.supplier_name}</strong></span>
                </div>
                {purchase.notes && (
                  <div className="text-on-surface-variant italic max-w-md truncate">
                    Note: "{purchase.notes}"
                  </div>
                )}
              </div>

              {/* Line Items Table */}
              <div className="border border-surface-container-highest/60 rounded-xl overflow-hidden shadow-2xs">
                <div className="px-4 py-2.5 bg-surface-container-high border-b border-surface-container-highest/60 flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-on-surface">
                    Articles Achetés ({purchase.items?.length || 0})
                  </h3>
                  <span className="text-xs font-bold text-on-surface-variant">
                    Total TTC: <strong className="text-on-surface font-mono text-sm">{formatMoney(purchase.total_amount)}</strong>
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-pos-body min-w-[600px]">
                    <thead className="bg-surface-container-high/80 border-b border-surface-container-highest/60 text-on-surface-variant font-bold uppercase tracking-wider text-pos-caption">
                      <tr>
                        <th className="py-2.5 px-3">Article / Désignation</th>
                        <th className="py-2.5 px-3">Type</th>
                        <th className="py-2.5 px-3 text-right">Quantité</th>
                        <th className="py-2.5 px-3 text-right">Coût Unitaire (DT)</th>
                        <th className="py-2.5 px-3 text-right">Total HT (DT)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-surface-container-highest/40">
                      {purchase.items?.map((item) => (
                        <tr key={item.id} className="hover:bg-surface-container-high/40 transition-colors">
                          <td className="py-2 px-3 font-semibold text-on-surface text-pos-body">
                            {item.item_name}
                            {item.item_category_or_size && (
                              <span className="text-pos-badge text-on-surface-variant font-normal ml-1.5">
                                ({item.item_category_or_size})
                              </span>
                            )}
                            {item.lot_code && (
                              <span className="mt-0.5 block text-pos-badge font-mono font-normal text-info">
                                Lot {item.lot_code}
                                {item.expiry_date ? ` · péremption ${formatDate(item.expiry_date)}` : ''}
                              </span>
                            )}
                            {item.serial_numbers && (
                              <span className="mt-0.5 block text-pos-badge font-mono font-normal text-tertiary">
                                Séries : {item.serial_numbers}
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3">
                            <span className="px-1.5 py-0.5 text-pos-badge font-bold rounded bg-surface-container-high text-on-surface-variant">
                              SKU
                            </span>
                          </td>
                          <td className="py-2 px-3 text-right font-mono font-semibold text-on-surface text-pos-body">
                            {item.quantity} {item.material_unit || 'u'}
                          </td>
                          <td className="py-2 px-3 text-right font-mono font-semibold text-on-surface text-pos-body">
                            {formatMoney(item.unit_cost)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono font-bold text-on-surface text-pos-body">
                            {formatMoney(item.total_cost)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="bg-surface-container-high font-bold border-t border-surface-container-highest/60 text-xs">
                      <tr>
                        <td colSpan={4} className="py-1.5 px-3 text-right text-on-surface-variant">Sous-total HT :</td>
                        <td className="py-1.5 px-3 text-right font-mono text-on-surface">
                          {formatMoney(purchase.subtotal_ht ?? purchase.total_amount)}
                        </td>
                      </tr>
                      <tr>
                        <td colSpan={4} className="py-1.5 px-3 text-right text-on-surface-variant">TVA :</td>
                        <td className="py-1.5 px-3 text-right font-mono text-on-surface">
                          {formatMoney(purchase.tva_amount ?? 0)}
                        </td>
                      </tr>
                      <tr>
                        <td colSpan={4} className="py-1.5 px-3 text-right text-on-surface-variant">Autres taxes :</td>
                        <td className="py-1.5 px-3 text-right font-mono text-on-surface">
                          {formatMoney(purchase.other_tax_amount ?? 0)}
                        </td>
                      </tr>
                      <tr>
                        <td colSpan={4} className="py-2.5 px-3 text-right text-on-surface-variant">Total Achat TTC :</td>
                        <td className="py-2.5 px-3 text-right font-mono font-black text-on-surface">
                          {formatMoney(purchase.total_amount)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>

              {/* Supplier credit notes */}
              {(purchase.returns?.length || 0) > 0 && (
                <div className="border border-warning/30 rounded-xl overflow-hidden">
                  <div className="px-4 py-2.5 bg-warning/10 border-b border-warning/30 flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-warning flex items-center gap-1.5">
                      <FileText className="w-4 h-4" />
                      Avoirs fournisseur ({purchase.returns!.length})
                    </h3>
                    <span className="text-xs font-bold text-warning">
                      Total retourné : <strong className="font-mono">{formatMoney(purchase.returned_total || 0)}</strong>
                    </span>
                  </div>
                  <div className="divide-y divide-surface-container-highest/40">
                    {purchase.returns!.map(note => (
                      <div key={note.id} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div>
                          <span className="font-mono font-bold text-on-surface">{note.return_number}</span>
                          <span className="text-on-surface-variant ml-2">{formatDate(note.date)}</span>
                          <span className="text-on-surface-variant ml-2">· {note.reason}</span>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="font-mono font-bold text-warning">{formatMoney(note.total_ttc)}</span>
                          <button
                            type="button"
                            onClick={() => setPrintReturnId(note.id)}
                            className="min-h-[36px] px-2.5 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-surface-container-highest/60 text-[10px] font-bold text-on-surface inline-flex items-center gap-1"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            Imprimer
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Void purchase (admin, reason, full supplier return, audited) */}
        {isVoidOpen && (
          <div className="border-t border-error/30 bg-error/5 px-6 py-3 space-y-2 shrink-0">
            <p className="text-xs font-bold text-error">
              Annuler cet achat crée un retour fournisseur AVF complet et conserve la trace d’audit.
            </p>
            <input
              aria-label="Motif d’annulation de l’achat"
              value={voidReason}
              onChange={event => setVoidReason(event.target.value)}
              placeholder="Motif obligatoire"
              className="w-full min-h-[44px] px-3 rounded-xl bg-surface-container border border-surface-container-highest/60 text-on-surface text-xs"
            />
            {voidError && <p role="alert" className="text-xs font-bold text-error">{voidError}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setIsVoidOpen(false)} className="min-h-[40px] px-3 rounded-xl bg-surface-container-high border border-surface-container-highest/60 text-xs font-bold">Retour</button>
              <button type="button" disabled={voidBusy} onClick={() => void handleVoid()} className="min-h-[40px] px-3 rounded-xl bg-error text-on-error text-xs font-bold disabled:opacity-50">
                {voidBusy ? 'Annulation…' : 'Confirmer l’annulation'}
              </button>
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="bg-surface-container-high border-t border-surface-container-highest/60 px-6 py-3 flex items-center justify-between text-xs text-on-surface-variant shrink-0">
          <span>{purchase?.items?.length || 0} ligne(s) d'achat</span>
          <div className="flex items-center gap-2">
            {purchase?.voided_at ? (
              <span className="px-2 py-0.5 rounded bg-error/15 text-error border border-error/30 font-bold">Achat annulé</span>
            ) : purchase ? (
              <button
                type="button"
                onClick={() => { setVoidError(null); setVoidReason(''); setIsVoidOpen(true); }}
                className="px-3 py-2 bg-error/10 text-error border border-error/30 font-bold rounded-xl min-h-[44px]"
              >
                Annuler l’achat
              </button>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-surface-container hover:bg-surface-container-highest text-on-surface font-bold rounded-xl border border-surface-container-highest/60 shadow-2xs transition-colors min-h-[44px]"
            >
              Fermer
            </button>
          </div>
        </div>
      </div>
    </div>

    <PurchaseReturnModal
      isOpen={isReturnModalOpen}
      purchaseId={purchaseId}
      onClose={() => setIsReturnModalOpen(false)}
      onCreated={(result) => {
        setReturnSuccess(
          `Avoir ${result.return?.return_number || ''} créé : ${formatMoney(result.return?.total_ttc || 0)}.`
        );
        void loadPurchaseDetail();
      }}
    />
    <PurchaseReturnPrintModal
      isOpen={Boolean(printReturnId)}
      returnId={printReturnId}
      onClose={() => setPrintReturnId(null)}
    />
    </>
  );
};

import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle, Wallet, X } from 'lucide-react';
import type { Supplier } from '../../types/index.js';
import { DateInput } from '../shared/DateInput.js';
import { formatMoney } from '../../utils/formatters.js';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { useRequestKey } from '../../hooks/useRequestKey.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';

interface SupplierCreditModalProps {
  isOpen: boolean;
  supplier: Supplier | null;
  onClose: () => void;
  onApplied?: () => void;
}

export const SupplierCreditModal: React.FC<SupplierCreditModalProps> = ({
  isOpen,
  supplier,
  onClose,
  onApplied
}) => {
  useModalScanPause(isOpen);
  useBackButton(() => {
    if (isOpen) {
      onClose();
      return true;
    }
    return false;
  }, isOpen);

  const { keyFor, clear: clearRequestKey } = useRequestKey();
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const credit = Number(supplier?.credit_balance) || 0;
  const debt = Number(supplier?.total_debt) || 0;
  const defaultApplicable = useMemo(() => Math.min(credit, debt), [credit, debt]);

  useEffect(() => {
    if (!isOpen) {
      setAmount('');
      setNotes('');
      setError(null);
      setSuccess(null);
      return;
    }
    setDate(new Date().toISOString().slice(0, 10));
    setAmount(defaultApplicable > 0 ? String(Math.round(defaultApplicable * 1000) / 1000) : '');
    setNotes('');
    setError(null);
    setSuccess(null);
  }, [isOpen, supplier?.id, defaultApplicable]);

  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);

  if (!isOpen || !supplier) return null;

  const numericAmount = Number(amount);
  const amountValid =
    Number.isFinite(numericAmount) &&
    numericAmount > 0 &&
    numericAmount <= credit + 0.0005;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!amountValid) {
      setError('Montant invalide : il doit être positif et ne pas dépasser le crédit disponible.');
      return;
    }
    setLoading(true);
    setError(null);
    setSuccess(null);
    try {
      const clientRequestId = keyFor(JSON.stringify({
        supplier_id: supplier.id,
        amount: Math.round(numericAmount * 1000) / 1000,
        date
      }));
      const res = await fetch(`/api/suppliers/${supplier.id}/credit/apply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_request_id: clientRequestId,
          amount: Math.round(numericAmount * 1000) / 1000,
          date,
          notes: notes.trim() || null
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Application du crédit impossible.');
      clearRequestKey();
      const applied = Number(data.applied_amount ?? data.application?.amount ?? 0);
      const carried = Number(data.carried_forward ?? data.supplier_credit_balance ?? 0);
      setSuccess(
        applied > 0
          ? `Crédit appliqué : ${formatMoney(applied)} sur ${data.allocations?.length || 0} billet(s). ` +
            `Reporté : ${formatMoney(carried)}.`
          : `Aucune dette ouverte à compenser. Crédit reporté : ${formatMoney(carried)}.`
      );
      setAmount('');
      setNotes('');
      onApplied?.();
    } catch (err: any) {
      setError(err.message || 'Application du crédit impossible.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm p-3">
      <div ref={dialogRef} role="dialog" aria-modal="true" className="bg-surface-container text-on-surface rounded-2xl shadow-2xl w-full max-w-md p-5 space-y-4 border border-surface-container-highest/60">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Wallet className="w-5 h-5 text-success" />
            <h2 className="text-base font-black">Appliquer le crédit fournisseur</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg hover:bg-surface-container-high"
            aria-label="Fermer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="text-xs text-on-surface-variant">{supplier.name}</p>

        <div className="grid grid-cols-2 gap-2 text-xs">
          <div className="rounded-xl border border-success/30 bg-success/10 p-3">
            <span className="text-[10px] uppercase font-bold text-success block">Crédit disponible</span>
            <span className="font-mono font-black text-success">{formatMoney(credit)}</span>
          </div>
          <div className="rounded-xl border border-error/30 bg-error/10 p-3">
            <span className="text-[10px] uppercase font-bold text-error block">Dette ouverte</span>
            <span className="font-mono font-black text-error">{formatMoney(debt)}</span>
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-error/30 bg-error/10 p-3 text-xs font-semibold text-error flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {error}
          </div>
        )}
        {success && (
          <div className="rounded-xl border border-success/30 bg-success/10 p-3 text-xs font-semibold text-success flex items-center gap-2">
            <CheckCircle className="w-4 h-4 shrink-0" />
            {success}
          </div>
        )}

        {credit <= 0 ? (
          <p className="text-xs text-on-surface-variant rounded-xl border border-surface-container-highest/60 bg-surface-container-low p-3">
            Aucun crédit fournisseur disponible.
          </p>
        ) : debt <= 0 ? (
          <p className="text-xs text-on-surface-variant rounded-xl border border-success/30 bg-success/10 p-3">
            Aucune dette ouverte à compenser. Le crédit de {formatMoney(credit)} reste reporté sur les prochains achats.
          </p>
        ) : (
          <form onSubmit={submit} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="text-[11px] font-bold uppercase text-on-surface-variant">Montant (DT)</span>
                <input
                  type="number"
                  step="0.001"
                  min="0.001"
                  max={credit}
                  value={amount}
                  onChange={e => setAmount(e.target.value)}
                  className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm font-mono text-on-surface outline-none focus:border-primary/60"
                />
              </label>
              <label className="block">
                <span className="text-[11px] font-bold uppercase text-on-surface-variant">Date</span>
                <DateInput
                  value={date}
                  onChange={setDate}
                  valueFormat="ISO"
                  className="mt-1 w-full min-h-[44px]"
                />
              </label>
            </div>

            {numericAmount > debt + 0.0005 && (
              <p className="text-[10px] text-on-surface-variant">
                La dette ouverte est de {formatMoney(debt)}. L’excédent sera reporté sur le crédit fournisseur.
              </p>
            )}

            <label className="block">
              <span className="text-[11px] font-bold uppercase text-on-surface-variant">Notes</span>
              <textarea
                rows={2}
                value={notes}
                onChange={e => setNotes(e.target.value)}
                className="mt-1 w-full p-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm text-on-surface outline-none focus:border-primary/60"
              />
            </label>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-4 rounded-xl bg-surface-container-high hover:bg-surface-container-highest border border-surface-container-highest/60 text-xs font-bold text-on-surface"
              >
                Fermer
              </button>
              <button
                type="submit"
                disabled={loading || !amountValid}
                className="min-h-[44px] px-4 rounded-xl bg-primary text-on-primary text-xs font-bold disabled:opacity-50"
              >
                {loading ? 'Application…' : 'Appliquer'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};

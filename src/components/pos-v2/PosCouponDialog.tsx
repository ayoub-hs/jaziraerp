import React, { useEffect, useState } from 'react';
import { BadgePercent, X } from 'lucide-react';
import { Modal } from '../shared/Modal.js';
import { formatMoney } from '../../utils/formatters.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';

export interface AppliedCoupon {
  code: string;
  name?: string | null;
  discount: number;
  /** Goods subtotal (TTC, after line discounts) the coupon was priced on. */
  base: number;
}

interface PosCouponDialogProps {
  isOpen: boolean;
  onClose: () => void;
  /** Goods subtotal TTC after line discounts, before the manual sale discount. */
  subtotal: number;
  applied: AppliedCoupon | null;
  offline: boolean;
  onApply: (coupon: AppliedCoupon) => void;
  onRemove: () => void;
}

/**
 * Coupons are priced by the server (`POST /api/promotions/validate`) before
 * they touch the cart total, and every redemption is frozen on the sale. A
 * coupon can never be queued offline, so the dialog refuses to apply one while
 * the device is disconnected.
 */
export const PosCouponDialog: React.FC<PosCouponDialogProps> = ({
  isOpen,
  onClose,
  subtotal,
  applied,
  offline,
  onApply,
  onRemove
}) => {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useModalScanPause(isOpen);

  useEffect(() => {
    if (!isOpen) return;
    setCode(applied?.code || '');
    setError(null);
    setBusy(false);
  }, [isOpen, applied?.code]);

  const apply = async () => {
    const normalized = code.trim().toUpperCase();
    if (!normalized || busy || offline) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/promotions/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: normalized, subtotal })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Ce code promotionnel ne peut pas être appliqué.');
        return;
      }
      onApply({
        code: String(data.code || normalized),
        name: data.name ?? null,
        discount: Number(data.discount) || 0,
        base: subtotal
      });
      onClose();
    } catch {
      setError('Réseau indisponible : un code promotionnel doit être validé en ligne.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Code promotionnel"
      size="sm"
      mobileSheet
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          {applied && (
            <button
              type="button"
              onClick={() => {
                onRemove();
                onClose();
              }}
              className="min-h-[44px] px-3 rounded-xl border border-error/40 bg-error-container/20 text-error text-xs font-bold"
            >
              Retirer le code
            </button>
          )}
          <button
            type="button"
            onClick={() => void apply()}
            disabled={busy || offline || !code.trim()}
            className="min-h-[48px] px-4 rounded-xl bg-primary-container text-on-primary-container text-xs font-bold disabled:opacity-40"
          >
            {busy ? 'Vérification…' : 'Appliquer'}
          </button>
        </div>
      }
    >
      <div className="space-y-3 text-xs">
        <div className="flex items-center justify-between gap-2 rounded-xl border border-surface-container-highest/60 bg-surface-container px-3 py-2">
          <span className="font-bold text-on-surface-variant">Sous-total articles</span>
          <span className="font-mono font-bold text-on-surface">{formatMoney(subtotal)}</span>
        </div>
        <label className="block font-bold text-on-surface">
          Code
          <input
            aria-label="Code promotionnel"
            value={code}
            onChange={event => setCode(event.target.value.toUpperCase())}
            onKeyDown={event => {
              if (event.key === 'Enter') {
                event.preventDefault();
                void apply();
              }
            }}
            autoFocus
            disabled={busy}
            placeholder="ex: RENTREE10"
            className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest font-mono uppercase"
          />
        </label>
        {offline && (
          <p className="rounded-xl border border-warning/30 bg-warning/10 p-3 text-warning">
            Hors-ligne : un code promotionnel ne peut être validé qu’une fois reconnecté.
          </p>
        )}
        {error && (
          <p role="alert" className="rounded-xl border border-error/40 bg-error-container/20 p-3 text-error">
            {error}
          </p>
        )}
        {applied && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-success/30 bg-success/10 p-3 text-success">
            <span className="flex min-w-0 items-center gap-2">
              <BadgePercent className="h-4 w-4 shrink-0" />
              <span className="truncate font-bold">{applied.code}</span>
              {applied.name && <span className="truncate text-on-surface-variant">· {applied.name}</span>}
            </span>
            <span className="flex shrink-0 items-center gap-2 font-mono font-bold">
              −{formatMoney(applied.discount)}
              <X className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
        )}
        <p className="text-on-surface-variant">
          La remise du code s’ajoute à la remise globale et reste figée sur la vente.
        </p>
      </div>
    </Modal>
  );
};

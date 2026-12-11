import React, { useEffect, useMemo, useState } from 'react';
import { Coins } from 'lucide-react';
import { Modal } from '../shared/Modal.js';
import { formatMoney } from '../../utils/formatters.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import type { PosCustomer } from './posTypes.js';

export interface AppliedLoyalty {
  points: number;
  value: number;
}

interface LoyaltyAccountResponse {
  points_balance: number;
  configuration: {
    enabled: boolean;
    pointValue: number;
    minRedeemPoints: number;
    maxRedeemPercent: number;
  };
}

interface PosLoyaltyDialogProps {
  isOpen: boolean;
  onClose: () => void;
  customer: PosCustomer | null;
  /** Goods subtotal TTC after line discounts, before manual/coupon discounts. */
  subtotal: number;
  applied: AppliedLoyalty | null;
  offline: boolean;
  onApply: (loyalty: AppliedLoyalty) => void;
  onRemove: () => void;
}

/**
 * Loyalty redemption is a commercial discount priced by the server; the POS
 * only previews it. Offline redemption is refused because the balance could be
 * stale. Points are integers and the discount is capped by a percentage of the
 * goods subtotal.
 */
export const PosLoyaltyDialog: React.FC<PosLoyaltyDialogProps> = ({
  isOpen,
  onClose,
  customer,
  subtotal,
  applied,
  offline,
  onApply,
  onRemove
}) => {
  const [account, setAccount] = useState<LoyaltyAccountResponse | null>(null);
  const [points, setPoints] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useModalScanPause(isOpen);

  useEffect(() => {
    if (!isOpen || !customer?.id) return;
    let alive = true;
    setLoading(true);
    setError(null);
    fetch(`/api/loyalty/accounts/${encodeURIComponent(customer.id)}`)
      .then(async res => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Compte fidélité indisponible.');
        return data;
      })
      .then(data => {
        if (!alive) return;
        setAccount(data);
        const balance = Number(data.points_balance) || 0;
        const current = applied?.points || 0;
        setPoints(String(current > 0 ? Math.min(current, balance) : balance));
      })
      .catch(err => {
        if (alive) setError(err?.message || 'Compte fidélité indisponible.');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [isOpen, customer?.id, applied?.points]);

  const config = account?.configuration;
  const balance = Number(account?.points_balance) || 0;
  const parsedPoints = Math.trunc(Number(points) || 0);
  const maxPoints = useMemo(() => {
    if (!config || !config.enabled) return 0;
    const maxValue = Math.max(0, subtotal) * config.maxRedeemPercent / 100;
    return Math.min(balance, Math.floor((maxValue + 0.0005) / config.pointValue));
  }, [config, subtotal, balance]);
  const value = config && parsedPoints > 0
    ? Math.round(parsedPoints * config.pointValue * 1000) / 1000
    : 0;
  const disabledReason = !customer
    ? 'Sélectionnez un client.'
    : offline
      ? 'Hors-ligne : la fidélité s’utilise en ligne.'
      : config && !config.enabled
        ? 'Le programme de fidélité est désactivé dans les paramètres.'
        : null;

  const apply = async () => {
    if (!customer?.id || busy || disabledReason) return;
    if (!Number.isInteger(parsedPoints) || parsedPoints <= 0) {
      setError('Saisissez un nombre entier de points.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/loyalty/quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer_id: customer.id,
          subtotal,
          points: parsedPoints
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Utilisation des points refusée.');
        return;
      }
      onApply({ points: Number(data.points) || parsedPoints, value: Number(data.value) || 0 });
      onClose();
    } catch {
      setError('Réseau indisponible : les points doivent être validés en ligne.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Points de fidélité"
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
              Retirer les points
            </button>
          )}
          <button
            type="button"
            onClick={() => void apply()}
            disabled={busy || loading || Boolean(disabledReason) || parsedPoints <= 0}
            className="min-h-[48px] px-4 rounded-xl bg-primary-container text-on-primary-container text-xs font-bold disabled:opacity-40"
          >
            {busy ? 'Validation…' : `Utiliser ${parsedPoints || 0} point(s)`}
          </button>
        </div>
      }
    >
      <div className="space-y-3 text-xs">
        <div className="flex items-center justify-between gap-2 rounded-xl border border-surface-container-highest/60 bg-surface-container px-3 py-2">
          <span className="flex items-center gap-2 font-bold text-on-surface-variant">
            <Coins className="h-4 w-4" /> Solde
          </span>
          <span className="font-mono font-bold text-on-surface">
            {loading ? '…' : `${balance} point(s)`}
          </span>
        </div>
        {customer && (
          <p className="text-on-surface-variant">
            {customer.name} · {config ? `${config.minRedeemPoints} points minimum, ${config.maxRedeemPercent} % du panier maximum` : ''}
          </p>
        )}
        {disabledReason && (
          <p role="alert" className="rounded-xl border border-warning/30 bg-warning/10 p-3 text-warning">
            {disabledReason}
          </p>
        )}
        <label className="block font-bold text-on-surface">
          Points à utiliser
          <input
            aria-label="Points à utiliser"
            type="number"
            min={0}
            max={maxPoints}
            step={1}
            value={points}
            onChange={event => setPoints(event.target.value)}
            disabled={!config?.enabled || loading || offline}
            className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest font-mono text-on-surface disabled:opacity-50"
          />
        </label>
        <div className="flex items-center justify-between gap-2 text-on-surface-variant">
          <span>Valeur</span>
          <span className="font-mono font-bold text-primary">{formatMoney(value)}</span>
        </div>
        <div className="flex items-center justify-between gap-2 text-on-surface-variant">
          <span>Maximum pour ce panier</span>
          <span className="font-mono">{Math.max(0, maxPoints)} point(s)</span>
        </div>
        {error && (
          <p role="alert" className="rounded-xl border border-error/40 bg-error-container/20 p-3 text-error">
            {error}
          </p>
        )}
        <p className="text-on-surface-variant">
          Les points utilisés deviennent une remise commerciale sur la vente (la TVA est recalculée).
          Ils ne sont pas remboursés lors d’un retour ; les points gagnés sont repris au prorata.
        </p>
      </div>
    </Modal>
  );
};

import React, { useEffect, useState } from 'react';
import { CreditCard, CheckCircle2, AlertCircle } from 'lucide-react';
import { getShopInfo, setCachedShopInfo, type ShopInfo } from '../../../../services/shopInfo.js';
import { getEnabledPaymentMethods } from '../../../../services/paymentMethods.js';
import {
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  normalizePaymentMethods,
  type PaymentMethod
} from '../../../../../shared/paymentMethods.js';

export const PaymentsSettingsPanel: React.FC = () => {
  const [enabledPaymentMethods, setEnabledPaymentMethods] = useState<PaymentMethod[]>(() => getEnabledPaymentMethods());
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/settings/shop');
        if (res.ok) {
          const data: ShopInfo = await res.json();
          setCachedShopInfo(data);
          if (!cancelled) setEnabledPaymentMethods(getEnabledPaymentMethods());
        }
      } catch {
        // Keep the cached policy; a failed save is reported on the toggle.
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleTogglePaymentMethod = async (method: PaymentMethod) => {
    if (method === 'CASH' || isLoading || isSaving) return;
    const previous = enabledPaymentMethods;
    const next = normalizePaymentMethods(
      previous.includes(method) ? previous.filter(item => item !== method) : [...previous, method]
    );
    setEnabledPaymentMethods(next);
    setIsSaving(true);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/settings/shop', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled_payment_methods: JSON.stringify(next) })
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Impossible d’enregistrer les moyens de paiement.');
      }
      const saved: ShopInfo = await res.json();
      setCachedShopInfo(saved);
      setEnabledPaymentMethods(getEnabledPaymentMethods());
      setStatusMsg({ type: 'success', text: 'Moyens de paiement enregistrés.' });
    } catch (err: any) {
      setEnabledPaymentMethods(previous);
      setStatusMsg({ type: 'error', text: err.message || 'Impossible d’enregistrer les moyens de paiement.' });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="bg-surface-container p-6 rounded-2xl border border-surface-container-highest/60 shadow-sm space-y-4">
      <div className="border-b border-surface-container-highest/60 pb-3">
        <h2 className="text-base font-black text-on-surface flex items-center gap-2">
          <CreditCard className="w-4 h-4 text-primary" />
          Moyens de paiement
        </h2>
        <p className="text-xs text-on-surface-variant mt-0.5">
          Les types désactivés ne sont plus proposés à l'encaissement. Espèces reste toujours actif.
        </p>
      </div>

      {statusMsg && (
        <div
          className={`p-3 rounded-xl border flex items-center gap-2 text-xs font-semibold ${
            statusMsg.type === 'success'
              ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
              : 'bg-error-container/20 border-error/30 text-error'
          }`}
        >
          {statusMsg.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 text-error" />
          )}
          <span>{statusMsg.text}</span>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {PAYMENT_METHODS.map(method => {
          const isCash = method === 'CASH';
          const checked = isCash || enabledPaymentMethods.includes(method);
          return (
            <label
              key={method}
              className={`flex items-center justify-between gap-3 p-2.5 rounded-xl border transition-colors ${
                checked
                  ? 'bg-surface-container border-primary/30'
                  : 'bg-surface-container/40 border-surface-container-highest/40 opacity-70'
              } ${isCash ? 'cursor-default' : 'cursor-pointer'}`}
            >
              <span className="text-xs font-bold text-on-surface">{PAYMENT_METHOD_LABELS[method]}</span>
              <span className="flex items-center gap-2">
                {isCash && (
                  <span className="text-pos-badge font-bold uppercase tracking-wider text-primary">
                    Toujours actif
                  </span>
                )}
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={isCash || isLoading || isSaving}
                  onChange={() => handleTogglePaymentMethod(method)}
                  className="w-4 h-4 text-primary rounded accent-primary disabled:cursor-not-allowed"
                />
              </span>
            </label>
          );
        })}
      </div>
    </div>
  );
};

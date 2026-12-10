import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, RefreshCw, Search, ShieldX } from 'lucide-react';
import { Modal } from '../shared/Modal.js';
import { formatDate } from '../../utils/formatters.js';
import { useBackButton } from '../../utils/backButton.js';

interface VerifyItem {
  name: string;
  variant_label: string | null;
  remaining_quantity: number;
  quantity_refunded: number;
  base_uom: string;
}

interface VerifyGift {
  gift_code: string;
  valid_until: string;
  receipt_number: string;
  date: string;
  customer_name: string | null;
  items: VerifyItem[];
}

interface VerifyResult {
  valid: boolean;
  status: 'ISSUED' | 'EXPIRED' | 'USED' | 'REFUNDED' | 'VOID';
  reason: string | null;
  gift: VerifyGift;
}

const STATUS_LABEL: Record<string, string> = {
  ISSUED: 'Valide',
  EXPIRED: 'Expiré',
  USED: 'Déjà utilisé',
  REFUNDED: 'Vente remboursée',
  VOID: 'Annulé'
};

/** Staff-side check before accepting a gift receipt for an exchange. */
export const GiftReceiptVerifyModal: React.FC<{ isOpen: boolean; onClose: () => void }> = ({ isOpen, onClose }) => {
  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  const [code, setCode] = useState('');
  const [result, setResult] = useState<VerifyResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const verify = async (event?: React.FormEvent) => {
    event?.preventDefault();
    const value = code.trim().toUpperCase();
    if (!value) {
      setError('Saisissez le code du bon cadeau.');
      return;
    }
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch(`/api/sales/gift-receipts/${encodeURIComponent(value)}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Vérification impossible.');
      setResult(data);
    } catch (err: any) {
      setError(err?.message || 'Vérification impossible.');
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Vérifier un bon cadeau" size="md" mobileSheet>
      <form onSubmit={verify} className="space-y-4 text-xs">
        <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-end">
          <label className="block flex-1 font-bold text-on-surface">
            Code du bon (BC-XXXXXXXX)
            <input
              type="text"
              value={code}
              onChange={event => setCode(event.target.value.toUpperCase())}
              placeholder="BC-ABCD2345"
              className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest font-mono text-sm tracking-wider text-on-surface"
            />
          </label>
          <button
            type="submit"
            disabled={loading}
            className="min-h-[44px] px-4 rounded-xl bg-primary-container text-on-primary-container font-bold inline-flex items-center justify-center gap-2 disabled:opacity-40"
          >
            {loading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            Vérifier
          </button>
        </div>

        {error && (
          <p role="alert" className="flex items-center gap-2 rounded-xl border border-error/30 bg-error-container/30 p-3 font-bold text-error">
            <AlertCircle className="w-4 h-4" /> {error}
          </p>
        )}

        {result && (
          <div className={`rounded-xl border p-3 space-y-2 ${
            result.valid ? 'border-success/40 bg-success/10' : 'border-error/40 bg-error-container/30'
          }`}>
            <p className={`flex items-center gap-2 font-bold text-sm ${result.valid ? 'text-success' : 'text-error'}`}>
              {result.valid ? <CheckCircle2 className="w-5 h-5" /> : <ShieldX className="w-5 h-5" />}
              {result.valid ? 'Bon valide — échange autorisé' : `Bon refusé — ${STATUS_LABEL[result.status] || result.status}`}
            </p>
            {result.reason && <p className="text-on-surface-variant">{result.reason}</p>}

            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-[11px]">
              <div className="flex justify-between gap-2">
                <dt className="text-on-surface-variant">Code</dt>
                <dd className="font-mono font-bold text-on-surface">{result.gift.gift_code}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-on-surface-variant">Valable jusqu’au</dt>
                <dd className="font-mono text-on-surface">{formatDate(result.gift.valid_until)}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-on-surface-variant">Ticket</dt>
                <dd className="font-mono text-on-surface">
                  {result.gift.receipt_number} · {formatDate(result.gift.date)}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-on-surface-variant">Client</dt>
                <dd className="text-on-surface">{result.gift.customer_name || 'Client comptoir'}</dd>
              </div>
            </dl>

            <div className="rounded-lg bg-surface-container/60 border border-surface-container-highest/60 p-2">
              <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-on-surface-variant">
                Articles encore échangeables
              </p>
              <ul className="space-y-0.5">
                {result.gift.items.map((item, index) => (
                  <li key={`${item.name}-${index}`} className="flex justify-between gap-2">
                    <span className="text-on-surface">
                      {item.name}
                      {item.variant_label ? ` · ${item.variant_label}` : ''}
                    </span>
                    <span className="font-mono font-bold text-on-surface">
                      {item.remaining_quantity} {item.base_uom}
                      {item.quantity_refunded > 0 ? ' (retour partiel)' : ''}
                    </span>
                  </li>
                ))}
                {result.gift.items.length === 0 && (
                  <li className="text-error font-bold">Aucun article encore échangeable.</li>
                )}
              </ul>
            </div>
          </div>
        )}
      </form>
    </Modal>
  );
};

import React, { useEffect, useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  SERVICE_KINDS,
  SERVICE_KIND_LABELS,
  parseServiceTiers,
  type ServiceKind,
  type ServiceTier
} from '../../../../../shared/servicePricing.js';

interface DraftTier {
  service: ServiceKind;
  min_qty: string;
  max_qty: string;
  unit_price: string;
}

function toDrafts(tiers: readonly ServiceTier[]): DraftTier[] {
  return tiers.map(tier => ({
    service: tier.service,
    min_qty: String(tier.min_qty),
    max_qty: tier.max_qty === null ? '' : String(tier.max_qty),
    unit_price: String(tier.unit_price)
  }));
}

function toTiers(drafts: readonly DraftTier[]): ServiceTier[] {
  return drafts.map(draft => ({
    service: draft.service,
    min_qty: Number(draft.min_qty),
    max_qty: draft.max_qty.trim() === '' ? null : Number(draft.max_qty),
    unit_price: Number(draft.unit_price)
  }));
}

interface ServicePricingTiersEditorProps {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}

/**
 * Optional quantity bands for copy/print services. The flat service prices
 * remain the fallback when no tier matches.
 */
export const ServicePricingTiersEditor: React.FC<ServicePricingTiersEditorProps> = ({
  value,
  onChange,
  disabled = false
}) => {
  const parsed = parseServiceTiers(value);
  const [drafts, setDrafts] = useState<DraftTier[]>(() =>
    toDrafts(parsed.ok ? parsed.tiers : [])
  );
  const [error, setError] = useState<string | null>(null);
  const lastValue = useRef(value);

  useEffect(() => {
    if (value === lastValue.current) return;
    const next = parseServiceTiers(value);
    setDrafts(toDrafts(next.ok ? next.tiers : []));
    setError(null);
    lastValue.current = value;
  }, [value]);

  const commit = (next: DraftTier[]) => {
    setDrafts(next);
    const result = parseServiceTiers(toTiers(next));
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError(null);
    const serialized = JSON.stringify(result.tiers);
    lastValue.current = serialized;
    onChange(serialized);
  };

  const updateDraft = (index: number, patch: Partial<DraftTier>) => {
    commit(drafts.map((draft, position) => position === index ? { ...draft, ...patch } : draft));
  };

  return (
    <div className="md:col-span-2 rounded-xl border border-surface-container-highest/60 bg-surface-container/50 p-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-xs font-bold text-on-surface">Paliers par quantité (optionnel)</h4>
          <p className="text-pos-badge text-on-surface-variant/70">
            Ex. 1–9 pages à 0,100 DT, 10 pages et plus à 0,080 DT. Sans palier, le tarif standard s’applique.
          </p>
        </div>
        <button
          type="button"
          disabled={disabled}
          onClick={() => commit([...drafts, {
            service: 'COPY_BW',
            min_qty: '1',
            max_qty: '',
            unit_price: '0.100'
          }])}
          className="min-h-[36px] px-3 rounded-lg bg-surface-container-high border border-surface-container-highest/60 text-pos-badge font-bold inline-flex items-center gap-1 disabled:opacity-50"
        >
          <Plus className="w-3.5 h-3.5" /> Ajouter un palier
        </button>
      </div>

      {error && <p role="alert" className="text-pos-badge font-bold text-error">{error}</p>}

      {drafts.length === 0 ? (
        <p className="text-pos-badge text-on-surface-variant">Aucun palier configuré.</p>
      ) : (
        <div className="space-y-2">
          {drafts.map((draft, index) => (
            <div key={index} className="grid grid-cols-2 md:grid-cols-5 gap-2 items-end">
              <label className="text-pos-badge font-bold text-on-surface-variant">
                Service
                <select
                  aria-label={`Service du palier ${index + 1}`}
                  disabled={disabled}
                  value={draft.service}
                  onChange={event => updateDraft(index, { service: event.target.value as ServiceKind })}
                  className="mt-1 w-full min-h-[36px] px-2 rounded-lg bg-surface-container-high border border-surface-container-highest/60 text-xs"
                >
                  {SERVICE_KINDS.map(kind => (
                    <option key={kind} value={kind}>{SERVICE_KIND_LABELS[kind]}</option>
                  ))}
                </select>
              </label>
              <label className="text-pos-badge font-bold text-on-surface-variant">
                Min
                <input
                  aria-label={`Quantité minimale du palier ${index + 1}`}
                  disabled={disabled}
                  inputMode="numeric"
                  value={draft.min_qty}
                  onChange={event => updateDraft(index, { min_qty: event.target.value })}
                  className="mt-1 w-full min-h-[36px] px-2 rounded-lg bg-surface-container-high border border-surface-container-highest/60 text-xs font-mono"
                />
              </label>
              <label className="text-pos-badge font-bold text-on-surface-variant">
                Max (vide = et +)
                <input
                  aria-label={`Quantité maximale du palier ${index + 1}`}
                  disabled={disabled}
                  inputMode="numeric"
                  value={draft.max_qty}
                  onChange={event => updateDraft(index, { max_qty: event.target.value })}
                  className="mt-1 w-full min-h-[36px] px-2 rounded-lg bg-surface-container-high border border-surface-container-highest/60 text-xs font-mono"
                />
              </label>
              <label className="text-pos-badge font-bold text-on-surface-variant">
                Prix / unité
                <input
                  aria-label={`Prix unitaire du palier ${index + 1}`}
                  disabled={disabled}
                  inputMode="decimal"
                  value={draft.unit_price}
                  onChange={event => updateDraft(index, { unit_price: event.target.value })}
                  className="mt-1 w-full min-h-[36px] px-2 rounded-lg bg-surface-container-high border border-surface-container-highest/60 text-xs font-mono"
                />
              </label>
              <button
                type="button"
                disabled={disabled}
                onClick={() => commit(drafts.filter((_, position) => position !== index))}
                className="min-h-[36px] rounded-lg border border-error/30 bg-error/10 text-error text-xs font-bold inline-flex items-center justify-center gap-1 disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" /> Retirer
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

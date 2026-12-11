import React, { useCallback, useEffect, useState } from 'react';
import { BadgePercent, Pencil, Plus, Power, RefreshCw, X } from 'lucide-react';
import { formatMoney } from '../../../../utils/formatters.js';

interface Promotion {
  id: string;
  code: string;
  name: string | null;
  type: 'PERCENT' | 'FIXED';
  value: number;
  min_subtotal: number;
  starts_at: string | null;
  ends_at: string | null;
  max_uses: number | null;
  used_count: number;
  active: number;
  redemption_count?: number;
  redeemed_value?: number;
}

interface PromotionForm {
  code: string;
  name: string;
  type: 'PERCENT' | 'FIXED';
  value: string;
  min_subtotal: string;
  starts_at: string;
  ends_at: string;
  max_uses: string;
  active: boolean;
}

const EMPTY_FORM: PromotionForm = {
  code: '',
  name: '',
  type: 'PERCENT',
  value: '',
  min_subtotal: '0',
  starts_at: '',
  ends_at: '',
  max_uses: '',
  active: true
};

function formFromPromotion(promotion: Promotion): PromotionForm {
  return {
    code: promotion.code,
    name: promotion.name || '',
    type: promotion.type,
    value: String(promotion.value),
    min_subtotal: String(promotion.min_subtotal || 0),
    starts_at: promotion.starts_at ? String(promotion.starts_at).slice(0, 10) : '',
    ends_at: promotion.ends_at ? String(promotion.ends_at).slice(0, 10) : '',
    max_uses: promotion.max_uses === null || promotion.max_uses === undefined ? '' : String(promotion.max_uses),
    active: Number(promotion.active) === 1
  };
}

function valueLabel(promotion: Promotion): string {
  return promotion.type === 'PERCENT'
    ? `${promotion.value} %`
    : formatMoney(promotion.value);
}

/**
 * Coupon catalogue. Prices are always computed by the server at checkout; this
 * panel only declares the code, its window, its floor and its usage cap.
 */
export const PromotionsPanel: React.FC = () => {
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<PromotionForm>(EMPTY_FORM);
  const [formOpen, setFormOpen] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const showMessage = (text: string, type: 'success' | 'error' = 'success') => {
    setMessage({ type, text });
    window.setTimeout(() => setMessage(null), 4500);
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/promotions');
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Impossible de charger les promotions.');
      setPromotions(Array.isArray(data) ? data : []);
    } catch (err: any) {
      showMessage(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const update = <K extends keyof PromotionForm>(key: K, value: PromotionForm[K]) => {
    setForm(prev => ({ ...prev, [key]: value }));
  };

  const openCreate = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setFormOpen(true);
  };

  const openEdit = (promotion: Promotion) => {
    setEditingId(promotion.id);
    setForm(formFromPromotion(promotion));
    setFormOpen(true);
  };

  const closeForm = () => {
    setFormOpen(false);
    setEditingId(null);
    setForm(EMPTY_FORM);
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const body = {
        code: form.code.trim().toUpperCase(),
        name: form.name.trim() || null,
        type: form.type,
        value: Number(String(form.value).replace(',', '.')) || 0,
        min_subtotal: Number(String(form.min_subtotal).replace(',', '.')) || 0,
        starts_at: form.starts_at || null,
        ends_at: form.ends_at || null,
        max_uses: form.max_uses.trim() === '' ? null : Number(form.max_uses),
        active: form.active
      };
      const res = await fetch(editingId ? `/api/promotions/${editingId}` : '/api/promotions', {
        method: editingId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Enregistrement impossible.');
      showMessage(editingId ? `Code ${data.code} mis à jour.` : `Code ${data.code} créé.`);
      closeForm();
      await load();
    } catch (err: any) {
      showMessage(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (promotion: Promotion) => {
    const next = Number(promotion.active) === 1 ? 0 : 1;
    if (next === 0 && !window.confirm(`Désactiver le code ${promotion.code} ? Il ne pourra plus être appliqué.`)) {
      return;
    }
    try {
      const res = await fetch(`/api/promotions/${promotion.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active: next })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Mise à jour impossible.');
      showMessage(next === 1 ? `Code ${promotion.code} réactivé.` : `Code ${promotion.code} désactivé.`);
      await load();
    } catch (err: any) {
      showMessage(err.message, 'error');
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-surface-container p-5 rounded-2xl border border-surface-container-highest/60 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <div className="w-11 h-11 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary shrink-0">
              <BadgePercent className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-black text-on-surface">Promotions & coupons</h2>
              <p className="text-xs text-on-surface-variant font-medium mt-0.5">
                Codes appliqués en caisse et validés en ligne. Chaque utilisation est figée sur la vente et
                la remise est irreversible une fois le ticket émis.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              className="min-h-[40px] px-3 rounded-xl bg-surface-container-high border border-surface-container-highest/60 text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-40"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Actualiser
            </button>
            <button
              type="button"
              onClick={openCreate}
              className="min-h-[40px] px-3 rounded-xl bg-primary-container text-on-primary-container text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" /> Nouveau code
            </button>
          </div>
        </div>
        {message && (
          <p
            role={message.type === 'error' ? 'alert' : 'status'}
            className={`mt-3 rounded-xl border px-3 py-2 text-xs font-bold ${
              message.type === 'error'
                ? 'border-error/40 bg-error-container/20 text-error'
                : 'border-success/40 bg-success/10 text-success'
            }`}
          >
            {message.text}
          </p>
        )}
      </div>

      {formOpen && (
        <form
          onSubmit={save}
          className="bg-surface-container p-5 rounded-2xl border border-primary/30 shadow-sm space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-black text-on-surface">
              {editingId ? 'Modifier le code' : 'Nouveau code promotionnel'}
            </h3>
            <button
              type="button"
              onClick={closeForm}
              aria-label="Fermer le formulaire"
              className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg bg-surface-container-high border border-surface-container-highest/60"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="block text-xs font-bold text-on-surface-variant">
              Code
              <input
                aria-label="Code"
                value={form.code}
                onChange={e => update('code', e.target.value.toUpperCase())}
                placeholder="RENTREE10"
                required
                className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest font-mono uppercase text-on-surface"
              />
            </label>
            <label className="block text-xs font-bold text-on-surface-variant">
              Libellé (optionnel)
              <input
                aria-label="Libellé"
                value={form.name}
                onChange={e => update('name', e.target.value)}
                placeholder="Rentrée scolaire"
                className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest text-on-surface"
              />
            </label>
            <label className="block text-xs font-bold text-on-surface-variant">
              Type
              <select
                aria-label="Type"
                value={form.type}
                onChange={e => update('type', e.target.value as 'PERCENT' | 'FIXED')}
                className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest text-on-surface"
              >
                <option value="PERCENT">Pourcentage</option>
                <option value="FIXED">Montant fixe (DT)</option>
              </select>
            </label>
            <label className="block text-xs font-bold text-on-surface-variant">
              Valeur {form.type === 'PERCENT' ? '(%)' : '(DT)'}
              <input
                aria-label="Valeur"
                value={form.value}
                onChange={e => update('value', e.target.value)}
                inputMode="decimal"
                required
                className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest font-mono text-on-surface"
              />
            </label>
            <label className="block text-xs font-bold text-on-surface-variant">
              Montant minimum (DT)
              <input
                aria-label="Montant minimum"
                value={form.min_subtotal}
                onChange={e => update('min_subtotal', e.target.value)}
                inputMode="decimal"
                className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest font-mono text-on-surface"
              />
            </label>
            <label className="block text-xs font-bold text-on-surface-variant">
              Utilisations maximum
              <input
                aria-label="Utilisations maximum"
                value={form.max_uses}
                onChange={e => update('max_uses', e.target.value)}
                inputMode="numeric"
                placeholder="Illimité"
                className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest font-mono text-on-surface"
              />
            </label>
            <label className="block text-xs font-bold text-on-surface-variant">
              Début (optionnel)
              <input
                type="date"
                aria-label="Date de début"
                value={form.starts_at}
                onChange={e => update('starts_at', e.target.value)}
                className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest text-on-surface"
              />
            </label>
            <label className="block text-xs font-bold text-on-surface-variant">
              Fin (optionnel)
              <input
                type="date"
                aria-label="Date de fin"
                value={form.ends_at}
                onChange={e => update('ends_at', e.target.value)}
                className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest text-on-surface"
              />
            </label>
          </div>
          <label className="flex items-center gap-2 text-xs font-bold text-on-surface-variant">
            <input
              type="checkbox"
              checked={form.active}
              onChange={e => update('active', e.target.checked)}
              className="w-4 h-4"
            />
            Code actif
          </label>
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <button
              type="button"
              onClick={closeForm}
              className="min-h-[44px] px-4 rounded-xl bg-surface-container-high border border-surface-container-highest/60 text-xs font-bold"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] px-4 rounded-xl bg-primary-container text-on-primary-container text-xs font-bold disabled:opacity-40"
            >
              {saving ? 'Enregistrement…' : editingId ? 'Enregistrer' : 'Créer le code'}
            </button>
          </div>
        </form>
      )}

      <div className="bg-surface-container rounded-2xl border border-surface-container-highest/60 shadow-sm overflow-hidden">
        {loading && promotions.length === 0 ? (
          <p className="p-5 text-xs text-on-surface-variant">Chargement…</p>
        ) : promotions.length === 0 ? (
          <p className="p-5 text-xs text-on-surface-variant">Aucun code promotionnel.</p>
        ) : (
          <ul className="divide-y divide-surface-container-highest/40">
            {promotions.map(promotion => (
              <li key={promotion.id} className="flex flex-wrap items-center gap-3 p-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-black text-on-surface">{promotion.code}</span>
                    <span className="rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[10px] font-bold text-primary">
                      {valueLabel(promotion)}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        Number(promotion.active) === 1
                          ? 'bg-success/10 text-success border border-success/30'
                          : 'bg-surface-container-high text-on-surface-variant border border-surface-container-highest/60'
                      }`}
                    >
                      {Number(promotion.active) === 1 ? 'Actif' : 'Inactif'}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-on-surface-variant">
                    {promotion.name || 'Sans libellé'}
                    {Number(promotion.min_subtotal) > 0 && ` · minimum ${formatMoney(promotion.min_subtotal)}`}
                    {promotion.starts_at && ` · dès ${String(promotion.starts_at).slice(0, 10)}`}
                    {promotion.ends_at && ` · jusqu’au ${String(promotion.ends_at).slice(0, 10)}`}
                    {` · ${promotion.used_count}${promotion.max_uses ? `/${promotion.max_uses}` : ''} utilisation(s)`}
                    {` · ${formatMoney(Number(promotion.redeemed_value) || 0)} remisés`}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openEdit(promotion)}
                    aria-label={`Modifier ${promotion.code}`}
                    className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg bg-surface-container-high border border-surface-container-highest/60"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void toggleActive(promotion)}
                    aria-label={`${Number(promotion.active) === 1 ? 'Désactiver' : 'Réactiver'} ${promotion.code}`}
                    className={`min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg border ${
                      Number(promotion.active) === 1
                        ? 'bg-error-container/20 border-error/30 text-error'
                        : 'bg-success/10 border-success/30 text-success'
                    }`}
                  >
                    <Power className="w-3.5 h-3.5" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};

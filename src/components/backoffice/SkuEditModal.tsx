import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Save } from 'lucide-react';
import { Modal } from '../shared/Modal.js';
import { NumericInput } from '../shared/NumericInput.js';
import { useBackButton } from '../../utils/backButton.js';
import { safeImageUrl } from '../../utils/images.js';

export interface EditableSku {
  id: string;
  code: string;
  name: string;
  base_uom: string;
  track_stock: number;
  track_lots?: number;
  track_serials?: number;
  min_stock?: number;
  stock_policy?: string | null;
  allow_decimal_qty?: number | null;
  retail_price: number;
  wholesale_price: number;
  cost_reference: number;
  active: number;
  is_sellable?: number;
  image_url?: string | null;
  warranty_months?: number;
}

interface SkuEditModalProps {
  sku: EditableSku | null;
  onClose: () => void;
  onSaved: (sku: any) => void;
}

const toggleClass = (active: boolean) =>
  `min-h-[44px] px-3 rounded-xl border text-xs font-bold transition-colors ${
    active
      ? 'bg-primary/15 border-primary/50 text-primary'
      : 'bg-surface-container border-surface-container-highest/60 text-on-surface-variant'
  }`;

/**
 * Focused SKU editor for the fields the catalogue list cannot change inline.
 * Tracking flags are coupled to stock tracking: a service or non-stock SKU
 * cannot require a lot or a serial.
 */
export const SkuEditModal: React.FC<SkuEditModalProps> = ({ sku, onClose, onSaved }) => {
  const isOpen = Boolean(sku);
  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  const [name, setName] = useState('');
  const [retailPrice, setRetailPrice] = useState(0);
  const [wholesalePrice, setWholesalePrice] = useState(0);
  const [costReference, setCostReference] = useState(0);
  const [minStock, setMinStock] = useState(0);
  const [stockPolicy, setStockPolicy] = useState<'ALLOW_NEGATIVE' | 'BLOCK'>('ALLOW_NEGATIVE');
  const [allowDecimalQty, setAllowDecimalQty] = useState<'auto' | 'allow' | 'deny'>('auto');
  const [trackStock, setTrackStock] = useState(true);
  const [trackLots, setTrackLots] = useState(false);
  const [trackSerials, setTrackSerials] = useState(false);
  const [sellable, setSellable] = useState(true);
  const [active, setActive] = useState(true);
  const [imageUrl, setImageUrl] = useState('');
  const [warrantyMonths, setWarrantyMonths] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!sku) return;
    setName(sku.name);
    setRetailPrice(Number(sku.retail_price) || 0);
    setWholesalePrice(Number(sku.wholesale_price) || 0);
    setCostReference(Number(sku.cost_reference) || 0);
    setMinStock(Number(sku.min_stock) || 0);
    setStockPolicy(sku.stock_policy === 'BLOCK' ? 'BLOCK' : 'ALLOW_NEGATIVE');
    setAllowDecimalQty(sku.allow_decimal_qty === 1 ? 'allow' : sku.allow_decimal_qty === 0 ? 'deny' : 'auto');
    setTrackStock(Number(sku.track_stock) === 1);
    setTrackLots(Number(sku.track_lots) === 1);
    setTrackSerials(Number(sku.track_serials) === 1);
    setSellable(Number(sku.is_sellable) !== 0);
    setActive(Number(sku.active) !== 0);
    setImageUrl(sku.image_url || '');
    setWarrantyMonths(Number(sku.warranty_months) || 0);
    setSaving(false);
    setError(null);
  }, [sku?.id]);

  if (!sku) return null;

  const handleTrackStock = () => {
    const next = !trackStock;
    setTrackStock(next);
    if (!next) {
      setTrackLots(false);
      setTrackSerials(false);
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!String(name).trim()) {
      setError('Le nom du SKU est obligatoire.');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/catalog-v2/skus/${encodeURIComponent(sku.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: String(name).trim(),
          retail_price: Number(retailPrice) || 0,
          wholesale_price: Number(wholesalePrice) || 0,
          cost_reference: Number(costReference) || 0,
          min_stock: Number(minStock) || 0,
          stock_policy: stockPolicy,
          allow_decimal_qty: allowDecimalQty === 'allow' ? 1 : allowDecimalQty === 'deny' ? 0 : null,
          track_stock: trackStock ? 1 : 0,
          track_lots: trackStock && trackLots ? 1 : 0,
          track_serials: trackStock && trackSerials ? 1 : 0,
          is_sellable: sellable ? 1 : 0,
          active: active ? 1 : 0,
          image_url: imageUrl.trim() ? imageUrl.trim() : null,
          warranty_months: Number(warrantyMonths) || 0
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Échec de l’enregistrement du SKU.');
      onSaved(data);
    } catch (err: any) {
      setError(err?.message || 'Échec de l’enregistrement du SKU.');
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`Modifier ${sku.code}`}
      size="md"
      mobileSheet
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 rounded-xl bg-surface-container border border-surface-container-highest/60 text-xs font-bold"
          >
            Annuler
          </button>
          <button
            type="submit"
            form="sku-edit-form"
            disabled={saving}
            className="min-h-[48px] px-4 rounded-xl bg-primary-container text-on-primary-container text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-40"
          >
            <Save className="w-4 h-4" />
            {saving ? 'Enregistrement…' : 'Enregistrer'}
          </button>
        </div>
      }
    >
      <form id="sku-edit-form" onSubmit={handleSubmit} className="space-y-4 text-xs">
        <div className="rounded-xl bg-surface-container-high/60 border border-surface-container-highest/60 p-3">
          <p className="font-mono text-[11px] text-on-surface-variant">
            {sku.code} · {sku.base_uom}
          </p>
          <label className="mt-2 block font-bold text-on-surface">
            Nom du SKU
            <input
              type="text"
              required
              value={name}
              onChange={event => setName(event.target.value)}
              className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest text-xs text-on-surface"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="block font-bold text-on-surface">
            Prix détail (DT)
            <NumericInput
              min={0}
              step="0.001"
              value={retailPrice}
              onValueChange={setRetailPrice}
              className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest text-right font-mono text-xs"
            />
          </label>
          <label className="block font-bold text-on-surface">
            Prix gros (DT)
            <NumericInput
              min={0}
              step="0.001"
              value={wholesalePrice}
              onValueChange={setWholesalePrice}
              className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest text-right font-mono text-xs"
            />
          </label>
          <label className="block font-bold text-on-surface">
            Coût référence (DT)
            <NumericInput
              min={0}
              step="0.001"
              value={costReference}
              onValueChange={setCostReference}
              className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest text-right font-mono text-xs"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="block font-bold text-on-surface">
            Stock minimum
            <NumericInput
              min={0}
              step="any"
              value={minStock}
              onValueChange={setMinStock}
              className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest text-right font-mono text-xs"
            />
          </label>
          <label className="block font-bold text-on-surface">
            Politique de stock
            <select
              value={stockPolicy}
              onChange={event => setStockPolicy(event.target.value === 'BLOCK' ? 'BLOCK' : 'ALLOW_NEGATIVE')}
              className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest text-xs text-on-surface"
            >
              <option value="ALLOW_NEGATIVE">Autoriser le stock négatif</option>
              <option value="BLOCK">Bloquer la vente sans stock</option>
            </select>
          </label>
          <label className="block font-bold text-on-surface">
            Quantités fractionnaires
            <select
              aria-label="Quantités fractionnaires"
              value={allowDecimalQty}
              onChange={event => setAllowDecimalQty(event.target.value === 'allow' ? 'allow' : event.target.value === 'deny' ? 'deny' : 'auto')}
              className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest text-xs text-on-surface"
            >
              <option value="auto">Auto (selon l’unité : poids/volume/longueur oui, pièces non)</option>
              <option value="allow">Autoriser les fractions</option>
              <option value="deny">Interdire les fractions</option>
            </select>
          </label>
          <label className={`block font-bold ${trackSerials ? 'text-on-surface' : 'text-on-surface-variant/60'}`}>
            Garantie (mois)
            <NumericInput
              min={0}
              step="1"
              aria-label="Garantie en mois"
              value={warrantyMonths}
              onValueChange={setWarrantyMonths}
              disabled={!trackSerials}
              className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest text-right font-mono text-xs disabled:opacity-40"
            />
            <span className="mt-0.5 block text-[10px] font-normal text-on-surface-variant">
              Appliquée à la vente d’une série (0 = aucune).
            </span>
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-[1fr_72px] gap-3 items-end">
          <label className="block font-bold text-on-surface">
            Image du SKU (URL https ou /chemin)
            <input
              type="text"
              inputMode="url"
              value={imageUrl}
              onChange={event => setImageUrl(event.target.value)}
              placeholder="https://… ou /uploads/article.jpg"
              className="mt-1 w-full min-h-[44px] px-3 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest text-xs font-mono text-on-surface"
            />
          </label>
          <div className="h-[44px] w-[72px] rounded-xl border border-surface-container-highest/60 bg-surface-container-high overflow-hidden flex items-center justify-center">
            {safeImageUrl(imageUrl) ? (
              <img
                src={safeImageUrl(imageUrl) as string}
                alt=""
                className="h-full w-full object-cover"
                referrerPolicy="no-referrer"
                onError={event => { event.currentTarget.style.display = 'none'; }}
              />
            ) : (
              <span className="text-[9px] text-on-surface-variant text-center px-1">Aperçu</span>
            )}
          </div>
        </div>

        <fieldset className="space-y-2">
          <legend className="font-bold text-on-surface">Suivi et disponibilité</legend>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" aria-pressed={trackStock} onClick={handleTrackStock} className={toggleClass(trackStock)}>
              Suivre le stock
            </button>
            <button type="button" aria-pressed={sellable} onClick={() => setSellable(value => !value)} className={toggleClass(sellable)}>
              Vendable en caisse
            </button>
            <button
              type="button"
              aria-pressed={trackLots}
              disabled={!trackStock}
              onClick={() => setTrackLots(value => !value)}
              className={`${toggleClass(trackLots)} disabled:opacity-40`}
            >
              Suivre les lots
            </button>
            <button
              type="button"
              aria-pressed={trackSerials}
              disabled={!trackStock}
              onClick={() => setTrackSerials(value => !value)}
              className={`${toggleClass(trackSerials)} disabled:opacity-40`}
            >
              Suivre les séries / IMEI
            </button>
            <button type="button" aria-pressed={active} onClick={() => setActive(value => !value)} className={toggleClass(active)}>
              SKU actif
            </button>
          </div>
          <p className="text-[11px] text-on-surface-variant">
            Un SKU qui suit les lots exige un lot à la réception et à la vente. Un SKU sérialisé se
            vend à l’unité, une série par ligne.
          </p>
        </fieldset>

        {error && (
          <p role="alert" className="flex items-center gap-2 rounded-xl border border-error/30 bg-error-container/30 p-3 font-bold text-error">
            <AlertCircle className="w-4 h-4" /> {error}
          </p>
        )}
        {!saving && !error && (
          <p className="flex items-center gap-1.5 text-[11px] text-on-surface-variant">
            <CheckCircle2 className="w-3.5 h-3.5 text-success" />
            Les prix restent TTC ; le coût de référence sert aux achats et à la marge.
          </p>
        )}
      </form>
    </Modal>
  );
};

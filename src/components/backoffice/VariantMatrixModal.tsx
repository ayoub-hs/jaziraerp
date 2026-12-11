import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Grid3x3, Save } from 'lucide-react';
import { Modal } from '../shared/Modal.js';
import { formatMoney } from '../../utils/formatters.js';
import { useBackButton } from '../../utils/backButton.js';

interface MatrixOptionValue {
  id: string;
  code: string;
  value: string;
}

interface MatrixOption {
  code: string;
  name: string;
  values: MatrixOptionValue[];
}

interface MatrixSku {
  id: string;
  code: string;
  name: string;
  variant_label: string | null;
  retail_price: number;
  wholesale_price: number;
  stock_quantity: number;
  active: number;
  option_values?: Array<{ option_code: string; value_code: string; value_label: string }>;
  barcodes?: Array<{ barcode: string; is_primary?: number }>;
  image_url?: string | null;
}

interface MatrixProduct {
  id: string;
  name: string;
  item_type: string;
  options?: MatrixOption[];
  skus: MatrixSku[];
}

interface VariantMatrixModalProps {
  productId: string | null;
  productName?: string;
  onClose: () => void;
  onSaved: () => void;
}

const pairKey = (rowCode: string, colCode: string) => `${rowCode}|${colCode}`;

interface VariantEditState {
  retail: string;
  wholesale: string;
  barcode: string;
  image: string;
}

const VariantPriceFields: React.FC<{
  sku: MatrixSku;
  edit: VariantEditState;
  onChange: (patch: Partial<VariantEditState>) => void;
}> = ({ sku, edit, onChange }) => (
  <div className="grid grid-cols-2 gap-1">
    <input
      type="number"
      min={0}
      step="0.001"
      aria-label={`Prix détail ${sku.code}`}
      value={edit.retail}
      onChange={event => onChange({ retail: event.target.value })}
      className="w-24 min-h-[34px] px-1.5 rounded-lg border border-surface-container-highest/60 bg-surface-container text-right font-mono text-[11px] text-on-surface"
    />
    <input
      type="number"
      min={0}
      step="0.001"
      aria-label={`Prix gros ${sku.code}`}
      value={edit.wholesale}
      onChange={event => onChange({ wholesale: event.target.value })}
      className="w-24 min-h-[34px] px-1.5 rounded-lg border border-surface-container-highest/60 bg-surface-container text-right font-mono text-[11px] text-on-surface"
    />
    <input
      type="text"
      aria-label={`Code-barres ${sku.code}`}
      value={edit.barcode}
      onChange={event => onChange({ barcode: event.target.value })}
      placeholder="Code-barres"
      className="w-24 min-h-[34px] px-1.5 rounded-lg border border-surface-container-highest/60 bg-surface-container text-center font-mono text-[10px] text-on-surface"
    />
    <input
      type="text"
      aria-label={`Image ${sku.code}`}
      value={edit.image}
      onChange={event => onChange({ image: event.target.value })}
      placeholder="Image https ou /…"
      className="w-24 min-h-[34px] px-1.5 rounded-lg border border-surface-container-highest/60 bg-surface-container text-center font-mono text-[10px] text-on-surface"
    />
    <p className={`col-span-2 text-[10px] text-center ${sku.stock_quantity > 0 ? 'text-on-surface-variant' : 'text-error'}`}>
      {sku.stock_quantity} en stock · {formatMoney(sku.retail_price)}
    </p>
  </div>
);

/** 2-option price matrix (retail/wholesale) with one atomic, historic save. */
export const VariantMatrixModal: React.FC<VariantMatrixModalProps> = ({
  productId,
  productName,
  onClose,
  onSaved
}) => {
  useBackButton(() => {
    onClose();
    return true;
  }, Boolean(productId));

  const [product, setProduct] = useState<MatrixProduct | null>(null);
  const [edits, setEdits] = useState<Record<string, { retail: string; wholesale: string; barcode: string; image: string }>>({});
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [savingLabels, setSavingLabels] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!productId) {
      setProduct(null);
      setEdits({});
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setNotice(null);
    fetch(`/api/catalog-v2/products/${encodeURIComponent(productId)}`)
      .then(async res => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Produit introuvable.');
        return data;
      })
      .then(data => {
        if (cancelled) return;
        setProduct(data);
        setLabels(Object.fromEntries(
          (data.options || []).flatMap((option: MatrixOption) =>
            (option.values || []).map(value => [value.id, value.value])
          )
        ));
        setEdits(Object.fromEntries(
          (data.skus || []).map((sku: MatrixSku) => [
            sku.id,
            {
              retail: String(sku.retail_price ?? 0),
              wholesale: String(sku.wholesale_price ?? 0),
              barcode: String((sku.barcodes || []).find(barcode => Number(barcode.is_primary) === 1)?.barcode
                || (sku.barcodes || [])[0]?.barcode
                || ''),
              image: sku.image_url || ''
            }
          ])
        ));
      })
      .catch(err => {
        if (!cancelled) setError(err?.message || 'Produit introuvable.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [productId]);

  const options = product?.options || [];
  const rowOption = options[0];
  const colOption = options[1];

  const skuByPair = useMemo(() => {
    const map = new Map<string, MatrixSku>();
    for (const sku of product?.skus || []) {
      const values = new Map((sku.option_values || []).map(value => [value.option_code, value.value_code]));
      const row = values.get(rowOption?.code || '');
      const col = values.get(colOption?.code || '');
      if (row && col) map.set(pairKey(row, col), sku);
    }
    return map;
  }, [product, rowOption?.code, colOption?.code]);

  const handleRenameValues = async () => {
    if (!product) return;
    const updates = (product.options || []).flatMap(option =>
      (option.values || [])
        .filter(value => String(labels[value.id] ?? value.value).trim() !== value.value)
        .map(value => ({ value_id: value.id, value: String(labels[value.id] ?? value.value).trim() }))
    );
    if (updates.length === 0) {
      setError('Aucun libellé modifié.');
      return;
    }
    setSavingLabels(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/catalog-v2/products/${encodeURIComponent(product.id)}/options/values`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ values: updates })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Renommage impossible.');
      setProduct(prev => prev ? {
        ...prev,
        options: (prev.options || []).map(option => ({
          ...option,
          values: (option.values || []).map(value => ({
            ...value,
            value: labels[value.id] !== undefined ? labels[value.id] : value.value
          }))
        }))
      } : prev);
      setNotice(`${data.count} libellé(s) mis à jour.`);
      onSaved();
    } catch (err: any) {
      setError(err?.message || 'Renommage impossible.');
    } finally {
      setSavingLabels(false);
    }
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!product) return;
    const updates: Array<Record<string, unknown>> = [];
    for (const sku of product.skus) {
      const edit = edits[sku.id];
      if (!edit) continue;
      const retail = Number(edit.retail);
      const wholesale = Number(edit.wholesale);
      if (!Number.isFinite(retail) || retail < 0 || !Number.isFinite(wholesale) || wholesale < 0) {
        setError(`Prix invalide pour ${sku.code}.`);
        return;
      }
      const changed: Record<string, unknown> = {};
      if (retail !== sku.retail_price) changed.retail_price = retail;
      if (wholesale !== sku.wholesale_price) changed.wholesale_price = wholesale;
      const barcode = edit.barcode.trim();
      const originalBarcode = String((sku.barcodes || []).find(row => Number(row.is_primary) === 1)?.barcode
        || (sku.barcodes || [])[0]?.barcode
        || '');
      if (barcode && barcode !== originalBarcode) changed.barcode = barcode;
      const image = edit.image.trim();
      if (image !== String(sku.image_url || '').trim()) changed.image_url = image || null;
      if (Object.keys(changed).length > 0) {
        updates.push({ sku_id: sku.id, ...changed });
      }
    }
    if (updates.length === 0) {
      setError('Aucune modification de prix, code-barres ou image.');
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/catalog-v2/products/${encodeURIComponent(product.id)}/variant-matrix`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Enregistrement de la matrice impossible.');
      setNotice(`${data.count} SKU mis à jour.`);
      onSaved();
      setTimeout(onClose, 500);
    } catch (err: any) {
      setError(err?.message || 'Enregistrement de la matrice impossible.');
    } finally {
      setSaving(false);
    }
  };

  if (!productId) return null;

  return (
    <Modal
      isOpen={Boolean(productId)}
      onClose={onClose}
      title={`Matrice — ${productName || product?.name || ''}`}
      size="lg"
      mobileSheet
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 rounded-xl bg-surface-container border border-surface-container-highest/60 text-xs font-bold"
          >
            Fermer
          </button>
          <button
            type="submit"
            form="variant-matrix-form"
            disabled={saving || options.length < 1}
            className="min-h-[48px] px-4 rounded-xl bg-primary-container text-on-primary-container text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-40"
          >
            <Save className="w-4 h-4" />
            {saving ? 'Enregistrement…' : 'Enregistrer les prix'}
          </button>
        </div>
      }
    >
      <form id="variant-matrix-form" onSubmit={handleSave} className="space-y-3 text-xs">
        {error && (
          <p role="alert" className="flex items-center gap-2 rounded-xl border border-error/30 bg-error-container/30 p-3 font-bold text-error">
            <AlertCircle className="w-4 h-4" /> {error}
          </p>
        )}
        {notice && (
          <p role="status" className="flex items-center gap-2 rounded-xl border border-success/30 bg-success/10 p-3 font-bold text-success">
            <CheckCircle2 className="w-4 h-4" /> {notice}
          </p>
        )}
        {loading && !product && (
          <p className="p-8 text-center text-on-surface-variant">Chargement de la matrice…</p>
        )}

        {product && options.length === 0 && (
          <p className="rounded-xl border border-warning/30 bg-warning/10 p-3 font-bold text-warning">
            La matrice exige au moins une option sur le produit variable.
          </p>
        )}

        {product && options.length === 2 && rowOption && colOption && (
          <>
            <details className="rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest">
              <summary className="cursor-pointer px-3 py-2 font-bold text-on-surface-variant text-[11px] uppercase tracking-wider">
                Renommer les valeurs d’options
              </summary>
              <div className="px-3 pb-3 space-y-2">
                {options.map(option => (
                  <div key={option.code}>
                    <p className="mb-1 font-bold text-on-surface">{option.name}</p>
                    <div className="flex flex-wrap gap-2">
                      {option.values.map(value => (
                        <label key={value.id} className="block">
                          <span className="text-[10px] text-on-surface-variant font-mono">{value.code}</span>
                          <input
                            type="text"
                            aria-label={`Libellé ${option.name} ${value.code}`}
                            value={labels[value.id] ?? value.value}
                            onChange={event => setLabels(prev => ({ ...prev, [value.id]: event.target.value }))}
                            className="mt-0.5 w-32 min-h-[34px] px-2 rounded-lg border border-surface-container-highest/60 bg-surface-container text-xs text-on-surface"
                          />
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => void handleRenameValues()}
                    disabled={savingLabels}
                    className="min-h-[36px] px-3 rounded-lg bg-surface-container-high border border-surface-container-highest/60 font-bold disabled:opacity-40"
                  >
                    {savingLabels ? 'Renommage…' : 'Enregistrer les libellés'}
                  </button>
                </div>
              </div>
            </details>

            <div className="flex items-center gap-1.5 text-on-surface-variant">
              <Grid3x3 className="w-3.5 h-3.5" />
              <span>
                Lignes : <span className="font-bold text-on-surface">{rowOption.name}</span> · Colonnes :{' '}
                <span className="font-bold text-on-surface">{colOption.name}</span> · prix détail / gros (DT)
              </span>
            </div>
            <div className="overflow-x-auto rounded-xl border border-surface-container-highest/60">
              <table className="w-full text-left text-xs min-w-[560px]">
                <thead className="bg-surface-container-high text-on-surface-variant uppercase text-[10px]">
                  <tr>
                    <th className="p-2 sticky left-0 bg-surface-container-high z-10">{rowOption.name}</th>
                    {colOption.values.map(col => (
                      <th key={col.code} className="p-2 text-center">{col.value}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-container-highest/40">
                  {rowOption.values.map(row => (
                    <tr key={row.code}>
                      <th className="p-2 sticky left-0 bg-surface-container text-on-surface font-bold">
                        {row.value}
                      </th>
                      {colOption.values.map(col => {
                        const sku = skuByPair.get(pairKey(row.code, col.code));
                        if (!sku) {
                          return (
                            <td key={col.code} className="p-2 text-center text-on-surface-variant">
                              —
                            </td>
                          );
                        }
                        const edit = edits[sku.id] || { retail: '', wholesale: '', barcode: '', image: '' };
                        return (
                          <td key={col.code} className="p-2 align-top">
                            <VariantPriceFields
                              sku={sku}
                              edit={edit}
                              onChange={patch => setEdits(prev => ({
                                ...prev,
                                [sku.id]: { ...edit, ...patch }
                              }))}
                            />
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-[11px] text-on-surface-variant">
              Chaque enregistrement crée un lot de prix avec historique et reste annulable comme les
              modifications groupées. Les codes-barres et le stock restent gérés par SKU.
            </p>
          </>
        )}
        {product && options.length >= 1 && options.length !== 2 && (
          <>
            <p className="flex items-center gap-1.5 text-on-surface-variant">
              <Grid3x3 className="w-3.5 h-3.5" />
              {product.skus.length} variante(s) · {options.length} options · prix détail / gros / code-barres / image
            </p>
            <div className="overflow-x-auto rounded-xl border border-surface-container-highest/60 max-h-[55vh] overflow-y-auto">
              <table className="w-full text-left text-xs min-w-[620px]">
                <thead className="sticky top-0 bg-surface-container-high text-on-surface-variant uppercase text-[10px]">
                  <tr>
                    <th className="p-2">Variante</th>
                    <th className="p-2">Prix, code-barres et image</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-container-highest/40">
                  {product.skus.map(sku => {
                    const edit = edits[sku.id] || { retail: '', wholesale: '', barcode: '', image: '' };
                    return (
                      <tr key={sku.id}>
                        <td className="p-2 align-top">
                          <p className="font-bold text-on-surface">{sku.variant_label || sku.name}</p>
                          <p className="font-mono text-[10px] text-on-surface-variant">{sku.code}</p>
                        </td>
                        <td className="p-2">
                          <VariantPriceFields
                            sku={sku}
                            edit={edit}
                            onChange={patch => setEdits(prev => ({
                              ...prev,
                              [sku.id]: { ...edit, ...patch }
                            }))}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="text-[11px] text-on-surface-variant">
              Chaque enregistrement crée un lot de prix avec historique et reste annulable comme les
              modifications groupées.
            </p>
          </>
        )}

      </form>
    </Modal>
  );
};

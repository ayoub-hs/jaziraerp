import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Factory, Package, Plus, Trash2 } from 'lucide-react';
import { SkuSearchSelect } from '../SkuSearchSelect.js';

interface Bom {
  id: string;
  output_sku_id: string;
  output_qty: number;
  version: number;
  active: number;
  output_sku_code?: string;
  output_sku_name?: string;
  output_variant_label?: string | null;
}

interface Batch {
  id: string;
  bom_id: string;
  output_sku_id: string;
  qty_planned: number;
  qty_produced: number;
  status: string;
  output_sku_code?: string;
  output_sku_name?: string;
  output_variant_label?: string | null;
  bom_version?: number;
  output_base_uom?: string;
  created_at: string;
}

interface LineForm {
  component_sku_id: string;
  qty_base: string;
}

interface StockLocation {
  id: string;
  name: string;
}

export const ProductionV2Tab: React.FC<{ isAdmin: boolean }> = ({ isAdmin }) => {
  const [boms, setBoms] = useState<Bom[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [outputSkuId, setOutputSkuId] = useState('');
  const [outputQty, setOutputQty] = useState('1');
  const [lines, setLines] = useState<LineForm[]>([{ component_sku_id: '', qty_base: '1' }]);
  const [selectedBom, setSelectedBom] = useState('');
  const [planned, setPlanned] = useState('1');
  const [locations, setLocations] = useState<StockLocation[]>([]);
  const [productionLocationId, setProductionLocationId] = useState('loc-main');
  const [saving, setSaving] = useState(false);

  const loadAll = useCallback(async () => {
    setError(null);
    try {
      const [bomsRes, batchesRes, locationsRes] = await Promise.all([
        fetch('/api/production/boms'),
        fetch('/api/production/batches'),
        fetch('/api/inventory/locations').catch(() => null)
      ]);
      setBoms(bomsRes.ok ? await bomsRes.json() : []);
      setBatches(batchesRes.ok ? await batchesRes.json() : []);
      if (locationsRes?.ok) {
        const rows = await locationsRes.json().catch(() => []);
        setLocations(Array.isArray(rows) ? rows : []);
      }
    } catch (err: any) {
      setError(err.message || 'Impossible de charger la production.');
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const createBom = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!outputSkuId) {
      setError('Sélectionnez le SKU de sortie.');
      return;
    }
    const payloadLines = lines
      .filter(line => line.component_sku_id && Number(line.qty_base) > 0)
      .map(line => ({ component_sku_id: line.component_sku_id, qty_base: Number(line.qty_base) }));
    if (payloadLines.length === 0) {
      setError('Ajoutez au moins un composant avec une quantité positive.');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/production/boms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          output_sku_id: outputSkuId,
          output_qty: Number(outputQty) || 1,
          lines: payloadLines
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Création de nomenclature impossible.');
      setLines([{ component_sku_id: '', qty_base: '1' }]);
      setOutputSkuId('');
      await loadAll();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const produce = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!selectedBom) {
      setError('Sélectionnez une nomenclature.');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/production/batches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bom_id: selectedBom, qty_planned: Number(planned) || 1, location_id: productionLocationId })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Production impossible.');
      setSelectedBom('');
      await loadAll();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wider text-on-surface-variant">Production v2</div>
          <h1 className="font-headline text-2xl font-bold text-on-surface">Nomenclatures & ordres de production</h1>
          <p className="text-xs text-on-surface-variant mt-1">
            Un BOM versionné par SKU de sortie. La production consomme les composants au coût moyen et crédite le stock de sortie.
          </p>
        </div>
        <button type="button" onClick={() => void loadAll()} className="min-h-[40px] px-3 rounded-xl bg-surface-container-high text-on-surface text-xs font-bold">
          Rafraîchir
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-error-container/20 border border-error/30 text-error text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4" /> {error}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <form onSubmit={createBom} className="rounded-xl bg-surface-container border border-surface-container-highest/60 p-4 space-y-3 text-xs">
          <h2 className="font-headline text-lg font-bold text-on-surface flex items-center gap-2">
            <Plus className="w-4 h-4" /> Nouvelle nomenclature
          </h2>
          <label className="block space-y-1">
            <span className="font-bold">SKU de sortie</span>
            <SkuSearchSelect
              value={outputSkuId}
              ariaLabel="SKU de sortie"
              placeholder="Rechercher le SKU de sortie…"
              onChange={sku => setOutputSkuId(sku?.id || '')}
              filter={sku => sku.stock_role !== 'RAW_MATERIAL'}
            />
          </label>
          <label className="block space-y-1">
            <span className="font-bold">Quantité produite par nomenclature</span>
            <input value={outputQty} onChange={e => setOutputQty(e.target.value)} type="number" min="0.001" step="0.001" className="w-full px-3 py-2 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60" />
          </label>
          <div className="space-y-2">
            <span className="font-bold">Composants</span>
            {lines.map((line, index) => (
              <div key={index} className="flex gap-2">
                <SkuSearchSelect
                  value={line.component_sku_id}
                  ariaLabel={`Composant ${index + 1}`}
                  placeholder="Rechercher un composant…"
                  className="flex-1"
                  onChange={sku => setLines(prev => prev.map((item, i) => i === index ? { ...item, component_sku_id: sku?.id || '' } : item))}
                  filter={sku => sku.id !== outputSkuId}
                />
                <input
                  value={line.qty_base}
                  onChange={e => setLines(prev => prev.map((item, i) => i === index ? { ...item, qty_base: e.target.value } : item))}
                  type="number" min="0.001" step="0.001"
                  className="w-24 px-2 py-2 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60"
                />
                <button type="button" onClick={() => setLines(prev => prev.filter((_, i) => i !== index))} className="p-2 rounded-xl bg-surface-container-high text-on-surface-variant" title="Retirer">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
            <button type="button" onClick={() => setLines(prev => [...prev, { component_sku_id: '', qty_base: '1' }])} className="px-3 py-2 rounded-xl bg-surface-container-high text-on-surface font-bold">
              + Composant
            </button>
          </div>
          <button type="submit" disabled={!isAdmin || saving} className="min-h-[40px] px-4 rounded-xl bg-primary-container text-on-primary-container font-bold disabled:opacity-50">
            Créer la nomenclature
          </button>
        </form>

        <form onSubmit={produce} className="rounded-xl bg-surface-container border border-surface-container-highest/60 p-4 space-y-3 text-xs h-fit">
          <h2 className="font-headline text-lg font-bold text-on-surface flex items-center gap-2">
            <Factory className="w-4 h-4" /> Lancer une production
          </h2>
          <label className="block space-y-1">
            <span className="font-bold">Nomenclature</span>
            <select value={selectedBom} onChange={e => setSelectedBom(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60">
              <option value="">— Sélectionner —</option>
              {boms.map(bom => (
                <option key={bom.id} value={bom.id}>
                  {bom.output_sku_name}{bom.output_variant_label ? ` · ${bom.output_variant_label}` : ''} — v{bom.version}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="font-bold">Emplacement de production</span>
            <select
              aria-label="Emplacement de production"
              value={productionLocationId}
              onChange={e => setProductionLocationId(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60"
            >
              {locations.some(location => location.id === 'loc-main') ? null : (
                <option value="loc-main">Magasin principal</option>
              )}
              {locations.map(location => (
                <option key={location.id} value={location.id}>{location.name}</option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="font-bold">Quantité à produire</span>
            <input value={planned} onChange={e => setPlanned(e.target.value)} type="number" min="0.001" step="0.001" className="w-full px-3 py-2 rounded-xl bg-surface-container-lowest border border-surface-container-highest/60" />
          </label>
          <button type="submit" disabled={!isAdmin || saving} className="min-h-[40px] px-4 rounded-xl bg-primary-container text-on-primary-container font-bold disabled:opacity-50">
            Produire
          </button>
        </form>
      </div>

      <div className="rounded-xl bg-surface-container border border-surface-container-highest/60 overflow-hidden">
        <div className="p-3 font-headline text-lg font-bold border-b border-surface-container-highest/60 flex items-center gap-2">
          <Package className="w-4 h-4" /> Historique des productions
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs min-w-[760px]">
            <thead className="bg-surface-container-high text-on-surface-variant uppercase tracking-wider text-[11px]">
              <tr>
                <th className="p-3">Date</th>
                <th className="p-3">SKU sortie</th>
                <th className="p-3">BOM</th>
                <th className="p-3 text-right">Prévu</th>
                <th className="p-3 text-right">Produit</th>
                <th className="p-3">Statut</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-container-highest/40">
              {batches.map(batch => (
                <tr key={batch.id}>
                  <td className="p-3 text-on-surface-variant">{new Date(batch.created_at).toLocaleString('fr-FR')}</td>
                  <td className="p-3 font-semibold text-on-surface">
                    {batch.output_sku_name} {batch.output_variant_label ? `· ${batch.output_variant_label}` : ''}
                    <div className="font-mono text-[11px] text-on-surface-variant">{batch.output_sku_code}</div>
                  </td>
                  <td className="p-3 text-on-surface-variant">v{batch.bom_version}</td>
                  <td className="p-3 text-right font-mono">{batch.qty_planned} {batch.output_base_uom}</td>
                  <td className="p-3 text-right font-mono">{batch.qty_produced} {batch.output_base_uom}</td>
                  <td className="p-3 text-on-surface-variant">{batch.status}</td>
                </tr>
              ))}
              {batches.length === 0 && (
                <tr><td colSpan={6} className="p-8 text-center text-on-surface-variant">Aucune production enregistrée.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

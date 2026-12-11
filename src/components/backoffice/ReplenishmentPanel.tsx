import React, { useEffect, useState } from 'react';
import { AlertCircle, Download, PackageSearch, RefreshCw } from 'lucide-react';
import { formatDate, formatMoney } from '../../utils/formatters.js';
import { exportToCsv } from '../../utils/csv.js';

interface ReplenishmentRow {
  sku_id: string;
  sku_code: string;
  sku_name: string;
  variant_label: string | null;
  product_name: string;
  stock_qty: number;
  invoice_qty: number;
  libre_qty: number;
  min_stock: number;
  sold_qty: number;
  daily_velocity: number;
  days_of_cover: number | null;
  suggested_qty: number;
  cost_reference: number;
  suggested_value: number;
  last_purchase_date: string | null;
  supplier_name: string | null;
}

interface ReplenishmentSupplier {
  supplier_name: string;
  sku_count: number;
  suggested_qty: number;
  suggested_value: number;
  skus: Array<{
    sku_id: string;
    sku_code: string;
    product_name: string;
    variant_label: string | null;
    stock_qty: number;
    suggested_qty: number;
    suggested_value: number;
    last_purchase_date: string | null;
  }>;
}

interface ReplenishmentData {
  from: string;
  to: string;
  days: number;
  coverage_days: number;
  summary: {
    count: number;
    stockouts: number;
    suggested_qty: number;
    suggested_value: number;
  };
  suppliers?: ReplenishmentSupplier[];
  rows: ReplenishmentRow[];
}

/** Low-stock replenishment suggestions from sales velocity. Read-only. */
export const ReplenishmentPanel: React.FC = () => {
  const [days, setDays] = useState(30);
  const [coverage, setCoverage] = useState(15);
  const [data, setData] = useState<ReplenishmentData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        days: String(days),
        coverage_days: String(coverage)
      });
      const res = await fetch(`/api/reports/replenishment?${params.toString()}`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `Erreur rapport (${res.status}).`);
      setData(body);
    } catch (err: any) {
      setError(err?.message || 'Erreur lors du chargement du réapprovisionnement.');
      setData(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [days, coverage]);

  const handleExport = () => {
    if (!data) return;
    exportToCsv(
      `reapprovisionnement-${data.to}`,
      ['Produit', 'SKU', 'Stock', 'Stock facturé', 'Stock libre', 'Minimum', 'Vendu', 'Vitesse/j', 'Couverture', 'Suggestion', 'Valeur', 'Fournisseur', 'Dernier achat'],
      data.rows.map(row => [
        row.product_name,
        row.sku_code,
        row.stock_qty,
        row.invoice_qty,
        row.libre_qty,
        row.min_stock,
        row.sold_qty,
        row.daily_velocity,
        row.days_of_cover ?? '',
        row.suggested_qty,
        row.suggested_value,
        row.supplier_name || '',
        row.last_purchase_date || ''
      ])
    );
  };

  const handleExportSuppliers = () => {
    if (!data?.suppliers?.length) return;
    exportToCsv(
      `proposition-fournisseurs-${data.to}`,
      ['Fournisseur', 'SKU', 'Produit', 'Variante', 'Stock', 'Suggestion', 'Valeur', 'Dernier achat'],
      data.suppliers.flatMap(group => group.skus.map(sku => [
        group.supplier_name,
        sku.sku_code,
        sku.product_name,
        sku.variant_label || '',
        sku.stock_qty,
        sku.suggested_qty,
        sku.suggested_value,
        sku.last_purchase_date || ''
      ]))
    );
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-surface-container border border-surface-container-highest/60 p-3.5 flex flex-wrap items-end justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-end gap-3">
          <label className="font-bold text-on-surface-variant">
            Ventes des
            <select
              aria-label="Période d'analyse"
              value={days}
              onChange={event => setDays(Number(event.target.value))}
              className="ml-2 min-h-[40px] px-2 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest text-xs text-on-surface"
            >
              <option value={7}>7 derniers jours</option>
              <option value={30}>30 derniers jours</option>
              <option value={90}>90 derniers jours</option>
            </select>
          </label>
          <label className="font-bold text-on-surface-variant">
            Couverture
            <input
              type="number"
              min={1}
              max={90}
              step={1}
              aria-label="Jours de couverture"
              value={coverage}
              onChange={event => setCoverage(Number(event.target.value) || 1)}
              className="ml-2 w-20 min-h-[40px] px-2 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest text-right font-mono text-xs text-on-surface"
            />
            <span className="ml-1 font-normal">jours</span>
          </label>
          <button
            type="button"
            onClick={() => void load()}
            className="min-h-[40px] px-3 rounded-xl bg-surface-container-high border border-surface-container-highest/60 font-bold inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Actualiser
          </button>
        </div>
        <button
          type="button"
          onClick={handleExport}
          disabled={!data || data.rows.length === 0}
          className="min-h-[40px] px-3 rounded-xl bg-primary-container text-on-primary-container font-bold inline-flex items-center gap-1.5 disabled:opacity-40"
        >
          <Download className="w-3.5 h-3.5" /> Exporter CSV
        </button>
      </div>

      {data && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="rounded-xl bg-surface-container border border-surface-container-highest/60 p-3">
            <p className="font-bold uppercase tracking-wider text-on-surface-variant">À réapprovisionner</p>
            <p className="mt-1 font-headline text-xl font-bold text-on-surface">{data.summary.count}</p>
            <p className="text-on-surface-variant">SKU sous le minimum</p>
          </div>
          <div className="rounded-xl bg-error-container/30 border border-error/30 p-3">
            <p className="font-bold uppercase tracking-wider text-error">Ruptures</p>
            <p className="mt-1 font-headline text-xl font-bold text-on-surface">{data.summary.stockouts}</p>
            <p className="text-on-surface-variant">stock ≤ 0</p>
          </div>
          <div className="rounded-xl bg-info/10 border border-info/30 p-3">
            <p className="font-bold uppercase tracking-wider text-info">Quantité suggérée</p>
            <p className="mt-1 font-headline text-xl font-bold text-on-surface">{data.summary.suggested_qty}</p>
            <p className="text-on-surface-variant">couverture {data.coverage_days} j</p>
          </div>
          <div className="rounded-xl bg-surface-container border border-surface-container-highest/60 p-3">
            <p className="font-bold uppercase tracking-wider text-on-surface-variant">Valeur estimée</p>
            <p className="mt-1 font-headline text-xl font-bold text-on-surface">{formatMoney(data.summary.suggested_value)}</p>
            <p className="text-on-surface-variant">au coût de référence</p>
          </div>
        </div>
      )}

      {data?.suppliers && data.suppliers.length > 0 && (
        <section className="rounded-xl border border-surface-container-highest/60 bg-surface-container p-3.5 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-on-surface-variant">
              <PackageSearch className="h-4 w-4" /> Proposition par fournisseur
            </h3>
            <button
              type="button"
              onClick={handleExportSuppliers}
              className="min-h-[36px] px-2.5 rounded-lg bg-surface-container-high border border-surface-container-highest/60 font-bold inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" /> CSV par fournisseur
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {data.suppliers.map(group => (
              <div key={group.supplier_name} className="rounded-lg border border-surface-container-highest/60 bg-surface-container-lowest p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate font-bold text-on-surface">{group.supplier_name}</span>
                  <span className="shrink-0 font-mono font-bold text-primary">{formatMoney(group.suggested_value)}</span>
                </div>
                <p className="text-on-surface-variant">
                  {group.sku_count} SKU · {group.suggested_qty} unité(s) suggérée(s)
                </p>
                <p className="truncate text-[10px] text-on-surface-variant">
                  {group.skus.map(sku => sku.product_name).join(', ')}
                </p>
              </div>
            ))}
          </div>
          <p className="text-on-surface-variant">
            Proposition indicative au coût de référence et au dernier fournisseur. Aucune commande
            n’est créée automatiquement.
          </p>
        </section>
      )}

      {error && (
        <p role="alert" className="flex items-center gap-2 rounded-xl border border-error/30 bg-error-container/30 p-3 font-bold text-error">
          <AlertCircle className="w-4 h-4" /> {error}
        </p>
      )}

      <div className="rounded-xl bg-surface-container border border-surface-container-highest/60 overflow-hidden">
        <div className="overflow-x-auto max-h-[calc(100vh-440px)] overflow-y-auto">
          <table className="w-full text-left text-xs min-w-[980px]">
            <thead className="sticky top-0 bg-surface-container-high text-on-surface-variant uppercase tracking-wider text-[11px] z-10">
              <tr>
                <th className="p-3">Produit</th>
                <th className="p-3 text-right">Stock</th>
                <th className="p-3 text-right">Minimum</th>
                <th className="p-3 text-right">Vendu</th>
                <th className="p-3 text-right">Vitesse / j</th>
                <th className="p-3 text-center">Couverture</th>
                <th className="p-3 text-right">Suggestion</th>
                <th className="p-3 text-right">Valeur</th>
                <th className="p-3">Dernier achat</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-container-highest/40">
              {(data?.rows || []).map(row => {
                const cover = row.days_of_cover;
                const coverTone = cover === null
                  ? 'bg-surface-container-high text-on-surface-variant'
                  : cover <= 3
                    ? 'bg-error-container/40 text-error'
                    : cover <= 7
                      ? 'bg-warning/15 text-warning'
                      : 'bg-info/15 text-info';
                return (
                  <tr key={row.sku_id} className="hover:bg-surface-container-high/40">
                    <td className="p-3">
                      <p className="font-bold text-on-surface">
                        {row.product_name}
                        {row.variant_label ? ` · ${row.variant_label}` : ''}
                      </p>
                      <p className="font-mono text-[10px] text-on-surface-variant">{row.sku_code}</p>
                    </td>
                    <td className="p-3 text-right font-mono">
                      <p className={`font-bold ${row.stock_qty <= 0 ? 'text-error' : ''}`}>{row.stock_qty}</p>
                      <p className="text-[10px] text-on-surface-variant">
                        <span className="text-success">F {row.invoice_qty}</span>
                        {' · '}
                        <span className="text-warning">L {row.libre_qty}</span>
                      </p>
                    </td>
                    <td className="p-3 text-right font-mono">{row.min_stock}</td>
                    <td className="p-3 text-right font-mono">{row.sold_qty}</td>
                    <td className="p-3 text-right font-mono">{row.daily_velocity}</td>
                    <td className="p-3 text-center">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${coverTone}`}>
                        {cover === null ? '—' : `${cover} j`}
                      </span>
                    </td>
                    <td className="p-3 text-right font-mono font-bold text-primary">{row.suggested_qty}</td>
                    <td className="p-3 text-right font-mono">{formatMoney(row.suggested_value)}</td>
                    <td className="p-3 text-on-surface-variant">
                      {row.supplier_name || '—'}
                      {row.last_purchase_date ? ` · ${formatDate(row.last_purchase_date)}` : ''}
                    </td>
                  </tr>
                );
              })}
              {(data?.rows || []).length === 0 && !loading && (
                <tr>
                  <td colSpan={9} className="p-10 text-center text-on-surface-variant">
                    <PackageSearch className="w-7 h-7 mx-auto mb-2 opacity-40" />
                    Aucun SKU sous le stock minimum.
                  </td>
                </tr>
              )}
              {loading && (data?.rows || []).length === 0 && (
                <tr>
                  <td colSpan={9} className="p-10 text-center text-on-surface-variant">
                    <RefreshCw className="w-6 h-6 mx-auto mb-2 animate-spin text-primary" />
                    Chargement des suggestions…
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <p className="text-[11px] text-on-surface-variant">
        Suggestion indicative : vitesse de vente sur la période × couverture choisie − stock actuel.
        La validation et la commande fournisseur restent manuelles.
      </p>
    </div>
  );
};

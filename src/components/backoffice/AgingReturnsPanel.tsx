import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Calendar, Download, RefreshCw } from 'lucide-react';
import { formatDate, formatMoney } from '../../utils/formatters.js';
import { exportToCsv } from '../../utils/csv.js';

type AgingMode = 'CUSTOMER_AGING' | 'SUPPLIER_AGING' | 'PURCHASE_RETURNS';

const MODE_LABELS: Record<AgingMode, string> = {
  CUSTOMER_AGING: 'Âges clients',
  SUPPLIER_AGING: 'Âges fournisseurs',
  PURCHASE_RETURNS: 'Retours fournisseur'
};

function todayISO(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function monthStartISO(): string {
  return `${todayISO().slice(0, 7)}-01`;
}

export const AgingReturnsPanel: React.FC = () => {
  const [mode, setMode] = useState<AgingMode>('CUSTOMER_AGING');
  const [asOf, setAsOf] = useState(todayISO);
  const [from, setFrom] = useState(monthStartISO);
  const [to, setTo] = useState(todayISO);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const params = mode === 'PURCHASE_RETURNS'
        ? `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
        : `as_of=${encodeURIComponent(asOf)}`;
      const endpoint = mode === 'CUSTOMER_AGING'
        ? 'customer-aging'
        : mode === 'SUPPLIER_AGING'
        ? 'supplier-aging'
        : 'purchase-returns';
      const res = await fetch(`/api/reports/${endpoint}?${params}`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `Erreur rapport (${res.status}).`);
      setData(body);
    } catch (err: any) {
      setError(err.message || 'Erreur lors du chargement du rapport.');
      setData(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [mode, asOf, from, to]);

  const parties = useMemo(() => {
    if (!data) return [];
    if (mode === 'CUSTOMER_AGING') return data.customers || [];
    if (mode === 'SUPPLIER_AGING') return data.suppliers || [];
    return [];
  }, [data, mode]);

  const exportCsv = () => {
    if (mode === 'PURCHASE_RETURNS') {
      const rows = (data?.by_supplier || []).map((row: any) => [
        row.supplier_name,
        row.count,
        Number(row.ht || 0).toFixed(3),
        Number(row.tax || 0).toFixed(3),
        Number(row.ttc || 0).toFixed(3),
        Number(row.debt_reduced || 0).toFixed(3),
        Number(row.credit_added || 0).toFixed(3)
      ]);
      exportToCsv(
        `retours_fournisseur_${from}_${to}`,
        ['Fournisseur', 'Nb retours', 'HT', 'Taxes', 'TTC', 'Dette réduite', 'Crédit ajouté'],
        rows
      );
      return;
    }
    const rows = parties.map((row: any) => [
      mode === 'CUSTOMER_AGING' ? row.customer_name : row.supplier_name,
      row.phone || '—',
      Number(row.total || 0).toFixed(3),
      Number(row.current || 0).toFixed(3),
      Number(row.days_31_60 || 0).toFixed(3),
      Number(row.days_61_90 || 0).toFixed(3),
      Number(row.days_over_90 || 0).toFixed(3),
      row.oldest_days,
      row.ticket_count
    ]);
    exportToCsv(
      `${mode.toLowerCase()}_${asOf}`,
      ['Tiers', 'Téléphone', 'Total', '0-30', '31-60', '61-90', '90+', 'Plus ancien (j)', 'Billets'],
      rows
    );
  };

  return (
    <div className="space-y-4">
      <div className="bg-surface-container border border-surface-container-highest/60 rounded-2xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-black uppercase tracking-wider text-on-surface">Âges & retours fournisseur</h2>
            <p className="text-[11px] text-on-surface-variant mt-0.5">
              Encours par ancienneté et synthèse des avoirs fournisseur. Rapports de gestion, non fiscaux.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="min-h-[36px] px-3 rounded-xl border border-surface-container-highest/60 text-[11px] font-bold text-on-surface hover:bg-surface-container-high disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Actualiser
          </button>
        </div>

        <div className="mt-3 flex flex-wrap items-end gap-2">
          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(MODE_LABELS) as AgingMode[]).map(item => (
              <button
                key={item}
                type="button"
                onClick={() => setMode(item)}
                className={`min-h-[36px] px-3 rounded-lg text-[11px] font-bold border ${
                  mode === item
                    ? 'bg-primary text-on-primary border-primary'
                    : 'bg-surface-container-high text-on-surface-variant border-surface-container-highest/60 hover:bg-surface-container-highest'
                }`}
              >
                {MODE_LABELS[item]}
              </button>
            ))}
          </div>

          {mode === 'PURCHASE_RETURNS' ? (
            <div className="flex items-end gap-2 ml-auto">
              <label className="block">
                <span className="text-[10px] font-bold uppercase text-on-surface-variant block">Du</span>
                <input
                  type="date"
                  value={from}
                  onChange={e => setFrom(e.target.value)}
                  className="mt-0.5 min-h-[36px] px-2 rounded-lg bg-surface-container-low border border-surface-container-highest/60 text-xs text-on-surface"
                />
              </label>
              <label className="block">
                <span className="text-[10px] font-bold uppercase text-on-surface-variant block">Au</span>
                <input
                  type="date"
                  value={to}
                  onChange={e => setTo(e.target.value)}
                  className="mt-0.5 min-h-[36px] px-2 rounded-lg bg-surface-container-low border border-surface-container-highest/60 text-xs text-on-surface"
                />
              </label>
            </div>
          ) : (
            <label className="block ml-auto">
              <span className="text-[10px] font-bold uppercase text-on-surface-variant block">Arrêté au</span>
              <input
                type="date"
                value={asOf}
                onChange={e => setAsOf(e.target.value)}
                className="mt-0.5 min-h-[36px] px-2 rounded-lg bg-surface-container-low border border-surface-container-highest/60 text-xs text-on-surface"
              />
            </label>
          )}

          <button
            type="button"
            onClick={exportCsv}
            disabled={!data}
            className="min-h-[36px] px-3 rounded-xl bg-surface-container-high border border-surface-container-highest/60 text-[11px] font-bold text-on-surface hover:bg-surface-container-highest disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            CSV
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs font-semibold text-rose-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4" />
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="bg-surface-container border border-surface-container-highest/60 rounded-2xl p-8 text-center text-sm text-on-surface-variant">
          Chargement du rapport…
        </div>
      ) : data && mode === 'PURCHASE_RETURNS' ? (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            {[
              ['Retours', data.totals?.count],
              ['HT', formatMoney(data.totals?.ht || 0)],
              ['Taxes', formatMoney(data.totals?.tax || 0)],
              ['TTC', formatMoney(data.totals?.ttc || 0)],
              ['Dette réduite', formatMoney(data.totals?.debt_reduced || 0)],
              ['Crédit ajouté', formatMoney(data.totals?.credit_added || 0)]
            ].map(([label, value]) => (
              <div key={String(label)} className="bg-surface-container border border-surface-container-highest/60 rounded-xl p-3">
                <span className="text-[9px] uppercase font-bold text-on-surface-variant block">{label}</span>
                <span className="font-mono font-black text-sm text-on-surface block mt-1">
                  {label === 'Retours' ? value : `${value} DT`}
                </span>
              </div>
            ))}
          </div>

          <div className="bg-surface-container border border-surface-container-highest/60 rounded-2xl overflow-hidden">
            <div className="px-4 py-2.5 border-b border-surface-container-highest/60 flex items-center gap-2">
              <Calendar className="w-4 h-4 text-emerald-400" />
              <span className="text-xs font-bold text-on-surface">Par fournisseur</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-surface-container-high text-on-surface-variant uppercase text-[10px]">
                  <tr>
                    <th className="p-2.5">Fournisseur</th>
                    <th className="p-2.5 text-right">Retours</th>
                    <th className="p-2.5 text-right">HT</th>
                    <th className="p-2.5 text-right">Taxes</th>
                    <th className="p-2.5 text-right">TTC</th>
                    <th className="p-2.5 text-right">Dette réduite</th>
                    <th className="p-2.5 text-right">Crédit ajouté</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-container-highest/40">
                  {(data.by_supplier || []).map((row: any) => (
                    <tr key={row.supplier_id}>
                      <td className="p-2.5 font-semibold text-on-surface">{row.supplier_name}</td>
                      <td className="p-2.5 text-right font-mono">{row.count}</td>
                      <td className="p-2.5 text-right font-mono">{formatMoney(row.ht)}</td>
                      <td className="p-2.5 text-right font-mono">{formatMoney(row.tax)}</td>
                      <td className="p-2.5 text-right font-mono font-bold text-amber-300">{formatMoney(row.ttc)}</td>
                      <td className="p-2.5 text-right font-mono">{formatMoney(row.debt_reduced)}</td>
                      <td className="p-2.5 text-right font-mono text-emerald-300">{formatMoney(row.credit_added)}</td>
                    </tr>
                  ))}
                  {(data.by_supplier || []).length === 0 && (
                    <tr><td colSpan={7} className="p-6 text-center text-on-surface-variant">Aucun retour sur la période.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-surface-container border border-surface-container-highest/60 rounded-2xl overflow-hidden">
            <div className="px-4 py-2.5 border-b border-surface-container-highest/60">
              <span className="text-xs font-bold text-on-surface">Détail des avoirs ({data.returns?.length || 0})</span>
            </div>
            <div className="overflow-x-auto max-h-96 overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-surface-container-high text-on-surface-variant uppercase text-[10px]">
                  <tr>
                    <th className="p-2.5">N° Avoir</th>
                    <th className="p-2.5">Date</th>
                    <th className="p-2.5">Fournisseur</th>
                    <th className="p-2.5">Achat</th>
                    <th className="p-2.5 text-right">TTC</th>
                    <th className="p-2.5">Motif</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-container-highest/40">
                  {(data.returns || []).map((row: any) => (
                    <tr key={row.id}>
                      <td className="p-2.5 font-mono font-bold text-on-surface">{row.return_number}</td>
                      <td className="p-2.5 text-on-surface-variant">{formatDate(row.date)}</td>
                      <td className="p-2.5">{row.supplier_name}</td>
                      <td className="p-2.5 font-mono text-on-surface-variant">{row.purchase_number}</td>
                      <td className="p-2.5 text-right font-mono font-bold">{formatMoney(row.total_ttc)}</td>
                      <td className="p-2.5 text-on-surface-variant">{row.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : data ? (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {[
              ['Total', data.total],
              ['0-30 j', data.buckets?.current],
              ['31-60 j', data.buckets?.days_31_60],
              ['61-90 j', data.buckets?.days_61_90],
              ['90+ j', data.buckets?.days_over_90]
            ].map(([label, value]) => (
              <div key={String(label)} className="bg-surface-container border border-surface-container-highest/60 rounded-xl p-3">
                <span className="text-[9px] uppercase font-bold text-on-surface-variant block">{label}</span>
                <span className="font-mono font-black text-sm text-on-surface block mt-1">{formatMoney(Number(value) || 0)} DT</span>
              </div>
            ))}
          </div>

          <div className="bg-surface-container border border-surface-container-highest/60 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-surface-container-high text-on-surface-variant uppercase text-[10px]">
                  <tr>
                    <th className="p-2.5">{mode === 'CUSTOMER_AGING' ? 'Client' : 'Fournisseur'}</th>
                    <th className="p-2.5">Téléphone</th>
                    <th className="p-2.5 text-right">Total</th>
                    <th className="p-2.5 text-right">0-30 j</th>
                    <th className="p-2.5 text-right">31-60 j</th>
                    <th className="p-2.5 text-right">61-90 j</th>
                    <th className="p-2.5 text-right">90+ j</th>
                    <th className="p-2.5 text-right">Plus ancien</th>
                    <th className="p-2.5 text-right">Billets</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-container-highest/40">
                  {parties.map((row: any) => (
                    <tr key={row.customer_id || row.supplier_id}>
                      <td className="p-2.5 font-semibold text-on-surface">{row.customer_name || row.supplier_name}</td>
                      <td className="p-2.5 font-mono text-on-surface-variant">{row.phone || '—'}</td>
                      <td className="p-2.5 text-right font-mono font-bold text-on-surface">{formatMoney(row.total)}</td>
                      <td className="p-2.5 text-right font-mono">{formatMoney(row.current)}</td>
                      <td className="p-2.5 text-right font-mono text-amber-300">{formatMoney(row.days_31_60)}</td>
                      <td className="p-2.5 text-right font-mono text-orange-300">{formatMoney(row.days_61_90)}</td>
                      <td className="p-2.5 text-right font-mono text-rose-300">{formatMoney(row.days_over_90)}</td>
                      <td className="p-2.5 text-right font-mono">{row.oldest_days} j</td>
                      <td className="p-2.5 text-right font-mono">{row.ticket_count}</td>
                    </tr>
                  ))}
                  {parties.length === 0 && (
                    <tr><td colSpan={9} className="p-6 text-center text-on-surface-variant">Aucun encours ouvert.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
};

import React, { useEffect, useState } from 'react';
import { AlertCircle, Download, RefreshCw, TrendingDown } from 'lucide-react';
import { formatDate, formatMoney, parseDateToISO } from '../../utils/formatters.js';
import { exportToCsv } from '../../utils/csv.js';
import { DateInput } from '../shared/DateInput.js';

interface ShrinkageRow {
  id: string;
  date: string;
  sku_id: string;
  sku_code: string;
  sku_name: string;
  product_name: string;
  quantity: number;
  value: number;
  reason_code: string;
  reason_label: string;
  reason: string;
}

interface ShrinkageCodeSummary {
  reason_code: string;
  label: string;
  quantity: number;
  value: number;
  count: number;
}

interface ShrinkageData {
  from: string;
  to: string;
  summary: {
    count: number;
    quantity: number;
    value: number;
    by_code: ShrinkageCodeSummary[];
  };
  rows: ShrinkageRow[];
}

function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

function monthStartISO(): string {
  return `${todayISO().slice(0, 7)}-01`;
}

/** Losses/damage adjustments by structured reason, with their stock value. */
export const ShrinkagePanel: React.FC = () => {
  const [from, setFrom] = useState(monthStartISO);
  const [to, setTo] = useState(todayISO);
  const [data, setData] = useState<ShrinkageData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    const isoFrom = parseDateToISO(from) || from;
    const isoTo = parseDateToISO(to) || to;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ from: isoFrom, to: isoTo });
      const res = await fetch(`/api/reports/shrinkage?${params.toString()}`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `Erreur rapport (${res.status}).`);
      setData(body);
    } catch (err: any) {
      setError(err?.message || 'Erreur lors du chargement des pertes.');
      setData(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleExport = () => {
    if (!data) return;
    exportToCsv(
      `pertes-demarque-${data.from}_${data.to}`,
      ['Date', 'Produit', 'SKU', 'Quantité', 'Valeur', 'Motif', 'Remarque'],
      data.rows.map(row => [
        row.date,
        row.product_name,
        row.sku_code,
        row.quantity,
        row.value,
        row.reason_label,
        row.reason
      ])
    );
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-surface-container border border-surface-container-highest/60 p-3.5 flex flex-wrap items-end justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-end gap-3">
          <label className="font-bold text-on-surface-variant">
            Du
            <DateInput
              aria-label="Date de début des pertes"
              value={from}
              onChange={setFrom}
              valueFormat="ISO"
              className="mt-1 min-h-[40px] text-xs"
            />
          </label>
          <label className="font-bold text-on-surface-variant">
            Au
            <DateInput
              aria-label="Date de fin des pertes"
              value={to}
              onChange={setTo}
              valueFormat="ISO"
              className="mt-1 min-h-[40px] text-xs"
            />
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
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="rounded-xl bg-error-container/30 border border-error/30 p-3">
            <p className="font-bold uppercase tracking-wider text-error">Valeur des pertes</p>
            <p className="mt-1 font-headline text-xl font-bold text-on-surface">{formatMoney(data.summary.value)}</p>
            <p className="text-on-surface-variant">{data.from} → {data.to}</p>
          </div>
          <div className="rounded-xl bg-surface-container border border-surface-container-highest/60 p-3">
            <p className="font-bold uppercase tracking-wider text-on-surface-variant">Quantité</p>
            <p className="mt-1 font-headline text-xl font-bold text-on-surface">{data.summary.quantity}</p>
            <p className="text-on-surface-variant">unités de base</p>
          </div>
          <div className="rounded-xl bg-surface-container border border-surface-container-highest/60 p-3">
            <p className="font-bold uppercase tracking-wider text-on-surface-variant">Ajustements</p>
            <p className="mt-1 font-headline text-xl font-bold text-on-surface">{data.summary.count}</p>
            <p className="text-on-surface-variant">lignes négatives non annulées</p>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="flex items-center gap-2 rounded-xl border border-error/30 bg-error-container/30 p-3 font-bold text-error">
          <AlertCircle className="w-4 h-4" /> {error}
        </p>
      )}

      {data && data.summary.by_code.length > 0 && (
        <div className="rounded-xl bg-surface-container border border-surface-container-highest/60 p-3">
          <h3 className="font-bold uppercase tracking-wider text-on-surface-variant mb-2">Par motif</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
            {data.summary.by_code.map(code => (
              <div key={code.reason_code} className="rounded-lg bg-surface-container-low border border-surface-container-highest/40 p-2.5">
                <p className="font-bold text-on-surface">{code.label}</p>
                <p className="font-mono text-[11px] text-on-surface-variant">
                  {code.quantity} u · {formatMoney(code.value)} · {code.count} ligne(s)
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="rounded-xl bg-surface-container border border-surface-container-highest/60 overflow-hidden">
        <div className="overflow-x-auto max-h-[calc(100vh-420px)] overflow-y-auto">
          <table className="w-full text-left text-xs min-w-[720px]">
            <thead className="sticky top-0 bg-surface-container-high text-on-surface-variant uppercase tracking-wider text-[11px] z-10">
              <tr>
                <th className="p-3">Date</th>
                <th className="p-3">Produit</th>
                <th className="p-3">SKU</th>
                <th className="p-3 text-right">Quantité</th>
                <th className="p-3 text-right">Valeur</th>
                <th className="p-3">Motif</th>
                <th className="p-3">Remarque</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-container-highest/40">
              {(data?.rows || []).map(row => (
                <tr key={row.id} className="hover:bg-surface-container-high/40">
                  <td className="p-3 text-on-surface">{formatDate(row.date)}</td>
                  <td className="p-3 font-bold text-on-surface">{row.product_name}</td>
                  <td className="p-3 font-mono text-on-surface-variant">{row.sku_code}</td>
                  <td className="p-3 text-right font-mono font-bold text-error">-{row.quantity}</td>
                  <td className="p-3 text-right font-mono">{formatMoney(row.value)}</td>
                  <td className="p-3">
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-warning/15 text-warning">
                      {row.reason_label}
                    </span>
                  </td>
                  <td className="p-3 text-on-surface-variant max-w-[220px] truncate" title={row.reason}>
                    {row.reason}
                  </td>
                </tr>
              ))}
              {(data?.rows || []).length === 0 && !loading && (
                <tr>
                  <td colSpan={7} className="p-10 text-center text-on-surface-variant">
                    <TrendingDown className="w-7 h-7 mx-auto mb-2 opacity-40" />
                    Aucune perte enregistrée sur cette période.
                  </td>
                </tr>
              )}
              {loading && (data?.rows || []).length === 0 && (
                <tr>
                  <td colSpan={7} className="p-10 text-center text-on-surface-variant">
                    <RefreshCw className="w-6 h-6 mx-auto mb-2 animate-spin text-primary" />
                    Chargement des pertes…
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

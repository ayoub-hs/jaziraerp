import React, { useEffect, useMemo, useState } from 'react';
import { Calendar, Lock, Unlock, FileText, AlertTriangle, RefreshCw, Archive } from 'lucide-react';
import { formatMoney } from '../../utils/formatters.js';
import { exportToCsv } from '../../utils/csv.js';

interface FiscalPeriod {
  period_key: string;
  status: 'OPEN' | 'LOCKED';
  locked_at?: string | null;
  locked_by?: string | null;
  unlocked_at?: string | null;
  unlocked_by?: string | null;
  notes?: string | null;
}

const MONTH_LABELS = [
  'Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin',
  'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'
];

export const FiscalPeriodsPanel: React.FC = () => {
  const [year, setYear] = useState(new Date().getFullYear());
  const [periods, setPeriods] = useState<FiscalPeriod[]>([]);
  const [startMonth, setStartMonth] = useState(1);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [reportMonth, setReportMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [vatReport, setVatReport] = useState<any>(null);
  const [withholdingReport, setWithholdingReport] = useState<any>(null);
  const [reportLoading, setReportLoading] = useState(false);

  const showMessage = (text: string, type: 'success' | 'error' = 'success') => {
    setMessage({ type, text });
    window.setTimeout(() => setMessage(null), 4500);
  };

  const loadPeriods = async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/fiscal/periods?year=${year}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Impossible de charger les périodes.');
      setPeriods(data.periods || []);
      setStartMonth(Number(data.fiscal_year_start_month) || 1);
    } catch (err: any) {
      showMessage(err.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadPeriods();
  }, [year]);

  const lockPeriod = async (periodKey: string) => {
    if (!window.confirm(`Clôturer définitivement la période ${periodKey} ? Les ventes, remboursements, achats et dépenses datés dans ce mois seront bloqués.`)) return;
    try {
      const res = await fetch(`/api/fiscal/periods/${periodKey}/lock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Clôture impossible.');
      showMessage(`Période ${periodKey} clôturée.`);
      await loadPeriods();
    } catch (err: any) {
      showMessage(err.message, 'error');
    }
  };

  const unlockPeriod = async (periodKey: string) => {
    const reason = window.prompt(`Motif de réouverture de ${periodKey} (obligatoire) :`);
    if (!reason || !reason.trim()) return;
    try {
      const res = await fetch(`/api/fiscal/periods/${periodKey}/unlock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Réouverture impossible.');
      showMessage(`Période ${periodKey} rouverte.`);
      await loadPeriods();
    } catch (err: any) {
      showMessage(err.message, 'error');
    }
  };

  const closeYear = async () => {
    if (!window.confirm(`Clôturer les 12 périodes de l’exercice ${year} ?`)) return;
    try {
      const res = await fetch('/api/fiscal/close-year', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ year })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Clôture de l’exercice impossible.');
      showMessage(`Exercice ${year} clôturé (${data.periods?.length || 0} périodes).`);
      await loadPeriods();
    } catch (err: any) {
      showMessage(err.message, 'error');
    }
  };

  const runVatReport = async () => {
    setReportLoading(true);
    setWithholdingReport(null);
    try {
      const [y, m] = reportMonth.split('-').map(Number);
      const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const res = await fetch(
        `/api/reports/vat-return?from=${reportMonth}-01&to=${reportMonth}-${String(lastDay).padStart(2, '0')}`
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Calcul TVA impossible.');
      setVatReport(data);
    } catch (err: any) {
      showMessage(err.message, 'error');
    } finally {
      setReportLoading(false);
    }
  };

  const runWithholdingReport = async () => {
    setReportLoading(true);
    setVatReport(null);
    try {
      const [y, m] = reportMonth.split('-').map(Number);
      const res = await fetch(`/api/reports/withholding-return?year=${y}&month=${m}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Calcul retenue impossible.');
      setWithholdingReport(data);
    } catch (err: any) {
      showMessage(err.message, 'error');
    } finally {
      setReportLoading(false);
    }
  };

  const runLegalArchive = async () => {
    setReportLoading(true);
    try {
      const [y, m] = reportMonth.split('-').map(Number);
      const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const from = `${reportMonth}-01`;
      const to = `${reportMonth}-${String(lastDay).padStart(2, '0')}`;
      const res = await fetch(`/api/exports/legal-archive?from=${from}&to=${to}`);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Génération de l’archive impossible.');
      }
      const blob = await res.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = `archive-legale-${from.replace(/-/g, '')}-${to.replace(/-/g, '')}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      showMessage(`Archive légale générée pour ${reportMonth}.`);
    } catch (err: any) {
      showMessage(err.message, 'error');
    } finally {
      setReportLoading(false);
    }
  };

  const orderedPeriods = useMemo(
    () => [...periods].sort((a, b) => a.period_key.localeCompare(b.period_key)),
    [periods]
  );

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="bg-surface-container p-6 rounded-2xl border border-surface-container-highest/60 shadow-sm">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-warning/10 border border-warning/20 flex items-center justify-center text-warning">
              <Calendar className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-black text-on-surface">Périodes fiscales</h1>
              <p className="text-xs text-on-surface-variant font-medium mt-0.5">
                Clôture des mois et exercice. Une période clôturée bloque les nouvelles ventes, remboursements, achats et dépenses.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadPeriods()}
            disabled={loading}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center p-2 rounded-xl text-on-surface-variant hover:bg-surface-container-high disabled:opacity-50"
            title="Rafraîchir"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {message && (
          <div className={`mt-4 flex items-center gap-2 rounded-xl border p-3 text-xs font-semibold ${
            message.type === 'success'
              ? 'border-success/30 bg-success/10 text-success'
              : 'border-error/30 bg-error-container/20 text-error'
          }`}>
            {message.type === 'success' ? <Lock className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
            <span>{message.text}</span>
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-end justify-between gap-3">
          <label className="block">
            <span className="text-[11px] font-bold uppercase text-on-surface-variant">Exercice</span>
            <input
              type="number"
              min={2000}
              max={2100}
              value={year}
              onChange={e => setYear(Number(e.target.value))}
              className="mt-1 min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm font-mono text-on-surface outline-none focus:border-primary/60"
            />
          </label>
          <span className="text-[11px] text-on-surface-variant">
            Début d’exercice : {MONTH_LABELS[startMonth - 1] || 'Janvier'}
          </span>
          <button
            type="button"
            onClick={() => void closeYear()}
            className="min-h-[44px] px-4 rounded-xl bg-warning/20 border border-warning/30 text-warning text-xs font-bold hover:bg-warning/30"
          >
            Clôturer l’exercice
          </button>
        </div>

        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {orderedPeriods.map(period => (
            <div
              key={period.period_key}
              className={`p-3 rounded-xl border flex items-center justify-between gap-2 ${
                period.status === 'LOCKED'
                  ? 'border-warning/30 bg-warning/5'
                  : 'border-surface-container-highest/60 bg-surface-container-low'
              }`}
            >
              <div>
                <div className="font-mono font-bold text-sm text-on-surface">{period.period_key}</div>
                <div className={`text-[10px] font-bold uppercase ${period.status === 'LOCKED' ? 'text-warning' : 'text-success'}`}>
                  {period.status === 'LOCKED' ? `Clôturée${period.locked_by ? ` · ${period.locked_by}` : ''}` : 'Ouverte'}
                </div>
              </div>
              {period.status === 'LOCKED' ? (
                <button
                  type="button"
                  onClick={() => void unlockPeriod(period.period_key)}
                  className="min-h-[36px] px-2.5 rounded-lg border border-surface-container-highest/60 text-[10px] font-bold text-on-surface hover:bg-surface-container-high inline-flex items-center gap-1"
                >
                  <Unlock className="w-3.5 h-3.5" /> Rouvrir
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void lockPeriod(period.period_key)}
                  className="min-h-[36px] px-2.5 rounded-lg bg-warning/15 border border-warning/30 text-[10px] font-bold text-warning hover:bg-warning/25 inline-flex items-center gap-1"
                >
                  <Lock className="w-3.5 h-3.5" /> Clôturer
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="bg-surface-container p-6 rounded-2xl border border-surface-container-highest/60 shadow-sm">
        <div className="flex items-center gap-3">
          <FileText className="w-5 h-5 text-success" />
          <div>
            <h2 className="text-sm font-black uppercase tracking-wide text-on-surface">Déclarations de travail</h2>
            <p className="text-[11px] text-on-surface-variant mt-0.5">
              Brouillons calculés depuis les pièces gelées. À valider avant dépôt.
            </p>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-end gap-2">
          <label className="block">
            <span className="text-[11px] font-bold uppercase text-on-surface-variant">Mois</span>
            <input
              type="month"
              value={reportMonth}
              onChange={e => setReportMonth(e.target.value)}
              className="mt-1 min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm text-on-surface outline-none focus:border-primary/60"
            />
          </label>
          <button
            type="button"
            onClick={() => void runVatReport()}
            disabled={reportLoading}
            className="min-h-[44px] px-4 rounded-xl bg-primary text-on-primary text-xs font-bold disabled:opacity-50"
          >
            Déclaration TVA
          </button>
          <button
            type="button"
            onClick={() => void runWithholdingReport()}
            disabled={reportLoading}
            className="min-h-[44px] px-4 rounded-xl border border-surface-container-highest/60 text-xs font-bold text-on-surface disabled:opacity-50"
          >
            Déclaration retenue
          </button>
          <button
            type="button"
            onClick={() => void runLegalArchive()}
            disabled={reportLoading}
            className="min-h-[44px] px-4 rounded-xl border border-success/30 bg-success/10 text-xs font-bold text-success disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            <Archive className="w-4 h-4" />
            Archive légale
          </button>
        </div>

        {vatReport && (
          <div className="mt-4 rounded-xl border border-surface-container-highest/60 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-on-surface">TVA — {vatReport.period?.from} → {vatReport.period?.to}</span>
              <span className="text-[10px] font-bold text-warning uppercase">Brouillon</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <div>Sous-total HT<br /><strong className="font-mono">{formatMoney(vatReport.net_sales?.ht || 0)}</strong></div>
              <div>TVA collectée<br /><strong className="font-mono">{formatMoney(vatReport.net_sales?.vat || 0)}</strong></div>
              <div>TVA récupérable<br /><strong className="font-mono">{formatMoney(vatReport.purchases?.recoverable_vat || 0)}</strong></div>
              <div>TVA à payer<br /><strong className="font-mono text-warning">{formatMoney(vatReport.vat_due || 0)}</strong></div>
            </div>
            {Array.isArray(vatReport.rates) && vatReport.rates.length > 0 && (
              <table className="w-full text-left text-[11px]">
                <thead className="text-on-surface-variant uppercase text-[10px]">
                  <tr><th className="py-1">Taux</th><th className="py-1 text-right">Base collectée</th><th className="py-1 text-right">TVA collectée</th><th className="py-1 text-right">TVA récup.</th></tr>
                </thead>
                <tbody>
                  {vatReport.rates.map((row: any) => (
                    <tr key={row.rate} className="border-t border-surface-container-highest/40">
                      <td className="py-1">{row.rate}%</td>
                      <td className="py-1 text-right font-mono">{formatMoney(row.output_base)}</td>
                      <td className="py-1 text-right font-mono">{formatMoney(row.output_vat)}</td>
                      <td className="py-1 text-right font-mono">{formatMoney(row.input_vat)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {vatReport.all_sales && (
              <div className="rounded-lg border border-dashed border-surface-container-highest/60 p-3 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold">
                    {vatReport.all_sales.label} : HT {formatMoney(vatReport.all_sales.ht || 0)} · TVA {formatMoney(vatReport.all_sales.vat || 0)} · TTC {formatMoney(vatReport.all_sales.ttc || 0)}
                  </span>
                  <button
                    type="button"
                    onClick={() => exportToCsv(
                      `declaration-tva-${vatReport.period?.from || 'periode'}`,
                      ['Rubrique', 'HT', 'TVA', 'TTC'],
                      [
                        ['Sous-total HT (périmètre fiscal)', vatReport.net_sales?.ht || 0, '', ''],
                        ['TVA collectée (périmètre fiscal)', '', vatReport.net_sales?.vat || 0, ''],
                        ['TVA récupérable', '', vatReport.purchases?.recoverable_vat || 0, ''],
                        ['TVA à payer', '', vatReport.vat_due || 0, ''],
                        [`${vatReport.all_sales.label} — ${vatReport.all_sales.note || 'à valider par le comptable'}`, vatReport.all_sales.ht || 0, vatReport.all_sales.vat || 0, vatReport.all_sales.ttc || 0]
                      ]
                    )}
                    className="min-h-[36px] px-3 rounded-lg border border-surface-container-highest/60 text-xs font-bold disabled:opacity-50"
                  >
                    Exporter CSV
                  </button>
                </div>
                <p className="text-[10px] text-on-surface-variant">{vatReport.all_sales.note} — tickets et stock libre inclus, hors périmètre fiscal ci-dessus.</p>
              </div>
            )}
            <p className="text-[10px] text-on-surface-variant">{vatReport.legal_note}</p>
          </div>
        )}

        {withholdingReport && (
          <div className="mt-4 rounded-xl border border-surface-container-highest/60 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-on-surface">Retenue — {withholdingReport.period?.year}-{String(withholdingReport.period?.month).padStart(2, '0')}</span>
              <span className="text-[10px] font-bold text-warning uppercase">Brouillon</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
              <div>Certificats<br /><strong className="font-mono">{withholdingReport.certificate_count || 0}</strong></div>
              <div>Brut<br /><strong className="font-mono">{formatMoney(withholdingReport.totals?.gross_amount || 0)}</strong></div>
              <div>Retenue<br /><strong className="font-mono text-warning">{formatMoney(withholdingReport.totals?.withheld_amount || 0)}</strong></div>
            </div>
            {Array.isArray(withholdingReport.rows) && withholdingReport.rows.length > 0 && (
              <table className="w-full text-left text-[11px]">
                <thead className="text-on-surface-variant uppercase text-[10px]">
                  <tr><th className="py-1">Code TEJ</th><th className="py-1 text-right">Certificats</th><th className="py-1 text-right">Retenue</th></tr>
                </thead>
                <tbody>
                  {withholdingReport.rows.map((row: any) => (
                    <tr key={row.operation_code} className="border-t border-surface-container-highest/40">
                      <td className="py-1 font-mono">{row.operation_code}</td>
                      <td className="py-1 text-right">{row.certificate_count}</td>
                      <td className="py-1 text-right font-mono">{formatMoney(row.withheld_amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p className="text-[10px] text-on-surface-variant">{withholdingReport.legal_note}</p>
          </div>
        )}
      </div>
    </div>
  );
};

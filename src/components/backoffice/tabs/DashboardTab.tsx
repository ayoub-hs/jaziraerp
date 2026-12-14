import React, { useEffect, useState } from 'react';
import { Activity, AlertTriangle, BadgeCheck, Banknote, Boxes, CreditCard, RefreshCw, Receipt, ShieldAlert, ShoppingBag } from 'lucide-react';
import { formatMoney } from '../../../utils/formatters.js';
import { SetupChecklist } from '../SetupChecklist.js';
import { EmployeePreview } from '../EmployeePreview.js';

function todayKey(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Tunis' }).format(new Date());
}

interface DashboardState {
  salesCount: number;
  salesTotal: number;
  cashTotal: number;
  cardTotal: number;
  creditTotal: number;
  stockValue: number;
  pendingCount: number;
  pendingTotal: number;
  ready: boolean;
  backupStatus: string;
  exceptionsToVerify: number | null;
}

const EMPTY: DashboardState = {
  salesCount: 0,
  salesTotal: 0,
  cashTotal: 0,
  cardTotal: 0,
  creditTotal: 0,
  stockValue: 0,
  pendingCount: 0,
  pendingTotal: 0,
  ready: false,
  backupStatus: '—',
  exceptionsToVerify: null
};

/** Back-office landing dashboard: today's money, credit, stock and health. */
export const DashboardTab: React.FC = () => {
  const [data, setData] = useState<DashboardState>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const today = todayKey();
      const [salesRes, stockRes, pendingRes, healthRes, warnRes, critRes] = await Promise.all([
        fetch(`/api/sales?date=${today}&limit=500`).catch(() => null),
        fetch('/api/accounting/stock-valuation').catch(() => null),
        fetch('/api/reports/pending-invoices').catch(() => null),
        fetch('/api/health/ready').catch(() => null),
        fetch('/api/security/exceptions?severity=WARNING&limit=1').catch(() => null),
        fetch('/api/security/exceptions?severity=CRITICAL&limit=1').catch(() => null)
      ]);
      const sales = salesRes?.ok ? await salesRes.json() : [];
      const stock = stockRes?.ok ? await stockRes.json() : null;
      const pending = pendingRes?.ok ? await pendingRes.json() : null;
      const health = healthRes?.ok ? await healthRes.json() : null;
      const rows = Array.isArray(sales) ? sales : [];
      setData({
        salesCount: rows.length,
        salesTotal: rows.reduce((sum: number, row: any) => sum + (Number(row.total_ttc) || 0), 0),
        cashTotal: rows.reduce((sum: number, row: any) => sum + (Number(row.cash_paid) || 0), 0),
        cardTotal: rows.reduce((sum: number, row: any) => sum + (Number(row.card_paid) || 0), 0),
        creditTotal: rows.reduce((sum: number, row: any) => sum + (Number(row.credit_amount) || 0), 0),
        stockValue: Number(stock?.totals?.value ?? stock?.total_inventory_valuation ?? 0) || 0,
        pendingCount: Number(pending?.rows?.length || 0) || 0,
        pendingTotal: Number(pending?.totals?.remaining_ttc || 0) || 0,
        ready: Boolean(health?.status === 'ok' || health?.ready === true),
        exceptionsToVerify: warnRes?.ok && critRes?.ok
          ? Number((await warnRes.json())?.total || 0) + Number((await critRes.json())?.total || 0)
          : null,
        backupStatus: String(health?.checks?.backup || health?.checks?.backup_age || health?.backup || '—')
      });
    } catch (err: any) {
      setError(err?.message || 'Tableau de bord indisponible.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const card = (title: string, value: string, icon: React.ReactNode, tone = 'text-on-surface') => (
    <div className="rounded-2xl border border-surface-container-highest/60 bg-surface-container p-4 space-y-2">
      <div className="flex items-center justify-between text-xs font-bold text-on-surface-variant">
        <span>{title}</span>
        {icon}
      </div>
      <div className={`font-mono text-xl font-black tabular-nums ${tone}`}>{value}</div>
    </div>
  );

  return (
    <div className="space-y-4" data-testid="backoffice-dashboard">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-black text-on-surface">Tableau de bord</h2>
          <p className="text-xs text-on-surface-variant">Aujourd’hui · ventes, encaissements, crédit, stock et santé</p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="min-h-[44px] px-3 rounded-xl bg-surface-container border border-surface-container-highest/60 text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Actualiser
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-error/30 bg-error/10 p-3 text-xs text-error flex items-center gap-2">
          <AlertTriangle className="w-4 h-4" /> {error}
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {card('Ventes du jour', String(data.salesCount), <ShoppingBag className="w-4 h-4" />)}
        {card('Total TTC', formatMoney(data.salesTotal), <Receipt className="w-4 h-4" />, 'text-primary')}
        {card('Espèces', formatMoney(data.cashTotal), <Banknote className="w-4 h-4" />, 'text-success')}
        {card('Carte', formatMoney(data.cardTotal), <CreditCard className="w-4 h-4" />, 'text-info')}
        {card('Crédit accordé', formatMoney(data.creditTotal), <CreditCard className="w-4 h-4" />, 'text-warning')}
        {card('Valeur du stock', formatMoney(data.stockValue), <Boxes className="w-4 h-4" />)}
        {card('À facturer', `${data.pendingCount} · ${formatMoney(data.pendingTotal)}`, <Receipt className="w-4 h-4" />, 'text-warning')}
        {card('Santé serveur', data.ready ? 'Prête' : 'À vérifier', <Activity className="w-4 h-4" />, data.ready ? 'text-success' : 'text-error')}
        {card('Exceptions à vérifier', data.exceptionsToVerify === null ? '—' : String(data.exceptionsToVerify), <ShieldAlert className="w-4 h-4" />, data.exceptionsToVerify ? 'text-warning' : 'text-on-surface')}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
        <SetupChecklist />
        <EmployeePreview />
      </div>

      <div className="rounded-2xl border border-surface-container-highest/60 bg-surface-container p-4 text-xs flex items-center gap-2">
        <BadgeCheck className="w-4 h-4 text-primary" />
        <span className="text-on-surface-variant">Dernière sauvegarde :</span>
        <span className="font-bold text-on-surface">{data.backupStatus}</span>
      </div>
    </div>
  );
};

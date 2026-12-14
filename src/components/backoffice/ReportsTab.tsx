import React, { useState, useEffect } from 'react';
import { 
  BarChart3, 
  Calendar, 
  Download, 
  DollarSign, 
  Users, 
  Layers, 
  CreditCard, 
  Package, 
  RefreshCw,
  Search,
  Filter,
  ArrowUpRight,
  TrendingUp,
  PieChart,
  AlertTriangle,
  Clock,
  TrendingDown,
  PackageSearch
} from 'lucide-react';
import { formatMoney, formatDate, formatDateTime, parseDateToISO } from '../../utils/formatters.js';
import { exportToCsv } from '../../utils/csv.js';
import { paymentMethodDisplayLabel } from '../../../shared/paymentMethods.js';
import { AgingReturnsPanel } from './AgingReturnsPanel.js';
import { LotExpiryPanel } from './LotExpiryPanel.js';
import { ShrinkagePanel } from './ShrinkagePanel.js';
import { ReplenishmentPanel } from './ReplenishmentPanel.js';

type ReportType = 'SALES_CUSTOMER' | 'SALES_REGISTER' | 'DEBT_PAYMENTS' | 'INVENTORY_VALUATION' | 'NEGATIVE_STOCK' | 'AGING_RETURNS' | 'LOT_EXPIRY' | 'SHRINKAGE' | 'REPLENISHMENT';

const toLocalDMYString = (d: Date): string => {
  const day = String(d.getDate()).padStart(2, '0');
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const y = d.getFullYear();
  return `${day}/${m}/${y}`;
};

export const ReportsTab: React.FC = () => {
  const [activeReport, setActiveReport] = useState<ReportType>('SALES_CUSTOMER');

  // Dates in DD/MM/YYYY format (default last 30 days)
  const [startDate, setStartDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return toLocalDMYString(d);
  });
  const [endDate, setEndDate] = useState(() => toLocalDMYString(new Date()));

  // Search filter inside table
  const [searchFilter, setSearchFilter] = useState('');

  // Report data states
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [salesByCustomerData, setSalesByCustomerData] = useState<any>(null);
  const [salesByRegisterData, setSalesByRegisterData] = useState<any>(null);
  const [debtPaymentsData, setDebtPaymentsData] = useState<any>(null);
  const [inventoryValuationData, setInventoryValuationData] = useState<any>(null);
  const [negativeStockData, setNegativeStockData] = useState<any>(null);
  const [originOverview, setOriginOverview] = useState<{
    pending?: any;
    stock?: any;
    sales?: any;
    purchases?: any;
  }>({});
  const [fiscalOriginEnabled, setFiscalOriginEnabled] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const from = parseDateToISO(startDate);
    const to = parseDateToISO(endDate);
    const load = async () => {
      try {
        const shopRes = await fetch('/api/settings/shop');
        const shop = shopRes.ok ? await shopRes.json() : null;
        const enabled = String(shop?.fiscal_origin_mode || 'LEGACY').toUpperCase() === 'ENABLED';
        if (cancelled) return;
        setFiscalOriginEnabled(enabled);
        if (!enabled) {
          setOriginOverview({});
          return;
        }
        const [pending, stock, sales, purchases] = await Promise.all([
          fetch('/api/reports/pending-invoices').then(r => r.ok ? r.json() : null),
          fetch('/api/reports/stock-origin').then(r => r.ok ? r.json() : null),
          from && to ? fetch(`/api/reports/sales-origin?from=${from}&to=${to}`).then(r => r.ok ? r.json() : null) : null,
          from && to ? fetch(`/api/reports/purchases-origin?from=${from}&to=${to}`).then(r => r.ok ? r.json() : null) : null
        ]);
        if (!cancelled) setOriginOverview({ pending, stock, sales, purchases });
      } catch {
        if (!cancelled) setOriginOverview({});
      }
    };
    void load();
    return () => { cancelled = true; };
  }, [startDate, endDate]);

  const fetchReportData = async () => {
    if (activeReport === 'AGING_RETURNS' || activeReport === 'LOT_EXPIRY' || activeReport === 'SHRINKAGE' || activeReport === 'REPLENISHMENT') return;
    if (activeReport !== 'INVENTORY_VALUATION') {
      const isoStart = parseDateToISO(startDate);
      const isoEnd = parseDateToISO(endDate);
      if (!isoStart || !isoEnd) {
        // While typing incomplete date, skip automatic fetch
        return;
      }
    }
    setLoading(true);
    setFetchError(null);
    try {
      if (activeReport === 'SALES_CUSTOMER') {
        const res = await fetch(`/api/reports/sales-by-customer?start_date=${encodeURIComponent(startDate)}&end_date=${encodeURIComponent(endDate)}`);
        if (res.ok) setSalesByCustomerData(await res.json());
        else {
          const errData = await res.json().catch(() => ({}));
          setFetchError(errData.error || `Erreur chargement rapport (${res.status})`);
        }
      } else if (activeReport === 'SALES_REGISTER') {
        const res = await fetch(`/api/reports/sales-by-register?start_date=${encodeURIComponent(startDate)}&end_date=${encodeURIComponent(endDate)}`);
        if (res.ok) setSalesByRegisterData(await res.json());
        else {
          const errData = await res.json().catch(() => ({}));
          setFetchError(errData.error || `Erreur chargement rapport (${res.status})`);
        }
      } else if (activeReport === 'DEBT_PAYMENTS') {
        const res = await fetch(`/api/reports/customer-debt-payments?start_date=${encodeURIComponent(startDate)}&end_date=${encodeURIComponent(endDate)}`);
        if (res.ok) setDebtPaymentsData(await res.json());
        else {
          const errData = await res.json().catch(() => ({}));
          setFetchError(errData.error || `Erreur chargement rapport (${res.status})`);
        }
      } else if (activeReport === 'INVENTORY_VALUATION') {
        const res = await fetch('/api/reports/inventory-valuation');
        if (res.ok) setInventoryValuationData(await res.json());
        else {
          const errData = await res.json().catch(() => ({}));
          setFetchError(errData.error || `Erreur chargement rapport (${res.status})`);
        }
      } else if (activeReport === 'NEGATIVE_STOCK') {
        const res = await fetch('/api/reports/negative-stock');
        if (res.ok) setNegativeStockData(await res.json());
        else {
          const errData = await res.json().catch(() => ({}));
          setFetchError(errData.error || `Erreur chargement rapport (${res.status})`);
        }
      }
    } catch (err: any) {
      console.error('Error fetching report:', err);
      setFetchError(err.message || 'Error fetching report');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchReportData();
  }, [activeReport, startDate, endDate]);

  const handleQuickDate = (type: 'TODAY' | 'LAST_7' | 'THIS_MONTH' | 'LAST_30' | 'THIS_YEAR' | 'ALL_TIME') => {
    const now = new Date();
    const todayStr = toLocalDMYString(now);
    if (type === 'TODAY') {
      setStartDate(todayStr);
      setEndDate(todayStr);
    } else if (type === 'LAST_7') {
      const d = new Date();
      d.setDate(d.getDate() - 7);
      setStartDate(toLocalDMYString(d));
      setEndDate(todayStr);
    } else if (type === 'THIS_MONTH') {
      const firstDay = toLocalDMYString(new Date(now.getFullYear(), now.getMonth(), 1));
      setStartDate(firstDay);
      setEndDate(todayStr);
    } else if (type === 'LAST_30') {
      const d = new Date();
      d.setDate(d.getDate() - 30);
      setStartDate(toLocalDMYString(d));
      setEndDate(todayStr);
    } else if (type === 'THIS_YEAR') {
      const firstDay = toLocalDMYString(new Date(now.getFullYear(), 0, 1));
      setStartDate(firstDay);
      setEndDate(todayStr);
    } else if (type === 'ALL_TIME') {
      setStartDate('01/01/2020');
      setEndDate(todayStr);
    }
  };

  // CSV Export Dispatcher
  const handleExportCsv = () => {
    const fileStart = startDate.replace(/\//g, '-');
    const fileEnd = endDate.replace(/\//g, '-');
    if (activeReport === 'SALES_CUSTOMER') {
      const rows = (salesByCustomerData?.customer_sales || []).map((c: any) => [
        c.customer_name,
        c.customer_phone || '—',
        c.sale_count,
        Number(c.gross_ttc ?? c.total_ttc ?? 0).toFixed(3),
        Number(c.refunded_amount || 0).toFixed(3),
        Number(c.net_ttc ?? c.total_ttc ?? 0).toFixed(3),
        Number(c.cash_paid || 0).toFixed(3),
        Number(c.wallet_paid || 0).toFixed(3),
        Number(c.credit_amount || 0).toFixed(3)
      ]);
      exportToCsv(
        `sales_by_customer_${fileStart}_to_${fileEnd}`,
        ['Client', 'Téléphone', 'Nb Ventes', 'Total Brut (DT)', 'Remboursé (DT)', 'Total Net (DT)', 'Espèces (DT)', 'Portefeuille (DT)', 'Crédit (DT)'],
        rows
      );
    } else if (activeReport === 'SALES_REGISTER') {
      const rows = (salesByRegisterData?.register_sales || []).map((r: any) => [
        r.counter_name,
        r.session_count,
        r.sale_count,
        Number(r.gross_ttc ?? r.total_ttc ?? 0).toFixed(3),
        Number(r.refunded_amount || 0).toFixed(3),
        Number(r.net_ttc ?? r.total_ttc ?? 0).toFixed(3),
        Number(r.cash_paid || 0).toFixed(3),
        Number(r.wallet_paid || 0).toFixed(3),
        Number(r.credit_amount || 0).toFixed(3)
      ]);
      exportToCsv(
        `sales_by_register_${fileStart}_to_${fileEnd}`,
        ['Caisse / Poste', 'Nb Sessions', 'Nb Ventes', 'Total Brut (DT)', 'Remboursé (DT)', 'Volume Net (DT)', 'Espèces (DT)', 'Portefeuille (DT)', 'Crédit (DT)'],
        rows
      );
    } else if (activeReport === 'DEBT_PAYMENTS') {
      const rows = (debtPaymentsData?.payments || []).map((p: any) => [
        formatDateTime(p.date),
        p.customer_name,
        p.customer_phone || '—',
        Number(p.amount || 0).toFixed(3),
        p.payment_method,
        p.notes || '—'
      ]);
      exportToCsv(
        `debt_payments_${fileStart}_to_${fileEnd}`,
        ['Date', 'Client', 'Téléphone', 'Montant Réglé (DT)', 'Mode de Paiement', 'Notes'],
        rows
      );
    } else if (activeReport === 'INVENTORY_VALUATION') {
      const productRows = (inventoryValuationData?.products || []).map((p: any) => [
        p.name,
        p.category,
        'Produit Fini / SKU',
        p.stock_quantity,
        Number(p.unit_cost || 0).toFixed(3),
        Number(p.line_cost_valuation || 0).toFixed(3),
        Number(p.retail_price || 0).toFixed(3),
        Number(p.line_retail_valuation || 0).toFixed(3)
      ]);
      const materialRows = (inventoryValuationData?.materials || []).map((m: any) => [
        m.name,
        m.category,
        `Matière Première (${m.unit})`,
        m.stock_quantity,
        Number(m.unit_cost || 0).toFixed(3),
        Number(m.line_cost_valuation || 0).toFixed(3),
        '—',
        '—'
      ]);
      exportToCsv(
        `inventory_valuation_${new Date().toISOString().slice(0, 10)}`,
        ['Désignation', 'Catégorie', 'Type', 'Stock Actuel', 'Coût Unitaire (DT)', 'Valeur Coût Total (DT)', 'Prix Vente Détail (DT)', 'Valeur Stock Détail (DT)'],
        [...productRows, ...materialRows]
      );
    } else if (activeReport === 'NEGATIVE_STOCK') {
      const productRows = (negativeStockData?.products || []).map((p: any) => [
        p.name,
        p.category,
        p.product_name || '—',
        p.size_label || '—',
        Number(p.stock_quantity || 0).toFixed(3),
        Number(p.unit_cost || 0).toFixed(3),
        Number(p.stock_cost_value || 0).toFixed(3),
        p.stock_policy || 'ALLOW_NEGATIVE'
      ]);
      const materialRows = (negativeStockData?.materials || []).map((m: any) => [
        m.name,
        m.category,
        '—',
        m.unit || '—',
        Number(m.stock_quantity || 0).toFixed(3),
        Number(m.unit_cost || 0).toFixed(3),
        Number(m.stock_cost_value || 0).toFixed(3),
        '—'
      ]);
      exportToCsv(
        `negative_stock_${new Date().toISOString().slice(0, 10)}`,
        ['Désignation', 'Catégorie', 'Produit / SKU', 'Unité', 'Stock Négatif', 'Coût Unitaire (DT)', 'Impact Valeur (DT)', 'Politique'],
        [...productRows, ...materialRows]
      );
    }
  };

  const renderFinancialCharts = () => {
    if (activeReport === 'SALES_CUSTOMER' && salesByCustomerData?.summary) {
      const summary = salesByCustomerData.summary;
      const totalTtc = summary.total_ttc || 0;
      const cashAmount = summary.total_cash || 0;
      const walletAmount = summary.total_wallet || 0;
      const creditAmount = summary.total_credit || 0;

      const cashPct = totalTtc > 0 ? Math.min(100, Math.round((cashAmount / totalTtc) * 100)) : 0;
      const walletPct = totalTtc > 0 ? Math.min(100, Math.round((walletAmount / totalTtc) * 100)) : 0;
      const creditPct = totalTtc > 0 ? Math.max(0, 100 - cashPct - walletPct) : 0;
      const liquidityRate = totalTtc > 0 ? (((cashAmount + walletAmount) / totalTtc) * 100).toFixed(1) : '100.0';

      const topCustomers = (salesByCustomerData.customer_sales || [])
        .slice(0, 5)
        .filter((c: any) => (c.net_ttc ?? c.total_ttc) > 0);
      const maxCustAmount = topCustomers.length > 0 ? Math.max(...topCustomers.map((c: any) => c.net_ttc ?? c.total_ttc)) : 1;

      return (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* 1. Settlement Distribution & Liquidity Rate (Lumina SVG Donut & breakdown) */}
          <div className="lg:col-span-6 bg-surface-container p-5 rounded-2xl shadow-md border border-surface-container-highest/60 flex flex-col justify-between space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary">
                  <PieChart className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-xs font-headline font-bold text-on-surface uppercase tracking-wider">Modes de Règlement</h3>
                  <p className="text-[11px] text-on-surface-variant">Ventilation comptant vs différé</p>
                </div>
              </div>
              <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
                Number(liquidityRate) >= 80 ? 'bg-primary/15 text-primary' : Number(liquidityRate) >= 60 ? 'bg-secondary/15 text-secondary' : 'bg-tertiary/15 text-tertiary'
              }`}>
                {liquidityRate}% Encaissé Immédiat
              </span>
            </div>

            {/* Dynamic SVG Donut Chart */}
            <div className="flex flex-col sm:flex-row items-center justify-around gap-4 py-1">
              <div className="relative w-36 h-36 flex items-center justify-center shrink-0">
                <svg className="w-full h-full -rotate-90" viewBox="0 0 120 120">
                  <circle cx="60" cy="60" fill="transparent" r="48" stroke="#171f33" strokeWidth="12" />
                  {cashPct > 0 && (
                    <circle
                      cx="60"
                      cy="60"
                      fill="transparent"
                      r="48"
                      stroke="#4edea3"
                      strokeWidth="12"
                      strokeDasharray={`${(cashPct / 100) * 301.6} 301.6`}
                      strokeDashoffset="0"
                      className="transition-all duration-500"
                    />
                  )}
                  {walletPct > 0 && (
                    <circle
                      cx="60"
                      cy="60"
                      fill="transparent"
                      r="48"
                      stroke="#c0c1ff"
                      strokeWidth="12"
                      strokeDasharray={`${(walletPct / 100) * 301.6} 301.6`}
                      strokeDashoffset={`-${(cashPct / 100) * 301.6}`}
                      className="transition-all duration-500"
                    />
                  )}
                  {creditPct > 0 && (
                    <circle
                      cx="60"
                      cy="60"
                      fill="transparent"
                      r="48"
                      stroke="#ffb95f"
                      strokeWidth="12"
                      strokeDasharray={`${(creditPct / 100) * 301.6} 301.6`}
                      strokeDashoffset={`-${((cashPct + walletPct) / 100) * 301.6}`}
                      className="transition-all duration-500"
                    />
                  )}
                </svg>
                <div className="absolute flex flex-col items-center justify-center text-center">
                  <span className="font-headline font-bold text-lg text-on-surface leading-tight">{liquidityRate}%</span>
                  <span className="text-[10px] text-primary uppercase font-bold tracking-wider">Encaissé</span>
                </div>
              </div>

              {/* Detail Breakdown List */}
              <div className="flex-1 w-full space-y-2">
                <div className="flex items-center justify-between p-2 rounded-lg bg-surface-container-high/40 hover:bg-surface-container-high/80 transition-colors">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-primary shadow-[0_0_8px_rgba(78,222,163,0.5)]"></span>
                    <span className="text-xs font-semibold text-on-surface">Espèces</span>
                  </div>
                  <div className="text-right">
                    <span className="font-mono text-xs font-bold text-on-surface">{formatMoney(cashAmount)}</span>
                    <span className="text-[11px] text-on-surface-variant ml-1.5">({cashPct}%)</span>
                  </div>
                </div>

                <div className="flex items-center justify-between p-2 rounded-lg bg-surface-container-high/40 hover:bg-surface-container-high/80 transition-colors">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-secondary shadow-[0_0_8px_rgba(192,193,255,0.5)]"></span>
                    <span className="text-xs font-semibold text-on-surface">Portefeuille</span>
                  </div>
                  <div className="text-right">
                    <span className="font-mono text-xs font-bold text-on-surface">{formatMoney(walletAmount)}</span>
                    <span className="text-[11px] text-on-surface-variant ml-1.5">({walletPct}%)</span>
                  </div>
                </div>

                <div className="flex items-center justify-between p-2 rounded-lg bg-surface-container-high/40 hover:bg-surface-container-high/80 transition-colors">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-tertiary shadow-[0_0_8px_rgba(255,185,95,0.5)]"></span>
                    <span className="text-xs font-semibold text-on-surface">À Crédit (Dû)</span>
                  </div>
                  <div className="text-right">
                    <span className="font-mono text-xs font-bold text-on-surface">{formatMoney(creditAmount)}</span>
                    <span className="text-[11px] text-on-surface-variant ml-1.5">({creditPct}%)</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between text-[11px] text-on-surface-variant font-medium pt-1 border-t border-surface-container-highest/60">
              <span>Flux total analysé</span>
              <span className="font-headline font-bold text-primary text-xs">{formatMoney(totalTtc)}</span>
            </div>
          </div>

          {/* 2. Top 5 Revenue Contributing Clients Bar Chart */}
          <div className="lg:col-span-6 bg-surface-container p-5 rounded-2xl shadow-md border border-surface-container-highest/60 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-secondary/10 border border-secondary/20 flex items-center justify-center text-secondary">
                  <TrendingUp className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-xs font-headline font-bold text-on-surface uppercase tracking-wider">Top 5 Clients en Volume</h3>
                  <p className="text-[11px] text-on-surface-variant">Classement selon le chiffre d'affaires net</p>
                </div>
              </div>
              <span className="text-[11px] text-on-surface-variant font-semibold">TND</span>
            </div>

            <div className="space-y-3 pt-1">
              {topCustomers.map((cust: any, index: number) => {
                const amount = cust.net_ttc ?? cust.total_ttc ?? 0;
                const percentOfMax = maxCustAmount > 0 ? Math.round((amount / maxCustAmount) * 100) : 0;
                return (
                  <div key={cust.customer_id} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2 truncate max-w-[65%]">
                        <span className="w-5 h-5 rounded-full bg-surface-container-high text-on-surface font-mono font-bold text-[10px] flex items-center justify-center shrink-0 border border-surface-container-highest">
                          {index + 1}
                        </span>
                        <span className="font-bold text-on-surface truncate">{cust.customer_name}</span>
                        <span className="text-[11px] text-on-surface-variant shrink-0">({cust.sale_count} v.)</span>
                      </div>
                      <span className="font-mono font-bold text-primary tabular-nums">{formatMoney(amount)}</span>
                    </div>
                    <div className="h-2 w-full bg-surface-container-highest/60 rounded-full overflow-hidden">
                      <div
                        style={{ width: `${Math.max(4, percentOfMax)}%` }}
                        className="h-full bg-gradient-to-r from-primary to-emerald-400 rounded-full transition-all duration-500 shadow-[0_0_10px_rgba(78,222,163,0.3)]"
                      />
                    </div>
                  </div>
                );
              })}

              {topCustomers.length === 0 && (
                <div className="p-6 text-center text-on-surface-variant text-xs font-medium">
                  Aucun volume de vente enregistré pour cette période.
                </div>
              )}
            </div>
          </div>
        </div>
      );
    }

    if (activeReport === 'SALES_REGISTER' && salesByRegisterData?.summary) {
      const summary = salesByRegisterData.summary;
      const totalTtc = summary.total_ttc || 0;
      const cashAmount = summary.total_cash || 0;
      const creditAmount = summary.total_credit || 0;
      const cashPct = totalTtc > 0 ? Math.min(100, Math.round((cashAmount / totalTtc) * 100)) : 0;
      const creditPct = totalTtc > 0 ? Math.max(0, 100 - cashPct) : 0;

      const registerRows = (salesByRegisterData.register_sales || []);
      const maxReg = registerRows.length > 0 ? Math.max(...registerRows.map((r: any) => r.total_ttc || 0)) : 1;

      return (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-6 bg-surface-container p-5 rounded-2xl shadow-md border border-surface-container-highest/60 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary">
                  <PieChart className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-xs font-headline font-bold text-on-surface uppercase tracking-wider">Répartition Caisses (Comptant vs Crédit)</h3>
                  <p className="text-[11px] text-on-surface-variant">Volume total perçu aux comptoirs (TND)</p>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <div className="h-3 w-full bg-surface-container-highest/60 rounded-full overflow-hidden flex shadow-inner">
                <div style={{ width: `${cashPct}%` }} className="bg-primary hover:bg-emerald-300 transition-all cursor-pointer" title={`Espèces: ${cashPct}%`} />
                <div style={{ width: `${creditPct}%` }} className="bg-tertiary hover:bg-amber-300 transition-all cursor-pointer" title={`Crédit: ${creditPct}%`} />
              </div>
              <div className="flex items-center justify-between text-[11px] text-on-surface-variant font-medium">
                <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-primary"></span> Espèces : {formatMoney(cashAmount)} ({cashPct}%)</span>
                <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-tertiary"></span> Crédit : {formatMoney(creditAmount)} ({creditPct}%)</span>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6 bg-surface-container p-5 rounded-2xl shadow-md border border-surface-container-highest/60 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-secondary/10 border border-secondary/20 flex items-center justify-center text-secondary">
                  <Layers className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-xs font-headline font-bold text-on-surface uppercase tracking-wider">Activité par Poste de Caisse</h3>
                  <p className="text-[11px] text-on-surface-variant">Volume réalisé par caisse</p>
                </div>
              </div>
            </div>

            <div className="space-y-3">
              {registerRows.map((reg: any, i: number) => {
                const pct = maxReg > 0 ? Math.round((reg.total_ttc / maxReg) * 100) : 0;
                return (
                  <div key={i} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-on-surface">{reg.counter_name}</span>
                      <span className="font-mono font-bold text-primary">{formatMoney(reg.total_ttc)}</span>
                    </div>
                    <div className="h-2 w-full bg-surface-container-highest/60 rounded-full overflow-hidden">
                      <div style={{ width: `${Math.max(4, pct)}%` }} className="h-full bg-primary rounded-full" />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      );
    }

    if (activeReport === 'INVENTORY_VALUATION' && inventoryValuationData?.summary) {
      const summary = inventoryValuationData.summary;
      const grandTotalCost = summary.grand_total_cost_valuation || 0;
      const matCost = summary.material_cost_valuation || 0;
      const prodCost = summary.product_cost_valuation || 0;
      const retailVal = summary.product_retail_valuation || 0;
      const potentialMargin = Math.max(0, retailVal - prodCost);

      const matPct = grandTotalCost > 0 ? Math.round((matCost / grandTotalCost) * 100) : 0;
      const prodPct = grandTotalCost > 0 ? 100 - matPct : 0;

      return (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-6 bg-surface-container p-5 rounded-2xl shadow-md border border-surface-container-highest/60 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-secondary/10 border border-secondary/20 flex items-center justify-center text-secondary">
                  <PieChart className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-xs font-headline font-bold text-on-surface uppercase tracking-wider">Répartition Actif Stock (Coût)</h3>
                  <p className="text-[11px] text-on-surface-variant">Matières premières vs Produits finis</p>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <div className="h-3 w-full bg-surface-container-highest/60 rounded-full overflow-hidden flex shadow-inner">
                <div style={{ width: `${prodPct}%` }} className="bg-secondary hover:bg-secondary/90 transition-all cursor-pointer" title={`Produits Finis: ${prodPct}%`} />
                <div style={{ width: `${matPct}%` }} className="bg-tertiary hover:bg-tertiary/90 transition-all cursor-pointer" title={`Matières Premières: ${matPct}%`} />
              </div>
              <div className="flex items-center justify-between text-[11px] text-on-surface-variant font-medium">
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-secondary"></span>
                  Produits : {formatMoney(prodCost)} ({prodPct}%)
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-tertiary"></span>
                  Matières : {formatMoney(matCost)} ({matPct}%)
                </span>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6 bg-surface-container p-5 rounded-2xl shadow-md border border-surface-container-highest/60 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary">
                  <TrendingUp className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-xs font-headline font-bold text-on-surface uppercase tracking-wider">Potentiel Commercial & Marge Brute</h3>
                  <p className="text-[11px] text-on-surface-variant">Valeur vente au détail estimée vs coût de revient</p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-1">
              <div className="p-3 rounded-xl bg-surface-container-high/60 border border-surface-container-highest/60">
                <span className="text-[10px] text-on-surface-variant font-bold block uppercase tracking-wider">Chiffre d'Affaires Potentiel</span>
                <span className="font-headline font-bold text-on-surface text-base">{formatMoney(retailVal)}</span>
              </div>
              <div className="p-3 rounded-xl bg-primary/10 border border-primary/20">
                <span className="text-[10px] text-primary font-bold block uppercase tracking-wider">Marge Brute Estimée</span>
                <span className="font-headline font-bold text-primary text-base">+{formatMoney(potentialMargin)}</span>
              </div>
            </div>
          </div>
        </div>
      );
    }

    if (activeReport === 'DEBT_PAYMENTS' && debtPaymentsData?.summary) {
      const summary = debtPaymentsData.summary;
      const totalPaid = summary.total_amount_paid || 0;
      const payments = debtPaymentsData.payments || [];
      const paymentCount = summary.total_payments_count || payments.length;
      const avgPayment = paymentCount > 0 ? (totalPaid / paymentCount) : 0;

      // Group payments by customer to see top debt-clearing customers
      const custRepayments: Record<string, { name: string; amount: number; count: number }> = {};
      payments.forEach((p: any) => {
        const key = p.customer_id || p.customer_name;
        if (!custRepayments[key]) {
          custRepayments[key] = { name: p.customer_name, amount: 0, count: 0 };
        }
        custRepayments[key].amount += Number(p.amount || 0);
        custRepayments[key].count += 1;
      });
      const topDebtors = Object.values(custRepayments).sort((a, b) => b.amount - a.amount).slice(0, 5);
      const maxDebtor = topDebtors.length > 0 ? topDebtors[0].amount : 1;

      // Group payments by payment method
      const methodTotals: Record<string, number> = {};
      payments.forEach((p: any) => {
        const m = (p.payment_method || 'ESPECES').toUpperCase();
        methodTotals[m] = (methodTotals[m] || 0) + Number(p.amount || 0);
      });
      const sortedMethods = Object.entries(methodTotals).sort((a, b) => b[1] - a[1]);

      return (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Recovery Performance & Average Ticket */}
          <div className="lg:col-span-6 bg-surface-container p-5 rounded-2xl shadow-md border border-surface-container-highest/60 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary">
                  <TrendingUp className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-xs font-headline font-bold text-on-surface uppercase tracking-wider">Efficacité de Recouvrement</h3>
                  <p className="text-[11px] text-on-surface-variant">Moyenne par encaissement et cadence (TND)</p>
                </div>
              </div>
              <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-primary/15 text-primary">
                {paymentCount} Règlements
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-1">
              <div className="p-3 rounded-xl bg-primary/10 border border-primary/20">
                <span className="text-[10px] text-primary font-bold block uppercase tracking-wider">Total Encaissé</span>
                <span className="font-headline font-bold text-primary text-base">{formatMoney(totalPaid)}</span>
                <span className="text-[10px] text-primary/80 block mt-0.5">Créances apurées</span>
              </div>
              <div className="p-3 rounded-xl bg-secondary/10 border border-secondary/20">
                <span className="text-[10px] text-secondary font-bold block uppercase tracking-wider">Ticket Moyen Règlement</span>
                <span className="font-headline font-bold text-secondary text-base">{formatMoney(avgPayment)}</span>
                <span className="text-[10px] text-secondary/80 block mt-0.5">Par opération</span>
              </div>
            </div>

            {/* Methods Breakdown */}
            {sortedMethods.length > 0 && (
              <div className="pt-2 space-y-1.5 border-t border-surface-container-highest/60">
                <span className="text-[10px] text-on-surface-variant font-bold uppercase tracking-wider block">Modes de Règlements</span>
                <div className="flex flex-wrap gap-2">
                  {sortedMethods.map(([method, amt]) => (
                    <span key={method} className="px-2.5 py-1 rounded-lg bg-surface-container-high border border-surface-container-highest/80 text-[11px] font-semibold text-on-surface flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-primary"></span>
                      <span>{paymentMethodDisplayLabel(method)}: <strong>{formatMoney(amt)}</strong></span>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Top 5 Repaying Customers */}
          <div className="lg:col-span-6 bg-surface-container p-5 rounded-2xl shadow-md border border-surface-container-highest/60 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-secondary/10 border border-secondary/20 flex items-center justify-center text-secondary">
                  <Users className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-xs font-headline font-bold text-on-surface uppercase tracking-wider">Top Clients en Recouvrement</h3>
                  <p className="text-[11px] text-on-surface-variant">Montants des créances remboursées</p>
                </div>
              </div>
              <span className="text-[11px] text-on-surface-variant font-semibold">TND</span>
            </div>

            <div className="space-y-3 pt-1">
              {topDebtors.map((debtor, index) => {
                const percentOfMax = maxDebtor > 0 ? Math.round((debtor.amount / maxDebtor) * 100) : 0;
                return (
                  <div key={debtor.name} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2 truncate max-w-[65%]">
                        <span className="w-5 h-5 rounded-full bg-surface-container-high text-on-surface font-mono font-bold text-[10px] flex items-center justify-center shrink-0 border border-surface-container-highest">
                          {index + 1}
                        </span>
                        <span className="font-bold text-on-surface truncate">{debtor.name}</span>
                        <span className="text-[11px] text-on-surface-variant shrink-0">({debtor.count} règ.)</span>
                      </div>
                      <span className="font-mono font-bold text-primary tabular-nums">{formatMoney(debtor.amount)}</span>
                    </div>
                    <div className="h-2 w-full bg-surface-container-highest/60 rounded-full overflow-hidden">
                      <div
                        style={{ width: `${Math.max(4, percentOfMax)}%` }}
                        className="h-full bg-gradient-to-r from-primary to-teal-400 rounded-full transition-all duration-500 shadow-[0_0_10px_rgba(78,222,163,0.3)]"
                      />
                    </div>
                  </div>
                );
              })}

              {topDebtors.length === 0 && (
                <div className="p-6 text-center text-on-surface-variant text-xs font-medium">
                  Aucun règlement de créance enregistré sur cette période.
                </div>
              )}
            </div>
          </div>
        </div>
      );
    }

    return null;
  };

  return (
    <div className="space-y-5 animate-in fade-in duration-200">
      {/* Top Header & Report Navigation */}
      <div className="flex flex-wrap justify-between items-center gap-4 bg-surface-container p-4 rounded-xl shadow-md border border-surface-container-highest/60">
        <div>
          <div className="flex items-center gap-2 text-on-surface-variant text-xs font-semibold uppercase tracking-wider mb-1">
            <span>Back-office</span>
            <span>/</span>
            <span className="text-primary font-bold">Pilotage Financier</span>
            <span>/</span>
            <span>Rapports &amp; Statistiques</span>
          </div>
          <h2 className="text-xl font-headline font-bold text-on-surface flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-primary" />
            Rapports Financiers &amp; Opérationnels
          </h2>
        </div>

        {/* Export CSV Button */}
        {activeReport !== 'AGING_RETURNS' && activeReport !== 'LOT_EXPIRY' && activeReport !== 'SHRINKAGE' && activeReport !== 'REPLENISHMENT' && (
          <button
            type="button"
            onClick={handleExportCsv}
            className="px-4 py-2 bg-primary-container hover:bg-primary text-on-primary-container font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-[0_0_20px_rgba(16,185,129,0.3)] transition-all shrink-0"
          >
            <Download className="w-4 h-4 stroke-[2.5]" />
            <span>Exporter CSV</span>
          </button>
        )}
      </div>

      {/* Fiscal origin overview: stock facturé / libre and pending invoices */}
      {(fiscalOriginEnabled && (originOverview.pending || originOverview.stock || originOverview.sales)) && (
        <div className="bg-surface-container border border-surface-container-highest/60 p-4 rounded-xl space-y-3">
          <div className="flex items-center gap-2 text-sm font-bold">
            <Package className="w-4 h-4 text-primary" />
            Stock facturé / stock libre — facturation différée
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <div className="rounded-lg bg-surface-container-high p-2.5">
              <div className="text-on-surface-variant">À facturer (TTC)</div>
              <div className="font-mono font-bold text-warning">{formatMoney(originOverview.pending?.totals?.remaining_ttc || 0)}</div>
              <div className="text-[10px] text-on-surface-variant">{originOverview.pending?.rows?.length || 0} ligne(s)</div>
            </div>
            <div className="rounded-lg bg-surface-container-high p-2.5">
              <div className="text-on-surface-variant">Stock facturé</div>
              <div className="font-mono font-bold text-success">{formatMoney(originOverview.stock?.totals?.invoice_value || 0)}</div>
              <div className="text-[10px] text-on-surface-variant">{originOverview.stock?.totals?.invoice_quantity || 0} unité(s)</div>
            </div>
            <div className="rounded-lg bg-surface-container-high p-2.5">
              <div className="text-on-surface-variant">Stock libre</div>
              <div className="font-mono font-bold text-info">{formatMoney(originOverview.stock?.totals?.libre_value || 0)}</div>
              <div className="text-[10px] text-on-surface-variant">{originOverview.stock?.totals?.libre_quantity || 0} unité(s)</div>
            </div>
            <div className="rounded-lg bg-surface-container-high p-2.5">
              <div className="text-on-surface-variant">Ventes comptoir</div>
              <div className="font-mono font-bold">{formatMoney(originOverview.sales?.ventes_comptoir?.total_ttc || 0)}</div>
              <div className="text-[10px] text-on-surface-variant">
                À facturer {formatMoney(originOverview.sales?.ventes_comptoir?.a_facturer_ttc || 0)} · hors {formatMoney(originOverview.sales?.ventes_comptoir?.hors_facturation_ttc || 0)}
              </div>
            </div>
          </div>
          {originOverview.purchases && (
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-lg bg-surface-container-high p-2.5">
                <div className="text-on-surface-variant">Achats avec facture</div>
                <div className="font-mono font-bold">{formatMoney(originOverview.purchases.with_invoice?.total_amount || 0)}</div>
              </div>
              <div className="rounded-lg bg-surface-container-high p-2.5">
                <div className="text-on-surface-variant">Achats sans facture</div>
                <div className="font-mono font-bold">{formatMoney(originOverview.purchases.without_invoice?.total_amount || 0)}</div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Sub-Reports Selector Tabs */}
      <div className="bg-surface-container border border-surface-container-highest/60 p-1.5 rounded-xl flex flex-wrap gap-1.5 text-xs font-semibold">
        <button
          type="button"
          onClick={() => setActiveReport('SALES_CUSTOMER')}
          className={`px-3.5 py-2 rounded-lg flex items-center gap-2 transition-all ${
            activeReport === 'SALES_CUSTOMER'
              ? 'bg-primary-container text-on-primary-container font-bold shadow-[0_0_15px_rgba(16,185,129,0.25)]'
              : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high'
          }`}
        >
          <Users className="w-4 h-4" />
          <span>1. Ventes par Client</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveReport('SALES_REGISTER')}
          className={`px-3.5 py-2 rounded-lg flex items-center gap-2 transition-all ${
            activeReport === 'SALES_REGISTER'
              ? 'bg-primary-container text-on-primary-container font-bold shadow-[0_0_15px_rgba(16,185,129,0.25)]'
              : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high'
          }`}
        >
          <Layers className="w-4 h-4" />
          <span>2. Ventes par Caisse</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveReport('DEBT_PAYMENTS')}
          className={`px-3.5 py-2 rounded-lg flex items-center gap-2 transition-all ${
            activeReport === 'DEBT_PAYMENTS'
              ? 'bg-primary-container text-on-primary-container font-bold shadow-[0_0_15px_rgba(16,185,129,0.25)]'
              : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high'
          }`}
        >
          <CreditCard className="w-4 h-4" />
          <span>3. Règlements Créances Clients</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveReport('INVENTORY_VALUATION')}
          className={`px-3.5 py-2 rounded-lg flex items-center gap-2 transition-all ${
            activeReport === 'INVENTORY_VALUATION'
              ? 'bg-primary-container text-on-primary-container font-bold shadow-[0_0_15px_rgba(16,185,129,0.25)]'
              : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high'
          }`}
        >
          <Package className="w-4 h-4" />
          <span>4. Valorisation du Stock</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveReport('NEGATIVE_STOCK')}
          className={`px-3.5 py-2 rounded-lg flex items-center gap-2 transition-all ${
            activeReport === 'NEGATIVE_STOCK'
              ? 'bg-tertiary-container text-on-tertiary-container font-bold shadow-[0_0_15px_rgba(255,185,95,0.25)]'
              : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high'
          }`}
        >
          <AlertTriangle className="w-4 h-4" />
          <span>5. Stock Négatif</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveReport('AGING_RETURNS')}
          className={`px-3.5 py-2 rounded-lg flex items-center gap-2 transition-all ${
            activeReport === 'AGING_RETURNS'
              ? 'bg-primary-container text-on-primary-container font-bold shadow-[0_0_15px_rgba(16,185,129,0.25)]'
              : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high'
          }`}
        >
          <PieChart className="w-4 h-4" />
          <span>6. Âges & Retours</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveReport('LOT_EXPIRY')}
          className={`px-3.5 py-2 rounded-lg flex items-center gap-2 transition-all ${
            activeReport === 'LOT_EXPIRY'
              ? 'bg-warning/20 text-warning font-bold shadow-[0_0_15px_rgba(255,185,95,0.25)]'
              : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high'
          }`}
        >
          <Clock className="w-4 h-4" />
          <span>7. Lots & Péremption</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveReport('SHRINKAGE')}
          className={`px-3.5 py-2 rounded-lg flex items-center gap-2 transition-all ${
            activeReport === 'SHRINKAGE'
              ? 'bg-error-container/40 text-error font-bold shadow-[0_0_15px_rgba(239,68,68,0.2)]'
              : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high'
          }`}
        >
          <TrendingDown className="w-4 h-4" />
          <span>8. Pertes & Démarque</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveReport('REPLENISHMENT')}
          className={`px-3.5 py-2 rounded-lg flex items-center gap-2 transition-all ${
            activeReport === 'REPLENISHMENT'
              ? 'bg-primary-container text-on-primary-container font-bold shadow-[0_0_15px_rgba(16,185,129,0.25)]'
              : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high'
          }`}
        >
          <PackageSearch className="w-4 h-4" />
          <span>9. Réapprovisionnement</span>
        </button>

      </div>

      {/* Filter Control Bar (only for time-ranged reports) */}
      {activeReport !== 'INVENTORY_VALUATION' && activeReport !== 'NEGATIVE_STOCK' && activeReport !== 'AGING_RETURNS' && activeReport !== 'LOT_EXPIRY' && activeReport !== 'SHRINKAGE' && activeReport !== 'REPLENISHMENT' && (
        <div className="bg-surface-container p-3.5 rounded-xl shadow-sm border border-surface-container-highest/60 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1.5 text-on-surface font-bold text-xs uppercase tracking-wider">
              <Calendar className="w-3.5 h-3.5 text-primary" />
              <span>Période (JJ/MM/AAAA) :</span>
            </div>

            <div className="relative flex items-center">
              <input
                type="text"
                placeholder="JJ/MM/AAAA"
                value={startDate}
                onChange={e => setStartDate(e.target.value)}
                maxLength={10}
                className="w-32 px-2.5 py-1.5 pr-8 bg-surface-container-lowest text-on-surface border border-surface-container-highest/60 rounded-lg text-xs font-mono font-semibold outline-none focus:ring-1 focus:ring-primary text-center"
                title="Date de début (JJ/MM/AAAA)"
                aria-label="Date de début"
              />
              <label className="absolute right-2 cursor-pointer text-on-surface-variant hover:text-primary transition-colors flex items-center justify-center" title="Choisir sur le calendrier">
                <Calendar className="w-3.5 h-3.5" />
                <input
                  type="date"
                  className="sr-only"
                  tabIndex={-1}
                  value={parseDateToISO(startDate) || ''}
                  onChange={e => {
                    if (e.target.value) {
                      const [y, m, d] = e.target.value.split('-');
                      setStartDate(`${d}/${m}/${y}`);
                    }
                  }}
                />
              </label>
            </div>
            <span className="text-on-surface-variant font-bold text-xs">au</span>
            <div className="relative flex items-center">
              <input
                type="text"
                placeholder="JJ/MM/AAAA"
                value={endDate}
                onChange={e => setEndDate(e.target.value)}
                maxLength={10}
                className="w-32 px-2.5 py-1.5 pr-8 bg-surface-container-lowest text-on-surface border border-surface-container-highest/60 rounded-lg text-xs font-mono font-semibold outline-none focus:ring-1 focus:ring-primary text-center"
                title="Date de fin (JJ/MM/AAAA)"
                aria-label="Date de fin"
              />
              <label className="absolute right-2 cursor-pointer text-on-surface-variant hover:text-primary transition-colors flex items-center justify-center" title="Choisir sur le calendrier">
                <Calendar className="w-3.5 h-3.5" />
                <input
                  type="date"
                  className="sr-only"
                  tabIndex={-1}
                  value={parseDateToISO(endDate) || ''}
                  onChange={e => {
                    if (e.target.value) {
                      const [y, m, d] = e.target.value.split('-');
                      setEndDate(`${d}/${m}/${y}`);
                    }
                  }}
                />
              </label>
            </div>

            {/* Quick date presets */}
            <div className="flex flex-wrap gap-1 pl-2 border-l border-surface-container-highest/60">
              <button
                type="button"
                onClick={() => handleQuickDate('TODAY')}
                className="px-2.5 py-1 bg-surface-container-high hover:bg-surface-bright text-on-surface-variant hover:text-on-surface rounded-lg text-xs font-semibold transition-all border border-surface-container-highest/50"
              >
                Aujourd'hui
              </button>
              <button
                type="button"
                onClick={() => handleQuickDate('LAST_7')}
                className="px-2.5 py-1 bg-surface-container-high hover:bg-surface-bright text-on-surface-variant hover:text-on-surface rounded-lg text-xs font-semibold transition-all border border-surface-container-highest/50"
              >
                7 derniers jours
              </button>
              <button
                type="button"
                onClick={() => handleQuickDate('THIS_MONTH')}
                className="px-2.5 py-1 bg-surface-container-high hover:bg-surface-bright text-on-surface-variant hover:text-on-surface rounded-lg text-xs font-semibold transition-all border border-surface-container-highest/50"
              >
                Ce mois
              </button>
              <button
                type="button"
                onClick={() => handleQuickDate('LAST_30')}
                className="px-2.5 py-1 bg-surface-container-high hover:bg-surface-bright text-on-surface-variant hover:text-on-surface rounded-lg text-xs font-semibold transition-all border border-surface-container-highest/50"
              >
                30 derniers jours
              </button>
              <button
                type="button"
                onClick={() => handleQuickDate('THIS_YEAR')}
                className="px-2.5 py-1 bg-surface-container-high hover:bg-surface-bright text-on-surface-variant hover:text-on-surface rounded-lg text-xs font-semibold transition-all border border-surface-container-highest/50"
              >
                Cette année
              </button>
              <button
                type="button"
                onClick={() => handleQuickDate('ALL_TIME')}
                className="px-2.5 py-1 bg-surface-container-high hover:bg-surface-bright text-on-surface-variant hover:text-on-surface rounded-lg text-xs font-semibold transition-all border border-surface-container-highest/50"
              >
                Tout l'historique
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface-variant" />
              <input
                type="text"
                placeholder="Rechercher dans le rapport..."
                value={searchFilter}
                onChange={e => setSearchFilter(e.target.value)}
                className="pl-8 pr-3 py-1.5 bg-surface-container-lowest text-on-surface placeholder:text-on-surface-variant border border-surface-container-highest/60 rounded-xl text-xs outline-none focus:ring-1 focus:ring-primary w-48 font-medium"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                const isoStart = parseDateToISO(startDate);
                const isoEnd = parseDateToISO(endDate);
                if (!isoStart || !isoEnd) {
                  setFetchError("Format de date invalide. Veuillez utiliser le format JJ/MM/AAAA (ex: 27/10/2026).");
                  return;
                }
                fetchReportData();
              }}
              className="p-2 rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface-variant hover:text-on-surface transition-colors border border-surface-container-highest/60"
              title="Actualiser"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-primary' : ''}`} />
            </button>
          </div>
        </div>
      )}

      {/* KPI Summary Cards */}
      {fetchError && (
        <div className="p-3 bg-error/10 text-error border border-error rounded-xl text-xs font-bold">
          {fetchError}
        </div>
      )}
      {activeReport === 'SALES_CUSTOMER' && salesByCustomerData?.summary && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="bg-surface-container p-3.5 rounded-xl shadow-md border border-surface-container-highest/60">
            <span className="text-on-surface-variant text-xs uppercase font-semibold block">Nombre de Ventes</span>
            <span className="font-headline font-bold text-on-surface text-xl">{salesByCustomerData.summary.total_sales_count}</span>
          </div>
          <div className="bg-surface-container p-3.5 rounded-xl shadow-md border border-surface-container-highest/60">
            <span className="text-on-surface-variant text-xs uppercase font-semibold block">Chiffre d'Affaires</span>
            <span className="font-headline font-bold text-primary text-xl tabular-nums">{formatMoney(salesByCustomerData.summary.total_ttc)}</span>
          </div>
          <div className="bg-surface-container p-3.5 rounded-xl shadow-md border border-surface-container-highest/60">
            <span className="text-on-surface-variant text-xs uppercase font-semibold block">Espèces Encaissées</span>
            <span className="font-headline font-bold text-success text-xl tabular-nums">{formatMoney(salesByCustomerData.summary.total_cash)}</span>
          </div>
          <div className="bg-surface-container p-3.5 rounded-xl shadow-md border border-surface-container-highest/60">
            <span className="text-on-surface-variant text-xs uppercase font-semibold block">Portefeuille Client</span>
            <span className="font-headline font-bold text-secondary text-xl tabular-nums">{formatMoney(salesByCustomerData.summary.total_wallet)}</span>
          </div>
          <div className="bg-surface-container p-3.5 rounded-xl shadow-md border border-surface-container-highest/60">
            <span className="text-on-surface-variant text-xs uppercase font-semibold block">Crédits Accordés</span>
            <span className="font-headline font-bold text-tertiary text-xl tabular-nums">{formatMoney(salesByCustomerData.summary.total_credit)}</span>
          </div>
        </div>
      )}

      {activeReport === 'SALES_REGISTER' && salesByRegisterData?.summary && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-surface-container p-3.5 rounded-xl shadow-md border border-surface-container-highest/60">
            <span className="text-on-surface-variant text-xs uppercase font-semibold block">Nombre de Ventes</span>
            <span className="font-headline font-bold text-on-surface text-xl">{salesByRegisterData.summary.total_sales_count}</span>
          </div>
          <div className="bg-surface-container p-3.5 rounded-xl shadow-md border border-surface-container-highest/60">
            <span className="text-on-surface-variant text-xs uppercase font-semibold block">Volume des Ventes</span>
            <span className="font-headline font-bold text-primary text-xl tabular-nums">{formatMoney(salesByRegisterData.summary.total_ttc)}</span>
          </div>
          <div className="bg-surface-container p-3.5 rounded-xl shadow-md border border-surface-container-highest/60">
            <span className="text-on-surface-variant text-xs uppercase font-semibold block">Total Espèces</span>
            <span className="font-headline font-bold text-success text-xl tabular-nums">{formatMoney(salesByRegisterData.summary.total_cash)}</span>
          </div>
          <div className="bg-surface-container p-3.5 rounded-xl shadow-md border border-surface-container-highest/60">
            <span className="text-on-surface-variant text-xs uppercase font-semibold block">Total Crédits</span>
            <span className="font-headline font-bold text-tertiary text-xl tabular-nums">{formatMoney(salesByRegisterData.summary.total_credit)}</span>
          </div>
        </div>
      )}

      {activeReport === 'DEBT_PAYMENTS' && debtPaymentsData?.summary && (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <div className="bg-surface-container p-3.5 rounded-xl shadow-md border border-surface-container-highest/60">
            <span className="text-on-surface-variant text-xs uppercase font-semibold block">Règlements Enregistrés</span>
            <span className="font-headline font-bold text-on-surface text-xl">{debtPaymentsData.summary.total_payments_count}</span>
          </div>
          <div className="bg-surface-container p-3.5 rounded-xl shadow-md border border-surface-container-highest/60 col-span-2">
            <span className="text-on-surface-variant text-xs uppercase font-semibold block">Total Créances Recouvrées</span>
            <span className="font-headline font-bold text-primary text-xl tabular-nums">{formatMoney(debtPaymentsData.summary.total_amount_paid)}</span>
          </div>
        </div>
      )}

      {activeReport === 'INVENTORY_VALUATION' && inventoryValuationData?.summary && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-surface-container p-3.5 rounded-xl shadow-md border border-surface-container-highest/60">
            <span className="text-on-surface-variant text-xs uppercase font-semibold block">Articles du Catalogue</span>
            <span className="font-headline font-bold text-on-surface text-base">
              {inventoryValuationData.summary.product_count} Articles • {inventoryValuationData.summary.material_count} Matières
            </span>
          </div>
          <div className="bg-surface-container p-3.5 rounded-xl shadow-md border border-surface-container-highest/60">
            <span className="text-on-surface-variant text-xs uppercase font-semibold block">Valeur Matières Premières</span>
            <span className="font-headline font-bold text-tertiary text-xl tabular-nums">{formatMoney(inventoryValuationData.summary.material_cost_valuation)}</span>
          </div>
          <div className="bg-surface-container p-3.5 rounded-xl shadow-md border border-surface-container-highest/60">
            <span className="text-on-surface-variant text-xs uppercase font-semibold block">Valeur Coût Produits</span>
            <span className="font-headline font-bold text-secondary text-xl tabular-nums">{formatMoney(inventoryValuationData.summary.product_cost_valuation)}</span>
          </div>
          <div className="bg-surface-container p-3.5 rounded-xl shadow-md border border-surface-container-highest/60">
            <span className="text-on-surface-variant text-xs uppercase font-semibold block">Valorisation Totale du Stock</span>
            <span className="font-headline font-bold text-primary text-xl tabular-nums">{formatMoney(inventoryValuationData.summary.grand_total_cost_valuation)}</span>
          </div>
        </div>
      )}

      {activeReport === 'NEGATIVE_STOCK' && negativeStockData?.summary && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-surface-container p-3.5 rounded-xl shadow-md border border-tertiary/30">
            <span className="text-on-surface-variant text-xs uppercase font-semibold block">Références Négatives</span>
            <span className="font-headline font-bold text-tertiary text-base">
              {negativeStockData.summary.product_count} Articles • {negativeStockData.summary.material_count} Matières
            </span>
          </div>
          <div className="bg-surface-container p-3.5 rounded-xl shadow-md border border-surface-container-highest/60">
            <span className="text-on-surface-variant text-xs uppercase font-semibold block">Unités Manquantes</span>
            <span className="font-headline font-bold text-on-surface text-xl tabular-nums">
              {Number(negativeStockData.summary.product_shortage_units || 0).toFixed(3)}
            </span>
          </div>
          <div className="bg-surface-container p-3.5 rounded-xl shadow-md border border-surface-container-highest/60">
            <span className="text-on-surface-variant text-xs uppercase font-semibold block">Impact Coût</span>
            <span className="font-headline font-bold text-tertiary text-xl tabular-nums">{formatMoney(negativeStockData.summary.grand_total_cost_impact)}</span>
          </div>
          <div className="bg-surface-container p-3.5 rounded-xl shadow-md border border-surface-container-highest/60">
            <span className="text-on-surface-variant text-xs uppercase font-semibold block">Ventes Signalées</span>
            <span className="font-headline font-bold text-secondary text-xl tabular-nums">{negativeStockData.recent_events?.length || 0}</span>
          </div>
        </div>
      )}

      {/* Modern Financial Visual Charts & Statistics */}
      {renderFinancialCharts()}

      {/* Main Report Data Tables */}
      {activeReport === 'AGING_RETURNS' ? (
        <AgingReturnsPanel />
      ) : activeReport === 'LOT_EXPIRY' ? (
        <LotExpiryPanel />
      ) : activeReport === 'SHRINKAGE' ? (
        <ShrinkagePanel />
      ) : activeReport === 'REPLENISHMENT' ? (
        <ReplenishmentPanel />
      ) : (
      <div className="rounded-xl bg-surface-container border border-surface-container-highest/60 shadow-xl overflow-hidden flex flex-col max-h-[calc(100vh-280px)]">
        {/* 1. SALES BY CUSTOMER TABLE */}
        {activeReport === 'SALES_CUSTOMER' && (
          <div className="overflow-x-auto overflow-y-auto flex-1">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-surface-container-high text-on-surface-variant z-10 shadow-xs border-b border-surface-container-highest/80 select-none">
                <tr className="font-semibold uppercase tracking-wider text-[11px]">
                  <th className="py-3 px-3.5">Client</th>
                  <th className="py-3 px-3">Téléphone</th>
                  <th className="py-3 px-3 text-center">Nb Ventes</th>
                  <th className="py-3 px-3 text-right">Total Brut</th>
                  <th className="py-3 px-3 text-right text-error">Remboursé</th>
                  <th className="py-3 px-3 text-right font-bold text-primary">Total Net</th>
                  <th className="py-3 px-3 text-right text-success">Espèces</th>
                  <th className="py-3 px-3 text-right text-secondary">Portefeuille</th>
                  <th className="py-3 px-3 text-right text-tertiary">Crédit (Dû)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-container-highest/40 text-on-surface">
                {(salesByCustomerData?.customer_sales || [])
                  .filter((c: any) => !searchFilter || (c.customer_name || '').toLowerCase().includes(searchFilter.toLowerCase()) || ((c.customer_phone || '').includes(searchFilter)))
                  .map((c: any) => (
                    <tr key={c.customer_id} className="hover:bg-surface-container-high/40 transition-colors">
                      <td className="py-2.5 px-3.5 font-bold text-on-surface">{c.customer_name}</td>
                      <td className="py-2.5 px-3 font-mono text-on-surface-variant">{c.customer_phone || '—'}</td>
                      <td className="py-2.5 px-3 text-center font-mono font-bold">{c.sale_count}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-on-surface-variant">{formatMoney(c.gross_ttc ?? c.total_ttc)}</td>
                      <td className="py-2.5 px-3 text-right font-mono text-error tabular-nums">{formatMoney(c.refunded_amount || 0)}</td>
                      <td className="py-2.5 px-3 text-right font-headline font-bold text-primary tabular-nums">{formatMoney(c.net_ttc ?? c.total_ttc)}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-success tabular-nums">{formatMoney(c.cash_paid)}</td>
                      <td className="py-2.5 px-3 text-right font-mono text-secondary tabular-nums">{formatMoney(c.wallet_paid)}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-tertiary tabular-nums">
                        {c.credit_amount > 0 ? formatMoney(c.credit_amount) : '0.000'}
                      </td>
                    </tr>
                  ))}
                {(!salesByCustomerData?.customer_sales || salesByCustomerData.customer_sales.length === 0) && (
                  <tr>
                    <td colSpan={9} className="p-8 text-center text-on-surface-variant">
                      Aucune vente trouvée pour la période sélectionnée.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* 2. SALES BY REGISTER TABLE */}
        {activeReport === 'SALES_REGISTER' && (
          <div className="overflow-x-auto overflow-y-auto flex-1">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-surface-container-high text-on-surface-variant z-10 shadow-xs border-b border-surface-container-highest/80 select-none">
                <tr className="font-semibold uppercase tracking-wider text-[11px]">
                  <th className="py-3 px-3.5">Caisse / Poste</th>
                  <th className="py-3 px-3 text-center">Sessions</th>
                  <th className="py-3 px-3 text-center">Nb Ventes</th>
                  <th className="py-3 px-3 text-right">Volume Brut</th>
                  <th className="py-3 px-3 text-right text-error">Remboursé</th>
                  <th className="py-3 px-3 text-right font-bold text-primary">Volume Net</th>
                  <th className="py-3 px-3 text-right text-success">Espèces</th>
                  <th className="py-3 px-3 text-right text-secondary">Portefeuille</th>
                  <th className="py-3 px-3 text-right text-tertiary">Crédit Accordé</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-container-highest/40 text-on-surface">
                {(salesByRegisterData?.register_sales || [])
                  .filter((r: any) => !searchFilter || (r.counter_name || '').toLowerCase().includes(searchFilter.toLowerCase()))
                  .map((r: any) => (
                    <tr key={r.counter_name} className="hover:bg-surface-container-high/40 transition-colors">
                      <td className="py-2.5 px-3.5 font-bold text-on-surface">{r.counter_name}</td>
                      <td className="py-2.5 px-3 text-center font-mono">{r.session_count}</td>
                      <td className="py-2.5 px-3 text-center font-mono font-bold text-on-surface">{r.sale_count}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-on-surface-variant">{formatMoney(r.gross_ttc ?? r.total_ttc)}</td>
                      <td className="py-2.5 px-3 text-right font-mono text-error tabular-nums">{formatMoney(r.refunded_amount || 0)}</td>
                      <td className="py-2.5 px-3 text-right font-headline font-bold text-primary tabular-nums">{formatMoney(r.net_ttc ?? r.total_ttc)}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-success tabular-nums">{formatMoney(r.cash_paid)}</td>
                      <td className="py-2.5 px-3 text-right font-mono text-secondary tabular-nums">{formatMoney(r.wallet_paid)}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-tertiary tabular-nums">{formatMoney(r.credit_amount)}</td>
                    </tr>
                  ))}
                {(!salesByRegisterData?.register_sales || salesByRegisterData.register_sales.length === 0) && (
                  <tr>
                    <td colSpan={9} className="p-8 text-center text-on-surface-variant">
                      Aucune vente de caisse trouvée pour la période sélectionnée.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* 3. CUSTOMER DEBT PAYMENTS TABLE */}
        {activeReport === 'DEBT_PAYMENTS' && (
          <div className="overflow-x-auto overflow-y-auto flex-1">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-surface-container-high text-on-surface-variant z-10 shadow-xs border-b border-surface-container-highest/80 select-none">
                <tr className="font-semibold uppercase tracking-wider text-[11px]">
                  <th className="py-3 px-3.5">Date de Paiement</th>
                  <th className="py-3 px-3">Client</th>
                  <th className="py-3 px-3">Téléphone</th>
                  <th className="py-3 px-3 text-right">Montant Réglé</th>
                  <th className="py-3 px-3">Mode de Paiement</th>
                  <th className="py-3 px-3">Notes / Réf.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-container-highest/40 text-on-surface">
                {(debtPaymentsData?.payments || [])
                  .filter((p: any) => !searchFilter || (p.customer_name || '').toLowerCase().includes(searchFilter.toLowerCase()) || ((p.notes || '').toLowerCase().includes(searchFilter.toLowerCase())))
                  .map((p: any) => (
                    <tr key={p.id} className="hover:bg-surface-container-high/40 transition-colors">
                      <td className="py-2.5 px-3.5 font-mono text-on-surface-variant">{formatDateTime(p.date)}</td>
                      <td className="py-2.5 px-3 font-bold text-on-surface">{p.customer_name}</td>
                      <td className="py-2.5 px-3 font-mono text-on-surface-variant">{p.customer_phone || '—'}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-primary tabular-nums">{formatMoney(p.amount)}</td>
                      <td className="py-2.5 px-3">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-primary/15 text-primary border border-primary/20">
                          {paymentMethodDisplayLabel(p.payment_method)}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-on-surface-variant">{p.notes || '—'}</td>
                    </tr>
                  ))}
                {(!debtPaymentsData?.payments || debtPaymentsData.payments.length === 0) && (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-on-surface-variant">
                      Aucun règlement de créance trouvé sur cette période.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* 4. INVENTORY VALUATION TABLE */}
        {activeReport === 'INVENTORY_VALUATION' && (
          <div className="overflow-x-auto overflow-y-auto flex-1">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-surface-container-high text-on-surface-variant z-10 shadow-xs border-b border-surface-container-highest/80 select-none">
                <tr className="font-semibold uppercase tracking-wider text-[11px]">
                  <th className="py-3 px-3.5">Désignation</th>
                  <th className="py-3 px-3">Catégorie</th>
                  <th className="py-3 px-3">Classification</th>
                  <th className="py-3 px-3 text-center">Stock</th>
                  <th className="py-3 px-3 text-right">Coût Unitaire</th>
                  <th className="py-3 px-3 text-right font-bold text-on-surface">Valeur Coût Total</th>
                  <th className="py-3 px-3 text-right">Prix Détail</th>
                  <th className="py-3 px-3 text-right text-primary">Valeur Vente Détail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-container-highest/40 text-on-surface">
                {/* Finished Products */}
                {(inventoryValuationData?.products || [])
                  .filter((p: any) => !searchFilter || (p.name || '').toLowerCase().includes(searchFilter.toLowerCase()) || ((p.category || '').toLowerCase().includes(searchFilter.toLowerCase())))
                  .map((p: any) => (
                    <tr key={`p-${p.id}`} className="hover:bg-surface-container-high/40 transition-colors">
                      <td className="py-2.5 px-3.5 font-bold text-on-surface">{p.name} {p.size_label && `(${p.size_label})`}</td>
                      <td className="py-2.5 px-3 text-on-surface-variant">{p.category}</td>
                      <td className="py-2.5 px-3">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-secondary/15 text-secondary border border-secondary/20">
                          PRODUIT FINI
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono font-bold text-on-surface">{p.stock_quantity}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-on-surface-variant">{formatMoney(p.unit_cost)}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-success tabular-nums">{formatMoney(p.line_cost_valuation)}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-on-surface-variant">{formatMoney(p.retail_price)}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-primary tabular-nums">{formatMoney(p.line_retail_valuation)}</td>
                    </tr>
                  ))}

                {/* Raw Materials */}
                {(inventoryValuationData?.materials || [])
                  .filter((m: any) => !searchFilter || (m.name || '').toLowerCase().includes(searchFilter.toLowerCase()) || ((m.category || '').toLowerCase().includes(searchFilter.toLowerCase())))
                  .map((m: any) => (
                    <tr key={`m-${m.id}`} className="hover:bg-surface-container-high/40 bg-surface-container-low/50 transition-colors">
                      <td className="py-2.5 px-3.5 font-bold text-on-surface">{m.name}</td>
                      <td className="py-2.5 px-3 text-on-surface-variant">{m.category}</td>
                      <td className="py-2.5 px-3">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-tertiary/15 text-tertiary border border-tertiary/20">
                          MATIÈRE ({m.unit})
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono font-bold text-on-surface">{m.stock_quantity} {m.unit}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-on-surface-variant">{formatMoney(m.unit_cost)}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-success tabular-nums">{formatMoney(m.line_cost_valuation)}</td>
                      <td className="py-2.5 px-3 text-right font-mono text-on-surface-variant">—</td>
                      <td className="py-2.5 px-3 text-right font-mono text-on-surface-variant">—</td>
                    </tr>
                  ))}

                {(!inventoryValuationData?.products || (inventoryValuationData.products.length === 0 && inventoryValuationData.materials?.length === 0)) && (
                  <tr>
                    <td colSpan={8} className="p-8 text-center text-on-surface-variant">
                      Aucun élément de stock trouvé.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
        {/* 5. NEGATIVE STOCK / INVENTORY DISCREPANCY */}
        {activeReport === 'NEGATIVE_STOCK' && (
          <div className="overflow-x-auto overflow-y-auto flex-1">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-surface-container-high text-on-surface-variant z-10 shadow-xs border-b border-surface-container-highest/80 select-none">
                <tr className="font-semibold uppercase tracking-wider text-[11px]">
                  <th className="py-3 px-3.5">Désignation</th>
                  <th className="py-3 px-3">Catégorie</th>
                  <th className="py-3 px-3">Type</th>
                  <th className="py-3 px-3 text-center">Stock</th>
                  <th className="py-3 px-3 text-right">Coût Unitaire</th>
                  <th className="py-3 px-3 text-right text-tertiary">Impact Valeur</th>
                  <th className="py-3 px-3 text-center">Politique</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-container-highest/40 text-on-surface">
                {(negativeStockData?.products || [])
                  .filter((p: any) => !searchFilter || (p.name || '').toLowerCase().includes(searchFilter.toLowerCase()) || (p.category || '').toLowerCase().includes(searchFilter.toLowerCase()))
                  .map((p: any) => (
                    <tr key={`np-${p.id}`} className="hover:bg-surface-container-high/40 transition-colors">
                      <td className="py-2.5 px-3.5 font-bold text-on-surface">
                        {p.name} {p.size_label && `(${p.size_label})`}
                        {p.product_name && p.product_name !== p.name && (
                          <span className="block text-[10px] font-normal text-on-surface-variant">{p.product_name}</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-on-surface-variant">{p.category}</td>
                      <td className="py-2.5 px-3">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-secondary/15 text-secondary border border-secondary/20">
                          PRODUIT
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono font-bold text-tertiary tabular-nums">
                        {Number(p.stock_quantity).toFixed(3)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-on-surface-variant">{formatMoney(p.unit_cost)}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-tertiary tabular-nums">{formatMoney(p.stock_cost_value)}</td>
                      <td className="py-2.5 px-3 text-center">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          p.stock_policy === 'BLOCK'
                            ? 'bg-error/15 text-error border-error/30'
                            : 'bg-surface-container-high text-on-surface-variant border-surface-container-highest/60'
                        }`}>
                          {p.stock_policy === 'BLOCK' ? 'BLOQUER' : 'AUTORISÉ'}
                        </span>
                      </td>
                    </tr>
                  ))}

                {(negativeStockData?.materials || [])
                  .filter((m: any) => !searchFilter || (m.name || '').toLowerCase().includes(searchFilter.toLowerCase()) || (m.category || '').toLowerCase().includes(searchFilter.toLowerCase()))
                  .map((m: any) => (
                    <tr key={`nm-${m.id}`} className="hover:bg-surface-container-high/40 bg-surface-container-low/50 transition-colors">
                      <td className="py-2.5 px-3.5 font-bold text-on-surface">{m.name}</td>
                      <td className="py-2.5 px-3 text-on-surface-variant">{m.category}</td>
                      <td className="py-2.5 px-3">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-tertiary/15 text-tertiary border border-tertiary/20">
                          MATIÈRE ({m.unit})
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono font-bold text-tertiary tabular-nums">
                        {Number(m.stock_quantity).toFixed(3)} {m.unit}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-on-surface-variant">{formatMoney(m.unit_cost)}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-tertiary tabular-nums">{formatMoney(m.stock_cost_value)}</td>
                      <td className="py-2.5 px-3 text-center text-on-surface-variant">—</td>
                    </tr>
                  ))}

                {(!negativeStockData?.products || (negativeStockData.products.length === 0 && negativeStockData.materials?.length === 0)) && (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-on-surface-variant">
                      Aucun stock négatif. Les niveaux de stock sont cohérents.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
      )}

      {activeReport === 'NEGATIVE_STOCK' && (negativeStockData?.recent_events?.length || 0) > 0 && (
        <div className="rounded-xl bg-surface-container border border-surface-container-highest/60 shadow-md p-4 space-y-2">
          <h3 className="text-xs font-headline font-bold text-on-surface uppercase tracking-wider flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-tertiary" />
            Dernières ventes ayant passé un stock en négatif
          </h3>
          <ul className="space-y-1.5 text-xs text-on-surface-variant">
            {negativeStockData.recent_events.slice(0, 15).map((event: any, index: number) => (
              <li key={`${event.sale_id}-${index}`} className="flex flex-wrap gap-x-2 gap-y-0.5">
                <span className="font-mono text-on-surface-variant/80">{formatDateTime(event.at)}</span>
                <span className="font-bold text-on-surface">Reçu {event.receipt_number || event.sale_id}</span>
                <span>· {event.actor_name}</span>
                <span className="text-tertiary">
                  {event.items.map((item: any) => `${item.name} → ${Number(item.stock_after).toFixed(3)}`).join(' · ')}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-pos-badge text-on-surface-variant/60">
            Ces événements sont figés dans le journal d'audit. Un ajustement d'inventaire reste la correction comptable.
          </p>
        </div>
      )}
    </div>
  );
};

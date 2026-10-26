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
  PieChart
} from 'lucide-react';
import { formatMoney } from '../../utils/formatters.js';
import { exportToCsv } from '../../utils/csv.js';

type ReportType = 'SALES_CUSTOMER' | 'SALES_REGISTER' | 'DEBT_PAYMENTS' | 'INVENTORY_VALUATION';

export const ReportsTab: React.FC = () => {
  const [activeReport, setActiveReport] = useState<ReportType>('SALES_CUSTOMER');

  // Dates (default last 30 days)
  const [startDate, setStartDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return d.toISOString().slice(0, 10);
  });
  const [endDate, setEndDate] = useState(() => new Date().toISOString().slice(0, 10));

  // Search filter inside table
  const [searchFilter, setSearchFilter] = useState('');

  // Report data states
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [salesByCustomerData, setSalesByCustomerData] = useState<any>(null);
  const [salesByRegisterData, setSalesByRegisterData] = useState<any>(null);
  const [debtPaymentsData, setDebtPaymentsData] = useState<any>(null);
  const [inventoryValuationData, setInventoryValuationData] = useState<any>(null);

  const fetchReportData = async () => {
    setLoading(true);
    setFetchError(null);
    try {
      if (activeReport === 'SALES_CUSTOMER') {
        const res = await fetch(`/api/reports/sales-by-customer?start_date=${startDate}&end_date=${endDate}`);
        if (res.ok) setSalesByCustomerData(await res.json());
        else setFetchError(`Erreur chargement rapport (${res.status})`);
      } else if (activeReport === 'SALES_REGISTER') {
        const res = await fetch(`/api/reports/sales-by-register?start_date=${startDate}&end_date=${endDate}`);
        if (res.ok) setSalesByRegisterData(await res.json());
        else setFetchError(`Erreur chargement rapport (${res.status})`);
      } else if (activeReport === 'DEBT_PAYMENTS') {
        const res = await fetch(`/api/reports/customer-debt-payments?start_date=${startDate}&end_date=${endDate}`);
        if (res.ok) setDebtPaymentsData(await res.json());
        else setFetchError(`Erreur chargement rapport (${res.status})`);
      } else if (activeReport === 'INVENTORY_VALUATION') {
        const res = await fetch('/api/reports/inventory-valuation');
        if (res.ok) setInventoryValuationData(await res.json());
        else setFetchError(`Erreur chargement rapport (${res.status})`);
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
    if (type === 'TODAY') {
      const todayStr = now.toISOString().slice(0, 10);
      setStartDate(todayStr);
      setEndDate(todayStr);
    } else if (type === 'LAST_7') {
      const d = new Date();
      d.setDate(d.getDate() - 7);
      setStartDate(d.toISOString().slice(0, 10));
      setEndDate(now.toISOString().slice(0, 10));
    } else if (type === 'THIS_MONTH') {
      const firstDay = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10);
      const todayStr = now.toISOString().slice(0, 10);
      setStartDate(firstDay);
      setEndDate(todayStr);
    } else if (type === 'LAST_30') {
      const d = new Date();
      d.setDate(d.getDate() - 30);
      setStartDate(d.toISOString().slice(0, 10));
      setEndDate(now.toISOString().slice(0, 10));
    } else if (type === 'THIS_YEAR') {
      const firstDay = new Date(now.getFullYear(), 0, 1).toISOString().slice(0, 10);
      setStartDate(firstDay);
      setEndDate(now.toISOString().slice(0, 10));
    } else if (type === 'ALL_TIME') {
      setStartDate('2025-01-01');
      setEndDate(now.toISOString().slice(0, 10));
    }
  };

  // CSV Export Dispatcher
  const handleExportCsv = () => {
    if (activeReport === 'SALES_CUSTOMER') {
      const rows = (salesByCustomerData?.customer_sales || []).map((c: any) => [
        c.customer_name,
        c.customer_phone || '—',
        c.sale_count,
        Number(c.total_ht || 0).toFixed(3),
        Number(c.total_tva || 0).toFixed(3),
        Number(c.gross_ttc ?? c.total_ttc ?? 0).toFixed(3),
        Number(c.refunded_amount || 0).toFixed(3),
        Number(c.net_ttc ?? c.total_ttc ?? 0).toFixed(3),
        Number(c.cash_paid || 0).toFixed(3),
        Number(c.wallet_paid || 0).toFixed(3),
        Number(c.credit_amount || 0).toFixed(3)
      ]);
      exportToCsv(
        `sales_by_customer_${startDate}_to_${endDate}`,
        ['Client', 'Téléphone', 'Nb Ventes', 'Total HT (DT)', 'TVA (DT)', 'Total Brut TTC (DT)', 'Remboursé (DT)', 'Net TTC (DT)', 'Espèces (DT)', 'Portefeuille (DT)', 'Crédit (DT)'],
        rows
      );
    } else if (activeReport === 'SALES_REGISTER') {
      const rows = (salesByRegisterData?.register_sales || []).map((r: any) => [
        r.counter_name,
        r.session_count,
        r.sale_count,
        Number(r.total_ht || 0).toFixed(3),
        Number(r.total_tva || 0).toFixed(3),
        Number(r.gross_ttc ?? r.total_ttc ?? 0).toFixed(3),
        Number(r.refunded_amount || 0).toFixed(3),
        Number(r.net_ttc ?? r.total_ttc ?? 0).toFixed(3),
        Number(r.cash_paid || 0).toFixed(3),
        Number(r.wallet_paid || 0).toFixed(3),
        Number(r.credit_amount || 0).toFixed(3)
      ]);
      exportToCsv(
        `sales_by_register_${startDate}_to_${endDate}`,
        ['Caisse / Poste', 'Nb Sessions', 'Nb Ventes', 'Total HT (DT)', 'TVA (DT)', 'Total Brut TTC (DT)', 'Remboursé (DT)', 'Volume Net TTC (DT)', 'Espèces (DT)', 'Portefeuille (DT)', 'Crédit (DT)'],
        rows
      );
    } else if (activeReport === 'DEBT_PAYMENTS') {
      const rows = (debtPaymentsData?.payments || []).map((p: any) => [
        new Date(p.date).toLocaleString(),
        p.customer_name,
        p.customer_phone || '—',
        Number(p.amount || 0).toFixed(3),
        p.payment_method,
        p.notes || '—'
      ]);
      exportToCsv(
        `debt_payments_${startDate}_to_${endDate}`,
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
          {/* 1. Settlement Distribution & Liquidity Rate */}
          <div className="lg:col-span-6 bg-white p-5 rounded-2xl shadow-sm border border-slate-200 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600">
                  <PieChart className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-xs font-black text-slate-900 uppercase tracking-wider">Répartition des Règlements</h3>
                  <p className="text-pos-badge text-slate-500">Flux de liquidités vs créances (TND)</p>
                </div>
              </div>
              <span className={`px-2 py-0.5 rounded-full text-pos-badge font-black ${
                Number(liquidityRate) >= 80 ? 'bg-emerald-100 text-emerald-800' : Number(liquidityRate) >= 60 ? 'bg-blue-100 text-blue-800' : 'bg-amber-100 text-amber-800'
              }`}>
                {liquidityRate}% Encaissé Immédiat
              </span>
            </div>

            {/* Stacked Proportional Bar */}
            <div className="space-y-1.5">
              <div className="h-4 w-full bg-slate-100 rounded-full overflow-hidden flex shadow-inner">
                {cashPct > 0 && (
                  <div
                    style={{ width: `${cashPct}%` }}
                    className="bg-emerald-500 hover:bg-emerald-600 transition-all cursor-pointer"
                    title={`Espèces: ${formatMoney(cashAmount)} (${cashPct}%)`}
                  />
                )}
                {walletPct > 0 && (
                  <div
                    style={{ width: `${walletPct}%` }}
                    className="bg-purple-500 hover:bg-purple-600 transition-all cursor-pointer"
                    title={`Portefeuille: ${formatMoney(walletAmount)} (${walletPct}%)`}
                  />
                )}
                {creditPct > 0 && (
                  <div
                    style={{ width: `${creditPct}%` }}
                    className="bg-amber-500 hover:bg-amber-600 transition-all cursor-pointer"
                    title={`Crédit: ${formatMoney(creditAmount)} (${creditPct}%)`}
                  />
                )}
              </div>
              <div className="flex items-center justify-between text-pos-badge text-slate-500 font-medium">
                <span>0 DT</span>
                <span className="font-bold text-slate-700">Total : {formatMoney(totalTtc)}</span>
              </div>
            </div>

            {/* Mini Legend & Value Cards */}
            <div className="grid grid-cols-3 gap-2 pt-1">
              <div className="p-2.5 rounded-xl bg-emerald-50/60 border border-emerald-200">
                <div className="flex items-center gap-1.5 text-emerald-800 text-pos-badge font-bold">
                  <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                  <span>Espèces</span>
                </div>
                <div className="font-mono font-bold text-slate-900 text-xs mt-1">{formatMoney(cashAmount)}</div>
                <div className="text-pos-badge text-emerald-700 font-semibold">{cashPct}% du CA</div>
              </div>

              <div className="p-2.5 rounded-xl bg-purple-50/60 border border-purple-200">
                <div className="flex items-center gap-1.5 text-purple-800 text-pos-badge font-bold">
                  <span className="w-2 h-2 rounded-full bg-purple-500"></span>
                  <span>Portefeuille</span>
                </div>
                <div className="font-mono font-bold text-slate-900 text-xs mt-1">{formatMoney(walletAmount)}</div>
                <div className="text-pos-badge text-purple-700 font-semibold">{walletPct}% du CA</div>
              </div>

              <div className="p-2.5 rounded-xl bg-amber-50/60 border border-amber-200">
                <div className="flex items-center gap-1.5 text-amber-800 text-pos-badge font-bold">
                  <span className="w-2 h-2 rounded-full bg-amber-500"></span>
                  <span>À Crédit</span>
                </div>
                <div className="font-mono font-bold text-slate-900 text-xs mt-1">{formatMoney(creditAmount)}</div>
                <div className="text-pos-badge text-amber-700 font-semibold">{creditPct}% du CA</div>
              </div>
            </div>
          </div>

          {/* 2. Top 5 Revenue Contributing Clients Bar Chart */}
          <div className="lg:col-span-6 bg-white p-5 rounded-2xl shadow-sm border border-slate-200 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600">
                  <TrendingUp className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-xs font-black text-slate-900 uppercase tracking-wider">Top 5 Clients en Volume</h3>
                  <p className="text-pos-badge text-slate-500">Classement selon le chiffre d'affaires net</p>
                </div>
              </div>
              <span className="text-pos-badge text-slate-400 font-semibold">TND TTC</span>
            </div>

            <div className="space-y-3 pt-1">
              {topCustomers.map((cust: any, index: number) => {
                const amount = cust.net_ttc ?? cust.total_ttc ?? 0;
                const percentOfMax = maxCustAmount > 0 ? Math.round((amount / maxCustAmount) * 100) : 0;
                return (
                  <div key={cust.customer_id} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2 truncate max-w-[65%]">
                        <span className="w-4 h-4 rounded-full bg-slate-100 text-slate-700 font-mono font-bold text-pos-badge flex items-center justify-center shrink-0">
                          {index + 1}
                        </span>
                        <span className="font-bold text-slate-900 truncate">{cust.customer_name}</span>
                        <span className="text-pos-badge text-slate-400 shrink-0">({cust.sale_count} v.)</span>
                      </div>
                      <span className="font-mono font-black text-slate-900 tabular-nums">{formatMoney(amount)}</span>
                    </div>
                    <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                      <div
                        style={{ width: `${Math.max(4, percentOfMax)}%` }}
                        className="h-full bg-gradient-to-r from-blue-500 to-indigo-600 rounded-full transition-all duration-500"
                      />
                    </div>
                  </div>
                );
              })}

              {topCustomers.length === 0 && (
                <div className="p-6 text-center text-slate-400 text-xs font-medium">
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
          <div className="lg:col-span-6 bg-white p-5 rounded-2xl shadow-sm border border-slate-200 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600">
                  <PieChart className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-xs font-black text-slate-900 uppercase tracking-wider">Répartition Caisses (Comptant vs Crédit)</h3>
                  <p className="text-pos-badge text-slate-500">Volume total perçu aux comptoirs (TND)</p>
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="h-4 w-full bg-slate-100 rounded-full overflow-hidden flex shadow-inner">
                <div style={{ width: `${cashPct}%` }} className="bg-emerald-500 hover:bg-emerald-600 transition-all cursor-pointer" title={`Espèces: ${cashPct}%`} />
                <div style={{ width: `${creditPct}%` }} className="bg-amber-500 hover:bg-amber-600 transition-all cursor-pointer" title={`Crédit: ${creditPct}%`} />
              </div>
              <div className="flex items-center justify-between text-pos-badge text-slate-500 font-medium">
                <span>Espèces : {formatMoney(cashAmount)} ({cashPct}%)</span>
                <span>Crédit : {formatMoney(creditAmount)} ({creditPct}%)</span>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6 bg-white p-5 rounded-2xl shadow-sm border border-slate-200 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600">
                  <Layers className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-xs font-black text-slate-900 uppercase tracking-wider">Activité par Poste de Caisse</h3>
                  <p className="text-pos-badge text-slate-500">Volume réalisé par caisse</p>
                </div>
              </div>
            </div>

            <div className="space-y-3">
              {registerRows.map((reg: any, i: number) => {
                const pct = maxReg > 0 ? Math.round((reg.total_ttc / maxReg) * 100) : 0;
                return (
                  <div key={i} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-slate-900">{reg.counter_name}</span>
                      <span className="font-mono font-bold text-slate-900">{formatMoney(reg.total_ttc)}</span>
                    </div>
                    <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                      <div style={{ width: `${Math.max(4, pct)}%` }} className="h-full bg-emerald-600 rounded-full" />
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
          <div className="lg:col-span-6 bg-white p-5 rounded-2xl shadow-sm border border-slate-200 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-purple-50 border border-purple-200 flex items-center justify-center text-purple-600">
                  <PieChart className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-xs font-black text-slate-900 uppercase tracking-wider">Répartition Actif Stock (Coût)</h3>
                  <p className="text-pos-badge text-slate-500">Matières premières vs Produits finis</p>
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="h-4 w-full bg-slate-100 rounded-full overflow-hidden flex shadow-inner">
                <div style={{ width: `${prodPct}%` }} className="bg-blue-600 hover:bg-blue-700 transition-all cursor-pointer" title={`Produits Finis: ${prodPct}%`} />
                <div style={{ width: `${matPct}%` }} className="bg-amber-500 hover:bg-amber-600 transition-all cursor-pointer" title={`Matières Premières: ${matPct}%`} />
              </div>
              <div className="flex items-center justify-between text-pos-badge text-slate-500 font-medium">
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-blue-600"></span>
                  Produits : {formatMoney(prodCost)} ({prodPct}%)
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-amber-500"></span>
                  Matières : {formatMoney(matCost)} ({matPct}%)
                </span>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6 bg-white p-5 rounded-2xl shadow-sm border border-slate-200 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600">
                  <TrendingUp className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-xs font-black text-slate-900 uppercase tracking-wider">Potentiel Commercial & Marge Brute</h3>
                  <p className="text-pos-badge text-slate-500">Valeur vente au détail estimée vs coût de revient</p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-1">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <span className="text-pos-badge text-slate-500 font-bold block uppercase">Chiffre d'Affaires Potentiel</span>
                <span className="font-mono font-black text-slate-900 text-sm">{formatMoney(retailVal)}</span>
              </div>
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                <span className="text-pos-badge text-emerald-700 font-bold block uppercase">Marge Brute Estimée</span>
                <span className="font-mono font-black text-emerald-700 text-sm">+{formatMoney(potentialMargin)}</span>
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
          <div className="lg:col-span-6 bg-white p-5 rounded-2xl shadow-sm border border-slate-200 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600">
                  <TrendingUp className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-xs font-black text-slate-900 uppercase tracking-wider">Efficacité de Recouvrement</h3>
                  <p className="text-pos-badge text-slate-500">Moyenne par encaissement et cadence (TND)</p>
                </div>
              </div>
              <span className="px-2 py-0.5 rounded-full text-pos-badge font-black bg-emerald-100 text-emerald-800">
                {paymentCount} Règlements
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-1">
              <div className="p-3 rounded-xl bg-emerald-50/60 border border-emerald-200">
                <span className="text-pos-badge text-emerald-800 font-bold block uppercase">Total Encaissé</span>
                <span className="font-mono font-black text-emerald-900 text-sm">{formatMoney(totalPaid)}</span>
                <span className="text-pos-badge text-emerald-700 block mt-0.5">Créances apurées</span>
              </div>
              <div className="p-3 rounded-xl bg-blue-50/60 border border-blue-200">
                <span className="text-pos-badge text-blue-800 font-bold block uppercase">Ticket Moyen Règlement</span>
                <span className="font-mono font-black text-blue-900 text-sm">{formatMoney(avgPayment)}</span>
                <span className="text-pos-badge text-blue-700 block mt-0.5">Par opération</span>
              </div>
            </div>

            {/* Methods Breakdown */}
            {sortedMethods.length > 0 && (
              <div className="pt-2 space-y-1.5 border-t border-slate-100">
                <span className="text-pos-badge text-slate-500 font-bold uppercase tracking-wider block">Modes de Règlements</span>
                <div className="flex flex-wrap gap-2">
                  {sortedMethods.map(([method, amt]) => (
                    <span key={method} className="px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-pos-badge font-semibold text-slate-700 flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                      <span>{method}: <strong>{formatMoney(amt)}</strong></span>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Top 5 Repaying Customers */}
          <div className="lg:col-span-6 bg-white p-5 rounded-2xl shadow-sm border border-slate-200 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600">
                  <Users className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-xs font-black text-slate-900 uppercase tracking-wider">Top Clients en Recouvrement</h3>
                  <p className="text-pos-badge text-slate-500">Montants des créances remboursées</p>
                </div>
              </div>
              <span className="text-pos-badge text-slate-400 font-semibold">TND</span>
            </div>

            <div className="space-y-3 pt-1">
              {topDebtors.map((debtor, index) => {
                const percentOfMax = maxDebtor > 0 ? Math.round((debtor.amount / maxDebtor) * 100) : 0;
                return (
                  <div key={debtor.name} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2 truncate max-w-[65%]">
                        <span className="w-4 h-4 rounded-full bg-slate-100 text-slate-700 font-mono font-bold text-pos-badge flex items-center justify-center shrink-0">
                          {index + 1}
                        </span>
                        <span className="font-bold text-slate-900 truncate">{debtor.name}</span>
                        <span className="text-pos-badge text-slate-400 shrink-0">({debtor.count} règ.)</span>
                      </div>
                      <span className="font-mono font-black text-slate-900 tabular-nums">{formatMoney(debtor.amount)}</span>
                    </div>
                    <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                      <div
                        style={{ width: `${Math.max(4, percentOfMax)}%` }}
                        className="h-full bg-gradient-to-r from-emerald-500 to-teal-600 rounded-full transition-all duration-500"
                      />
                    </div>
                  </div>
                );
              })}

              {topDebtors.length === 0 && (
                <div className="p-6 text-center text-slate-400 text-xs font-medium">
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
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* Top Header & Report Navigation */}
      <div className="flex flex-wrap justify-between items-center gap-4 bg-white p-4 rounded-2xl shadow-sm border border-slate-200">
        <div>
          <h2 className="text-lg font-black text-slate-900 flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-blue-600" />
            Rapports Financiers & Opérationnels
          </h2>
          <p className="text-xs text-slate-500">Performances des ventes par date, activité de caisse, règlements des créances et valorisation du stock</p>
        </div>

        {/* Export CSV Button */}
        <button
          type="button"
          onClick={handleExportCsv}
          className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-sm transition-colors shrink-0"
        >
          <Download className="w-4 h-4" />
          <span>Exporter CSV</span>
        </button>
      </div>

      {/* Sub-Reports Selector Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2 text-xs font-bold">
        <button
          type="button"
          onClick={() => setActiveReport('SALES_CUSTOMER')}
          className={`px-3.5 py-2 rounded-xl flex items-center gap-2 transition-all ${
            activeReport === 'SALES_CUSTOMER'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          <Users className="w-4 h-4" />
          <span>1. Ventes par Client</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveReport('SALES_REGISTER')}
          className={`px-3.5 py-2 rounded-xl flex items-center gap-2 transition-all ${
            activeReport === 'SALES_REGISTER'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          <Layers className="w-4 h-4" />
          <span>2. Ventes par Caisse</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveReport('DEBT_PAYMENTS')}
          className={`px-3.5 py-2 rounded-xl flex items-center gap-2 transition-all ${
            activeReport === 'DEBT_PAYMENTS'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          <CreditCard className="w-4 h-4" />
          <span>3. Règlements Créances Clients</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveReport('INVENTORY_VALUATION')}
          className={`px-3.5 py-2 rounded-xl flex items-center gap-2 transition-all ${
            activeReport === 'INVENTORY_VALUATION'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          <Package className="w-4 h-4" />
          <span>4. Valorisation du Stock</span>
        </button>
      </div>

      {/* Filter Control Bar (only for time-ranged reports) */}
      {activeReport !== 'INVENTORY_VALUATION' && (
        <div className="bg-white p-3.5 rounded-2xl shadow-sm border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1.5 text-slate-700 font-bold text-pos-badge uppercase tracking-wider">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              <span>Période :</span>
            </div>

            <input
              type="date"
              value={startDate}
              onChange={e => setStartDate(e.target.value)}
              className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-semibold outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50/50"
            />
            <span className="text-slate-600 font-bold">au</span>
            <input
              type="date"
              value={endDate}
              onChange={e => setEndDate(e.target.value)}
              className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-semibold outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50/50"
            />

            {/* Quick date presets */}
            <div className="flex flex-wrap gap-1 pl-2 border-l border-slate-200">
              <button
                type="button"
                onClick={() => handleQuickDate('TODAY')}
                className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md text-pos-badge font-semibold transition-colors"
              >
                Aujourd'hui
              </button>
              <button
                type="button"
                onClick={() => handleQuickDate('LAST_7')}
                className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md text-pos-badge font-semibold transition-colors"
              >
                7 derniers jours
              </button>
              <button
                type="button"
                onClick={() => handleQuickDate('THIS_MONTH')}
                className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md text-pos-badge font-semibold transition-colors"
              >
                Ce mois
              </button>
              <button
                type="button"
                onClick={() => handleQuickDate('LAST_30')}
                className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md text-pos-badge font-semibold transition-colors"
              >
                30 derniers jours
              </button>
              <button
                type="button"
                onClick={() => handleQuickDate('THIS_YEAR')}
                className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md text-pos-badge font-semibold transition-colors"
              >
                Cette année
              </button>
              <button
                type="button"
                onClick={() => handleQuickDate('ALL_TIME')}
                className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md text-pos-badge font-semibold transition-colors"
              >
                Tout l'historique
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
              <input
                type="text"
                placeholder="Rechercher dans le rapport..."
                value={searchFilter}
                onChange={e => setSearchFilter(e.target.value)}
                className="pl-8 pr-3 py-1.5 border border-slate-300 rounded-lg text-xs font-semibold outline-none focus:ring-2 focus:ring-blue-500 w-48"
              />
            </div>

            <button
              type="button"
              onClick={fetchReportData}
              className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-500 hover:text-slate-800 transition-colors"
              title="Actualiser"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      )}

      {/* KPI Summary Cards */}
      {fetchError && (
        <div className="p-3 bg-rose-50 text-rose-800 border border-rose-200 rounded-xl text-xs font-bold">
          {fetchError}
        </div>
      )}
      {activeReport === 'SALES_CUSTOMER' && salesByCustomerData?.summary && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="bg-white p-3.5 rounded-2xl shadow-sm border border-slate-200">
            <span className="text-slate-600 text-pos-badge uppercase font-bold block">Nombre de Ventes</span>
            <span className="font-mono font-bold text-slate-900 text-lg">{salesByCustomerData.summary.total_sales_count}</span>
          </div>
          <div className="bg-blue-50/70 p-3.5 rounded-2xl shadow-sm border border-blue-200">
            <span className="text-blue-900 text-pos-badge uppercase font-bold block">Chiffre d'Affaires (TTC)</span>
            <span className="font-mono font-bold text-blue-900 text-lg">{formatMoney(salesByCustomerData.summary.total_ttc)}</span>
          </div>
          <div className="bg-emerald-50/70 p-3.5 rounded-2xl shadow-sm border border-emerald-200">
            <span className="text-emerald-900 text-pos-badge uppercase font-bold block">Espèces Encaissées</span>
            <span className="font-mono font-bold text-emerald-900 text-lg">{formatMoney(salesByCustomerData.summary.total_cash)}</span>
          </div>
          <div className="bg-purple-50/70 p-3.5 rounded-2xl shadow-sm border border-purple-200">
            <span className="text-purple-900 text-pos-badge uppercase font-bold block">Déductions Portefeuille</span>
            <span className="font-mono font-bold text-purple-900 text-lg">{formatMoney(salesByCustomerData.summary.total_wallet)}</span>
          </div>
          <div className="bg-amber-50/70 p-3.5 rounded-2xl shadow-sm border border-amber-200">
            <span className="text-amber-900 text-pos-badge uppercase font-bold block">Crédits Accordés</span>
            <span className="font-mono font-bold text-amber-900 text-lg">{formatMoney(salesByCustomerData.summary.total_credit)}</span>
          </div>
        </div>
      )}

      {activeReport === 'SALES_REGISTER' && salesByRegisterData?.summary && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-white p-3.5 rounded-2xl shadow-sm border border-slate-200">
            <span className="text-slate-600 text-pos-badge uppercase font-bold block">Nombre de Ventes</span>
            <span className="font-mono font-bold text-slate-900 text-lg">{salesByRegisterData.summary.total_sales_count}</span>
          </div>
          <div className="bg-blue-50/70 p-3.5 rounded-2xl shadow-sm border border-blue-200">
            <span className="text-blue-900 text-pos-badge uppercase font-bold block">Volume des Ventes (TTC)</span>
            <span className="font-mono font-bold text-blue-900 text-lg">{formatMoney(salesByRegisterData.summary.total_ttc)}</span>
          </div>
          <div className="bg-emerald-50/70 p-3.5 rounded-2xl shadow-sm border border-emerald-200">
            <span className="text-emerald-900 text-pos-badge uppercase font-bold block">Total Espèces Encaissées</span>
            <span className="font-mono font-bold text-emerald-900 text-lg">{formatMoney(salesByRegisterData.summary.total_cash)}</span>
          </div>
          <div className="bg-amber-50/70 p-3.5 rounded-2xl shadow-sm border border-amber-200">
            <span className="text-amber-900 text-pos-badge uppercase font-bold block">Total Ventes à Crédit</span>
            <span className="font-mono font-bold text-amber-900 text-lg">{formatMoney(salesByRegisterData.summary.total_credit)}</span>
          </div>
        </div>
      )}

      {activeReport === 'DEBT_PAYMENTS' && debtPaymentsData?.summary && (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <div className="bg-white p-3.5 rounded-2xl shadow-sm border border-slate-200">
            <span className="text-slate-600 text-pos-badge uppercase font-bold block">Règlements Enregistrés</span>
            <span className="font-mono font-bold text-slate-900 text-lg">{debtPaymentsData.summary.total_payments_count}</span>
          </div>
          <div className="bg-emerald-50/70 p-3.5 rounded-2xl shadow-sm border border-emerald-200 col-span-2">
            <span className="text-emerald-900 text-pos-badge uppercase font-bold block">Total Créances Recouvrées</span>
            <span className="font-mono font-bold text-emerald-900 text-xl">{formatMoney(debtPaymentsData.summary.total_amount_paid)}</span>
          </div>
        </div>
      )}

      {activeReport === 'INVENTORY_VALUATION' && inventoryValuationData?.summary && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-white p-3.5 rounded-2xl shadow-sm border border-slate-200">
            <span className="text-slate-600 text-pos-badge uppercase font-bold block">Articles du Catalogue</span>
            <span className="font-mono font-bold text-slate-900 text-lg">
              {inventoryValuationData.summary.product_count} Articles • {inventoryValuationData.summary.material_count} Matières
            </span>
          </div>
          <div className="bg-amber-50/70 p-3.5 rounded-2xl shadow-sm border border-amber-200">
            <span className="text-amber-900 text-pos-badge uppercase font-bold block">Valeur Matières Premières</span>
            <span className="font-mono font-bold text-amber-900 text-lg">{formatMoney(inventoryValuationData.summary.material_cost_valuation)}</span>
          </div>
          <div className="bg-blue-50/70 p-3.5 rounded-2xl shadow-sm border border-blue-200">
            <span className="text-blue-900 text-pos-badge uppercase font-bold block">Valeur Coût Produits</span>
            <span className="font-mono font-bold text-blue-900 text-lg">{formatMoney(inventoryValuationData.summary.product_cost_valuation)}</span>
          </div>
          <div className="bg-emerald-50/70 p-3.5 rounded-2xl shadow-sm border border-emerald-200">
            <span className="text-emerald-900 text-pos-badge uppercase font-bold block">Valorisation Totale du Stock</span>
            <span className="font-mono font-bold text-emerald-900 text-xl">{formatMoney(inventoryValuationData.summary.grand_total_cost_valuation)}</span>
          </div>
        </div>
      )}

      {/* Modern Financial Visual Charts & Statistics */}
      {renderFinancialCharts()}

      {/* Main Report Data Tables */}
      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden flex flex-col max-h-[calc(100vh-280px)]">
        {/* 1. SALES BY CUSTOMER TABLE */}
        {activeReport === 'SALES_CUSTOMER' && (
          <div className="overflow-x-auto overflow-y-auto flex-1">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-slate-50 z-10 shadow-xs">
                <tr className="border-b border-slate-200 font-bold text-slate-700 uppercase text-pos-caption">
                  <th className="py-2.5 px-3">Client</th>
                  <th className="py-2.5 px-3">Téléphone</th>
                  <th className="py-2.5 px-3 text-center">Nb Ventes</th>
                  <th className="py-2.5 px-3 text-right">Sous-total HT</th>
                  <th className="py-2.5 px-3 text-right">TVA</th>
                  <th className="py-2.5 px-3 text-right">Total Brut TTC</th>
                  <th className="py-2.5 px-3 text-right text-rose-700">Remboursé</th>
                  <th className="py-2.5 px-3 text-right font-bold text-slate-900">Net TTC</th>
                  <th className="py-2.5 px-3 text-right text-emerald-800">Espèces</th>
                  <th className="py-2.5 px-3 text-right text-purple-800">Portefeuille</th>
                  <th className="py-2.5 px-3 text-right text-amber-800">Crédit (Dû)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(salesByCustomerData?.customer_sales || [])
                  .filter((c: any) => !searchFilter || c.customer_name.toLowerCase().includes(searchFilter.toLowerCase()) || (c.customer_phone && c.customer_phone.includes(searchFilter)))
                  .map((c: any) => (
                    <tr key={c.customer_id} className="hover:bg-slate-50 transition-colors">
                      <td className="py-2 px-3 font-bold text-slate-900 text-pos-body">{c.customer_name}</td>
                      <td className="py-2 px-3 font-mono text-slate-600 text-pos-body">{c.customer_phone || '—'}</td>
                      <td className="py-2 px-3 text-center font-mono font-bold text-pos-body">{c.sale_count}</td>
                      <td className="py-2 px-3 text-right font-mono text-pos-body tabular-nums">{formatMoney(c.total_ht)}</td>
                      <td className="py-2 px-3 text-right font-mono text-slate-600 text-pos-body tabular-nums">{formatMoney(c.total_tva)}</td>
                      <td className="py-2 px-3 text-right font-mono text-pos-body tabular-nums">{formatMoney(c.gross_ttc ?? c.total_ttc)}</td>
                      <td className="py-2 px-3 text-right font-mono text-rose-700 text-pos-body tabular-nums">{formatMoney(c.refunded_amount || 0)}</td>
                      <td className="py-2 px-3 text-right font-mono font-bold text-slate-900 text-pos-body tabular-nums">{formatMoney(c.net_ttc ?? c.total_ttc)}</td>
                      <td className="py-2 px-3 text-right font-mono font-bold text-emerald-800 text-pos-body tabular-nums">{formatMoney(c.cash_paid)}</td>
                      <td className="py-2 px-3 text-right font-mono text-purple-800 text-pos-body tabular-nums">{formatMoney(c.wallet_paid)}</td>
                      <td className="py-2 px-3 text-right font-mono font-bold text-amber-800 text-pos-body tabular-nums">
                        {c.credit_amount > 0 ? formatMoney(c.credit_amount) : '0.000'}
                      </td>
                    </tr>
                  ))}
                {(!salesByCustomerData?.customer_sales || salesByCustomerData.customer_sales.length === 0) && (
                  <tr>
                    <td colSpan={11} className="p-8 text-center text-slate-600">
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
              <thead className="sticky top-0 bg-slate-50 z-10 shadow-xs">
                <tr className="border-b border-slate-200 font-bold text-slate-700 uppercase text-pos-caption">
                  <th className="py-2.5 px-3">Caisse / Poste</th>
                  <th className="py-2.5 px-3 text-center">Nb Sessions</th>
                  <th className="py-2.5 px-3 text-center">Nb Ventes</th>
                  <th className="py-2.5 px-3 text-right">Sous-total HT</th>
                  <th className="py-2.5 px-3 text-right">TVA</th>
                  <th className="py-2.5 px-3 text-right">Total Brut TTC</th>
                  <th className="py-2.5 px-3 text-right text-rose-700">Remboursé</th>
                  <th className="py-2.5 px-3 text-right font-bold text-slate-900">Volume Net TTC</th>
                  <th className="py-2.5 px-3 text-right text-emerald-800">Espèces</th>
                  <th className="py-2.5 px-3 text-right text-purple-800">Portefeuille</th>
                  <th className="py-2.5 px-3 text-right text-amber-800">Crédit Accordé</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(salesByRegisterData?.register_sales || [])
                  .filter((r: any) => !searchFilter || r.counter_name.toLowerCase().includes(searchFilter.toLowerCase()))
                  .map((r: any) => (
                    <tr key={r.counter_name} className="hover:bg-slate-50 transition-colors">
                      <td className="py-2 px-3 font-bold text-slate-900 text-pos-body">{r.counter_name}</td>
                      <td className="py-2 px-3 text-center font-mono text-pos-body">{r.session_count}</td>
                      <td className="py-2 px-3 text-center font-mono font-bold text-slate-800 text-pos-body">{r.sale_count}</td>
                      <td className="py-2 px-3 text-right font-mono text-pos-body tabular-nums">{formatMoney(r.total_ht)}</td>
                      <td className="py-2 px-3 text-right font-mono text-slate-600 text-pos-body tabular-nums">{formatMoney(r.total_tva)}</td>
                      <td className="py-2 px-3 text-right font-mono text-pos-body tabular-nums">{formatMoney(r.gross_ttc ?? r.total_ttc)}</td>
                      <td className="py-2 px-3 text-right font-mono text-rose-700 text-pos-body tabular-nums">{formatMoney(r.refunded_amount || 0)}</td>
                      <td className="py-2 px-3 text-right font-mono font-bold text-slate-900 text-pos-body tabular-nums">{formatMoney(r.net_ttc ?? r.total_ttc)}</td>
                      <td className="py-2 px-3 text-right font-mono font-bold text-emerald-800 text-pos-body tabular-nums">{formatMoney(r.cash_paid)}</td>
                      <td className="py-2 px-3 text-right font-mono text-purple-800 text-pos-body tabular-nums">{formatMoney(r.wallet_paid)}</td>
                      <td className="py-2 px-3 text-right font-mono font-bold text-amber-800 text-pos-body tabular-nums">{formatMoney(r.credit_amount)}</td>
                    </tr>
                  ))}
                {(!salesByRegisterData?.register_sales || salesByRegisterData.register_sales.length === 0) && (
                  <tr>
                    <td colSpan={11} className="p-8 text-center text-slate-600">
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
              <thead className="sticky top-0 bg-slate-50 z-10 shadow-xs">
                <tr className="border-b border-slate-200 font-bold text-slate-700 uppercase text-pos-caption">
                  <th className="py-2.5 px-3">Date de Paiement</th>
                  <th className="py-2.5 px-3">Client</th>
                  <th className="py-2.5 px-3">Téléphone</th>
                  <th className="py-2.5 px-3 text-right">Montant Réglé</th>
                  <th className="py-2.5 px-3">Mode de Paiement</th>
                  <th className="py-2.5 px-3">Notes / Réf.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(debtPaymentsData?.payments || [])
                  .filter((p: any) => !searchFilter || p.customer_name.toLowerCase().includes(searchFilter.toLowerCase()) || (p.notes && p.notes.toLowerCase().includes(searchFilter.toLowerCase())))
                  .map((p: any) => (
                    <tr key={p.id} className="hover:bg-slate-50 transition-colors">
                      <td className="py-2 px-3 font-mono text-slate-600 text-pos-body">{new Date(p.date).toLocaleString()}</td>
                      <td className="py-2 px-3 font-bold text-slate-900 text-pos-body">{p.customer_name}</td>
                      <td className="py-2 px-3 font-mono text-slate-600 text-pos-body">{p.customer_phone || '—'}</td>
                      <td className="py-2 px-3 text-right font-mono font-bold text-emerald-800 text-pos-body tabular-nums">{formatMoney(p.amount)}</td>
                      <td className="py-2 px-3 font-semibold text-slate-700 text-pos-body">{p.payment_method}</td>
                      <td className="py-2 px-3 text-slate-600 text-pos-body">{p.notes || '—'}</td>
                    </tr>
                  ))}
                {(!debtPaymentsData?.payments || debtPaymentsData.payments.length === 0) && (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-slate-600">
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
              <thead className="sticky top-0 bg-slate-50 z-10 shadow-xs">
                <tr className="border-b border-slate-200 font-bold text-slate-700 uppercase text-pos-caption">
                  <th className="py-2.5 px-3">Désignation</th>
                  <th className="py-2.5 px-3">Catégorie</th>
                  <th className="py-2.5 px-3">Classification</th>
                  <th className="py-2.5 px-3 text-center">Stock</th>
                  <th className="py-2.5 px-3 text-right">Coût Unitaire</th>
                  <th className="py-2.5 px-3 text-right font-bold text-slate-900">Valeur Coût Total</th>
                  <th className="py-2.5 px-3 text-right">Prix Détail</th>
                  <th className="py-2.5 px-3 text-right text-blue-900">Valeur Vente Détail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {/* Finished Products */}
                {(inventoryValuationData?.products || [])
                  .filter((p: any) => !searchFilter || p.name.toLowerCase().includes(searchFilter.toLowerCase()) || p.category.toLowerCase().includes(searchFilter.toLowerCase()))
                  .map((p: any) => (
                    <tr key={`p-${p.id}`} className="hover:bg-slate-50 transition-colors">
                      <td className="py-2 px-3 font-bold text-slate-900 text-pos-body">{p.name} {p.size_label && `(${p.size_label})`}</td>
                      <td className="py-2 px-3 text-slate-700 text-pos-body">{p.category}</td>
                      <td className="py-2 px-3">
                        <span className="px-2 py-0.5 rounded text-pos-badge font-bold bg-blue-100 text-blue-900">
                          PRODUIT FINI
                        </span>
                      </td>
                      <td className="py-2 px-3 text-center font-mono font-bold text-slate-800 text-pos-body">{p.stock_quantity}</td>
                      <td className="py-2 px-3 text-right font-mono text-pos-body tabular-nums">{formatMoney(p.unit_cost)}</td>
                      <td className="py-2 px-3 text-right font-mono font-bold text-emerald-800 text-pos-body tabular-nums">{formatMoney(p.line_cost_valuation)}</td>
                      <td className="py-2 px-3 text-right font-mono text-pos-body tabular-nums">{formatMoney(p.retail_price)}</td>
                      <td className="py-2 px-3 text-right font-mono text-blue-900 text-pos-body tabular-nums">{formatMoney(p.line_retail_valuation)}</td>
                    </tr>
                  ))}

                {/* Raw Materials */}
                {(inventoryValuationData?.materials || [])
                  .filter((m: any) => !searchFilter || m.name.toLowerCase().includes(searchFilter.toLowerCase()) || m.category.toLowerCase().includes(searchFilter.toLowerCase()))
                  .map((m: any) => (
                    <tr key={`m-${m.id}`} className="hover:bg-slate-50 bg-amber-50/20 transition-colors">
                      <td className="py-2 px-3 font-bold text-slate-900 text-pos-body">{m.name}</td>
                      <td className="py-2 px-3 text-slate-700 text-pos-body">{m.category}</td>
                      <td className="py-2 px-3">
                        <span className="px-2 py-0.5 rounded text-pos-badge font-bold bg-amber-100 text-amber-900">
                          MATIÈRE ({m.unit})
                        </span>
                      </td>
                      <td className="py-2 px-3 text-center font-mono font-bold text-slate-800 text-pos-body">{m.stock_quantity} {m.unit}</td>
                      <td className="py-2 px-3 text-right font-mono text-pos-body tabular-nums">{formatMoney(m.unit_cost)}</td>
                      <td className="py-2 px-3 text-right font-mono font-bold text-emerald-800 text-pos-body tabular-nums">{formatMoney(m.line_cost_valuation)}</td>
                      <td className="py-2 px-3 text-right font-mono text-slate-600">—</td>
                      <td className="py-2 px-3 text-right font-mono text-slate-600">—</td>
                    </tr>
                  ))}

                {(!inventoryValuationData?.products || (inventoryValuationData.products.length === 0 && inventoryValuationData.materials?.length === 0)) && (
                  <tr>
                    <td colSpan={8} className="p-8 text-center text-slate-600">
                      Aucun élément de stock trouvé.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

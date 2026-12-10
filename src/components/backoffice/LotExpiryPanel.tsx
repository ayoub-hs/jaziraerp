import React, { useEffect, useState } from 'react';
import { AlertCircle, AlertTriangle, CalendarClock, Download, RefreshCw, Search } from 'lucide-react';
import { formatDate, formatMoney } from '../../utils/formatters.js';
import { exportToCsv } from '../../utils/csv.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';

interface LotRow {
  lot_id: string;
  lot_code: string;
  expiry_date: string;
  status: string;
  sku_id: string;
  sku_code: string;
  sku_name: string;
  variant_label: string | null;
  product_name: string;
  qty: number;
  value: number;
  days_to_expiry: number;
}

interface LotExpiryData {
  today: string;
  horizon: string;
  days: number;
  include_expired: boolean;
  summary: {
    lots: number;
    expired_lots: number;
    expired_value: number;
    within_7_days: number;
    within_30_days: number;
    total_value: number;
  };
  lots: LotRow[];
}

function expiryTone(days: number): string {
  if (days < 0) return 'bg-error-container/40 text-error';
  if (days <= 7) return 'bg-warning/15 text-warning';
  return 'bg-info/15 text-info';
}

function expiryLabel(days: number): string {
  if (days < 0) return `Périmé (${Math.abs(days)} j)`;
  if (days === 0) return "Expire aujourd'hui";
  return `J-${days}`;
}

/**
 * Expiry watch over real lots with remaining stock. A recall opens the full
 * receipt/sale/customer trace for one lot.
 */
export const LotExpiryPanel: React.FC = () => {
  const [days, setDays] = useState(30);
  const [includeExpired, setIncludeExpired] = useState(false);
  const [data, setData] = useState<LotExpiryData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recallLotId, setRecallLotId] = useState<string | null>(null);
  const [recall, setRecall] = useState<any>(null);
  const [recallError, setRecallError] = useState<string | null>(null);
  const [recallLoading, setRecallLoading] = useState(false);
  const recallDialogRef = useDialogA11y<HTMLDivElement>(Boolean(recallLotId), () => setRecallLotId(null));

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        days: String(days),
        include_expired: includeExpired ? '1' : '0'
      });
      const res = await fetch(`/api/reports/lot-expiry?${params.toString()}`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `Erreur rapport (${res.status}).`);
      setData(body);
    } catch (err: any) {
      setError(err?.message || 'Erreur lors du chargement des lots.');
      setData(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [days, includeExpired]);

  useEffect(() => {
    if (!recallLotId) {
      setRecall(null);
      setRecallError(null);
      return;
    }
    let cancelled = false;
    setRecallLoading(true);
    setRecallError(null);
    fetch(`/api/reports/lot-recall?lot_id=${encodeURIComponent(recallLotId)}`)
      .then(async res => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || 'Traçabilité indisponible.');
        return body;
      })
      .then(body => {
        if (!cancelled) setRecall(body);
      })
      .catch(err => {
        if (!cancelled) setRecallError(err?.message || 'Traçabilité indisponible.');
      })
      .finally(() => {
        if (!cancelled) setRecallLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [recallLotId]);

  const handleExport = () => {
    if (!data) return;
    exportToCsv(
      `lots-peremption-${data.today}`,
      ['Produit', 'SKU', 'Lot', 'Péremption', 'Jours', 'Quantité', 'Valeur', 'Statut'],
      data.lots.map(row => [
        row.product_name,
        row.sku_code,
        row.lot_code,
        row.expiry_date,
        row.days_to_expiry,
        row.qty,
        row.value,
        row.status
      ])
    );
  };

  const summary = data?.summary;

  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-surface-container border border-surface-container-highest/60 p-3.5 flex flex-wrap items-end justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-end gap-3">
          <label className="font-bold text-on-surface-variant">
            Horizon
            <select
              aria-label="Horizon de péremption"
              value={days}
              onChange={event => setDays(Number(event.target.value))}
              className="ml-2 min-h-[40px] px-2 rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest text-xs text-on-surface"
            >
              <option value={7}>7 jours</option>
              <option value={30}>30 jours</option>
              <option value={90}>90 jours</option>
              <option value={365}>1 an</option>
            </select>
          </label>
          <label className="flex items-center gap-2 min-h-[40px] font-bold text-on-surface-variant">
            <input
              type="checkbox"
              checked={includeExpired}
              onChange={event => setIncludeExpired(event.target.checked)}
            />
            Inclure les lots périmés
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
          disabled={!data || data.lots.length === 0}
          className="min-h-[40px] px-3 rounded-xl bg-primary-container text-on-primary-container font-bold inline-flex items-center gap-1.5 disabled:opacity-40"
        >
          <Download className="w-3.5 h-3.5" /> Exporter CSV
        </button>
      </div>

      {summary && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="rounded-xl bg-error-container/30 border border-error/30 p-3">
            <p className="font-bold uppercase tracking-wider text-error">Périmés</p>
            <p className="mt-1 font-headline text-xl font-bold text-on-surface">{summary.expired_lots}</p>
            <p className="text-on-surface-variant">{formatMoney(summary.expired_value)}</p>
          </div>
          <div className="rounded-xl bg-warning/10 border border-warning/30 p-3">
            <p className="font-bold uppercase tracking-wider text-warning">≤ 7 jours</p>
            <p className="mt-1 font-headline text-xl font-bold text-on-surface">{summary.within_7_days}</p>
            <p className="text-on-surface-variant">lots restants</p>
          </div>
          <div className="rounded-xl bg-info/10 border border-info/30 p-3">
            <p className="font-bold uppercase tracking-wider text-info">≤ 30 jours</p>
            <p className="mt-1 font-headline text-xl font-bold text-on-surface">{summary.within_30_days}</p>
            <p className="text-on-surface-variant">lots restants</p>
          </div>
          <div className="rounded-xl bg-surface-container border border-surface-container-highest/60 p-3">
            <p className="font-bold uppercase tracking-wider text-on-surface-variant">Valeur affichée</p>
            <p className="mt-1 font-headline text-xl font-bold text-on-surface">{formatMoney(summary.total_value)}</p>
            <p className="text-on-surface-variant">{summary.lots} lot(s) · horizon {data?.horizon}</p>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="flex items-center gap-2 rounded-xl border border-error/30 bg-error-container/30 p-3 font-bold text-error">
          <AlertCircle className="w-4 h-4" /> {error}
        </p>
      )}

      <div className="rounded-xl bg-surface-container border border-surface-container-highest/60 overflow-hidden">
        <div className="overflow-x-auto max-h-[calc(100vh-420px)] overflow-y-auto">
          <table className="w-full text-left text-xs min-w-[760px]">
            <thead className="sticky top-0 bg-surface-container-high text-on-surface-variant uppercase tracking-wider text-[11px] z-10">
              <tr>
                <th className="p-3">Produit</th>
                <th className="p-3">Lot</th>
                <th className="p-3">Péremption</th>
                <th className="p-3 text-center">Échéance</th>
                <th className="p-3 text-right">Quantité</th>
                <th className="p-3 text-right">Valeur</th>
                <th className="p-3 text-right">Traçabilité</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-container-highest/40">
              {(data?.lots || []).map(row => (
                <tr key={row.lot_id} className="hover:bg-surface-container-high/40">
                  <td className="p-3">
                    <p className="font-bold text-on-surface">{row.product_name}</p>
                    <p className="text-[10px] text-on-surface-variant">
                      {row.sku_code}{row.variant_label ? ` · ${row.variant_label}` : ''}
                    </p>
                  </td>
                  <td className="p-3 font-mono font-bold text-info">{row.lot_code}</td>
                  <td className="p-3 text-on-surface">{formatDate(row.expiry_date)}</td>
                  <td className="p-3 text-center">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${expiryTone(row.days_to_expiry)}`}>
                      {expiryLabel(row.days_to_expiry)}
                    </span>
                  </td>
                  <td className="p-3 text-right font-mono font-bold">{row.qty}</td>
                  <td className="p-3 text-right font-mono">{formatMoney(row.value)}</td>
                  <td className="p-3 text-right">
                    <button
                      type="button"
                      onClick={() => setRecallLotId(row.lot_id)}
                      className="min-h-[36px] px-2.5 rounded-lg bg-surface-container-high border border-surface-container-highest/60 text-[11px] font-bold inline-flex items-center gap-1.5"
                    >
                      <Search className="w-3.5 h-3.5" /> Voir
                    </button>
                  </td>
                </tr>
              ))}
              {(data?.lots || []).length === 0 && !loading && (
                <tr>
                  <td colSpan={7} className="p-10 text-center text-on-surface-variant">
                    <CalendarClock className="w-7 h-7 mx-auto mb-2 opacity-40" />
                    Aucun lot avec du stock dans cet horizon.
                  </td>
                </tr>
              )}
              {loading && (data?.lots || []).length === 0 && (
                <tr>
                  <td colSpan={7} className="p-10 text-center text-on-surface-variant">
                    <RefreshCw className="w-6 h-6 mx-auto mb-2 animate-spin text-primary" />
                    Chargement des lots…
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {recallLotId && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div
            ref={recallDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Traçabilité du lot"
            tabIndex={-1}
            className="w-full max-w-3xl max-h-[92dvh] bg-surface-container border border-surface-container-highest/60 rounded-t-2xl sm:rounded-2xl overflow-hidden flex flex-col text-on-surface outline-none"
          >
            <header className="shrink-0 flex items-center justify-between gap-3 px-4 py-3 border-b border-surface-container-highest/60 bg-surface-container-low">
              <h2 className="font-headline font-bold text-base">
                Traçabilité {recall?.lot?.lot_code ? `— lot ${recall.lot.lot_code}` : ''}
              </h2>
              <button
                type="button"
                onClick={() => setRecallLotId(null)}
                className="min-w-[44px] min-h-[44px] rounded-xl hover:bg-surface-container-high text-on-surface-variant"
                aria-label="Fermer"
              >
                ✕
              </button>
            </header>
            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4 text-xs">
              {recallError && (
                <p role="alert" className="flex items-center gap-2 rounded-xl border border-error/30 bg-error-container/30 p-3 font-bold text-error">
                  <AlertCircle className="w-4 h-4" /> {recallError}
                </p>
              )}
              {recallLoading && !recall && (
                <p className="p-6 text-center text-on-surface-variant">
                  <RefreshCw className="w-6 h-6 mx-auto mb-2 animate-spin text-primary" /> Chargement…
                </p>
              )}
              {recall?.lot && (
                <>
                  <div className="rounded-xl bg-surface-container-high/60 border border-surface-container-highest/60 p-3">
                    <p className="font-bold text-on-surface">{recall.lot.product_name}</p>
                    <p className="text-on-surface-variant">
                      Lot <span className="font-mono font-bold">{recall.lot.lot_code}</span>
                      {' · '}péremption {recall.lot.expiry_date ? formatDate(recall.lot.expiry_date) : '—'}
                      {' · '}reste {recall.lot.remaining_qty} ({formatMoney(recall.lot.remaining_value)})
                    </p>
                    <p className="mt-1 text-on-surface-variant">
                      Acheté {recall.summary.purchased_qty} · vendu {recall.summary.sold_qty} ·
                      remboursé {recall.summary.refunded_qty} · {recall.summary.customers} client(s) à contacter
                    </p>
                  </div>

                  <section>
                    <h3 className="font-bold uppercase tracking-wider text-on-surface-variant mb-1.5">
                      Réceptions ({recall.purchases.length})
                    </h3>
                    <div className="overflow-x-auto rounded-xl border border-surface-container-highest/60">
                      <table className="w-full text-left text-xs min-w-[420px]">
                        <thead className="bg-surface-container-high text-on-surface-variant text-[10px] uppercase">
                          <tr>
                            <th className="p-2">Achat</th>
                            <th className="p-2">Date</th>
                            <th className="p-2">Fournisseur</th>
                            <th className="p-2 text-right">Quantité</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-surface-container-highest/40">
                          {recall.purchases.map((row: any, index: number) => (
                            <tr key={`${row.purchase_id}-${index}`}>
                              <td className="p-2 font-mono">{row.purchase_number}</td>
                              <td className="p-2">{formatDate(row.date)}</td>
                              <td className="p-2">{row.supplier_name}</td>
                              <td className="p-2 text-right font-mono">{row.qty_base}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>

                  <section>
                    <h3 className="font-bold uppercase tracking-wider text-on-surface-variant mb-1.5">
                      Ventes ({recall.sales.length})
                    </h3>
                    <div className="overflow-x-auto rounded-xl border border-surface-container-highest/60">
                      <table className="w-full text-left text-xs min-w-[520px]">
                        <thead className="bg-surface-container-high text-on-surface-variant text-[10px] uppercase">
                          <tr>
                            <th className="p-2">Ticket</th>
                            <th className="p-2">Date</th>
                            <th className="p-2">Client</th>
                            <th className="p-2">Téléphone</th>
                            <th className="p-2 text-right">Quantité</th>
                            <th className="p-2 text-right">Remboursé</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-surface-container-highest/40">
                          {recall.sales.map((row: any, index: number) => (
                            <tr key={`${row.sale_id}-${index}`}>
                              <td className="p-2 font-mono">{row.receipt_number}</td>
                              <td className="p-2">{formatDate(row.date)}</td>
                              <td className="p-2">{row.customer_name || 'Client comptoir'}</td>
                              <td className="p-2 font-mono">{row.customer_phone || '—'}</td>
                              <td className="p-2 text-right font-mono">{row.qty_base}</td>
                              <td className="p-2 text-right font-mono">{row.quantity_refunded || 0}</td>
                            </tr>
                          ))}
                          {recall.sales.length === 0 && (
                            <tr>
                              <td colSpan={6} className="p-5 text-center text-on-surface-variant">
                                Aucune vente sur ce lot.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </section>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {!includeExpired && (summary?.expired_lots || 0) > 0 && (
        <p className="flex items-center gap-2 rounded-xl border border-warning/30 bg-warning/10 p-3 font-bold text-warning">
          <AlertTriangle className="w-4 h-4" />
          {summary?.expired_lots} lot(s) périmé(s) avec du stock ne sont pas affichés. Cochez « Inclure les lots périmés ».
        </p>
      )}
    </div>
  );
};

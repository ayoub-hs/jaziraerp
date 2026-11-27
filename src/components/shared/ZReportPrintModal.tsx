import React, { useEffect, useState } from 'react';
import { AlertTriangle, Printer, X } from 'lucide-react';
import { formatDateTime, formatMoney } from '../../utils/formatters.js';
import { getShopInfo } from '../../services/shopInfo.js';
import { printZReportThermal } from '../../services/hardware/zReportPrinter.js';
import type { ZReportSessionData } from '../../services/hardware/escpos.js';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';

export interface ZReportData {
  session_number: string;
  counter_name: string;
  cashier_name: string;
  opened_at: string;
  closed_at: string | null;
  status: string;
  opening_cash: number;
  cash_sales: number;
  cash_refunds: number;
  cash_in: number;
  cash_out: number;
  expected_cash: number | null;
  counted_cash: number | null;
  difference: number | null;
  payments: Record<string, number | string | undefined>;
  tax_summary: any;
  movements: any[];
  notes: string;
  provisional: boolean;
}

function amount(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function optionalAmount(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function normalizeZReportData(raw: any, provisionalOverride?: boolean): ZReportData {
  const session = raw?.session || raw || {};
  const cash = raw?.live_cash_breakdown || raw?.cash_breakdown || {};
  const audit = raw?.audit_breakdown || {};
  const countedRaw = session.counted_cash
    ?? session.closing_cash_counted
    ?? raw?.counted_cash
    ?? raw?.closing_cash_counted
    ?? cash.counted_cash;
  const differenceRaw = session.difference
    ?? session.variance
    ?? raw?.difference
    ?? raw?.variance;
  return {
    session_number: String(session.session_number || raw?.session_number || '—'),
    counter_name: String(session.counter_name || raw?.counter_name || '—'),
    cashier_name: String(raw?.cashier_name || session.cashier_name || audit.cashier_name || '—'),
    opened_at: String(session.opened_at || raw?.opened_at || ''),
    closed_at: session.closed_at ?? raw?.closed_at ?? null,
    status: String(session.status || raw?.status || ''),
    opening_cash: amount(cash.opening_cash ?? session.opening_cash ?? raw?.opening_cash),
    cash_sales: amount(cash.cash_sales ?? raw?.cash_sales ?? audit.cash_sales),
    cash_refunds: amount(cash.cash_refunds ?? raw?.cash_refunds ?? audit.cash_refunds),
    cash_in: amount(cash.cash_in ?? raw?.cash_in ?? audit.cash_in),
    cash_out: amount(cash.cash_out ?? raw?.cash_out ?? audit.cash_out),
    expected_cash: optionalAmount(cash.expected_cash ?? session.expected_cash ?? raw?.expected_cash),
    counted_cash: optionalAmount(countedRaw),
    difference: optionalAmount(differenceRaw),
    payments: raw?.payments || {},
    tax_summary: raw?.tax_summary || {},
    movements: Array.isArray(raw?.movements) ? raw.movements : [],
    notes: String(session.notes ?? raw?.notes ?? ''),
    provisional: provisionalOverride ?? Boolean(
      raw?.provisional
      || String(session.status || raw?.status || '').toUpperCase() === 'OPEN'
    )
  };
}

export function toZReportSessionData(data: ZReportData): ZReportSessionData {
  return {
    session_number: data.session_number,
    counter_name: data.counter_name,
    opened_at: data.opened_at,
    closed_at: data.closed_at || undefined,
    opening_cash: data.opening_cash,
    cash_sales: data.cash_sales,
    cash_refunds: data.cash_refunds,
    cash_in: data.cash_in,
    cash_out: data.cash_out,
    expected_cash: data.expected_cash ?? 0,
    closing_cash_counted: data.counted_cash ?? undefined,
    counted_cash: data.counted_cash ?? undefined,
    variance: data.difference ?? undefined,
    difference: data.difference ?? undefined,
    tax_summary: data.tax_summary,
    payments: data.payments as any,
    movements: data.movements as any,
    notes: data.notes
  };
}

interface ZReportPrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  sessionData: any;
  provisional?: boolean;
  width?: 58 | 80;
}

/**
 * HTML Z report shared by the POS close flow and the back-office reprint. It is
 * the non-hardware fallback: printing succeeds only after this document exists.
 */
export const ZReportPrintModal: React.FC<ZReportPrintModalProps> = ({
  isOpen,
  onClose,
  sessionData,
  provisional,
  width
}) => {
  useModalScanPause(isOpen);
  const [printing, setPrinting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [settingWidth, setSettingWidth] = useState<58 | 80>(() =>
    String(getShopInfo().printer_width) === '80' ? 80 : 58
  );
  const data = React.useMemo(
    () => normalizeZReportData(sessionData, provisional),
    [sessionData, provisional]
  );
  const resolvedWidth: 58 | 80 = width ?? settingWidth;
  const shop = getShopInfo();

  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  useEffect(() => {
    if (isOpen) setError(null);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || width) return;
    let alive = true;
    fetch('/api/settings')
      .then(res => res.ok ? res.json() : null)
      .then(settings => {
        if (alive && settings) setSettingWidth(settings.printer_width === '80' ? 80 : 58);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [isOpen, width]);

  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);

  if (!isOpen) return null;

  const handlePrint = async () => {
    if (data.provisional) {
      setError('Rapport Z provisoire : l’impression officielle attend la synchronisation.');
      return;
    }
    setPrinting(true);
    setError(null);
    try {
      const result = await printZReportThermal(toZReportSessionData(data), resolvedWidth, {
        printHtml: () => window.print()
      });
      if (!result.success) setError(result.error || 'Impression indisponible.');
    } finally {
      setPrinting(false);
    }
  };

  const paymentRows: Array<[string, number]> = [
    ['Espèces', amount(data.payments.cash_paid)],
    ['Carte', amount(data.payments.card_paid)],
    ['Chèque', amount(data.payments.check_paid)],
    ['Traite', amount(data.payments.traite_paid)],
    ['Virement', amount(data.payments.transfer_paid)],
    ['Portefeuille', amount(data.payments.wallet_paid)],
    ['Crédit', amount(data.payments.credit_amount)]
  ];
  const vatRates = Array.isArray(data.tax_summary?.rates) ? data.tax_summary.rates : [];

  return (
    <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-background/80 backdrop-blur-md p-2 sm:p-4 overflow-y-auto print:p-0 print:bg-white print:static print:overflow-visible">
      <div ref={dialogRef} role="dialog" aria-modal="true" className="my-auto bg-surface-container rounded-2xl shadow-2xl max-w-sm w-full max-h-[calc(100dvh-1rem)] overflow-hidden flex flex-col border border-surface-container-highest/60 text-on-surface print:border-none print:shadow-none print:w-auto print:max-w-none print:overflow-visible print:h-auto print:max-h-none">
        <div className="shrink-0 bg-surface-container-low px-4 py-3 flex items-center justify-between border-b border-surface-container-highest/60 print:hidden">
          <div className="flex items-center gap-2">
            <Printer className="w-4 h-4 text-primary" />
            <div>
              <h2 className="text-sm font-headline font-bold">Rapport Z</h2>
              <p className="text-[10px] text-on-surface-variant">
                {resolvedWidth} mm · {data.provisional ? 'provisoire' : 'officiel'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg hover:bg-surface-container-high"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 bg-surface-container-lowest flex justify-center print:p-0 print:bg-white print:overflow-visible">
          <div
            data-testid="z-report"
            data-provisional={data.provisional ? 'true' : 'false'}
            className={`printable-z-report bg-white text-black p-4 shadow-sm border border-slate-300 w-[240px] text-xs font-mono leading-tight print:shadow-none print:border-none print:m-0 print:p-1 ${resolvedWidth === 80 ? 'z-report-80' : 'z-report-58'}`}
            style={{ fontFamily: 'Courier, monospace' }}
          >
            <div className="text-center pb-2 border-b border-dashed border-black">
              {shop.shop_name ? <div className="font-bold text-sm uppercase">{shop.shop_name}</div> : null}
              {shop.shop_address ? <div>{shop.shop_address}</div> : null}
              {shop.shop_phone ? <div>Tél: {shop.shop_phone}</div> : null}
              {shop.tax_id ? <div>MF: {shop.tax_id}</div> : null}
              <div className="font-bold mt-2">{data.provisional ? 'RAPPORT Z PROVISOIRE' : 'RAPPORT Z'}</div>
              {data.provisional && <div className="font-bold">PROVISOIRE — APRÈS SYNCHRONISATION</div>}
            </div>

            <div className="py-2 border-b border-dashed border-black space-y-0.5">
              <div className="flex justify-between"><span>Session:</span><span className="font-bold">{data.session_number}</span></div>
              <div className="flex justify-between"><span>Caisse:</span><span>{data.counter_name}</span></div>
              <div className="flex justify-between"><span>Caissier:</span><span>{data.cashier_name}</span></div>
              <div className="flex justify-between"><span>Ouverture:</span><span>{formatDateTime(data.opened_at)}</span></div>
              <div className="flex justify-between"><span>Clôture:</span><span>{data.closed_at ? formatDateTime(data.closed_at) : '—'}</span></div>
              <div className="flex justify-between"><span>Statut:</span><span>{data.provisional ? 'PROVISOIRE' : 'CLÔTURÉE'}</span></div>
            </div>

            <div className="py-2 border-b border-dashed border-black space-y-0.5">
              <div className="font-bold uppercase">Espèces</div>
              <div className="flex justify-between"><span>Fond de caisse</span><span>{formatMoney(data.opening_cash)}</span></div>
              <div className="flex justify-between"><span>Ventes espèces</span><span>{formatMoney(data.cash_sales)}</span></div>
              <div className="flex justify-between"><span>Remboursements</span><span>-{formatMoney(data.cash_refunds)}</span></div>
              <div className="flex justify-between"><span>Entrées</span><span>{formatMoney(data.cash_in)}</span></div>
              <div className="flex justify-between"><span>Sorties</span><span>-{formatMoney(data.cash_out)}</span></div>
              <div className="flex justify-between font-bold border-t border-black pt-1"><span>Attendu</span><span>{data.expected_cash === null ? '—' : formatMoney(data.expected_cash)}</span></div>
              <div className="flex justify-between font-bold"><span>Compté</span><span>{data.counted_cash === null ? '—' : formatMoney(data.counted_cash)}</span></div>
              <div className="flex justify-between font-bold"><span>Écart</span><span>{data.difference === null ? '—' : formatMoney(data.difference)}</span></div>
            </div>

            <div className="py-2 border-b border-dashed border-black space-y-0.5">
              <div className="font-bold uppercase">Encaissements</div>
              <div className="flex justify-between"><span>Ventes</span><span>{String(data.payments.sales_count ?? '—')}</span></div>
              <div className="flex justify-between"><span>Total TTC</span><span>{formatMoney(amount(data.payments.total_sales_ttc))}</span></div>
              {paymentRows.map(([label, value]) => (
                <div key={label} className="flex justify-between"><span>{label}</span><span>{formatMoney(value)}</span></div>
              ))}
              {amount(data.payments.timbre_total) > 0 && (
                <div className="flex justify-between"><span>Timbre</span><span>{formatMoney(amount(data.payments.timbre_total))}</span></div>
              )}
              {amount(data.payments.vat_retention_total) > 0 && (
                <div className="flex justify-between"><span>TVA retenue</span><span>{formatMoney(amount(data.payments.vat_retention_total))}</span></div>
              )}
            </div>

            <div className="py-2 border-b border-dashed border-black space-y-0.5">
              <div className="font-bold uppercase">TVA</div>
              {vatRates.length === 0 && <div className="flex justify-between"><span>TVA</span><span>{formatMoney(amount(data.tax_summary?.tva_amount))}</span></div>}
              {vatRates.map((row: any, index: number) => (
                <div key={`${row.rate}-${index}`} className="flex justify-between">
                  <span>TVA {row.rate}%</span>
                  <span>{formatMoney(amount(row.amount))}</span>
                </div>
              ))}
              {amount(data.tax_summary?.fodec_amount) > 0 && (
                <div className="flex justify-between"><span>FODEC</span><span>{formatMoney(amount(data.tax_summary.fodec_amount))}</span></div>
              )}
              {amount(data.tax_summary?.timbre_amount) > 0 && (
                <div className="flex justify-between"><span>Timbre</span><span>{formatMoney(amount(data.tax_summary.timbre_amount))}</span></div>
              )}
            </div>

            {data.movements.length > 0 && (
              <div className="py-2 border-b border-dashed border-black space-y-0.5">
                <div className="font-bold uppercase">Mouvements</div>
                {data.movements.map((movement: any) => (
                  <div key={movement.id || `${movement.type}-${movement.amount}-${movement.reason}`} className="flex justify-between gap-2">
                    <span className="truncate">{movement.type === 'CASH_IN' ? 'Entrée' : 'Sortie'} · {movement.reason}</span>
                    <span className="whitespace-nowrap">{formatMoney(amount(movement.amount))}</span>
                  </div>
                ))}
              </div>
            )}

            {data.notes && (
              <div className="py-2 border-b border-dashed border-black">
                <div className="font-bold uppercase">Notes</div>
                <div className="whitespace-pre-line">{data.notes}</div>
              </div>
            )}

            <div className="text-center pt-2">
              <div>{data.provisional ? 'Z provisoire — à régénérer après synchronisation' : 'Rapport Z officiel'}</div>
            </div>
          </div>
        </div>

        <div className="shrink-0 p-3 sm:p-4 bg-surface-container-low border-t border-surface-container-highest/60 space-y-2 print:hidden">
          {data.provisional && (
            <div role="alert" className="rounded-xl bg-warning/15 border border-warning/30 px-3 py-2 text-xs font-bold text-warning flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              PROVISOIRE — l’impression officielle sera possible après synchronisation.
            </div>
          )}
          {error && (
            <div role="alert" className="rounded-xl bg-error/15 border border-error/30 px-3 py-2 text-xs font-bold text-error">
              {error}
            </div>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 min-h-[44px] rounded-xl bg-surface-container-high text-on-surface font-bold text-xs"
            >
              Fermer
            </button>
            <button
              type="button"
              onClick={() => void handlePrint()}
              disabled={printing || data.provisional}
              className="flex-1 min-h-[44px] rounded-xl bg-primary text-on-primary font-bold text-xs flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <Printer className="w-4 h-4" />
              {printing ? 'Impression…' : 'Imprimer'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

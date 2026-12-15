import React from 'react';
import { formatMoney, roundMoney } from '../../utils/formatters.js';

export type SettlementStatus =
  | 'PAID'
  | 'PARTIALLY_PAID'
  | 'CREDIT'
  | 'RECEIVABLE'
  | 'REFUNDED'
  | 'PARTIALLY_REFUNDED';

export interface SettlementView {
  status: SettlementStatus;
  cashTendered: number;
  cashPaid: number;
  card: number;
  check: number;
  traite: number;
  transfer: number;
  wallet: number;
  credit: number;
  change: number;
  amountPaid: number;
  amountReceivable: number;
  totalDue: number;
}

const STATUS_LABELS: Record<SettlementStatus, string> = {
  PAID: 'Payé',
  PARTIALLY_PAID: 'Partiel',
  CREDIT: 'À crédit',
  RECEIVABLE: 'À encaisser',
  REFUNDED: 'Remboursé',
  PARTIALLY_REFUNDED: 'Partiellement remboursé'
};

export function settlementStatusLabel(status: SettlementStatus): string {
  return STATUS_LABELS[status] || 'Statut inconnu';
}

function normalizedStatus(value: unknown): SettlementStatus | null {
  const status = String(value || '').toUpperCase() as SettlementStatus;
  return Object.prototype.hasOwnProperty.call(STATUS_LABELS, status) ? status : null;
}

/**
 * The server is authoritative when it provides `settlement_status`. The local
 * fallback keeps the POS success receipt consistent until the sale is fetched
 * again, and makes a credit sale impossible to display as "Payé".
 */
export function settlementView(sale: any): SettlementView {
  const cashPaid = roundMoney(Number(sale?.cash_paid) || 0);
  const change = roundMoney(Number(sale?.change_given) || 0);
  const cashTendered = roundMoney(Number(sale?.cash_tendered) || (cashPaid + change));
  const card = roundMoney(Number(sale?.card_paid) || 0);
  const check = roundMoney(Number(sale?.check_paid) || 0);
  const traite = roundMoney(Number(sale?.traite_paid) || 0);
  const transfer = roundMoney(Number(sale?.transfer_paid) || 0);
  const wallet = roundMoney(Number(sale?.wallet_paid) || 0);
  const credit = roundMoney(Number(sale?.credit_amount) || 0);
  const totalDue = roundMoney(
    Number(sale?.total_due) || (Number(sale?.total_ttc) || 0) + (Number(sale?.timbre_amount) || 0)
  );
  const immediate = roundMoney(
    cashPaid + card + transfer + wallet + (Number(sale?.vat_retention_paid) || 0)
  );
  const amountPaid = roundMoney(
    Number.isFinite(Number(sale?.amount_paid)) && sale?.amount_paid !== undefined && sale?.amount_paid !== null
      ? Number(sale.amount_paid)
      : immediate
  );
  const amountReceivable = roundMoney(
    Number.isFinite(Number(sale?.amount_receivable)) && sale?.amount_receivable !== undefined && sale?.amount_receivable !== null
      ? Number(sale.amount_receivable)
      : check + traite + credit
  );

  let status = normalizedStatus(sale?.settlement_status);
  if (!status) {
    if (sale?.status === 'FULLY_REFUNDED') status = 'REFUNDED';
    else if (sale?.status === 'PARTIALLY_REFUNDED') status = 'PARTIALLY_REFUNDED';
    else if (check + traite > 0.0005) status = 'RECEIVABLE';
    else if (credit > 0.0005 && amountPaid <= 0.0005) status = 'CREDIT';
    else if (credit > 0.0005) status = 'PARTIALLY_PAID';
    else if (amountPaid + 0.0005 < totalDue) status = 'PARTIALLY_PAID';
    else status = 'PAID';
  }

  // Defence in depth: a stale/legacy DTO must never turn a credit sale into
  // "Payé". The server also enforces this in attachSettlement().
  if ((status === 'PAID' || status === 'PARTIALLY_PAID') && credit > 0.0005) {
    status = amountPaid <= 0.0005 ? 'CREDIT' : 'PARTIALLY_PAID';
  }

  return {
    status,
    cashTendered,
    cashPaid,
    card,
    check,
    traite,
    transfer,
    wallet,
    credit,
    change,
    amountPaid,
    amountReceivable,
    totalDue
  };
}

const TONE_CLASSES: Record<SettlementStatus, string> = {
  PAID: 'bg-success/15 border-success/30 text-success',
  PARTIALLY_PAID: 'bg-warning/15 border-warning/30 text-warning',
  CREDIT: 'bg-warning/15 border-warning/30 text-warning',
  RECEIVABLE: 'bg-info/15 border-info/30 text-info',
  REFUNDED: 'bg-error/15 border-error/30 text-error',
  PARTIALLY_REFUNDED: 'bg-error/10 border-error/30 text-error'
};

export const SettlementBadge: React.FC<{ sale: any; className?: string; plain?: boolean }> = ({ sale, className = '', plain = false }) => {
  const view = settlementView(sale);
  return (
    <span
      data-testid="settlement-badge"
      data-settlement-status={view.status}
      className={`inline-flex items-center rounded-lg border px-2 py-0.5 text-pos-badge font-bold whitespace-nowrap ${
        plain
          ? 'border-current bg-transparent text-current'
          : TONE_CLASSES[view.status]
      } print:bg-transparent print:text-black print:border-black ${className}`}
    >
      {settlementStatusLabel(view.status)}
    </span>
  );
};

interface PaymentBreakdownProps {
  sale: any;
  variant?: 'full' | 'compact';
  title?: string;
  showStatus?: boolean;
  /** White printable receipt: inherit black ink instead of theme tones. */
  plain?: boolean;
  className?: string;
}

/**
 * One canonical tender order shared by the receipt, the sales list, the sale
 * detail and the refund caps. Labels and order are contractual; do not reorder.
 */
export const PaymentBreakdown: React.FC<PaymentBreakdownProps> = ({
  sale,
  variant = 'full',
  title,
  showStatus = true,
  plain = false,
  className = ''
}) => {
  const view = settlementView(sale);
  const rows: Array<{ label: string; value: number; emphasis?: boolean }> = [
    { label: 'Espèces remises', value: view.cashTendered },
    { label: 'Espèces appliquées', value: view.cashPaid },
    { label: 'Carte', value: view.card },
    { label: 'Chèque', value: view.check },
    { label: 'Traite', value: view.traite },
    { label: 'Virement', value: view.transfer },
    { label: 'Portefeuille', value: view.wallet },
    { label: 'Crédit', value: view.credit },
    { label: 'Rendu', value: view.change },
    { label: 'Net encaissé', value: view.amountPaid, emphasis: true },
    { label: 'Reste dû', value: view.amountReceivable, emphasis: true }
  ];
  // T13: tickets (and every full breakdown) print only non-zero tenders.
  // Exact cash tendered == applied collapses to the single remises line;
  // settlement totals always stay so the ticket still reconciles.
  const dedupedRows = rows.filter(row => !(
    row.label === 'Espèces appliquées'
    && view.cashPaid > 0.0005
    && Math.abs(view.cashTendered - view.cashPaid) <= 0.0005
  ));
  const visibleRows = dedupedRows.filter(
    row => row.value > 0.0005 || row.label === 'Net encaissé' || row.label === 'Reste dû'
  );

  if (variant === 'compact') {
    return (
      <div className={`space-y-1 ${className}`} data-testid="payment-breakdown" data-variant="compact">
        <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-pos-badge">
          {visibleRows.map(row => (
            <span key={row.label} className={row.emphasis ? 'font-bold' : ''}>
              <span className="text-on-surface-variant print:text-black">{row.label}:</span>{' '}
              <span className="font-mono tabular-nums">{formatMoney(row.value)}</span>
            </span>
          ))}
        </div>
        {showStatus && <SettlementBadge sale={sale} plain={plain} />}
      </div>
    );
  }

  return (
    <div className={`space-y-1 ${className}`} data-testid="payment-breakdown" data-variant="full">
      {title && <div className="font-bold uppercase tracking-wide">{title}</div>}
      <dl className="space-y-0.5">
        {visibleRows.map(row => (
          <div key={row.label} className={`flex justify-between gap-3 ${row.emphasis ? 'font-bold border-t border-current/20 pt-1' : ''}`}>
            <dt>{row.label}</dt>
            <dd className="font-mono tabular-nums whitespace-nowrap">{formatMoney(row.value)}</dd>
          </div>
        ))}
      </dl>
      {showStatus && <SettlementBadge sale={sale} plain={plain} className="mt-1" />}
    </div>
  );
};

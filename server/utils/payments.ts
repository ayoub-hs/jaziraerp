import { round3 } from './money.js';
import {
  normalizeCashRoundingMode,
  roundCashChange,
  type CashRoundingMode
} from '../../shared/cashRounding.js';

export interface SalePaymentInput {
  total_ttc: number;
  subtotal: number;
  total_discount?: number | null;
  cash_paid?: number | null;
  cash_tendered?: number | null;
  check_paid?: number | null;
  card_paid?: number | null;
  wallet_paid?: number | null;
  credit_amount?: number | null;
  traite_paid?: number | null;
  transfer_paid?: number | null;
  /** VAT withheld by a public entity (Code TVA art. 19 bis); a non-cash tender. */
  vat_retention_paid?: number | null;
  /** Cash-change rounding policy; the server resolves it from settings or sync. */
  cash_rounding_mode?: CashRoundingMode | string | null;
}

export interface SalePaymentResult {
  ok: boolean;
  error?: string;
  cash_paid: number;
  cash_tendered: number;
  check_paid: number;
  card_paid: number;
  wallet_paid: number;
  credit_amount: number;
  traite_paid: number;
  transfer_paid: number;
  vat_retention_paid: number;
  change_given: number;
  /** rounded cash change - exact change; internal drawer adjustment. */
  cash_rounding_amount: number;
}

function toFiniteNumber(value: unknown, field: string): { ok: boolean; value: number; error?: string } {
  if (value === undefined || value === null || value === '') {
    return { ok: true, value: 0 };
  }
  const num = Number(value);
  if (!Number.isFinite(num)) {
    return { ok: false, value: 0, error: `${field} doit être un nombre fini` };
  }
  return { ok: true, value: num };
}

/**
 * Shared payment validation for online sales and offline sync flush.
 * - All amounts must be finite and non-negative.
 * - cash_paid + check_paid + card_paid + wallet_paid + credit_amount + traite_paid + transfer_paid must equal total_ttc.
 * - cash_tendered must cover cash_paid (defaults to cash_paid when absent = exact tender).
 * - change_given is the cash change after the configured cash-only rounding.
 * - cash_rounding_amount is the internal rounded-minus-exact difference.
 * - total_discount must be finite and between 0 and the subtotal.
 */
export function validateSalePayment(input: SalePaymentInput): SalePaymentResult {
  const fail = (error: string): SalePaymentResult => ({
    ok: false,
    error,
    cash_paid: 0,
    cash_tendered: 0,
    check_paid: 0,
    card_paid: 0,
    wallet_paid: 0,
    credit_amount: 0,
    traite_paid: 0,
    transfer_paid: 0,
    vat_retention_paid: 0,
    change_given: 0,
    cash_rounding_amount: 0
  });

  const totalRes = toFiniteNumber(input.total_ttc, 'total_ttc');
  if (!totalRes.ok) return fail(totalRes.error!);
  const subtotalRes = toFiniteNumber(input.subtotal, 'subtotal');
  if (!subtotalRes.ok) return fail(subtotalRes.error!);
  const discountRes = toFiniteNumber(input.total_discount ?? 0, 'total_discount');
  if (!discountRes.ok) return fail(discountRes.error!);
  const cashRes = toFiniteNumber(input.cash_paid ?? 0, 'cash_paid');
  if (!cashRes.ok) return fail(cashRes.error!);
  const checkRes = toFiniteNumber(input.check_paid ?? 0, 'check_paid');
  if (!checkRes.ok) return fail(checkRes.error!);
  const cardRes = toFiniteNumber(input.card_paid ?? 0, 'card_paid');
  if (!cardRes.ok) return fail(cardRes.error!);
  const walletRes = toFiniteNumber(input.wallet_paid ?? 0, 'wallet_paid');
  if (!walletRes.ok) return fail(walletRes.error!);
  const creditRes = toFiniteNumber(input.credit_amount ?? 0, 'credit_amount');
  if (!creditRes.ok) return fail(creditRes.error!);
  const traiteRes = toFiniteNumber(input.traite_paid ?? 0, 'traite_paid');
  if (!traiteRes.ok) return fail(traiteRes.error!);
  const transferRes = toFiniteNumber(input.transfer_paid ?? 0, 'transfer_paid');
  if (!transferRes.ok) return fail(transferRes.error!);
  const retentionRes = toFiniteNumber(input.vat_retention_paid ?? 0, 'vat_retention_paid');
  if (!retentionRes.ok) return fail(retentionRes.error!);

  // Absent cash_tendered means exact tender (back-compat with exact-pay payloads).
  const tenderedRaw: unknown = input.cash_tendered;
  const tenderedRes = toFiniteNumber(
    tenderedRaw === undefined || tenderedRaw === null || tenderedRaw === ''
      ? cashRes.value
      : tenderedRaw,
    'cash_tendered'
  );
  if (!tenderedRes.ok) return fail(tenderedRes.error!);

  const total = round3(totalRes.value);
  const subtotal = round3(subtotalRes.value);
  const totalDiscount = round3(discountRes.value);
  const cashPaid = round3(cashRes.value);
  const checkPaid = round3(checkRes.value);
  const cardPaid = round3(cardRes.value);
  const walletPaid = round3(walletRes.value);
  const creditAmount = round3(creditRes.value);
  const traitePaid = round3(traiteRes.value);
  const transferPaid = round3(transferRes.value);
  const vatRetentionPaid = round3(retentionRes.value);
  const cashTendered = round3(tenderedRes.value);

  for (const [name, amount] of [
    ['total_ttc', total],
    ['subtotal', subtotal],
    ['total_discount', totalDiscount],
    ['cash_paid', cashPaid],
    ['cash_tendered', cashTendered],
    ['check_paid', checkPaid],
    ['card_paid', cardPaid],
    ['wallet_paid', walletPaid],
    ['credit_amount', creditAmount],
    ['traite_paid', traitePaid],
    ['transfer_paid', transferPaid],
    ['vat_retention_paid', vatRetentionPaid]
  ] as const) {
    if (amount < 0) return fail(`${name} doit être positif ou nul`);
  }

  if (totalDiscount > subtotal) {
    return fail(`total_discount (${totalDiscount} DT) ne peut pas dépasser le sous-total (${subtotal} DT)`);
  }

  const paidSum = round3(cashPaid + checkPaid + cardPaid + walletPaid + creditAmount + traitePaid + transferPaid + vatRetentionPaid);
  if (Math.abs(paidSum - total) > 0.0005) {
    return fail(
      `Le total des paiements (${paidSum} DT) ne correspond pas au total de la vente (${total} DT). Espèces : ${cashPaid}, Chèque : ${checkPaid}, Carte : ${cardPaid}, Portefeuille : ${walletPaid}, Crédit : ${creditAmount}, Traite : ${traitePaid}, Virement : ${transferPaid}, TVA retenue : ${vatRetentionPaid}`
    );
  }

  if (cashTendered < cashPaid) {
    return fail(`cash_tendered (${cashTendered} DT) ne peut pas être inférieur à cash_paid (${cashPaid} DT)`);
  }

  // Business logic invariant: Cash change cannot be given when credit is issued on a sale
  if (creditAmount > 0 && cashTendered > cashPaid) {
    return fail('Impossible de rendre de la monnaie en espèces sur une vente comportant du crédit client');
  }

  const roundedChange = roundCashChange(
    round3(cashTendered - cashPaid),
    normalizeCashRoundingMode(input.cash_rounding_mode)
  );

  return {
    ok: true,
    cash_paid: cashPaid,
    cash_tendered: cashTendered,
    check_paid: checkPaid,
    card_paid: cardPaid,
    wallet_paid: walletPaid,
    credit_amount: creditAmount,
    traite_paid: traitePaid,
    transfer_paid: transferPaid,
    vat_retention_paid: vatRetentionPaid,
    change_given: roundedChange.rounded,
    cash_rounding_amount: roundedChange.amount
  };
}

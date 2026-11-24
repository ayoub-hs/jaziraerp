import type { CartItem, Customer } from '../types/index.js';
import type { CartTotals } from './cart.js';

export interface SaleTenderInput {
  cash_paid: number;
  cash_tendered?: number;
  wallet_paid?: number;
  credit_amount?: number;
  check_paid?: number;
  card_paid?: number;
  traite_paid?: number;
  transfer_paid?: number;
  check_number?: string;
  check_bank?: string;
  check_due_date?: string;
  traite_number?: string;
  traite_bank?: string;
  traite_due_date?: string;
  transfer_reference?: string;
  transfer_bank?: string;
  card_reference?: string;
  total_discount?: number;
}

export interface SaleRequestInput {
  cart: CartItem[];
  customer: Customer | null;
  totals: CartTotals;
  saleDiscount: number;
  tender: SaleTenderInput;
}

/**
 * Builds the POST /api/sales body once for every POS path (desktop inline,
 * desktop checkout modal, mobile checkout). Keeping the quick-add flag and the
 * cashier-charged price snapshot in one place prevents the views drifting into
 * different payloads.
 */
export function buildSaleRequestPayload({
  cart,
  customer,
  totals,
  saleDiscount,
  tender
}: SaleRequestInput): Record<string, any> {
  const taxSnapshot = Array.isArray(totals.taxLines)
    ? {
        subtotal_ht: totals.subtotalHT,
        tva_amount: totals.tvaAmount,
        total_ttc: totals.totalTTC,
        tax_breakdown: totals.taxBreakdown,
        lines: totals.taxLines
      }
    : undefined;

  return {
    customer_id: customer?.id || null,
    items: cart.map(item => ({
      product_id: item.product_id || null,
      pack_size_id: item.selected_pack_size_id || null,
      description: item.name,
      quantity: item.quantity,
      unit_price: item.unit_price,
      price_overridden: Boolean(item.price_overridden),
      pack_multiplier: item.pack_multiplier || 1,
      is_quick_add: Boolean(item.is_quick_add),
      discount_amount: item.discount_amount || 0,
      container_type_id: item.container_type_id || null,
      container_capacity_liters: item.container_capacity_liters || null,
      loan_container: Boolean(item.loan_container)
    })),
    total_discount: tender.total_discount !== undefined ? tender.total_discount : saleDiscount,
    subtotal_ht: totals.subtotalHT,
    tva_rate: totals.tvaRate,
    tva_amount: totals.tvaAmount,
    tax_breakdown: totals.taxBreakdown,
    tax_snapshot: taxSnapshot,
    total_ttc: totals.totalTTC,
    cash_paid: tender.cash_paid,
    cash_tendered: tender.cash_tendered !== undefined ? tender.cash_tendered : tender.cash_paid,
    wallet_paid: tender.wallet_paid || 0,
    credit_amount: tender.credit_amount || 0,
    check_paid: tender.check_paid || 0,
    card_paid: tender.card_paid || 0,
    traite_paid: tender.traite_paid || 0,
    transfer_paid: tender.transfer_paid || 0,
    check_number: tender.check_number || null,
    check_bank: tender.check_bank || null,
    check_due_date: tender.check_due_date || null,
    traite_number: tender.traite_number || null,
    traite_bank: tender.traite_bank || null,
    traite_due_date: tender.traite_due_date || null,
    transfer_reference: tender.transfer_reference || null,
    transfer_bank: tender.transfer_bank || null,
    card_reference: tender.card_reference || null
  };
}

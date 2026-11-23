import { describe, it, expect } from 'vitest';
import { buildSaleRequestPayload } from './saleRequest.js';
import type { CartItem, Customer } from '../types/index.js';
import type { CartTotals } from './cart.js';

const totals: CartTotals = {
  subtotalHT: 16.807,
  tvaRate: 0.19,
  tvaAmount: 3.193,
  totalTTC: 20,
  rawTotalTTC: 20,
  totalDiscount: 0,
  itemCount: 2,
  totalPieces: 3,
  taxLines: [
    {
      net_total: 20,
      tax_total: 3.193,
      tax_profile_id: 'vat-19',
      tax_profile_code: 'TVA19',
      tax_breakdown: [
        { component_id: 'vat-19', code: 'TVA19', label: 'TVA 19%', kind: 'VAT', rate: 19, amount: 3.193 }
      ]
    }
  ],
  taxBreakdown: [
    { component_id: 'vat-19', code: 'TVA19', label: 'TVA 19%', kind: 'VAT', rate: 0.19, amount: 3.193, base: 16.807 }
  ]
};

const customer: Customer = {
  id: 'cust-1',
  name: 'Client',
  type: 'RETAIL',
  reseller_discount_percent: 0,
  wallet_balance: 0
};

const cart: CartItem[] = [
  {
    cart_item_id: 'cart-1',
    product_id: 'prod-1',
    name: 'Javel 5L',
    unit_price: 10,
    quantity: 2,
    pack_multiplier: 1,
    selected_pack_size_id: 'pack-1',
    discount_amount: 1,
    container_type_id: 'ct-1',
    container_capacity_liters: 5,
    loan_container: true
  },
  {
    cart_item_id: 'cart-2',
    is_quick_add: true,
    name: 'Service photocopie',
    unit_price: 3,
    quantity: 1,
    pack_multiplier: 1
  }
];

describe('buildSaleRequestPayload', () => {
  it('builds the same line contract for catalog and quick-add items', () => {
    const payload = buildSaleRequestPayload({
      cart,
      customer,
      totals,
      saleDiscount: 2,
      tender: {
        cash_paid: 18,
        cash_tendered: 20,
        wallet_paid: 0,
        credit_amount: 0,
        card_paid: 0,
        check_paid: 0,
        traite_paid: 0,
        transfer_paid: 0
      }
    });

    expect(payload.customer_id).toBe('cust-1');
    expect(payload.items).toHaveLength(2);
    expect(payload.items[0]).toMatchObject({
      product_id: 'prod-1',
      pack_size_id: 'pack-1',
      description: 'Javel 5L',
      quantity: 2,
      unit_price: 10,
      pack_multiplier: 1,
      is_quick_add: false,
      discount_amount: 1,
      container_type_id: 'ct-1',
      container_capacity_liters: 5,
      loan_container: true
    });
    expect(payload.items[1]).toMatchObject({
      product_id: null,
      description: 'Service photocopie',
      is_quick_add: true,
      pack_multiplier: 1,
      discount_amount: 0,
      container_type_id: null,
      loan_container: false
    });
  });

  it('carries totals, tender amounts and the sale discount', () => {
    const payload = buildSaleRequestPayload({
      cart,
      customer: null,
      totals,
      saleDiscount: 2,
      tender: { cash_paid: 15, cash_tendered: 20, wallet_paid: 3, credit_amount: 2 }
    });

    expect(payload.customer_id).toBeNull();
    expect(payload.total_discount).toBe(2);
    expect(payload.subtotal_ht).toBe(16.807);
    expect(payload.tva_rate).toBe(0.19);
    expect(payload.tva_amount).toBe(3.193);
    expect(payload.total_ttc).toBe(20);
    expect(payload.tax_breakdown).toEqual(totals.taxBreakdown);
    expect(payload.tax_snapshot).toMatchObject({
      subtotal_ht: 16.807,
      tva_amount: 3.193,
      total_ttc: 20,
      lines: totals.taxLines
    });
    expect(payload.cash_paid).toBe(15);
    expect(payload.cash_tendered).toBe(20);
    expect(payload.wallet_paid).toBe(3);
    expect(payload.credit_amount).toBe(2);
    expect(payload.check_paid).toBe(0);
    expect(payload.card_paid).toBe(0);
    expect(payload.traite_paid).toBe(0);
    expect(payload.transfer_paid).toBe(0);
  });

  it('lets the tender override the sale discount (checkout modal)', () => {
    const payload = buildSaleRequestPayload({
      cart,
      customer,
      totals,
      saleDiscount: 2,
      tender: { cash_paid: 20, total_discount: 0 }
    });
    expect(payload.total_discount).toBe(0);
  });

  it('defaults cash_tendered to cash_paid and forwards paper references', () => {
    const payload = buildSaleRequestPayload({
      cart,
      customer,
      totals,
      saleDiscount: 0,
      tender: {
        cash_paid: 5,
        check_paid: 5,
        check_number: 'CHQ-1',
        check_bank: 'BIAT',
        traite_number: 'TR-1',
        traite_bank: 'UIB',
        traite_due_date: '2026-12-31',
        transfer_reference: 'VIR-1',
        transfer_bank: 'AMEN',
        card_reference: 'CARD-1'
      }
    });

    expect(payload.cash_tendered).toBe(5);
    expect(payload.check_number).toBe('CHQ-1');
    expect(payload.check_bank).toBe('BIAT');
    expect(payload.traite_number).toBe('TR-1');
    expect(payload.traite_bank).toBe('UIB');
    expect(payload.traite_due_date).toBe('2026-12-31');
    expect(payload.transfer_reference).toBe('VIR-1');
    expect(payload.transfer_bank).toBe('AMEN');
    expect(payload.card_reference).toBe('CARD-1');
  });
});

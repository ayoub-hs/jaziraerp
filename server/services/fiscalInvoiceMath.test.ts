import { describe, expect, it } from 'vitest';
import { remainingInvoiceableQty, splitLineForInvoice, type FrozenFiscalSaleLine } from './fiscalInvoiceMath.js';

function line(overrides: Partial<FrozenFiscalSaleLine> = {}): FrozenFiscalSaleLine {
  return {
    quantity: 1,
    invoice_qty: 1,
    invoiced_qty: 0,
    invoice_qty_base: 1,
    unit_price: 119,
    discount_allocated: 0,
    net_total: 119,
    fodec_amount: 0,
    tva_amount: 19,
    tax_breakdown_json: JSON.stringify([{ kind: 'VAT', rate: 19, amount: 19, base: 100 }]),
    ...overrides
  };
}

describe('partial deferred-invoice math', () => {
  it('splits a simple line in half without losing a millime', () => {
    const first = splitLineForInvoice(line(), 0.5);
    expect(first).toMatchObject({
      quantity: 0.5,
      qty_base: 0.5,
      line_ttc: 59.5,
      line_ht: 50,
      tva_amount: 9.5,
      tax_rate: 19
    });
    const last = splitLineForInvoice(line(), 0.5, {
      quantity: 0.5,
      qty_base: 0.5,
      discount_allocated: 0,
      line_ttc: 59.5,
      line_ht: 50,
      fodec_amount: 0,
      tva_amount: 9.5
    });
    expect(last.line_ttc).toBe(59.5);
    expect(first.line_ttc + last.line_ttc).toBe(119);
  });

  it('keeps three partial invoices exactly on the frozen total', () => {
    const base = line({ quantity: 3, invoice_qty: 3, invoice_qty_base: 3, net_total: 10, unit_price: 10 / 3, tva_amount: 1.597, tax_breakdown_json: JSON.stringify([{ kind: 'VAT', rate: 19, amount: 1.597, base: 8.403 }]) });
    let previous = null as any;
    const ttc: number[] = [];
    for (let index = 0; index < 3; index += 1) {
      const slice = splitLineForInvoice(base, 1, previous);
      ttc.push(slice.line_ttc);
      previous = {
        quantity: (previous?.quantity || 0) + 1,
        qty_base: (previous?.qty_base || 0) + 1,
        discount_allocated: (previous?.discount_allocated || 0) + slice.discount_allocated,
        line_ttc: (previous?.line_ttc || 0) + slice.line_ttc,
        line_ht: (previous?.line_ht || 0) + slice.line_ht,
        fodec_amount: (previous?.fodec_amount || 0) + slice.fodec_amount,
        tva_amount: (previous?.tva_amount || 0) + slice.tva_amount
      };
    }
    expect(ttc.reduce((sum, value) => sum + value, 0)).toBe(10);
    expect(previous.line_ttc).toBe(10);
  });

  it('invoices only the stock-facturé share of a mixed vente comptoir line', () => {
    const mixed = line({
      quantity: 15,
      invoice_qty: 10,
      invoiced_qty: 0,
      invoice_qty_base: 10,
      net_total: 150,
      unit_price: 10,
      tva_amount: 23.9
    });
    const slice = splitLineForInvoice(mixed, 4);
    expect(slice.quantity).toBe(4);
    // 4 / 15 of the line, not 4 / 10.
    expect(slice.line_ttc).toBe(40);
    expect(slice.tva_amount).toBe(6.373);
    expect(slice.line_ht).toBe(33.627);
  });

  it('keeps FODEC and the VAT base consistent on a partial invoice', () => {
    const fodecLine = line({
      quantity: 2,
      invoice_qty: 2,
      invoice_qty_base: 2,
      net_total: 238,
      unit_price: 119,
      fodec_amount: 1.98,
      tva_amount: 37.62,
      tax_breakdown_json: JSON.stringify([
        { kind: 'FODEC', rate: 1, amount: 1.98, base: 198 },
        { kind: 'VAT', rate: 19, amount: 37.62, base: 199.98 }
      ])
    });
    const half = splitLineForInvoice(fodecLine, 1);
    expect(half.fodec_amount).toBe(0.99);
    expect(half.tva_amount).toBe(18.81);
    expect(half.line_ttc).toBe(119);
    expect(half.line_ht).toBe(99.2);
  });

  it('refuses more than the remaining invoiceable quantity and understands returned units', () => {
    const partiallyReturned = line({
      invoice_qty: 10,
      invoice_qty_returned: 3,
      invoiced_qty_returned: 0
    });
    expect(remainingInvoiceableQty(partiallyReturned)).toBe(7);
    expect(() => splitLineForInvoice(partiallyReturned, 8)).toThrow(/restant/i);
    // A returned unit that was already invoiced does not reopen pending.
    const invoicedReturn = line({
      invoice_qty: 10,
      invoiced_qty: 4,
      invoice_qty_returned: 3,
      invoiced_qty_returned: 3
    });
    expect(remainingInvoiceableQty(invoicedReturn)).toBe(6);
  });
});

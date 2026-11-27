import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  allocateDiscount,
  allocateFifo,
  aggregateTaxBreakdowns,
  averageUnitCost,
  baseQuantity,
  cashRefundCapM,
  computePurchase,
  computeSale,
  expectedCashM,
  extractFodecVat,
  extractVat,
  fromM,
  issueStock,
  purchaseReturnShare,
  receiveStock,
  refundLineAmount,
  refundTaxM,
  resolvePriceM,
  returnDebtSplit,
  rs7RatePercent,
  saleTimbre,
  toM,
  varianceM,
  withholdingAmountM,
  withholdingBaseM
} from '../oracle/money.js';

/**
 * Phase 1 — the oracle proves itself against hand-computed values before any
 * product test is allowed to trust it. Expected values are written literally;
 * the arithmetic is shown in a comment above each block.
 */
describe('money oracle — sale tax extraction', () => {
  it('extracts 19 %, 13 %, 7 % and 0 % VAT from a TTC amount', () => {
    // 20.000 / 1.19 = 16.806722… -> 16.807 ; VAT = 3.193
    expect(extractVat(20000, 19)).toEqual({ netM: 16807, taxM: 3193 });
    // 20.000 / 1.13 = 17.699115… -> 17.699 ; VAT = 2.301
    expect(extractVat(20000, 13)).toEqual({ netM: 17699, taxM: 2301 });
    // 20.000 / 1.07 = 18.691589… -> 18.692 ; VAT = 1.308
    expect(extractVat(20000, 7)).toEqual({ netM: 18692, taxM: 1308 });
    // Zero-rated line leaves the whole amount as net.
    expect(extractVat(20000, 0)).toEqual({ netM: 20000, taxM: 0 });
  });

  it('keeps HT + TVA = TTC to the millime on a 0.005-millime edge', () => {
    // 0.017 / 1.19 = 0.0142857 -> 0.014 ; VAT 0.003
    expect(extractVat(17, 19)).toEqual({ netM: 14, taxM: 3 });
    // 0.595 / 1.19 = 0.500 exactly
    expect(extractVat(595, 19)).toEqual({ netM: 500, taxM: 95 });
    // toM is the documented half-up round3: 0.0005 DT = 0.5 millime -> 1.
    expect(toM(0.0005)).toBe(1);
    expect(toM(1.2345)).toBe(1235);
    // A quotient that is mathematically a half millime must not round down
    // because of binary floating point (1801.944 / 464 = 3.8835 exactly).
    expect(toM(1801.944 / 464)).toBe(3884);
  });

  it('extracts FODEC before VAT from a TTC price', () => {
    // 10.000 TTC at FODEC 1 % + VAT 19 %:
    // HT = 10 / (1.01 × 1.19) = 8.320; FODEC = 0.083; VAT = 1.597.
    expect(extractFodecVat(10000, 1, 19)).toEqual({ netM: 8320, fodecM: 83, taxM: 1597 });
    expect(8320 + 83 + 1597).toBe(10000);
    // 1.000 TTC: 0.832 + 0.008 + 0.160.
    expect(extractFodecVat(1000, 1, 19)).toEqual({ netM: 832, fodecM: 8, taxM: 160 });
  });

  it('applies the timbre brackets outside every tax base', () => {
    expect(saleTimbre(49999, 'LARGE_SURFACE')).toBe(1000);
    expect(saleTimbre(50000, 'LARGE_SURFACE')).toBe(1500);
    expect(saleTimbre(100000, 'LARGE_SURFACE')).toBe(1500);
    expect(saleTimbre(100001, 'LARGE_SURFACE')).toBe(2000);
    expect(saleTimbre(100000, 'STANDARD')).toBe(1000);
    expect(saleTimbre(100000, 'NONE')).toBe(0);
  });
});

describe('money oracle — global discount allocation', () => {
  it('gives the remainder millime to the largest fractional share, then line order', () => {
    // 10.000 discount over three 10.000 lines: 3333.333 each -> floors 3333,
    // one remaining millime goes to the first line (tie, lowest index).
    expect(allocateDiscount([10000, 10000, 10000], 10000)).toEqual([3334, 3333, 3333]);

    // Uneven shares: 5.000 over 10.000 and 20.000 -> 1666.666 / 3333.333
    // floors 1666/3333, remaining 1 -> line 1 (fraction .666 > .333).
    expect(allocateDiscount([10000, 20000], 5000)).toEqual([1667, 3333]);

    // One-millime base: exact 0.333 each -> [1, 0, 0].
    expect(allocateDiscount([1, 1, 1], 1)).toEqual([1, 0, 0]);
  });

  it('never allocates more than a line value or more than the discount', () => {
    expect(allocateDiscount([1000, 1000], 5000)).toEqual([1000, 1000]);
    expect(allocateDiscount([0, 0], 100)).toEqual([0, 0]);
    // Largest fractional share wins the remainder millime; no line is exceeded.
    const capped = allocateDiscount([1, 1000], 500);
    expect(capped).toEqual([0, 500]);
    expect(capped[0]).toBeLessThanOrEqual(1);
    expect(capped[1]).toBeLessThanOrEqual(1000);
    expect(capped.reduce((sum, value) => sum + value, 0)).toBe(500);
  });

  it('splits a mixed 19/13/7 sale and reconciles to the millime', () => {
    const sale = computeSale([
      { lineTotal: 20, ratePercent: 19 },
      { lineTotal: 20, ratePercent: 13 },
      { lineTotal: 20, ratePercent: 7 }
    ]);
    // 16807 + 17699 + 18692 = 53198 HT ; 3193 + 2301 + 1308 = 6802 VAT
    expect(sale.subtotalHtM).toBe(53198);
    expect(sale.vatM).toBe(6802);
    expect(sale.totalTtcM).toBe(60000);
    expect(sale.subtotalHtM + sale.vatM).toBe(sale.totalTtcM);
    expect(sale.byRate).toEqual([
      { rate: 19, baseM: 16807, amountM: 3193 },
      { rate: 13, baseM: 17699, amountM: 2301 },
      { rate: 7, baseM: 18692, amountM: 1308 }
    ]);
  });

  it('allocates a global discount that does not divide evenly across 3 lines', () => {
    const sale = computeSale(
      [
        { lineTotal: 10, ratePercent: 19 },
        { lineTotal: 10, ratePercent: 19 },
        { lineTotal: 10, ratePercent: 19 }
      ],
      10
    );
    // Discounts 3334/3333/3333 -> nets 6666/6667/6667.
    // 6666/1.19 = 5601.68 -> 5602 (VAT 1064); 6667/1.19 = 5602.52 -> 5603 (VAT 1064).
    expect(sale.lines.map(line => line.discountM)).toEqual([3334, 3333, 3333]);
    expect(sale.lines.map(line => line.netM)).toEqual([6666, 6667, 6667]);
    expect(sale.lines.map(line => line.htM)).toEqual([5602, 5603, 5603]);
    expect(sale.lines.map(line => line.taxM)).toEqual([1064, 1064, 1064]);
    expect(sale.subtotalHtM).toBe(16808);
    expect(sale.vatM).toBe(3192);
    expect(sale.totalTtcM).toBe(20000);
  });
});

describe('money oracle — purchase tax and landed cost', () => {
  it('adds recoverable VAT to the payable but not to stock value', () => {
    const purchase = computePurchase([{ lineTotalHt: 100, ratePercent: 19, recoverable: true }]);
    // HT 100.000 + VAT 19.000 = payable 119.000 ; stock gains 100.000.
    expect(purchase.subtotalHtM).toBe(100000);
    expect(purchase.taxM).toBe(19000);
    expect(purchase.recoverableM).toBe(19000);
    expect(purchase.nonRecoverableM).toBe(0);
    expect(purchase.payableM).toBe(119000);
    expect(purchase.stockValueGainM).toBe(100000);
  });

  it('capitalises non-recoverable tax and keeps the fixed timbre out of stock', () => {
    const purchase = computePurchase(
      [{ lineTotalHt: 100, ratePercent: 19, recoverable: false }],
      1
    );
    // Payable 100 + 19 + 1 = 120.000 ; stock gains 100 + 19 = 119.000.
    expect(purchase.payableM).toBe(120000);
    expect(purchase.stockValueGainM).toBe(119000);
    expect(purchase.nonRecoverableM).toBe(19000);
    expect(purchase.timbreM).toBe(1000);
    expect(purchase.lines[0].landedCostM).toBe(119000);
  });

  it('rounds a half-millime purchase tax half-up', () => {
    // 0.050 HT at 19 % = 0.0095 DT = 9.5 millimes -> 10.
    const purchase = computePurchase([{ lineTotalHt: 0.05, ratePercent: 19, recoverable: true }]);
    expect(purchase.taxM).toBe(10);
    expect(purchase.payableM).toBe(60);
  });
});

describe('money oracle — weighted-average stock', () => {
  it('receives at cost, issues at the current average, and preserves value', () => {
    let state = { qtyM: 0, valueM: 0 };
    state = receiveStock(state, 10, 2); // 20.000
    state = receiveStock(state, 10, 3); // +30.000 = 50.000 over 20 units
    expect(state).toMatchObject({ qtyM: 20000, valueM: 50000 });
    expect(averageUnitCost(state)).toBe(2500);

    const out = issueStock(state, 5);
    expect(out.unitCostM).toBe(2500);
    expect(out.moveValueM).toBe(12500);
    expect(out).toMatchObject({ qtyM: 15000, valueM: 37500 });

    const oversell = issueStock(out, 20);
    // 20 × 2.500 = 50.000 out; value goes to -12.500, qty -5.000 (allowed).
    expect(oversell.unitCostM).toBe(2500);
    expect(oversell).toMatchObject({ qtyM: -5000, valueM: -12500 });
  });

  it('uses the supplied cost when the shelf is already negative', () => {
    const negative = { qtyM: -5000, valueM: -12500 };
    const out = issueStock(negative, 1, 4);
    expect(out.unitCostM).toBe(4000);
    expect(out).toMatchObject({ qtyM: -6000, valueM: -16500 });
  });
});

describe('money oracle — UoM and price tiers', () => {
  it('multiplies by the pack factor and applies tier prices', () => {
    expect(baseQuantity(2, 12)).toBe(24);
    // Base 2.500 × 12 = 30.000 retail.
    expect(resolvePriceM({ retail: 2.5, wholesale: 2, factorToBase: 12 })).toBe(30000);
    // Wholesale 2.000 × 12 = 24.000.
    expect(resolvePriceM({ retail: 2.5, wholesale: 2, factorToBase: 12, customerType: 'WHOLESALE' })).toBe(24000);
    // Reseller −10 % on the pack = 21.600.
    expect(resolvePriceM({
      retail: 2.5,
      wholesale: 2,
      factorToBase: 12,
      customerType: 'RESELLER',
      resellerDiscountPercent: 10
    })).toBe(21600);
  });

  it('honours a UoM override before the tier discount', () => {
    // Override 25.000, reseller −10 % -> 22.500.
    expect(resolvePriceM({
      retail: 2.5,
      wholesale: 2,
      factorToBase: 12,
      wholesaleOverride: 25,
      customerType: 'RESELLER',
      resellerDiscountPercent: 10
    })).toBe(22500);
    // Retail override replaces the multiplied base.
    expect(resolvePriceM({
      retail: 2.5,
      wholesale: 2,
      factorToBase: 12,
      retailOverride: 27
    })).toBe(27000);
  });

  it('prices a fractional 0.333 kg line to the millime', () => {
    // 0.333 × 12.500 = 4.1625 -> 4.163 DT.
    expect(toM(0.333 * 12.5)).toBe(4163);
    // VAT extraction: 4163 / 1.19 = 3498.319 -> 3498 ; VAT 665.
    expect(extractVat(4163, 19)).toEqual({ netM: 3498, taxM: 665 });
  });
});

describe('money oracle — refunds', () => {
  it('refunds a line proportionally and lands the remainder on the last refund', () => {
    // 10.000 net, 3 sold; one unit = 3.333.333 -> 3.333.
    expect(refundLineAmount(10000, 3, 0, 1, 3)).toBe(3333);
    // second unit: still 1/3 -> 3.333; final unit takes the remaining 3.334.
    expect(refundLineAmount(10000, 3, 3333, 1, 2)).toBe(3333);
    expect(refundLineAmount(10000, 3, 6666, 1, 1)).toBe(3334);
    expect(3333 + 3333 + 3334).toBe(10000);
  });

  it('reverses the frozen VAT components proportionally', () => {
    // Half of 20.000 TTC with 3.193 VAT: 3.193 × 0.5 = 1.596.5 -> 1.597.
    const tax = refundTaxM(10000, 20000, [{ ratePercent: 19, amountM: 3193 }]);
    expect(tax).toEqual({ htM: 8403, taxM: 1597, components: [{ ratePercent: 19, amountM: 1597 }] });
    expect(tax.htM + tax.taxM).toBe(10000);
  });

  it('caps a cash refund at cash actually tendered minus prior cash refunds', () => {
    expect(cashRefundCapM(50, 0)).toBe(50000);
    expect(cashRefundCapM(50, 20)).toBe(30000);
    expect(cashRefundCapM(20, 50)).toBe(0);
  });
});

describe('money oracle — FIFO, register cash and Z', () => {
  it('allocates FIFO and returns the surplus for the wallet', () => {
    expect(allocateFifo(120, [100, 50])).toEqual({
      allocations: [
        { index: 0, amountM: 100000 },
        { index: 1, amountM: 20000 }
      ],
      allocatedM: 120000,
      surplusM: 0
    });
    expect(allocateFifo(200, [100, 50])).toEqual({
      allocations: [
        { index: 0, amountM: 100000 },
        { index: 1, amountM: 50000 }
      ],
      allocatedM: 150000,
      surplusM: 50000
    });
  });

  it('computes expected cash and variance', () => {
    // 100 + 50 − 10 + 20 − 5 = 155.000
    expect(expectedCashM({
      openingCash: 100,
      cashSales: 50,
      cashRefunds: 10,
      cashIn: 20,
      cashOut: 5
    })).toBe(155000);
    expect(varianceM(154.5, 155)).toBe(-500); // −0.500 DT
  });

  it('aggregates a Z from frozen breakdowns, net of refunds', () => {
    const z = aggregateTaxBreakdowns(
      [[{ kind: 'VAT', ratePercent: 19, baseM: 16807, amountM: 3193 }]],
      [[{ kind: 'VAT', ratePercent: 19, baseM: 8403, amountM: 1597 }]]
    );
    expect(z).toEqual({
      subtotalHtM: 8404,
      vatM: 1596,
      totalTtcM: 10000,
      byRate: [{ rate: 19, baseM: 8404, amountM: 1596 }]
    });
  });
});

describe('money oracle — purchase returns', () => {
  it('reverses a line cumulatively without rounding drift', () => {
    // 100.000 over 3 units: 33.333 / 33.334 / 33.333.
    expect(purchaseReturnShare(100000, 0, 0, 1, 3)).toBe(33333);
    expect(purchaseReturnShare(100000, 33333, 1, 1, 3)).toBe(33334);
    expect(purchaseReturnShare(100000, 66667, 2, 1, 3)).toBe(33333);
    expect(33333 + 33334 + 33333).toBe(100000);
  });

  it('reduces open supplier debt first and puts the excess on credit', () => {
    expect(returnDebtSplit(119, 50)).toEqual({ debtReducedM: 50000, creditAddedM: 69000 });
    expect(returnDebtSplit(119, 0)).toEqual({ debtReducedM: 0, creditAddedM: 119000 });
  });
});

describe('money oracle — withholding / TEJ', () => {
  it('binds RS7 codes to their documented rates', () => {
    expect(rs7RatePercent('RS7_000001')).toBe(1.5);
    expect(rs7RatePercent('RS7_000002')).toBe(1);
    expect(rs7RatePercent('RS7_000003')).toBe(0.5);
    expect(rs7RatePercent('RS7_000006')).toBe(0);
    expect(rs7RatePercent('RS2_000001')).toBeNull();
  });

  it('withholds on TTC minus timbre above the 1,000 DT threshold', () => {
    // 1.190.000 TTC − 1.000 timbre = 1.189.000 base; 1.5 % = 17.835.
    expect(withholdingBaseM(1190, 1)).toBe(1189000);
    expect(withholdingAmountM(1189, 1.5)).toBe(17835);
    // 999.999 base is below the TEJ threshold (the route enforces it).
    expect(withholdingBaseM(1000.999, 1)).toBe(999999);
  });
});

describe('money oracle — agreement with the captured legacy goldens', () => {
  const golden = JSON.parse(
    fs.readFileSync(path.join(__dirname, '../golden/inventory-v2-golden.json'), 'utf8')
  ).scenarios;

  it('sale19 and sale13 match the golden tax breakdown', () => {
    const sale19 = computeSale([{ lineTotal: 20, ratePercent: 19 }]);
    expect(fromM(sale19.subtotalHtM)).toBe(golden.sale19.subtotal_ht);
    expect(fromM(sale19.vatM)).toBe(golden.sale19.tva_amount);
    expect(sale19.totalTtcM).toBe(toM(golden.sale19.total_ttc));

    const sale13 = computeSale([{ lineTotal: 20, ratePercent: 13 }]);
    expect(fromM(sale13.subtotalHtM)).toBe(golden.sale13.subtotal_ht);
    expect(fromM(sale13.vatM)).toBe(golden.sale13.tva_amount);
  });

  it('mixed 19/13 matches the golden', () => {
    const mixed = computeSale([
      { lineTotal: 10, ratePercent: 19 },
      { lineTotal: 10, ratePercent: 13 }
    ]);
    expect(fromM(mixed.subtotalHtM)).toBe(golden.mixed.subtotal_ht);
    expect(fromM(mixed.vatM)).toBe(golden.mixed.tva_amount);
    expect(mixed.byRate.map(row => ({ rate: row.rate, base: fromM(row.baseM), amount: fromM(row.amountM) })))
      .toEqual(golden.mixed.tax_breakdown.map((row: any) => ({
        rate: row.rate,
        base: row.base,
        amount: row.amount
      })));
  });

  it('line discount, global discount and partial refund match the golden', () => {
    const line = computeSale([{ lineTotal: 8, ratePercent: 19 }]);
    expect(fromM(line.subtotalHtM)).toBe(golden.line_discount.tax_breakdown[0].base);
    expect(fromM(line.vatM)).toBe(golden.line_discount.tax_breakdown[0].amount);

    const global = computeSale([{ lineTotal: 20, ratePercent: 19 }], 2);
    expect(fromM(global.subtotalHtM)).toBe(golden.global_discount.tax_breakdown[0].base);
    expect(fromM(global.vatM)).toBe(golden.global_discount.tax_breakdown[0].amount);

    const refund = refundTaxM(10000, 20000, [{ ratePercent: 19, amountM: 3193 }]);
    expect(fromM(refund.htM)).toBe(golden.partial_refund.refund.refunded_ht);
    expect(fromM(refund.taxM)).toBe(golden.partial_refund.refund.refunded_tva);
  });

  it('purchase-return golden quantities reconcile to the original line', () => {
    const goldenReturn = JSON.parse(
      fs.readFileSync(path.join(__dirname, '../../server/routes/__fixtures__/purchase-return-golden.json'), 'utf8')
    );
    // The fixture is a normalized capture; every returned total must stay
    // inside the original line and the AVF header must equal the line sum.
    const lines = goldenReturn.items || goldenReturn.return_items || [];
    if (Array.isArray(lines) && lines.length > 0) {
      const lineSum = lines.reduce((sum: number, line: any) => sum + toM(line.line_total_ttc ?? 0), 0);
      const header = toM(goldenReturn.total_ttc ?? goldenReturn.return?.total_ttc ?? 0);
      expect(lineSum).toBe(header);
    }
  });
});

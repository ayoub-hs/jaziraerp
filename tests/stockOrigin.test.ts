import { describe, it, expect } from 'vitest';
import { allocateStockOrigin, resolvePreferredOrigin } from '../shared/stockOrigin.js';

describe('shared stock origin allocation', () => {
  it('splits 25 base units into 20 libre and 5 facturé', () => {
    const allocation = allocateStockOrigin({
      qty: 25,
      qtyBase: 25,
      packMultiplier: 1,
      preferred: 'NO_INVOICE',
      availablePreferred: 20,
      mode: 'ENABLED'
    });
    expect(allocation.libre_qty_base).toBe(20);
    expect(allocation.invoice_qty_base).toBe(5);
    expect(allocation.libre_qty).toBe(20);
    expect(allocation.invoice_qty).toBe(5);
  });

  it('uses the invoice pool first when preferred and keeps the remainder libre', () => {
    const allocation = allocateStockOrigin({
      qty: 20,
      qtyBase: 20,
      packMultiplier: 1,
      preferred: 'INVOICE',
      availablePreferred: 5,
      mode: 'ENABLED'
    });
    expect(allocation.invoice_qty_base).toBe(5);
    expect(allocation.libre_qty_base).toBe(15);
  });

  it('keeps package quantities coherent for a pack UoM', () => {
    const allocation = allocateStockOrigin({
      qty: 2,
      qtyBase: 24,
      packMultiplier: 12,
      preferred: 'INVOICE',
      availablePreferred: 18,
      mode: 'ENABLED'
    });
    expect(allocation.invoice_qty).toBe(1.5);
    expect(allocation.libre_qty).toBe(0.5);
    expect(allocation.invoice_qty_base).toBe(18);
    expect(allocation.libre_qty_base).toBe(6);
  });

  it('keeps LEGACY on the document-backed pool', () => {
    const allocation = allocateStockOrigin({
      qty: 3,
      qtyBase: 3,
      packMultiplier: 1,
      preferred: 'NO_INVOICE',
      availablePreferred: 99,
      mode: 'LEGACY'
    });
    expect(allocation.invoice_qty_base).toBe(3);
    expect(allocation.libre_qty_base).toBe(0);
  });

  it('falls back to the configured counter priority for AUTO', () => {
    expect(resolvePreferredOrigin('AUTO', 'INVOICE')).toBe('INVOICE');
    expect(resolvePreferredOrigin(undefined, 'NO_INVOICE')).toBe('NO_INVOICE');
    expect(resolvePreferredOrigin('INVOICE', 'NO_INVOICE')).toBe('INVOICE');
  });
});

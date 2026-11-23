// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  buildReceiptSalePayload,
  printReceiptSilently
} from './receiptPrinting.js';
import { webUsbPrinter } from './hardware/webusb.js';
import { nativeSppPrinter } from './hardware/nativeSpp.js';
import { webBluetoothPrinter } from './hardware/webbluetooth.js';
import type { CartItem, Customer } from '../types/index.js';
import type { CartTotals } from '../utils/cart.js';
import type { SaleTenderInput } from '../utils/saleRequest.js';

vi.mock('./hardware/webusb.js', () => ({
  webUsbPrinter: {
    getStatus: vi.fn(() => ({ isConnected: false })),
    printReceipt: vi.fn()
  }
}));

vi.mock('./hardware/nativeSpp.js', () => ({
  nativeSppPrinter: {
    getStatus: vi.fn(() => ({ isConnected: false })),
    printReceipt: vi.fn()
  }
}));

vi.mock('./hardware/webbluetooth.js', () => ({
  webBluetoothPrinter: {
    getStatus: vi.fn(() => ({ isConnected: false })),
    printReceipt: vi.fn()
  }
}));

const cart: CartItem[] = [{
  cart_item_id: 'line-1',
  product_id: 'prod-1',
  name: 'Eau de Javel',
  size_label: '1L',
  barcode: '619000000001',
  quantity: 2,
  unit_price: 2.4,
  pack_multiplier: 1,
  discount_amount: 0.4
}];

const totals = {
  totalTTC: 4.4,
  subtotalHT: 3.697,
  tvaRate: 0.19,
  tvaAmount: 0.703,
  totalDiscount: 0.4,
  taxBreakdown: []
} as unknown as CartTotals;

const customer: Customer = {
  id: 'cust-1',
  name: 'Client Test',
  type: 'RETAIL',
  reseller_discount_percent: 0,
  wallet_balance: 0
};

const tender: SaleTenderInput = {
  cash_paid: 4.4,
  cash_tendered: 4.4
};

describe('buildReceiptSalePayload', () => {
  it('snapshots the sale and item totals for the printer', () => {
    const payload = buildReceiptSalePayload({
      saleId: 'sale-1',
      receiptNumber: 'REC-1',
      cart,
      customer,
      totals,
      saleDiscount: 0,
      tender,
      sessionId: 'session-1'
    });

    expect(payload.id).toBe('sale-1');
    expect(payload.receipt_number).toBe('REC-1');
    expect(payload.customer_name).toBe('Client Test');
    expect(payload.total_ttc).toBe(4.4);
    expect(payload.items?.[0]).toMatchObject({
      name: 'Eau de Javel',
      quantity: 2,
      unit_price: 2.4
    });
    expect(payload.items?.[0]?.total_line).toBeCloseTo(4.4, 3);
    expect(payload.items?.[0]?.line_total).toBeCloseTo(4.4, 3);
  });
});

describe('printReceiptSilently', () => {
  const sale = buildReceiptSalePayload({
    saleId: 'sale-1',
    receiptNumber: 'REC-1',
    cart,
    customer,
    totals,
    saleDiscount: 0,
    tender
  });

  beforeEach(() => {
    vi.mocked(webUsbPrinter.getStatus).mockReturnValue({ isConnected: false } as any);
    vi.mocked(nativeSppPrinter.getStatus).mockReturnValue({ isConnected: false } as any);
    vi.mocked(webBluetoothPrinter.getStatus).mockReturnValue({ isConnected: false } as any);
    vi.mocked(webUsbPrinter.printReceipt).mockReset();
    vi.mocked(nativeSppPrinter.printReceipt).mockReset();
    vi.mocked(webBluetoothPrinter.printReceipt).mockReset();
    global.fetch = vi.fn().mockRejectedValue(new Error('no backend')) as any;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('never falls back to window.print', async () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});
    const result = await printReceiptSilently(sale);
    expect(result.ok).toBe(false);
    expect(printSpy).not.toHaveBeenCalled();
  });

  it('uses WebUSB when connected', async () => {
    vi.mocked(webUsbPrinter.getStatus).mockReturnValue({ isConnected: true } as any);
    vi.mocked(webUsbPrinter.printReceipt).mockResolvedValue(true);

    const result = await printReceiptSilently(sale);
    expect(result).toMatchObject({ ok: true, channel: 'WEBUSB' });
  });

  it('falls back to the backend H313 driver', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true }) as any;
    const result = await printReceiptSilently(sale);
    expect(result).toMatchObject({ ok: true, channel: 'H313' });
  });
});

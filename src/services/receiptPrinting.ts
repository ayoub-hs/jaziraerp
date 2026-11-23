import type { CartItem, Customer, SaleSummary } from '../types/index.js';
import type { CartTotals } from '../utils/cart.js';
import type { SaleTenderInput } from '../utils/saleRequest.js';
import { webUsbPrinter } from './hardware/webusb.js';
import { webBluetoothPrinter } from './hardware/webbluetooth.js';
import { nativeSppPrinter } from './hardware/nativeSpp.js';

export type ReceiptPrintChannel = 'WEBUSB' | 'SPP' | 'BLUETOOTH' | 'H313';

export interface ReceiptPrintResult {
  ok: boolean;
  channel?: ReceiptPrintChannel;
  error?: string;
}

export type ReceiptSalePayload = SaleSummary & {
  cash_tendered?: number;
};

export interface ReceiptPayloadInput {
  saleId: string;
  receiptNumber: string;
  cart: CartItem[];
  customer: Customer | null;
  totals: CartTotals;
  saleDiscount: number;
  tender: SaleTenderInput;
  changeDue?: number;
  sessionId?: string | null;
  date?: string;
}

/** Builds the ESC/POS receipt payload from the completed cart. */
export function buildReceiptSalePayload({
  saleId,
  receiptNumber,
  cart,
  customer,
  totals,
  saleDiscount,
  tender,
  changeDue = 0,
  sessionId = null,
  date = new Date().toISOString()
}: ReceiptPayloadInput): ReceiptSalePayload {
  return {
    id: saleId,
    receipt_number: receiptNumber,
    session_id: sessionId,
    date,
    customer_id: customer?.id || null,
    customer_name: customer?.name || 'Client Passager',
    subtotal_ht: totals.subtotalHT,
    tva_rate: totals.tvaRate,
    tva_amount: totals.tvaAmount,
    tax_breakdown: totals.taxBreakdown,
    total_ttc: totals.totalTTC,
    total_discount: saleDiscount || 0,
    cash_paid: tender.cash_paid || 0,
    cash_tendered: tender.cash_tendered ?? tender.cash_paid ?? 0,
    wallet_paid: tender.wallet_paid || 0,
    credit_amount: tender.credit_amount || 0,
    check_paid: tender.check_paid || 0,
    card_paid: tender.card_paid || 0,
    traite_paid: tender.traite_paid || 0,
    transfer_paid: tender.transfer_paid || 0,
    check_number: tender.check_number || null,
    check_bank: tender.check_bank || null,
    traite_number: tender.traite_number || null,
    traite_bank: tender.traite_bank || null,
    traite_due_date: tender.traite_due_date || null,
    transfer_reference: tender.transfer_reference || null,
    transfer_bank: tender.transfer_bank || null,
    card_reference: tender.card_reference || null,
    change_given: changeDue,
    status: 'COMPLETED',
    items: cart.map((item, index) => {
      const lineTotal = Math.max(0, (item.unit_price * item.quantity) - (item.discount_amount || 0));
      return {
        id: item.cart_item_id || `item-${index}`,
        product_id: item.product_id || null,
        description: item.name,
        name: item.name,
        quantity: item.quantity,
        unit_price: item.unit_price,
        pack_multiplier: item.pack_multiplier || 1,
        total_line: lineTotal,
        line_total: lineTotal,
        discount_amount: item.discount_amount || 0
      };
    })
  };
}

/**
 * Prints a completed sale to the configured hardware. This deliberately has
 * no browser-print fallback: fast checkout must never open a blocking dialog.
 */
export async function printReceiptSilently(sale: SaleSummary): Promise<ReceiptPrintResult> {
  // 1. WebUSB printer connected in the browser.
  if (webUsbPrinter.getStatus().isConnected) {
    try {
      const ok = await webUsbPrinter.printReceipt(sale);
      if (ok) return { ok: true, channel: 'WEBUSB' };
    } catch (error: any) {
      console.warn('[Receipt] WebUSB print failed:', error?.message || error);
    }
  }

  // 2. Native Bluetooth Classic (SPP), e.g. MPT-II.
  if (nativeSppPrinter.getStatus().isConnected) {
    try {
      await nativeSppPrinter.printReceipt(sale);
      return { ok: true, channel: 'SPP' };
    } catch (error: any) {
      console.warn('[Receipt] SPP print failed:', error?.message || error);
    }
  }

  // 3. Web Bluetooth printer.
  if (webBluetoothPrinter.getStatus().isConnected) {
    try {
      await webBluetoothPrinter.printReceipt(sale);
      return { ok: true, channel: 'BLUETOOTH' };
    } catch (error: any) {
      console.warn('[Receipt] Bluetooth print failed:', error?.message || error);
    }
  }

  // 4. Backend POS hardware driver (H313).
  try {
    const res = await fetch('/api/hardware/printer/print', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sale_id: sale.id, sale })
    });
    if (res.ok) return { ok: true, channel: 'H313' };
    return { ok: false, error: `Printer HTTP ${res.status}` };
  } catch (error: any) {
    return { ok: false, error: error?.message || 'Printer unavailable' };
  }
}

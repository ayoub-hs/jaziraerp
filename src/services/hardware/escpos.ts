import type { SaleSummary } from '../../types/index.js';
import { formatMoney, formatDateTime, roundMoney } from '../../utils/formatters.js';
import { getShopInfo } from '../shopInfo.js';
import { toPrinterText } from '../../../shared/printerText.js';

export const ESC = 0x1b;
export const GS = 0x1d;

function saleVatLines(sale: SaleSummary): Array<{ rate: number; amount: number }> {
  if (!Array.isArray(sale.tax_breakdown)) return [];
  return sale.tax_breakdown
    .filter(component => component.kind === 'VAT')
    .map(component => ({
      rate: Number(component.rate) || 0,
      amount: Number(component.amount) || 0
    }));
}

function formatVatRate(rate: number): string {
  return Number.isInteger(rate) ? String(rate) : rate.toFixed(2);
}

/**
 * Standard Cash Drawer kick pulse command (ESC p m t1 t2)
 * Sends a 50ms pulse to pin 2 or pin 5 (standard RJ11 / RJ12 cash drawer)
 */
export function buildDrawerKickCommand(pin: 0 | 1 = 0): Uint8Array {
  // ESC p <pin: 0 or 1> <on_time: 25 * 2ms = 50ms> <off_time: 250 * 2ms = 500ms>
  return new Uint8Array([ESC, 0x70, pin, 0x19, 0xfa]);
}

/**
 * Basic ESC/POS command builder for 58mm thermal receipt paper (approx. 32 chars/line)
 */
export class EscPosBuilder {
  private buffer: number[] = [];
  private width: number;

  constructor(width: 58 | 80 = 58) {
    this.width = width === 80 ? 48 : 32;
    this.init();
  }

  public getLineWidth(): number {
    return this.width;
  }

  public init(): this {
    this.buffer.push(ESC, 0x40); // ESC @ (Initialize printer)
    return this;
  }

  public alignLeft(): this {
    this.buffer.push(ESC, 0x61, 0); // ESC a 0
    return this;
  }

  public alignCenter(): this {
    this.buffer.push(ESC, 0x61, 1); // ESC a 1
    return this;
  }

  public alignRight(): this {
    this.buffer.push(ESC, 0x61, 2); // ESC a 2
    return this;
  }

  public bold(enable: boolean): this {
    this.buffer.push(ESC, 0x45, enable ? 1 : 0); // ESC E n
    return this;
  }

  public doubleHeight(enable: boolean): this {
    this.buffer.push(GS, 0x21, enable ? 0x10 : 0x00);
    return this;
  }

  public text(str: string): this {
    // T11: convert BEFORE encoding/measuring so every byte is < 0x80 and
    // column widths below count printed columns, not UTF-8 bytes.
    const encoder = new TextEncoder();
    const bytes = encoder.encode(toPrinterText(str));
    for (let i = 0; i < bytes.length; i++) {
      this.buffer.push(bytes[i]);
    }
    return this;
  }

  public line(str: string = ''): this {
    this.text(str);
    this.buffer.push(0x0a); // LF
    return this;
  }

  public divider(char: string = '-', len?: number): this {
    return this.line(char.repeat(len ?? this.width));
  }

  /**
   * Formats a 2-column row justified to line width (default 32 for 58mm, 48 for 80mm)
   * e.g. "Total TTC:             15.500 DT"
   */
  public twoColumns(left: string, right: string, maxLen?: number): this {
    const colLen = maxLen ?? this.width;
    const cleanLeft = toPrinterText(left);
    const cleanRight = toPrinterText(right);
    const spaceNeeded = colLen - cleanLeft.length - cleanRight.length;
    if (spaceNeeded > 0) {
      this.line(cleanLeft + ' '.repeat(spaceNeeded) + cleanRight);
    } else {
      this.line(cleanLeft.slice(0, Math.max(0, colLen - cleanRight.length - 1)) + ' ' + cleanRight);
    }
    return this;
  }

  public feed(lines: number = 3): this {
    for (let i = 0; i < lines; i++) {
      this.buffer.push(0x0a);
    }
    return this;
  }

  public cut(partial: boolean = false): this {
    this.buffer.push(GS, 0x56, partial ? 1 : 0); // GS V n
    return this;
  }

  public kickDrawer(): this {
    const kick = buildDrawerKickCommand();
    for (let i = 0; i < kick.length; i++) {
      this.buffer.push(kick[i]);
    }
    return this;
  }

  public toUint8Array(): Uint8Array {
    return new Uint8Array(this.buffer);
  }
}

export interface EscPosShopInfo {
  name?: string;
  subtitle?: string;
  address?: string;
  phone?: string;
  taxId?: string;
  printerWidth?: 58 | 80;
}

/**
 * Builds a thermal receipt binary payload formatted for the configured
 * 58 mm (32 columns) or 80 mm (48 columns) ESC/POS printer.
 */
export function buildReceiptEscPos(
  sale: SaleSummary,
  shopInfo?: EscPosShopInfo
): Uint8Array {
  const currentShop = getShopInfo();
  const width = shopInfo?.printerWidth
    ?? (String(currentShop.printer_width) === '80' ? 80 : 58);
  const info = {
    name: shopInfo?.name !== undefined ? shopInfo.name : currentShop.shop_name,
    subtitle: shopInfo?.subtitle !== undefined ? shopInfo.subtitle : currentShop.shop_subtitle,
    address: shopInfo?.address !== undefined ? shopInfo.address : currentShop.shop_address,
    phone: shopInfo?.phone !== undefined ? shopInfo.phone : currentShop.shop_phone,
    taxId: shopInfo?.taxId !== undefined ? shopInfo.taxId : currentShop.tax_id
  };

  const builder = new EscPosBuilder(width);

  // Shop Header
  builder.alignCenter();
  if (info.name && info.name.trim()) {
    builder
      .bold(true)
      .doubleHeight(true)
      .line(info.name.trim())
      .doubleHeight(false)
      .bold(false);
  }
  if (info.subtitle && info.subtitle.trim()) {
    builder.line(info.subtitle.trim());
  }
  if (info.address && info.address.trim()) {
    builder.line(info.address.trim());
  }
  if (info.phone && info.phone.trim()) {
    builder.line(info.phone.trim());
  }
  if (info.taxId && info.taxId.trim()) {
    const taxLine = info.taxId.trim().startsWith('MF:') ? info.taxId.trim() : `MF: ${info.taxId.trim()}`;
    builder.line(taxLine);
  }
  builder.divider('=');

  // Receipt Info
  builder
    .alignLeft()
    .twoColumns('Ticket N:', sale.receipt_number)
    .twoColumns('Date:', formatDateTime(sale.date))
    .twoColumns('Client:', sale.customer_name || 'Passager')
    .divider('-');

  // Header row
  builder.twoColumns('Article', 'Total TTC');

  // Items
  for (const item of sale.items || []) {
    const rawName = item.description || item.name || (item as any).catalog_product_name || (item as any).quick_add_name || 'Article';
    const cleanName = toPrinterText(rawName);
    const name = cleanName.length > width ? cleanName.slice(0, width - 1) : cleanName;
    builder.line(name);
    const detail = `  ${item.quantity} x ${formatMoney(item.unit_price)}${item.pack_multiplier > 1 ? ` (x${item.pack_multiplier})` : ''}`;
    const discount = Number(item.discount_amount) || 0;
    const computedFull = roundMoney((Number(item.quantity) || 0) * (Number(item.unit_price) || 0));
    const fullTotal = computedFull > 0
      ? computedFull
      : roundMoney((Number(item.total_line ?? (item as any).line_total) || 0) + discount);
    builder.twoColumns(detail, formatMoney(fullTotal));

    if (discount > 0) {
      builder.twoColumns('  Remise:', `-${formatMoney(discount)}`);
    }
  }

  builder.divider('-');

  // Totals
  builder.twoColumns('Subtotal HT:', formatMoney(sale.subtotal_ht));
  for (const vat of saleVatLines(sale)) {
    builder.twoColumns(`TVA (${formatVatRate(vat.rate)}%):`, formatMoney(vat.amount));
  }

  const globalDiscount = Number(sale.total_discount) || 0;
  if (globalDiscount > 0) {
    builder.twoColumns('Remise globale:', `-${formatMoney(globalDiscount)}`);
  }

  builder
    .bold(true)
    .twoColumns('TOTAL TTC:', formatMoney(sale.total_ttc))
    .bold(false)
    .divider('-');

  // Payments — canonical tender order shared with the HTML receipt.
  const cashPaid = Number(sale.cash_paid) || 0;
  const change = Number(sale.change_given) || 0;
  const cashTendered = Number((sale as any).cash_tendered) || cashPaid + change;
  const card = Number(sale.card_paid) || 0;
  const check = Number(sale.check_paid) || 0;
  const traite = Number(sale.traite_paid) || 0;
  const transfer = Number(sale.transfer_paid) || 0;
  const wallet = Number(sale.wallet_paid) || 0;
  const credit = Number(sale.credit_amount) || 0;
  if (cashTendered > 0) builder.twoColumns('Especes remises:', formatMoney(cashTendered));
  // T13: exact cash (tendered == applied) shows one cash line, not two.
  if (cashPaid > 0 && Math.abs(cashPaid - cashTendered) > 0.0005) builder.twoColumns('Especes appliquees:', formatMoney(cashPaid));
  if (card > 0) builder.twoColumns('Carte:', formatMoney(card));
  if (check > 0) builder.twoColumns('Cheque:', formatMoney(check));
  if (traite > 0) builder.twoColumns('Traite:', formatMoney(traite));
  if (transfer > 0) builder.twoColumns('Virement:', formatMoney(transfer));
  if (wallet > 0) builder.twoColumns('Portefeuille:', formatMoney(wallet));
  if (credit > 0) builder.bold(true).twoColumns('Credit:', formatMoney(credit)).bold(false);
  if (change > 0) builder.twoColumns('Rendu:', formatMoney(change));
  const netCollected = Number((sale as any).amount_paid);
  if (Number.isFinite(netCollected) && netCollected > 0.0005) {
    builder.twoColumns('Net encaisse:', formatMoney(netCollected));
  }
  const remaining = Number((sale as any).amount_receivable);
  if (Number.isFinite(remaining) && remaining > 0.0005) {
    builder.twoColumns('Reste du:', formatMoney(remaining));
  }

  builder.divider('=');

  // Footer Message
  builder.alignCenter();
  const footer = String(getShopInfo().receipt_legal_mentions || 'Merci de votre visite!');
  for (const rawLine of footer.split(/\r?\n/)) {
    const cleanLine = toPrinterText(rawLine);
    for (let offset = 0; offset < cleanLine.length; offset += builder.getLineWidth()) {
      builder.line(cleanLine.slice(offset, offset + builder.getLineWidth()));
    }
  }
  builder.feed(3).cut(true);

  return builder.toUint8Array();
}

export interface ZReportSessionData {
  session_number: string;
  counter_name: string;
  cashier_name?: string;
  opened_at: string;
  closed_at?: string | null;
  opening_cash: number;
  cash_sales: number;
  cash_refunds: number;
  net_sales_cash?: number;
  cash_in: number;
  cash_out: number;
  expected_cash: number;
  blind?: boolean;
  tax_summary?: {
    subtotal_ht: number;
    fodec_amount?: number;
    timbre_amount?: number;
    tva_amount: number;
    total_ttc: number;
    rates: Array<{ rate: number; base: number; amount: number }>;
  };
  closing_cash_counted?: number | null;
  counted_cash?: number | null;
  variance?: number | null;
  difference?: number | null;
  payments?: {
    total_sales_ttc: number;
    timbre_total?: number;
    vat_retention_total?: number;
    cash_paid: number;
    check_paid: number;
    traite_paid?: number;
    transfer_paid?: number;
    card_paid: number;
    wallet_paid: number;
    credit_amount: number;
    sales_count: number;
  };
  movements?: Array<{
    type: 'CASH_IN' | 'CASH_OUT';
    amount: number;
    reason: string;
    date?: string;
  }>;
  notes?: string | null;
  sync_override?: boolean;
  printed_at?: string;
}

export interface ZReportOptions {
  isXReport?: boolean;
}

/**
 * Formats a thermal Z-Report (clôture de caisse) or X-Report (situation provisoire) slip for 58mm or 80mm printers.
 * Built ONLY from figures registerService already returns.
 */
export function formatZReport(
  sessionData: ZReportSessionData,
  width: 58 | 80 = 58,
  shopInfo?: EscPosShopInfo,
  options?: ZReportOptions
): Uint8Array {
  const isX = Boolean(options?.isXReport);
  const currentShop = getShopInfo();
  const info = {
    name: shopInfo?.name !== undefined ? shopInfo.name : currentShop.shop_name,
    subtitle: shopInfo?.subtitle !== undefined ? shopInfo.subtitle : currentShop.shop_subtitle,
    address: shopInfo?.address !== undefined ? shopInfo.address : currentShop.shop_address,
    phone: shopInfo?.phone !== undefined ? shopInfo.phone : currentShop.shop_phone,
    taxId: shopInfo?.taxId !== undefined ? shopInfo.taxId : currentShop.tax_id
  };

  const builder = new EscPosBuilder(width);
  const lineWidth = builder.getLineWidth();

  // Shop Header (Center)
  builder.alignCenter();
  if (info.name && info.name.trim()) {
    builder
      .bold(true)
      .doubleHeight(true)
      .line(info.name.trim())
      .doubleHeight(false)
      .bold(false);
  }
  if (info.subtitle && info.subtitle.trim()) {
    builder.line(info.subtitle.trim());
  }
  if (info.address && info.address.trim()) {
    builder.line(info.address.trim());
  }
  if (info.phone && info.phone.trim()) {
    builder.line(info.phone.trim());
  }
  if (info.taxId && info.taxId.trim()) {
    const taxLine = info.taxId.trim().startsWith('MF:') ? info.taxId.trim() : `MF: ${info.taxId.trim()}`;
    builder.line(taxLine);
  }
  builder.divider('=');

  // Title
  builder
    .bold(true)
    .line(isX ? 'RAPPORT X - SITUATION PROVISOIRE' : 'RAPPORT Z - CLOTURE DE CAISSE')
    .bold(false)
    .divider('-');

  // Session info
  const printedTime = sessionData.printed_at || new Date().toISOString();
  builder
    .alignLeft()
    .twoColumns('Session N:', sessionData.session_number)
    .twoColumns('Caisse:', sessionData.counter_name);
  if (sessionData.cashier_name) {
    builder.twoColumns('Caissier:', sessionData.cashier_name);
  }
  builder
    .twoColumns('Ouverture:', formatDateTime(sessionData.opened_at))
    .twoColumns('Cloture:', isX ? 'En cours (Rapport X)' : (sessionData.closed_at ? formatDateTime(sessionData.closed_at) : 'En cours'))
    .twoColumns('Imprime le:', formatDateTime(printedTime))
    .divider('-');

  // Figures section: built ONLY from figures registerService already returns
  const openingFloat = Number(sessionData.opening_cash) || 0;
  const cashSales = Number(sessionData.cash_sales) || 0;
  const cashRefunds = Number(sessionData.cash_refunds) || 0;
  const cashIn = Number(sessionData.cash_in) || 0;
  const cashOut = Number(sessionData.cash_out) || 0;
  const expectedCash = Number(sessionData.expected_cash) || 0;
  const countedCash = sessionData.closing_cash_counted !== null && sessionData.closing_cash_counted !== undefined
    ? Number(sessionData.closing_cash_counted)
    : (sessionData.counted_cash !== null && sessionData.counted_cash !== undefined ? Number(sessionData.counted_cash) : 0);
  const variance = sessionData.variance !== null && sessionData.variance !== undefined
    ? Number(sessionData.variance)
    : (sessionData.difference !== null && sessionData.difference !== undefined ? Number(sessionData.difference) : roundMoney(countedCash - expectedCash));

  builder
    .twoColumns('Fond initial:', formatMoney(openingFloat))
    .twoColumns('Ventes especes:', formatMoney(cashSales))
    .twoColumns('Remboursements esp.:', `-${formatMoney(cashRefunds)}`)
    .twoColumns('Entrees caisse (In):', `+${formatMoney(cashIn)}`)
    .twoColumns('Sorties caisse (Out):', `-${formatMoney(cashOut)}`);

  // Cash movements listing with reasons
  if (sessionData.movements && sessionData.movements.length > 0) {
    builder.divider('.');
    builder.bold(true).line('Mouvements de caisse:').bold(false);
    for (const m of sessionData.movements) {
      const prefix = m.type === 'CASH_IN' ? '[IN] ' : '[OUT] ';
      const sign = m.type === 'CASH_IN' ? '+' : '-';
      const right = `${sign}${formatMoney(m.amount)}`;
      const left = `  ${prefix}${m.reason || 'Mouvement'}`;
      if (left.length + right.length + 1 <= lineWidth) {
        builder.twoColumns(left, right);
      } else {
        builder.line(left);
        builder.twoColumns('    Montant:', right);
      }
    }
  }

  builder.divider('-');

  // Audit totals & Variance
  builder
    .twoColumns('Especes attendues:', formatMoney(expectedCash))
    .twoColumns('Especes comptees:', formatMoney(countedCash))
    .divider('-')
    .bold(true)
    .twoColumns('Ecart / Variance:', formatMoney(variance))
    .bold(false);

  if (sessionData.payments) {
    const timbreTotal = Number(sessionData.payments.timbre_total) || 0;
    const retentionTotal = Number(sessionData.payments.vat_retention_total) || 0;
    const invoiceTotal = roundMoney(sessionData.payments.total_sales_ttc + timbreTotal);
    builder.divider('-');
    builder.bold(true).line('Modes de Paiement:').bold(false);
    builder.twoColumns('Total Ventes TTC:', formatMoney(sessionData.payments.total_sales_ttc));
    if (timbreTotal > 0) {
      builder.twoColumns('  Timbre fiscal:', formatMoney(timbreTotal));
    }
    if (timbreTotal > 0 || retentionTotal > 0) {
      builder.twoColumns('Total facture:', formatMoney(invoiceTotal));
    }
    if (retentionTotal > 0) {
      builder.twoColumns('  TVA retenue:', formatMoney(retentionTotal));
      builder.twoColumns('Net a encaisser:', formatMoney(roundMoney(invoiceTotal - retentionTotal)));
    }
    builder.twoColumns('  Especes:', formatMoney(sessionData.payments.cash_paid));
    if (sessionData.payments.check_paid > 0) {
      builder.twoColumns('  Cheque:', formatMoney(sessionData.payments.check_paid));
    }
    if (sessionData.payments.traite_paid && sessionData.payments.traite_paid > 0) {
      builder.twoColumns('  Traite:', formatMoney(sessionData.payments.traite_paid));
    }
    if (sessionData.payments.transfer_paid && sessionData.payments.transfer_paid > 0) {
      builder.twoColumns('  Virement:', formatMoney(sessionData.payments.transfer_paid));
    }
    if (sessionData.payments.card_paid > 0) {
      builder.twoColumns('  Carte Bancaire:', formatMoney(sessionData.payments.card_paid));
    }
    if (sessionData.payments.credit_amount > 0) {
      builder.twoColumns('  Credit Client:', formatMoney(sessionData.payments.credit_amount));
    }
    if (sessionData.payments.wallet_paid > 0) {
      builder.twoColumns('  Portefeuille:', formatMoney(sessionData.payments.wallet_paid));
    }
    builder.twoColumns('Nb Transactions:', String(sessionData.payments.sales_count));
  }

  if (sessionData.tax_summary) {
    const tax = sessionData.tax_summary;
    builder.divider('-');
    builder.bold(true).line('TVA:').bold(false);
    for (const row of Array.isArray(tax.rates) ? tax.rates : []) {
      builder.twoColumns(`  ${row.rate}% base ${formatMoney(row.base)}`, formatMoney(row.amount));
    }
    const fodec = Number(tax.fodec_amount) || 0;
    if (fodec > 0) builder.twoColumns('  FODEC:', formatMoney(fodec));
    const timbre = Number(tax.timbre_amount) || 0;
    if (timbre > 0) builder.twoColumns('  Timbre:', formatMoney(timbre));
    builder.twoColumns('  Total TTC:', formatMoney(tax.total_ttc));
  }

  builder.divider('=');

  if (sessionData.sync_override || (sessionData.notes && sessionData.notes.includes('Clôturer quand même'))) {
    builder.divider('*');
    builder.bold(true).line('AVERTISSEMENT : CLOTURE FORCEE').line('(Synchro en attente non terminee)').bold(false);
    builder.divider('*');
  }

  if (sessionData.notes && sessionData.notes.trim()) {
    builder.line(`Notes: ${sessionData.notes.trim()}`);
    builder.divider('-');
  }

  // Signature box & Footer
  builder
    .alignCenter()
    .feed(1)
    .line('Signature Responsable :')
    .feed(2)
    .divider('.')
    .feed(3)
    .cut(true);

  return builder.toUint8Array();
}

/**
 * Convenience helper to format an interim Rapport X (non-closing read-only audit).
 */
export function formatXReport(
  sessionData: ZReportSessionData,
  width: 58 | 80 = 58,
  shopInfo?: EscPosShopInfo
): Uint8Array {
  return formatZReport(sessionData, width, shopInfo, { isXReport: true });
}



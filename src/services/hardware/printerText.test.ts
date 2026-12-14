import { describe, it, expect, vi } from 'vitest';
import { toPrinterText } from '../../../shared/printerText.js';
import { EscPosBuilder, buildReceiptEscPos } from './escpos.js';
import type { SaleSummary } from '../../types/index.js';

/**
 * T11 (audit fix 2026-12): one shared toPrinterText conversion for every
 * thermal path — French accents stripped, printer punctuation mapped,
 * Arabic replaced by '?' with a single warning. Output is pure ASCII so
 * column widths computed after conversion match the printed line.
 */

describe('toPrinterText (T11)', () => {
  it('strips accents and maps printer punctuation', () => {
    expect(toPrinterText('Épicerie — Café… 12,5 €')).toBe('Epicerie - Cafe... 12,5 EUR');
    expect(toPrinterText('d’Œuvre œuf — 25 °C «spécial»')).toBe("d'OEuvre oeuf - 25 degC \"special\"");
    expect(toPrinterText('pain au lait')).toBe('pain au lait');
    expect(toPrinterText('àéîõü çÿ')).toBe('aeiou cy');
  });

  it('produces only ASCII-printable output for French text', () => {
    const out = toPrinterText('Été à Noël — façade, où ça ? 100 % sûr…');
    expect([...out].every(ch => ch.codePointAt(0)! < 128)).toBe(true);
  });

  it('replaces Arabic with ? and warns exactly once', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      // Fresh module state is per-test-file; use a string not used elsewhere.
      expect(toPrinterText('مرحبا بالعالم')).toBe('????? ???????');
      expect(toPrinterText('سلام')).toBe('????');
      const arabicWarnings = warn.mock.calls.filter(args => String(args[0]).includes('arabe'));
      expect(arabicWarnings).toHaveLength(1);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('EscPosBuilder printer text (T11)', () => {
  it('emits only bytes < 0x80 and aligns columns after conversion', () => {
    const builder = new EscPosBuilder(58);
    builder.twoColumns('Café crème', '12.500 DT');
    builder.line('Épice œuf — spécialité ’demain’');
    const bytes = builder.toUint8Array();
    expect([...bytes].every(b => b < 128)).toBe(true);
    const text = new TextDecoder().decode(bytes);
    const rawRow = text.split('\n').find(line => line.includes('Cafe'))!;
    const row = rawRow.slice(rawRow.indexOf('Cafe'));
    expect(row.length).toBe(32);
    expect(row.endsWith('12.500 DT')).toBe(true);
    expect(text).toContain('Epice oeuf - specialite');
  });

  it('builds a full French receipt with only ASCII bytes at 58 and 80mm', () => {
    const sale: SaleSummary = {
      id: 'sale-fr',
      receipt_number: 'REC-20261214-0001',
      date: '2026-12-14T12:00:00Z',
      customer_name: 'Élodie Œuvre',
      subtotal_ht: 8.403,
      tva_rate: 0.19,
      tva_amount: 1.597,
      total_ttc: 10,
      cash_paid: 10,
      wallet_paid: 0,
      credit_amount: 0,
      status: 'COMPLETED',
      items: [{
        id: 'si-fr',
        description: 'Épice œuf — spécialité',
        quantity: 1,
        unit_price: 10,
        pack_multiplier: 1,
        total_line: 10
      }]
    } as SaleSummary;

    for (const width of [58, 80] as const) {
      const bytes = buildReceiptEscPos(sale, { name: 'Épicerie du Centre', printerWidth: width });
      expect([...bytes].every(b => b < 128)).toBe(true);
      const text = new TextDecoder().decode(bytes);
      expect(text).toContain('Epicerie du Centre');
      expect(text).toContain('Epice oeuf - specialite');
      const rawTotal = text.split('\n').find(line => line.includes('TOTAL TTC:'))!;
      const totalLine = rawTotal.slice(rawTotal.indexOf('TOTAL TTC:'));
      expect(totalLine.length).toBe(width === 80 ? 48 : 32);
    }
  });
});

describe('ticket tender lines (T13)', () => {
  const baseSale = {
    id: 'sale-t13',
    receipt_number: 'REC-T13-1',
    date: '2026-12-14T12:00:00Z',
    customer_name: 'Client',
    subtotal_ht: 8.403,
    tva_rate: 0.19,
    tva_amount: 1.597,
    total_ttc: 10,
    cash_paid: 10,
    cash_tendered: 10,
    amount_paid: 10,
    amount_receivable: 0,
    wallet_paid: 0,
    credit_amount: 0,
    status: 'COMPLETED',
    items: [{ id: 'si-t13', description: 'Article', quantity: 1, unit_price: 10, pack_multiplier: 1, total_line: 10 }]
  } as unknown as SaleSummary;

  it('single exact cash sale shows one cash tender line and no Reste du', () => {
    const text = new TextDecoder().decode(buildReceiptEscPos(baseSale, { printerWidth: 58 }));
    expect(text).toContain('Especes remises:');
    expect(text).not.toContain('Especes appliquees:');
    expect(text).not.toContain('Rendu:');
    expect(text).not.toContain('Carte:');
    expect(text).not.toContain('Reste du:');
    expect(text).toContain('Net encaisse:');
  });

  it('split tender shows each non-zero tender once', () => {
    const sale = {
      ...baseSale,
      cash_paid: 4, cash_tendered: 4, card_paid: 6, amount_paid: 10, amount_receivable: 0
    } as unknown as SaleSummary;
    const text = new TextDecoder().decode(buildReceiptEscPos(sale, { printerWidth: 58 }));
    expect(text).toContain('Especes remises:');
    expect(text).toContain('Carte:');
    expect(text).not.toContain('Cheque:');
    expect(text).not.toContain('Portefeuille:');
  });
});

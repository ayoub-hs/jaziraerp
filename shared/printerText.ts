/**
 * Thermal-printer text conversion (T11).
 *
 * ESC/POS printers without a loaded code page garble UTF-8. Every printed
 * string therefore goes through toPrinterText BEFORE any column-width
 * computation: accents are stripped (NFD), printer punctuation is mapped
 * to ASCII equivalents, and anything still non-ASCII becomes '?'.
 * Arabic (and other non-Latin scripts) are out of scope for the pilot —
 * they degrade to '?' with a single console warning per process.
 */

const SPECIAL_CHARS: Record<string, string> = {
  '‘': "'", '’': "'", '‚': "'", '‛': "'",
  '“': '"', '”': '"', '„': '"', '«': '"', '»': '"',
  '‹': '<', '›': '>',
  '–': '-', '—': '-', '―': '-',
  '…': '...',
  '€': 'EUR',
  'œ': 'oe', 'Œ': 'OE',
  'æ': 'ae', 'Æ': 'AE',
  '°': 'deg',
  '·': '.', '•': '.',
  '\u00A0': ' '
};

let arabicWarned = false;

function warnArabicOnce(): void {
  if (arabicWarned) return;
  arabicWarned = true;
  console.warn('[printer] Texte non latin (arabe) remplacé par « ? » — impressions limitées au latin (T11).');
}

function isArabicCodePoint(codePoint: number): boolean {
  return (codePoint >= 0x0600 && codePoint <= 0x06ff)
    || (codePoint >= 0x0750 && codePoint <= 0x077f)
    || (codePoint >= 0xfb50 && codePoint <= 0xfdff)
    || (codePoint >= 0xfe70 && codePoint <= 0xfeff);
}

export function toPrinterText(input: unknown): string {
  if (input === null || input === undefined) return '';
  let text = String(input);

  for (const [from, to] of Object.entries(SPECIAL_CHARS)) {
    if (text.includes(from)) text = text.split(from).join(to);
  }

  // Strip accents and any remaining combining marks.
  text = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  let out = '';
  for (const ch of text) {
    const codePoint = ch.codePointAt(0) ?? 0;
    if (codePoint === 0x0a || codePoint === 0x09) {
      out += ch;
      continue;
    }
    if (codePoint < 0x20 || codePoint === 0x7f) continue;
    if (codePoint < 0x80) {
      out += ch;
      continue;
    }
    if (isArabicCodePoint(codePoint)) warnArabicOnce();
    out += '?';
  }
  return out;
}

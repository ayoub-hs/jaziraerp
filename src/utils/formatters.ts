/**
 * Formats a numeric currency value into Tunisian Dinar display (3 decimal places).
 * e.g. 12.5 -> "12.500 DT", 1234567.5 -> "1 234 567.500 DT".
 * Display only (T22): thousands are grouped with a space here, while
 * formatMoneyRaw and every stored/CSV/XML value keep the plain dot decimal.
 */
export function formatMoney(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || isNaN(Number(amount))) {
    return '0.000 DT';
  }
  const fixed = roundMoney(Number(amount)).toFixed(3);
  const negative = fixed.startsWith('-');
  const [intPart, fracPart] = (negative ? fixed.slice(1) : fixed).split('.');
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${negative ? '-' : ''}${grouped}.${fracPart} DT`;
}

/**
 * Returns 3-decimal string representation without currency suffix.
 * e.g. 12.5 -> "12.500"
 */
export function formatMoneyRaw(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || isNaN(Number(amount))) {
    return '0.000';
  }
  return roundMoney(Number(amount)).toFixed(3);
}

/**
 * Rounds to 3 decimal places to prevent floating point inaccuracies.
 */
export function roundMoney(amount: number): number {
  const val = Number(amount) || 0;
  const scaled = Number(val) * 1000;
  const nudge = Number.EPSILON * Math.max(1, Math.abs(scaled));
  return Math.round(scaled + nudge) / 1000;
}

/**
 * Formats an ISO or SQLite date string (YYYY-MM-DD or YYYY-MM-DDTHH:mm:ss) into DD/MM/YYYY format.
 */
export function formatDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '';
  try {
    const trimmed = String(dateStr).trim();
    // Fast path for YYYY-MM-DD without time to avoid any timezone shifting
    const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (isoMatch && !trimmed.includes(':')) {
      const [, y, m, d] = isoMatch;
      return `${d}/${m}/${y}`;
    }
    const d = new Date(trimmed);
    if (isNaN(d.getTime())) return dateStr;
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();
    return `${day}/${month}/${year}`;
  } catch {
    return dateStr;
  }
}

/**
 * Formats an ISO or SQLite date string into DD/MM/YYYY HH:mm format.
 */
export function formatDateTime(dateStr: string | null | undefined): string {
  if (!dateStr) return '';
  try {
    const trimmed = String(dateStr).trim();
    const d = new Date(trimmed);
    if (isNaN(d.getTime())) return dateStr;
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();
    const hours = String(d.getHours()).padStart(2, '0');
    const minutes = String(d.getMinutes()).padStart(2, '0');
    return `${day}/${month}/${year} ${hours}:${minutes}`;
  } catch {
    return dateStr;
  }
}

/**
 * Converts a DD/MM/YYYY, DD-MM-YYYY or YYYY-MM-DD input into standard YYYY-MM-DD.
 * Returns null if input is invalid or incomplete.
 */
export function parseDateToISO(input: string | null | undefined): string | null {
  if (!input) return null;
  const trimmed = String(input).trim();
  // 1. DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/.exec(trimmed);
  if (dmyMatch) {
    const [, d, m, y] = dmyMatch;
    const day = Number(d);
    const month = Number(m);
    const year = Number(y);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 1900 && year <= 2100) {
      const dt = new Date(year, month - 1, day);
      if (dt.getFullYear() === year && dt.getMonth() === month - 1 && dt.getDate() === day) {
        return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      }
    }
    return null;
  }
  // 2. YYYY-MM-DD
  const ymdMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
  if (ymdMatch) {
    const [, y, m, d] = ymdMatch;
    const day = Number(d);
    const month = Number(m);
    const year = Number(y);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 1900 && year <= 2100) {
      const dt = new Date(year, month - 1, day);
      if (dt.getFullYear() === year && dt.getMonth() === month - 1 && dt.getDate() === day) {
        return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      }
    }
    return null;
  }
  return null;
}

/**
 * Formats a Date object or string into DD/MM/YYYY.
 */
export function formatToDMY(input: Date | string | null | undefined): string {
  if (!input) return '';
  if (typeof input === 'string') {
    return formatDate(input);
  }
  const day = String(input.getDate()).padStart(2, '0');
  const month = String(input.getMonth() + 1).padStart(2, '0');
  const year = input.getFullYear();
  return `${day}/${month}/${year}`;
}

/**
 * Sanitizes numeric input strings by stripping unnatural leading zeros before digits
 * (e.g. '05' -> '5', '007' -> '7', '-05' -> '-5'), while preserving valid zero states
 * ('0', '0.', '0.5', '-0.5', '0.000', '') so cashiers can cleanly delete or type numbers.
 */
export function sanitizeNumericInput(val: string): string {
  if (!val) return '';
  return val.replace(/^(-?)0+(?=\d)/, '$1');
}



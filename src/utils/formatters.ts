/**
 * Formats a numeric currency value into Tunisian Dinar display (3 decimal places).
 * e.g. 12.5 -> "12.500 DT"
 */
export function formatMoney(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || isNaN(Number(amount))) {
    return '0.000 DT';
  }
  return `${roundMoney(Number(amount)).toFixed(3)} DT`;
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
  return Math.round((val + Number.EPSILON) * 1000) / 1000;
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

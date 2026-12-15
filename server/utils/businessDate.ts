/**
 * Business-date helpers. Number prefixes (receipts, tickets, batches) and
 * calendar-day defaults use the shop timezone Africa/Tunis, not UTC.
 */
const tunisDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Tunis',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
});

/** Calendar day in Tunis as YYYY-MM-DD (en-CA formats exactly so). */
export function businessDateISO(date: Date = new Date()): string {
  return tunisDay.format(date);
}

/** Compact key for number prefixes: YYYYMMDD in Tunis. */
export function businessDateKey(date: Date = new Date()): string {
  return businessDateISO(date).replace(/-/g, '');
}

const tunisWallClock = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Africa/Tunis',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false
});

/** Tunis UTC offset in ms at a given UTC instant (robust even if DST ever returns). */
function tunisOffsetMs(utcMs: number): number {
  const parts: Record<string, string> = {};
  for (const p of tunisWallClock.formatToParts(new Date(utcMs))) {
    parts[p.type] = p.value;
  }
  const wallAsUTC = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour) % 24,
    Number(parts.minute),
    Number(parts.second)
  );
  return wallAsUTC - utcMs;
}

/** UTC instant of Tunis midnight starting calendar day (y, mo, d). */
function tunisMidnightUTC(y: number, mo: number, d: number): number {
  const base = Date.UTC(y, mo - 1, d, 0, 0, 0);
  let ms = base;
  for (let i = 0; i < 3; i++) {
    ms = base - tunisOffsetMs(ms);
  }
  return ms;
}

/**
 * Converts a Tunis calendar day (YYYY-MM-DD) to the UTC [start, end) range
 * covering it. Use for day filters: `date >= start AND date < end`.
 * Throws on invalid day format.
 */
export function tunisDayRangeUTC(day: string): { start: string; end: string } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day.trim());
  if (!m) throw new Error(`Jour invalide « ${day} », format AAAA-MM-JJ attendu`);
  const startMs = tunisMidnightUTC(Number(m[1]), Number(m[2]), Number(m[3]));
  const next = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1));
  const endMs = tunisMidnightUTC(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate());
  return { start: new Date(startMs).toISOString(), end: new Date(endMs).toISOString() };
}

/** True for YYYY-MM-DD filter days the range helper accepts. */
export function isFilterDay(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value.trim());
}

/**
 * Normalizes input date into a valid calendar day string (YYYY-MM-DD).
 * Accepts:
 * - "YYYY-MM-DD"
 * - "DD/MM/YYYY" or "D/M/YYYY"
 * - "DD-MM-YYYY"
 * - ISO string with time "YYYY-MM-DDTHH:mm:ss..."
 * Returns null if the value is empty, invalid, or cannot be parsed.
 */
export function normalizeFilterDay(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const str = String(value).trim();
  if (!str || str === 'null' || str === 'undefined') return null;

  // 1. DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/.exec(str);
  if (dmyMatch) {
    const [, dStr, mStr, yStr] = dmyMatch;
    const d = Number(dStr);
    const m = Number(mStr);
    const y = Number(yStr);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 1900 && y <= 2100) {
      const dt = new Date(y, m - 1, d);
      if (dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d) {
        return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      }
    }
    return null;
  }

  // 2. YYYY-MM-DD (optionally with trailing ISO time)
  const ymdMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(str);
  if (ymdMatch) {
    const [, yStr, mStr, dStr] = ymdMatch;
    const y = Number(yStr);
    const m = Number(mStr);
    const d = Number(dStr);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 1900 && y <= 2100) {
      const dt = new Date(y, m - 1, d);
      if (dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d) {
        return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      }
    }
    return null;
  }

  return null;
}


/** Calendar day (Tunis) of a timestamp or YYYY-MM-DD value, or null if invalid. */
export function businessDayOf(value: string | number | Date): string | null {
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : businessDateISO(d);
}

/**
 * True when `value` falls on the same Tunis business day as `reference` or a
 * later one. Used for drawer history: a movement/expense may be dated any time
 * during the session's business day, including a date-only input (which parses
 * as midnight UTC and would otherwise look earlier than a session opened later
 * that day).
 */
export function isOnOrAfterBusinessDay(value: string | number | Date, reference: string | number | Date): boolean {
  const candidate = businessDayOf(value);
  const refDay = businessDayOf(reference);
  if (!candidate || !refDay) return true; // invalid values are rejected elsewhere
  return candidate >= refDay;
}

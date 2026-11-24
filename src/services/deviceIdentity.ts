import { clientDb } from '../db/clientDb.js';

const DEVICE_KEY = 'jazira_device_id';
const DEVICE_PATTERN = /^[A-Z0-9]{4,12}$/;

/** Stable per-browser id. It prefixes every receipt number from this device. */
export function getDeviceId(): string {
  if (typeof localStorage !== 'undefined') {
    try {
      const stored = localStorage.getItem(DEVICE_KEY);
      if (stored && DEVICE_PATTERN.test(stored)) return stored;
    } catch {
      // Fall through to a fresh id.
    }
  }
  const generated = Array.from(crypto.getRandomValues(new Uint8Array(4)))
    .map(byte => byte.toString(36).padStart(2, '0'))
    .join('')
    .slice(0, 6)
    .toUpperCase();
  const deviceId = generated.length >= 4 ? generated : 'DEV000';
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(DEVICE_KEY, deviceId);
    } catch {
      // A read-only storage still lets this page use the generated id.
    }
  }
  return deviceId;
}

/** YYYYMMDD in the shop timezone, matching server receipt prefixes. */
export function tunisDayKey(date: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Tunis',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(date);
    const get = (type: string) => parts.find(part => part.type === type)?.value || '';
    return `${get('year')}${get('month')}${get('day')}`;
  } catch {
    return date.toISOString().slice(0, 10).replace(/-/g, '');
  }
}

export function formatDeviceReceipt(deviceId: string, dayKey: string, sequence: number): string {
  return `REC-${deviceId}-${dayKey}-${String(sequence).padStart(4, '0')}`;
}

/**
 * Reserves the next receipt number for this device/day. The same counter is
 * used online and offline, so the sequence does not restart when the network
 * drops. The server accepts the reserved value if it is still unique.
 */
export async function reserveReceiptNumber(): Promise<string> {
  const deviceId = getDeviceId();
  const dayKey = tunisDayKey();
  const key = `${deviceId}:${dayKey}`;
  try {
    const existing = await clientDb.receipt_counter.get(key);
    const next = (existing?.next_seq || 0) + 1;
    await clientDb.receipt_counter.put({ key, next_seq: next });
    return formatDeviceReceipt(deviceId, dayKey, next);
  } catch {
    // IndexedDB unavailable: keep a unique-enough number rather than blocking
    // the sale. The server will issue a fresh one if it ever collides.
    return formatDeviceReceipt(deviceId, dayKey, (Date.now() % 9000) + 1000);
  }
}

/** Keeps the local counter ahead when the server generates or reissues a number. */
export function rememberReceiptNumber(receiptNumber: string | null | undefined): void {
  if (!receiptNumber) return;
  const match = /^REC-([A-Z0-9]{4,12})-(\d{8})-(\d{4,6})$/.exec(String(receiptNumber).toUpperCase());
  if (!match) return;
  const key = `${match[1]}:${match[2]}`;
  const sequence = Number(match[3]);
  void clientDb.receipt_counter
    .get(key)
    .then(existing => {
      if (!existing || existing.next_seq < sequence) {
        return clientDb.receipt_counter.put({ key, next_seq: sequence });
      }
      return undefined;
    })
    .catch(() => {
      // The sale already succeeded; a counter refresh failure is not fatal.
    });
}

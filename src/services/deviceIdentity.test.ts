// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  getDeviceId,
  reserveReceiptNumber,
  rememberReceiptNumber,
  tunisDayKey
} from './deviceIdentity.js';
import { clientDb } from '../db/clientDb.js';

describe('device receipt sequence', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('keeps one stable device id', () => {
    const first = getDeviceId();
    const second = getDeviceId();
    expect(first).toMatch(/^[A-Z0-9]{4,12}$/);
    expect(second).toBe(first);
  });

  it('reserves sequential numbers for the same device and day', async () => {
    const get = vi.spyOn(clientDb.receipt_counter, 'get').mockResolvedValue(undefined as any);
    const put = vi.spyOn(clientDb.receipt_counter, 'put').mockResolvedValue(undefined as any);

    const first = await reserveReceiptNumber();
    expect(first).toMatch(new RegExp(`^REC-${getDeviceId()}-${tunisDayKey()}-0001$`));

    get.mockResolvedValue({ key: `${getDeviceId()}:${tunisDayKey()}`, next_seq: 1 } as any);
    const second = await reserveReceiptNumber();
    expect(second).toMatch(/-0002$/);
    expect(put).toHaveBeenCalled();
  });

  it('moves the counter forward when the server returns a higher sequence', async () => {
    const put = vi.spyOn(clientDb.receipt_counter, 'put').mockResolvedValue(undefined as any);
    vi.spyOn(clientDb.receipt_counter, 'get').mockResolvedValue({ key: 'x', next_seq: 2 } as any);

    rememberReceiptNumber(`REC-${getDeviceId()}-${tunisDayKey()}-0009`);
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(put).toHaveBeenCalledWith({
      key: `${getDeviceId()}:${tunisDayKey()}`,
      next_seq: 9
    });
  });
});

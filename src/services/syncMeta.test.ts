// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { markLastSyncAt, readLastSyncAt } from './syncMeta.js';

describe('sync health metadata', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('records and reads the last successful flush time', () => {
    expect(readLastSyncAt()).toBeNull();
    markLastSyncAt('2026-12-09T12:00:00.000Z');
    expect(readLastSyncAt()).toBe('2026-12-09T12:00:00.000Z');
  });

  it('ignores an invalid stored date', () => {
    localStorage.setItem('jazira_pos_last_sync_at', 'not-a-date');
    expect(readLastSyncAt()).toBeNull();
  });
});

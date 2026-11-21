import { describe, it, expect } from 'vitest';
import {
  BACKOFFICE_TABS,
  backofficeTabPath,
  isBackofficePath,
  isBackofficeTab,
  readBackofficeTabFromPath
} from './backofficeRoute.js';

describe('backofficeRoute', () => {
  it('round-trips every tab through its deep link', () => {
    for (const tab of BACKOFFICE_TABS) {
      const path = backofficeTabPath(tab);
      expect(path.startsWith('/backoffice/')).toBe(true);
      expect(readBackofficeTabFromPath(path)).toBe(tab);
    }
  });

  it('formats multi-word tabs with hyphens', () => {
    expect(backofficeTabPath('COMMERCIAL_PAPER')).toBe('/backoffice/commercial-paper');
    expect(readBackofficeTabFromPath('/backoffice/commercial-paper/')).toBe('COMMERCIAL_PAPER');
    expect(readBackofficeTabFromPath('/backoffice/orders')).toBe('ORDERS');
  });

  it('rejects unknown tabs and unrelated paths', () => {
    expect(readBackofficeTabFromPath('/backoffice/nope')).toBeNull();
    expect(readBackofficeTabFromPath('/backoffice')).toBeNull();
    expect(readBackofficeTabFromPath('/')).toBeNull();
    expect(readBackofficeTabFromPath('/pos')).toBeNull();
    expect(isBackofficeTab('NOPE')).toBe(false);
    expect(isBackofficeTab('reports')).toBe(false);
  });

  it('recognizes the back-office path namespace', () => {
    expect(isBackofficePath('/backoffice')).toBe(true);
    expect(isBackofficePath('/backoffice/reports')).toBe(true);
    expect(isBackofficePath('/')).toBe(false);
    expect(isBackofficePath('/backofficeish')).toBe(false);
  });
});

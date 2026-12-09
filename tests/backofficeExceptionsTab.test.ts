import { describe, expect, it } from 'vitest';
import {
  BACKOFFICE_TAB_DEFINITIONS,
  canAccessBackofficeTab
} from '../shared/backofficeTabs.js';

const base = {
  enabledModules: [] as const,
  hasSession: true,
  isAdmin: false,
  capabilities: {}
};

describe('manager exception tab', () => {
  it('is accessible to a manager with view_reports, not to a cashier', () => {
    expect(BACKOFFICE_TAB_DEFINITIONS.EXCEPTIONS).toMatchObject({
      requiresSession: true,
      capability: 'view_reports'
    });
    expect(BACKOFFICE_TAB_DEFINITIONS.EXCEPTIONS.adminOnly).toBeUndefined();

    expect(canAccessBackofficeTab('EXCEPTIONS', {
      ...base,
      capabilities: { view_reports: true }
    })).toBe(true);

    expect(canAccessBackofficeTab('EXCEPTIONS', {
      ...base,
      capabilities: { view_reports: false }
    })).toBe(false);

    expect(canAccessBackofficeTab('EXCEPTIONS', {
      ...base,
      isAdmin: true,
      hasSession: true,
      capabilities: { view_reports: true }
    })).toBe(true);

    expect(canAccessBackofficeTab('EXCEPTIONS', {
      ...base,
      hasSession: false,
      capabilities: { view_reports: true }
    })).toBe(false);
  });
});

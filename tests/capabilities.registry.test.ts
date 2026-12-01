import { describe, expect, it } from 'vitest';
import {
  CAPABILITY_DEFINITIONS,
  CAPABILITY_KEYS,
  resolveCapabilities
} from '../shared/capabilities.js';

describe('capability resolver', () => {
  it('maps legacy modules and settings to a typed snapshot', () => {
    const snapshot = resolveCapabilities(
      ['manufacturing', 'containers', 'reseller', 'commercial_paper', 'management_reporting', 'tej_withholding', 'online_ordering', 'bookshop'],
      { pos_delivery_enabled: '1', pos_price_approval_enabled: '0' }
    );

    expect(snapshot).toMatchObject({
      manufacturing: true,
      containers: true,
      reseller: true,
      instruments: true,
      finance: true,
      tej_withholding: true,
      online_ordering: true,
      'services.copy_tiers': true,
      'pos.delivery': true,
      'pos.price_approval': false
    });
  });

  it('fails closed when the optional modules are absent', () => {
    const snapshot = resolveCapabilities([]);
    for (const definition of CAPABILITY_DEFINITIONS) {
      expect(snapshot[definition.key], definition.key).toBe(false);
    }
  });

  it('exposes every definition exactly once', () => {
    const keys = CAPABILITY_DEFINITIONS.map(definition => definition.key);
    expect(keys).toEqual([...CAPABILITY_KEYS]);
    expect(new Set(keys).size).toBe(keys.length);
    for (const definition of CAPABILITY_DEFINITIONS) {
      expect(definition.label.trim().length).toBeGreaterThan(0);
      expect(definition.description.trim().length).toBeGreaterThan(0);
    }
  });
});

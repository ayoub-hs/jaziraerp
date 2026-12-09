import { describe, expect, it } from 'vitest';
import {
  POS_FLAG_DEFINITIONS,
  POS_FLAG_KEYS,
  POS_PROFILE_SETTING_DEFAULTS,
  resolvePosProfile
} from '../shared/posProfile.js';

describe('POS profile and flag registry', () => {
  it('defaults to the current behaviour with every optional flag off', () => {
    const resolved = resolvePosProfile({});
    expect(resolved).toMatchObject({
      pos_profile: 'STANDARD',
      catalogue_mode: 'CARDS',
      pricing_mode: 'RETAIL',
      stock_mode: 'ORIGIN',
      receipt_mode: 'THERMAL',
      activeFlags: [],
      warnings: []
    });
    for (const key of POS_FLAG_KEYS) {
      expect(resolved.flags[key]).toBe(false);
    }
    expect(POS_PROFILE_SETTING_DEFAULTS.pos_profile).toBe('STANDARD');
    expect(POS_PROFILE_SETTING_DEFAULTS.pos_flag_images).toBe('0');
  });

  it('normalizes valid values and falls back on unknown or lower-case input', () => {
    const resolved = resolvePosProfile({
      pos_profile: 'advanced',
      catalogue_mode: 'list',
      pricing_mode: 'PRICE_LISTS',
      stock_mode: 'LOCATIONS',
      receipt_mode: 'both'
    });
    expect(resolved.pos_profile).toBe('ADVANCED');
    expect(resolved.catalogue_mode).toBe('CARDS');
    expect(resolved.pricing_mode).toBe('PRICE_LISTS');
    expect(resolved.stock_mode).toBe('LOCATIONS');
    expect(resolved.receipt_mode).toBe('BOTH');
  });

  it('enables only explicitly flagged features and exposes the active set', () => {
    const resolved = resolvePosProfile({
      pos_flag_images: '1',
      pos_flag_variant_matrix: 'true',
      pos_flag_serials: '0'
    });
    expect(resolved.flags['pos.images']).toBe(true);
    expect(resolved.flags['pos.variant_matrix']).toBe(true);
    expect(resolved.flags['pos.serials']).toBe(false);
    expect(resolved.activeFlags).toEqual(['pos.images', 'pos.variant_matrix']);
  });

  it('disables a flag whose dependency is off and reports why', () => {
    const blocked = resolvePosProfile({ pos_flag_bopis: '1' });
    expect(blocked.flags['pos.bopis']).toBe(false);
    expect(blocked.activeFlags).not.toContain('pos.bopis');
    expect(blocked.warnings[0]).toMatchObject({
      key: 'pos.bopis',
      type: 'DEPENDENCY'
    });

    const allowed = resolvePosProfile({ pos_flag_bopis: '1', pos_flag_quotes: '1' });
    expect(allowed.flags['pos.bopis']).toBe(true);
    expect(allowed.warnings).toEqual([]);
  });

  it('fails a conflicting pair closed and keeps the registry explicit', () => {
    const resolved = resolvePosProfile({
      pos_flag_routes: '1',
      pos_flag_table_service: '1'
    });
    expect(resolved.flags['pos.routes']).toBe(true);
    expect(resolved.flags['pos.table_service']).toBe(false);
    expect(resolved.warnings).toEqual([
      expect.objectContaining({ key: 'pos.table_service', type: 'CONFLICT' })
    ]);
  });

  it('declares a label, owner and phase for every flag', () => {
    expect(POS_FLAG_DEFINITIONS).toHaveLength(14);
    for (const definition of POS_FLAG_DEFINITIONS) {
      expect(definition.label.length).toBeGreaterThan(0);
      expect(definition.owner).toMatch(/^E\d+$/);
      expect(definition.phase).toMatch(/^P\d$/);
      expect(definition.defaultEnabled).toBe(false);
    }
    const keys = POS_FLAG_DEFINITIONS.map(definition => definition.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

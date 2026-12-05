// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  DEFAULT_POS_THEME,
  POS_THEMES,
  POS_THEME_STORAGE_KEY,
  getPosTheme,
  isPosTheme,
  nextPosTheme,
  normalizePosTheme,
  posThemeDefinition,
  posThemeLayout,
  setPosTheme,
  subscribePosTheme
} from './posTheme.js';

describe('POS theme service', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('ships Lumina, Calm, Warm, Daylight and Keycap with stable layouts', () => {
    expect(DEFAULT_POS_THEME).toBe('lumina');
    expect(POS_THEMES.map(theme => theme.id)).toEqual(['lumina', 'calm', 'warm', 'daylight', 'keycap']);
    expect(posThemeLayout('lumina')).toBe('lumina');
    expect(posThemeLayout('calm')).toBe('lumina');
    expect(posThemeLayout('warm')).toBe('lumina');
    expect(posThemeLayout('daylight')).toBe('lumina');
    expect(posThemeLayout('keycap')).toBe('keycap');
    expect(posThemeDefinition('calm').label).toBe('Calm');
  });

  it('defaults to Lumina and normalizes unknown values', () => {
    expect(getPosTheme()).toBe('lumina');
    expect(normalizePosTheme('keycap')).toBe('keycap');
    expect(normalizePosTheme('calm')).toBe('calm');
    expect(normalizePosTheme('warm')).toBe('warm');
    expect(normalizePosTheme('daylight')).toBe('daylight');
    expect(normalizePosTheme('dark')).toBe('lumina');
    expect(normalizePosTheme(null)).toBe('lumina');
    expect(isPosTheme('calm')).toBe(true);
    expect(isPosTheme('midnight')).toBe(false);
  });

  it('cycles through every shipped theme and wraps', () => {
    expect(nextPosTheme('lumina')).toBe('calm');
    expect(nextPosTheme('calm')).toBe('warm');
    expect(nextPosTheme('warm')).toBe('daylight');
    expect(nextPosTheme('daylight')).toBe('keycap');
    expect(nextPosTheme('keycap')).toBe('lumina');
  });

  it('persists and reads each palette', () => {
    expect(setPosTheme('calm')).toBe('calm');
    expect(localStorage.getItem(POS_THEME_STORAGE_KEY)).toBe('calm');
    expect(getPosTheme()).toBe('calm');
    expect(setPosTheme('daylight')).toBe('daylight');
    expect(getPosTheme()).toBe('daylight');
  });

  it('notifies subscribers on change and stops after unsubscribe', () => {
    const listener = vi.fn();
    const unsubscribe = subscribePosTheme(listener);

    setPosTheme('warm');
    expect(listener).toHaveBeenCalledWith('warm');

    unsubscribe();
    setPosTheme('lumina');
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
